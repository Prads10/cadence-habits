// Settings View — Preferences, Data Management & Backup
import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, toast } from '../ui.js';

export async function renderSettings(root, ctx) {
  const [s, standalone] = await Promise.all([api.settings(), api.isStandalone()]);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Settings</h1>
        <p class="page-subtitle">Personal preferences, data portability, and demo dataset controls</p>
      </div>
    </div>

    <div class="grid-2">
      <section class="card">
        <div class="card-head"><h2 class="card-title">Preferences</h2></div>
        <form class="form-stack" id="settings-form">
          <div class="field">
            <label>Display Name</label>
            <input class="input" name="display_name" value="${esc(s.display_name)}" />
          </div>
          <div class="field">
            <label>Unit System</label>
            <select class="select" name="unit_system" style="width:100%;">
              <option value="metric" ${s.unit_system === 'metric' ? 'selected' : ''}>Metric (km, ml, °C)</option>
              <option value="imperial" ${s.unit_system === 'imperial' ? 'selected' : ''}>Imperial (mi, oz, °F)</option>
            </select>
          </div>
          <div class="field">
            <label>Appearance</label>
            <select class="select" name="theme" style="width:100%;">
              <option value="light" ${document.documentElement.dataset.theme === 'light' ? 'selected' : ''}>Warm Paper (Light)</option>
              <option value="dark" ${document.documentElement.dataset.theme === 'dark' ? 'selected' : ''}>Forest Slate (Dark)</option>
            </select>
          </div>
          <div>
            <button class="btn btn-primary" type="submit">Save preferences</button>
          </div>
        </form>
      </section>

      <section class="card">
        <div class="card-head"><h2 class="card-title">Data &amp; Backup</h2></div>
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="kpi-card" style="background:var(--surface-alt);">
            <span class="kpi-label">${standalone ? 'On-Device Offline Storage' : 'Local SQLite Database'}</span>
            <span style="font-size:14px;font-weight:600;" class="tabular">${s.habit_count} active habits · ${s.log_count.toLocaleString()} logged entries</span>
            <span class="kpi-sub">${s.demo_seeded ? 'Includes 120-day demo dataset for previewing deep analytics.' : 'Running on your clean personal log.'}</span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn" id="set-export-csv">${icon('download', 14)} Export CSV</button>
            <button class="btn" id="set-export-json">${icon('download', 14)} Export JSON Backup</button>
          </div>
          <div style="border-top:1px solid var(--border);padding-top:12px;display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn" id="btn-seed-demo">Load 120d Demo Data</button>
            <button class="btn btn-danger" id="btn-clear-data">Clear All Logs</button>
          </div>
        </div>
      </section>
    </div>

    <section class="card">
      <div class="card-head"><h2 class="card-title">Phrase Parser Cheat Sheet</h2></div>
      <div class="grid-3">
        <div class="insight-card"><div class="insight-tag">Compound</div><div class="insight-title">ran 5km in 28m and drank 500ml water</div><div class="insight-detail">Splits on <code>and</code>, <code>;</code>, or <code>,</code> into separate structured logs and computes pace automatically.</div></div>
        <div class="insight-card"><div class="insight-tag">Dates &amp; Time</div><div class="insight-title">slept 7h 45m yesterday morning</div><div class="insight-detail">Understands <code>yesterday</code>, <code>2 days ago</code>, <code>last monday</code>, <code>at 7:30am</code>, <code>morning</code>, <code>tonight</code>.</div></div>
        <div class="insight-card"><div class="insight-tag">Feelings &amp; Metrics</div><div class="insight-title">strength 45m rpe 8 feeling energized #gym</div><div class="insight-detail">Extracts mood, energy, RPE, calories, heart rate (<code>152 bpm</code>), elevation, and hashtags for correlation analysis.</div></div>
      </div>
    </section>
  `;

  root.querySelector('#set-export-csv').addEventListener('click', () => api.exportCsv());
  root.querySelector('#set-export-json').addEventListener('click', () => api.exportJson());

  root.querySelector('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const theme = fd.get('theme');
    ctx.setTheme(theme);
    await api.updateSettings({
      display_name: fd.get('display_name'),
      unit_system: fd.get('unit_system'),
      theme,
    });
    toast('Preferences saved');
  });

  root.querySelector('#btn-seed-demo').addEventListener('click', async () => {
    const res = await api.seedDemo();
    toast(`Loaded ${res.inserted} demo entries`);
    renderSettings(root, ctx);
  });

  root.querySelector('#btn-clear-data').addEventListener('click', async () => {
    if (!confirm('Clear all activity logs and sync history? Your habit definitions will be kept.')) return;
    await api.clearData();
    toast('All logs cleared — fresh slate ready!');
    renderSettings(root, ctx);
  });
}
