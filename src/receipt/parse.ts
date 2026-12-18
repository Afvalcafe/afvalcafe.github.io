// Turns OCR text lines into receipt rows. Pure functions, no browser needed (tests/receipt-parse.spec.ts).
// Receipts are messy; the review screen exists because this will miss and misread things. The goal is to get
// most rows right and never lose one silently: anything with a price at the end of the line becomes a row.

import { parseCents, splitCents } from './money';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface OcrLine {
  text: string;
  box: Box;
  parts?: { text: string; box: Box }[]; // the separate pieces the line was read from, for the boxes drawn on the photo
}
export interface ParsedRow {
  text: string;
  cents: number;
  box?: Box; // where the line was on the (prepared) photo, for the strip next to the row
  line: number; // index of the OCR line it came from
}
export interface Parsed {
  rows: ParsedRow[];
  totalCents?: number; // the receipt's own total, to compare against the rows
  totalLine?: number;
  servicePct?: number; // from a "Service charge 10%" line, so the service field can be prefilled
}

const PRICE = /-?\d{1,5}\s?[.,]\s?\d{2}(?!\d)/g;
// Lines that are never items: totals, payment, VAT, dates, addresses.
const TOTAL = /(^|\s)(totaal|total|te betalen|to pay|totaalbedrag|totaal bedrag|bill amount|balance due|gross amount|amount due|grand total)(\s|:|$)/i;
const NOT_TOTAL = /subtotaal|subtotal|sub-totaal|sub totaal|excl|\bex\b|btw|vat|tax|stuk|qty/i;
const NOT_ITEM = /subtotaal|subtotal|sub-totaal|sub totaal|btw|b\.t\.w|vat|\bpin\b|pinnen|contant|cash|betaald|wisselgeld|change|ontvangen|retour|saldo|kaart|visa|mastercard|maestro|v pay|v-pay|terminal|\bkassa\b|\bbon\b|tel[.:]|www\.|\.nl\b|\.com\b|kvk|iban|fooi|tip\b|tax|gst|tendered|eftpos|usd\b|service|omschrijving|bedrag|approved|payment|auth|merchant|token/i;
const DATETIME = /\d{1,2}\s?[-/.]\s?\d{1,2}\s?[-/.]\s?\d{2,4}|\d{1,2}:\d{2}/;
// "2 X 0,95" or "0,116 kg X 1,98 €/kg": a quantity line that belongs to the name on the line above it.
const QTY_LINE = /^[\d.,]+\s*(kg|g|l|ml|st|stuks?)?\s*[xX×]\s*[\d.,]*\s*(€\s*\/\s*\w+)?$/;

// PaddleOCR reads an O as a 0 inside capitalised words ("JUMB0 LUSDRAAGTAS").
const fixZeros = (t: string) => t.replace(/(?<=[A-Z])0(?=[A-Z])|(?<=[A-Z]{2})0\b|\b0(?=[A-Z]{2})/g, 'O');

export function parseReceipt(lines: OcrLine[]): Parsed {
  const items: { text: string; cents: number; qty: number; box: Box; line: number }[] = [];
  let totalCents: number | undefined;
  let totalLine: number | undefined;
  let servicePct: number | undefined;
  let pending: string | undefined; // the last line with a name but no price, for quantity lines that follow it
  let pendingBox: Box | undefined;

  lines.forEach(({ text: raw, box }, index) => {
    // A 1-2 character mark followed by a wide gap in front of a word is photo noise, not a quantity ("9     Margherita").
    const line = raw.replace(/^\s*\S{1,2}\s{3,}(?=\p{L})/u, '').replace(/\s+/g, ' ').trim();
    if (!line) return;
    const prices = [...line.matchAll(PRICE)];
    if (prices.length === 0) {
      pending = /\p{L}{3}/u.test(line) && !NOT_ITEM.test(line) && !DATETIME.test(line) ? fixZeros(line) : undefined;
      pendingBox = box;
      return;
    }
    const last = prices[prices.length - 1];
    // Only a short tail (a VAT letter, a euro sign, "EUR", a star) may follow the last price.
    if (!/^[\s€*A-Za-z]{0,4}$/.test(line.slice(last.index! + last[0].length))) return;
    const cents = parseCents(last[0]);
    if (cents === null) return;

    let text = line.slice(0, prices[0].index).replace(/[€.:\-_|\s]+$/g, '').trim();
    if (TOTAL.test(line) && (/incl/i.test(line) ? !/excl|subtota/i.test(line) : !NOT_TOTAL.test(line))) {
      if (totalCents === undefined || cents > totalCents) {
        totalCents = cents;
        totalLine = index;
      }
      pending = undefined;
      return;
    }
    const svc = /(service|bediening|fooi|tip)[^%]*?(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i.exec(line);
    if (svc) servicePct = parseCents(svc[2]) !== null ? parseCents(svc[2])! / 100 : undefined;
    const qtyLine = QTY_LINE.test(text) && pending !== undefined;
    // Keywords the reader splits up ("BT W Laag", "Excl. BTW") and VAT rows with a percentage are never items.
    const squashed = line.toLowerCase().replace(/[\s.]/g, '');
    const taxRow = /btw|excl|vat|subtotaal|subtotal/.test(squashed) || (/\d\s*%/.test(line) && !svc);
    if (!qtyLine && (taxRow || NOT_ITEM.test(line) || DATETIME.test(line.slice(0, prices[0].index! + prices[0][0].length)))) {
      pending = undefined;
      return;
    }

    // Stray marks the photo adds in front ("| ", "fl ", "EE "), a trailing currency sign, then product codes and tax flags.
    text = text.replace(/^[|:;!.,_-]+\s*/, '').replace(/^[|lIiEeFf!]{1,2}\s+(?=\p{L}{3})/u, '').replace(/\s*[$€£]$/, '');
    text = text.replace(/[\u3000-\u9fff\uff00-\uffef]/g, '').trim(); // the reader sometimes turns a euro sign into a CJK character
    text = text.replace(/^\d{6,}\s+/, '').replace(/<[A-Z]>/g, '').trim();

    let qty = 1;
    if (qtyLine) {
      // "2 X 0,95  1,90" under "JUMBO TORT. VOLK L": the name is the line above; a count in front splits the total.
      const n = /^(\d{1,2})\s*[xX×]/.exec(text);
      if (n && Number(n[1]) > 1) qty = Number(n[1]);
      text = pending!;
    } else {
      if (!/\p{L}{2}/u.test(text)) {
        pending = undefined;
        return; // a bare "12,50" or "(21%) 3,10" with no wording is a total or a VAT row, not something somebody ordered
      }
      text = text.replace(/^1(?=\p{Lu}\p{Ll})/u, ''); // "1Cola": the reader glued the count to the name
      // OCR often reads the 1 of "1 Cola" as l, I or |.
      const q = /^(\d{1,2}|[lI|])\s*[xX×]?\s+(?=\D)/.exec(text);
      if (q && Number(q[1]) > 1) {
        qty = Number(q[1]);
        text = text.slice(q[0].length);
      } else if (q) {
        text = text.slice(q[0].length);
      }
      // A quantity column between name and price ("Buco Juice 2 40,00"): the price is then the line total.
      const trail = /\s(\d{1,2}|[|lIiíìî!]{1,2})$/.exec(text);
      if (qty === 1 && trail && Number(trail[1]) !== 0 && prices.length === 1) {
        qty = Number(trail[1]) || 1; // a misread 1 ("í", "il") is NaN
        text = text.slice(0, trail.index).trim();
      }
      text = fixZeros(text);
    }
    pending = undefined;
    // A row built from a quantity line shows both lines (name and "2 X 0,95") in its strip.
    const rowBox = qtyLine && pendingBox ? { x0: Math.min(box.x0, pendingBox.x0), y0: Math.min(box.y0, pendingBox.y0), x1: Math.max(box.x1, pendingBox.x1), y1: Math.max(box.y1, pendingBox.y1) } : box;
    items.push({ text, cents, qty, box: rowBox, line: index });
  });

  // "2 Bier 7,00" has the price of the whole line, "2x Toeslag €2,00" the price of one. When the receipt's own total says
  // which of the two adds up, believe that; otherwise take the line price as the line total.
  const sumOf = (perUnit: boolean) => items.reduce((n, it) => n + (perUnit ? it.cents * it.qty : it.cents), 0);
  const perUnit = totalCents !== undefined && sumOf(false) !== totalCents && sumOf(true) === totalCents;
  const rows: ParsedRow[] = items.flatMap((it) => {
    const units = it.qty > 1 && it.cents > 0 ? (perUnit ? Array(it.qty).fill(it.cents) : splitCents(it.cents, it.qty)) : [it.cents];
    return units.map((c) => ({ text: it.text, cents: c, box: it.box, line: it.line }));
  });
  return { rows, totalCents, totalLine, servicePct };
}
