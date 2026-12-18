// A group: its expenses, new group, settings (members, default split, simplify), invite, deleted items.
import * as store from '../store.js';
import { S, view, myNet } from '../store.js';
import { newId } from '../crypto.js';
import { fmt, decimals, COMMON_CURRENCIES, currencyName, minorToInput } from '../money.js';
import { catOf, CAT } from '../categories.js';
import { toCSV } from '../csv.js';
import { inviteLink } from './join.js';
import { canConvert, convertSheet, totalIn, canRevert, revertSheet } from './convert.js';
import { rateText } from '../fx.js';
import { html, useState, useStore, go, back, replace, resetTo, Icon, Avatar, GroupIcon, balanceLines, dayMon, monthTitle, toast, confirmSheet, sheet, shareText, copyText, saveFile, EMOJIS, ago } from './common.js';

const TYPES = [['trip', 'Trip', '✈️'], ['home', 'Home', '🏠'], ['couple', 'Couple', '💑'], ['other', 'Other', '👥']];

export function TopBar({ title, children, onBack = back }) {
  return html`<div class="top"><button class="iconbtn" aria-label="Back" onClick=${onBack}><${Icon} n="back" /></button><h1>${title}</h1>${children}</div>`;
}

// ---------- group page ----------
export function GroupScreen({ route }) {
  useStore();
  const v = view(route.gid);
  if (!v) return html`<div class="screen"><${TopBar} title="Group" /><div class="empty">This group isn't on this phone any more.</div></div>`;
  const { group, G } = v;
  const mine = myNet(v);
  const myDebts = v.debts.filter(d => d.from === v.me || d.to === v.me)
    .sort((a, b) => (b.cur === v.group.cur) - (a.cur === v.group.cur) || a.cur.localeCompare(b.cur) || b.minor - a.minor);
  // Balances in more than one currency: what they come to together (display only).
  const total = v.me && Object.values(mine).filter(x => x).length > 1 ? totalIn(mine, group.cur) : null;
  const items = [...v.expenses.map(e => ({ k: 'e', d: e })), ...v.payments.map(p => ({ k: 'p', d: p })), ...v.conversions.map(c => ({ k: 'x', d: { ...c, date: new Date(c.createdAt).toISOString().slice(0, 10) } }))]
    .sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '') || b.d.createdAt - a.d.createdAt);
  let lastMonth = '';
  const loading = !G.recs.has('group');
  return html`<div class="screen">
    <${TopBar} title="">
      <button class="iconbtn" aria-label="Search" onClick=${() => go({ name: 'search', gid: route.gid })}><${Icon} n="search" /></button>
      <button class="iconbtn" aria-label="Group settings" onClick=${() => go({ name: 'gsettings', gid: route.gid })}><${Icon} n="gear" /></button>
    <//>
    <div class="hero" style="padding-top:0">
      <div style="display:flex;gap:14px;align-items:center;margin-bottom:10px"><${GroupIcon} g=${group} size=${56} />
        <div style="min-width:0"><div style="font-size:24px;font-weight:750;line-height:1.15">${group.name}</div>
        <div class="muted small">${v.memberList.length} ${v.memberList.length === 1 ? 'person' : 'people'} · ${group.cur}${group.kind === 'friend' ? ' · friend' : ''}</div></div></div>
      ${v.me ? balanceLines(mine, group.cur).map(l => html`<div class=${l.cls} style="font-weight:700;font-size:17px">${l.text[0].toUpperCase() + l.text.slice(1)}</div>`)
        : html`<button class="btn" style="margin-top:6px" onClick=${() => go({ name: 'join', gid: route.gid })}>Which member are you?</button>`}
      <div class="lines">${myDebts.slice(0, 4).map(d => d.from === v.me
        ? html`<div>You owe ${v.name(d.to)} <b class="neg">${fmt(d.minor, d.cur)}</b></div>`
        : html`<div>${v.name(d.from)} owes you <b class="pos">${fmt(d.minor, d.cur)}</b></div>`)}
        ${myDebts.length > 4 && html`<div>…and ${myDebts.length - 4} more</div>`}</div>
      ${total != null && html`<div class="muted small" style="margin-top:8px">${total > 0 ? `In total you're owed about ${fmt(total, group.cur)}`
        : total < 0 ? `In total you owe about ${fmt(-total, group.cur)}` : 'In total you\'re about even'} at today's rates</div>`}
      ${v.me && (canConvert(v) || canRevert(v)) && html`<div style="display:flex;flex-wrap:wrap;column-gap:20px">
        ${canConvert(v) && html`<button class="link icon" style="padding:8px 0 0" onClick=${() => convertSheet(route.gid)}><${Icon} n="swap" />Convert to one currency</button>`}
        ${canRevert(v) && html`<button class="link icon" style="padding:8px 0 0" onClick=${() => revertSheet(route.gid)}><${Icon} n="restore" />Back to original currencies</button>`}
      </div>`}
    </div>
    <div class="chips">
      <button class="chip primary" onClick=${() => go({ name: 'settle', gid: route.gid })}><${Icon} n="coins" />Settle up</button>
      <button class="chip" onClick=${() => go({ name: 'balances', gid: route.gid })}>Balances</button>
      <button class="chip" onClick=${() => go({ name: 'charts', gid: route.gid })}><${Icon} n="chart" />Totals</button>
      <button class="chip" onClick=${() => go({ name: 'scan', gid: route.gid })}><${Icon} n="receipt" />Scan receipt</button>
      <button class="chip" onClick=${() => go({ name: 'invite', gid: route.gid })}><${Icon} n="share" />Invite</button>
      <button class="chip" onClick=${() => exportGroup(route.gid)}><${Icon} n="download" />Export</button>
    </div>
    <div class="body">
      ${loading && html`<div class="empty"><div class="big">⏳</div>Fetching this group from the relays…</div>`}
      ${!loading && !items.length && html`<div class="empty"><div class="big">🧾</div><b>No expenses yet</b>
        <div>Tap <b>Add expense</b> to log the first one${v.memberList.length < 2 ? ', and invite people with the Invite button' : ''}.</div></div>`}
      ${items.map(({ k, d }) => {
        const mt = monthTitle(d.date);
        const head = mt !== lastMonth ? (lastMonth = mt, html`<div class="month">${mt}</div>`) : '';
        return html`${head}<div class="card" style="margin-bottom:8px">${k === 'e' ? html`<${ExpenseRow} v=${v} e=${d} />` : k === 'p' ? html`<${PaymentRow} v=${v} p=${d} />` : html`<${ConvRow} v=${v} c=${d} />`}</div>`;
      })}
    </div>
    <button class="fab nonav" onClick=${() => go({ name: 'edit', gid: route.gid })}><${Icon} n="plus" />Add expense</button>
  </div>`;
}

export function ExpenseRow({ v, e, showGroup }) {
  const { day, mon } = dayMon(e.date);
  const payers = Object.keys(e.paid || {});
  const who = payers.length > 1 ? `${payers.length} people paid` : `${payers[0] === v.me ? 'You' : v.name(payers[0])} paid`;
  const mine = (e.paid?.[v.me] || 0) - (e.owed?.[v.me] || 0);
  const involved = (e.paid?.[v.me] || 0) || (e.owed?.[v.me] || 0);
  return html`<button class="row" onClick=${() => go({ name: 'expense', gid: v.G.gid, id: e.id })}>
    <div class="date">${mon}<b>${day}</b></div>
    <div class="caticon">${catOf(e.cat).icon}</div>
    <div class="main"><div class="t">${e.desc}${e.repeat ? html` <${Icon} n="repeat" size=${14} />` : ''}${e.receipt ? ' 📎' : ''}</div>
      <div class="s">${showGroup ? v.group.name + ' · ' : ''}${who} ${fmt(e.minor, e.cur)}</div></div>
    <div class="end">${!v.me ? '' : !involved ? html`<span class="muted small">not involved</span>`
      : mine > 0 ? html`<div class="pos"><div class="small">you lent</div><div class="amt">${fmt(mine, e.cur)}</div></div>`
      : mine < 0 ? html`<div class="neg"><div class="small">you borrowed</div><div class="amt">${fmt(-mine, e.cur)}</div></div>`
      : html`<span class="muted small">no balance</span>`}</div>
  </button>`;
}

function PaymentRow({ v, p }) {
  const { day, mon } = dayMon(p.date);
  const from = p.from === v.me ? 'You' : v.name(p.from), to = p.to === v.me ? 'you' : v.name(p.to);
  return html`<button class="row" onClick=${() => go({ name: 'payment', gid: v.G.gid, id: p.id })}>
    <div class="date">${mon}<b>${day}</b></div><div class="caticon pay">💸</div>
    <div class="main"><div class="t">${from} paid ${to}</div><div class="s">${p.note || 'Payment'}</div></div>
    <div class="end"><div class="amt">${fmt(p.minor, p.cur)}</div></div>
  </button>`;
}

function ConvRow({ v, c }) {
  const { day, mon } = dayMon(c.date);
  return html`<div class="row"><div class="date">${mon}<b>${day}</b></div><div class="caticon">💱</div>
    <div class="main"><div class="t">Converted ${c.from} to ${c.to}</div><div class="s">${rateText(c.from, c.to, c.rate)} · by ${c.createdBy === v.me ? 'you' : v.name(c.createdBy)}</div></div>
    <button class="link" onClick=${() => revertSheet(v.G.gid, c.id)}>Undo</button></div>`;
}

// ---------- export ----------
export function exportGroup(gid) {
  const v = view(gid);
  const ms = v.memberList;
  const rows = [['Date', 'Description', 'Category', 'Cost', 'Currency', 'Paid by', 'Notes', ...ms.map(m => m.name)]];
  const all = [...v.expenses.map(e => ['e', e]), ...v.payments.map(p => ['p', p])].sort((a, b) => (a[1].date || '').localeCompare(b[1].date || ''));
  const amt = (m, cur) => minorToInput(m, cur);
  for (const [k, d] of all) {
    if (k === 'e') {
      rows.push([d.date, d.desc, catOf(d.cat).name, amt(d.minor, d.cur), d.cur,
        Object.keys(d.paid || {}).map(id => v.name(id)).join(' + '), d.notes || '',
        ...ms.map(m => amt((d.paid?.[m.id] || 0) - (d.owed?.[m.id] || 0), d.cur))]);
    } else {
      rows.push([d.date, `${v.name(d.from)} paid ${v.name(d.to)}`, 'Payment', amt(d.minor, d.cur), d.cur, v.name(d.from), d.note || '',
        ...ms.map(m => amt(m.id === d.from ? d.minor : m.id === d.to ? -d.minor : 0, d.cur))]);
    }
  }
  rows.push([]);
  for (const cur of Object.keys(v.ledger.net)) rows.push(['', 'Total balance', '', '', cur, '', '', ...ms.map(m => amt(v.ledger.net[cur][m.id] || 0, cur))]);
  const name = `${v.group.name.replace(/[^\w\- ]+/g, '').trim() || 'group'} ${new Date().toISOString().slice(0, 10)}.csv`;
  saveFile(name, 'text/csv', toCSV(rows));
  toast('Exported ' + name);
}

// ---------- new group / new friend ----------
export function NewGroup({ route }) {
  const friend = route.kind === 'friend';
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState(friend ? '🤝' : '🏖️');
  const [type, setType] = useState('trip');
  const [cur, setCur] = useState(S.profile.homeCur);
  const [people, setPeople] = useState(['']);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const G = await store.createGroup(friend
      ? { name: name.trim(), emoji, type: 'other', cur, members: [name.trim()], kind: 'friend' }
      : { name, emoji, type, cur, members: people });
    replace({ name: 'group', gid: G.gid });
    go({ name: 'invite', gid: G.gid, fresh: true });
  };
  return html`<div class="screen nopad">
    <${TopBar} title=${friend ? 'Add a friend' : 'New group'} />
    <div class="body">
      <label class="field"><span>${friend ? 'Friend\'s name' : 'Group name'}</span>
        <input class="input bigdesc" value=${name} onInput=${e => setName(e.target.value)} placeholder=${friend ? 'e.g. Sam' : 'e.g. Barcelona 2027'} maxlength="60" /></label>
      ${!friend && html`
        <div class="field"><span>Type</span><div class="seg">${TYPES.map(([id, label, ic]) => html`<button class=${type === id ? 'on' : ''} onClick=${() => setType(id)}>${ic} ${label}</button>`)}</div></div>
        <div class="field"><span>Picture</span><div class="emojis">${EMOJIS.map(e => html`<button class=${emoji === e ? 'on' : ''} onClick=${() => setEmoji(e)}>${e}</button>`)}</div></div>`}
      <label class="field"><span>Main currency</span><select class="input" value=${cur} onChange=${e => setCur(e.target.value)}>
        ${COMMON_CURRENCIES.map(c => html`<option value=${c}>${c} · ${currencyName(c)}</option>`)}</select></label>
      ${!friend && html`<div class="field"><span>Who's in it (besides you)</span>
        ${people.map((p, i) => html`<input class="input" style="margin-bottom:8px" value=${p} placeholder=${`Person ${i + 1}`} maxlength="40"
          onInput=${e => { const n = [...people]; n[i] = e.target.value; if (i === n.length - 1 && e.target.value) n.push(''); setPeople(n); }} />`)}
        <div class="muted small">You can add more people later, and anyone can join with the invite link.</div></div>`}
      <button class="btn" disabled=${!name.trim() || busy} onClick=${create}>${friend ? 'Add friend' : 'Create group'}</button>
    </div></div>`;
}

// ---------- invite ----------
export function InviteScreen({ route }) {
  useStore();
  const v = view(route.gid);
  const link = inviteLink(v.G, v.group.name);
  const [qr, setQr] = useState('');
  if (!qr) import('../../vendor/qrcode.js').then(({ default: qrcode }) => { const q = qrcode(0, 'M'); q.addData(link); q.make(); setQr(q.createSvgTag({ cellSize: 6, margin: 2, scalable: true })); });
  const msg = `Join "${v.group.name}" on Oba Split to share expenses: ${link}`;
  return html`<div class="screen nopad">
    <${TopBar} title="Invite people" />
    <div class="body center">
      ${route.fresh && html`<div class="note ok" style="text-align:left">Group made. Now send the link to everyone in it.</div>`}
      <p class="muted" style="margin:0 8px 16px">Anyone who opens this link (or scans the code) joins <b>${v.group.name}</b> and can see and add expenses. Send it only to people in the group.</p>
      <div class="qrbox" dangerouslySetInnerHTML=${{ __html: qr }}></div>
      <button class="btn" onClick=${() => shareText(msg, 'Join ' + v.group.name)}><${Icon} n="share" />Send the invite link</button>
      <div class="btns"><button class="btn alt" onClick=${() => { copyText(link); toast('Link copied'); }}><${Icon} n="link" />Copy link</button></div>
      <div class="code" style="text-align:left;margin-top:8px">${link}</div>
      <p class="muted small" style="margin-top:14px;text-align:left">They can open it in the Oba Split app (Join a group → paste or scan), or in any phone browser, iPhone included.</p>
    </div></div>`;
}

// ---------- settings ----------
export function GroupSettings({ route }) {
  useStore();
  const v = view(route.gid);
  if (!v) return null;
  const { group, G } = v;
  const save = fields => store.put(route.gid, 'group', { ...group, ...fields });
  const bal = id => Object.values(v.ledger.net).some(n => n[id]);
  const editName = () => sheet(close => html`<${TextSheet} title="Group name" value=${group.name} onSave=${t => { save({ name: t }); close(); }} />`);
  const editEmoji = () => sheet(close => html`<h2>Picture</h2><div class="emojis">${EMOJIS.map(e => html`<button class=${group.emoji === e ? 'on' : ''} onClick=${() => { save({ emoji: e }); close(); }}>${e}</button>`)}</div>`);
  const editCur = () => sheet(close => html`<h2>Main currency</h2><div class="card">${COMMON_CURRENCIES.map(c => html`<button class="row" style="min-height:48px" onClick=${() => { save({ cur: c }); close(); }}><div class="main"><b>${c}</b> · ${currencyName(c)}</div>${group.cur === c ? html`<${Icon} n="check" />` : ''}</button>`)}</div>`);
  const addMember = () => sheet(close => html`<${TextSheet} title="Add a person" placeholder="Their name" onSave=${t => { store.put(route.gid, newId(), { t: 'member', name: t, emoji: '', person: null }); close(); toast(`${t} added. Send them the invite link.`); }} />`);
  const memberMenu = m => sheet(close => html`<h2>${m.name}</h2>
    <div class="card">
      <button class="row" onClick=${() => { close(); setTimeout(() => sheet(c2 => html`<${TextSheet} title="Rename" value=${m.name} onSave=${t => { store.put(route.gid, m.id, { ...m, name: t }); c2(); }} />`), 30); }}><${Icon} n="edit" /><div class="main">Rename</div></button>
      ${m.id !== v.me && html`<button class="row" onClick=${() => { store.setMe(route.gid, m.id); close(); toast(`You are now ${m.name} in this group`); }}><${Icon} n="user" /><div class="main">This is me</div></button>`}
      ${m.id !== v.me && html`<button class="row" onClick=${() => {
        close();
        if (bal(m.id)) setTimeout(() => confirmSheet({ title: `${m.name} isn't settled up`, text: 'Settle their balance first, then you can remove them.', yes: 'OK', onYes: () => {} }), 30);
        else setTimeout(() => confirmSheet({ title: `Remove ${m.name}?`, text: 'Their past expenses stay. They will no longer show in new expenses.', yes: 'Remove', danger: true, onYes: () => store.put(route.gid, m.id, { ...m, left: true }) }), 30);
      }}><${Icon} n="trash" /><div class="main neg">Remove from group</div></button>`}
    </div>`);
  const active = v.memberList.filter(m => !m.left);
  const left = v.memberList.filter(m => m.left);
  return html`<div class="screen nopad">
    <${TopBar} title="Group settings" />
    <div class="body">
      <div class="card">
        <button class="row" onClick=${editEmoji}><${GroupIcon} g=${group} size=${44} /><div class="main"><div class="t">${group.name}</div><div class="s">Tap to change the picture</div></div></button>
        <button class="row" onClick=${editName}><${Icon} n="edit" /><div class="main"><div class="t">Name</div><div class="s">${group.name}</div></div></button>
        <button class="row" onClick=${editCur}><${Icon} n="coins" /><div class="main"><div class="t">Main currency</div><div class="s">${group.cur} · ${currencyName(group.cur)}</div></div></button>
        ${group.kind !== 'friend' && html`<div class="row"><${Icon} n="people" /><div class="main"><div class="t">Type</div></div>
          <select class="mini" style="width:auto" value=${group.type || 'other'} onChange=${e => save({ type: e.target.value })}>${TYPES.map(([id, l]) => html`<option value=${id}>${l}</option>`)}</select></div>`}
      </div>

      <div class="section">People<span class="grow"></span><button class="link" onClick=${() => go({ name: 'invite', gid: route.gid })}>Invite</button></div>
      <div class="card">
        ${active.map(m => html`<button class="row" onClick=${() => memberMenu(m)}><${Avatar} m=${m} />
          <div class="main"><div class="t">${m.name}${m.id === v.me ? ' (you)' : ''}</div><div class="s">${m.person ? 'Using Oba Split' : 'Not joined yet'}</div></div>
          <div class="end small">${Object.entries(v.ledger.net).filter(([, n]) => n[m.id]).map(([c, n]) => html`<div class=${n[m.id] > 0 ? 'pos' : 'neg'}>${n[m.id] > 0 ? 'gets back ' : 'owes '}${fmt(Math.abs(n[m.id]), c)}</div>`)}</div></button>`)}
        <button class="row" onClick=${addMember}><div class="av" style="background:var(--accent-soft);color:var(--accent-ink)"><${Icon} n="plus" /></div><div class="main"><div class="t">Add a person</div></div></button>
      </div>
      ${left.length > 0 && html`<div class="muted small" style="margin:-4px 4px 12px">Removed: ${left.map(m => m.name).join(', ')} · <button class="link" onClick=${() => left.forEach(m => store.put(route.gid, m.id, { ...m, left: false }))}>bring back</button></div>`}

      <div class="section">Splitting</div>
      <div class="card">
        <div class="row"><div class="main"><div class="t">Simplify debts</div><div class="s wrap">Combine what everyone owes into the fewest payments (A owes B, B owes C → A pays C).</div></div>
          <button class=${'switch' + (group.simplify !== false ? ' on' : '')} aria-label="Simplify debts" onClick=${() => save({ simplify: group.simplify === false })}></button></div>
        <button class="row" onClick=${() => go({ name: 'edit', gid: route.gid, defaultSplit: true })}><div class="main"><div class="t">Default split</div>
          <div class="s wrap">${describeDefault(v)}</div></div><${Icon} n="chevron" /></button>
      </div>

      <div class="section">More</div>
      <div class="card">
        <button class="row" onClick=${() => go({ name: 'import', gid: route.gid })}><${Icon} n="upload" /><div class="main"><div class="t">Import from a bank statement</div><div class="s">CSV from Monzo, Starling, HSBC and most banks</div></div></button>
        <button class="row" onClick=${() => exportGroup(route.gid)}><${Icon} n="download" /><div class="main"><div class="t">Export as spreadsheet (CSV)</div></div></button>
        <button class="row" onClick=${() => go({ name: 'deleted', gid: route.gid })}><${Icon} n="restore" /><div class="main"><div class="t">Deleted expenses</div><div class="s">${v.deleted.length ? `${v.deleted.length} you can restore` : 'None'}</div></div></button>
      </div>
      <div class="card">
        <button class="row" onClick=${() => confirmSheet({ title: `Leave ${group.name}?`, text: 'It is removed from this phone only. Everyone else keeps it, and you can rejoin with the invite link.', yes: 'Leave', danger: true,
          onYes: () => { store.leaveGroup(route.gid); resetTo({ name: 'home', tab: 'groups' }); } })}><${Icon} n="x" /><div class="main neg"><div class="t">Leave group (this phone)</div></div></button>
        <button class="row" onClick=${() => confirmSheet({ title: `Delete ${group.name} for everyone?`, text: 'It disappears from every member\'s phone the next time they go online. This can\'t be undone from the app.', yes: 'Delete for everyone', danger: true,
          onYes: () => { save({ del: true }); store.leaveGroup(route.gid); resetTo({ name: 'home', tab: 'groups' }); } })}><${Icon} n="trash" /><div class="main neg"><div class="t">Delete group for everyone</div></div></button>
      </div>
      <p class="muted small">Group id ${G.gid.slice(0, 12)}… · joined ${ago(G.joinedAt)}</p>
    </div></div>`;
}

function describeDefault(v) {
  const d = v.group.defSplit;
  if (!d) return 'Equally between everyone';
  const parts = Object.entries(d.w || {}).filter(([, x]) => x).map(([id, x]) => `${v.name(id)} ${x}${d.mode === 'percent' ? '%' : ''}`);
  return (d.mode === 'percent' ? 'By percentage: ' : 'By shares: ') + parts.join(', ');
}

export function TextSheet({ title, value = '', placeholder = '', onSave }) {
  const [t, setT] = useState(value);
  return html`<h2>${title}</h2><input class="input" value=${t} placeholder=${placeholder} maxlength="60" onInput=${e => setT(e.target.value)}
      onKeyDown=${e => { if (e.key === 'Enter' && t.trim()) onSave(t.trim()); }} ref=${el => el && setTimeout(() => el.focus(), 50)} />
    <div class="btns"><button class="btn alt" onClick=${back}>Cancel</button><button class="btn" disabled=${!t.trim()} onClick=${() => onSave(t.trim())}>Save</button></div>`;
}

// ---------- deleted ----------
export function DeletedScreen({ route }) {
  useStore();
  const v = view(route.gid);
  return html`<div class="screen nopad"><${TopBar} title="Deleted expenses" />
    <div class="body">${!v.deleted.length ? html`<div class="empty">Nothing deleted.</div>` : html`<div class="card">${v.deleted.map(d => html`
      <div class="row strike"><div class="caticon">${d.t === 'payment' ? '💸' : catOf(d.cat).icon}</div>
        <div class="main"><div class="t">${d.t === 'payment' ? `${v.name(d.from)} paid ${v.name(d.to)}` : d.desc}</div>
          <div class="s">${fmt(d.minor, d.cur)} · deleted ${ago(d.updatedAt)} by ${d.updatedBy === v.me ? 'you' : v.name(d.updatedBy)}</div></div>
        <button class="chip" onClick=${() => { store.restore(route.gid, d.id); toast('Restored'); }}><${Icon} n="restore" />Restore</button></div>`)}</div>`}
    </div></div>`;
}
