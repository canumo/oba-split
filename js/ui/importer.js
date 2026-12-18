// Import from a bank statement CSV (the free stand-in for Splitwise Pro's US-only card "transaction import").
import * as store from '../store.js';
import { view } from '../store.js';
import { newId } from '../crypto.js';
import { fmt, toMinor, computeSplit } from '../money.js';
import { guessCategory } from '../categories.js';
import { readStatement } from '../csv.js';
import { html, useState, useStore, back, replace, leaveTo, Icon, Avatar, pickFile, toast, niceDate } from './common.js';
import { TopBar } from './group.js';

export function ImportScreen({ route }) {
  useStore();
  const v = view(route.gid);
  const [st, setSt] = useState(null);  // {txns, picked:Set, err}
  const [showIn, setShowIn] = useState(false);
  const [q, setQ] = useState('');
  const [payer, setPayer] = useState(v.me);
  const open = async () => {
    const f = await pickFile('.csv,text/csv,text/plain,application/vnd.ms-excel');
    if (!f) return;
    const r = readStatement(await f.text(), toMinor, v.group.cur);
    if (r.error) { setSt({ err: r.error }); return; }
    const have = new Set(v.expenses.map(e => `${e.date}|${e.minor}|${e.cur}`));
    const txns = r.txns.map((t, i) => ({ ...t, i, dup: have.has(`${t.date}|${t.minorAbs}|${t.cur}`) })).sort((a, b) => b.date.localeCompare(a.date));
    setSt({ txns, picked: new Set(), name: f.name });
  };
  if (!st?.txns) return html`<div class="screen nopad"><${TopBar} title="Import from bank" />
    <div class="body">
      <div class="empty"><div class="big">🏦</div><b>Add expenses from your bank statement</b>
        <div>Download a CSV from your bank's app or website (Monzo, Starling, HSBC, Revolut, Barclays, Nationwide…), then pick the payments to share in ${v.group.name}.</div></div>
      ${st?.err && html`<div class="note err">${st.err}</div>`}
      <button class="btn" onClick=${open}><${Icon} n="upload" />Choose a CSV file</button>
      <p class="muted small" style="margin-top:14px">The file is read on this phone only. Nothing is uploaded except the expenses you choose to add.</p>
    </div></div>`;

  const list = st.txns.filter(t => (showIn || t.out) && (!q || t.desc.toLowerCase().includes(q.toLowerCase())));
  const toggle = i => { const p = new Set(st.picked); p.has(i) ? p.delete(i) : p.add(i); setSt({ ...st, picked: p }); };
  const chosen = st.txns.filter(t => st.picked.has(t.i));
  const total = chosen.reduce((a, t) => a + t.minorAbs, 0);
  const doImport = () => {
    const everyone = v.memberList.filter(m => !m.left).map(m => m.id);
    const d = v.group.defSplit;
    for (const t of chosen) {
      const split = d && d.mode !== 'equal'
        ? (d.mode === 'percent' ? { mode: 'percent', pct: { ...d.w } } : { mode: 'shares', shares: { ...d.w } })
        : { mode: 'equal', who: everyone };
      const res = computeSplit(t.minorAbs, split, everyone);
      store.put(route.gid, newId(), { t: 'expense', desc: t.desc, minor: t.minorAbs, cur: t.cur, date: t.date, cat: guessCategory(t.desc) || 'general',
        paid: { [payer]: t.minorAbs }, owed: res.error ? computeSplit(t.minorAbs, { mode: 'equal', who: everyone }, everyone).owed : res.owed,
        split: res.error ? { mode: 'equal', who: everyone } : split, notes: 'Imported from bank statement', repeat: null, receipt: null });
    }
    toast(`Added ${chosen.length} expense${chosen.length > 1 ? 's' : ''}`);
    leaveTo({ name: 'group', gid: route.gid });
  };
  return html`<div class="screen nopad"><${TopBar} title="Pick payments to share" />
    <div class="body">
      <div class="muted small" style="margin:0 4px 10px">${st.name}: ${st.txns.length} transactions. Each one is split ${v.group.defSplit ? 'by the group\'s default split' : 'equally between everyone'}; edit any of them afterwards.</div>
      <input class="input" placeholder="Search payments" value=${q} onInput=${e => setQ(e.target.value)} style="margin-bottom:8px" />
      <div class="row" style="padding:4px 2px;min-height:40px;border:0"><div class="main small">Show money coming in too</div>
        <button class=${'switch' + (showIn ? ' on' : '')} aria-label="Show money in" onClick=${() => setShowIn(!showIn)}></button></div>
      <div class="card">${list.slice(0, 400).map(t => html`<button class="row" onClick=${() => toggle(t.i)}>
        <span class=${'check' + (st.picked.has(t.i) ? ' on' : '')}>${st.picked.has(t.i) && html`<${Icon} n="check" />`}</span>
        <div class="main"><div class="t">${t.desc}</div><div class="s">${niceDate(t.date)}${t.dup ? ' · already in this group?' : ''}</div></div>
        <div class="end"><div class=${'amt' + (t.out ? '' : ' pos')}>${t.out ? '' : '+'}${fmt(t.minorAbs, t.cur)}</div></div></button>`)}
        ${list.length > 400 && html`<div class="row muted small">Showing the newest 400. Search to find older ones.</div>`}</div>
    </div>
    <div style="position:sticky;bottom:0;background:var(--bg);padding:10px 16px calc(14px + var(--sab));border-top:1px solid var(--line)">
      <div class="row" style="padding:0 0 8px;min-height:0;border:0"><div class="main small">Paid by</div>
        <select class="mini" style="width:auto" value=${payer} onChange=${e => setPayer(e.target.value)}>${v.memberList.map(m => html`<option value=${m.id}>${m.id === v.me ? 'You' : m.name}</option>`)}</select></div>
      <button class="btn" disabled=${!chosen.length} onClick=${doImport}>Add ${chosen.length || ''} expense${chosen.length === 1 ? '' : 's'}${chosen.length ? ` · ${fmt(total, v.group.cur)}` : ''}</button>
    </div></div>`;
}
