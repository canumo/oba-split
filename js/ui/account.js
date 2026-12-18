// Account tab: you, currency, theme, sync status, backup/restore, moving to a new phone, about.
import * as store from '../store.js';
import { S, DEFAULT_RELAYS } from '../store.js';
import * as sync from '../sync.js';
import { b64u } from '../crypto.js';
import { COMMON_CURRENCIES, currencyName, fmt, toMinor, convert, decimals } from '../money.js';
import { loadRates, rates, rate, ratesInfo, ratesLine, rateText } from '../fx.js';
import { PUBLIC_URL, scanQR, parseInvite } from './join.js';
import { html, useState, useEffect, useStore, go, back, resetTo, Icon, Avatar, toast, sheet, confirmSheet, saveFile, pickFile, copyText, shareText, applyTheme, PEOPLE_EMOJIS, isAndroidApp } from './common.js';
import { TopBar, TextSheet } from './group.js';

export const VERSION = '1.0.2';

export function AccountTab() {
  useStore();
  const p = S.profile;
  const st = sync.relayStatus();
  const up = st.filter(r => r.status === 'open').length;
  const editName = () => sheet(close => html`<${TextSheet} title="Your name" value=${p.name} onSave=${async t => {
    await store.saveProfile({ name: t });
    for (const G of S.groups.values()) { const m = G.me && G.recs.get(G.me)?.data; if (m && m.name !== t) store.put(G.gid, G.me, { ...m, name: t }); }
    close();
  }} />`);
  const editEmoji = () => sheet(close => html`<h2>Your picture</h2><div class="emojis">${['', ...PEOPLE_EMOJIS].map(e => html`<button class=${p.emoji === e ? 'on' : ''} onClick=${async () => {
    await store.saveProfile({ emoji: e });
    for (const G of S.groups.values()) { const m = G.me && G.recs.get(G.me)?.data; if (m && m.emoji !== e) store.put(G.gid, G.me, { ...m, emoji: e }); }
    close();
  }}>${e || '🔤'}</button>`)}</div>`);
  const setTheme = async t => { await store.saveProfile({ theme: t }); applyTheme(); };
  return html`<div class="screen">
    <div class="top"><h1 class="big">Account</h1></div>
    <div class="body">
      <div class="card"><button class="row" onClick=${editName}><${Avatar} m=${{ id: p.personId, name: p.name, emoji: p.emoji }} size="lg" />
        <div class="main"><div class="t" style="font-size:20px">${p.name}</div><div class="s">Tap to change your name</div></div><${Icon} n="edit" /></button>
        <button class="row" onClick=${editEmoji}><${Icon} n="user" /><div class="main"><div class="t">Picture</div><div class="s">${p.emoji || 'Your initials'}</div></div></button></div>

      <div class="section">Preferences</div>
      <div class="card">
        <div class="row"><${Icon} n="coins" /><div class="main"><div class="t">Home currency</div><div class="s">Used for your overall balance and new groups</div></div>
          <select class="mini" style="width:auto" value=${p.homeCur} onChange=${e => store.saveProfile({ homeCur: e.target.value })}>${COMMON_CURRENCIES.map(c => html`<option value=${c}>${c}</option>`)}</select></div>
        <button class="row" onClick=${() => go({ name: 'rates' })}><${Icon} n="swap" /><div class="main"><div class="t">Exchange rates</div>
          <div class="s">${ratesInfo() ? `${rateText(p.homeCur, ratesList()[0] || 'EUR')} · converter` : 'Converter and today\'s rates'}</div></div><${Icon} n="chevron" /></button>
        <div class="row"><${Icon} n="moon" /><div class="main"><div class="t">Appearance</div></div>
          <div class="seg" style="width:220px">${[['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([id, l]) => html`<button class=${(p.theme || 'system') === id ? 'on' : ''} onClick=${() => setTheme(id)}>${l}</button>`)}</div></div>
      </div>

      <div class="section">Your data</div>
      <div class="card">
        <button class="row" onClick=${() => go({ name: 'relays' })}><${Icon} n=${up ? 'cloud' : 'cloudoff'} /><div class="main"><div class="t">Sync</div>
          <div class="s">${up} of ${st.length} relays connected${store.pendingCount() ? ` · ${store.pendingCount()} waiting to upload` : ''}</div></div><${Icon} n="chevron" /></button>
        <button class="row" onClick=${() => go({ name: 'move' })}><${Icon} n="phone" /><div class="main"><div class="t">Move to a new phone</div><div class="s">Bring all your groups across with a QR code</div></div><${Icon} n="chevron" /></button>
        <button class="row" onClick=${() => go({ name: 'backup' })}><${Icon} n="download" /><div class="main"><div class="t">Backup and restore</div><div class="s">Save everything to a file</div></div><${Icon} n="chevron" /></button>
        <button class="row" onClick=${() => go({ name: 'charts' })}><${Icon} n="chart" /><div class="main"><div class="t">Totals across all groups</div></div><${Icon} n="chevron" /></button>
      </div>

      <div class="section">Oba Split</div>
      <div class="card">
        <button class="row" onClick=${() => go({ name: 'about' })}><${Icon} n="lock" /><div class="main"><div class="t">How it works and privacy</div></div><${Icon} n="chevron" /></button>
        <button class="row" onClick=${() => shareText(`Oba Split: free bill splitting, no account, no ads. ${PUBLIC_URL}`)}><${Icon} n="share" /><div class="main"><div class="t">Tell a friend about Oba Split</div></div></button>
      </div>
      <p class="muted small center">Oba Split ${VERSION} · Free, no ads, no limits</p>
    </div></div>`;
}

// ---------- sync / relays ----------
export function RelaysScreen() {
  useStore();
  const [add, setAdd] = useState('');
  const st = sync.relayStatus();
  const save = relays => { store.saveSettings({ relays }); sync.applyRelays(); };
  return html`<div class="screen nopad"><${TopBar} title="Sync" />
    <div class="body">
      <p class="muted" style="margin:0 4px 14px">Your groups are copied, end-to-end encrypted, to these free public Nostr relays. Every change goes to all of them, so it doesn't matter if one is down. Everyone in a group should use at least some of the same relays (the default list is the same for everyone).</p>
      <div class="card">${st.map(r => html`<div class="row"><span class=${'status-dot ' + (r.status || 'idle')}></span>
        <div class="main"><div class="t">${r.host}</div><div class="s">${r.status === 'open' ? 'Connected' : r.status === 'connecting' ? 'Connecting…' : r.status === 'offline' ? 'Offline' : r.error || 'Not connected'}</div></div>
        <button class="iconbtn" aria-label=${'Remove ' + r.host} onClick=${() => confirmSheet({ title: `Stop using ${r.host}?`, yes: 'Remove', onYes: () => save(S.settings.relays.filter(u => u !== r.url)) })}><${Icon} n="x" size=${18} /></button></div>`)}</div>
      <div class="btns"><button class="btn" onClick=${() => { sync.fullSync(); toast('Checking every relay…'); }}><${Icon} n="repeat" />Sync now</button></div>
      <div class="section">Add a relay</div>
      <div style="display:flex;gap:8px"><input class="input" value=${add} placeholder="wss://…" onInput=${e => setAdd(e.target.value)} />
        <button class="btn" style="width:auto" disabled=${!/^wss:\/\/\S+$/.test(add.trim())} onClick=${() => { save([...new Set([...S.settings.relays, add.trim()])]); setAdd(''); }}>Add</button></div>
      <button class="link" style="margin-top:8px" onClick=${() => save(DEFAULT_RELAYS.slice())}>Reset to the default relays</button>
      <div class="section">Recent sync events</div>
      <div class="card pad small muted" style="max-height:220px;overflow:auto">${sync.syncLog().slice(-40).reverse().map(l => html`<div>${l}</div>`)}${!sync.syncLog().length && 'Nothing to report.'}</div>
    </div></div>`;
}

// ---------- backup ----------
function backupData() {
  const groups = [...S.groups.values()].map(G => ({ secret: G.secret, me: G.me, nameHint: G.nameHint, joinedAt: G.joinedAt,
    records: [...G.recs.values()].map(R => ({ id: R.id, ver: R.ver, data: R.data })) }));
  return { app: 'oba-split', v: 1, at: new Date().toISOString(), profile: S.profile, settings: S.settings, groups };
}

async function restoreData(b, { replaceProfile }) {
  if (b?.app !== 'oba-split' || !Array.isArray(b.groups)) throw new Error('Not an Oba Split backup');
  if (replaceProfile && b.profile) await store.saveProfile({ ...b.profile, deviceId: S.profile?.deviceId || b.profile.deviceId });
  let n = 0;
  for (const g of b.groups) {
    const G = await store.joinGroup(g.secret, g.nameHint);
    for (const r of g.records || []) store.merge(G.gid, r.data, r.ver, null);
    if (g.me && !G.me) store.setGroupLocal(G.gid, { me: g.me });
    n++;
  }
  sync.wake();
  return n;
}

export function BackupScreen() {
  const [msg, setMsg] = useState(null);
  const save = () => {
    const name = `Oba Split backup ${new Date().toISOString().slice(0, 10)}.json`;
    saveFile(name, 'application/json', JSON.stringify(backupData()));
    setMsg({ ok: true, text: `Saved ${name}. Keep it somewhere safe: it holds the keys to all your groups.` });
  };
  const load = async () => {
    const f = await pickFile('.json,application/json');
    if (!f) return;
    try {
      const b = JSON.parse(await f.text());
      const n = await restoreData(b, { replaceProfile: b.profile?.personId && b.profile.personId !== S.profile.personId && !S.groups.size });
      setMsg({ ok: true, text: `Restored ${n} group${n === 1 ? '' : 's'}.` });
    } catch (e) { setMsg({ ok: false, text: 'That file isn\'t an Oba Split backup.' }); }
  };
  return html`<div class="screen nopad"><${TopBar} title="Backup and restore" />
    <div class="body">
      <p class="muted" style="margin:0 4px 14px">Everything is already on this phone and on the relays, but a backup file is a copy you control: every group, expense and receipt, plus the keys to rejoin them.</p>
      <button class="btn" onClick=${save}><${Icon} n="download" />Save a backup file</button>
      <div class="btns"><button class="btn alt" onClick=${load}><${Icon} n="upload" />Restore from a backup</button></div>
      ${msg && html`<div class=${'note ' + (msg.ok ? 'ok' : 'err')}>${msg.text}</div>`}
      <p class="muted small">Restoring adds the groups in the file to this phone; nothing here is deleted.</p>
    </div></div>`;
}

// ---------- move to a new phone ----------
export function moveCode() {
  const p = S.profile;
  const payload = { p: { i: p.personId, n: p.name, e: p.emoji || '', c: p.homeCur }, g: [...S.groups.values()].filter(G => !G.hidden).map(G => [G.secret, G.me || '']) };
  return b64u.enc(new TextEncoder().encode(JSON.stringify(payload)));
}

export async function applyMove(code) {
  const x = JSON.parse(new TextDecoder().decode(b64u.dec(code)));
  if (!x?.p?.i || !Array.isArray(x.g)) throw new Error('bad code');
  const fresh = !S.profile;
  const base = S.profile || store.newProfile(x.p.n, x.p.e);
  await store.saveProfile({ ...base, personId: x.p.i, name: x.p.n, emoji: x.p.e, homeCur: x.p.c || base.homeCur });
  for (const [secret, me] of x.g) {
    const G = await store.joinGroup(secret);
    if (me && !G.me) store.setGroupLocal(G.gid, { me });
  }
  if (fresh) (await import('../app.js')).startSync(); else sync.wake();
  return x.g.length;
}

export function MoveScreen({ route }) {
  useStore();
  const [qr, setQr] = useState('');
  const [mode, setMode] = useState(route.code ? 'in' : 'out');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState(null);
  const link = `${PUBLIC_URL}#move=${moveCode()}`;
  useEffect(() => {
    import('../../vendor/qrcode.js').then(({ default: qrcode }) => { const q = qrcode(0, 'L'); q.addData(link); q.make(); setQr(q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })); });
  }, [link]);
  const take = async code => {
    try {
      const n = await applyMove(code);
      setMsg({ ok: true, text: `Brought ${n} group${n === 1 ? '' : 's'} to this phone. They download in a few seconds.` });
      setTimeout(() => resetTo({ name: 'home', tab: 'groups' }), 1500);
    } catch { setMsg({ ok: false, text: 'That isn\'t a move code from Oba Split.' }); }
  };
  useEffect(() => { if (route.code) confirmSheet({ title: 'Bring your groups to this phone?', text: 'This phone will use your name and see all the groups from your other phone.', yes: 'Bring them over', onYes: () => take(route.code) }); }, []);
  return html`<div class="screen nopad"><${TopBar} title="Move to a new phone" />
    <div class="body">
      <div class="seg" style="margin-bottom:16px"><button class=${mode === 'out' ? 'on' : ''} onClick=${() => setMode('out')}>From this phone</button><button class=${mode === 'in' ? 'on' : ''} onClick=${() => setMode('in')}>To this phone</button></div>
      ${mode === 'out' ? html`
        <p class="muted" style="margin:0 4px 14px">On the new phone, install Oba Split, then choose <b>Account → Move to a new phone → To this phone</b> and scan this code. Both phones can stay in use.</p>
        <div class="qrbox" dangerouslySetInnerHTML=${{ __html: qr }}></div>
        <div class="note err" style="font-weight:500">This code opens <b>all</b> your groups. Don't share it with anyone else.</div>
        <button class="btn alt" onClick=${() => { copyText(link); toast('Move link copied'); }}><${Icon} n="link" />Copy as a link instead</button>`
      : html`
        <p class="muted" style="margin:0 4px 14px">Scan the code shown on your old phone (Account → Move to a new phone), or paste its link.</p>
        <button class="btn" onClick=${async () => { const t = await scanQR(); const x = parseInvite(t); if (x?.move) take(x.move); else if (t) setMsg({ ok: false, text: 'That isn\'t a move code.' }); }}><${Icon} n="qr" />Scan the code</button>
        <div style="display:flex;gap:8px;margin-top:12px"><input class="input" value=${text} placeholder="…or paste the link" onInput=${e => setText(e.target.value)} />
          <button class="btn" style="width:auto" onClick=${() => { const x = parseInvite(text); if (x?.move) take(x.move); else setMsg({ ok: false, text: 'That isn\'t a move link.' }); }}>Go</button></div>`}
      ${msg && html`<div class=${'note ' + (msg.ok ? 'ok' : 'err')}>${msg.text}</div>`}
    </div></div>`;
}

// ---------- about ----------
// ---------- exchange rates ----------
/** The currencies on the rates screen: ones you picked, else the ones your groups use, else EUR and USD. */
function ratesList() {
  const p = S.profile;
  if (p.fxList?.length) return p.fxList.filter(c => c !== p.homeCur);
  const used = new Set();
  for (const G of S.groups.values()) {
    for (const R of G.recs.values()) if (!R.data.del && R.data.cur) used.add(R.data.cur);
  }
  used.delete(p.homeCur);
  return used.size ? [...used].sort() : ['EUR', 'USD'].filter(c => c !== p.homeCur);
}

/** A handy amount of `cur` to quote, e.g. ៛10,000 or ฿100, so small currencies don't show as 0.00. */
function handyUnit(cur, home) {
  const r = rate(home, cur);
  return r ? 10 ** Math.max(0, Math.round(Math.log10(r))) : 1;
}

export function RatesScreen() {
  useStore();
  const home = S.profile.homeCur || 'GBP';
  const list = ratesList();
  const [cur, setCur] = useState(list[0] || 'EUR');
  const [amt, setAmt] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadRates(); }, []);
  const save = l => store.saveProfile({ fxList: l });
  const minor = toMinor(amt, cur);
  const out = minor != null ? convert(minor, cur, home, rates()) : null;
  const refresh = async () => {
    setBusy(true);
    const before = ratesInfo()?.at;
    await loadRates({ force: true });
    setBusy(false);
    toast(ratesInfo()?.at !== before ? 'Rates updated' : 'Couldn\'t reach the rate services. Using the last rates.');
  };
  return html`<div class="screen nopad"><${TopBar} title="Exchange rates" />
    <div class="body">
      <div class="card pad">
        <div style="display:flex;gap:8px">
          <select class="input" style="width:auto;flex:none" aria-label="Currency" value=${cur} onChange=${e => setCur(e.target.value)}>
            ${[...new Set([...list, ...COMMON_CURRENCIES])].filter(c => c !== home).map(c => html`<option value=${c}>${c}</option>`)}</select>
          <input class="input" inputmode="decimal" placeholder=${`Amount in ${cur}`} value=${amt} onInput=${e => setAmt(e.target.value)} />
        </div>
        <div style="font-size:28px;font-weight:750;margin-top:12px">${out != null ? `= ${fmt(out, home)}` : rate(cur, home) ? html`<span class="muted" style="font-size:16px;font-weight:500">Type an amount to see it in ${home}</span>` : html`<span class="muted" style="font-size:16px">No rate for ${cur} yet</span>`}</div>
        <div class="muted small" style="margin-top:4px">${rateText(cur, home)} · ${rateText(home, cur)}</div>
      </div>

      <div class="section">${home} against</div>
      <div class="card">${list.map(c => {
        const one = 10 ** decimals(home), handy = handyUnit(c, home) * 10 ** decimals(c);
        const r1 = rate(home, c);
        return html`<div class="row">
          <button class="main" style="background:none;border:0;text-align:left;padding:0" onClick=${() => { setCur(c); setAmt(''); }}>
            <div class="t">${c} · ${currencyName(c)}</div>
            <div class="s">${r1 ? `${fmt(one, home)} = ${fmt(convert(one, home, c, rates()), c)} · ${fmt(handy, c)} = ${fmt(convert(handy, c, home, rates()), home)}` : 'no rate yet'}</div>
          </button>
          <button class="iconbtn" aria-label=${`Remove ${c}`} onClick=${() => save(list.filter(x => x !== c))}><${Icon} n="x" /></button>
        </div>`;
      })}
        <div class="row"><${Icon} n="plus" /><div class="main"><div class="t">Add a currency</div></div>
          <select class="mini" style="width:auto;max-width:120px;flex:none" aria-label="Add a currency" value="" onChange=${e => { const c = e.target.value; if (c) { save([...list, c]); setCur(c); } }}>
            <option value="">Choose</option>${COMMON_CURRENCIES.filter(c => c !== home && !list.includes(c)).map(c => html`<option value=${c}>${c} · ${currencyName(c)}</option>`)}</select></div>
      </div>

      <p class="muted small" style="margin:12px 4px">${ratesLine()} Rates are saved on this phone, so the converter works with no signal too.</p>
      <button class="btn alt" disabled=${busy || !navigator.onLine} onClick=${refresh}>${busy ? 'Getting rates…' : 'Refresh now'}</button>
      <p class="muted small" style="margin:12px 4px">These are mid-market rates. Cards and cash exchanges usually give a few percent less.</p>
    </div></div>`;
}

export function AboutScreen() {
  return html`<div class="screen nopad"><${TopBar} title="How it works" />
    <div class="body"><div class="card pad">
      <h3 style="margin-top:0">No server, no account</h3>
      <p>Everything you add is saved on this phone first, so the app works with no signal. When you're online, changes are copied to the other people in the group through several free public <b>Nostr relays</b> — computers run by volunteers that pass small messages around. There is no Oba Split server and nobody to pay.</p>
      <h3>Private</h3>
      <p>Each group has its own secret key, which only travels inside its invite link. Everything is encrypted with it on your phone before it's sent, so the relays (and anyone else) only see scrambled data. Keep invite links to the people in the group: anyone with the link can join.</p>
      <h3>Safe if a relay disappears</h3>
      <p>Every phone keeps a full copy of its groups and checks the relays once a day, putting back anything that's missing. Your data lasts as long as any member still has the app, and you can also save a backup file.</p>
      <h3>Pro features, free</h3>
      <p>Unlimited expenses, receipt scanning and itemising (read on your phone), currency conversion, charts and totals, expense search, default splits, bank statement import, and no ads.</p>
      <h3>Credits</h3>
      <p class="small muted">Preact and htm (MIT/Apache-2.0); noble-curves and noble-hashes by Paul Miller (MIT); Tesseract OCR and tesseract.js (Apache-2.0); qrcode-generator by Kazuhiko Arase (MIT); jsQR (Apache-2.0). Exchange rates from open.er-api.com and Frankfurter (European Central Bank data).</p>
      <p class="small muted">Version ${VERSION}${isAndroidApp() ? ' (Android app)' : ''}</p>
    </div></div></div>`;
}
