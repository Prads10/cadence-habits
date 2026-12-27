// History View — Searchable archive of all logged phrases & synced activities
import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc } from '../ui.js';
import { bindLogRowActions, renderLogRow } from './shared.js';

const state = { q: '', habit_id: '', source: '', offset: 0, limit: 50 };

export async function renderHistory(root) {
  const [habitsData, data] = await Promise.all([
    api.habits(),
    api.logs(state),
  ]);

  const sources = ['manual', 'strava', 'apple_health', 'oura', 'garmin', 'fitbit', 'whoop', 'health_connect', 'webhook', 'import'];

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Activity History</h1>
        <p class="page-subtitle">${data.total.toLocaleString()} total entries across manual phrases and connected fitness apps</p>
      </div>
      <div class="header-actions">
        <button class="btn" id="hist-export-csv">${icon('download', 14)} Export CSV</button>
        <button class="btn" id="hist-export-json">${icon('download', 14)} Export JSON</button>
      </div>
    </div>

    <section class="card">
      <div class="field-row" style="grid-template-columns:1.8fr 1fr 1fr auto;gap:10px;margin-bottom:14px;">
        <input class="input" id="hist-q" placeholder="Search phrases, habits, or notes…" value="${esc(state.q)}" />
        <select class="select" id="hist-habit">
          <option value="">All habits</option>
          ${habitsData.habits.map((h) => `<option value="${h.id}" ${String(h.id) === String(state.habit_id) ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
        </select>
        <select class="select" id="hist-source">
          <option value="">All sources</option>
          ${sources.map((s) => `<option value="${s}" ${state.source === s ? 'selected' : ''}>${esc(s.replace(/_/g, ' '))}</option>`).join('')}
        </select>
        <button class="btn" id="hist-reset">Reset</button>
      </div>

      <div class="log-list">
        ${data.logs.length ? data.logs.map((l) => renderLogRow(l, { showDate: true })).join('') : `<div class="empty-state">No entries match your filters.</div>`}
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">
        <span style="font-size:12px;color:var(--ink-muted);" class="tabular">
          Showing ${data.logs.length ? state.offset + 1 : 0}–${state.offset + data.logs.length} of ${data.total}
        </span>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-sm" id="hist-prev" ${state.offset <= 0 ? 'disabled' : ''}>← Newer</button>
          <button class="btn btn-sm" id="hist-next" ${state.offset + state.limit >= data.total ? 'disabled' : ''}>Older →</button>
        </div>
      </div>
    </section>
  `;

  root.querySelector('#hist-export-csv').addEventListener('click', () => api.exportCsv());
  root.querySelector('#hist-export-json').addEventListener('click', () => api.exportJson());

  let qTimer;
  root.querySelector('#hist-q').addEventListener('input', (e) => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      state.q = e.target.value;
      state.offset = 0;
      renderHistory(root);
    }, 220);
  });
  root.querySelector('#hist-habit').addEventListener('change', (e) => {
    state.habit_id = e.target.value;
    state.offset = 0;
    renderHistory(root);
  });
  root.querySelector('#hist-source').addEventListener('change', (e) => {
    state.source = e.target.value;
    state.offset = 0;
    renderHistory(root);
  });
  root.querySelector('#hist-reset').addEventListener('click', () => {
    state.q = '';
    state.habit_id = '';
    state.source = '';
    state.offset = 0;
    renderHistory(root);
  });
  root.querySelector('#hist-prev').addEventListener('click', () => {
    state.offset = Math.max(0, state.offset - state.limit);
    renderHistory(root);
  });
  root.querySelector('#hist-next').addEventListener('click', () => {
    state.offset += state.limit;
    renderHistory(root);
  });

  bindLogRowActions(root, () => renderHistory(root), data.logs);
}
