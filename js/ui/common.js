// Shared UI pieces: router, sheets, toasts, icons, avatars, money text, platform bridge.
import { html, render, useState, useEffect, useRef } from '../../vendor/preact-htm.js';
import { S, subscribe } from '../store.js';
import { fmt } from '../money.js';

export { html, useState, useEffect, useRef };

// ---------- store hook ----------
export function useStore() {
  const [, set] = useState(0);
  useEffect(() => subscribe(rev => set(rev)), []);
  return S;
}

// ---------- router: a stack of routes mirrored in browser history (so Back works everywhere) ----------
export const nav = { stack: [{ name: 'home', tab: 'groups' }], listeners: new Set() };
function navChanged() { for (const fn of nav.listeners) fn(); }
export function go(route) {
  nav.stack.push(route);
  history.pushState({ depth: nav.stack.length }, '');
  navChanged();
}
export function back() { if (nav.stack.length > 1) history.back(); }
export function replace(route) { nav.stack[nav.stack.length - 1] = route; navChanged(); }
/** After saving: go back if the screen underneath is `route` already, otherwise swap this screen for it. */
export function leaveTo(route) {
  const prev = nav.stack[nav.stack.length - 2];
  if (prev && prev.name === route.name && prev.gid === route.gid) back(); else replace(route);
}
/** Go back to the screen n levels down, e.g. after saving from a sub-screen. */
export function backTo(pred) {
  let n = 0;
  for (let i = nav.stack.length - 1; i > 0 && !pred(nav.stack[i]); i--) n++;
  if (n) history.go(-n);
}
export function resetTo(route) {
  const n = nav.stack.length - 1;
  nav.stack = [route];
  if (n) history.go(-n);
  navChanged();
}
addEventListener('popstate', e => {
  const depth = e.state?.depth || 1;
  if (depth < nav.stack.length) { nav.stack.length = Math.max(1, depth); navChanged(); }
  else if (depth > nav.stack.length) history.go(nav.stack.length - depth); // forward: not supported, step back
});
history.replaceState({ depth: 1 }, '');
export function useNav() {
  const [, set] = useState(0);
  useEffect(() => { const fn = () => set(x => x + 1); nav.listeners.add(fn); return () => nav.listeners.delete(fn); }, []);
  return nav;
}

/** Open a bottom sheet: render(close) returns its content. Back closes it. */
export function sheet(renderFn, opts = {}) { hideToast(); go({ name: 'sheet', render: renderFn, ...opts }); }
export function Sheet({ route }) {
  return html`<div class="scrim" onClick=${back}></div>
    <div class="sheet" role="dialog"><div class="grab"></div>${route.render(back)}</div>`;
}

export function confirmSheet({ title, text, yes = 'OK', danger = false, onYes }) {
  sheet(close => html`<h2>${title}</h2>${text && html`<p class="muted" style="margin:0 4px 16px">${text}</p>`}
    <div class="btns"><button class="btn alt" onClick=${close}>Cancel</button>
    <button class=${'btn' + (danger ? ' danger' : '')} onClick=${() => { close(); setTimeout(onYes, 30); }}>${yes}</button></div>`);
}

// ---------- toast ----------
let toastHost;
export function toast(text, action) {
  if (!toastHost) { toastHost = document.createElement('div'); document.body.appendChild(toastHost); }
  const close = () => render(null, toastHost);
  render(html`<div class="toast" role="status">${text}${action && html`<button onClick=${() => { close(); action.run(); }}>${action.label}</button>`}</div>`, toastHost);
  clearTimeout(toast.t);
  toast.t = setTimeout(close, action ? 6000 : 2600);
}
/** A sheet opening clears any message, so it never sits on top of the sheet. */
function hideToast() { if (toastHost) { render(null, toastHost); clearTimeout(toast.t); } }

// ---------- icons (24px stroke) ----------
const P = {
  back: 'M15 18l-6-6 6-6', plus: 'M12 5v14M5 12h14', x: 'M18 6L6 18M6 6l12 12', check: 'M5 12.5l4.5 4.5L19 7',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5', chevron: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  share: 'M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z',
  camera: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM12 9a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  receipt: 'M5 3v18l2.5-1.5L10 21l2-1.5 2 1.5 2.5-1.5L19 21V3l-2.5 1.5L14 3l-2 1.5L10 3 7.5 4.5zM9 9h6M9 13h6',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2', trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z', people: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2', home: 'M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  repeat: 'M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3', upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  swap: 'M7 16V4M3 8l4-4 4 4M17 8v12M21 16l-4 4-4-4', cloud: 'M18 10h-1.3A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z',
  cloudoff: 'M22.6 17A5 5 0 0 0 18 10h-1.3A8 8 0 0 0 8 4.3M5 5a8 8 0 0 0 4 15h9a5 5 0 0 0 1.7-.3M1 1l22 22',
  restore: 'M1 4v6h6M3.5 15a9 9 0 1 0 2.1-9.4L1 10', more: 'M12 5h.01M12 12h.01M12 19h.01', bell: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  wallet: 'M20 7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15V7M16 14h.01', moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  scan: 'M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
  phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2', send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  coins: 'M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 12h.01M18 12h.01',
};
export function Icon({ n, size }) {
  return html`<svg viewBox="0 0 24 24" width=${size || 24} height=${size || 24} fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${P[n] || ''}/></svg>`;
}

// ---------- avatars ----------
const AV_COLORS = ['#FFC078', '#A5D8FF', '#B2F2BB', '#FFD8A8', '#D0BFFF', '#FCC2D7', '#99E9F2', '#FFEC99', '#C0EB75', '#FFA8A8'];
export function colorFor(s) { let h = 0; for (const c of s || '') h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; }
export function initials(name) {
  const w = (name || '?').trim().split(/\s+/);
  return ((w[0]?.[0] || '?') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
}
export function Avatar({ m, size = '' }) {
  const name = m?.name || '?';
  if (m?.emoji) return html`<div class=${`av emoji ${size}`} style=${`background:${colorFor(m.id || name)}`}>${m.emoji}</div>`;
  return html`<div class=${`av ${size}`} style=${`background:${colorFor(m?.id || name)}`}>${initials(name)}</div>`;
}
export function GroupIcon({ g, size = 52 }) {
  return html`<div class="gicon" style=${`background:${colorFor(g?.name || 'g')};width:${size}px;height:${size}px;font-size:${size * .54}px`}>${g?.emoji || (g?.kind === 'friend' ? '🤝' : '👥')}</div>`;
}

// ---------- money text ----------
export function Money({ minor, cur, cls = '' }) { return html`<span class=${cls}>${fmt(minor, cur)}</span>`; }
/** "you are owed £5" / "you owe £5" / "settled up" lines for a {cur: minor} map. */
export function balanceLines(net, first) {
  // The group's own currency (or the home currency) leads; others follow in a steady order.
  const items = Object.entries(net).filter(([, v]) => v).sort(([a], [b]) => (b === first) - (a === first) || a.localeCompare(b));
  if (!items.length) return [{ text: 'settled up', cls: 'muted' }];
  return items.map(([cur, v]) => v > 0 ? { text: `you are owed ${fmt(v, cur)}`, cls: 'pos', v, cur } : { text: `you owe ${fmt(-v, cur)}`, cls: 'neg', v, cur });
}

// ---------- dates ----------
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dayMon(d) { const [, m, day] = (d || '').split('-'); return { day: Number(day) || '', mon: MON[Number(m) - 1] || '' }; }
export function monthTitle(d) { const [y, m] = (d || '').split('-'); return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(m) - 1] || ''} ${y || ''}`; }
export function niceDate(d) { const t = new Date(d + 'T12:00:00'); return isNaN(t) ? d : t.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
export function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ---------- platform: Android app bridge or the browser ----------
const A = () => window.ObaSplitAndroid;
export const isAndroidApp = () => !!A();

export async function shareText(text, title = 'Oba Split') {
  if (A()) { A().share(text, title); return true; }
  if (navigator.share) { try { await navigator.share({ text, title }); return true; } catch { return false; } }
  await copyText(text);
  toast('Copied to clipboard');
  return true;
}
export async function copyText(text) {
  if (A()?.copy) { A().copy(text); return; }
  try { await navigator.clipboard.writeText(text); }
  catch { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
}
export function saveFile(name, mime, text) {
  if (A()) {
    const bytes = new TextEncoder().encode(text);
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    A().saveFile(name, mime, btoa(s));
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/** Ask for a file (photo, CSV, backup). Resolves with a File or null. */
export function pickFile(accept, { capture } = {}) {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept;
    if (capture) inp.setAttribute('capture', 'environment');
    inp.onchange = () => resolve(inp.files?.[0] || null);
    inp.addEventListener('cancel', () => resolve(null));
    inp.click();
  });
}

export function applyTheme() {
  const pref = S.profile?.theme || 'system';
  try { localStorage.setItem('oba-theme', JSON.stringify(pref)); } catch {}
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const bg = dark ? '#15110D' : '#FFF8F1';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', bg);
  A()?.setTheme?.(dark, bg);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

export const EMOJIS = ['🏖️', '✈️', '🏠', '🍕', '🍻', '🎉', '⛺', '🚗', '🏔️', '🎿', '🏝️', '🌍', '💑', '👪', '🎓', '⚽',
  '🎵', '🎮', '🐶', '🛒', '🍷', '☕', '🏕️', '🚆', '🎄', '🎂', '💼', '🏡', '🚤', '🗺️', '🍜', '🌮'];
export const PEOPLE_EMOJIS = ['😀', '😎', '🤓', '🥳', '😺', '🐶', '🦊', '🐼', '🐸', '🦁', '🐯', '🐻', '🐨', '🐵', '🦄', '🐙',
  '🌻', '🌈', '⭐', '🔥', '🍀', '🍉', '🍩', '⚡'];
