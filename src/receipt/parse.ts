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
}
export interface ParsedRow {
  text: string;
  cents: number;
  box?: Box; // where the line was on the (prepared) photo, for the strip next to the row
}
export interface Parsed {
  rows: ParsedRow[];
  totalCents?: number; // the receipt's own total, to compare against the rows
  servicePct?: number; // from a "Service charge 10%" line, so the service field can be prefilled
}

const PRICE = /-?\d{1,5}\s?[.,]\s?\d{2}(?!\d)/g;
// Lines that are never items: totals, payment, VAT, dates, addresses.
const TOTAL = /(^|\s)(totaal|total|te betalen|to pay|totaalbedrag|totaal bedrag|bill amount|balance due|gross amount|amount due|grand total)(\s|:|$)/i;
const NOT_ITEM = /subtotaal|subtotal|sub-totaal|sub totaal|btw|b\.t\.w|vat|\bpin\b|pinnen|contant|cash|betaald|wisselgeld|change|ontvangen|retour|saldo|kaart|visa|mastercard|maestro|v pay|v-pay|terminal|\bkassa\b|\bbon\b|tel[.:]|www\.|\.nl\b|\.com\b|kvk|iban|fooi|tip\b|tax|gst|tendered|eftpos|usd\b|service/i;
const DATETIME = /\d{1,2}\s?[-/.]\s?\d{1,2}\s?[-/.]\s?\d{2,4}|\d{1,2}:\d{2}/;

export function parseReceipt(lines: OcrLine[]): Parsed {
  const rows: ParsedRow[] = [];
  let totalCents: number | undefined;
  let servicePct: number | undefined;

  for (const { text: raw, box } of lines) {
    // A 1-2 character mark followed by a wide gap in front of a word is photo noise, not a quantity ("9     Margherita").
    const line = raw.replace(/^\s*\S{1,2}\s{3,}(?=\p{L})/u, '').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const prices = [...line.matchAll(PRICE)];
    if (prices.length === 0) continue;
    const last = prices[prices.length - 1];
    // Only a short tail (a VAT letter, a euro sign, a star) may follow the last price.
    if (!/^[\s€*A-Za-z]{0,4}$/.test(line.slice(last.index! + last[0].length))) continue;
    const cents = parseCents(last[0]);
    if (cents === null) continue;

    let text = line.slice(0, prices[0].index).replace(/[€.:\-_|\s]+$/g, '').trim();
    if (TOTAL.test(line) && !/subtotaal|subtotal|sub-totaal|sub totaal|btw/i.test(line)) {
      totalCents = cents;
      continue;
    }
    const svc = /(service|bediening|fooi|tip)[^%]*?(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i.exec(line);
    if (svc) servicePct = parseCents(svc[2]) !== null ? parseCents(svc[2])! / 100 : undefined;
    if (NOT_ITEM.test(line) || DATETIME.test(line.slice(0, prices[0].index! + prices[0][0].length))) continue;
    // A bare "12,50" or "(21%) 3,10" with no wording is a total or a VAT row, not something somebody ordered.
    if (!/[A-Za-zÀ-ÿ]{2,}/.test(text)) continue;

    // Product codes and tax flags some tills print around the name: "020066221379 SPRAY PNT <A>".
    // Stray marks the photo adds in front ("| ", "fl ", "EE "), a trailing currency sign, then product codes and tax flags.
    text = text.replace(/^[|:;!.,_-]+\s*/, '').replace(/^[|lIiEeFf!]{1,2}\s+(?=\p{L}{3})/u, '').replace(/\s*[$€£]$/, '');
    text = text.replace(/^\d{6,}\s+/, '').replace(/<[A-Z]>/g, '').trim();

    let qty = 1;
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
    if (qty === 1 && trail && !(Number(trail[1]) === 0) && prices.length === 1) {
      qty = Number(trail[1]) || 1; // a misread 1 ("í", "il") is NaN
      text = text.slice(0, trail.index).trim();
    }
    const units = qty > 1 && cents > 0 ? splitCents(cents, qty) : [cents];
    for (const c of units) rows.push({ text, cents: c, box });
  }
  return { rows, totalCents, servicePct };
}
