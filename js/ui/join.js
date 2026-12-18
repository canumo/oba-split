// First run, invite links, joining a group, and the QR scanner.
import * as store from '../store.js';
import { S, view } from '../store.js';
import { b64u, newId } from '../crypto.js';
import { COMMON_CURRENCIES, currencyName } from '../money.js';
import { html, useState, useEffect, useRef, useStore, go, replace, back, Icon, Avatar, toast, PEOPLE_EMOJIS, sheet, applyTheme } from './common.js';

export const PUBLIC_URL = 'https://canumo.github.io/oba-split/';

export function inviteLink(G, name) {
  return `${PUBLIC_URL}#join=${G.secret}&n=${encodeURIComponent(name || '')}`;
}

/** Find an invite (group key + name) in a link, a QR payload or a pasted code. */
export function parseInvite(text) {
  if (!text) return null;
  const s = String(text).trim();
  let m = s.match(/[#?&]join=([A-Za-z0-9_-]{43})(?:&n=([^&\s]*))?/);
  if (m) return { secret: m[1], name: safeDecode(m[2] || '') };
  m = s.match(/[#?&]move=([A-Za-z0-9_-]+)/);
  if (m) return { move: m[1] };
  if (/^[A-Za-z0-9_-]{43}$/.test(s)) return { secret: s, name: '' };
  return null;
}
function safeDecode(x) { try { return decodeURIComponent(x); } catch { return x; } }

/**
 * An invite opened in an Android browser: offer to hand it to the installed app. Android only opens
 * github.io links in an app when the site vouches for it, which a project page can't, so the link lands
 * here; an intent:// link reaches the app (and, without it, reopens this invite here).
 */
function OpenInApp({ inv }) {
  if (!inv || window.ObaSplitAndroid || !/Android/i.test(navigator.userAgent)) return null;
  const q = inv.secret ? `join=${inv.secret}&n=${encodeURIComponent(inv.name || '')}` : `move=${inv.move}`;
  const href = `intent://open?${q}#Intent;scheme=obasplit;package=com.oba.split;S.browser_fallback_url=${encodeURIComponent(location.origin + location.pathname + '#' + q)};end`;
  return html`<a class="btn alt" style="text-decoration:none;margin:-4px 0 16px" href=${href}>Open in the Oba Split app</a>`;
}

// ---------- first run ----------
export function Welcome() {
  useStore(); // redraw when an invite link arrives after the screen is up (app opened from a link)
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('');
  const [cur, setCur] = useState(store.guessCurrency());
  const [busy, setBusy] = useState(false);
  const inv = window.__pendingInvite;
  const start = async () => {
    if (!name.trim()) return;
    setBusy(true);
    const p = store.newProfile(name, emoji);
    p.homeCur = cur;
    await store.saveProfile(p);
    applyTheme();
    (await import('../app.js')).startSync();
    if (inv) { window.__pendingInvite = null; go({ name: 'join', invite: inv }); }
  };
  return html`<div class="welcome">
    <img class="logo" src="icon.svg" alt="" />
    <h1>Oba Split</h1>
    <p>Share bills with friends, flatmates and trips. Free for good: no account, no ads, no limits.</p>
    ${inv?.secret && html`<div class="note">You've been invited to <b>${inv.name || 'a group'}</b>. Say who you are first.</div>`}
    ${inv?.move && html`<div class="note">This is a move code from your other phone. Tap <b>Moving from another phone?</b> below to bring your groups here.</div>`}
    <${OpenInApp} inv=${inv} />
    <div style="text-align:left">
      <label class="field"><span>Your name</span><input class="input" value=${name} onInput=${e => setName(e.target.value)} placeholder="e.g. Alex" autocomplete="given-name" maxlength="40" /></label>
      <div class="field"><span>A picture (optional)</span><div class="emojis">${PEOPLE_EMOJIS.map(e => html`<button class=${emoji === e ? 'on' : ''} onClick=${() => setEmoji(emoji === e ? '' : e)}>${e}</button>`)}</div></div>
      <label class="field"><span>Your currency</span><select class="input" value=${cur} onChange=${e => setCur(e.target.value)}>
        ${COMMON_CURRENCIES.map(c => html`<option value=${c}>${c} · ${currencyName(c)}</option>`)}</select></label>
    </div>
    <button class="btn" disabled=${!name.trim() || busy} onClick=${start}>Get started</button>
    <button class="btn ghost" style="margin-top:6px" onClick=${() => moveIn(inv?.move)}>Moving from another phone?</button>
    <p class="small muted" style="margin-top:18px">Your groups are stored on this phone and shared, end-to-end encrypted, through free public relays. Only people with a group's invite link can read it.</p>
  </div>`;
}

/** First run on a new phone: take the profile and groups from the old phone's move code. */
async function moveIn(code) {
  const { applyMove } = await import('./account.js');
  const take = async c => { try { await applyMove(c); window.__pendingInvite = null; applyTheme(); } catch { toast('That isn\'t a move code from Oba Split.'); } };
  if (code) return take(code);
  sheet(close => html`<h2>Moving from another phone</h2>
    <p class="muted" style="margin:0 4px 14px">On your old phone open <b>Account → Move to a new phone</b>, then scan its code here.</p>
    <button class="btn" onClick=${async () => { const t = await scanQR(); const x = parseInvite(t); close(); if (x?.move) setTimeout(() => take(x.move), 50); else if (t) toast('That isn\'t a move code.'); }}><${Icon} n="qr" />Scan the code</button>
    <${PasteMove} onCode=${c => { close(); setTimeout(() => take(c), 50); }} />`);
}
function PasteMove({ onCode }) {
  const [t, setT] = useState('');
  return html`<div style="display:flex;gap:8px;margin-top:12px"><input class="input" value=${t} placeholder="…or paste the move link" onInput=${e => setT(e.target.value)} />
    <button class="btn" style="width:auto" onClick=${() => { const x = parseInvite(t); if (x?.move) onCode(x.move); else toast('That isn\'t a move link.'); }}>Go</button></div>`;
}

// ---------- join ----------
export function JoinScreen({ route }) {
  useStore();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [gid, setGid] = useState(route.gid || null);
  const [waited, setWaited] = useState(0);
  const inv = route.invite;

  useEffect(() => { if (inv?.secret && !gid) accept(inv); else if (inv?.move) go({ name: 'move', code: inv.move }); }, []);
  useEffect(() => { if (!gid) return; const t = setInterval(() => setWaited(w => w + 1), 1000); return () => clearInterval(t); }, [gid]);

  async function accept(x) {
    setErr('');
    try {
      const already = [...S.groups.values()].find(G => G.secret === x.secret);
      if (already?.me && !already.hidden) { replace({ name: 'group', gid: already.gid }); return; }
      const G = await store.joinGroup(x.secret, x.name);
      setGid(G.gid);
    } catch (e) { setErr('That invite code doesn\'t look right.'); }
  }
  const submit = () => {
    const x = parseInvite(text);
    if (!x) { setErr('Paste the whole invite link (or code) you were sent.'); return; }
    if (x.move) { go({ name: 'move', code: x.move }); return; }
    accept(x);
  };
  const scan = async () => { const t = await scanQR(); if (t) { setText(t); const x = parseInvite(t); if (x?.move) go({ name: 'move', code: x.move }); else if (x) accept(x); else setErr('That QR code isn\'t an Oba Split invite.'); } };

  if (gid) {
    const v = view(gid);
    const G = v?.G;
    if (G?.me) { setTimeout(() => replace({ name: 'group', gid }), 0); return null; }
    const loaded = G?.recs.has('group');
    const mine = m => !m.person && m.name.trim().toLowerCase() === S.profile.name.trim().toLowerCase();
    const claimable = v ? v.memberList.filter(m => !m.left).sort((a, b) => mine(b) - mine(a)) : [];
    const pick = id => { store.setMe(gid, id); toast(`Welcome to ${v.group.name}`); replace({ name: 'group', gid }); };
    const addMe = () => {
      const id = newId();
      store.put(gid, id, { t: 'member', name: S.profile.name, emoji: S.profile.emoji || '', person: S.profile.personId });
      store.setMe(gid, id);
      toast(`Welcome to ${v.group.name}`);
      replace({ name: 'group', gid });
    };
    return html`<div class="screen nopad">
      <div class="top"><button class="iconbtn" aria-label="Back" onClick=${back}><${Icon} n="back" /></button><h1>Join ${v?.group.name || inv?.name || 'group'}</h1></div>
      <div class="body">
        ${!loaded ? html`<div class="empty"><div class="big">⏳</div><b>Fetching the group…</b>
          <div>${waited < 12 ? 'Reading it from the relays.' : 'This is taking a while. Check you\'re online; if it never arrives, ask for a fresh invite link.'}</div></div>`
        : html`<p class="muted" style="margin:4px 4px 14px">Which one are you? Pick your name so balances say “you”.</p>
          <div class="card">${claimable.map(m => html`<button class="row" onClick=${() => pick(m.id)}>
            <${Avatar} m=${m} /><div class="main"><div class="t">${m.name}</div>${m.person ? html`<div class="s">Already joined on a phone</div>` : mine(m) ? html`<div class="s pos">Probably you</div>` : ''}</div><${Icon} n="chevron" /></button>`)}</div>
          <button class="btn alt" onClick=${addMe}><${Icon} n="plus" />I'm not listed — add me as ${S.profile.name}</button>`}
      </div></div>`;
  }

  return html`<div class="screen nopad">
    <div class="top"><button class="iconbtn" aria-label="Back" onClick=${back}><${Icon} n="back" /></button><h1>Join a group</h1></div>
    <div class="body">
      <p class="muted" style="margin:4px 4px 16px">Ask someone in the group to send you its invite link (Group → Invite), then paste it here or scan its QR code.</p>
      <label class="field"><span>Invite link or code</span><textarea class="input" value=${text} onInput=${e => setText(e.target.value)} placeholder="https://canumo.github.io/oba-split/#join=…"></textarea></label>
      ${err && html`<div class="note err">${err}</div>`}
      <div class="btns"><button class="btn alt" onClick=${scan}><${Icon} n="qr" />Scan QR code</button><button class="btn" onClick=${submit}>Join</button></div>
    </div></div>`;
}

// ---------- QR scanner (camera) ----------
export function scanQR() {
  return new Promise(resolve => {
    let done = false;
    const finish = (val, close) => { if (done) return; done = true; resolve(val); close(); };
    sheet(close => html`<${Scanner} onResult=${t => finish(t, close)} onCancel=${() => finish(null, close)} />`);
  });
}

function Scanner({ onResult, onCancel }) {
  const vid = useRef(), [err, setErr] = useState('');
  useEffect(() => {
    let stream, stop = false, detector = null, jsQR = null;
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        vid.current.srcObject = stream; await vid.current.play();
        if ('BarcodeDetector' in window) { try { detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch {} }
        if (!detector) jsQR = (await import('../../vendor/jsqr.js')).default;
        const tick = async () => {
          if (stop) return;
          const v = vid.current;
          if (v && v.readyState >= 2) {
            try {
              if (detector) { const r = await detector.detect(v); if (r[0]?.rawValue) return onResult(r[0].rawValue); }
              else {
                const w = 480, h = Math.round(v.videoHeight / v.videoWidth * w) || 480;
                cv.width = w; cv.height = h; cx.drawImage(v, 0, 0, w, h);
                const r = jsQR(cx.getImageData(0, 0, w, h).data, w, h);
                if (r?.data) return onResult(r.data);
              }
            } catch {}
          }
          setTimeout(tick, 160);
        };
        tick();
      } catch (e) { setErr('Camera not available. Allow camera access, or paste the link instead.'); }
    })();
    return () => { stop = true; stream?.getTracks().forEach(t => t.stop()); };
  }, []);
  return html`<h2>Scan the QR code</h2>
    ${err ? html`<div class="note err">${err}</div>` : html`<video ref=${vid} class="video" playsinline muted></video>`}
    <div class="btns"><button class="btn alt" onClick=${onCancel}>Cancel</button></div>`;
}

export { b64u };
