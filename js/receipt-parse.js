// Turn the text read off a receipt into items, extras (service, tip, discount, tax if added) and the total.
import { toMinor } from './money.js';

// A price at the end of a line. OCR sometimes reads the decimal point as ':' ("7:25").
const PRICE = /(-?)\s*[£$€]?\s*(-?\d{1,5}(?:[.,]\d{3})*[.,:]\d{2})\s*-?\s*(?:[A-Z*#]{0,2}|GBP|EUR|USD)?\s*$/;
const PAYMENT = /\b(card|visa|master ?card|amex|maestro|contactless|cash|change|tendered|paid|payment|debit|credit|chip|pin|auth|apple ?pay|google ?pay|balance to pay)\b/i;
const SUBTOTAL = /\bsub\s*-?\s*total|\bnet total|items? total/i;
const TOTAL = /\b(total|amount due|balance due|to pay|grand total|bill total|you owe)\b/i;
const TAX = /\b(vat|tax|gst|hst)\b/i;
const SERVICE = /\bservice|\bsrv\b|\bsvc\b/i;
const TIP = /\b(tip|gratuity)\b/i;
const DISCOUNT = /\b(discount|saving|savings|offer|promo|voucher|coupon|loyalty|clubcard|nectar|reduction|deal|%\s*off)\b/i;
const NOISE = /\b(table|covers?|guests?|server|cashier|operator|receipt|invoice|tel|phone|www\.|vat (no|reg)|order|till|trans|date|time)\b/i;

/**
 * Returns {merchant, date, items: [{name, minor, qty}], extras: [{label, minor}], total, subtotal, taxIncluded, lines}.
 * All amounts in minor units of `cur`.
 */
export function parseReceipt(text, cur = 'GBP') {
  const lines = String(text || '').split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const items = [], extras = [];
  let total = null, subtotal = null, tax = null, merchant = '', date = null;
  let afterTotal = false;
  for (const raw of lines) {
    const d = findDate(raw);
    if (d && !date) date = d;
    if (!merchant && /[A-Za-z]{3}/.test(raw) && !PRICE.test(raw) && !NOISE.test(raw) && raw.length < 40) merchant = tidy(raw);
    const m = raw.match(PRICE);
    if (!m) continue;
    let minor = toMinor(m[2].replace(/[.,](?=\d{3}[.,:])/g, '').replace(':', '.'), cur);
    if (minor == null) continue;
    if (m[1] === '-' || /-\s*$/.test(raw)) minor = -Math.abs(minor);
    const label = raw.slice(0, m.index).replace(/[.:\-–_]+$/, '').trim();
    if (SUBTOTAL.test(label)) { subtotal = Math.abs(minor); continue; }
    if (TOTAL.test(label) && !TAX.test(label)) { if (total == null || !afterTotal) total = Math.abs(minor); afterTotal = true; continue; }
    if (afterTotal || PAYMENT.test(label)) continue;          // payment lines, change, card slips
    if (TIP.test(label)) { extras.push({ label: 'Tip', minor: Math.abs(minor) }); continue; }
    if (SERVICE.test(label)) { extras.push({ label: 'Service charge', minor: Math.abs(minor) }); continue; }
    if (DISCOUNT.test(label) || minor < 0) { extras.push({ label: 'Discount', minor: -Math.abs(minor) }); continue; }
    if (TAX.test(label)) { tax = Math.abs(minor); continue; }
    if (!/[A-Za-z]{2}/.test(label) || NOISE.test(label)) continue;
    const q = label.match(/^(\d{1,2})\s*[x×@]?\s+(.*)$/i);
    const name = tidy((q ? q[2] : label).replace(/@\s*[£$€]?\d+[.,]\d{2}.*$/, ''));
    if (!name) continue;
    items.push({ name: q && Number(q[1]) > 1 ? `${name} ×${q[1]}` : name, minor, qty: q ? Number(q[1]) : 1 });
  }
  // UK prices include VAT: only treat tax as an extra if the items plus tax is what the total says.
  const itemsSum = items.reduce((a, i) => a + i.minor, 0);
  const extrasSum = extras.reduce((a, e) => a + e.minor, 0);
  let taxIncluded = true;
  if (tax && total != null && itemsSum + extrasSum + tax === total && itemsSum + extrasSum !== total) {
    extras.push({ label: 'Tax', minor: tax }); taxIncluded = false;
  }
  return { merchant, date, items, extras, total, subtotal, taxIncluded, lines };
}

function tidy(s) {
  s = s.replace(/[|{}[\]<>~`^]/g, '').replace(/\s+/g, ' ').trim();
  if (s === s.toUpperCase() && /[A-Z]{2}/.test(s)) s = s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  return s.slice(0, 50);
}

function findDate(s) {
  let m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const mo = Number(m[2]), d = Number(m[1]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y > 2000 && y < 2100) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}
