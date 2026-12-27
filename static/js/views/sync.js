// Sync & Integrations View — Real file importers (GPX/TCX/XML/CSV/JSON), OAuth config, webhooks & deduplicated sync
import { api } from '../api.js';
import { icon } from '../icons.js';
import { closeDrawer, downloadTextFile, esc, fmtRelTime, openDrawer, toast } from '../ui.js';

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Cadence Sample">
  <trk><name>Morning Canal Run</name><type>running</type><trkseg>
    <trkpt lat="37.7749" lon="-122.4194"><ele>14</ele><time>${new Date().toISOString().slice(0, 10)}T06:40:00Z</time></trkpt>
    <trkpt lat="37.7810" lon="-122.4110"><ele>22</ele><time>${new Date().toISOString().slice(0, 10)}T06:46:00Z</time></trkpt>
    <trkpt lat="37.7895" lon="-122.4040"><ele>35</ele><time>${new Date().toISOString().slice(0, 10)}T06:54:00Z</time></trkpt>
    <trkpt lat="37.7980" lon="-122.3980"><ele>28</ele><time>${new Date().toISOString().slice(0, 10)}T07:03:00Z</time></trkpt>
    <trkpt lat="37.8065" lon="-122.3920"><ele>18</ele><time>${new Date().toISOString().slice(0, 10)}T07:11:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

const SAMPLE_CSV = `date,activity,value,unit,duration_min,calories,avg_hr,notes
${new Date().toISOString().slice(0, 10)}T08:00:00,running,6.2,km,33,410,154,Easy negative split
${new Date().toISOString().slice(0, 10)}T07:00:00,sleep,7.8,hrs,468,,,Deep sleep 1h45m
${new Date().toISOString().slice(0, 10)}T20:00:00,steps,10450,steps,,418,,Walked home`;

function openProviderConfig(item, onSaved) {
  const body = openDrawer(`Configure ${item.name}`, `
    <div style="display:flex;align-items:center;gap:12px;">
      <div class="int-avatar" style="background:${esc(item.meta.color || '#1F7A5C')}">${esc(item.meta.short || item.name.slice(0, 2).toUpperCase())}</div>
      <div>
        <div style="font-weight:700;">${esc(item.name)}</div>
        <div style="font-size:12px;color:var(--ink-muted);">${esc(item.meta.auth_type || 'Connector')}</div>
      </div>
    </div>

    <p style="margin:0;font-size:12.5px;color:var(--ink-secondary);line-height:1.5;">${esc(item.meta.docs_hint || '')}</p>

    <form class="form-stack" id="int-cfg-form">
      <div class="field">
        <label>Connection mode</label>
        <select class="select" name="mode" style="width:100%;">
          <option value="sandbox" ${item.mode === 'sandbox' ? 'selected' : ''}>Sandbox Demo Feed (test sync immediately)</option>
          <option value="api" ${item.mode === 'api' ? 'selected' : ''}>Live OAuth / API Credentials</option>
          <option value="import_only" ${item.mode === 'import_only' ? 'selected' : ''}>File Import Only</option>
        </select>
      </div>

      ${item.id !== 'webhook' ? `
        <div class="field-row">
          <div class="field">
            <label>Client ID</label>
            <input class="input" name="client_id" value="${esc(item.config.client_id || '')}" placeholder="Optional OAuth Client ID" />
          </div>
          <div class="field">
            <label>Client Secret</label>
            <input class="input" name="client_secret" type="password" value="${esc(item.config.client_secret || '')}" placeholder="Stored locally in SQLite" />
          </div>
        </div>
        <div class="field">
          <label>Personal Access Token / OAuth Token</label>
          <input class="input" name="access_token" type="password" value="${esc(item.config.access_token || '')}" placeholder="Optional bearer token" />
        </div>` : ''}

      <div class="card" style="padding:12px 14px;background:var(--surface-alt);">
        <div class="kpi-label" style="margin-bottom:8px;">Sync Filters &amp; Rules</div>
        ${Object.entries(item.rules || {}).map(([k, v]) => {
          if (typeof v === 'boolean') {
            return `<label class="toggle-row" style="font-size:13px;cursor:pointer;">
              <span>${esc(k.replace(/_/g, ' '))}</span>
              <input type="checkbox" name="rule_${esc(k)}" ${v ? 'checked' : ''} />
            </label>`;
          }
          return `<div class="field" style="margin-top:6px;">
            <label>${esc(k.replace(/_/g, ' '))}</label>
            <input class="input" type="number" name="rule_${esc(k)}" value="${esc(v)}" />
          </div>`;
        }).join('')}
      </div>

      ${item.oauth_url ? `
        <a class="btn" href="${esc(item.oauth_url)}" target="_blank" rel="noopener">Open OAuth Authorization URL ↗</a>` : ''}

      <div style="display:flex;justify-content:space-between;gap:8px;padding-top:6px;">
        <button type="button" class="btn ${item.connected ? 'btn-danger' : ''}" id="int-toggle-conn">
          ${item.connected ? 'Disconnect' : 'Enable Connector'}
        </button>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="int-cancel">Close</button>
          <button type="submit" class="btn btn-primary">Save settings</button>
        </div>
      </div>
    </form>`);

  body.querySelector('#int-cancel').onclick = closeDrawer;
  body.querySelector('#int-toggle-conn').onclick = async () => {
    await api.updateIntegration(item.id, { connected: !item.connected });
    closeDrawer();
    toast(item.connected ? `Disconnected ${item.name}` : `Connected ${item.name}`);
    onSaved();
  };
  body.querySelector('#int-cfg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const config = {};
    if (item.id !== 'webhook') {
      config.client_id = fd.get('client_id') || '';
      config.client_secret = fd.get('client_secret') || '';
      config.access_token = fd.get('access_token') || '';
    }
    const rules = {};
    Object.entries(item.rules || {}).forEach(([k, v]) => {
      if (typeof v === 'boolean') rules[k] = fd.get(`rule_${k}`) === 'on';
      else rules[k] = Number(fd.get(`rule_${k}`) || 0);
    });
    await api.updateIntegration(item.id, { mode: fd.get('mode'), config, rules });
    closeDrawer();
    toast(`Saved ${item.name} settings`);
    onSaved();
  });
}

export async function renderSync(root) {
  const [data, habitsData] = await Promise.all([api.integrations(), api.habits()]);
  const { integrations, sync_runs, mappings, webhook_api_key } = data;
  const connectedCount = integrations.filter((i) => i.connected).length;
  const origin = window.location.origin;

  const curlSnippet = `curl -X POST ${origin}/api/webhooks/apple-health \\
  -H "Content-Type: application/json" \\
  -H "X-Cadence-Key: ${webhook_api_key}" \\
  -d '{"phrase": "ran 5km in 28m feeling great"}'`;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Sync &amp; Connected Apps</h1>
        <p class="page-subtitle">${connectedCount} active integrations · Automatic deduplication using external activity IDs · Real GPX, TCX, Apple Health XML, CSV &amp; JSON import</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" id="btn-sync-all">${icon('sync', 14)} Sync all connected</button>
      </div>
    </div>

    <!-- Provider Grid -->
    <section class="integration-grid">
      ${integrations.map((it) => `
        <div class="int-card ${it.connected ? 'connected' : ''}">
          <div class="int-head">
            <div class="int-avatar" style="background:${esc(it.meta.color || '#1F7A5C')}">${esc(it.meta.short || it.name.slice(0, 2).toUpperCase())}</div>
            <div>
              <div class="int-name">${esc(it.name)}</div>
              <div class="int-cat">${esc(it.category)} · ${esc(it.mode)}</div>
            </div>
            <div class="int-status">
              <span class="badge ${it.connected ? 'good' : ''}">${it.connected ? 'Connected' : 'Ready'}</span>
            </div>
          </div>
          <div class="int-desc">${esc(it.last_sync_summary || it.meta.docs_hint || '')}</div>
          <div class="int-caps">
            ${(it.meta.capabilities || []).map((c) => `<span class="preview-pill" style="font-size:10.5px;">${esc(c)}</span>`).join('')}
          </div>
          <div class="int-foot">
            <span class="int-meta tabular">${it.synced_logs_count} logs · ${esc(fmtRelTime(it.last_sync_at))}</span>
            <div style="display:flex;gap:6px;">
              ${it.id !== 'webhook' ? `<button class="btn btn-sm ${it.connected ? 'btn-primary' : ''}" data-sync-id="${esc(it.id)}">${icon('sync', 12)} Sync</button>` : ''}
              <button class="btn btn-sm" data-cfg-id="${esc(it.id)}">Configure</button>
            </div>
          </div>
        </div>`).join('')}
    </section>

    <!-- Real File Importer -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Import Fitness Exports Directly</h2>
          <p class="card-desc">Drag &amp; drop real Strava/Garmin <strong>.gpx / .tcx</strong>, Apple Health <strong>export.xml</strong>, or <strong>.csv / .json</strong> files</p>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <select class="select" id="import-provider" aria-label="Source provider">
            ${integrations.filter((i) => i.id !== 'webhook').map((i) => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('')}
          </select>
          <button class="btn btn-sm" id="btn-dl-gpx">${icon('download', 12)} Sample GPX</button>
          <button class="btn btn-sm" id="btn-dl-csv">${icon('download', 12)} Sample CSV</button>
        </div>
      </div>

      <div class="dropzone" id="import-dropzone">
        <div style="color:var(--accent);margin-bottom:6px;">${icon('upload', 26)}</div>
        <div class="dropzone-title">Drop a fitness export file here, or click to browse</div>
        <div class="dropzone-sub">Automatically extracts distance (Haversine GPS), elevation gain, pace, duration, calories, HR, sleep &amp; steps</div>
        <input type="file" id="import-file-input" accept=".gpx,.tcx,.xml,.csv,.json" hidden />
      </div>
      <div id="import-result" style="margin-top:12px;"></div>
    </section>

    <!-- Two column: Webhook API + Activity Mappings -->
    <div class="grid-2">
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Shortcuts &amp; Webhook Bridge</h2>
            <p class="card-desc">Log plain phrases straight from iOS Shortcuts, Zapier, or scripts</p>
          </div>
          <button class="btn btn-sm" id="btn-copy-curl">${icon('copy', 12)} Copy curl</button>
        </div>
        <pre class="code-block" id="curl-snippet">${esc(curlSnippet)}</pre>
        <div style="margin-top:10px;font-size:12px;color:var(--ink-secondary);">
          Supports both <code>{"phrase": "drank 500ml water"}</code> and structured <code>{"records": [...]}</code> wearable payloads.
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Custom Activity Mappings</h2>
            <p class="card-desc">Route external app workout names to specific Cadence habits</p>
          </div>
        </div>
        <form class="field-row" id="mapping-form" style="grid-template-columns:1fr 1fr 1fr auto;gap:8px;margin-bottom:12px;">
          <select class="select" name="provider_id">
            ${integrations.filter((i) => i.id !== 'webhook').map((i) => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('')}
          </select>
          <input class="input" name="external_type" placeholder="e.g. trail run" required />
          <select class="select" name="habit_id">
            ${habitsData.habits.map((h) => `<option value="${h.id}">${esc(h.name)}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" type="submit">Add</button>
        </form>
        <div class="log-list">
          ${mappings.map((m) => `
            <div class="log-row" style="padding:8px 0;">
              <div style="display:flex;align-items:center;gap:8px;font-size:12.5px;">
                <span class="badge">${esc(m.provider_id)}</span>
                <code>${esc(m.external_type)}</code>
                <span>→</span>
                <span class="preview-dot" style="background:${esc(m.habit_color)}"></span>
                <strong>${esc(m.habit_name)}</strong>
              </div>
              <button class="icon-btn" data-del-map="${m.id}" title="Remove">${icon('trash', 13)}</button>
            </div>`).join('') || `<div class="empty-state" style="padding:16px;">Default smart mapping is active. Add overrides anytime.</div>`}
        </div>
      </section>
    </div>

    <!-- Sync History Table -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Sync History &amp; Deduplication Log</h2>
          <p class="card-desc">Every API sync, file import, and webhook push is audited here</p>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Provider</th>
              <th>Trigger</th>
              <th>Status</th>
              <th>Fetched</th>
              <th>Imported</th>
              <th>Dupes Skipped</th>
              <th>When</th>
              <th>Summary</th>
            </tr>
          </thead>
          <tbody>
            ${sync_runs.map((r) => `
              <tr>
                <td><strong>${esc(r.provider_name)}</strong></td>
                <td><span class="badge">${esc(r.trigger)}</span></td>
                <td><span class="badge ${r.status === 'success' ? 'good' : (r.status === 'partial' ? 'warn' : 'bad')}">${esc(r.status)}</span></td>
                <td class="tabular">${r.fetched}</td>
                <td class="tabular"><strong>${r.imported}</strong></td>
                <td class="tabular">${r.skipped_duplicates}</td>
                <td class="tabular" style="white-space:nowrap;color:var(--ink-muted);">${esc(fmtRelTime(r.finished_at))}</td>
                <td style="font-size:12px;color:var(--ink-secondary);">${esc(r.details)}</td>
              </tr>`).join('') || `<tr><td colspan="8" class="empty-state">No sync runs yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `;

  // Sync single provider
  root.querySelectorAll('[data-sync-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.syncId;
      btn.disabled = true;
      btn.textContent = 'Syncing…';
      try {
        const res = await api.syncIntegration(id, 3);
        toast(res.details);
        renderSync(root);
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
      }
    });
  });

  // Sync all connected
  root.querySelector('#btn-sync-all').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const targets = integrations.filter((i) => i.connected && i.id !== 'webhook');
    let imported = 0, skipped = 0;
    for (const t of targets) {
      const r = await api.syncIntegration(t.id, 3);
      imported += r.imported || 0;
      skipped += r.skipped_duplicates || 0;
    }
    toast(`Synced ${targets.length} apps: ${imported} new, ${skipped} duplicates skipped.`);
    renderSync(root);
  });

  // Configure modal
  root.querySelectorAll('[data-cfg-id]').forEach((btn) => {
    const item = integrations.find((i) => i.id === btn.dataset.cfgId);
    btn.addEventListener('click', () => openProviderConfig(item, () => renderSync(root)));
  });

  // File importer
  const dz = root.querySelector('#import-dropzone');
  const fi = root.querySelector('#import-file-input');
  const out = root.querySelector('#import-result');
  const handleFile = async (file) => {
    if (!file) return;
    const providerId = root.querySelector('#import-provider').value;
    out.innerHTML = `<div class="badge">Importing ${esc(file.name)}…</div>`;
    try {
      const content = await file.text();
      const res = await api.importFile(providerId, file.name, content);
      out.innerHTML = `<div class="badge ${res.status === 'success' ? 'good' : 'warn'}" style="padding:8px 12px;font-size:12.5px;">${esc(res.details)}</div>`;
      toast(res.details);
      setTimeout(() => renderSync(root), 800);
    } catch (err) {
      out.innerHTML = `<div class="badge bad" style="padding:8px 12px;">${esc(err.message)}</div>`;
    }
  };

  dz.addEventListener('click', () => fi.click());
  fi.addEventListener('change', (e) => handleFile(e.target.files[0]));
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    handleFile(e.dataTransfer.files[0]);
  });

  root.querySelector('#btn-dl-gpx').onclick = () => downloadTextFile('sample-run.gpx', SAMPLE_GPX, 'application/gpx+xml');
  root.querySelector('#btn-dl-csv').onclick = () => downloadTextFile('sample-fitness.csv', SAMPLE_CSV, 'text/csv');

  root.querySelector('#btn-copy-curl').onclick = () => {
    navigator.clipboard?.writeText(curlSnippet);
    toast('Copied webhook curl command');
  };

  root.querySelector('#mapping-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api.saveMapping({
      provider_id: fd.get('provider_id'),
      external_type: fd.get('external_type'),
      habit_id: Number(fd.get('habit_id')),
    });
    toast('Mapping saved');
    renderSync(root);
  });

  root.querySelectorAll('[data-del-map]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api.deleteMapping(Number(btn.dataset.delMap));
      toast('Mapping removed');
      renderSync(root);
    });
  });
}
