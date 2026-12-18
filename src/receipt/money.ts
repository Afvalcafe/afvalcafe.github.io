// Money is whole cents everywhere; euros only exist as text in the fields and on screen.

const fmt = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
export const euro = (cents: number) => fmt.format(cents / 100);

// "3,50", "3.5", "€ 3,50", "1.234,50" -> 350 etc. Returns null when it is not a usable amount.
export function parseCents(text: string): number | null {
  let t = text.replace(/[€\s]|eur/gi, '');
  if (!/^-?[\d.,]+$/.test(t)) return null;
  const neg = t.startsWith('-');
  t = t.replace('-', '');
  const lastSep = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'));
  let whole = t;
  let frac = '';
  // A last separator followed by 1 or 2 digits is the decimal mark; followed by 3 it is a thousands mark.
  if (lastSep >= 0 && t.length - lastSep - 1 <= 2) {
    whole = t.slice(0, lastSep);
    frac = t.slice(lastSep + 1);
  }
  whole = whole.replace(/[.,]/g, '');
  if (whole === '' && frac === '') return null;
  const cents = Number(whole || '0') * 100 + Number((frac + '00').slice(0, 2));
  return Number.isFinite(cents) ? (neg ? -cents : cents) : null;
}

// Service charge on top of an amount, in cents, rounded to the nearest cent.
export const serviceOn = (cents: number, pct: number) => Math.round((cents * pct) / 100);

// Splits a total over n equal rows; the leftover cents go to the first rows.
export function splitCents(total: number, n: number): number[] {
  const base = Math.trunc(total / n);
  const extra = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < Math.abs(extra) ? Math.sign(extra) : 0));
}
