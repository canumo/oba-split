// Totals and charts: spending by category and by month, for one group or all of them (Splitwise Pro's
// "charts and graphs", free). Single-series charts in one validated hue; values in text colours;
// hover or tap for details; a table view of the same numbers.
import { S, view } from '../store.js';
import { fmt, convert, decimals } from '../money.js';
import { catOf } from '../categories.js';
import { loadRates, rates } from '../fx.js';
import { html, useState, useEffect, useStore, Icon } from './common.js';
import { TopBar } from './group.js';

const PERIODS = [['month', 'This month'], ['3m', '3 months'], ['year', 'This year'], ['all', 'All time']];

function since(period) {
  const t = new Date();
  if (period === 'month') return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-01`;
  if (period === '3m') { const d = new Date(t.getFullYear(), t.getMonth() - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; }
  if (period === 'year') return `${t.getFullYear()}-01-01`;
  return '0000';
}

function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x || 1)), f = x / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

export function ChartsScreen({ route }) {
  useStore();
  const [period, setPeriod] = useState('year');
  const [mine, setMine] = useState(false);
  const [table, setTable] = useState(false);
  const [hot, setHot] = useState(null);
  const [, setTick] = useState(0);
  useEffect(() => { loadRates().then(() => setTick(t => t + 1)); }, []);

  const gids = route.gid ? [route.gid] : [...S.groups.values()].filter(G => !G.hidden && G.me).map(G => G.gid);
  const views = gids.map(view).filter(Boolean);
  const cur = route.gid ? views[0]?.group.cur : S.profile.homeCur;
  const from = since(period);
  let approx = false, skipped = 0;
  const conv = (m, c) => { if (c === cur) return m; const x = convert(m, c, cur, rates()); if (x == null) { skipped++; return 0; } approx = true; return x; };

  let total = 0, share = 0, paidByMe = 0, count = 0;
  const byCat = new Map(), byMonth = new Map(), people = new Map();
  const now = new Date();
  const months = [];
  for (let k = 11; k >= 0; k--) { const d = new Date(now.getFullYear(), now.getMonth() - k, 1); months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
  for (const v of views) {
    for (const e of v.expenses) {
      const amount = conv(mine ? (e.owed?.[v.me] || 0) : e.minor, e.cur);
      const mk = (e.date || '').slice(0, 7);
      if (byMonth.has(mk) || months.includes(mk)) byMonth.set(mk, (byMonth.get(mk) || 0) + amount);
      if ((e.date || '') < from) continue;
      count++;
      total += conv(e.minor, e.cur);
      share += conv(e.owed?.[v.me] || 0, e.cur);
      paidByMe += conv(e.paid?.[v.me] || 0, e.cur);
      if (amount) byCat.set(e.cat || 'general', (byCat.get(e.cat || 'general') || 0) + amount);
      if (route.gid) for (const m of v.memberList) {
        const p = people.get(m.id) || { m, paid: 0, share: 0 };
        p.paid += conv(e.paid?.[m.id] || 0, e.cur); p.share += conv(e.owed?.[m.id] || 0, e.cur);
        people.set(m.id, p);
      }
    }
  }
  let cats = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
  if (cats.length > 8) { const rest = cats.slice(7).reduce((a, [, x]) => a + x, 0); cats = [...cats.slice(0, 7), ['__other', rest]]; }
  const catMax = Math.max(1, ...cats.map(c => c[1]));
  const catSum = cats.reduce((a, [, x]) => a + x, 0) || 1;
  const monthVals = months.map(m => byMonth.get(m) || 0);
  const step = niceStep(Math.max(...monthVals, 1) / 4);
  const top = Math.max(step, Math.ceil(Math.max(...monthVals, 1) / step) * step);
  const ticks = []; for (let t = 0; t <= top + 1e-9; t += step) ticks.push(t);
  const unit = 10 ** decimals(cur);
  const monthName = m => new Date(m + '-15').toLocaleDateString('en-GB', { month: 'short' });
  const label = mine ? 'your share' : route.gid ? 'group spending' : 'spending in your groups';
  const pre = approx ? '≈ ' : '';

  return html`<div class="screen nopad"><${TopBar} title=${route.gid ? `${views[0]?.group.name} · totals` : 'Totals'}>
      <button class=${'iconbtn'} aria-label=${table ? 'Show charts' : 'Show as table'} onClick=${() => setTable(!table)}><${Icon} n=${table ? 'chart' : 'file'} /></button><//>
    <div class="body">
      <div class="seg" style="margin-bottom:8px">${PERIODS.map(([id, l]) => html`<button class=${period === id ? 'on' : ''} onClick=${() => setPeriod(id)}>${l}</button>`)}</div>
      <div class="seg" style="margin-bottom:14px">${[[false, route.gid ? 'Group spending' : 'All spending'], [true, 'My share']].map(([id, l]) => html`<button class=${mine === id ? 'on' : ''} onClick=${() => setMine(id)}>${l}</button>`)}</div>
      <div class="tiles">
        <div class="tile"><div class="l">${route.gid ? 'Total group spending' : 'Total spending'}</div><div class="v">${pre}${fmt(total, cur)}</div></div>
        <div class="tile"><div class="l">Your share</div><div class="v">${pre}${fmt(share, cur)}</div></div>
        <div class="tile"><div class="l">You paid</div><div class="v">${pre}${fmt(paidByMe, cur)}</div></div>
        <div class="tile"><div class="l">Expenses</div><div class="v">${count.toLocaleString('en-GB')}</div></div>
      </div>
      ${approx && html`<p class="muted small" style="margin:-4px 4px 10px">Other currencies converted to ${cur} at today's rates.${skipped ? ` ${skipped} without a rate left out.` : ''}</p>`}

      <div class="section">By category · ${label}</div>
      <div class="card">${!cats.length ? html`<div class="empty small">No spending in this period.</div>` : table
        ? html`<table class="data"><thead><tr><th>Category</th><th class="n">Amount</th><th class="n">Share</th></tr></thead><tbody>${cats.map(([id, x]) => html`<tr><td>${id === '__other' ? 'Everything else' : catOf(id).name}</td><td class="n">${fmt(x, cur)}</td><td class="n">${Math.round(x / catSum * 100)}%</td></tr>`)}</tbody></table>`
        : html`<div class="hbars" role="list">${cats.map(([id, x], i) => html`<div class="hbar" role="listitem" tabindex="0" title=${`${id === '__other' ? 'Everything else' : catOf(id).name}: ${fmt(x, cur)} (${Math.round(x / catSum * 100)}%)`}>
            <div class="name">${id === '__other' ? '… Everything else' : `${catOf(id).icon} ${catOf(id).name}`}</div>
            <div class="track"><div class="fill" style=${`width:calc(${(x / catMax) * 100}% - ${(x / catMax) * 76}px)`}></div><span class="val">${fmt(x, cur)}</span></div></div>`)}</div>`}</div>

      <div class="section">Last 12 months · ${label}</div>
      <div class="card">${table
        ? html`<table class="data"><thead><tr><th>Month</th><th class="n">Amount</th></tr></thead><tbody>${months.map((m, i) => html`<tr><td>${new Date(m + '-15').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</td><td class="n">${fmt(monthVals[i], cur)}</td></tr>`)}</tbody></table>`
        : html`<div class="colchart" onPointerLeave=${() => setHot(null)}>
          ${ticks.map(t => html`<div class="grid" style=${`top:calc(12px + (100% - 40px) * ${1 - t / top})`}></div>
            <div class="tick" style=${`top:calc(12px + (100% - 40px) * ${1 - t / top})`}>${compact(t, unit, cur)}</div>`)}
          <div class="cols">${months.map((m, i) => html`<div class=${'col' + (hot === i ? ' hot' : '')} onPointerEnter=${() => setHot(i)} onClick=${() => setHot(hot === i ? null : i)}>
            <div class="bar" style=${`height:${(monthVals[i] / top) * 100}%`}></div>
            <div class="xl">${i % 2 === (months.length - 1) % 2 ? monthName(m) : ''}</div>
            ${hot === i && html`<div class="tip" style=${`bottom:${(monthVals[i] / top) * 100}%;left:50%`}>${new Date(m + '-15').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}: <b>${fmt(monthVals[i], cur)}</b></div>`}
          </div>`)}</div></div>`}</div>

      ${route.gid && people.size > 0 && html`<div class="section">Who paid what · ${PERIODS.find(p => p[0] === period)[1].toLowerCase()}</div>
        <div class="card"><table class="data"><thead><tr><th>Person</th><th class="n">Paid</th><th class="n">Share</th></tr></thead><tbody>
          ${[...people.values()].filter(p => p.paid || p.share).sort((a, b) => b.paid - a.paid).map(p => html`<tr><td>${p.m.id === views[0].me ? 'You' : p.m.name}</td><td class="n">${fmt(p.paid, cur)}</td><td class="n">${fmt(p.share, cur)}</td></tr>`)}
        </tbody></table></div>`}
    </div></div>`;
}

function compact(minor, unit, cur) {
  const x = minor / unit;
  if (x >= 10000) return (x / 1000).toLocaleString('en-GB', { maximumFractionDigits: 0 }) + 'K';
  return x.toLocaleString('en-GB', { maximumFractionDigits: x < 10 ? 1 : 0 });
}
