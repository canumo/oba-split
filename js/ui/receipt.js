// Receipt scanning (Splitwise Pro's "receipt scanning" + "itemization", free): read a photo of a bill on the
// phone itself (Tesseract, offline), turn it into items, then assign items to people in the expense editor.
import { view, today } from '../store.js';
import { fmt } from '../money.js';
import { parseReceipt } from '../receipt-parse.js';
import { html, useState, useStore, go, replace, Icon, pickFile } from './common.js';
import { TopBar } from './group.js';

/** Shrink a photo for storing and sharing: JPEG, long side <= max px. */
export async function shrinkImage(file, max = 1400, q = 0.72) {
  const img = await loadImage(file);
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, mime: 'image/jpeg', url: URL.createObjectURL(blob), w: c.width, h: c.height };
}

function loadImage(file) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Not an image'));
    img.src = typeof file === 'string' ? file : URL.createObjectURL(file);
  });
}

/** Grey, contrast-stretched and scaled to `width` px across (receipt text reads best at about 1,900). */
async function prepForOcr(img, width) {
  const s = Math.min(3, Math.max(0.4, width / img.width));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0, c.width, c.height);
  const d = cx.getImageData(0, 0, c.width, c.height), p = d.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) { const g = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; p[i] = g; hist[g]++; }
  let lo = 0, hi = 255, n = 0; const cut = p.length / 4 * 0.02;
  for (; lo < 255 && (n += hist[lo]) < cut; lo++);
  n = 0; for (; hi > 0 && (n += hist[hi]) < cut; hi--);
  const k = 255 / Math.max(1, hi - lo);
  for (let i = 0; i < p.length; i += 4) { const g = Math.max(0, Math.min(255, (p[i] - lo) * k)); p[i] = p[i + 1] = p[i + 2] = g; }
  cx.putImageData(d, 0, 0);
  return c;
}

let workerP = null;
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
async function ocrWorker(onProgress) {
  if (!workerP) {
    workerP = (async () => {
      const { default: T } = await import('../../vendor/ocr/tesseract.esm.min.js');
      const base = new URL('../../vendor/ocr/', import.meta.url).href;
      const simd = WebAssembly.validate(SIMD_TEST);
      const w = await T.createWorker('eng', 1, {
        workerPath: base + 'worker.min.js', langPath: base, workerBlobURL: false, cacheMethod: 'none',
        // The Android build tools unpack .gz assets (and drop the .gz), so the app reads the plain file.
        gzip: !window.ObaSplitAndroid,
        corePath: base + (simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
        logger: m => ocrWorker.progress?.(m),
      });
      // Block mode keeps each item and its price on one line (column modes drop the price column).
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return w;
    })();
    workerP.catch(() => { workerP = null; });
  }
  ocrWorker.progress = onProgress;
  return workerP;
}

/**
 * Read a receipt photo. Tries two sizes and keeps the reading whose items add up to the printed total
 * (or, failing that, the one with the most items). Returns {text, parsed}.
 */
export async function readReceipt(file, cur, onProgress) {
  const img = await loadImage(file);
  const w = await ocrWorker(onProgress);
  let best = null;
  for (const width of [1900, 1300]) {
    const { data } = await w.recognize(await prepForOcr(img, width));
    const parsed = parseReceipt(data.text, cur);
    const sum = parsed.items.reduce((a, i) => a + i.minor, 0) + parsed.extras.reduce((a, e) => a + e.minor, 0);
    const exact = parsed.total != null && sum === parsed.total && parsed.items.length > 0;
    const score = (exact ? 1e6 : 0) + parsed.items.length * 1000 - (parsed.total != null ? Math.min(999, Math.abs(sum - parsed.total) / 10) : 500);
    if (!best || score > best.score) best = { text: data.text, parsed, score };
    if (exact) break;
  }
  return best;
}

export function ScanScreen({ route }) {
  useStore();
  const v = view(route.gid);
  const [state, setState] = useState({ step: 'pick' });
  const run = async capture => {
    const file = await pickFile('image/*', { capture });
    if (!file) return;
    const photo = await shrinkImage(file, 1400, 0.72);
    setState({ step: 'reading', url: photo.url, pct: 0, status: 'Starting' });
    try {
      const { text, parsed: r } = await readReceipt(file, v.group.cur, m => setState(s => ({ ...s, pct: Math.round((m.progress || 0) * 100), status: m.status })));
      if (!r.items.length) { setState({ step: 'none', url: photo.url, text, photo }); return; }
      const everyone = v.memberList.filter(m => !m.left).map(m => m.id);
      const items = r.items.map(i => ({ name: i.name, minor: i.minor, who: everyone }));
      const sum = r.items.reduce((a, i) => a + i.minor, 0) + r.extras.reduce((a, e) => a + e.minor, 0);
      const notice = r.total != null && sum !== r.total ? `Receipt total ${fmt(r.total, v.group.cur)}; the items read add up to ${fmt(sum, v.group.cur)}: check the prices.` : '';
      replace({ name: 'edit', gid: route.gid, preset: {
        desc: r.merchant || 'Receipt', date: r.date && r.date <= today() ? r.date : today(), cur: v.group.cur, notice: notice || `Read ${items.length} item${items.length > 1 ? 's' : ''} off the receipt. Check the prices, then tap who had each one.`,
        split: { mode: 'items', items, extras: r.extras }, photo,
      } });
    } catch (e) {
      setState({ step: 'error', url: photo.url, error: String(e?.message || e), photo });
    }
  };
  return html`<div class="screen nopad"><${TopBar} title="Scan a receipt" />
    <div class="body">
      ${state.step === 'pick' && html`<div class="empty"><div class="big">🧾</div><b>Photograph the bill</b>
          <div>Lay it flat in good light, fill the frame. It's read on this phone; the photo is attached to the expense.</div></div>
        <button class="btn" onClick=${() => run(true)}><${Icon} n="camera" />Take a photo</button>
        <div class="btns"><button class="btn alt" onClick=${() => run(false)}>Choose a photo</button></div>`}
      ${state.url && html`<div class="card"><img class="receipt-img" src=${state.url} alt="Receipt" style="max-height:44vh;object-fit:contain" /></div>`}
      ${state.step === 'reading' && html`<div class="card pad"><b>Reading the receipt…</b><div class="muted small" style="margin:4px 0 10px">${state.status}</div>
        <div class="progress"><div style=${`width:${state.pct}%`}></div></div><div class="muted small" style="margin-top:8px">The first scan loads the reader (a few seconds).</div></div>`}
      ${state.step === 'none' && html`<div class="note err">Couldn't find any prices on it. Try a sharper, flatter photo, or add the items by hand.</div>
        <div class="btns"><button class="btn alt" onClick=${() => setState({ step: 'pick' })}>Try again</button>
          <button class="btn" onClick=${() => replace({ name: 'edit', gid: route.gid, preset: { split: { mode: 'items', items: [{ name: '', minor: 0, who: v.memberList.map(m => m.id) }], extras: [] }, photo: state.photo } })}>Enter items</button></div>
        <details><summary class="muted small">What it read</summary><pre class="code" style="white-space:pre-wrap">${state.text}</pre></details>`}
      ${state.step === 'error' && html`<div class="note err">The reader didn't start: ${state.error}</div><button class="btn alt" onClick=${() => setState({ step: 'pick' })}>Try again</button>`}
    </div></div>`;
}
