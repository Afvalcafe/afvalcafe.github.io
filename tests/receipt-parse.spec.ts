import { expect, test } from '@playwright/test';
import { parseCents, serviceOn, splitCents } from '../src/receipt/money';
import { parseReceipt, type OcrLine } from '../src/receipt/parse';

const lines = (...texts: string[]): OcrLine[] => texts.map((text, i) => ({ text, box: { x0: 0, y0: i * 30, x1: 500, y1: i * 30 + 24 } }));

test.describe('geld', () => {
  test('komma, punt en euroteken', () => {
    expect(parseCents('3,50')).toBe(350);
    expect(parseCents('3.5')).toBe(350);
    expect(parseCents('€ 12,00')).toBe(1200);
    expect(parseCents('1.234,50')).toBe(123450);
    expect(parseCents('-2,00')).toBe(-200);
    expect(parseCents('7')).toBe(700);
    expect(parseCents('abc')).toBeNull();
    expect(parseCents('')).toBeNull();
  });
  test('service en verdelen', () => {
    expect(serviceOn(1000, 10)).toBe(100);
    expect(serviceOn(333, 12.5)).toBe(42);
    expect(splitCents(700, 2)).toEqual([350, 350]);
    expect(splitCents(1000, 3)).toEqual([334, 333, 333]);
  });
});

test.describe('bon lezen', () => {
  test('regels met prijs, aantallen en totaal', () => {
    const { rows, totalCents } = parseReceipt(
      lines(
        'CAFE DE VLAMING',
        'Voorstraat 12 Delft',
        '18-12-2026 21:42',
        '2 Bier 3,50 7,00',
        '1 Cola 2,80',
        'Friet mayo 4,50 A',
        'Bitterballen 8,00',
        'Subtotaal 22,30',
        'BTW 21% 3,87',
        'Totaal 22,30',
        'Pin 22,30',
      ),
    );
    expect(rows.map((r) => [r.text, r.cents])).toEqual([
      ['Bier', 350],
      ['Bier', 350],
      ['Cola', 280],
      ['Friet mayo', 450],
      ['Bitterballen', 800],
    ]);
    expect(totalCents).toBe(2230);
  });
  test('prijs met punt, spatie en euroteken', () => {
    const { rows } = parseReceipt(lines('Pizza Margherita  € 11.50', 'Wijn rood 4 , 90'));
    expect(rows.map((r) => r.cents)).toEqual([1150, 490]);
  });
  test('regels zonder prijs of zonder tekst vallen af', () => {
    const { rows } = parseReceipt(lines('Welkom', '12,50', 'Tafel 4', 'Tosti 5,50'));
    expect(rows.map((r) => r.text)).toEqual(['Tosti']);
  });
  test('aantalkolom, productcode, service en btw-regels', () => {
    const { rows, totalCents, servicePct } = parseReceipt(
      lines(
        'Buco Juice, Glass 2 40.00',
        'Suman 1 65.00',
        '020066221379 SPRAY PNT <A> 5.98',
        'Service Charge 10% 5,80',
        'Vatable Amount 383.92',
        '12% VAT 46.08',
        'Balance Due $28.50',
        'Visa EFTPOS 12.80',
      ),
    );
    expect(rows.map((r) => [r.text, r.cents])).toEqual([
      ['Buco Juice, Glass', 2000],
      ['Buco Juice, Glass', 2000],
      ['Suman', 6500],
      ['SPRAY PNT', 598],
    ]);
    expect(totalCents).toBe(2850);
    expect(servicePct).toBe(10);
  });
  test('losse tekens vooraan zijn geen aantal', () => {
    const { rows } = parseReceipt(lines('1Cola   2,80', '9     Margherita                        11,00', 'fl Tiramisu    7,00', 'EE      House Red      19,00', '2x Lorem ipsum   $ 15.00'));
    expect(rows.map((r) => [r.text, r.cents])).toEqual([
      ['Cola', 280],
      ['Margherita', 1100],
      ['Tiramisu', 700],
      ['House Red', 1900],
      ['Lorem ipsum', 750],
      ['Lorem ipsum', 750],
    ]);
  });
  test('Jumbo: aantal- en gewichtsregels horen bij de naam erboven', () => {
    const { rows, totalCents, totalLine } = parseReceipt(
      lines(
        'Bastiaansplein 135',
        'OMSCHRIJVING     BEDRAG IN €',
        'JUMB0 TORT. VOLK L',
        '2 × 0,95      1.90',
        'COURGETTE         0,79',
        'JUMB0 LUSDRAAGTAS       0,99',
        'BIO GEMBER',
        '0,014 kg X 11,00 €/kg       0,15',
        'Totaal       7,76',
        'Betaald:',
        'MASTERCARD       7,76',
        'Total:    7,76 EUR',
        'BTW Totaal      7,03       0.73',
      ),
    );
    expect(rows.map((r) => [r.text, r.cents])).toEqual([
      ['JUMBO TORT. VOLK L', 95],
      ['JUMBO TORT. VOLK L', 95],
      ['COURGETTE', 79],
      ['JUMBO LUSDRAAGTAS', 99],
      ['BIO GEMBER', 15],
    ]);
    expect(totalCents).toBe(776);
    expect(totalLine).toBe(8);
  });
  test('Bebop: totaal inclusief BTW is het totaal, exclusief niet', () => {
    const { rows, totalCents } = parseReceipt(
      lines('2  Ginger beer   € 10,00', 'Totaal exclusief BTW   € 9,17', 'BTW 9%   € 0,83', 'Totaal inclusief BTW   € 10,00', 'Per Kaart   € 10,00'),
    );
    expect(rows.map((r) => [r.text, r.cents])).toEqual([['Ginger beer', 500], ['Ginger beer', 500]]);
    expect(totalCents).toBe(1000);
  });
  test('Het Schip: prijs per stuk als het totaal dat zegt, en een kop is geen naam', () => {
    const { rows, totalCents } = parseReceipt(
      lines('Producten', '2x Toeslag rondleiding Het Schip       €2,00', 'Totaal            €4,00', 'BTW Laag(9%)   €0,33', 'BT W Laag (9 %)   €0,33', 'Excl. BTW   €3,67', 'Pin   €4,00'),
    );
    expect(rows.map((r) => [r.text, r.cents])).toEqual([['Toeslag rondleiding Het Schip', 200], ['Toeslag rondleiding Het Schip', 200]]);
    expect(totalCents).toBe(400);
  });
});
