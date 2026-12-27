// Client-side Natural-Language Phrase Parser (mirrors app/parser.py)
import { nowUtcIso, toLocalDateStr, toLocalIso } from './local-store.js';

const SPLIT_RE = /\s*(?:;|\band\b|&|,(?!\d))\s*/i;
const TAG_RE = /#([a-zA-Z0-9_-]+)/g;
const TIME_12H_RE = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i;
const TIME_24H_RE = /\bat\s+(\d{1,2}):(\d{2})\b/i;
const DAYS_AGO_RE = /\b(\d+)\s+days?\s+ago\b/i;
const WEEKDAY_RE = /\b(?:last|on)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/i;
const PACE_DURATION_RE = /\bin\s+(?:(\d+):)?(\d{1,2}):(\d{2})\b/i;
const HM_DURATION_RE = /(?:\bin\s+|\bfor\s+)?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes))?\b/i;
const IN_MIN_RE = /\b(?:in|for)\s+(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/i;
const CAL_RE = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:kcal|cal|cals|calories)\b/i;
const HR_RE = /\b(?:hr|avg\s*hr|heart\s*rate)\s*[:=]?\s*(\d{2,3})\s*(?:bpm)?\b|\b(\d{2,3})\s*bpm\b/i;
const RPE_RE = /\brpe\s*[:=]?\s*(\d+(?:\.\d+)?)\b/i;
const MOOD_NUM_RE = /\bmood\s*[:=]?\s*([1-5](?:\.\d+)?)\b/i;
const ENERGY_NUM_RE = /\benergy\s*[:=]?\s*([1-5](?:\.\d+)?)\b/i;
const ELEV_RE = /\b(\d+(?:\.\d+)?)\s*m\s*(?:elev|elevation|gain|climb)\b/i;
const NUM_UNIT_RE = /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(km|kms|kilometer|kilometers|mi|mile|miles|k|m|meter|meters|min|mins|minute|minutes|h|hr|hrs|hour|hours|ml|l|liter|liters|litre|litres|oz|glass|glasses|cup|cups|pages|page|pg|chapters|chapter|reps|rep|sets|set|steps|step|ms|times)?\b/gi;

const UNIT_ALIASES = {
  k: 'km', km: 'km', kms: 'km', kilometer: 'km', kilometers: 'km',
  mi: 'mi', mile: 'mi', miles: 'mi',
  m: 'min_or_m', meter: 'm', meters: 'm',
  min: 'min', mins: 'min', minute: 'min', minutes: 'min',
  h: 'hrs', hr: 'hrs', hrs: 'hrs', hour: 'hrs', hours: 'hrs',
  ml: 'ml', l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  oz: 'oz', glass: 'glasses', glasses: 'glasses', cup: 'cups', cups: 'cups',
  page: 'pages', pages: 'pages', pg: 'pages', chapter: 'chapters', chapters: 'chapters',
  rep: 'reps', reps: 'reps', set: 'sets', sets: 'sets', step: 'steps', steps: 'steps',
  ms: 'ms', time: 'times', times: 'times',
};

const MOOD_KEYWORDS = [
  ['amazing', 5, 5], ['fantastic', 5, 5], ['awesome', 5, 4.5], ['incredible', 5, 5], ['crushed it', 5, 5],
  ['energized', 4.5, 5], ['great', 4.5, 4.5], ['refreshed', 4.5, 4.5], ['strong', 4.5, 4.5],
  ['happy', 4.5, 4], ['focused', 4, 4.2], ['good', 4, 4], ['calm', 4.2, 3.6], ['solid', 4, 4],
  ['okay', 3, 3], ['fine', 3, 3], ['meh', 2.5, 2.5], ['sluggish', 2.3, 1.8],
  ['tired', 2.2, 1.8], ['exhausted', 2, 1.3], ['drained', 2, 1.5], ['sore', 2.8, 2.4],
  ['stressed', 2, 2.5], ['anxious', 2, 2.8], ['rough', 2, 2],
];

const WEEKDAY_MAP = { monday: 0, mon: 0, tuesday: 1, tue: 1, wednesday: 2, wed: 2, thursday: 3, thu: 3, friday: 4, fri: 4, saturday: 5, sat: 5, sunday: 6, sun: 6 };
const STOPWORDS = new Set(['i', 'my', 'the', 'a', 'an', 'for', 'in', 'at', 'on', 'to', 'of', 'with', 'today', 'yesterday', 'tonight', 'this', 'morning', 'afternoon', 'evening', 'night', 'feeling', 'felt', 'did', 'had', 'got', 'went', 'was', 'very', 'really', 'just', 'about', 'around', 'some', 'after', 'before', 'and', 'or']);
const PALETTE = ['#1F7A5C', '#3E5C8A', '#C85A32', '#7B61A6', '#B8860B', '#2578A6', '#5A8A62', '#A34F63'];

function convertValue(val, fromU, toU) {
  if (!toU || fromU === toU) return [val, fromU];
  const f = fromU.toLowerCase(), t = toU.toLowerCase();
  if (f === 'l' && t === 'ml') return [val * 1000, 'ml'];
  if (f === 'oz' && t === 'ml') return [Math.round(val * 29.5735), 'ml'];
  if (f === 'glasses' && t === 'ml') return [Math.round(val * 250), 'ml'];
  if (f === 'cups' && t === 'ml') return [Math.round(val * 240), 'ml'];
  if (f === 'ml' && t === 'l') return [Math.round((val / 1000) * 100) / 100, 'l'];
  if (f === 'mi' && t === 'km') return [Math.round(val * 1.60934 * 100) / 100, 'km'];
  if (f === 'km' && t === 'mi') return [Math.round(val * 0.621371 * 100) / 100, 'mi'];
  if (f === 'm' && t === 'km') return [Math.round((val / 1000) * 100) / 100, 'km'];
  if (f === 'hrs' && t === 'min') return [Math.round(val * 600) / 10, 'min'];
  if (f === 'min' && t === 'hrs') return [Math.round((val / 60) * 100) / 100, 'hrs'];
  if (f === 'chapters' && t === 'pages') return [Math.round(val * 18), 'pages'];
  return [val, fromU];
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchHabit(text, habits) {
  const lower = text.toLowerCase();
  const tokens = lower.match(/[a-z0-9]+/g) || [];
  const tokenSet = new Set(tokens);
  let best = null, bestScore = 0, matched = '';
  for (const h of habits) {
    const cands = [h.name.toLowerCase(), h.slug.replace(/_/g, ' '), ...(h.synonyms || []).map((s) => s.toLowerCase())];
    for (const c of cands) {
      if (!c) continue;
      let s = 0;
      if (c.includes(' ')) {
        if (lower.includes(c)) s = 0.96 + Math.min(0.03, c.length * 0.002);
      } else if (tokenSet.has(c)) {
        s = 0.93 + Math.min(0.04, c.length * 0.003);
      }
      if (s > bestScore) { bestScore = s; best = h; matched = c; }
    }
  }
  return bestScore >= 0.72 ? [best, bestScore, matched] : [null, 0, ''];
}

function suggestName(cleaned) {
  const words = (cleaned.match(/[a-zA-Z][a-zA-Z'-]*/g) || []).filter((w) => !STOPWORDS.has(w.toLowerCase()) && !UNIT_ALIASES[w.toLowerCase()]);
  if (!words.length) return 'Custom Activity';
  return words.slice(0, 3).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

function parseClause(clause, habits, baseDt) {
  const raw = clause.trim();
  if (!raw) return null;
  const tags = [...raw.matchAll(TAG_RE)].map((m) => `#${m[1].toLowerCase()}`);
  let work = raw.replace(TAG_RE, ' ');

  let mood = null, energy = null, rpe = null, calories = null, avg_hr = null, elevation_m = null;
  let m;
  if ((m = work.match(MOOD_NUM_RE))) { mood = Number(m[1]); work = work.replace(m[0], ' '); }
  if ((m = work.match(ENERGY_NUM_RE))) { energy = Number(m[1]); work = work.replace(m[0], ' '); }
  if ((m = work.match(RPE_RE))) { rpe = Math.max(1, Math.min(10, Number(m[1]))); work = work.replace(m[0], ' '); }
  if (mood === null) {
    const wl = work.toLowerCase();
    for (const [kw, mv, ev] of MOOD_KEYWORDS) {
      if (new RegExp(`\\b${escapeRe(kw)}\\b`).test(wl)) {
        mood = mv; if (energy === null) energy = ev;
        work = work.replace(new RegExp(`\\b(?:feeling\\s+)?${escapeRe(kw)}\\b`, 'ig'), ' ');
        break;
      }
    }
  }
  if ((m = work.match(CAL_RE))) { calories = Number(m[1].replace(/,/g, '')); work = work.replace(m[0], ' '); }
  if ((m = work.match(HR_RE))) { avg_hr = Number(m[1] || m[2]); work = work.replace(m[0], ' '); }
  if ((m = work.match(ELEV_RE))) { elevation_m = Number(m[1]); work = work.replace(m[0], ' '); }

  const dt = new Date(baseDt.getTime());
  if (/\byesterday\b/i.test(work)) { dt.setDate(dt.getDate() - 1); work = work.replace(/\byesterday\b/ig, ' '); }
  else if (/\btoday\b/i.test(work)) { work = work.replace(/\btoday\b/ig, ' '); }
  else if ((m = work.match(DAYS_AGO_RE))) { dt.setDate(dt.getDate() - Math.min(365, Number(m[1]))); work = work.replace(m[0], ' '); }
  else if ((m = work.match(WEEKDAY_RE))) {
    const curDow = (dt.getDay() + 6) % 7;
    let diff = (curDow - WEEKDAY_MAP[m[1].toLowerCase()] + 7) % 7;
    if (diff === 0) diff = 7;
    dt.setDate(dt.getDate() - diff);
    work = work.replace(m[0], ' ');
  }

  if ((m = work.match(TIME_12H_RE))) {
    let h = Number(m[1]); const min = Number(m[2] || 0); const ap = m[3].toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    dt.setHours(h, min, 0, 0);
    work = work.replace(m[0], ' ');
  } else if ((m = work.match(TIME_24H_RE))) {
    dt.setHours(Math.min(23, Number(m[1])), Math.min(59, Number(m[2])), 0, 0);
    work = work.replace(m[0], ' ');
  } else if (/\b(?:this\s+)?morning\b/i.test(work)) { dt.setHours(7, 30, 0, 0); work = work.replace(/\b(?:this\s+)?morning\b/ig, ' '); }
  else if (/\bafternoon\b/i.test(work)) { dt.setHours(14, 30, 0, 0); work = work.replace(/\bafternoon\b/ig, ' '); }
  else if (/\bevening\b/i.test(work)) { dt.setHours(19, 0, 0, 0); work = work.replace(/\bevening\b/ig, ' '); }
  else if (/\b(?:tonight|night)\b/i.test(work)) { dt.setHours(21, 15, 0, 0); work = work.replace(/\b(?:tonight|night)\b/ig, ' '); }

  const [habit, conf, matchedTerm] = matchHabit(work, habits);
  let duration_min = null;
  if ((m = work.match(PACE_DURATION_RE))) {
    duration_min = Math.round((Number(m[1] || 0) * 60 + Number(m[2]) + Number(m[3]) / 60) * 100) / 100;
    work = work.replace(m[0], ' ');
  } else if ((m = work.match(HM_DURATION_RE)) && !(habit && habit.slug === 'sleep')) {
    duration_min = Math.round((Number(m[1]) * 60 + Number(m[2] || 0)) * 10) / 10;
    work = work.replace(m[0], ' ');
  } else if ((m = work.match(IN_MIN_RE))) {
    duration_min = Number(m[1]);
    work = work.replace(m[0], ' ');
  }

  let value = null, unit = habit ? habit.unit : 'times', distance_km = null;
  if (habit && habit.slug === 'sleep' && (m = work.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(\d+)?\s*(?:m|min|mins|minute|minutes)?/i))) {
    value = Math.round((Number(m[1]) + Number(m[2] || 0) / 60) * 100) / 100;
    duration_min = Math.round(value * 600) / 10;
  }

  if (value === null) {
    if (/\bhalf\s+marathon\b/i.test(work)) { value = 21.1; unit = 'km'; distance_km = 21.1; }
    else if (/\bmarathon\b/i.test(work)) { value = 42.2; unit = 'km'; distance_km = 42.2; }
    else {
      const nums = [];
      for (const nm of work.matchAll(NUM_UNIT_RE)) {
        const n = Number(nm[1].replace(/,/g, ''));
        let u = UNIT_ALIASES[(nm[2] || '').toLowerCase()] || '';
        if (u === 'min_or_m') u = habit && ['km', 'mi'].includes(habit.unit) && n >= 100 ? 'm' : 'min';
        nums.push([n, u]);
      }
      if (nums.length) {
        let chosen = (habit && nums.find(([, u]) => u === habit.unit || (habit.unit === 'ml' && ['l', 'oz', 'glasses'].includes(u)) || (habit.unit === 'km' && ['mi', 'm'].includes(u)))) || nums.find(([, u]) => !!u) || nums[0];
        const [n, u] = chosen;
        if (u) [value, unit] = habit ? convertValue(n, u, habit.unit) : [n, u];
        else { value = n; unit = habit ? habit.unit : 'times'; }
        if (unit === 'km') distance_km = value;
        else if (unit === 'mi') distance_km = Math.round(value * 1.60934 * 100) / 100;
        else if (unit === 'min' && duration_min === null) duration_min = value;
      }
    }
  }

  if (value === null && duration_min !== null) {
    if (habit && habit.unit === 'hrs') { value = Math.round((duration_min / 60) * 100) / 100; unit = 'hrs'; }
    else { value = duration_min; unit = 'min'; }
  }
  if (value === null) {
    if (habit && habit.kind === 'avoidance') { value = 1; unit = habit.unit; }
    else if (habit) { value = habit.unit === 'times' ? 1 : habit.target_value; unit = habit.unit; }
    else { value = 1; unit = 'times'; }
  }
  if (habit && ['running', 'cycling', 'walking'].includes(habit.slug) && unit === 'km') distance_km = value;

  const pace_min_km = distance_km && distance_km > 0 && duration_min && duration_min > 0 ? Math.round((duration_min / distance_km) * 100) / 100 : null;
  const hrv_ms = habit && habit.slug === 'hrv' ? value : null;
  const hName = habit ? habit.name : suggestName(work);

  return {
    raw_phrase: raw,
    habit_id: habit ? habit.id : null,
    habit_slug: habit ? habit.slug : null,
    habit_name: hName,
    habit_color: habit ? habit.color : PALETTE[hName.length % PALETTE.length],
    habit_icon: habit ? habit.icon : 'sparkles',
    habit_category: habit ? habit.category : 'Custom',
    is_new_habit: !habit,
    confidence: habit ? conf : 0.45,
    matched_term: matchedTerm,
    value: Math.round(value * 100) / 100,
    unit,
    duration_min,
    distance_km,
    pace_min_km,
    calories,
    avg_hr,
    hrv_ms,
    elevation_m,
    rpe,
    mood,
    energy,
    tags,
    logged_at: toLocalIso(dt),
    logged_date: toLocalDateStr(dt),
  };
}

export function parsePhraseLocal(db, phrase) {
  const text = (phrase || '').trim();
  if (!text) return [];
  const habits = db.habits.filter((h) => !h.archived);
  const now = new Date();
  const todayStr = toLocalDateStr(now);
  let inheritedDt = null;
  const out = [];
  for (const part of text.split(SPLIT_RE).map((s) => s.trim()).filter(Boolean)) {
    const p = parseClause(part, habits, inheritedDt || now);
    if (p) {
      if (!inheritedDt && p.logged_date !== todayStr) inheritedDt = new Date(p.logged_at);
      out.push(p);
    }
  }
  return out;
}

export function ensureHabitLocal(db, parsed) {
  if (parsed.habit_id) return parsed.habit_id;
  const name = (parsed.habit_name || 'Custom Activity').trim();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'custom';
  const existing = db.habits.find((h) => h.slug === slug);
  if (existing) { existing.archived = 0; return existing.id; }
  const h = {
    id: db.seq.habit++,
    slug,
    name,
    category: parsed.habit_category || 'Custom',
    icon: parsed.habit_icon || 'sparkles',
    color: parsed.habit_color || '#5A8A62',
    unit: parsed.unit || 'times',
    target_value: Math.max(1, Number(parsed.value || 1)),
    target_period: 'daily',
    frequency_per_week: 5,
    kind: 'positive',
    synonyms: [...new Set([name.toLowerCase(), slug.replace(/_/g, ' ')])],
    archived: 0,
    created_at: nowUtcIso(),
  };
  db.habits.push(h);
  return h.id;
}

export function commitPhraseLocal(db, phrase, source = 'manual', external_id = null) {
  const items = parsePhraseLocal(db, phrase);
  const ts = nowUtcIso();
  const created = [];
  items.forEach((it, idx) => {
    const habit_id = ensureHabitLocal(db, it);
    const ext = external_id && items.length > 1 ? `${external_id}_${idx}` : external_id;
    const log = {
      id: db.seq.log++,
      habit_id,
      raw_phrase: it.raw_phrase,
      value: it.value,
      unit: it.unit,
      duration_min: it.duration_min,
      distance_km: it.distance_km,
      calories: it.calories,
      avg_hr: it.avg_hr,
      hrv_ms: it.hrv_ms,
      elevation_m: it.elevation_m,
      rpe: it.rpe,
      mood: it.mood,
      energy: it.energy,
      notes: '',
      tags: it.tags || [],
      logged_at: it.logged_at,
      logged_date: it.logged_date,
      source,
      external_id: ext,
      meta: { pace_min_km: it.pace_min_km, matched_term: it.matched_term },
      created_at: ts,
    };
    db.logs.push(log);
    created.push({ ...it, id: log.id, habit_id, source });
  });
  return created;
}
