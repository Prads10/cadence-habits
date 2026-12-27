// Settings View — Account, Cross-Device Web Sync, Preferences & Data Management
import { api } from '../api.js';
import { getActiveUser, updateAccountMeta } from '../auth.js';
import { icon } from '../icons.js';
import { esc, fmtRelTime, toast } from '../ui.js';

export async function renderSettings(root, ctx) {
  const [s, standalone] = await Promise.all([api.settings(), api.isStandalone()]);
  const user = getActiveUser();

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Settings &amp; Account</h1>
        <p class="page-subtitle">Manage your local account, sync to desktop/web versions, and export backups</p>
      </div>
    </div>

    <!-- Account & Cross-Device Sync -->
    <section class="card">
      <div class="card-head">
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="account-avatar" style="width:40px;height:40px;font-size:15px;">${esc((user?.name || 'A').slice(0, 1).toUpperCase())}</div>
          <div>
            <h2 class="card-title">${esc(user?.name || 'Local Account')}</h2>
            <p class="card-desc">${esc(user?.email || 'Stored on this device')}${user?.lastSyncedAt ? ` · Last synced ${esc(fmtRelTime(user.lastSyncedAt))}` : ''}</p>
          </div>
        </div>
        <button class="btn btn-sm" id="btn-sign-out">Sign out / Switch account</button>
      </div>

      <div class="grid-2">
        <form class="form-stack" id="cloud-sync-form" style="padding:14px;background:var(--surface-alt);border-radius:12px;border:1px solid var(--border);">
          <div class="kpi-label">Sync to Web / Desktop Cadence Server</div>
          <p style="margin:0;font-size:12px;color:var(--ink-secondary);line-height:1.45;">
            Enter your Cadence server URL (e.g. <code>http://192.168.1.10:8787</code> or a future hosted HTTPS web URL) to merge habits &amp; logs across devices with zero duplicates.
          </p>
          <input class="input" name="sync_endpoint" value="${esc(user?.syncEndpoint || '')}" placeholder="http://192.168.1.10:8787" />
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button class="btn btn-primary btn-sm" type="submit" id="btn-cloud-sync">${icon('sync', 13)} Sync Now</button>
            <span id="cloud-sync-status" style="font-size:12px;color:var(--ink-secondary);"></span>
          </div>
        </form>

        <div class="form-stack" style="padding:14px;background:var(--surface-alt);border-radius:12px;border:1px solid var(--border);">
          <div class="kpi-label">Portable Account Sync Bundle</div>
          <p style="margin:0;font-size:12px;color:var(--ink-secondary);line-height:1.45;">
            Move or merge your entire account between phone APK and desktop browser without a server. Duplicates are skipped automatically.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm" id="btn-export-bundle">${icon('download', 13)} Export Sync Bundle</button>
            <button class="btn btn-sm" id="btn-import-bundle">${icon('upload', 13)} Merge Bundle</button>
            <input type="file" id="bundle-file-input" accept=".json" hidden />
          </div>
          <span id="bundle-status" style="font-size:12px;color:var(--ink-secondary);"></span>
        </div>
      </div>
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-head"><h2 class="card-title">Preferences</h2></div>
        <form class="form-stack" id="settings-form">
          <div class="field">
            <label>Display Name</label>
            <input class="input" name="display_name" value="${esc(s.display_name || user?.name || '')}" />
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

  root.querySelector('#btn-sign-out').addEventListener('click', () => {
    ctx.signOutAndShowLogin?.();
  });

  root.querySelector('#cloud-sync-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = new FormData(e.target).get('sync_endpoint').trim();
    const st = root.querySelector('#cloud-sync-status');
    const btn = root.querySelector('#btn-cloud-sync');
    if (user?.id) updateAccountMeta(user.id, { syncEndpoint: url });
    btn.disabled = true;
    st.textContent = 'Syncing…';
    try {
      const res = await api.syncWithCloud(url);
      st.textContent = `Synced! +${res.merged?.logsAdded || 0} logs pulled.`;
      toast('Account synced with server');
    } catch (err) {
      st.textContent = String(err.message || err);
      toast(String(err.message || err));
    } finally {
      btn.disabled = false;
    }
  });

  root.querySelector('#btn-export-bundle').addEventListener('click', async () => {
    await api.exportSyncBundle();
    toast('Downloaded sync bundle JSON');
  });

  const bInput = root.querySelector('#bundle-file-input');
  root.querySelector('#btn-import-bundle').addEventListener('click', () => bInput.click());
  bInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const st = root.querySelector('#bundle-status');
    try {
      const bundle = JSON.parse(await file.text());
      const res = await api.mergeSyncBundle(bundle);
      st.textContent = `Merged +${res.habitsAdded || 0} habits, +${res.logsAdded || 0} logs (${res.skipped || 0} dupes skipped).`;
      toast(st.textContent);
      renderSettings(root, ctx);
    } catch (err) {
      st.textContent = `Invalid bundle: ${err.message}`;
      toast(st.textContent);
    }
  });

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
    if (user?.id) updateAccountMeta(user.id, { name: fd.get('display_name') });
    ctx.updateAccountChip?.();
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
