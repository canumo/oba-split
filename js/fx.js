// Exchange rates (free, no key), tried in order:
//   open.er-api.com (166 currencies, published daily ~00:00 UTC),
//   currency-api (300+ currencies incl. riel, daily; two mirrors),
//   Frankfurter (ECB reference rates: ~30 currencies, no riel).
// Kept on the phone so conversions still work offline (abroad, no data) with the last rates.
import { kvGet, kvSet, emit } from './store.js';

let cache = null; // {base: 'EUR', rates: {CUR: per 1 EUR}, at: fetched ms, updated: published ms, source}
let inflight = null;
const MAX_AGE = 6 * 3600e3;

export function rates() { return cache?.rates || null; }
export function ratesInfo() { return cache; }

const lower = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toUpperCase(), v]));
const SOURCES = [
  async () => {
    const j = await getJSON('https://open.er-api.com/v6/latest/EUR');
    if (j.result !== 'success') throw new Error('er-api');
    return { rates: j.rates, source: 'open.er-api.com', updated: j.time_last_update_unix * 1000 };
  },
  ...['https://latest.currency-api.pages.dev/v1/currencies/eur.json',
    'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/eur.json'].map(url => async () => {
    const j = await getJSON(url);
    if (!j.eur?.gbp) throw new Error('currency-api');
    return { rates: { ...lower(j.eur), EUR: 1 }, source: 'currency-api', updated: Date.parse(j.date + 'T00:00:00Z') };
  }),
  async () => {
    const j = await getJSON('https://api.frankfurter.dev/v1/latest?base=EUR');
    return { rates: { ...j.rates, EUR: 1 }, source: 'Frankfurter (ECB)', updated: Date.parse(j.date + 'T16:00:00Z') };
  },
];

async function getJSON(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

/** Load cached rates, fetching fresh ones if they're over 6 hours old (or `force`). Never throws. */
export function loadRates({ force = false } = {}) {
  if (inflight) return inflight;
  inflight = (async () => {
    if (!cache) cache = (await kvGet('fx')) || null;
    if (!force && cache?.updated && Date.now() - cache.at < MAX_AGE) return cache.rates;
    if (!navigator.onLine) return cache?.rates || null;
    for (const src of SOURCES) {
      try {
        const got = await src();
        // A newer reading never loses a currency the older one had (the fallbacks cover fewer).
        const keep = cache?.rates && got.source !== cache.source ? cache.rates : {};
        cache = { base: 'EUR', at: Date.now(), ...got, rates: { ...keep, ...got.rates } };
        await kvSet('fx', cache);
        emit();
        return cache.rates;
      } catch { /* try the next source */ }
    }
    return cache?.rates || null;
  })().finally(() => { inflight = null; });
  return inflight;
}

/** Units of `to` per 1 `from`, or null. */
export function rate(from, to) {
  const r = cache?.rates;
  if (from === to) return 1;
  if (!r?.[from] || !r?.[to]) return null;
  return r[to] / r[from];
}

/** "Rates from open.er-api.com, published 18 Dec, 00:02" (or why there are none). */
export function ratesLine() {
  if (!cache) return navigator.onLine ? 'Getting exchange rates…' : 'No exchange rates yet: connect to the internet once.';
  const when = new Date(cache.updated || cache.at);
  const d = when.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const old = Date.now() - (cache.updated || cache.at) > 3 * 86400e3;
  return `Rates from ${cache.source}, published ${d}${old ? ' (old: go online to refresh)' : ''}.`;
}

/** Nice rate text: "1 GBP = 5,196 KHR", "1 JPY = 0.0048 GBP". */
export function rateText(from, to, fixed) {
  const r = fixed ?? rate(from, to); // `fixed`: the rate a conversion was made at
  if (r == null) return `no rate for ${from !== 'EUR' && !cache?.rates?.[from] ? from : to}`;
  // Whole numbers for big rates (5,196), else four significant figures (43.49, 0.8388, 0.0001924).
  const n = r >= 1000 ? r.toLocaleString('en-GB', { maximumFractionDigits: 0 }) : r.toLocaleString('en-GB', { maximumSignificantDigits: 4 });
  return `1 ${from} = ${n} ${to}`;
}
