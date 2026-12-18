// CSV: read bank statements (any common UK layout) and write group exports.

/** Parse CSV text into rows of strings (handles quotes, commas and newlines inside quotes, ; or tab separators). */
export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = [',', ';', '\t'].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x.trim())) rows.push(row);
  return rows;
}

const H = {
  date: /^(transaction )?date|^date|posted|completed date|started date/i,
  desc: /desc|name|merchant|payee|narrative|details|counter ?party|reference|memo|transaction$/i,
  amount: /^amount|^value|amount \(|^(gbp|eur|usd)$|^sum/i,
  out: /paid out|money out|debit|withdrawal|spent|out$/i,
  in: /paid in|money in|credit|deposit|in$/i,
  cur: /currency|^ccy/i,
};

/** Read a bank statement: returns {txns: [{date, desc, minorAbs, out, cur?}], cols} or {error}. */
export function readStatement(text, toMinor, defCur) {
  const rows = parseCSV(text);
  if (rows.length < 1) return { error: 'The file is empty.' };
  // Header row: the first row with a date-ish and an amount-ish column name.
  let hi = rows.findIndex(r => r.some(c => H.date.test(c.trim())) && r.some(c => H.amount.test(c.trim()) || H.out.test(c.trim())));
  let cols;
  if (hi >= 0) {
    const h = rows[hi].map(c => c.trim());
    const find = re => h.findIndex(c => re.test(c));
    cols = { date: find(H.date), desc: -1, amount: find(H.amount), out: find(H.out), in: find(H.in), cur: find(H.cur) };
    // Prefer the most descriptive text column: Name/Merchant over Reference.
    for (const re of [/merchant|payee|counter ?party|^name$/i, /desc|narrative|details/i, H.desc]) { const i = find(re); if (i >= 0 && i !== cols.date) { cols.desc = i; break; } }
  } else {
    // No header (HSBC style): date, description, amount.
    hi = -1;
    const r = rows[0];
    cols = { date: r.findIndex(c => parseDate(c)), desc: -1, amount: -1, out: -1, in: -1, cur: -1 };
    cols.amount = r.length - 1 - [...r].reverse().findIndex(c => /^-?[£$€]?-?[\d,]+\.\d{2}$/.test(c.trim()));
    cols.desc = r.findIndex((c, i) => i !== cols.date && i !== cols.amount && /[a-z]/i.test(c));
  }
  if (cols.date < 0 || (cols.amount < 0 && cols.out < 0)) return { error: 'Couldn\'t find date and amount columns in this file.' };
  const txns = [];
  for (const r of rows.slice(hi + 1)) {
    const date = parseDate(r[cols.date] || '');
    if (!date) continue;
    const cur = (cols.cur >= 0 && /^[A-Z]{3}$/.test((r[cols.cur] || '').trim())) ? r[cols.cur].trim() : defCur;
    let v = null;
    if (cols.amount >= 0 && (r[cols.amount] || '').trim()) v = toMinor(r[cols.amount], cur);
    else {
      const o = cols.out >= 0 ? toMinor(r[cols.out], cur) : null, i = cols.in >= 0 ? toMinor(r[cols.in], cur) : null;
      if (o) v = -Math.abs(o); else if (i) v = Math.abs(i);
    }
    if (v == null || v === 0) continue;
    const desc = (r[cols.desc] || '').replace(/\s+/g, ' ').trim() || 'Bank transaction';
    txns.push({ date, desc, minorAbs: Math.abs(v), out: v < 0, cur });
  }
  if (!txns.length) return { error: 'No transactions found in this file.' };
  return { txns, cols };
}

/** "17/12/2026", "2026-12-17", "17 Dec 2026", "17-12-26" -> "2026-12-17" (UK day-first). */
export function parseDate(s) {
  s = (s || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return valid(y, m[2], m[1]); }
  m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{2,4})/);
  if (m) {
    const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase()) + 1;
    if (mon) return valid(m[3].length === 2 ? '20' + m[3] : m[3], mon, m[1]);
  }
  return null;
}
function valid(y, m, d) {
  m = Number(m); d = Number(d);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function toCSV(rows) {
  return rows.map(r => r.map(c => {
    const s = c == null ? '' : String(c);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n') + '\r\n';
}
