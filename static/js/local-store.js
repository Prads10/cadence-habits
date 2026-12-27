// Standalone localStorage database (per-account isolated) & coherent 120-day demo dataset
import { getActiveSession, getStorageKeyForActiveSession } from './auth.js';

export function nowUtcIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function todayLocalDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function toLocalDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function toLocalIso(d) {
  return `${toLocalDateStr(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
}

export const DEFAULT_HABITS = [
  { slug: 'running', name: 'Running', category: 'Fitness', icon: 'run', color: '#1F7A5C', unit: 'km', target_value: 5.0, target_period: 'daily', frequency_per_week: 4, kind: 'positive', synonyms: ['run', 'ran', 'running', 'jog', 'jogged', 'jogging', 'sprint', 'treadmill', '5k', '10k'] },
  { slug: 'walking', name: 'Steps & Walking', category: 'Fitness', icon: 'walk', color: '#2E8B7A', unit: 'steps', target_value: 8000, target_period: 'daily', frequency_per_week: 7, kind: 'positive', synonyms: ['walk', 'walked', 'walking', 'steps', 'step', 'stroll', 'hike', 'hiked'] },
  { slug: 'strength', name: 'Strength Training', category: 'Fitness', icon: 'dumbbell', color: '#C85A32', unit: 'min', target_value: 45, target_period: 'daily', frequency_per_week: 3, kind: 'positive', synonyms: ['strength', 'gym', 'lift', 'lifted', 'lifting', 'weights', 'workout', 'pushups', 'pullups', 'squats', 'deadlift', 'training'] },
  { slug: 'cycling', name: 'Cycling', category: 'Fitness', icon: 'bike', color: '#3E5C8A', unit: 'km', target_value: 15, target_period: 'daily', frequency_per_week: 2, kind: 'positive', synonyms: ['cycle', 'cycled', 'cycling', 'bike', 'biked', 'biking', 'ride', 'rode', 'peloton', 'spin'] },
  { slug: 'sleep', name: 'Sleep', category: 'Recovery', icon: 'moon', color: '#4F4D8C', unit: 'hrs', target_value: 7.5, target_period: 'daily', frequency_per_week: 7, kind: 'metric', synonyms: ['sleep', 'slept', 'nap', 'napped', 'rest', 'bed'] },
  { slug: 'water', name: 'Hydration', category: 'Health', icon: 'drop', color: '#2578A6', unit: 'ml', target_value: 2500, target_period: 'daily', frequency_per_week: 7, kind: 'positive', synonyms: ['water', 'drank', 'drink', 'hydrate', 'hydrated', 'hydration', 'h2o', 'glass', 'glasses'] },
  { slug: 'meditation', name: 'Meditation', category: 'Mind', icon: 'lotus', color: '#7B61A6', unit: 'min', target_value: 15, target_period: 'daily', frequency_per_week: 6, kind: 'positive', synonyms: ['meditate', 'meditated', 'meditation', 'breathwork', 'breathe', 'mindfulness', 'calm'] },
  { slug: 'reading', name: 'Reading', category: 'Mind', icon: 'book', color: '#B8860B', unit: 'pages', target_value: 25, target_period: 'daily', frequency_per_week: 6, kind: 'positive', synonyms: ['read', 'reading', 'book', 'pages', 'page', 'chapter', 'chapters', 'audiobook'] },
  { slug: 'mobility', name: 'Yoga & Mobility', category: 'Recovery', icon: 'stretch', color: '#5A8A62', unit: 'min', target_value: 20, target_period: 'daily', frequency_per_week: 4, kind: 'positive', synonyms: ['yoga', 'stretch', 'stretched', 'stretching', 'mobility', 'foam roll', 'pilates'] },
  { slug: 'caffeine', name: 'Caffeine', category: 'Health', icon: 'cup', color: '#8C583A', unit: 'cups', target_value: 2, target_period: 'daily', frequency_per_week: 7, kind: 'metric', synonyms: ['coffee', 'caffeine', 'espresso', 'latte', 'matcha', 'tea', 'americano'] },
  { slug: 'no_sugar', name: 'No Added Sugar', category: 'Health', icon: 'shield', color: '#A34F63', unit: 'times', target_value: 1, target_period: 'daily', frequency_per_week: 6, kind: 'avoidance', synonyms: ['no sugar', 'sugar free', 'avoided sugar', 'skipped sugar', 'no sweets', 'no dessert'] },
  { slug: 'hrv', name: 'HRV / Recovery', category: 'Recovery', icon: 'heart', color: '#B34B4B', unit: 'ms', target_value: 60, target_period: 'daily', frequency_per_week: 7, kind: 'metric', synonyms: ['hrv', 'recovery', 'readiness', 'resting heart rate', 'rhr'] },
];

export const DEFAULT_INTEGRATIONS = [
  { id: 'apple_health', name: 'Apple Health', category: 'OS Health Hub', connected: true, mode: 'sandbox', rules: { sync_workouts: true, sync_steps: true, sync_sleep: true, sync_hydration: true, sync_hrv: true, min_duration_min: 5, auto_dedupe: true }, last_sync_summary: 'Synced steps, sleep, hydration & workouts via export/shortcut bridge.' },
  { id: 'strava', name: 'Strava', category: 'Endurance & GPS', connected: true, mode: 'sandbox', rules: { sync_workouts: true, sync_distance: true, sync_hr: true, min_duration_min: 10, auto_dedupe: true }, last_sync_summary: 'Synced runs and rides with pace, elevation & heart rate.' },
  { id: 'oura', name: 'Oura Ring', category: 'Wearable Recovery', connected: true, mode: 'sandbox', rules: { sync_sleep: true, sync_hrv: true, sync_steps: true, auto_dedupe: true }, last_sync_summary: 'Synced nightly sleep duration, HRV & readiness scores.' },
  { id: 'health_connect', name: 'Health Connect / Google Fit', category: 'OS Health Hub', connected: false, mode: 'sandbox', rules: { sync_workouts: true, sync_steps: true, sync_sleep: true, sync_hydration: true, auto_dedupe: true }, last_sync_summary: 'Ready to import JSON/CSV exports or connect OAuth webhook.' },
  { id: 'garmin', name: 'Garmin Connect', category: 'Wearable & GPS', connected: false, mode: 'sandbox', rules: { sync_workouts: true, sync_steps: true, sync_sleep: true, sync_hrv: true, min_duration_min: 5, auto_dedupe: true }, last_sync_summary: 'Supports TCX/GPX/CSV file imports and OAuth sync config.' },
  { id: 'fitbit', name: 'Fitbit', category: 'Wearable & Fitness', connected: false, mode: 'sandbox', rules: { sync_workouts: true, sync_steps: true, sync_sleep: true, auto_dedupe: true }, last_sync_summary: 'Supports Fitbit JSON/CSV export import & OAuth2 configuration.' },
  { id: 'whoop', name: 'WHOOP', category: 'Wearable Recovery', connected: false, mode: 'sandbox', rules: { sync_workouts: true, sync_sleep: true, sync_hrv: true, auto_dedupe: true }, last_sync_summary: 'Supports strain, recovery & sleep JSON/CSV imports and OAuth2.' },
  { id: 'webhook', name: 'Webhook & Shortcuts API', category: 'Developer / Automation', connected: true, mode: 'api', rules: { accept_natural_phrases: true, auto_create_habits: true, auto_dedupe: true }, last_sync_summary: 'Available when running the optional desktop sync server.' },
];

// Deterministic PRNG for realistic reproducible demo dataset
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng) {
  const u = Math.max(1e-7, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function randKey() {
  const arr = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(arr);
  return 'cad_' + Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

let memoryCache = null;
let memoryKey = null;

export function resetLocalDbCache() {
  memoryCache = null;
  memoryKey = null;
}

export function createEmptyDb() {
  const ts = nowUtcIso();
  return {
    seq: { habit: 1, log: 1, run: 1, map: 1 },
    settings: {
      display_name: 'Athlete',
      unit_system: 'metric',
      theme: 'light',
      demo_seeded: false,
      webhook_api_key: randKey(),
    },
    habits: DEFAULT_HABITS.map((h, i) => ({
      id: i + 1,
      ...h,
      archived: 0,
      created_at: ts,
    })),
    logs: [],
    integrations: DEFAULT_INTEGRATIONS.map((it) => ({
      ...it,
      config: {},
      last_sync_at: it.connected ? ts : null,
      last_sync_status: it.connected ? 'success' : null,
      updated_at: ts,
    })),
    sync_runs: [],
    activity_mappings: [],
  };
}

export function seedDemoIntoDb(db, days = 120) {
  const rng = mulberry32(42);
  const bySlug = new Map(db.habits.map((h) => [h.slug, h.id]));
  const existingExt = new Set(db.logs.filter((l) => l.external_id).map((l) => `${l.source}|${l.external_id}`));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const ts = nowUtcIso();
  let inserted = 0;
  let prevSleep = 7.4;
  let prevWorkout = false;

  const pushLog = (slug, raw_phrase, value, unit, dt, opts = {}) => {
    const habit_id = bySlug.get(slug);
    if (!habit_id) return;
    const source = opts.source || 'manual';
    const ext = opts.ext_id || null;
    if (ext && existingExt.has(`${source}|${ext}`)) return;
    if (ext) existingExt.add(`${source}|${ext}`);
    db.logs.push({
      id: db.seq.log++,
      habit_id,
      raw_phrase,
      value: Math.round(value * 100) / 100,
      unit,
      duration_min: opts.duration_min != null ? Math.round(opts.duration_min * 10) / 10 : null,
      distance_km: opts.distance_km != null ? Math.round(opts.distance_km * 100) / 100 : null,
      calories: opts.calories != null ? Math.round(opts.calories) : null,
      avg_hr: opts.avg_hr != null ? Math.round(opts.avg_hr) : null,
      hrv_ms: opts.hrv_ms != null ? Math.round(opts.hrv_ms) : null,
      elevation_m: opts.elevation_m != null ? Math.round(opts.elevation_m) : null,
      rpe: opts.rpe != null ? Math.round(opts.rpe * 10) / 10 : null,
      mood: opts.mood != null ? Math.round(opts.mood * 10) / 10 : null,
      energy: opts.energy != null ? Math.round(opts.energy * 10) / 10 : null,
      notes: '',
      tags: opts.tags || [],
      logged_at: toLocalIso(dt),
      logged_date: toLocalDateStr(dt),
      source,
      external_id: ext,
      meta: { demo: true },
      created_at: ts,
    });
    inserted++;
  };

  for (let offset = days - 1; offset >= 0; offset--) {
    const d = new Date(today.getTime() - offset * 86400000);
    const ds = toLocalDateStr(d);
    const progress = 1 - offset / Math.max(days, 1);
    const dow = (d.getDay() + 6) % 7; // Mon=0..Sun=6
    const isWeekend = dow >= 5;
    let moodBase = 3.2 + 0.55 * (prevSleep - 7.0) + (prevWorkout ? 0.25 : -0.05) + 0.25 * progress;
    if (dow === 4) moodBase -= 0.2;

    const caff = rng() < 0.22 ? 1 : rng() < 0.72 ? 2 : rng() < 0.5 ? 3 : 4;
    const caffHr = caff <= 2 ? 8 : 15;
    pushLog('caffeine', `had ${caff} ${caff === 1 ? 'cup' : 'cups'} coffee`, caff, 'cups', new Date(d.getFullYear(), d.getMonth(), d.getDate(), caffHr, 10 + Math.floor(rng() * 40)), { tags: [caffHr < 12 ? '#morning' : '#afternoon'] });

    let sleepHrs = 7.05 + 0.45 * progress + (isWeekend ? 0.35 : 0) + (prevWorkout ? 0.28 : 0) - 0.28 * Math.max(0, caff - 2) + gauss(rng) * 0.55;
    sleepHrs = Math.max(4.8, Math.min(9.4, Math.round(sleepHrs * 4) / 4));
    const hrvVal = Math.max(34, Math.min(92, 52 + 8.5 * (sleepHrs - 7.0) + 6.0 * progress + gauss(rng) * 5.5));
    const clamp5 = (v) => Math.max(1, Math.min(5, v));

    pushLog('sleep', `slept ${sleepHrs.toFixed(2)} hours`, sleepHrs, 'hrs', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 7, Math.floor(rng() * 35)), {
      source: offset % 3 !== 0 ? 'oura' : 'apple_health',
      ext_id: `demo_sleep_${ds}`,
      duration_min: sleepHrs * 60,
      hrv_ms: hrvVal,
      mood: clamp5(moodBase + gauss(rng) * 0.35),
      energy: clamp5(moodBase + 0.1 + gauss(rng) * 0.35),
    });
    pushLog('hrv', `hrv ${Math.round(hrvVal)}ms`, Math.round(hrvVal), 'ms', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 7, 15), {
      source: 'oura',
      ext_id: `demo_hrv_${ds}`,
      hrv_ms: hrvVal,
      avg_hr: 58 - 4 * progress - 0.12 * (hrvVal - 55) + gauss(rng) * 1.8,
    });

    const runProb = ([0, 2, 4, 6].includes(dow) ? 0.72 : 0.16) + 0.08 * (sleepHrs - 7.0) + 0.08 * progress;
    const didRun = offset > 0 && rng() < runProb;
    if (didRun) {
      const dist = Math.round((dow === 6 ? 7.5 + rng() * 4.5 + 1.5 * progress : 4.0 + rng() * 2.8 + 0.9 * progress) * 10) / 10;
      const pace = Math.max(4.55, 5.85 - 0.48 * progress - 0.08 * (sleepHrs - 7.0) + gauss(rng) * 0.18);
      const dur = dist * pace;
      const hr = isWeekend ? [7, 8, 9][Math.floor(rng() * 3)] : [6, 7, 17, 18][Math.floor(rng() * 4)];
      pushLog('running', `ran ${dist}km in ${Math.round(dur)}m`, dist, 'km', new Date(d.getFullYear(), d.getMonth(), d.getDate(), hr, 5 + Math.floor(rng() * 50)), {
        source: 'strava',
        ext_id: `demo_strava_run_${ds}`,
        duration_min: dur,
        distance_km: dist,
        calories: dist * 64 + (rng() * 40 - 15),
        avg_hr: 148 + (5.7 - pace) * 14 + gauss(rng) * 4,
        elevation_m: Math.max(10, dist * (5 + rng() * 17)),
        rpe: Math.max(4, Math.min(9.5, 6.2 + (dist - 5) * 0.35 + gauss(rng) * 0.6)),
        mood: clamp5(moodBase + 0.55 + gauss(rng) * 0.3),
        energy: clamp5(moodBase + 0.4 + gauss(rng) * 0.3),
        tags: ['#outdoor', '#cardio'],
      });
    }

    const strProb = ([1, 3, 5].includes(dow) ? 0.74 : 0.12) + 0.07 * (sleepHrs - 7.0);
    const didStr = offset > 0 && rng() < strProb;
    if (didStr) {
      const dur = Math.round(38 + rng() * 20 + 6 * progress);
      pushLog('strength', `strength workout ${dur}m`, dur, 'min', new Date(d.getFullYear(), d.getMonth(), d.getDate(), [7, 12, 18][Math.floor(rng() * 3)], Math.floor(rng() * 45)), {
        source: rng() < 0.6 ? 'manual' : 'apple_health',
        duration_min: dur,
        calories: dur * 6.8,
        avg_hr: 118 + rng() * 20,
        rpe: 6.5 + rng() * 2.3,
        mood: clamp5(moodBase + 0.45 + gauss(rng) * 0.3),
        energy: clamp5(moodBase + 0.3 + gauss(rng) * 0.3),
        tags: ['#gym'],
      });
    }

    if (dow === 5 && offset > 0 && rng() < 0.45) {
      const dist = Math.round((16 + rng() * 16 + 5 * progress) * 10) / 10;
      const dur = dist * (2.3 + rng() * 0.5);
      pushLog('cycling', `cycled ${dist}km in ${Math.round(dur)}m`, dist, 'km', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, Math.floor(rng() * 40)), {
        source: 'strava',
        ext_id: `demo_strava_ride_${ds}`,
        duration_min: dur,
        distance_km: dist,
        calories: dur * 8.5,
        avg_hr: 132 + rng() * 18,
        elevation_m: dist * (8 + rng() * 16),
        tags: ['#outdoor'],
      });
    }

    const steps = Math.max(2400, Math.round((5800 + (didRun ? 3400 : 0) + (didStr ? 1100 : 0) + 900 * progress + gauss(rng) * 1200) / 50) * 50);
    pushLog('walking', `walked ${steps} steps`, steps, 'steps', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 21, 5), {
      source: 'apple_health',
      ext_id: `demo_steps_${ds}`,
      distance_km: steps * 0.00078,
      calories: steps * 0.04,
    });

    if (offset === 0) {
      pushLog('water', 'drank 500ml water', 500, 'ml', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 8, 15), { tags: ['#morning'] });
      pushLog('water', 'drank 600ml water', 600, 'ml', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 40));
    } else {
      const totalW = Math.max(900, Math.min(3800, 1750 + (didRun || didStr ? 750 : 0) + 320 * progress + gauss(rng) * 320));
      const m1 = Math.round((totalW * 0.35) / 50) * 50;
      const m2 = Math.round((totalW * 0.4) / 50) * 50;
      const m3 = Math.max(250, Math.round((totalW - m1 - m2) / 50) * 50);
      pushLog('water', `drank ${m1}ml water`, m1, 'ml', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 8, 10 + Math.floor(rng() * 35)), { tags: ['#morning'] });
      pushLog('water', `drank ${m2}ml water`, m2, 'ml', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 13, Math.floor(rng() * 50)));
      if (rng() < 0.85) pushLog('water', `drank ${m3}ml water`, m3, 'ml', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 19, Math.floor(rng() * 50)));
    }

    const medProb = 0.56 + 0.18 * progress + (sleepHrs >= 7.2 ? 0.12 : -0.05);
    const didMed = offset === 0 ? true : rng() < medProb;
    if (didMed) {
      const mins = [10, 12, 15, 15, 20, 25][Math.floor(rng() * 6)];
      pushLog('meditation', `meditated ${mins} min`, mins, 'min', new Date(d.getFullYear(), d.getMonth(), d.getDate(), offset === 0 ? 7 : [7, 8, 21][Math.floor(rng() * 3)], 15 + Math.floor(rng() * 30)), {
        duration_min: mins,
        mood: clamp5(moodBase + 0.42 + gauss(rng) * 0.3),
        energy: clamp5(moodBase + 0.25 + gauss(rng) * 0.3),
        tags: ['#mindfulness'],
      });
    }

    const readProb = (didMed ? 0.72 : 0.36) + 0.1 * progress;
    if (offset > 0 && rng() < readProb) {
      const pages = [15, 20, 25, 30, 35, 40, 45][Math.floor(rng() * 7)];
      pushLog('reading', `read ${pages} pages`, pages, 'pages', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 21, 20 + Math.floor(rng() * 35)), { duration_min: Math.round(pages * 1.6), tags: ['#evening'] });
    }

    if (offset > 0 && rng() < (didRun || didStr ? 0.48 : 0.22)) {
      const mins = [15, 20, 25, 30][Math.floor(rng() * 4)];
      pushLog('mobility', `stretched ${mins} min`, mins, 'min', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 20, Math.floor(rng() * 40)), { duration_min: mins, tags: ['#recovery'] });
    }

    if (offset > 0 && rng() < 0.6 + 0.16 * progress - (isWeekend ? 0.14 : 0)) {
      pushLog('no_sugar', 'no added sugar today', 1, 'times', new Date(d.getFullYear(), d.getMonth(), d.getDate(), 21, 30));
    }

    prevSleep = sleepHrs;
    prevWorkout = didRun || didStr;
  }

  db.seq.habit = Math.max(db.seq.habit, ...db.habits.map((h) => h.id + 1), 1);
  if (db.sync_runs.length === 0) {
    [
      ['strava', 14, 14, 0, 'Initial backfill of runs and rides with GPS metrics.', 6],
      ['apple_health', 42, 39, 3, 'Imported daily steps, workouts, and sleep records.', 2],
      ['oura', 30, 30, 0, 'Imported nightly sleep duration and HRV recovery.', 1],
    ].forEach(([pid, fetched, imp, sk, msg, hAgo]) => {
      const t = new Date(Date.now() - hAgo * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      db.sync_runs.push({ id: db.seq.run++, provider_id: pid, trigger: 'scheduled', status: 'success', fetched, imported: imp, skipped_duplicates: sk, errors: 0, details: msg, started_at: t, finished_at: t });
      const intObj = db.integrations.find((x) => x.id === pid);
      if (intObj) { intObj.last_sync_at = t; intObj.last_sync_status = 'success'; }
    });
  }
  db.settings.demo_seeded = true;
  return inserted;
}

export function loadDb() {
  const key = getStorageKeyForActiveSession();
  if (memoryCache && memoryKey === key) return memoryCache;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      memoryCache = JSON.parse(raw);
      memoryKey = key;
      return memoryCache;
    }
  } catch {}
  const db = createEmptyDb();
  const sess = getActiveSession();
  // Guest/legacy keeps demo data on first launch; new accounts honor their checkbox
  const shouldSeed = !sess || sess.mode === 'guest' || sess.seedDemo === true;
  if (shouldSeed) seedDemoIntoDb(db, 120);
  memoryCache = db;
  memoryKey = key;
  saveDb(db);
  return db;
}

export function saveDb(db) {
  const key = getStorageKeyForActiveSession();
  memoryCache = db;
  memoryKey = key;
  try {
    localStorage.setItem(key, JSON.stringify(db));
  } catch (e) {
    console.warn('localStorage save warning:', e);
  }
}
