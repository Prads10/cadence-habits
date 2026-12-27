// Unified Local Backend Adapter — 100% offline SQLite-free mirror of server.py
import { buildSyncBundle, getActiveUser, mergeSyncBundle } from './auth.js';
import { getCorrelationsLocal, getHabitDetailLocal, getOverviewLocal, getTodayLocal } from './local-analytics.js';
import { exportCsvLocal, exportJsonLocal, importFileLocal, listIntegrationsLocal, syncProviderLocal } from './local-integrations.js';
import { commitPhraseLocal, parsePhraseLocal } from './local-parser.js';
import { loadDb, nowUtcIso, resetLocalDbCache, saveDb, seedDemoIntoDb } from './local-store.js';

export const localBackend = {
  today: (date) => getTodayLocal(loadDb(), date),
  parse: (phrase) => ({ items: parsePhraseLocal(loadDb(), phrase) }),
  logPhrase: (phrase, source = 'manual') => {
    const db = loadDb();
    const created = commitPhraseLocal(db, phrase, source);
    saveDb(db);
    return { created, count: created.length };
  },
  updateLog: (id, patch) => {
    const db = loadDb();
    const log = db.logs.find((l) => l.id === Number(id));
    if (log) Object.assign(log, patch);
    saveDb(db);
    return { ok: true, id };
  },
  deleteLog: (id) => {
    const db = loadDb();
    const idx = db.logs.findIndex((l) => l.id === Number(id));
    const deleted = idx >= 0 ? db.logs.splice(idx, 1)[0] : null;
    saveDb(db);
    return { ok: true, deleted };
  },
  logs: (params = {}) => {
    const db = loadDb();
    const hMap = new Map(db.habits.map((h) => [h.id, h]));
    const q = (params.q || '').toLowerCase();
    let list = db.logs.map((l) => {
      const h = hMap.get(l.habit_id);
      return { ...l, habit_name: h?.name || 'Habit', habit_color: h?.color || '#1F7A5C', habit_icon: h?.icon || 'sparkles', habit_category: h?.category || 'Custom', habit_slug: h?.slug || '' };
    });
    if (params.date) list = list.filter((l) => l.logged_date === params.date);
    if (params.habit_id) list = list.filter((l) => l.habit_id === Number(params.habit_id));
    if (params.source) list = list.filter((l) => l.source === params.source);
    if (q) list = list.filter((l) => `${l.raw_phrase} ${l.notes} ${l.habit_name}`.toLowerCase().includes(q));
    list.sort((a, b) => (b.logged_at || '').localeCompare(a.logged_at || '') || b.id - a.id);
    const offset = Number(params.offset || 0), limit = Number(params.limit || 100);
    return { total: list.length, logs: list.slice(offset, offset + limit) };
  },
  habits: () => {
    const db = loadDb();
    return {
      habits: db.habits.filter((h) => !h.archived).map((h) => ({ ...h, total_logs: db.logs.filter((l) => l.habit_id === h.id).length })),
    };
  },
  createHabit: (body) => {
    const db = loadDb();
    const name = String(body.name || '').trim();
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'habit';
    const syns = Array.isArray(body.synonyms) ? body.synonyms : String(body.synonyms || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const h = {
      id: db.seq.habit++, slug, name, category: body.category || 'Wellness', icon: body.icon || 'sparkles',
      color: body.color || '#1F7A5C', unit: body.unit || 'times', target_value: Number(body.target_value || 1),
      target_period: 'daily', frequency_per_week: 7, kind: body.kind || 'positive',
      synonyms: [...new Set([name.toLowerCase(), ...syns])], archived: 0, created_at: nowUtcIso(),
    };
    db.habits.push(h);
    saveDb(db);
    return { id: h.id, slug, name };
  },
  updateHabit: (id, body) => {
    const db = loadDb();
    const h = db.habits.find((x) => x.id === Number(id));
    if (h) {
      const copy = { ...body };
      if (typeof copy.synonyms === 'string') copy.synonyms = copy.synonyms.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      Object.assign(h, copy);
    }
    saveDb(db);
    return { ok: true, id };
  },
  deleteHabit: (id) => {
    const db = loadDb();
    const h = db.habits.find((x) => x.id === Number(id));
    if (h) h.archived = 1;
    saveDb(db);
    return { ok: true };
  },
  habitAnalytics: (id, days = 90) => getHabitDetailLocal(loadDb(), id, days),
  overview: (days = 30, habitId = '') => getOverviewLocal(loadDb(), days, habitId),
  correlations: (days = 90, lag = 0, a = '', b = '') => getCorrelationsLocal(loadDb(), days, lag, a, b),
  integrations: () => listIntegrationsLocal(loadDb()),
  updateIntegration: (id, body) => {
    const db = loadDb();
    const it = db.integrations.find((x) => x.id === id);
    if (!it) return null;
    if (body.connected != null) it.connected = Boolean(body.connected);
    if (body.mode) it.mode = body.mode;
    if (body.rules) it.rules = { ...it.rules, ...body.rules };
    if (body.config) {
      for (const [k, v] of Object.entries(body.config)) {
        if (typeof v === 'string' && v.startsWith('••••')) continue;
        it.config[k] = v;
      }
    }
    it.updated_at = nowUtcIso();
    saveDb(db);
    return it;
  },
  syncIntegration: (id, daysBack = 3) => {
    const db = loadDb();
    const res = syncProviderLocal(db, id, daysBack);
    saveDb(db);
    return res;
  },
  importFile: (pid, filename, content) => {
    const db = loadDb();
    const res = importFileLocal(db, pid, filename, content);
    saveDb(db);
    return res;
  },
  saveMapping: (body) => {
    const db = loadDb();
    const idx = db.activity_mappings.findIndex((m) => m.provider_id === body.provider_id && m.external_type === String(body.external_type).toLowerCase());
    const rec = { id: db.seq.map++, provider_id: body.provider_id, external_type: String(body.external_type).toLowerCase(), habit_id: Number(body.habit_id) };
    if (idx >= 0) db.activity_mappings[idx] = { ...db.activity_mappings[idx], habit_id: rec.habit_id };
    else db.activity_mappings.push(rec);
    saveDb(db);
    return { ok: true };
  },
  deleteMapping: (id) => {
    const db = loadDb();
    db.activity_mappings = db.activity_mappings.filter((m) => m.id !== Number(id));
    saveDb(db);
    return { ok: true };
  },
  settings: () => {
    const db = loadDb();
    return { ...db.settings, log_count: db.logs.length, habit_count: db.habits.filter((h) => !h.archived).length };
  },
  updateSettings: (body) => {
    const db = loadDb();
    Object.assign(db.settings, body);
    saveDb(db);
    return { ok: true };
  },
  clearData: () => {
    const db = loadDb();
    db.logs = [];
    db.sync_runs = [];
    db.settings.demo_seeded = false;
    saveDb(db);
    return { ok: true };
  },
  seedDemo: () => {
    const db = loadDb();
    const inserted = seedDemoIntoDb(db, 120);
    saveDb(db);
    return { ok: true, inserted };
  },
  exportCsv: () => exportCsvLocal(loadDb()),
  exportJson: () => exportJsonLocal(loadDb()),
  exportSyncBundle: () => JSON.stringify(buildSyncBundle(loadDb(), getActiveUser()), null, 2),
  mergeSyncBundle: (bundle) => {
    const db = loadDb();
    const res = mergeSyncBundle(db, bundle);
    saveDb(db);
    return res;
  },
  resetCache: () => resetLocalDbCache(),
};
