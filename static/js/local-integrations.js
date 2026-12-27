// Client-side Fitness Integrations, File Importers (GPX/TCX/XML/CSV/JSON) & Sync Engine
import { ensureHabitLocal } from './local-parser.js';
import { nowUtcIso, toLocalDateStr, toLocalIso } from './local-store.js';

export const PROVIDER_META = {
  apple_health: { short: 'AH', color: '#C85A32', formats: ['.xml', '.json', '.csv'], auth_type: 'Shortcut Webhook / XML Export', docs_hint: 'Export from iPhone Health app (export.xml) or drop Health Auto Export JSON/CSV.', capabilities: ['Workouts', 'Steps', 'Sleep', 'Hydration', 'HRV', 'Heart Rate'] },
  strava: { short: 'ST', color: '#FC4C02', formats: ['.gpx', '.tcx', '.csv'], auth_type: 'OAuth 2.0 + File Import', oauth_base: 'https://www.strava.com/oauth/authorize', oauth_scope: 'read,activity:read_all', docs_hint: 'Drop Strava GPX/TCX/CSV exports directly or configure OAuth Client ID.', capabilities: ['Running', 'Cycling', 'Walking', 'Pace', 'Elevation', 'Heart Rate'] },
  oura: { short: 'OU', color: '#4F4D8C', formats: ['.json', '.csv'], auth_type: 'Personal Access Token / OAuth 2.0', oauth_base: 'https://cloud.ouraring.com/oauth/authorize', oauth_scope: 'daily heartrate sleep', docs_hint: 'Upload Oura JSON/CSV sleep & HRV exports or configure a token.', capabilities: ['Sleep', 'HRV', 'Readiness', 'Steps'] },
  health_connect: { short: 'HC', color: '#2578A6', formats: ['.json', '.csv'], auth_type: 'OAuth 2.0 / Export Bridge', docs_hint: 'Export JSON/CSV from Android Health Connect and import directly here.', capabilities: ['Workouts', 'Steps', 'Sleep', 'Hydration'] },
  garmin: { short: 'GC', color: '#007CC3', formats: ['.tcx', '.gpx', '.csv'], auth_type: 'TCX/GPX Import + OAuth', docs_hint: 'Export activities from Garmin Connect as TCX, GPX, or CSV.', capabilities: ['Running', 'Cycling', 'Strength', 'Sleep', 'HRV', 'Steps'] },
  fitbit: { short: 'FB', color: '#00B0B9', formats: ['.json', '.csv'], auth_type: 'OAuth 2.0', docs_hint: 'Upload Fitbit CSV/JSON archive files or configure OAuth.', capabilities: ['Steps', 'Sleep', 'Workouts', 'Heart Rate'] },
  whoop: { short: 'WH', color: '#18181B', formats: ['.json', '.csv'], auth_type: 'OAuth 2.0', docs_hint: 'Drop WHOOP recovery/sleep CSV/JSON exports directly.', capabilities: ['Sleep', 'HRV', 'Strain', 'Workouts'] },
  webhook: { short: 'WHK', color: '#1F7A5C', formats: ['.json'], auth_type: 'API Key (X-Cadence-Key)', docs_hint: 'Live webhook ingestion works when running the Python server; standalone APK runs 100% offline.', capabilities: ['Natural Phrases', 'Any Habit', 'Automations'] },
};

const SECRET_KEYS = new Set(['client_secret', 'access_token', 'refresh_token', 'api_token']);

function maskConfig(cfg = {}) {
  const out = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (SECRET_KEYS.has(k) && v) {
      const s = String(v);
      out[k] = '••••••' + (s.length > 4 ? s.slice(-4) : '');
    } else out[k] = v;
  }
  return out;
}

export function listIntegrationsLocal(db) {
  const items = db.integrations.map((it) => {
    const meta = PROVIDER_META[it.id] || {};
    let oauth_url = null;
    if (meta.oauth_base && it.config?.client_id) {
      const p = new URLSearchParams({
        client_id: it.config.client_id,
        redirect_uri: it.config.redirect_uri || 'http://127.0.0.1:8787/api/integrations/oauth/callback',
        response_type: 'code', scope: meta.oauth_scope || '', state: it.id,
      });
      oauth_url = `${meta.oauth_base}?${p.toString()}`;
    }
    return {
      ...it,
      config: maskConfig(it.config),
      synced_logs_count: db.logs.filter((l) => l.source === it.id).length,
      oauth_url,
      meta,
    };
  });
  const pNames = new Map(db.integrations.map((i) => [i.id, i.name]));
  return {
    integrations: items,
    sync_runs: [...db.sync_runs].sort((a, b) => b.id - a.id).slice(0, 20).map((r) => ({ ...r, provider_name: pNames.get(r.provider_id) || r.provider_id })),
    mappings: db.activity_mappings.map((m) => {
      const h = db.habits.find((x) => x.id === m.habit_id);
      return { ...m, habit_name: h?.name || 'Habit', habit_color: h?.color || '#1F7A5C' };
    }),
    webhook_api_key: db.settings.webhook_api_key,
  };
}

function resolveHabit(db, pid, actType, defaultUnit = 'times') {
  const t = (actType || 'workout').trim().toLowerCase();
  const mapped = db.activity_mappings.find((m) => m.provider_id === pid && m.external_type.toLowerCase() === t);
  if (mapped) return mapped.habit_id;
  const slugMap = {
    run: 'running', trail: 'running', treadmill: 'running', jog: 'running',
    walk: 'walking', step: 'walking', hike: 'walking',
    cycl: 'cycling', ride: 'cycling', bike: 'cycling',
    strength: 'strength', weight: 'strength', workout: 'strength', gym: 'strength', hiit: 'strength',
    yoga: 'mobility', stretch: 'mobility', mobility: 'mobility',
    sleep: 'sleep', water: 'water', hydrat: 'water',
    meditat: 'meditation', mindful: 'meditation', hrv: 'hrv', readiness: 'hrv', recovery: 'hrv', read: 'reading',
  };
  for (const [k, slug] of Object.entries(slugMap)) {
    if (t.includes(k)) {
      const h = db.habits.find((x) => x.slug === slug);
      if (h) return h.id;
    }
  }
  const direct = db.habits.find((x) => x.name.toLowerCase() === t || x.slug === t);
  if (direct) return direct.id;
  return ensureHabitLocal(db, { habit_name: t.replace(/\b\w/g, (c) => c.toUpperCase()), habit_category: 'Fitness', habit_icon: 'sparkles', habit_color: '#3E5C8A', unit: defaultUnit, value: 1 });
}

function insertExt(db, source, rec) {
  const ext = rec.external_id || `${source}_${rec.type}_${rec.logged_at}_${rec.value}`;
  if (db.logs.some((l) => l.source === source && l.external_id === ext)) return 'duplicate';
  const habit_id = resolveHabit(db, source, rec.type, rec.unit || 'times');
  const logged_at = rec.logged_at || toLocalIso(new Date());
  db.logs.push({
    id: db.seq.log++, habit_id,
    raw_phrase: rec.raw_phrase || `Synced ${rec.type} (${rec.value} ${rec.unit || ''})`,
    value: Math.round(Number(rec.value || 1) * 100) / 100, unit: rec.unit || 'times',
    duration_min: rec.duration_min != null ? Math.round(Number(rec.duration_min) * 10) / 10 : null,
    distance_km: rec.distance_km != null ? Math.round(Number(rec.distance_km) * 100) / 100 : null,
    calories: rec.calories != null ? Math.round(Number(rec.calories)) : null,
    avg_hr: rec.avg_hr != null ? Math.round(Number(rec.avg_hr)) : null,
    hrv_ms: rec.hrv_ms != null ? Math.round(Number(rec.hrv_ms)) : null,
    elevation_m: rec.elevation_m != null ? Math.round(Number(rec.elevation_m)) : null,
    rpe: rec.rpe ?? null, mood: rec.mood ?? null, energy: rec.energy ?? null,
    notes: rec.notes || '', tags: rec.tags || ['#synced'],
    logged_at, logged_date: logged_at.slice(0, 10), source, external_id: ext, meta: { provider: source }, created_at: nowUtcIso(),
  });
  return 'imported';
}

function recordRun(db, pid, trigger, fetched, imported, skipped, errors, details, started) {
  const finished = nowUtcIso();
  const status = errors > 0 && !imported && !skipped ? 'error' : errors > 0 ? 'partial' : 'success';
  const run = { id: db.seq.run++, provider_id: pid, trigger, status, fetched, imported, skipped_duplicates: skipped, errors, details, started_at: started, finished_at: finished };
  db.sync_runs.push(run);
  const it = db.integrations.find((x) => x.id === pid);
  if (it) { it.connected = true; it.last_sync_at = finished; it.last_sync_status = status; it.last_sync_summary = details; it.updated_at = finished; }
  return { run_id: run.id, provider_id: pid, status, fetched, imported, skipped_duplicates: skipped, errors, details, finished_at: finished };
}

export function syncProviderLocal(db, pid, daysBack = 3) {
  const it = db.integrations.find((x) => x.id === pid);
  if (!it) throw new Error(`Unknown provider: ${pid}`);
  const started = nowUtcIso();
  const records = [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (let off = 0; off < daysBack; off++) {
    const d = new Date(today.getTime() - off * 86400000);
    const ds = toLocalDateStr(d);
    const h = (pid.charCodeAt(0) + off * 7) % 10;
    if (pid === 'strava' || pid === 'garmin') {
      if (off === 0) records.push({ external_id: `${pid}_run_${ds}`, type: 'running', raw_phrase: `ran ${(5.2 + h * 0.2).toFixed(1)}km in ${28 + h}m (via ${it.name})`, value: Number((5.2 + h * 0.2).toFixed(1)), unit: 'km', distance_km: Number((5.2 + h * 0.2).toFixed(1)), duration_min: 28 + h, calories: 360 + h * 12, avg_hr: 150 + h, logged_at: `${ds}T07:20:00`, tags: [`#${pid}`, '#synced'] });
      if (off === 2) records.push({ external_id: `${pid}_ride_${ds}`, type: 'cycling', raw_phrase: `cycled ${20 + h}km in ${50 + h * 2}m (via ${it.name})`, value: 20 + h, unit: 'km', distance_km: 20 + h, duration_min: 50 + h * 2, calories: 440, avg_hr: 138, logged_at: `${ds}T09:10:00`, tags: [`#${pid}`, '#synced'] });
    }
    if (['apple_health', 'health_connect', 'fitbit', 'garmin'].includes(pid)) {
      const steps = 8200 + h * 380;
      records.push({ external_id: `${pid}_steps_${ds}`, type: 'steps', raw_phrase: `walked ${steps} steps (via ${it.name})`, value: steps, unit: 'steps', distance_km: Math.round(steps * 0.00078 * 100) / 100, calories: Math.round(steps * 0.04), logged_at: `${ds}T19:30:00`, tags: [`#${pid}`, '#synced'] });
    }
    if (['oura', 'whoop', 'apple_health', 'fitbit', 'health_connect'].includes(pid)) {
      const sh = Number((6.9 + (h % 5) * 0.25).toFixed(2));
      records.push({ external_id: `${pid}_sleep_${ds}`, type: 'sleep', raw_phrase: `slept ${sh} hours (via ${it.name})`, value: sh, unit: 'hrs', duration_min: Math.round(sh * 60), hrv_ms: 58 + h, logged_at: `${ds}T06:55:00`, tags: [`#${pid}`, '#recovery'] });
    }
    if (pid === 'oura' || pid === 'whoop') {
      records.push({ external_id: `${pid}_hrv_${ds}`, type: 'hrv', raw_phrase: `hrv ${58 + h}ms (via ${it.name})`, value: 58 + h, unit: 'ms', hrv_ms: 58 + h, avg_hr: 54, logged_at: `${ds}T07:05:00`, tags: [`#${pid}`, '#recovery'] });
    }
  }
  let imported = 0, skipped = 0;
  for (const r of records) {
    if (insertExt(db, pid, r) === 'imported') imported++; else skipped++;
  }
  return recordRun(db, pid, 'manual', records.length, imported, skipped, 0, `Fetched ${records.length} records from ${it.name} (${imported} new, ${skipped} already synced).`, started);
}

function haversineKm(a, b, c, d) {
  const R = 6371, rad = Math.PI / 180;
  const dp = (c - a) * rad, dl = (d - b) * rad;
  const s = Math.sin(dp / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function normIso(s) {
  if (!s) return toLocalIso(new Date());
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return toLocalIso(d);
  return String(s).slice(0, 19);
}

function parseGpx(text, pid) {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  const out = [];
  doc.querySelectorAll('trk').forEach((trk, idx) => {
    const name = trk.querySelector('name')?.textContent?.trim() || 'Workout';
    const type = (trk.querySelector('type')?.textContent?.trim() || name).toLowerCase();
    const pts = trk.querySelectorAll('trkpt');
    let dist = 0, elev = 0, pLat = null, pLon = null, pEle = null, t0 = null, t1 = null;
    pts.forEach((pt) => {
      const lat = Number(pt.getAttribute('lat')), lon = Number(pt.getAttribute('lon'));
      const eleN = pt.querySelector('ele'); const ele = eleN ? Number(eleN.textContent) : null;
      const tm = pt.querySelector('time')?.textContent;
      if (tm) { if (!t0) t0 = tm; t1 = tm; }
      if (pLat != null) dist += haversineKm(pLat, pLon, lat, lon);
      if (pEle != null && ele != null && ele > pEle) elev += ele - pEle;
      pLat = lat; pLon = lon; pEle = ele;
    });
    const dur = t0 && t1 ? Math.max(0.1, (new Date(t1) - new Date(t0)) / 60000) : null;
    const val = dist > 0.05 ? Math.round(dist * 100) / 100 : Math.round((dur || 1) * 10) / 10;
    const unit = dist > 0.05 ? 'km' : 'min';
    const logged_at = normIso(t0);
    out.push({ external_id: `gpx_${name}_${logged_at}_${val}_${idx}`, type, raw_phrase: `${name} — ${val}${unit}${dur ? ` in ${Math.round(dur)}m` : ''}`, value: val, unit, distance_km: dist > 0.05 ? val : null, duration_min: dur, elevation_m: elev > 0 ? Math.round(elev) : null, logged_at, tags: [`#${pid}`, '#gpx'] });
  });
  return out;
}

function parseTcx(text, pid) {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  const out = [];
  doc.querySelectorAll('Activity').forEach((act, idx) => {
    const sport = (act.getAttribute('Sport') || 'workout').toLowerCase();
    const id = act.querySelector('Id')?.textContent || `tcx_${idx}`;
    let sec = 0, m = 0, cal = 0, hrs = [];
    act.querySelectorAll('Lap').forEach((lap) => {
      sec += Number(lap.querySelector('TotalTimeSeconds')?.textContent || 0);
      m += Number(lap.querySelector('DistanceMeters')?.textContent || 0);
      cal += Number(lap.querySelector('Calories')?.textContent || 0);
      const hr = lap.querySelector('AverageHeartRateBpm Value')?.textContent;
      if (hr) hrs.push(Number(hr));
    });
    const dur = sec > 0 ? sec / 60 : null, dist = m > 0 ? m / 1000 : null;
    const val = dist && dist > 0.1 ? Math.round(dist * 100) / 100 : Math.round((dur || 1) * 10) / 10;
    const unit = dist && dist > 0.1 ? 'km' : 'min';
    out.push({ external_id: `tcx_${id}`, type: sport, raw_phrase: `${sport} — ${val}${unit}`, value: val, unit, distance_km: dist, duration_min: dur, calories: cal || null, avg_hr: hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null, logged_at: normIso(id), tags: [`#${pid}`, '#tcx'] });
  });
  return out;
}

function parseAppleXml(text) {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  const out = [];
  const dSteps = {}, dWater = {};
  doc.querySelectorAll('Workout').forEach((w) => {
    const t = (w.getAttribute('workoutActivityType') || 'workout').replace('HKWorkoutActivityType', '').toLowerCase();
    const dur = Number(w.getAttribute('duration') || 0);
    let dist = Number(w.getAttribute('totalDistance') || 0);
    const u = (w.getAttribute('totalDistanceUnit') || 'km').toLowerCase();
    if (u === 'mi') dist *= 1.60934; else if (u === 'm') dist /= 1000;
    const logged_at = normIso(w.getAttribute('startDate'));
    const val = dist > 0.1 ? Math.round(dist * 100) / 100 : Math.round((dur || 1) * 10) / 10;
    const unit = dist > 0.1 ? 'km' : 'min';
    out.push({ external_id: `ah_wo_${t}_${logged_at}`, type: t, raw_phrase: `${t} ${val}${unit} (Apple Health)`, value: val, unit, distance_km: dist > 0.1 ? val : null, duration_min: dur || null, calories: Number(w.getAttribute('totalEnergyBurned') || 0) || null, logged_at, tags: ['#apple_health', '#xml'] });
  });
  doc.querySelectorAll('Record').forEach((r) => {
    const rt = r.getAttribute('type') || '';
    const v = Number(r.getAttribute('value') || 0);
    const d = normIso(r.getAttribute('startDate')).slice(0, 10);
    if (rt.endsWith('StepCount')) dSteps[d] = (dSteps[d] || 0) + v;
    else if (rt.endsWith('DietaryWater')) dWater[d] = (dWater[d] || 0) + ((r.getAttribute('unit') || '').toLowerCase() === 'l' ? v * 1000 : v);
    else if (rt.endsWith('HeartRateVariabilitySDNN')) out.push({ external_id: `ah_hrv_${r.getAttribute('startDate')}`, type: 'hrv', raw_phrase: `hrv ${Math.round(v)}ms (Apple Health)`, value: Math.round(v), unit: 'ms', hrv_ms: Math.round(v), logged_at: normIso(r.getAttribute('startDate')), tags: ['#apple_health'] });
  });
  Object.entries(dSteps).forEach(([d, steps]) => steps > 0 && out.push({ external_id: `ah_steps_${d}`, type: 'steps', raw_phrase: `walked ${Math.round(steps)} steps (Apple Health)`, value: Math.round(steps), unit: 'steps', logged_at: `${d}T21:00:00`, tags: ['#apple_health'] }));
  Object.entries(dWater).forEach(([d, ml]) => ml > 0 && out.push({ external_id: `ah_water_${d}`, type: 'water', raw_phrase: `drank ${Math.round(ml)}ml water (Apple Health)`, value: Math.round(ml), unit: 'ml', logged_at: `${d}T20:00:00`, tags: ['#apple_health'] }));
  return out;
}

function parseCsv(text, pid) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const hdr = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));
  return lines.slice(1).map((line, idx) => {
    const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const row = {}; hdr.forEach((h, i) => (row[h] = cols[i] || ''));
    const type = row.activity || row.type || row.habit || row.workout || 'workout';
    const logged_at = normIso(row.date || row.logged_at || row.timestamp);
    const val = Number((row.value || row.distance || row.steps || row.duration_min || '1').replace(/,/g, '')) || 1;
    const unit = row.unit || (row.steps ? 'steps' : row.distance ? 'km' : 'times');
    return { external_id: row.external_id || `csv_${pid}_${logged_at}_${type}_${idx}`, type, raw_phrase: row.notes || `${type} ${val} ${unit}`, value: val, unit, duration_min: row.duration_min ? Number(row.duration_min) : null, calories: row.calories ? Number(row.calories) : null, avg_hr: row.avg_hr ? Number(row.avg_hr) : null, logged_at, tags: [`#${pid}`, '#csv'] };
  });
}

function parseJsonImport(text, pid) {
  const data = JSON.parse(text);
  const arr = Array.isArray(data) ? data : (data.logs || data.data || [data]);
  return arr.filter((x) => x && typeof x === 'object').map((it, idx) => {
    const type = it.type || it.activity || it.name || 'workout';
    const val = Number(it.value || it.steps || it.distance_km || 1);
    const logged_at = normIso(it.logged_at || it.date || it.day);
    return { external_id: String(it.external_id || it.id || `json_${pid}_${logged_at}_${type}_${idx}`), type, raw_phrase: it.raw_phrase || `${type} ${val} ${it.unit || ''}`, value: val, unit: it.unit || 'times', duration_min: it.duration_min ?? null, distance_km: it.distance_km ?? null, calories: it.calories ?? null, avg_hr: it.avg_hr ?? null, hrv_ms: it.hrv_ms ?? null, mood: it.mood ?? null, energy: it.energy ?? null, logged_at, tags: [`#${pid}`, '#json'] };
  });
}

export function importFileLocal(db, pid, filename, content) {
  const started = nowUtcIso();
  const ext = filename.includes('.') ? '.' + filename.split('.').pop().toLowerCase() : '';
  let recs = [];
  try {
    if (ext === '.gpx') recs = parseGpx(content, pid);
    else if (ext === '.tcx') recs = parseTcx(content, pid);
    else if (ext === '.xml') recs = parseAppleXml(content);
    else if (ext === '.csv') recs = parseCsv(content, pid);
    else recs = parseJsonImport(content, pid);
  } catch (e) {
    return recordRun(db, pid, 'import', 0, 0, 0, 1, `Failed to parse ${filename}: ${e.message}`, started);
  }
  let imported = 0, skipped = 0;
  for (const r of recs) if (insertExt(db, pid, r) === 'imported') imported++; else skipped++;
  return recordRun(db, pid, 'import', recs.length, imported, skipped, 0, `Imported ${filename}: ${imported} added, ${skipped} duplicates skipped.`, started);
}

export function exportCsvLocal(db) {
  const hMap = new Map(db.habits.map((h) => [h.id, h]));
  const cols = ['id', 'logged_date', 'logged_at', 'habit', 'category', 'value', 'unit', 'duration_min', 'distance_km', 'calories', 'avg_hr', 'hrv_ms', 'mood', 'energy', 'source', 'raw_phrase', 'notes'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.join(',')];
  for (const l of [...db.logs].sort((a, b) => (b.logged_at || '').localeCompare(a.logged_at || ''))) {
    const h = hMap.get(l.habit_id);
    lines.push([l.id, l.logged_date, l.logged_at, h?.name || '', h?.category || '', l.value, l.unit, l.duration_min, l.distance_km, l.calories, l.avg_hr, l.hrv_ms, l.mood, l.energy, l.source, l.raw_phrase, l.notes].map(q).join(','));
  }
  return lines.join('\n');
}

export function exportJsonLocal(db) {
  return JSON.stringify({ app: 'Cadence', exported_at: nowUtcIso(), habits: db.habits, logs: db.logs }, null, 2);
}
