// "Convert to one currency": turn every balance in a group into a single currency at today's rates.
// It's saved as conversion records that everyone in the group sees (each can be undone from the list).
import * as store from '../store.js';
import { S, view } from '../store.js';
import { newId } from '../crypto.js';
import { fmt, convert, makeConversion, COMMON_CURRENCIES, currencyName } from '../money.js';
import { rate, rates, loadRates, ratesLine, rateText } from '../fx.js';
import { html, useState, useStore, sheet, toast } from './common.js';

/** Currencies the group has balances in, the group's own currency first. */
export function balanceCurs(v) {
  return Object.keys(v.ledger.net).filter(c => Object.values(v.ledger.net[c]).some(x => x))
    .sort((a, b) => (b === v.group.cur) - (a === v.group.cur) || a.localeCompare(b));
}

/** Worth offering? (More than one currency, or everything in a currency other than the group's.) */
export function canConvert(v) {
  const curs = balanceCurs(v);
  return curs.length > 1 || (curs.length === 1 && curs[0] !== v.group.cur);
}

/** Someone's balances in several currencies added up in one, at today's rates (display only), or null. */
export function totalIn(net, to) {
  let t = 0;
  for (const [c, x] of Object.entries(net)) {
    if (!x) continue;
    const y = convert(x, c, to, rates());
    if (y == null) return null;
    t += y;
  }
  return t;
}

export function convertSheet(gid) {
  loadRates();
  sheet(close => html`<${ConvertSheet} gid=${gid} close=${close} />`);
}

function ConvertSheet({ gid, close }) {
  useStore();
  const v = view(gid);
  const curs = balanceCurs(v);
  const suggest = [...new Set([v.group.cur, ...curs, S.profile?.homeCur].filter(Boolean))];
  const [target, setTarget] = useState(v.group.cur);
  const from = curs.filter(c => c !== target);
  const missing = from.filter(c => rate(c, target) == null);
  // Everyone's balance afterwards: exactly what the conversion records will add up to.
  const after = { ...(v.ledger.net[target] || {}) };
  if (!missing.length) {
    for (const c of from) {
      for (const [m, x] of Object.entries(makeConversion(v.ledger, c, target, rate(c, target)).netTo)) after[m] = (after[m] || 0) + x;
    }
  }
  const mine = v.me ? after[v.me] || 0 : null;
  const doIt = () => {
    for (const c of from) {
      const led = view(gid).ledger;
      store.put(gid, newId(), { t: 'fx', ...makeConversion(led, c, target, rate(c, target)) });
    }
    close();
    toast(`All balances are now in ${target}`);
  };
  return html`<h2>Convert to one currency</h2>
    <p class="muted" style="margin:0 4px 12px">${curs.length > 1 ? `Balances are in ${curs.slice(0, -1).join(', ')} and ${curs.at(-1)}.` : `Balances are in ${curs[0] || target}.`} Pick the currency everyone settles up in.</p>
    <div class="curpick">
      ${suggest.map(c => html`<button class=${'chip' + (c === target ? ' on' : '')} onClick=${() => setTarget(c)}>${c}</button>`)}
      <select class=${'chip' + (suggest.includes(target) ? '' : ' on')} aria-label="Another currency" value=${suggest.includes(target) ? '' : target}
        onChange=${e => e.target.value && setTarget(e.target.value)}>
        <option value="">Other…</option>
        ${COMMON_CURRENCIES.filter(c => !suggest.includes(c)).map(c => html`<option value=${c}>${c} · ${currencyName(c)}</option>`)}
      </select>
    </div>
    ${!from.length ? html`<div class="note">Everything is already in ${target}.</div>`
      : missing.length ? html`<div class="note err">No exchange rate for ${missing.join(', ')} yet. Connect to the internet and try again.</div>`
      : html`<div class="card pad" style="margin:4px 0 8px">
          ${from.map(c => html`<div>${rateText(c, target)}</div>`)}
          ${mine != null && html`<div class=${mine > 0 ? 'pos' : mine < 0 ? 'neg' : ''} style="margin-top:10px;font-weight:700;font-size:17px">
            ${mine > 0 ? `You'll be owed ${fmt(mine, target)}` : mine < 0 ? `You'll owe ${fmt(-mine, target)}` : 'You\'ll be settled up'}</div>`}
          <div class="muted small" style="margin-top:6px">${ratesLine()}</div>
        </div>`}
    <p class="muted small" style="margin:0 4px 4px">Everyone in the group sees the change, and anyone can undo it from the expense list.</p>
    <div class="btns"><button class="btn alt" onClick=${close}>Cancel</button>
      <button class="btn" disabled=${!from.length || missing.length > 0} onClick=${doIt}>Convert to ${target}</button></div>`;
}
