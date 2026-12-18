// Oba Split: boot, screen registry, home tabs (Groups, Friends, Activity, Account).
import { render } from '../vendor/preact-htm.js';
import * as store from './store.js';
import { S, view, myNet } from './store.js';
import * as sync from './sync.js';
import { loadRates, rate } from './fx.js';
import { fmt, decimals as decimalsOf } from './money.js';
import { catOf } from './categories.js';
import { html, useStore, useNav, nav, go, Sheet, Icon, Avatar, GroupIcon, balanceLines, ago, applyTheme, toast, useState } from './ui/common.js';
import { Welcome, parseInvite, JoinScreen } from './ui/join.js';
import { GroupScreen, NewGroup, GroupSettings, InviteScreen, DeletedScreen } from './ui/group.js';
import { ExpenseEditor, ExpenseDetail, PaymentDetail } from './ui/expense.js';
import { SettleUp, BalancesScreen } from './ui/settle.js';
import { ChartsScreen } from './ui/charts.js';
import { ScanScreen } from './ui/receipt.js';
import { ImportScreen } from './ui/importer.js';
import { AccountTab, RelaysScreen, BackupScreen, MoveScreen, AboutScreen, RatesScreen } from './ui/account.js';
import { SearchScreen } from './ui/search.js';

const SCREENS = {
  group: GroupScreen, newgroup: NewGroup, gsettings: GroupSettings, invite: InviteScreen, deleted: DeletedScreen,
  edit: ExpenseEditor, expense: ExpenseDetail, payment: PaymentDetail, settle: SettleUp, balances: BalancesScreen,
  charts: ChartsScreen, scan: ScanScreen, import: ImportScreen, relays: RelaysScreen, backup: BackupScreen,
  move: MoveScreen, about: AboutScreen, rates: RatesScreen, search: SearchScreen, join: JoinScreen, friend: FriendScreen,
};

function App() {
  useStore();
  useNav();
  if (!S.ready) return html`<div class="empty" style="padding-top:40vh">Loading…</div>`;
  if (!S.profile) return html`<${Welcome} />`;
  const stack = nav.stack;
  let base = stack.length - 1;
  while (base > 0 && stack[base].name === 'sheet') base--;
  const r = stack[base];
  const Screen = r.name === 'home' ? Home : SCREENS[r.name];
  return html`${Screen ? html`<${Screen} route=${r} key=${base + r.name} />` : html`<${Home} route=${{ tab: 'groups' }} />`}
    ${stack.slice(base + 1).map((s, i) => html`<${Sheet} route=${s} key=${'s' + i} />`)}`;
}

// ---------- home ----------
function Home({ route }) {
  const tab = route.tab || 'groups';
  const setTab = t => { route.tab = t; nav.listeners.forEach(f => f()); window.scrollTo(0, 0); };
  const unread = unreadCount();
  return html`
    ${tab === 'groups' && html`<${GroupsTab} />`}
    ${tab === 'friends' && html`<${FriendsTab} />`}
    ${tab === 'activity' && html`<${ActivityTab} />`}
    ${tab === 'account' && html`<${AccountTab} />`}
    <nav class="nav"><div class="in">
      ${[['groups', 'people', 'Groups'], ['friends', 'user', 'Friends'], ['activity', 'activity', 'Activity'], ['account', 'gear', 'Account']].map(([id, ic, label]) => html`
        <button class=${tab === id ? 'on' : ''} onClick=${() => setTab(id)} aria-label=${label}>
          <span class="pill"><${Icon} n=${ic} /></span>${label}${id === 'activity' && unread > 0 && tab !== 'activity' ? html`<span class="dot"></span>` : ''}
        </button>`)}
    </div></nav>`;
}

function visibleGroups() { return [...S.groups.values()].filter(G => !G.hidden && !(G.recs.get('group')?.data.del)); }

/** Sum of my balances across groups, converted to my home currency where rates allow. */
function overall() {
  const home = S.profile.homeCur;
  let owed = 0, owe = 0, approx = false;
  const other = {};
  for (const G of visibleGroups()) {
    const v = view(G.gid);
    for (const [cur, x] of Object.entries(myNet(v))) {
      let h = x;
      if (cur !== home) {
        const r = rate(cur, home);
        if (r == null) { other[cur] = (other[cur] || 0) + x; continue; }
        h = Math.round(x / 10 ** decimalsOf(cur) * r * 10 ** decimalsOf(home)); approx = true;
      }
      if (h > 0) owed += h; else owe -= h;
    }
  }
  return { owed, owe, home, approx, other };
}

function SyncLine() {
  const st = sync.relayStatus();
  const up = st.filter(r => r.status === 'open').length;
  const pending = store.pendingCount();
  const offline = !navigator.onLine || up === 0;
  return html`<div class="syncline" onClick=${() => go({ name: 'relays' })}>
    <${Icon} n=${offline ? 'cloudoff' : 'cloud'} />
    ${offline ? (pending ? `Offline · ${pending} change${pending > 1 ? 's' : ''} saved on this phone` : 'Offline · everything is saved on this phone')
      : pending ? `Uploading ${pending} change${pending > 1 ? 's' : ''}…` : `Synced · ${up} of ${st.length} relays connected`}
  </div>`;
}

function GroupsTab() {
  const groups = visibleGroups().filter(G => (view(G.gid).group.kind || 'group') !== 'friend');
  const o = overall();
  const net = o.owed - o.owe;
  const rows = groups.map(G => ({ G, v: view(G.gid) }))
    .sort((a, b) => lastActivity(b.G) - lastActivity(a.G));
  return html`<div class="screen">
    <div class="top"><h1 class="big">Oba Split</h1>
      <button class="iconbtn" aria-label="Search expenses" onClick=${() => go({ name: 'search' })}><${Icon} n="search" /></button>
      <button class="iconbtn" aria-label="Charts" onClick=${() => go({ name: 'charts' })}><${Icon} n="chart" /></button>
    </div>
    <div class="hero">
      <div class="label">Overall, ${net === 0 ? 'you are all settled up' : net > 0 ? 'you are owed' : 'you owe'}</div>
      ${net !== 0 && html`<div class=${'value ' + (net > 0 ? 'pos' : 'neg')}>${o.approx ? '≈ ' : ''}${fmt(Math.abs(net), o.home)}</div>`}
      ${(o.owed > 0 && o.owe > 0) && html`<div class="lines"><div>You are owed <b class="pos">${fmt(o.owed, o.home)}</b> and owe <b class="neg">${fmt(o.owe, o.home)}</b></div></div>`}
      ${Object.entries(o.other).map(([c, v]) => html`<div class="lines">${v > 0 ? 'Plus owed ' : 'Plus you owe '}${fmt(Math.abs(v), c)}</div>`)}
    </div>
    <${SyncLine} />
    <div class="body">
      ${rows.length ? html`<div class="card">${rows.map(({ G, v }) => html`
        <button class="row" onClick=${() => go({ name: 'group', gid: G.gid })}>
          <${GroupIcon} g=${v.group} />
          <div class="main"><div class="t">${v.group.name}</div>
            ${!G.synced && !v.G.recs.has('group') ? html`<div class="s">Downloading…</div>` :
              !v.me ? html`<div class="s pos">Tap to say which member you are</div>` :
              balanceLines(myNet(v), v.group.cur).map(l => html`<div class=${'s ' + l.cls}>${l.text}</div>`)}
          </div><${Icon} n="chevron" />
        </button>`)}</div>`
      : html`<div class="empty"><div class="big">🧾</div><b>No groups yet</b><div>Make one for a trip, your flat or a night out, then send the invite link to everyone.</div></div>`}
      <div class="btns"><button class="btn alt" onClick=${() => go({ name: 'newgroup' })}><${Icon} n="plus" />New group</button>
        <button class="btn alt" onClick=${() => go({ name: 'join' })}><${Icon} n="link" />Join a group</button></div>
    </div>
    ${rows.length > 0 && html`<button class="fab" onClick=${() => go({ name: 'edit', gid: null })}><${Icon} n="plus" />Add expense</button>`}
  </div>`;
}

function lastActivity(G) { let t = G.joinedAt || 0; for (const R of G.recs.values()) if (R.data.updatedAt > t && R.data.t !== 'blob') t = R.data.updatedAt; return t; }

// ---------- friends: everyone I share a group with, matched across groups ----------
export function friends() {
  const map = new Map(); // key -> {key, name, m, emoji, net: {cur: minor}, groups: [{gid, net}]}
  for (const G of visibleGroups()) {
    const v = view(G.gid);
    if (!v.me) continue;
    for (const m of v.memberList) {
      if (m.id === v.me || m.left) continue;
      if (m.person && m.person === S.profile.personId) continue;
      const key = m.person ? 'p:' + m.person : 'n:' + m.name.trim().toLowerCase();
      const f = map.get(key) || { key, name: m.name, m, net: {}, groups: [] };
      const gnet = {};
      for (const d of v.debts) {
        if (d.from === v.me && d.to === m.id) gnet[d.cur] = (gnet[d.cur] || 0) - d.minor;
        if (d.to === v.me && d.from === m.id) gnet[d.cur] = (gnet[d.cur] || 0) + d.minor;
      }
      for (const [c, x] of Object.entries(gnet)) f.net[c] = (f.net[c] || 0) + x;
      f.groups.push({ gid: G.gid, mid: m.id, net: gnet, v });
      map.set(key, f);
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function FriendsTab() {
  const list = friends();
  const owing = list.filter(f => Object.values(f.net).some(x => x));
  const settled = list.filter(f => !Object.values(f.net).some(x => x));
  const Row = f => html`<button class="row" onClick=${() => go({ name: 'friend', key: f.key })}>
    <${Avatar} m=${f.m} />
    <div class="main"><div class="t">${f.name}</div>
      <div class="s">${f.groups.length} group${f.groups.length > 1 ? 's' : ''}</div></div>
    <div class="end">${Object.entries(f.net).filter(([, x]) => x).map(([c, x]) => html`<div class=${x > 0 ? 'pos' : 'neg'}>
      <div class="small">${x > 0 ? 'owes you' : 'you owe'}</div><div class="amt">${fmt(Math.abs(x), c)}</div></div>`)}
      ${!Object.values(f.net).some(x => x) && html`<span class="muted small">settled up</span>`}</div>
  </button>`;
  return html`<div class="screen">
    <div class="top"><h1 class="big">Friends</h1></div>
    <div class="body">
      ${!list.length && html`<div class="empty"><div class="big">🤝</div><b>No friends yet</b><div>Everyone you share a group with shows up here, with what you owe each other across all your groups.</div></div>`}
      ${owing.length > 0 && html`<div class="card">${owing.map(Row)}</div>`}
      ${settled.length > 0 && html`<div class="section">Settled up</div><div class="card">${settled.map(Row)}</div>`}
      <div class="btns"><button class="btn alt" onClick=${() => go({ name: 'newgroup', kind: 'friend' })}><${Icon} n="plus" />Add a friend</button></div>
      <p class="muted small center">Adding a friend makes a two-person group for expenses outside your other groups.</p>
    </div>
  </div>`;
}

function FriendScreen({ route }) {
  useStore();
  const f = friends().find(x => x.key === route.key);
  if (!f) return html`<div class="screen"><div class="top"><button class="iconbtn" onClick=${() => history.back()}><${Icon} n="back" /></button><h1>Friend</h1></div></div>`;
  const total = Object.entries(f.net).filter(([, x]) => x);
  return html`<div class="screen">
    <div class="top"><button class="iconbtn" aria-label="Back" onClick=${() => history.back()}><${Icon} n="back" /></button><h1>${f.name}</h1></div>
    <div class="hero" style="display:flex;gap:16px;align-items:center"><${Avatar} m=${f.m} size="lg" />
      <div>${total.length ? total.map(([c, x]) => html`<div class=${'value ' + (x > 0 ? 'pos' : 'neg')} style="font-size:26px">${x > 0 ? `${f.name} owes you ` : `You owe `}${fmt(Math.abs(x), c)}</div>`)
        : html`<div class="value" style="font-size:24px">All settled up</div>`}</div></div>
    <div class="body">
      <div class="section">By group</div>
      <div class="card">${f.groups.map(g => html`<button class="row" onClick=${() => go({ name: 'group', gid: g.gid })}>
        <${GroupIcon} g=${g.v.group} size=${40} />
        <div class="main"><div class="t">${g.v.group.name}</div>
          <div class="s">${Object.entries(g.net).filter(([, x]) => x).map(([c, x]) => x > 0 ? `${f.name} owes you ${fmt(x, c)}` : `you owe ${fmt(-x, c)}`).join(', ') || 'settled up'}</div></div>
        ${Object.values(g.net).some(x => x) ? html`<span class="chip" onClick=${e => { e.stopPropagation(); const [c, x] = Object.entries(g.net).find(([, y]) => y); go({ name: 'settle', gid: g.gid, from: x > 0 ? g.mid : g.v.me, to: x > 0 ? g.v.me : g.mid, minor: Math.abs(x), cur: c }); }}>Settle</span>` : ''}
      </button>`)}</div>
    </div>
  </div>`;
}

// ---------- activity ----------
export function activity(limit = 120) {
  const items = [];
  for (const G of visibleGroups()) {
    const v = view(G.gid);
    for (const R of G.recs.values()) {
      const d = R.data;
      if (!['expense', 'payment', 'comment', 'member', 'fx'].includes(d.t)) continue;
      if (d.t === 'member' && !d.person) continue;
      items.push({ G, v, d, at: d.updatedAt || d.createdAt || 0 });
    }
  }
  return items.sort((a, b) => b.at - a.at).slice(0, limit);
}
function unreadCount() {
  const seen = S.profile?.activitySeen || 0;
  let n = 0;
  for (const it of activity(60)) if (it.at > seen && it.d.dev !== S.profile.deviceId && it.d.dev !== 'auto') n++;
  return n;
}

function describe({ v, d }) {
  const who = d.updatedBy === v.me ? 'You' : v.name(d.updatedBy);
  const edited = d.updatedAt - d.createdAt > 2000;
  const dev = d.dev === 'auto';
  if (d.t === 'expense') {
    const mine = (d.paid?.[v.me] || 0) - (d.owed?.[v.me] || 0);
    const verb = d.del ? 'deleted' : dev ? 'repeat:' : edited ? 'updated' : 'added';
    return {
      icon: catOf(d.cat).icon, text: dev && !d.del && !edited ? html`Repeating expense <b>“${d.desc}”</b> was added` : html`<b>${who}</b> ${verb === 'repeat:' ? 'updated' : verb} <b>“${d.desc}”</b>`,
      sub: d.del ? '' : mine > 0 ? html`<span class="pos">You get back ${fmt(mine, d.cur)}</span>` : mine < 0 ? html`<span class="neg">You owe ${fmt(-mine, d.cur)}</span>` : 'You are not involved',
    };
  }
  if (d.t === 'payment') {
    const from = d.from === v.me ? 'You' : v.name(d.from), to = d.to === v.me ? 'you' : v.name(d.to);
    return { icon: '💸', pay: true, text: html`<b>${who}</b> ${d.del ? 'deleted a payment' : edited ? 'updated a payment' : 'recorded a payment'}`, sub: `${from} paid ${to} ${fmt(d.minor, d.cur)}` };
  }
  if (d.t === 'comment') {
    const e = v.G.recs.get(d.on)?.data;
    return { icon: '💬', text: html`<b>${who}</b> commented on <b>“${e?.desc || 'an expense'}”</b>`, sub: d.del ? '(deleted)' : `“${d.text}”` };
  }
  if (d.t === 'fx') return { icon: '💱', text: html`<b>${who}</b> converted ${d.from} debts to ${d.to}`, sub: `at 1 ${d.from} = ${d.rate.toFixed(4)} ${d.to}` };
  if (d.t === 'member') return { icon: '👋', text: html`<b>${d.id === v.me ? 'You' : d.name}</b> joined`, sub: '' };
  return { icon: '•', text: '', sub: '' };
}

function ActivityTab() {
  const items = activity();
  const seen = S.profile.activitySeen || 0;
  const [mark] = useState(() => { setTimeout(() => store.saveProfile({ activitySeen: Date.now() }), 400); return seen; });
  const open = it => {
    if (it.d.t === 'expense' && !it.d.del) go({ name: 'expense', gid: it.G.gid, id: it.d.id });
    else if (it.d.t === 'payment' && !it.d.del) go({ name: 'payment', gid: it.G.gid, id: it.d.id });
    else if (it.d.t === 'comment') go({ name: 'expense', gid: it.G.gid, id: it.d.on });
    else if (it.d.del) go({ name: 'deleted', gid: it.G.gid });
    else go({ name: 'group', gid: it.G.gid });
  };
  return html`<div class="screen">
    <div class="top"><h1 class="big">Activity</h1></div>
    <div class="body">
      ${!items.length && html`<div class="empty"><div class="big">📭</div><b>Nothing yet</b><div>Expenses, payments and comments from all your groups show up here.</div></div>`}
      ${items.length > 0 && html`<div class="card">${items.map(it => {
        const x = describe(it);
        const fresh = it.at > mark && it.d.dev !== S.profile.deviceId;
        return html`<button class="row" onClick=${() => open(it)}>
          <div class=${'caticon' + (x.pay ? ' pay' : '')}>${x.icon}</div>
          <div class="main"><div class="s wrap" style="color:var(--ink)">${x.text} in <b>${it.v.group.name}</b></div>
            ${x.sub && html`<div class="s">${x.sub}</div>`}<div class="s small">${ago(it.at)}</div></div>
          ${fresh ? html`<span class="status-dot down" title="New"></span>` : ''}
        </button>`;
      })}</div>`}
    </div>
  </div>`;
}

// ---------- boot ----------
async function boot() {
  await store.init();
  applyTheme();
  render(html`<${App} />`, document.getElementById('app'));
  if (S.profile) sync.start();
  loadRates();
  // An invite link opened this page (or the Android app passed one in).
  const tryLink = url => { const inv = parseInvite(url); if (inv) { if (S.profile) go({ name: 'join', invite: inv }); else { window.__pendingInvite = inv; store.emit(); } return true; } return false; };
  if (tryLink(location.href)) history.replaceState({ depth: nav.stack.length }, '', location.pathname + location.search);
  window.obaOpenLink = url => tryLink(url);
  addEventListener('hashchange', () => { if (tryLink(location.href)) history.replaceState({ depth: nav.stack.length }, '', location.pathname + location.search); });
  window.obaBack = () => { if (nav.stack.length > 1) { history.back(); return true; } return false; };
  window.obaResume = () => { sync.wake(); loadRates(); };
  addEventListener('online', () => loadRates());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadRates(); });
  window.__oba = { S, store, sync, view, nav, go };
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.ObaSplitAndroid) navigator.serviceWorker.register('sw.js').catch(() => {});
}
export function startSync() { sync.start(); }
boot();
