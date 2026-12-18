// Money maths: amounts are whole minor units (pence, cents) per currency, never floats.
// Splits, balances, who-owes-whom (plain and simplified) and currency conversion records.

export const COMMON_CURRENCIES = ['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK',
  'HUF', 'ISK', 'JPY', 'CNY', 'HKD', 'SGD', 'INR', 'THB', 'KHR', 'LAK', 'IDR', 'MYR', 'PHP', 'VND', 'KRW', 'TWD', 'LKR', 'TRY', 'AED', 'ZAR',
  'MXN', 'BRL', 'ARS', 'CLP', 'COP', 'PEN', 'ILS', 'EGP', 'MAD', 'KES', 'NGN', 'RON', 'BGN', 'RSD', 'UAH', 'GEL'];

// Currencies whose official minor unit is never used in practice: prices are whole numbers (៛4,000).
const WHOLE = new Set(['KHR', 'LAK']);
const decCache = new Map();
export function decimals(cur) {
  let d = decCache.get(cur);
  if (d === undefined && WHOLE.has(cur)) decCache.set(cur, d = 0);
  if (d === undefined) {
    try { d = new Intl.NumberFormat('en', { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits; }
    catch { d = 2; }
    decCache.set(cur, d);
  }
  return d;
}

let curNames;
export function currencyName(cur) {
  try { curNames ??= new Intl.DisplayNames(['en-GB'], { type: 'currency' }); return curNames.of(cur) || cur; }
  catch { return cur; }
}

/** Parse what someone typed ("12.5", "£1,234.50", "12,50") into minor units, or null. */
export function toMinor(text, cur) {
  if (text == null) return null;
  let s = String(text).trim().replace(/[^\d.,\-]/g, '');
  if (!s || s === '-' ) return null;
  const neg = s.startsWith('-');
  s = s.replace(/-/g, '');
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  // A comma followed by exactly 1-2 digits at the end is a decimal comma ("12,50"); otherwise commas group thousands.
  if (lastComma > lastDot && /,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(s) || s === '.' || s === '') return null;
  const d = decimals(cur);
  const [ip, fp = ''] = s.split('.');
  const frac = (fp + '0'.repeat(d)).slice(0, d);
  const rest = fp.slice(d);
  let v = Number(ip || '0') * 10 ** d + Number(frac || '0');
  if (rest && Number(rest[0]) >= 5) v += 1; // round half up on extra digits
  return neg ? -v : v;
}

/** Minor units -> "12.50" (no symbol), for input boxes. */
export function minorToInput(minor, cur) {
  const d = decimals(cur);
  if (minor == null) return '';
  const neg = minor < 0, a = Math.abs(minor);
  const s = d ? `${Math.floor(a / 10 ** d)}.${String(a % 10 ** d).padStart(d, '0')}` : String(a);
  return (neg ? '-' : '') + s;
}

const fmtCache = new Map();
/** Minor units -> "£12.50". */
export function fmt(minor, cur, { sign = false, compact = false } = {}) {
  const key = cur + (compact ? 'c' : '');
  let f = fmtCache.get(key);
  if (!f) {
    try {
      const d = decimals(cur);
      f = new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol',
        ...(compact ? { notation: 'compact', maximumFractionDigits: 1 } : { minimumFractionDigits: d, maximumFractionDigits: d }) });
    } catch { f = { format: v => `${cur} ${v.toFixed(2)}` }; }
    fmtCache.set(key, f);
  }
  const v = minor / 10 ** decimals(cur);
  const s = f.format(Math.abs(v));
  return (minor < 0 ? '−' : sign && minor > 0 ? '+' : '') + s;
}

/**
 * Split `total` into whole units proportional to `weights` (largest remainder method).
 * The parts always add up to exactly `total`; leftover units go to the largest fractions, ties to the earliest.
 */
export function allocate(total, weights) {
  const n = weights.length;
  if (!n) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const neg = total < 0, t = Math.abs(total);
  const raw = weights.map(w => (t * w) / sum);
  const out = raw.map(Math.floor);
  let left = t - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k = (k + 1) % n, left--) out[order[k][1]] += 1;
  return neg ? out.map(x => -x) : out;
}

export const SPLIT_MODES = [
  ['equal', 'Equally'], ['exact', 'Exact amounts'], ['percent', 'Percentages'],
  ['shares', 'Shares'], ['adjust', 'Adjustments'], ['items', 'By item'],
];

/**
 * Work out what each person owes for one expense.
 * split: {mode, who: [ids] (equal/adjust), amounts: {id: minor} (exact), pct: {id: n} (percent),
 *         shares: {id: n} (shares), adj: {id: minor} (adjust), items: [{name, minor, who: [ids]}],
 *         extras: [{label, minor}] (tax/service/tip/discount, shared in proportion to items)}
 * Returns {owed: {id: minor}, total, error}. For 'items' the total comes from the items + extras.
 */
export function computeSplit(total, split, memberOrder = []) {
  const ord = ids => memberOrder.length ? [...ids].sort((a, b) => idx(a) - idx(b)) : [...ids];
  const idx = id => { const i = memberOrder.indexOf(id); return i < 0 ? 1e9 : i; };
  const owed = {};
  const mode = split?.mode || 'equal';
  if (mode === 'equal') {
    const who = ord(split.who || []);
    if (!who.length) return { owed, total, error: 'Choose at least one person' };
    allocate(total, who.map(() => 1)).forEach((v, i) => { owed[who[i]] = v; });
    return { owed, total };
  }
  if (mode === 'exact') {
    let sum = 0;
    for (const [id, v] of Object.entries(split.amounts || {})) if (v) { owed[id] = v; sum += v; }
    if (sum !== total) return { owed, total, error: 'diff', diff: total - sum };
    return { owed, total };
  }
  if (mode === 'percent' || mode === 'shares') {
    const src = (mode === 'percent' ? split.pct : split.shares) || {};
    const ids = ord(Object.keys(src).filter(id => Number(src[id]) > 0));
    const w = ids.map(id => Number(src[id]));
    const sum = w.reduce((a, b) => a + b, 0);
    if (!ids.length) return { owed, total, error: 'Give at least one person a share' };
    if (mode === 'percent' && Math.abs(sum - 100) > 0.001) return { owed, total, error: 'pct', diff: 100 - sum };
    allocate(total, w).forEach((v, i) => { owed[ids[i]] = v; });
    return { owed, total };
  }
  if (mode === 'adjust') {
    const who = ord(split.who || []);
    if (!who.length) return { owed, total, error: 'Choose at least one person' };
    const adj = split.adj || {};
    const adjSum = who.reduce((a, id) => a + (adj[id] || 0), 0);
    allocate(total - adjSum, who.map(() => 1)).forEach((v, i) => { owed[who[i]] = v + (adj[who[i]] || 0); });
    if (Object.values(owed).some(v => v < 0)) return { owed, total, error: 'Adjustments are bigger than the bill' };
    return { owed, total };
  }
  if (mode === 'items') {
    const sub = {};
    let itemsSum = 0;
    for (const it of split.items || []) {
      const who = ord(it.who || []);
      itemsSum += it.minor;
      if (!who.length) return { owed, total, error: `Choose who had "${it.name || 'an item'}"` };
      allocate(it.minor, who.map(() => 1)).forEach((v, i) => { sub[who[i]] = (sub[who[i]] || 0) + v; });
    }
    const ids = ord(Object.keys(sub));
    const extrasSum = (split.extras || []).reduce((a, e) => a + (e.minor || 0), 0);
    const ex = allocate(extrasSum, ids.map(id => Math.max(sub[id], 0)));
    ids.forEach((id, i) => { owed[id] = sub[id] + (ex[i] || 0); });
    const t = itemsSum + extrasSum;
    if (!ids.length) return { owed, total: t, error: 'Add at least one item' };
    return { owed, total: t };
  }
  return { owed, total, error: 'Unknown split' };
}

/** Who paid: {id: minor}; one payer gets the whole amount. Error unless the parts add up. */
export function checkPaid(paid, total) {
  const sum = Object.values(paid || {}).reduce((a, b) => a + b, 0);
  return sum === total ? null : total - sum;
}

/**
 * Balances for one group from its records (already filtered to live ones).
 * Returns {net: {cur: {id: minor}}, pairs: {cur: {"a>b": minor}}} where a positive net means
 * "is owed money" and pairs["a>b"] is what a owes b before netting.
 */
export function ledger(expenses, payments, conversions = []) {
  const net = {}, pairs = {};
  const addNet = (cur, id, v) => { const n = net[cur] ??= {}; n[id] = (n[id] || 0) + v; };
  const addPair = (cur, a, b, v) => { if (!v || a === b) return; const p = pairs[cur] ??= {}; p[`${a}>${b}`] = (p[`${a}>${b}`] || 0) + v; };
  for (const e of expenses) {
    const cur = e.cur;
    const ids = new Set([...Object.keys(e.paid || {}), ...Object.keys(e.owed || {})]);
    const debtors = [], creditors = [];
    for (const id of ids) {
      const d = (e.paid?.[id] || 0) - (e.owed?.[id] || 0);
      addNet(cur, id, d);
      if (d < 0) debtors.push([id, -d]); else if (d > 0) creditors.push([id, d]);
    }
    // Each debtor owes the payers in proportion to what each payer is still out of pocket. Working from the
    // remaining amounts means the pennies come out exact both ways (the last debtor takes exactly what's left).
    const left = creditors.map(c => c[1]);
    for (const [did, debt] of debtors) {
      allocate(debt, left).forEach((v, i) => { addPair(cur, did, creditors[i][0], v); left[i] -= v; });
    }
  }
  for (const p of payments) {
    addNet(p.cur, p.from, p.minor);
    addNet(p.cur, p.to, -p.minor);
    addPair(p.cur, p.to, p.from, p.minor); // paying someone back = they now "owe" you that much against the debt
  }
  for (const c of conversions) applyConversion(net, pairs, c, addNet, addPair);
  return { net, pairs };
}

function applyConversion(net, pairs, c, addNet, addPair) {
  for (const [id, v] of Object.entries(c.net || {})) addNet(c.from, id, -v);
  for (const [id, v] of Object.entries(c.netTo || {})) addNet(c.to, id, v);
  for (const [k, v] of Object.entries(c.pairs || {})) { const [a, b] = k.split('>'); addPair(c.from, a, b, -v); }
  for (const [k, v] of Object.entries(c.pairsTo || {})) { const [a, b] = k.split('>'); addPair(c.to, a, b, v); }
}

/** Who pays whom, per currency. simplify=true: fewest payments (greedy); false: net each pair. */
export function debts({ net, pairs }, simplify) {
  const out = [];
  if (simplify) {
    for (const [cur, n] of Object.entries(net)) {
      const cred = [], debt = [];
      for (const [id, v] of Object.entries(n)) if (v > 0) cred.push([id, v]); else if (v < 0) debt.push([id, -v]);
      cred.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      debt.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      let i = 0, j = 0;
      while (i < debt.length && j < cred.length) {
        const x = Math.min(debt[i][1], cred[j][1]);
        if (x > 0) out.push({ from: debt[i][0], to: cred[j][0], minor: x, cur });
        debt[i][1] -= x; cred[j][1] -= x;
        if (!debt[i][1]) i++;
        if (!cred[j][1]) j++;
      }
    }
  } else {
    for (const [cur, p] of Object.entries(pairs)) {
      const seen = new Set();
      for (const k of Object.keys(p)) {
        const [a, b] = k.split('>');
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const d = (p[`${a}>${b}`] || 0) - (p[`${b}>${a}`] || 0);
        if (d > 0) out.push({ from: a, to: b, minor: d, cur });
        else if (d < 0) out.push({ from: b, to: a, minor: -d, cur });
      }
    }
  }
  return out.sort((x, y) => (x.cur < y.cur ? -1 : x.cur > y.cur ? 1 : y.minor - x.minor));
}

/** Convert minor units between currencies with a rate table {CUR: units per 1 base}. */
export function convert(minor, from, to, rates) {
  if (from === to) return minor;
  if (!rates || !rates[from] || !rates[to]) return null;
  const v = (minor / 10 ** decimals(from)) * (rates[to] / rates[from]);
  return Math.round(v * 10 ** decimals(to));
}

/**
 * A "convert all debts in `from` to `to`" record (what Splitwise Pro does with today's rate).
 * Takes the current ledger and returns the conversion's fields; nets and pairs still add up to zero.
 */
export function makeConversion(led, from, to, rate) {
  const conv = v => Math.round((v / 10 ** decimals(from)) * rate * 10 ** decimals(to));
  // Nets always equal what the pairs add up to, so convert the pairs and rebuild the nets from them:
  // both views then agree to the penny and still sum to zero.
  const pairs = {}, pairsTo = {}, netTo = {};
  for (const [k, v] of Object.entries(led.pairs[from] || {})) {
    if (!v) continue;
    pairs[k] = v; pairsTo[k] = conv(v);
    const [a, b] = k.split('>');
    netTo[a] = (netTo[a] || 0) - pairsTo[k];
    netTo[b] = (netTo[b] || 0) + pairsTo[k];
  }
  const net = Object.fromEntries(Object.entries(led.net[from] || {}).filter(([, v]) => v));
  return { from, to, rate, net, netTo, pairs, pairsTo };
}
