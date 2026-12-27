// Dual-mode API client: automatically uses Python server when reachable,
// or falls back seamlessly to 100% offline local-backend.js (Capacitor APK / GitHub Pages / file://)
import { getActiveUser, mergeSyncBundle, pushPullCloudSync, updateAccountMeta } from './auth.js';
import { localBackend } from './local-backend.js';
import { downloadTextFile } from './ui.js';

let modePromise = null;

async function isServerMode() {
  if (window.__CADENCE_STANDALONE__ === true) return false;
  if (window.Capacitor?.isNativePlatform?.()) return false;
  if (location.protocol === 'file:') return false;
  if (location.hostname.endsWith('.github.io') || location.hostname.endsWith('.pages.dev') || location.hostname.endsWith('.netlify.app')) return false;
  if (!modePromise) {
    modePromise = fetch('/api/health', { cache: 'no-store' })
      .then((r) => r.ok)
      .catch(() => false);
  }
  return modePromise;
}

async function req(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data.error) msg = data.error;
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

async function route(serverFn, localFn) {
  if (await isServerMode()) return serverFn();
  return localFn();
}

export const api = {
  isStandalone: async () => !(await isServerMode()),
  today: (date) => route(
    () => req(`/api/today${date ? `?date=${encodeURIComponent(date)}` : ''}`),
    () => localBackend.today(date)
  ),
  parse: (phrase) => route(
    () => req(`/api/parse?phrase=${encodeURIComponent(phrase)}`),
    () => localBackend.parse(phrase)
  ),
  logPhrase: (phrase, source = 'manual') => route(
    () => req('/api/log', { method: 'POST', body: JSON.stringify({ phrase, source }) }),
    () => localBackend.logPhrase(phrase, source)
  ),
  updateLog: (id, patch) => route(
    () => req(`/api/logs/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    () => localBackend.updateLog(id, patch)
  ),
  deleteLog: (id) => route(
    () => req(`/api/logs/${id}`, { method: 'DELETE' }),
    () => localBackend.deleteLog(id)
  ),
  logs: (params = {}) => route(
    () => {
      const qs = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      });
      return req(`/api/logs?${qs.toString()}`);
    },
    () => localBackend.logs(params)
  ),
  habits: () => route(() => req('/api/habits'), () => localBackend.habits()),
  createHabit: (body) => route(
    () => req('/api/habits', { method: 'POST', body: JSON.stringify(body) }),
    () => localBackend.createHabit(body)
  ),
  updateHabit: (id, body) => route(
    () => req(`/api/habits/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    () => localBackend.updateHabit(id, body)
  ),
  deleteHabit: (id) => route(
    () => req(`/api/habits/${id}`, { method: 'DELETE' }),
    () => localBackend.deleteHabit(id)
  ),
  habitAnalytics: (id, days = 90) => route(
    () => req(`/api/habits/${id}/analytics?days=${days}`),
    () => localBackend.habitAnalytics(id, days)
  ),
  overview: (days = 30, habitId = '') => route(
    () => req(`/api/analytics/overview?days=${days}${habitId ? `&habit_id=${habitId}` : ''}`),
    () => localBackend.overview(days, habitId)
  ),
  correlations: (days = 90, lag = 0, a = '', b = '') => route(
    () => {
      const qs = new URLSearchParams({ days: String(days), lag: String(lag) });
      if (a && b) { qs.set('a', a); qs.set('b', b); }
      return req(`/api/analytics/correlations?${qs.toString()}`);
    },
    () => localBackend.correlations(days, lag, a, b)
  ),
  integrations: () => route(() => req('/api/integrations'), () => localBackend.integrations()),
  updateIntegration: (id, body) => route(
    () => req(`/api/integrations/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    () => localBackend.updateIntegration(id, body)
  ),
  syncIntegration: (id, daysBack = 3) => route(
    () => req(`/api/integrations/${id}/sync`, { method: 'POST', body: JSON.stringify({ days_back: daysBack }) }),
    () => localBackend.syncIntegration(id, daysBack)
  ),
  importFile: (providerId, filename, content) => route(
    () => req('/api/integrations/import', { method: 'POST', body: JSON.stringify({ provider_id: providerId, filename, content }) }),
    () => localBackend.importFile(providerId, filename, content)
  ),
  saveMapping: (body) => route(
    () => req('/api/integrations/mappings', { method: 'POST', body: JSON.stringify(body) }),
    () => localBackend.saveMapping(body)
  ),
  deleteMapping: (id) => route(
    () => req(`/api/integrations/mappings/${id}`, { method: 'DELETE' }),
    () => localBackend.deleteMapping(id)
  ),
  settings: () => route(() => req('/api/settings'), () => localBackend.settings()),
  updateSettings: (body) => route(
    () => req('/api/settings', { method: 'PATCH', body: JSON.stringify(body) }),
    () => localBackend.updateSettings(body)
  ),
  clearData: () => route(
    () => req('/api/settings/clear-data', { method: 'POST', body: '{}' }),
    () => localBackend.clearData()
  ),
  seedDemo: () => route(
    () => req('/api/settings/seed-demo', { method: 'POST', body: '{}' }),
    () => localBackend.seedDemo()
  ),
  exportCsv: async () => {
    if (await isServerMode()) { window.location.href = '/api/export/csv'; return; }
    downloadTextFile('cadence-logs.csv', localBackend.exportCsv(), 'text/csv;charset=utf-8');
  },
  exportJson: async () => {
    if (await isServerMode()) { window.location.href = '/api/export/json'; return; }
    downloadTextFile('cadence-backup.json', localBackend.exportJson(), 'application/json;charset=utf-8');
  },
  exportSyncBundle: async () => {
    if (await isServerMode()) {
      const r = await req('/api/cloud/export');
      downloadTextFile('cadence-sync-bundle.json', JSON.stringify(r, null, 2), 'application/json;charset=utf-8');
      return;
    }
    downloadTextFile('cadence-sync-bundle.json', localBackend.exportSyncBundle(), 'application/json;charset=utf-8');
  },
  mergeSyncBundle: async (bundle) => {
    if (await isServerMode()) {
      return req('/api/cloud/sync', { method: 'POST', body: JSON.stringify({ email: getActiveUser()?.email || 'desktop@local', bundle }) });
    }
    return localBackend.mergeSyncBundle(bundle);
  },
  syncWithCloud: async (endpoint) => {
    const user = getActiveUser();
    if (!user) throw new Error('Sign in first to sync across devices.');
    const localBundle = JSON.parse(localBackend.exportSyncBundle());
    const res = await pushPullCloudSync(endpoint, user, localBundle);
    let merged = { habitsAdded: 0, logsAdded: 0, skipped: 0 };
    if (res.bundle) merged = localBackend.mergeSyncBundle(res.bundle);
    updateAccountMeta(user.id, { syncEndpoint: endpoint, lastSyncedAt: new Date().toISOString() });
    return { ...res, merged };
  },
  resetLocalCache: () => localBackend.resetCache(),
};
