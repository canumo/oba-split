// Expense search across every group (Splitwise Pro's "expense search", free).
import { S, view } from '../store.js';
import { fmt, minorToInput } from '../money.js';
import { catOf } from '../categories.js';
import { html, useState, useStore, back, Icon } from './common.js';
import { ExpenseRow } from './group.js';

export function SearchScreen({ route }) {
  useStore();
  const [q, setQ] = useState('');
  const gids = route.gid ? [route.gid] : [...S.groups.values()].filter(G => !G.hidden).map(G => G.gid);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = [];
  if (words.length) {
    for (const gid of gids) {
      const v = view(gid);
      if (!v) continue;
      for (const e of v.expenses) {
        const people = [...Object.keys(e.paid || {}), ...Object.keys(e.owed || {})].map(id => v.name(id));
        const hay = [e.desc, e.notes, catOf(e.cat).name, e.date, minorToInput(e.minor, e.cur), fmt(e.minor, e.cur), v.group.name, ...people,
          ...(e.split?.items || []).map(i => i.name), ...((v.comments.get(e.id) || []).map(c => c.text))].join(' ').toLowerCase();
        if (words.every(w => hay.includes(w))) hits.push({ v, e });
      }
    }
    hits.sort((a, b) => (b.e.date || '').localeCompare(a.e.date || ''));
  }
  return html`<div class="screen nopad">
    <div class="top raised"><button class="iconbtn" aria-label="Back" onClick=${back}><${Icon} n="back" /></button>
      <input class="input" style="flex:1" placeholder=${route.gid ? `Search ${view(route.gid)?.group.name}` : 'Search all expenses'} value=${q}
        onInput=${e => setQ(e.target.value)} ref=${el => el && !el.dataset.f && (el.dataset.f = 1, setTimeout(() => el.focus(), 60))} /></div>
    <div class="body" style="padding-top:12px">
      ${!words.length ? html`<div class="empty small">Search by what it was for, an amount, a person, a category, a note or an item on a receipt.</div>`
        : !hits.length ? html`<div class="empty small">No expenses match “${q}”.</div>`
        : html`<div class="muted small" style="margin:0 4px 8px">${hits.length} expense${hits.length > 1 ? 's' : ''}</div>
          <div class="card">${hits.slice(0, 200).map(({ v, e }) => html`<${ExpenseRow} v=${v} e=${e} showGroup=${!route.gid} />`)}</div>`}
    </div></div>`;
}
