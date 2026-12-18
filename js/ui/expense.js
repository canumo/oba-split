// Add / edit an expense (all split types, several payers, foreign currency, repeat, receipt photo),
// the expense and payment detail pages (with comments), and the group's default split.
import * as store from '../store.js';
import { S, view, blobUrl, putBlob, today } from '../store.js';
import { newId } from '../crypto.js';
import { fmt, toMinor, minorToInput, computeSplit, checkPaid, allocate, convert, decimals, COMMON_CURRENCIES, currencyName, SPLIT_MODES } from '../money.js';
import { CATEGORIES, catOf, guessCategory } from '../categories.js';
import { rate, loadRates, rates } from '../fx.js';
import { html, useState, useEffect, useRef, useStore, go, back, replace, leaveTo, Icon, Avatar, niceDate, ago, toast, sheet, confirmSheet, pickFile } from './common.js';
import { TopBar } from './group.js';
import { shrinkImage } from './receipt.js';

const REPEATS = [['', 'Never'], ['weekly', 'Every week'], ['fortnightly', 'Every 2 weeks'], ['monthly', 'Every month'], ['quarterly', 'Every 3 months'], ['yearly', 'Every year']];

function recentGroup() {
  let best = null, t = -1;
  for (const G of S.groups.values()) {
    if (G.hidden || !G.me) continue;
    let x = G.joinedAt; for (const R of G.recs.values()) if (R.data.updatedAt > x && R.data.t !== 'blob') x = R.data.updatedAt;
    if (x > t) { t = x; best = G.gid; }
  }
  return best;
}

/** The split a new expense starts with: the group's default split, else equally between everyone. */
function defaultSplit(v) {
  const ids = v.memberList.filter(m => !m.left).map(m => m.id);
  const d = v.group.defSplit;
  if (d && (d.mode === 'percent' || d.mode === 'shares')) {
    const w = Object.fromEntries(ids.map(id => [id, d.w?.[id] ?? 0]));
    return d.mode === 'percent' ? { mode: 'percent', pct: w } : { mode: 'shares', shares: w };
  }
  return { mode: 'equal', who: ids };
}

export function ExpenseEditor({ route }) {
  useStore();
  if (route.defaultSplit) return html`<${DefaultSplitEditor} gid=${route.gid} />`;
  const [gid, setGid] = useState(route.gid || recentGroup());
  const v = gid ? view(gid) : null;
  if (!v) return html`<div class="screen nopad"><${TopBar} title="Add expense" /><div class="empty">Make or join a group first.</div></div>`;
  return html`<${Editor} key=${gid} v=${v} route=${route} setGid=${route.gid ? null : setGid} />`;
}

function Editor({ v, route, setGid }) {
  const gid = v.G.gid;
  const old = route.id ? v.G.recs.get(route.id)?.data : null;
  const pre = route.preset || {};
  const me = v.me || v.memberList[0]?.id;
  const [desc, setDesc] = useState(old?.desc || pre.desc || '');
  const [cur, setCur] = useState(old?.cur || pre.cur || v.group.cur);
  const [amt, setAmt] = useState(old ? minorToInput(old.minor, old.cur) : pre.minor != null ? minorToInput(pre.minor, pre.cur || v.group.cur) : '');
  const [date, setDate] = useState(old?.date || pre.date || today());
  const [cat, setCat] = useState(old?.cat || pre.cat || null);
  const [notes, setNotes] = useState(old?.notes || pre.notes || '');
  const [repeat, setRepeat] = useState(old?.repeat || '');
  const [paidMode, setPaidMode] = useState(old && Object.keys(old.paid).length > 1 ? 'multi' : 'single');
  const [payer, setPayer] = useState(old ? Object.keys(old.paid)[0] : pre.payer || me);
  const [paidAmts, setPaidAmts] = useState(old ? Object.fromEntries(Object.entries(old.paid).map(([k, x]) => [k, minorToInput(x, old.cur)])) : {});
  const [split, setSplit] = useState(() => old?.split ? JSON.parse(JSON.stringify(old.split)) : pre.split || defaultSplit(v));
  const [receipt, setReceipt] = useState(old?.receipt || null);
  const [newPhoto, setNewPhoto] = useState(pre.photo || null); // {bytes, mime, url}
  const [conv, setConv] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadRates(); }, []);

  const members = v.memberList.filter(m => !m.left || (old && (old.owed?.[m.id] || old.paid?.[m.id])));
  const order = members.map(m => m.id);
  const total = split.mode === 'items' ? null : toMinor(amt, cur);
  const res = computeSplit(total ?? 0, split, order);
  const effTotal = split.mode === 'items' ? res.total : total;
  const autoCat = guessCategory(desc);
  const category = cat || autoCat || 'general';
  const r = cur !== v.group.cur ? rate(cur, v.group.cur) : null;

  const paid = () => {
    if (paidMode === 'single') return { [payer]: effTotal };
    const p = {};
    for (const [id, t] of Object.entries(paidAmts)) { const x = toMinor(t, cur); if (x) p[id] = x; }
    return p;
  };

  async function save() {
    setErr('');
    if (!desc.trim()) return setErr('Add a description.');
    if (!effTotal || effTotal <= 0) return setErr(split.mode === 'items' ? 'Add the items and their prices.' : 'Enter the amount.');
    if (res.error) return setErr(splitError(res, cur));
    let p = paid();
    const pd = checkPaid(p, effTotal);
    if (pd) return setErr(`The amounts paid add up to ${fmt(effTotal - pd, cur)}, not ${fmt(effTotal, cur)}.`);
    setBusy(true);
    // Keep what was typed out of the saved record (only the parsed numbers matter).
    const cleanSplit = JSON.parse(JSON.stringify(split, (k, val) => (k === 'text' || k === 'adjText') ? undefined : val));
    let rec = {
      t: 'expense', desc: desc.trim(), minor: effTotal, cur, date, cat: category, paid: p, owed: res.owed, split: cleanSplit,
      notes: notes.trim(), repeat: old?.series ? null : (repeat || null), receipt, series: old?.series || null,
    };
    if (conv && r) {
      // Save it in the group's currency at today's rate (the original amount is kept on the expense).
      const t2 = convert(effTotal, cur, v.group.cur, rates());
      const ids = Object.keys(res.owed), pids = Object.keys(p);
      const owed2 = {}, paid2 = {};
      allocate(t2, ids.map(id => res.owed[id])).forEach((x, i) => { owed2[ids[i]] = x; });
      allocate(t2, pids.map(id => p[id])).forEach((x, i) => { paid2[pids[i]] = x; });
      rec = { ...rec, minor: t2, cur: v.group.cur, paid: paid2, owed: owed2, split: { mode: 'exact', amounts: owed2 },
        fx: { from: cur, minor: effTotal, rate: r, items: split.mode === 'items' ? split.items : undefined } };
    }
    if (newPhoto) rec.receipt = putBlob(gid, newPhoto.bytes, newPhoto.mime);
    const id = old?.id || newId();
    store.put(gid, id, { ...(old || {}), ...rec });
    toast(old ? 'Saved' : `Added “${rec.desc}”`);
    if (route.after) route.after();
    else if (old) back();
    else leaveTo({ name: 'group', gid });
  }

  const pickCat = () => sheet(close => html`<h2>Category</h2>${CATEGORIES.map(([g, items]) => html`
    <div class="section">${g}</div><div class="catgrid">${items.map(([id, name, icon]) => html`
      <button class=${category === id ? 'on' : ''} onClick=${() => { setCat(id); close(); }}><span>${icon}</span>${name}</button>`)}</div>`)}`);
  const pickCur = () => sheet(close => html`<h2>Currency</h2><div class="card">${[v.group.cur, ...COMMON_CURRENCIES.filter(c => c !== v.group.cur)].map(c => html`
    <button class="row" style="min-height:48px" onClick=${() => { setCur(c); close(); }}><div class="main"><b>${c}</b> · ${currencyName(c)}</div>${c === cur ? html`<${Icon} n="check" />` : ''}</button>`)}</div>`);
  const pickPayer = () => sheet(close => html`<h2>Who paid?</h2><div class="card">
    ${members.map(m => html`<button class="row" onClick=${() => { setPaidMode('single'); setPayer(m.id); close(); }}><${Avatar} m=${m} />
      <div class="main"><div class="t">${m.id === v.me ? 'You' : m.name}</div></div>${paidMode === 'single' && payer === m.id ? html`<${Icon} n="check" />` : ''}</button>`)}
    <button class="row" onClick=${() => { setPaidMode('multi'); close(); }}><div class="av" style="background:var(--accent-soft)">👥</div><div class="main"><div class="t">Several people</div><div class="s">Enter how much each paid</div></div>${paidMode === 'multi' ? html`<${Icon} n="check" />` : ''}</button></div>`);
  const addPhoto = async () => {
    const f = await pickFile('image/*');
    if (!f) return;
    const shrunk = await shrinkImage(f, 1400, 0.72);
    setNewPhoto(shrunk); setReceipt(null);
  };
  const groups = [...S.groups.values()].filter(G => !G.hidden && G.me);

  return html`<div class="screen nopad">
    <${TopBar} title=${old ? 'Edit expense' : 'Add expense'}>
      <button class="iconbtn" aria-label="Save" onClick=${save} disabled=${busy}><${Icon} n="check" /></button>
    <//>
    <div class="body">
      ${pre.notice && html`<div class="note">${pre.notice}</div>`}
      ${setGid && groups.length > 1 && html`<label class="field"><span>Group</span><select class="input" value=${v.G.gid} onChange=${e => setGid(e.target.value)}>
        ${groups.map(G => html`<option value=${G.gid}>${view(G.gid).group.name}</option>`)}</select></label>`}
      ${setGid && groups.length === 1 && html`<div class="muted small" style="margin:0 4px 10px">In <b>${v.group.name}</b></div>`}
      <div style="display:flex;gap:10px;margin-bottom:12px">
        <button class="caticon" style="width:52px;height:52px;border:0;font-size:26px" aria-label="Category" onClick=${pickCat}>${catOf(category).icon}</button>
        <input class="input bigdesc" value=${desc} placeholder="What was it for?" maxlength="80" onInput=${e => setDesc(e.target.value)} />
      </div>
      ${split.mode !== 'items' ? html`<div class="amountline" style="margin-bottom:6px">
          <button class="cur" onClick=${pickCur}>${cur}</button>
          <input class="input" inputmode="decimal" value=${amt} placeholder="0.00" onInput=${e => setAmt(e.target.value)} />
        </div>`
        : html`<div class="note">Total from the items below: <b>${fmt(res.total || 0, cur)}</b> <button class="link" onClick=${pickCur}>${cur}</button></div>`}
      ${r && effTotal > 0 && html`<div class="row" style="padding:6px 2px;min-height:0;border:0">
        <div class="main small muted">≈ ${fmt(convert(effTotal, cur, v.group.cur, rates()), v.group.cur)} at today's rate (1 ${cur} = ${r.toFixed(4)} ${v.group.cur})</div>
        <button class=${'check' + (conv ? ' on' : '')} aria-label="Convert" onClick=${() => setConv(!conv)}>${conv && html`<${Icon} n="check" />`}</button>
        <span class="small" style="margin-left:-4px">Save in ${v.group.cur}</span></div>`}
      ${cur !== v.group.cur && !r && html`<div class="muted small" style="margin:0 4px 8px">No exchange rate yet (offline?). It will be saved in ${cur}.</div>`}

      <div style="display:flex;gap:10px;margin:10px 0 12px">
        <input class="input" type="date" value=${date} onInput=${e => setDate(e.target.value)} style="flex:1.2" />
        <select class="input" value=${repeat} onChange=${e => setRepeat(e.target.value)} style="flex:1" disabled=${!!old?.series} aria-label="Repeat">
          ${REPEATS.map(([id, l]) => html`<option value=${id}>${id ? '🔁 ' : ''}${l}</option>`)}</select>
      </div>

      <div class="section">Paid by</div>
      <div class="card"><button class="row" onClick=${pickPayer}>
        ${paidMode === 'single' ? html`<${Avatar} m=${v.members.get(payer)} /><div class="main"><div class="t">${payer === v.me ? 'You' : v.name(payer)}</div><div class="s">paid ${effTotal ? fmt(effTotal, cur) : 'the bill'}</div></div>`
          : html`<div class="av" style="background:var(--accent-soft)">👥</div><div class="main"><div class="t">Several people</div></div>`}
        <${Icon} n="down" /></button>
        ${paidMode === 'multi' && members.map(m => html`<div class="row"><${Avatar} m=${m} size="sm" /><div class="main">${m.id === v.me ? 'You' : m.name}</div>
          <input class="mini" inputmode="decimal" placeholder="0.00" value=${paidAmts[m.id] || ''} onInput=${e => setPaidAmts({ ...paidAmts, [m.id]: e.target.value })} /></div>`)}
        ${paidMode === 'multi' && effTotal > 0 && (() => { const d = checkPaid(paid(), effTotal); return d ? html`<div class="row small" style="min-height:0"><span class=${d > 0 ? 'neg' : 'neg'}>${fmt(Math.abs(d), cur)} ${d > 0 ? 'still to assign' : 'too much'}</span></div>` : ''; })()}
      </div>

      <div class="section">Split</div>
      <div class="chips" style="padding:0 0 10px">${SPLIT_MODES.map(([id, label]) => html`<button class=${'chip' + (split.mode === id ? ' on' : '')} onClick=${() => setSplit(switchMode(split, id, order, res.owed))}>${label}</button>`)}</div>
      <${SplitEditor} split=${split} setSplit=${setSplit} members=${members} v=${v} cur=${cur} res=${res} total=${effTotal} />

      <div class="section">Notes and receipt</div>
      <textarea class="input" value=${notes} placeholder="Notes (optional)" onInput=${e => setNotes(e.target.value)} style="margin-bottom:10px"></textarea>
      ${(newPhoto || receipt) ? html`<div class="card"><img class="receipt-img" src=${newPhoto?.url || blobUrl(gid, receipt) || ''} alt="Receipt" style="max-height:260px;object-fit:contain" />
          <div class="btns" style="margin:8px"><button class="btn alt" onClick=${addPhoto}>Replace photo</button><button class="btn danger" onClick=${() => { setNewPhoto(null); setReceipt(null); }}>Remove</button></div></div>`
        : html`<button class="btn alt" onClick=${addPhoto}><${Icon} n="camera" />Add a receipt photo</button>`}
      ${err && html`<div class="note err" style="margin-top:12px">${err}</div>`}
      <div class="btns" style="margin-top:16px"><button class="btn" disabled=${busy} onClick=${save}>${old ? 'Save changes' : 'Save expense'}</button></div>
      ${old?.series && html`<p class="muted small">This is a repeat of a recurring expense. To change the repeat, edit the first one.</p>`}
    </div></div>`;
}

function splitError(res, cur) {
  if (res.error === 'diff') return `The amounts add up to ${fmt(res.total - res.diff, cur)}, not ${fmt(res.total, cur)} (${fmt(Math.abs(res.diff), cur)} ${res.diff > 0 ? 'left' : 'over'}).`;
  if (res.error === 'pct') return `The percentages add up to ${(100 - res.diff).toFixed(1)}%, not 100%.`;
  return res.error;
}

/** Changing split type keeps who's in it (and the current amounts where that helps). */
function switchMode(split, mode, order, owed) {
  const inSplit = Object.keys(owed).length ? Object.keys(owed) : (split.who || order);
  if (mode === split.mode) return split;
  if (mode === 'equal') return { mode, who: inSplit };
  if (mode === 'exact') return { mode, amounts: { ...owed } };
  if (mode === 'percent') return { mode, pct: Object.fromEntries(order.map(id => [id, inSplit.includes(id) ? Math.round(10000 / inSplit.length) / 100 : 0])) };
  if (mode === 'shares') return { mode, shares: Object.fromEntries(order.map(id => [id, inSplit.includes(id) ? 1 : 0])) };
  if (mode === 'adjust') return { mode, who: inSplit, adj: {} };
  if (mode === 'items') return { mode, items: split.items || [{ name: '', minor: 0, who: inSplit }], extras: split.extras || [] };
  return split;
}

function SplitEditor({ split, setSplit, members, v, cur, res, total }) {
  const nm = m => m.id === v.me ? 'You' : m.name;
  const owes = m => res.owed[m.id] ? fmt(res.owed[m.id], cur) : '';
  const set = patch => setSplit({ ...split, ...patch });
  if (split.mode === 'equal' || split.mode === 'adjust') {
    const who = new Set(split.who || []);
    const toggle = id => { const n = new Set(who); n.has(id) ? n.delete(id) : n.add(id); set({ who: [...n] }); };
    return html`<div class="card">
      <div class="row" style="min-height:44px"><div class="main small muted">${split.mode === 'equal' ? `${who.size} ${who.size === 1 ? 'person' : 'people'} · ${who.size && total ? fmt(Math.floor(total / who.size), cur) + ' each' : ''}` : 'Add or take away from each person; the rest is split equally.'}</div>
        <button class="link" onClick=${() => set({ who: who.size === members.length ? [] : members.map(m => m.id) })}>${who.size === members.length ? 'None' : 'All'}</button></div>
      ${members.map(m => html`<div class="row">
        <button class=${'check' + (who.has(m.id) ? ' on' : '')} aria-label=${'Include ' + m.name} onClick=${() => toggle(m.id)}>${who.has(m.id) && html`<${Icon} n="check" />`}</button>
        <${Avatar} m=${m} size="sm" /><div class="main" onClick=${() => toggle(m.id)}><div class="t">${nm(m)}</div><div class="s">${owes(m)}</div></div>
        ${split.mode === 'adjust' && who.has(m.id) && html`<input class="mini" inputmode="decimal" placeholder="+0.00" value=${split.adjText?.[m.id] ?? (split.adj?.[m.id] ? minorToInput(split.adj[m.id], cur) : '')}
          onInput=${e => set({ adjText: { ...(split.adjText || {}), [m.id]: e.target.value }, adj: { ...(split.adj || {}), [m.id]: toMinor(e.target.value, cur) || 0 } })} />`}
      </div>`)}</div>`;
  }
  if (split.mode === 'exact') {
    const left = total - Object.values(split.amounts || {}).reduce((a, b) => a + (b || 0), 0);
    return html`<div class="card">${members.map(m => html`<div class="row"><${Avatar} m=${m} size="sm" /><div class="main"><div class="t">${nm(m)}</div></div>
      <input class="mini" inputmode="decimal" placeholder="0.00" value=${split.text?.[m.id] ?? (split.amounts?.[m.id] ? minorToInput(split.amounts[m.id], cur) : '')}
        onInput=${e => set({ text: { ...(split.text || {}), [m.id]: e.target.value }, amounts: { ...(split.amounts || {}), [m.id]: toMinor(e.target.value, cur) || 0 } })} /></div>`)}
      <div class="row small" style="min-height:44px"><div class="main">${left === 0 ? html`<span class="pos">Adds up</span>` : html`<span class="neg">${fmt(Math.abs(left), cur)} ${left > 0 ? 'left to assign' : 'too much'}</span>`}</div></div></div>`;
  }
  if (split.mode === 'percent' || split.mode === 'shares') {
    const key = split.mode === 'percent' ? 'pct' : 'shares';
    const vals = split[key] || {};
    const sum = Object.values(vals).reduce((a, b) => a + (Number(b) || 0), 0);
    return html`<div class="card">${members.map(m => html`<div class="row"><${Avatar} m=${m} size="sm" /><div class="main"><div class="t">${nm(m)}</div><div class="s">${owes(m)}</div></div>
      <input class="mini" inputmode="decimal" placeholder="0" value=${vals[m.id] || ''} onInput=${e => set({ [key]: { ...vals, [m.id]: Number(e.target.value.replace(',', '.')) || 0 } })} />
      <span class="small muted" style="width:44px">${split.mode === 'percent' ? '%' : sum ? `share${vals[m.id] === 1 ? '' : 's'}` : 'shares'}</span></div>`)}
      <div class="row small" style="min-height:44px"><div class="main">${split.mode === 'percent'
        ? (Math.abs(sum - 100) < 0.001 ? html`<span class="pos">100%</span>` : html`<span class="neg">${sum.toFixed(1)}% of 100%</span>`)
        : html`<span class="muted">${sum} share${sum === 1 ? '' : 's'} in total</span>`}</div></div></div>`;
  }
  if (split.mode === 'items') return html`<${ItemsEditor} split=${split} set=${set} members=${members} v=${v} cur=${cur} res=${res} />`;
  return '';
}

/** Itemised split: each item goes to whoever had it; tax/service/tip shared in proportion. */
export function ItemsEditor({ split, set, members, v, cur, res }) {
  const items = split.items || [];
  const extras = split.extras || [];
  const upd = (i, patch) => set({ items: items.map((it, j) => j === i ? { ...it, ...patch } : it) });
  const updX = (i, patch) => set({ extras: extras.map((it, j) => j === i ? { ...it, ...patch } : it) });
  const nm = m => m.id === v.me ? 'You' : m.name.split(' ')[0];
  return html`<div class="card">
    ${items.map((it, i) => html`<div class="item-row">
      <input class="input nm" style="min-height:42px;padding:8px 10px" value=${it.name} placeholder="Item" onInput=${e => upd(i, { name: e.target.value })} />
      <input class="mini" inputmode="decimal" placeholder="0.00" value=${it.text ?? (it.minor ? minorToInput(it.minor, cur) : '')} onInput=${e => upd(i, { text: e.target.value, minor: toMinor(e.target.value, cur) || 0 })} />
      <button class="iconbtn" style="width:36px;height:36px" aria-label="Remove item" onClick=${() => set({ items: items.filter((_, j) => j !== i) })}><${Icon} n="x" size=${18} /></button>
      <div class="who-chips">${members.map(m => { const on = (it.who || []).includes(m.id); return html`<button class=${on ? 'on' : ''} onClick=${() => upd(i, { who: on ? it.who.filter(x => x !== m.id) : [...(it.who || []), m.id] })}><${Avatar} m=${m} size="sm" />${nm(m)}</button>`; })}
        <button onClick=${() => upd(i, { who: (it.who || []).length === members.length ? [] : members.map(m => m.id) })} style="padding-left:10px">${(it.who || []).length === members.length ? 'Nobody' : 'Everyone'}</button></div>
    </div>`)}
    <div class="item-row"><button class="link" onClick=${() => set({ items: [...items, { name: '', minor: 0, who: members.map(m => m.id) }] })}>+ Add item</button></div>
    ${extras.map((x, i) => html`<div class="item-row">
      <input class="input nm" style="min-height:42px;padding:8px 10px" value=${x.label} onInput=${e => updX(i, { label: e.target.value })} />
      <input class="mini" inputmode="decimal" placeholder="0.00" value=${x.text ?? (x.minor ? minorToInput(x.minor, cur) : '')} onInput=${e => updX(i, { text: e.target.value, minor: toMinor(e.target.value, cur) || 0 })} />
      <button class="iconbtn" style="width:36px;height:36px" aria-label="Remove" onClick=${() => set({ extras: extras.filter((_, j) => j !== i) })}><${Icon} n="x" size=${18} /></button></div>`)}
    <div class="item-row">${['Service charge', 'Tip', 'Tax', 'Discount'].filter(l => !extras.some(x => x.label === l)).map(l => html`<button class="chip" onClick=${() => set({ extras: [...extras, { label: l, minor: 0 }] })}>+ ${l}</button>`)}</div>
    <div class="item-row small muted">Tax, service, tips and discounts are shared in proportion to what each person had. Use a minus amount for a discount.</div>
    ${Object.keys(res.owed).length > 0 && html`<div class="item-row" style="display:block">${members.filter(m => res.owed[m.id]).map(m => html`<div style="display:flex;justify-content:space-between"><span>${nm(m)}</span><b>${fmt(res.owed[m.id], cur)}</b></div>`)}
      <div style="display:flex;justify-content:space-between;border-top:1px solid var(--line);margin-top:6px;padding-top:6px"><span>Total</span><b>${fmt(res.total, cur)}</b></div></div>`}
  </div>`;
}

// ---------- default split (group setting) ----------
function DefaultSplitEditor({ gid }) {
  const v = view(gid);
  const ms = v.memberList.filter(m => !m.left);
  const d = v.group.defSplit || { mode: 'equal', w: {} };
  const [mode, setMode] = useState(d.mode || 'equal');
  const [w, setW] = useState(() => Object.fromEntries(ms.map(m => [m.id, d.w?.[m.id] ?? (d.mode === 'percent' ? '' : 1)])));
  const sum = Object.values(w).reduce((a, b) => a + (Number(b) || 0), 0);
  const ok = mode === 'equal' || (mode === 'percent' ? Math.abs(sum - 100) < 0.001 : sum > 0);
  const save = () => {
    store.put(gid, 'group', { ...v.group, defSplit: mode === 'equal' ? null : { mode, w: Object.fromEntries(Object.entries(w).map(([k, x]) => [k, Number(x) || 0])) } });
    toast('Default split saved'); back();
  };
  return html`<div class="screen nopad"><${TopBar} title="Default split" />
    <div class="body">
      <p class="muted" style="margin:0 4px 14px">New expenses in <b>${v.group.name}</b> start with this split. You can still change any expense.</p>
      <div class="seg" style="margin-bottom:14px">${[['equal', 'Equally'], ['percent', 'Percentages'], ['shares', 'Shares']].map(([id, l]) => html`<button class=${mode === id ? 'on' : ''} onClick=${() => setMode(id)}>${l}</button>`)}</div>
      ${mode !== 'equal' && html`<div class="card">${ms.map(m => html`<div class="row"><${Avatar} m=${m} size="sm" /><div class="main"><div class="t">${m.id === v.me ? 'You' : m.name}</div></div>
        <input class="mini" inputmode="decimal" value=${w[m.id]} onInput=${e => setW({ ...w, [m.id]: e.target.value })} /><span class="small muted" style="width:44px">${mode === 'percent' ? '%' : 'shares'}</span></div>`)}
        <div class="row small" style="min-height:44px">${mode === 'percent' ? (ok ? html`<span class="pos">100%</span>` : html`<span class="neg">${sum.toFixed(1)}% of 100%</span>`) : html`<span class="muted">${sum} shares</span>`}</div></div>`}
      <button class="btn" disabled=${!ok} onClick=${save}>Save default split</button>
    </div></div>`;
}

// ---------- detail ----------
export function ExpenseDetail({ route }) {
  useStore();
  const v = view(route.gid);
  const e = v?.G.recs.get(route.id)?.data;
  const [text, setText] = useState('');
  if (!e) return html`<div class="screen"><${TopBar} title="Expense" /><div class="empty">Not found.</div></div>`;
  const c = catOf(e.cat);
  const ids = [...new Set([...Object.keys(e.paid || {}), ...Object.keys(e.owed || {})])];
  const comments = (v.comments.get(e.id) || []).filter(x => !x.del);
  const photo = e.receipt ? blobUrl(route.gid, e.receipt) : null;
  const del = () => confirmSheet({ title: 'Delete this expense?', text: 'You can restore it later from Group settings → Deleted expenses.', yes: 'Delete', danger: true,
    onYes: () => { store.remove(route.gid, e.id); back(); toast('Expense deleted', { label: 'Undo', run: () => store.restore(route.gid, e.id) }); } });
  const send = () => { if (!text.trim()) return; store.put(route.gid, newId(), { t: 'comment', on: e.id, text: text.trim() }); setText(''); };
  const modeName = SPLIT_MODES.find(([m]) => m === e.split?.mode)?.[1] || 'Equally';
  return html`<div class="screen nopad">
    <${TopBar} title="">
      <button class="iconbtn" aria-label="Delete" onClick=${del}><${Icon} n="trash" /></button>
      <button class="iconbtn" aria-label="Edit" onClick=${() => go({ name: 'edit', gid: route.gid, id: e.id })}><${Icon} n="edit" /></button>
    <//>
    ${e.del && html`<div class="body"><div class="note err">This expense was deleted. <button class="link" onClick=${() => store.restore(route.gid, e.id)}>Restore</button></div></div>`}
    <div class="dhead"><div class="caticon">${c.icon}</div><div style="min-width:0">
      <h2>${e.desc}</h2><div class="amt">${fmt(e.minor, e.cur)}</div>
      <div class="muted small">${c.name} · ${niceDate(e.date)}${e.repeat ? ` · 🔁 ${e.repeat}` : e.series ? ' · 🔁 repeat' : ''}</div></div></div>
    <div class="body">
      <div class="muted small" style="margin:-6px 4px 12px">Added by ${e.createdBy === v.me ? 'you' : v.name(e.createdBy)} ${ago(e.createdAt)}${e.updatedAt - e.createdAt > 2000 && e.dev !== 'auto' ? ` · updated by ${e.updatedBy === v.me ? 'you' : v.name(e.updatedBy)} ${ago(e.updatedAt)}` : ''}</div>
      ${e.fx && html`<div class="note">Originally ${fmt(e.fx.minor, e.fx.from)}, converted at 1 ${e.fx.from} = ${e.fx.rate.toFixed(4)} ${e.cur}.</div>`}
      <div class="card">${ids.map(id => {
        const p = e.paid?.[id] || 0, o = e.owed?.[id] || 0, m = v.members.get(id), you = id === v.me;
        return html`<div class="row"><${Avatar} m=${m} size="sm" /><div class="main"><div class="s wrap" style="color:var(--ink)">
          ${p ? html`<b>${you ? 'You' : v.name(id)}</b> paid ${fmt(p, e.cur)}${o ? ` and ${you ? 'owe' : 'owes'} ${fmt(o, e.cur)}` : ''}`
            : html`<b>${you ? 'You' : v.name(id)}</b> ${you ? 'owe' : 'owes'} ${fmt(o, e.cur)}`}</div></div></div>`;
      })}<div class="row small muted" style="min-height:40px">Split: ${modeName}</div></div>
      ${e.split?.mode === 'items' && html`<div class="section">Items</div><div class="card">${e.split.items.map(it => html`<div class="row" style="min-height:48px"><div class="main"><div class="t">${it.name || 'Item'}</div>
        <div class="s">${(it.who || []).map(id => id === v.me ? 'you' : v.name(id)).join(', ')}</div></div><div class="end">${fmt(it.minor, e.cur)}</div></div>`)}
        ${(e.split.extras || []).filter(x => x.minor).map(x => html`<div class="row" style="min-height:44px"><div class="main muted">${x.label}</div><div class="end">${fmt(x.minor, e.cur)}</div></div>`)}</div>`}
      ${e.notes && html`<div class="section">Notes</div><div class="card pad" style="white-space:pre-wrap">${e.notes}</div>`}
      ${e.receipt && html`<div class="section">Receipt</div><div class="card">${photo ? html`<img class="receipt-img" src=${photo} alt="Receipt photo" onClick=${() => sheet(() => html`<img src=${photo} alt="Receipt photo" style="width:100%;border-radius:12px" />`)} />` : html`<div class="empty small">Photo still downloading…</div>`}</div>`}
      <div class="section">Comments</div>
      <div class="card">
        ${comments.map(cm => html`<div class="comment"><span class="who">${cm.createdBy === v.me ? 'You' : v.name(cm.createdBy)}</span><span class="when">${ago(cm.createdAt)}</span>
          ${cm.createdBy === v.me && html`<button class="link small" style="float:right;padding:0" onClick=${() => store.remove(route.gid, cm.id)}>Delete</button>`}
          <div style="white-space:pre-wrap">${cm.text}</div></div>`)}
        <div class="composer"><input class="input" value=${text} placeholder="Add a comment" onInput=${ev => setText(ev.target.value)} onKeyDown=${ev => ev.key === 'Enter' && send()} />
          <button class="iconbtn" aria-label="Send comment" onClick=${send}><${Icon} n="send" /></button></div>
      </div>
    </div></div>`;
}

export function PaymentDetail({ route }) {
  useStore();
  const v = view(route.gid);
  const p = v?.G.recs.get(route.id)?.data;
  if (!p) return html`<div class="screen"><${TopBar} title="Payment" /><div class="empty">Not found.</div></div>`;
  const del = () => confirmSheet({ title: 'Delete this payment?', yes: 'Delete', danger: true,
    onYes: () => { store.remove(route.gid, p.id); back(); toast('Payment deleted', { label: 'Undo', run: () => store.restore(route.gid, p.id) }); } });
  return html`<div class="screen nopad">
    <${TopBar} title="">
      <button class="iconbtn" aria-label="Delete" onClick=${del}><${Icon} n="trash" /></button>
      <button class="iconbtn" aria-label="Edit" onClick=${() => go({ name: 'settle', gid: route.gid, id: p.id })}><${Icon} n="edit" /></button>
    <//>
    <div class="dhead"><div class="caticon pay">💸</div><div><h2>${p.from === v.me ? 'You' : v.name(p.from)} paid ${p.to === v.me ? 'you' : v.name(p.to)}</h2>
      <div class="amt">${fmt(p.minor, p.cur)}</div><div class="muted small">${niceDate(p.date)}</div></div></div>
    <div class="body">
      ${p.note && html`<div class="card pad">${p.note}</div>`}
      <div class="muted small" style="margin:0 4px">Recorded by ${p.createdBy === v.me ? 'you' : v.name(p.createdBy)} ${ago(p.createdAt)}</div>
    </div></div>`;
}
