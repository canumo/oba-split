// Settle up (record a payment, send a reminder) and the group's balances (incl. converting currencies).
import * as store from '../store.js';
import { S, view, today } from '../store.js';
import { newId } from '../crypto.js';
import { fmt, toMinor, minorToInput, makeConversion, convert, COMMON_CURRENCIES } from '../money.js';
import { rate, loadRates, rates, ratesInfo } from '../fx.js';
import { html, useState, useEffect, useStore, go, back, replace, leaveTo, Icon, Avatar, toast, sheet, confirmSheet, shareText } from './common.js';
import { TopBar } from './group.js';

export function SettleUp({ route }) {
  useStore();
  const v = view(route.gid);
  const old = route.id ? v.G.recs.get(route.id)?.data : null;
  const [form, setForm] = useState(() => old ? { from: old.from, to: old.to, amt: minorToInput(old.minor, old.cur), cur: old.cur, date: old.date, note: old.note || '' }
    : route.from ? { from: route.from, to: route.to, amt: minorToInput(route.minor, route.cur), cur: route.cur, date: today(), note: '' } : null);
  const [err, setErr] = useState('');
  const debts = [...v.debts].sort((a, b) => ((b.from === v.me || b.to === v.me) - (a.from === v.me || a.to === v.me)));
  const nm = id => id === v.me ? 'You' : v.name(id);
  const obj = id => id === v.me ? 'you' : v.name(id);

  if (!form) {
    return html`<div class="screen nopad"><${TopBar} title="Settle up" />
      <div class="body">
        ${!debts.length ? html`<div class="empty"><div class="big">🎉</div><b>Everyone is settled up</b></div>`
          : html`<p class="muted" style="margin:0 4px 12px">Choose a payment to record${v.group.simplify !== false ? ' (debts are simplified)' : ''}.</p>
            <div class="card">${debts.map(d => html`<button class="row" onClick=${() => setForm({ from: d.from, to: d.to, amt: minorToInput(d.minor, d.cur), cur: d.cur, date: today(), note: '' })}>
              <${Avatar} m=${v.members.get(d.from)} size="sm" /><${Icon} n="chevron" size=${16} /><${Avatar} m=${v.members.get(d.to)} size="sm" />
              <div class="main"><div class="s wrap" style="color:var(--ink)"><b>${nm(d.from)}</b> ${d.from === v.me ? 'owe' : 'owes'} <b>${obj(d.to)}</b></div></div>
              <div class="end"><div class=${'amt ' + (d.from === v.me ? 'neg' : d.to === v.me ? 'pos' : '')}>${fmt(d.minor, d.cur)}</div></div>
            </button>`)}</div>
            ${debts.some(d => d.to === v.me) && html`<div class="section">Send a reminder</div><div class="card">${debts.filter(d => d.to === v.me).map(d => html`
              <button class="row" onClick=${() => shareText(`Hi ${v.name(d.from)}, a friendly reminder from Oba Split: you owe me ${fmt(d.minor, d.cur)} in “${v.group.name}”. Thanks!`)}>
                <${Avatar} m=${v.members.get(d.from)} size="sm" /><div class="main"><div class="t">Remind ${v.name(d.from)}</div><div class="s">${fmt(d.minor, d.cur)}</div></div><${Icon} n="send" /></button>`)}</div>`}`}
        <button class="btn alt" style="margin-top:12px" onClick=${() => setForm({ from: v.me, to: v.memberList.find(m => m.id !== v.me)?.id, amt: '', cur: v.group.cur, date: today(), note: '' })}>Record a different payment</button>
      </div></div>`;
  }

  const ms = v.memberList;
  const save = () => {
    const minor = toMinor(form.amt, form.cur);
    if (!minor || minor <= 0) return setErr('Enter the amount paid.');
    if (form.from === form.to) return setErr('Choose two different people.');
    store.put(route.gid, old?.id || newId(), { ...(old || {}), t: 'payment', from: form.from, to: form.to, minor, cur: form.cur, date: form.date, note: form.note.trim() });
    toast(old ? 'Payment saved' : `${nm(form.from)} paid ${form.to === v.me ? 'you' : v.name(form.to)} ${fmt(minor, form.cur)}`);
    if (old) back(); else leaveTo({ name: 'group', gid: route.gid });
  };
  const pick = key => sheet(close => html`<h2>${key === 'from' ? 'Who paid?' : 'Who got the money?'}</h2><div class="card">${ms.map(m => html`
    <button class="row" onClick=${() => { setForm({ ...form, [key]: m.id }); close(); }}><${Avatar} m=${m} /><div class="main"><div class="t">${nm(m.id)}</div></div>${form[key] === m.id ? html`<${Icon} n="check" />` : ''}</button>`)}</div>`);
  return html`<div class="screen nopad"><${TopBar} title=${old ? 'Edit payment' : 'Record a payment'} />
    <div class="body">
      <div style="display:flex;align-items:center;justify-content:center;gap:18px;margin:8px 0 18px">
        <button class="link" style="text-align:center" onClick=${() => pick('from')}><${Avatar} m=${v.members.get(form.from)} size="lg" /><div style="color:var(--ink)">${nm(form.from)}</div></button>
        <div style="font-size:28px">→</div>
        <button class="link" style="text-align:center" onClick=${() => pick('to')}><${Avatar} m=${v.members.get(form.to)} size="lg" /><div style="color:var(--ink)">${nm(form.to)}</div></button>
      </div>
      <div class="amountline" style="margin-bottom:12px">
        <select class="cur" value=${form.cur} onChange=${e => setForm({ ...form, cur: e.target.value })}>${[...new Set([form.cur, v.group.cur, ...COMMON_CURRENCIES])].map(c => html`<option value=${c}>${c}</option>`)}</select>
        <input class="input" inputmode="decimal" value=${form.amt} placeholder="0.00" onInput=${e => setForm({ ...form, amt: e.target.value })} /></div>
      <label class="field"><span>Date</span><input class="input" type="date" value=${form.date} onInput=${e => setForm({ ...form, date: e.target.value })} /></label>
      <label class="field"><span>Note (optional)</span><input class="input" value=${form.note} placeholder="e.g. Bank transfer" onInput=${e => setForm({ ...form, note: e.target.value })} /></label>
      <p class="muted small" style="margin:0 4px 12px">This only records the payment. Send the money however you like (bank transfer, cash…).</p>
      ${err && html`<div class="note err">${err}</div>`}
      <button class="btn" onClick=${save}>${old ? 'Save payment' : 'Record payment'}</button>
    </div></div>`;
}

export function BalancesScreen({ route }) {
  useStore();
  const v = view(route.gid);
  const [, setTick] = useState(0);
  useEffect(() => { loadRates().then(() => setTick(t => t + 1)); }, []);
  const curs = Object.keys(v.ledger.net).filter(c => Object.values(v.ledger.net[c]).some(x => x))
    .sort((a, b) => (a === v.group.cur ? -1 : b === v.group.cur ? 1 : a.localeCompare(b)));
  const nm = id => id === v.me ? 'You' : v.name(id);
  const obj = id => id === v.me ? 'you' : v.name(id);
  const target = v.group.cur;
  const others = curs.filter(c => c !== target);
  const convertAll = () => {
    const missing = others.filter(c => rate(c, target) == null);
    if (missing.length) { toast(`No exchange rate for ${missing.join(', ')} (are you online?)`); return; }
    confirmSheet({
      title: `Convert all debts to ${target}?`,
      text: `Uses today's rates: ${others.map(c => `1 ${c} = ${rate(c, target).toFixed(4)} ${target}`).join(', ')}. Everyone's ${others.join(' and ')} balances become ${target}. You can undo it from the expense list.`,
      yes: 'Convert',
      onYes: () => {
        for (const c of others) {
          const led = view(route.gid).ledger;
          store.put(route.gid, newId(), { t: 'fx', ...makeConversion(led, c, target, rate(c, target)) });
        }
        toast(`Converted to ${target}`);
      },
    });
  };
  const info = ratesInfo();
  return html`<div class="screen nopad"><${TopBar} title="Balances" />
    <div class="body">
      ${!curs.length && html`<div class="empty"><div class="big">🎉</div><b>Everyone is settled up</b></div>`}
      ${curs.map(cur => html`<div class="section">${cur}</div><div class="card">${v.memberList.filter(m => v.ledger.net[cur][m.id]).map(m => {
        const x = v.ledger.net[cur][m.id];
        return html`<div class="row"><${Avatar} m=${m} /><div class="main"><div class="t">${nm(m.id)}</div>
          <div class=${'s ' + (x > 0 ? 'pos' : 'neg')}>${x > 0 ? `${m.id === v.me ? 'get' : 'gets'} back ${fmt(x, cur)} in total` : `${m.id === v.me ? 'owe' : 'owes'} ${fmt(-x, cur)} in total`}</div></div></div>`;
      })}</div>`)}
      ${v.debts.length > 0 && html`<div class="section">Who pays whom${v.group.simplify !== false ? ' (simplified)' : ''}</div>
        <div class="card">${v.debts.map(d => html`<button class="row" onClick=${() => go({ name: 'settle', gid: route.gid, from: d.from, to: d.to, minor: d.minor, cur: d.cur })}>
          <div class="main"><div class="s wrap" style="color:var(--ink)"><b>${nm(d.from)}</b> ${d.from === v.me ? 'owe' : 'owes'} <b>${obj(d.to)}</b></div></div>
          <div class="end"><div class="amt">${fmt(d.minor, d.cur)}</div></div><${Icon} n="chevron" /></button>`)}</div>`}
      ${others.length > 0 && html`<div class="section">Currencies</div><div class="card pad">
        <div style="margin-bottom:10px">Balances are in ${curs.join(' and ')}. Convert them all to ${target} so everyone settles in one currency.</div>
        ${others.map(c => { const r = rate(c, target); const sum = Object.values(v.ledger.net[c]).filter(x => x > 0).reduce((a, b) => a + b, 0);
          return html`<div class="muted small">${fmt(sum, c)} owed in ${c}${r ? ` ≈ ${fmt(convert(sum, c, target, rates()), target)}` : ''}</div>`; })}
        <button class="btn" style="margin-top:12px" onClick=${convertAll}>Convert all to ${target}</button>
        ${info && html`<div class="muted small" style="margin-top:8px">Rates from ${info.source}, ${new Date(info.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.</div>`}
      </div>`}
    </div></div>`;
}
