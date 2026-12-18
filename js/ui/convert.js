// "Convert to one currency": turn every balance in a group into a single currency at today's rates.
// It's saved as conversion records that everyone in the group sees (each can be undone from the list).
import * as store from '../store.js';
import { S, view } from '../store.js';
import { newId } from '../crypto.js';
import { fmt, convert, makeConversion, ledger, COMMON_CURRENCIES, currencyName } from '../money.js';
import { rate, rates, loadRates, ratesLine, rateText } from '../fx.js';
import { html, useState, useStore, sheet, toast, balanceLines, Icon } from './common.js';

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
    const batch = newId(); // one tap = one batch, so "back to original currencies" undoes it as a whole
    for (const c of from) {
      const led = view(gid).ledger;
      store.put(gid, newId(), { t: 'fx', batch, ...makeConversion(led, c, target, rate(c, target)) });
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
      <button class="btn" disabled=${!from.length || missing.length > 0} onClick=${doIt}>Convert to ${target}</button></div>
    ${v.conversions.length > 0 && html`<button class="link icon" style="display:flex;margin:0 auto" onClick=${() => { close(); setTimeout(() => revertSheet(gid), 50); }}>
      <${Icon} n="restore" />Back to the original currencies instead</button>`}`;
}

// ---------- going back ----------
/** Conversions made in one go, oldest first. (Before batch ids: same person, same target, within 5 seconds.) */
function batches(v) {
  const out = [];
  for (const c of v.conversions) {
    const last = out.at(-1), p = last?.at(-1);
    const same = p && (c.batch || p.batch ? c.batch === p.batch : c.to === p.to && c.createdBy === p.createdBy && c.createdAt - p.createdAt < 5000);
    if (same) last.push(c); else out.push([c]);
  }
  return out;
}

/** Worth offering? (A conversion is in force and someone still owes something.) */
export function canRevert(v) {
  return v.conversions.length > 0 && balanceCurs(v).length > 0;
}

/**
 * Undo conversions: everything (back to the currencies the expenses were in), or from the one holding
 * `fromId` onwards. Later conversions were worked out on top of earlier ones, so they go too.
 */
export function revertSheet(gid, fromId) {
  sheet(close => html`<${RevertSheet} gid=${gid} fromId=${fromId} close=${close} />`);
}

function RevertSheet({ gid, fromId, close }) {
  useStore();
  const v = view(gid);
  const bs = batches(v);
  const i = Math.max(0, fromId ? bs.findIndex(b => b.some(c => c.id === fromId)) : 0);
  const undo = bs.slice(i).flat(), keep = bs.slice(0, i).flat();
  if (!undo.length) {
    return html`<h2>No conversions</h2><p class="muted" style="margin:0 4px 16px">Balances in this group are already in the currencies the expenses were in.</p>
      <div class="btns"><button class="btn" onClick=${close}>OK</button></div>`;
  }
  const all = i === 0;
  const led = ledger(v.expenses, v.payments, keep);
  const mine = v.me ? Object.fromEntries(Object.entries(led.net).map(([c, n]) => [c, n[v.me] || 0])) : null;
  const later = [...v.expenses, ...v.payments].some(r => r.createdAt > undo[0].createdAt);
  const day = ms => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const who = id => id === v.me ? 'you' : v.name(id) || 'someone';
  const doIt = () => {
    const ids = undo.map(c => c.id);
    for (const id of ids) store.remove(gid, id);
    close();
    toast(all ? 'Back to the original currencies' : 'Conversion undone', { label: 'Undo', run: () => ids.forEach(id => store.restore(gid, id)) });
  };
  return html`<h2>${all ? 'Back to the original currencies?' : 'Undo this conversion?'}</h2>
    <p class="muted" style="margin:0 4px 12px">${all ? 'Balances go back to the currencies the expenses were in.' : 'Those balances go back to the currency they were in before.'}
      ${undo.length > 1 ? ' This undoes:' : ''}</p>
    <div class="card pad" style="margin:0 0 10px">
      ${undo.map(c => html`<div>${c.from} → ${c.to} <span class="muted small">· ${day(c.createdAt)}, by ${who(c.createdBy)}</span></div>`)}
      ${mine && html`<div class="muted small" style="margin-top:10px">Your balance afterwards</div>
        ${balanceLines(mine, v.group.cur).map(l => html`<div class=${l.cls} style="font-weight:700">${l.text[0].toUpperCase() + l.text.slice(1)}</div>`)}`}
    </div>
    ${later && html`<div class="note">Expenses and payments added since the conversion stay in their own currency, so some balances may show in two currencies.</div>`}
    <div class="btns"><button class="btn alt" onClick=${close}>Cancel</button>
      <button class="btn" onClick=${doIt}>${all ? 'Go back' : 'Undo'}</button></div>`;
}
