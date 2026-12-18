// Everything lives on the phone first (IndexedDB + memory); sync.js copies changes to and from relays.
//
// A group's data is a set of records, each with an id and a version ("ver", seconds). The newest version
// of a record wins everywhere (same rule the relays use), so edits made offline on two phones settle
// the same way on every phone.
import { groupKeys, dTag, newId, newSecret } from './crypto.js';
import { computeSplit, ledger, debts } from './money.js';

export const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://nostr.mom',
  'wss://offchain.pub', 'wss://relay.snort.social', 'wss://nostr.bitcoiner.social'];

export const S = {
  ready: false,
  profile: null,          // {personId, deviceId, name, emoji, homeCur, theme}
  settings: { relays: DEFAULT_RELAYS.slice() },
  groups: new Map(),      // gid -> G
  net: {},                // relay url -> {status, error, at}
  rev: 0,
};
// G = {gid, secret, keys, me, joinedAt, since:{url:sec}, full:{url:ms}, recs: Map id -> R, nameHint, seenAt, rev}
// R = {id, data, ver, need: Set(url)}

const nowSec = () => Math.floor(Date.now() / 1000);
let db;
const listeners = new Set();
let emitQueued = false;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit() {
  S.rev++;
  if (emitQueued) return;
  emitQueued = true;
  queueMicrotask(() => { emitQueued = false; for (const fn of listeners) fn(S.rev); });
}

// ---------- IndexedDB ----------
function idb(req) { return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); }); }

async function openDb() {
  const req = indexedDB.open('oba-split', 1);
  req.onupgradeneeded = () => {
    const d = req.result;
    d.createObjectStore('kv');
    d.createObjectStore('groups', { keyPath: 'gid' });
    d.createObjectStore('recs', { keyPath: 'k' });
  };
  return idb(req);
}

const dirtyRecs = new Map(), dirtyGroups = new Set(), deletedGroups = new Set();
let flushTimer = null;
function scheduleFlush() { if (!flushTimer) flushTimer = setTimeout(flush, 120); }
export async function flush() {
  clearTimeout(flushTimer); flushTimer = null;
  if (!db || (!dirtyRecs.size && !dirtyGroups.size && !deletedGroups.size)) return;
  const tx = db.transaction(['groups', 'recs'], 'readwrite');
  const gs = tx.objectStore('groups'), rs = tx.objectStore('recs');
  for (const gid of deletedGroups) {
    gs.delete(gid);
    rs.delete(IDBKeyRange.bound(gid + '/', gid + '/￿'));
  }
  for (const gid of dirtyGroups) {
    const G = S.groups.get(gid);
    if (G) gs.put({ gid, secret: G.secret, me: G.me, joinedAt: G.joinedAt, since: G.since, full: G.full,
      nameHint: G.nameHint, seenAt: G.seenAt, hidden: G.hidden || false });
  }
  for (const [k, [gid, R]] of dirtyRecs) {
    if (!deletedGroups.has(gid)) rs.put({ k, gid, id: R.id, data: R.data, ver: R.ver, need: [...R.need] });
  }
  dirtyRecs.clear(); dirtyGroups.clear(); deletedGroups.clear();
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
}
addEventListener('pagehide', () => flush());
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

export async function kvGet(key) { return idb(db.transaction('kv').objectStore('kv').get(key)); }
export async function kvSet(key, val) {
  const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(val, key);
  await new Promise(r => { tx.oncomplete = r; });
}

export async function init() {
  db = await openDb();
  S.profile = (await kvGet('profile')) || null;
  S.settings = { relays: DEFAULT_RELAYS.slice(), ...((await kvGet('settings')) || {}) };
  const groups = await idb(db.transaction('groups').objectStore('groups').getAll());
  const recs = await idb(db.transaction('recs').objectStore('recs').getAll());
  for (const g of groups) {
    S.groups.set(g.gid, { ...g, since: g.since || {}, full: g.full || {}, recs: new Map(), keys: await groupKeys(g.secret), rev: 0 });
  }
  for (const r of recs) {
    const G = S.groups.get(r.gid);
    if (G) G.recs.set(r.id, { id: r.id, data: r.data, ver: r.ver, need: new Set(r.need || []) });
  }
  S.ready = true;
  emit();
}

export async function saveProfile(p) { S.profile = { ...S.profile, ...p }; await kvSet('profile', S.profile); emit(); }
export async function saveSettings(s) { S.settings = { ...S.settings, ...s }; await kvSet('settings', S.settings); emit(); }

export function newProfile(name, emoji) {
  return { personId: newId(), deviceId: newId(), name: name.trim(), emoji: emoji || '', homeCur: guessCurrency(), theme: 'system', created: Date.now() };
}

export function guessCurrency() {
  const loc = (navigator.languages?.[0] || navigator.language || 'en-GB');
  const region = (loc.split('-')[1] || '').toUpperCase();
  const map = { GB: 'GBP', US: 'USD', IE: 'EUR', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', PT: 'EUR',
    AT: 'EUR', FI: 'EUR', GR: 'EUR', CA: 'CAD', AU: 'AUD', NZ: 'NZD', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK',
    PL: 'PLN', JP: 'JPY', IN: 'INR', ZA: 'ZAR', SG: 'SGD', HK: 'HKD', AE: 'AED', MX: 'MXN', BR: 'BRL' };
  return map[region] || 'GBP';
}

// ---------- groups ----------
function markGroup(G) { G.rev = (G.rev || 0) + 1; dirtyGroups.add(G.gid); scheduleFlush(); }
function markRec(G, R) { G.rev = (G.rev || 0) + 1; dirtyRecs.set(G.gid + '/' + R.id, [G.gid, R]); scheduleFlush(); }

let onGroupsChanged = () => {};
let onLocalChange = () => {};
export function hooks(h) { onGroupsChanged = h.groupsChanged || onGroupsChanged; onLocalChange = h.localChange || onLocalChange; }

async function addGroup(secret, extra = {}) {
  const keys = await groupKeys(secret);
  const existing = S.groups.get(keys.pub);
  if (existing) { if (existing.hidden) { existing.hidden = false; markGroup(existing); emit(); } return existing; }
  const G = { gid: keys.pub, secret, keys, me: null, joinedAt: Date.now(), since: {}, full: {}, recs: new Map(),
    nameHint: '', seenAt: Date.now(), rev: 0, ...extra };
  S.groups.set(G.gid, G);
  markGroup(G);
  onGroupsChanged();
  emit();
  return G;
}

/** Make a new group (or a two-person "friend" group). members: names of the other people. */
export async function createGroup({ name, emoji, type, cur, members = [], kind = 'group' }) {
  const G = await addGroup(newSecret(), { nameHint: name });
  const meId = newId();
  G.me = meId;
  markGroup(G);
  put(G.gid, 'group', { t: 'group', name: name.trim(), emoji: emoji || '', type: type || 'other', cur: cur || S.profile.homeCur,
    simplify: true, kind });
  put(G.gid, meId, { t: 'member', name: S.profile.name, emoji: S.profile.emoji || '', person: S.profile.personId });
  for (const m of members) if (m.trim()) put(G.gid, newId(), { t: 'member', name: m.trim(), emoji: '', person: null });
  return G;
}

export async function joinGroup(secret, nameHint = '') {
  const G = await addGroup(secret, { nameHint });
  return G;
}

/** Forget a group on this phone only (the others keep it). */
export function leaveGroup(gid) {
  const G = S.groups.get(gid);
  if (!G) return;
  S.groups.delete(gid);
  deletedGroups.add(gid);
  scheduleFlush();
  onGroupsChanged();
  emit();
}

export function setMe(gid, memberId) {
  const G = S.groups.get(gid);
  G.me = memberId;
  markGroup(G);
  const m = G.recs.get(memberId)?.data;
  if (m && m.person !== S.profile.personId) put(gid, memberId, { ...m, person: S.profile.personId });
  emit();
}

export function setGroupLocal(gid, fields) {
  const G = S.groups.get(gid);
  Object.assign(G, fields);
  markGroup(G);
  emit();
}

// ---------- records ----------
const RANK = r => [r.ver, r.data?.updatedAt || 0, r.data?.dev || ''];
function newer(a, b) { // is version a newer than b?
  const x = RANK(a), y = RANK(b);
  for (let i = 0; i < 3; i++) { if (x[i] > y[i]) return true; if (x[i] < y[i]) return false; }
  return false;
}

/** Create or change a record on this phone; it will be uploaded to every relay. */
export function put(gid, id, data, { ver } = {}) {
  const G = S.groups.get(gid);
  if (!G) throw new Error('No such group');
  const old = G.recs.get(id);
  const now = Date.now();
  const rec = {
    ...data, id,
    createdAt: old?.data.createdAt || data.createdAt || now,
    createdBy: old?.data.createdBy || data.createdBy || G.me || null,
    updatedAt: now, updatedBy: data.updatedBy || G.me || null, dev: S.profile?.deviceId || '',
  };
  // A copy every phone makes the same way (a recurring bill) gets the same stamp everywhere, so no copy "wins".
  if (ver != null) { rec.updatedAt = ver * 1000; rec.dev = 'auto'; if (!old) rec.createdAt = ver * 1000; }
  const R = { id, data: rec, ver: ver ?? Math.max(nowSec(), (old?.ver || 0) + 1), need: new Set(S.settings.relays) };
  if (ver != null && old && !newer(R, old)) return old; // e.g. a recurring copy that someone already changed
  G.recs.set(id, R);
  markRec(G, R);
  onLocalChange(G);
  emit();
  return R;
}

export function remove(gid, id) {
  const R = S.groups.get(gid)?.recs.get(id);
  if (R) put(gid, id, { ...R.data, del: true });
}
export function restore(gid, id) {
  const R = S.groups.get(gid)?.recs.get(id);
  if (R) put(gid, id, { ...R.data, del: false });
}

/** A record that arrived from a relay. Returns true if it changed anything here. */
export function merge(gid, data, ver, url) {
  const G = S.groups.get(gid);
  if (!G || !data?.id) return false;
  const old = G.recs.get(data.id);
  const inc = { id: data.id, data, ver, need: new Set() };
  if (old && !newer(inc, old)) {
    if (newer(old, inc) && url) { old.need.add(url); markRec(G, old); } // that relay has an older copy: heal it
    return false;
  }
  G.recs.set(data.id, inc);
  markRec(G, inc);
  if (data.t === 'group' && data.name && G.nameHint !== data.name) { G.nameHint = data.name; markGroup(G); }
  emit();
  return true;
}

export function markPublished(G, R, url, ver) {
  if (R.ver === ver && R.need.delete(url)) markRec(G, R);
}
export function needRelay(G, R, url) { if (!R.need.has(url)) { R.need.add(url); markRec(G, R); } }
export function bumpVer(G, R) { R.ver = Math.max(nowSec(), R.ver + 1); markRec(G, R); }
export function setSyncState(G, fields) { Object.assign(G, fields); dirtyGroups.add(G.gid); scheduleFlush(); }

export function pendingCount() {
  let n = 0;
  const all = S.settings.relays.length;
  for (const G of S.groups.values()) for (const R of G.recs.values()) if (R.need.size && R.need.size >= all) n++;
  return n;
}

// ---------- receipt photos: stored as encrypted chunks small enough for every relay ----------
const CHUNK = 20000;
export function putBlob(gid, bytes, mime) {
  const blob = newId();
  const n = Math.ceil(bytes.length / CHUNK);
  for (let i = 0; i < n; i++) {
    const part = bytes.subarray(i * CHUNK, (i + 1) * CHUNK);
    let s = '';
    for (let j = 0; j < part.length; j += 0x8000) s += String.fromCharCode.apply(null, part.subarray(j, j + 0x8000));
    put(gid, `${blob}:${i}`, { t: 'blob', blob, i, n, mime, b64: btoa(s) });
  }
  return { blob, n, mime };
}
const blobUrls = new Map();
export function blobUrl(gid, ref) {
  if (!ref) return null;
  const key = gid + '/' + ref.blob;
  if (blobUrls.has(key)) return blobUrls.get(key);
  const G = S.groups.get(gid);
  const parts = [];
  for (let i = 0; i < ref.n; i++) {
    const d = G?.recs.get(`${ref.blob}:${i}`)?.data;
    if (!d) return null; // still downloading
    parts.push(Uint8Array.from(atob(d.b64), c => c.charCodeAt(0)));
  }
  const url = URL.createObjectURL(new Blob(parts, { type: ref.mime }));
  blobUrls.set(key, url);
  return url;
}

// ---------- the view of one group (cached until it changes) ----------
const viewCache = new Map();
export function view(gid) {
  const G = S.groups.get(gid);
  if (!G) return null;
  const c = viewCache.get(gid);
  if (c && c.rev === G.rev) return c.v;
  const group = G.recs.get('group')?.data || { t: 'group', name: G.nameHint || 'Group', cur: S.profile?.homeCur || 'GBP', simplify: true };
  const members = new Map(), expenses = [], payments = [], conversions = [], comments = new Map(), deleted = [];
  for (const R of G.recs.values()) {
    const d = R.data;
    if (d.t === 'member') members.set(d.id, d);
    else if (d.del) { if (d.t === 'expense' || d.t === 'payment') deleted.push(d); }
    else if (d.t === 'expense') expenses.push(d);
    else if (d.t === 'payment') payments.push(d);
    else if (d.t === 'fx') conversions.push(d);
    else if (d.t === 'comment') { const l = comments.get(d.on) || []; l.push(d); comments.set(d.on, l); }
  }
  const byDate = (a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt;
  expenses.sort(byDate); payments.sort(byDate); deleted.sort((a, b) => b.updatedAt - a.updatedAt);
  conversions.sort((a, b) => a.createdAt - b.createdAt);
  for (const l of comments.values()) l.sort((a, b) => a.createdAt - b.createdAt);
  const memberList = [...members.values()].filter(m => !m.del)
    .sort((a, b) => (a.id === G.me ? -1 : b.id === G.me ? 1 : a.createdAt - b.createdAt || a.name.localeCompare(b.name)));
  const led = ledger(expenses, payments, conversions);
  const v = {
    G, group, members, memberList, expenses, payments, conversions, comments, deleted, ledger: led,
    debts: debts(led, group.simplify !== false),
    me: G.me, name: id => members.get(id)?.name || 'Someone',
  };
  viewCache.set(gid, { rev: G.rev, v });
  return v;
}

/** My balance in a group, per currency (positive = I'm owed). */
export function myNet(v) {
  const out = {};
  for (const [cur, n] of Object.entries(v.ledger.net)) if (n[v.me]) out[cur] = n[v.me];
  return out;
}

// ---------- recurring expenses ----------
const STEP = { weekly: [7, 0], fortnightly: [14, 0], monthly: [0, 1], quarterly: [0, 3], yearly: [0, 12] };
export function addPeriod(dateStr, every, k) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [days, months] = STEP[every] || [0, 1];
  if (months) {
    const t = new Date(Date.UTC(y, m - 1 + months * k, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(d, last));
    return t.toISOString().slice(0, 10);
  }
  return new Date(Date.UTC(y, m - 1, d + days * k)).toISOString().slice(0, 10);
}
export function today() {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

/** Add any repeat copies that have come due. Every phone makes the same ids, so nothing doubles up. */
export function runRecurring() {
  const t = today();
  for (const G of S.groups.values()) {
    for (const R of [...G.recs.values()]) {
      const e = R.data;
      if (e.t !== 'expense' || e.del || !e.repeat || e.series) continue;
      for (let k = 1; k < 400; k++) {
        const date = addPeriod(e.date, e.repeat, k);
        if (date > t) break;
        const id = `${e.id}@${date}`;
        if (G.recs.has(id)) continue;
        const copy = { ...e, date, series: e.id, repeat: null, receipt: null, createdBy: e.createdBy, updatedBy: e.createdBy };
        delete copy.createdAt;
        // Version = the due date, so a later edit or delete of this copy (on any phone) always wins.
        put(G.gid, id, copy, { ver: Math.floor(Date.parse(date + 'T00:00:00Z') / 1000) });
      }
    }
  }
}

/** Re-split an expense's owed amounts (used when editing members etc.). */
export function resplit(e, memberOrder) { return computeSplit(e.minor, e.split, memberOrder); }

export { dTag };
