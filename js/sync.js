// Sync over public Nostr relays: no server of our own, just an internet connection.
//
// Every group is one Nostr author (its derived key). Each phone:
//   - keeps a live subscription "all events by my groups' authors" on every relay (changes arrive in ~1 s);
//   - on connect, catches up with what changed since it last looked (paged, so big groups come in full);
//   - once a day per relay, reads the whole group and re-uploads anything the relay has lost or has old
//     (so data survives as long as any member's phone has it);
//   - uploads its own changes to every relay, one at a time, backing off when a relay says "slow down".
import { S, merge, markPublished, needRelay, bumpVer, setSyncState, emit, hooks, runRecurring } from './store.js';
import { KIND, dTag, seal, unseal, signEvent } from './crypto.js';

const DAY = 864e5;
const GAP = 250;                 // ms between uploads to one relay
const nowSec = () => Math.floor(Date.now() / 1000);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const relays = new Map();        // url -> Relay
const seen = new Map();          // event id -> true (decrypted already)
const evCache = new WeakMap();   // R -> signed event for its current version
const log = [];
export function syncLog() { return log; }
function note(msg) { log.push(`${new Date().toLocaleTimeString('en-GB')} ${msg}`); if (log.length > 200) log.shift(); }

function setNet(url, fields) { S.net[url] = { ...(S.net[url] || {}), ...fields, at: Date.now() }; emit(); }

class Relay {
  constructor(url) {
    this.url = url; this.ws = null; this.status = 'idle'; this.retry = 1500; this.timer = null;
    this.subs = new Map(); this.oks = new Map(); this.pauseUntil = 0; this.rateWait = 8000; this.draining = false;
    this.nextSub = 1; this.closed = false; this.busy = new Set();
  }

  connect() {
    if (this.closed || this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    if (!navigator.onLine) { this.status = 'offline'; setNet(this.url, { status: 'offline' }); return; }
    clearTimeout(this.timer);
    this.status = 'connecting'; setNet(this.url, { status: 'connecting' });
    let ws;
    try { ws = this.ws = new WebSocket(this.url); } catch (e) { this.fail(String(e)); return; }
    const opened = setTimeout(() => { if (ws.readyState !== 1) { try { ws.close(); } catch {} this.fail('no answer'); } }, 12000);
    ws.onopen = () => {
      clearTimeout(opened);
      this.status = 'open'; this.retry = 1500; setNet(this.url, { status: 'open', error: '' });
      this.afterOpen();
    };
    ws.onmessage = m => this.onMessage(m.data);
    ws.onerror = () => {};
    ws.onclose = () => {
      clearTimeout(opened);
      if (this.ws !== ws) return;
      this.ws = null;
      for (const s of this.subs.values()) s.done?.(true);
      this.subs.clear();
      for (const r of this.oks.values()) r({ ok: false, msg: 'closed', closed: true });
      this.oks.clear();
      if (!this.closed) this.fail(this.status === 'open' ? 'connection dropped' : 'could not connect');
    };
  }

  fail(msg) {
    this.status = 'down'; setNet(this.url, { status: 'down', error: msg });
    clearTimeout(this.timer);
    if (this.closed) return;
    this.timer = setTimeout(() => this.connect(), this.retry);
    this.retry = Math.min(this.retry * 2, 120000);
  }

  close() { this.closed = true; clearTimeout(this.timer); try { this.ws?.close(); } catch {} }

  send(msg) { if (this.ws?.readyState === 1) { this.ws.send(JSON.stringify(msg)); return true; } return false; }

  onMessage(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const [type] = m;
    if (type === 'EVENT') { const s = this.subs.get(m[1]); if (s) s.onEvent(m[2]); else handleEvent(m[2], this.url); }
    else if (type === 'EOSE' || type === 'CLOSED') { const s = this.subs.get(m[1]); if (s?.done) s.done(type === 'CLOSED', m[2]); }
    else if (type === 'OK') { const r = this.oks.get(m[1]); if (r) { this.oks.delete(m[1]); r({ ok: !!m[2], msg: m[3] || '' }); } }
    else if (type === 'NOTICE') note(`${host(this.url)} says: ${String(m[1]).slice(0, 120)}`);
  }

  /** Live feed: everything by our groups from now on. */
  live() {
    const authors = [...S.groups.keys()];
    if (this.liveId) { this.send(['CLOSE', this.liveId]); this.subs.delete(this.liveId); }
    if (!authors.length) return;
    this.liveId = 'live' + this.nextSub++;
    this.subs.set(this.liveId, { onEvent: ev => handleEvent(ev, this.url) });
    this.send(['REQ', this.liveId, { kinds: [KIND], authors, since: nowSec() - 120 }]);
  }

  /** One stored-events query; resolves with the events when the relay says it's done (or 15 s pass). */
  query(filter) {
    return new Promise(resolve => {
      const id = 'q' + this.nextSub++, got = [];
      const t = setTimeout(() => fin(true), 15000);
      const fin = (partial, why) => {
        clearTimeout(t);
        if (!this.subs.has(id)) return;
        this.subs.delete(id); this.send(['CLOSE', id]);
        resolve({ events: got, partial, why });
      };
      this.subs.set(id, { onEvent: ev => got.push(ev), done: fin });
      if (!this.send(['REQ', id, filter])) fin(true, 'not connected');
    });
  }

  /** All of a group's events (optionally since a time), paging backwards so nothing is cut off. */
  async fetchAll(gid, since) {
    const all = new Map();
    let until = null, complete = true;
    for (let page = 0; page < 200; page++) {
      const f = { kinds: [KIND], authors: [gid], limit: 500 };
      if (since) f.since = since;
      if (until) f.until = until;
      const { events, partial } = await this.query(f);
      if (partial) complete = false;
      let fresh = 0, oldest = Infinity;
      for (const ev of events) {
        if (!all.has(ev.id)) { all.set(ev.id, ev); fresh++; }
        oldest = Math.min(oldest, ev.created_at);
      }
      if (partial || events.length < 20 || !fresh) break;
      until = oldest;      // the boundary second is asked for again; duplicates are skipped
    }
    return { events: [...all.values()], complete };
  }

  async afterOpen() {
    this.live();
    this.drain();
    for (const G of [...S.groups.values()]) await this.catchUp(G);
    this.drain();
  }

  async catchUp(G) {
    if (this.status !== 'open' || !S.groups.has(G.gid) || this.busy.has(G.gid)) return;
    this.busy.add(G.gid);
    try { await this.catchUpNow(G); } finally { this.busy.delete(G.gid); }
  }

  async catchUpNow(G) {
    const url = this.url;
    const full = !G.full[url] || Date.now() - G.full[url] > DAY;
    const since = full ? null : Math.max(0, (G.since[url] || 0) - 3600);
    const started = nowSec();
    const { events, complete } = await this.fetchAll(G.gid, since);
    for (const ev of events) await handleEvent(ev, url);
    if (!complete) return;
    const fields = { since: { ...G.since, [url]: started } };
    if (full) {
      // Anything this relay is missing (or has an older copy of) gets uploaded again.
      const has = new Map();
      for (const ev of events) {
        const d = ev.tags.find(t => t[0] === 'd')?.[1];
        if (d && (has.get(d) || 0) < ev.created_at) has.set(d, ev.created_at);
      }
      let heal = 0;
      for (const R of G.recs.values()) {
        const v = has.get(dTag(G.keys, R.id));
        if (v === undefined || v < R.ver) { needRelay(G, R, url); heal++; }
      }
      if (heal) note(`${host(url)}: re-uploading ${heal} missing record${heal > 1 ? 's' : ''} for ${G.nameHint || 'a group'}`);
      fields.full = { ...G.full, [url]: Date.now() };
    }
    setSyncState(G, fields);
    G.synced = true;
    if (full) runRecurring();
    emit();
  }

  publish(ev) {
    return new Promise(resolve => {
      const t = setTimeout(() => { this.oks.delete(ev.id); resolve({ ok: false, msg: 'timeout', timeout: true }); }, 10000);
      this.oks.set(ev.id, r => { clearTimeout(t); resolve(r); });
      if (!this.send(['EVENT', ev])) { clearTimeout(t); this.oks.delete(ev.id); resolve({ ok: false, msg: 'not connected', closed: true }); }
    });
  }

  async drain() {
    if (this.draining || this.status !== 'open') return;
    this.draining = true;
    try {
      for (;;) {
        if (this.status !== 'open') break;
        const wait = this.pauseUntil - Date.now();
        if (wait > 0) { setTimeout(() => this.drain(), wait + 50); break; }
        const job = nextJob(this.url);
        if (!job) break;
        const [G, R] = job;
        const ev = await eventFor(G, R);
        const res = await this.publish(ev);
        if (res.ok || /^duplicate/i.test(res.msg)) {
          markPublished(G, R, this.url, ev.created_at);
          this.rateWait = 8000;
          if (!pendingAny()) emit();
        } else if (/rate|slow|too (many|fast|much)|noting/i.test(res.msg)) {
          this.pauseUntil = Date.now() + this.rateWait;
          note(`${host(this.url)} asked us to slow down (${Math.round(this.rateWait / 1000)} s)`);
          this.rateWait = Math.min(this.rateWait * 2, 300000);
        } else if (res.closed || res.timeout) {
          break;
        } else {
          // Refused for good (too big, blocked, needs payment...): don't keep trying this relay with it.
          note(`${host(this.url)} refused an upload: ${res.msg.slice(0, 100)}`);
          markPublished(G, R, this.url, ev.created_at);
        }
        await sleep(GAP);
      }
    } finally { this.draining = false; }
  }
}

function host(url) { return url.replace(/^wss?:\/\//, '').replace(/\/$/, ''); }

/** The next record this relay still needs: settings and expenses before photo chunks, oldest first. */
function nextJob(url) {
  let best = null;
  for (const G of S.groups.values()) {
    for (const R of G.recs.values()) {
      if (!R.need.has(url)) continue;
      const key = [R.data.t === 'blob' ? 1 : 0, R.ver];
      if (!best || key[0] < best[2][0] || (key[0] === best[2][0] && key[1] < best[2][1])) best = [G, R, key];
    }
  }
  return best && [best[0], best[1]];
}
function pendingAny() { for (const G of S.groups.values()) for (const R of G.recs.values()) if (R.need.size) return true; return false; }

async function eventFor(G, R) {
  // A change made offline that never reached any relay gets "now" as its time when it finally goes out,
  // so phones that only ask for recent changes still see it.
  if (R.need.size >= S.settings.relays.length && R.data.dev !== 'auto' && nowSec() - R.ver > 60) bumpVer(G, R);
  const c = evCache.get(R);
  if (c && c.created_at === R.ver && c.dataRef === R.data) return c;
  const d = dTag(G.keys, R.id);
  const ev = signEvent(G.keys, d, await seal(G.keys, d, R.data), R.ver);
  Object.defineProperty(ev, 'dataRef', { value: R.data, enumerable: false });
  evCache.set(R, ev);
  return ev;
}

async function handleEvent(ev, url) {
  if (!ev || ev.kind !== KIND) return;
  const G = S.groups.get(ev.pubkey);
  if (!G) return;
  const d = ev.tags?.find(t => t[0] === 'd')?.[1];
  if (!d) return;
  if (seen.has(ev.id)) {
    // Already read this exact event from another relay; just note this relay has it.
    const R = G.recs.get(seen.get(ev.id));
    if (R && R.ver === ev.created_at) markPublished(G, R, url, ev.created_at);
    return;
  }
  let data;
  try { data = await unseal(G.keys, d, ev.content); } catch { return; } // not ours / tampered: ignore
  if (!data?.id || dTag(G.keys, data.id) !== d) return;
  seen.set(ev.id, data.id);
  if (seen.size > 50000) seen.clear();
  merge(G.gid, data, ev.created_at, url);
  const R = G.recs.get(data.id);
  if (R && R.ver === ev.created_at) markPublished(G, R, url, ev.created_at);
}

// ---------- the pool ----------
export function start() {
  hooks({
    groupsChanged() {
      for (const r of relays.values()) if (r.status === 'open') { r.live(); for (const G of S.groups.values()) if (!G.full[r.url]) r.catchUp(G); }
    },
    localChange() { kick(); },
  });
  applyRelays();
  addEventListener('online', () => { for (const r of relays.values()) { r.retry = 1500; r.connect(); } });
  addEventListener('offline', () => { for (const url of relays.keys()) setNet(url, { status: 'offline' }); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  setInterval(() => { runRecurring(); wake(); }, 15 * 60 * 1000);
  runRecurring();
}

/** Connect to the relays in settings, dropping any no longer listed. */
export function applyRelays() {
  const want = new Set(S.settings.relays);
  for (const [url, r] of relays) if (!want.has(url)) { r.close(); relays.delete(url); delete S.net[url]; }
  for (const url of want) if (!relays.has(url)) { const r = new Relay(url); relays.set(url, r); r.connect(); }
  emit();
}

/** Back from the background or the network came back: reconnect and catch up. */
export function wake() {
  for (const r of relays.values()) {
    if (r.status === 'open' && r.ws?.readyState === 1) { for (const G of S.groups.values()) r.catchUp(G); r.drain(); }
    else { r.retry = 1500; r.connect(); }
  }
}

/** Upload local changes now. */
export function kick() { for (const r of relays.values()) { if (r.status === 'open') r.drain(); else r.connect(); } }

/** Read everything again from every relay and repair what's missing ("Sync now"). */
export async function fullSync() {
  for (const G of S.groups.values()) setSyncState(G, { full: {} });
  wake();
}

export function relayStatus() {
  return S.settings.relays.map(url => ({ url, host: host(url), ...(S.net[url] || { status: 'idle' }) }));
}
