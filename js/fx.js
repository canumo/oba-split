// Exchange rates (free, no key): open.er-api.com (160+ currencies, daily), else Frankfurter (ECB).
// Kept on the phone so conversions still work offline with the last rates.
import { kvGet, kvSet, emit } from './store.js';

let cache = null; // {base: 'EUR', rates: {CUR: per 1 EUR}, at: ms, source}
const MAX_AGE = 12 * 3600e3;

export function rates() { return cache?.rates || null; }
export function ratesInfo() { return cache; }

export async function loadRates({ force = false } = {}) {
  if (!cache) cache = (await kvGet('fx')) || null;
  if (!force && cache && Date.now() - cache.at < MAX_AGE) return cache.rates;
  if (!navigator.onLine) return cache?.rates || null;
  const sources = [
    async () => {
      const r = await fetch('https://open.er-api.com/v6/latest/EUR');
      const j = await r.json();
      if (j.result !== 'success') throw new Error('er-api');
      return { rates: j.rates, source: 'open.er-api.com', day: j.time_last_update_utc };
    },
    async () => {
      const r = await fetch('https://api.frankfurter.dev/v1/latest?base=EUR');
      const j = await r.json();
      return { rates: { ...j.rates, EUR: 1 }, source: 'Frankfurter (ECB)', day: j.date };
    },
  ];
  for (const src of sources) {
    try {
      const got = await src();
      cache = { base: 'EUR', at: Date.now(), ...got };
      await kvSet('fx', cache);
      emit();
      return cache.rates;
    } catch { /* try the next source */ }
  }
  return cache?.rates || null;
}

/** Units of `to` per 1 `from`, or null. */
export function rate(from, to) {
  const r = cache?.rates;
  if (from === to) return 1;
  if (!r?.[from] || !r?.[to]) return null;
  return r[to] / r[from];
}
