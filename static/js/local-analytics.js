// Client-side Deep Analytics Engine (mirrors app/analytics.py)
import { toLocalDateStr, todayLocalDate } from './local-store.js';

function mean(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

function rollingAvg(values, win) {
  const out = [];
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += values[i];
    if (i >= win) {
      acc -= values[i - win];
      out.push(Math.round((acc / win) * 10) / 10);
    } else {
      out.push(Math.round((acc / (i + 1)) * 10) / 10);
    }
  }
  return out;
}

function fmtPace(p) {
  let m = Math.floor(p);
  let s = Math.round((p - m) * 60);
  if (s === 60) { m++; s = 0; }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function safePearson(xs, ys) {
  const n = xs.length;
  if (n < 6) return [null, n];
  const mx = mean(xs), my = mean(ys);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx, b = ys[i] - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  if (dx <= 1e-12 || dy <= 1e-12) return [null, n];
  return [Math.round((num / Math.sqrt(dx * dy)) * 1000) / 1000, n];
}

function addDays(dateStr, delta) {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + delta);
  return toLocalDateStr(d);
}

function computeStreaks(dateSet, todayStr) {
  if (!dateSet || !dateSet.size) return [0, 0];
  const sorted = [...dateSet].sort();
  let longest = 1, run = 1;
  for (let i = 1; i < sorted.length; i++) {
    const diff = Math.round((new Date(`${sorted[i]}T12:00:00`) - new Date(`${sorted[i - 1]}T12:00:00`)) / 86400000);
    if (diff === 1) { run++; if (run > longest) longest = run; }
    else run = 1;
  }
  let cur = 0;
  let cursor = dateSet.has(todayStr) ? todayStr : addDays(todayStr, -1);
  while (dateSet.has(cursor)) { cur++; cursor = addDays(cursor, -1); }
  return [cur, longest];
}

export function getTodayLocal(db, targetDate = null) {
  const dStr = targetDate || todayLocalDate();
  const habits = db.habits.filter((h) => !h.archived);
  const hMap = new Map(habits.map((h) => [h.id, h]));
  const logsToday = db.logs
    .filter((l) => l.logged_date === dStr && hMap.has(l.habit_id))
    .sort((a, b) => (b.logged_at || '').localeCompare(a.logged_at || '') || b.id - a.id);

  const totals = new Map();
  const logsList = logsToday.map((r) => {
    const h = hMap.get(r.habit_id);
    totals.set(r.habit_id, (totals.get(r.habit_id) || 0) + Number(r.value));
    const pace = r.meta?.pace_min_km ?? (r.distance_km && r.duration_min && r.distance_km > 0 ? r.duration_min / r.distance_km : null);
    return {
      ...r,
      habit_name: h.name, habit_slug: h.slug, habit_color: h.color, habit_icon: h.icon, habit_category: h.category,
      pace_formatted: pace ? `${fmtPace(pace)}/km` : null,
    };
  });

  const datesByHabit = new Map();
  for (const l of db.logs) {
    if (!datesByHabit.has(l.habit_id)) datesByHabit.set(l.habit_id, new Set());
    datesByHabit.get(l.habit_id).add(l.logged_date);
  }

  let completed = 0;
  const habitProgress = habits.map((h) => {
    const val = Math.round((totals.get(h.id) || 0) * 100) / 100;
    const t = Number(h.target_value || 1);
    const done = h.kind === 'metric' ? val > 0 : h.kind === 'avoidance' ? val >= 1 : val >= t;
    const pct = h.kind === 'avoidance' ? (done ? 100 : 0) : Math.min(100, Math.round((val / Math.max(t, 1e-6)) * 100));
    if (done) completed++;
    const [curStreak, longestStreak] = computeStreaks(datesByHabit.get(h.id), dStr);
    return {
      id: h.id, slug: h.slug, name: h.name, category: h.category, icon: h.icon, color: h.color, unit: h.unit, kind: h.kind,
      target_value: t, today_value: val, progress_pct: pct, completed: done, current_streak: curStreak, longest_streak: longestStreak, synonyms: h.synonyms || [],
    };
  });

  return {
    date: dStr,
    completed_count: completed,
    total_habits: habits.length,
    completion_pct: habits.length ? Math.round((completed / habits.length) * 100) : 0,
    logs_count: logsList.length,
    logs: logsList,
    habits: habitProgress,
    connected_integrations: db.integrations.filter((i) => i.connected).map(({ id, name, connected, last_sync_at, last_sync_status }) => ({ id, name, connected, last_sync_at, last_sync_status })),
  };
}

function buildDailyMatrix(db, days) {
  const today = todayLocalDate();
  const start = addDays(today, -(days - 1));
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const habits = db.habits.filter((h) => !h.archived);
  const metrics = habits.map((h) => ({ key: `h:${h.id}`, habit_id: h.id, slug: h.slug, label: h.name, color: h.color, unit: h.unit }));
  metrics.push({ key: 'mood', habit_id: null, slug: 'mood', label: 'Mood', color: '#B8860B', unit: '/5' });
  metrics.push({ key: 'energy', habit_id: null, slug: 'energy', label: 'Energy', color: '#C85A32', unit: '/5' });

  const matrix = {};
  const moodL = {}, energyL = {};
  for (const r of db.logs) {
    if (r.logged_date < start) continue;
    const k = `h:${r.habit_id}`;
    (matrix[k] ||= {})[r.logged_date] = (matrix[k][r.logged_date] || 0) + Number(r.value);
    if (r.mood != null) (moodL[r.logged_date] ||= []).push(Number(r.mood));
    if (r.energy != null) (energyL[r.logged_date] ||= []).push(Number(r.energy));
  }
  matrix.mood = {};
  matrix.energy = {};
  Object.entries(moodL).forEach(([d, arr]) => (matrix.mood[d] = mean(arr)));
  Object.entries(energyL).forEach(([d, arr]) => (matrix.energy[d] = mean(arr)));
  return { dates, metrics, matrix };
}

export function getCorrelationsLocal(db, days = 90, lag = 0, pairA = '', pairB = '') {
  days = Math.max(14, Math.min(365, Number(days) || 90));
  lag = Number(lag) >= 1 ? 1 : 0;
  const { dates, metrics, matrix } = buildDailyMatrix(db, days);
  const nM = metrics.length;
  const corrGrid = Array.from({ length: nM }, () => Array(nM).fill(null));
  const sampGrid = Array.from({ length: nM }, () => Array(nM).fill(0));
  const topPairs = [];

  const getSeries = (m, ds) => ds.map((d) => {
    const map = matrix[m.key] || {};
    if (m.key === 'mood' || m.key === 'energy' || m.slug === 'sleep' || m.slug === 'hrv') return d in map ? map[d] : null;
    return map[d] ?? 0;
  });

  for (let i = 0; i < nM; i++) {
    for (let j = 0; j < nM; j++) {
      if (i === j && lag === 0) { corrGrid[i][j] = 1; sampGrid[i][j] = days; continue; }
      const dx = lag ? dates.slice(0, dates.length - lag) : dates;
      const dy = lag ? dates.slice(lag) : dates;
      const sx = getSeries(metrics[i], dx);
      const sy = getSeries(metrics[j], dy);
      const xs = [], ys = [];
      for (let k = 0; k < sx.length; k++) {
        if (sx[k] != null && sy[k] != null) { xs.push(sx[k]); ys.push(sy[k]); }
      }
      const [r, n] = safePearson(xs, ys);
      corrGrid[i][j] = r; sampGrid[i][j] = n;
      if (r != null && i !== j && (lag === 1 || i < j) && Math.abs(r) >= 0.18) {
        topPairs.push({
          key_a: metrics[i].key, label_a: metrics[i].label, unit_a: metrics[i].unit,
          key_b: metrics[j].key, label_b: metrics[j].label, unit_b: metrics[j].unit,
          r, n, lag, direction: r > 0 ? 'positive' : 'negative',
          summary: `Higher ${metrics[i].label} tends to ${r > 0 ? 'raise' : 'lower'} ${lag ? 'next-day ' : ''}${metrics[j].label} (r=${r >= 0 ? '+' : ''}${r.toFixed(2)}, n=${n}d).`,
        });
      }
    }
  }
  topPairs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));

  let scatter = null;
  if (pairA && pairB) {
    const ma = metrics.find((m) => m.key === pairA);
    const mb = metrics.find((m) => m.key === pairB);
    if (ma && mb) {
      const dx = lag ? dates.slice(0, dates.length - lag) : dates;
      const dy = lag ? dates.slice(lag) : dates;
      const sx = getSeries(ma, dx), sy = getSeries(mb, dy);
      const pts = [], xs = [], ys = [];
      for (let k = 0; k < dx.length; k++) {
        if (sx[k] != null && sy[k] != null) {
          pts.push({ date: dx[k], x: Math.round(sx[k] * 100) / 100, y: Math.round(sy[k] * 100) / 100 });
          xs.push(sx[k]); ys.push(sy[k]);
        }
      }
      const [r, n] = safePearson(xs, ys);
      scatter = { a: ma, b: mb, r, n, lag, points: pts };
    }
  }
  return { days, lag, metrics, matrix: corrGrid, samples: sampGrid, top_pairs: topPairs.slice(0, 12), scatter };
}

export function getOverviewLocal(db, days = 30, habitId = '') {
  days = Math.max(7, Math.min(730, Number(days) || 30));
  const hidFilter = habitId ? Number(habitId) : null;
  const today = todayLocalDate();
  const startIso = addDays(today, -(days - 1));
  const priorStartIso = addDays(startIso, -days);
  const heatStartIso = addDays(today, -364);
  const queryStart = priorStartIso < heatStartIso ? priorStartIso : heatStartIso;

  const habits = db.habits.filter((h) => !h.archived);
  const hMap = new Map(habits.map((h) => [h.id, h]));
  const activeCount = Math.max(1, habits.length);

  const dailySet = {}, dailyCnt = {}, dailyDur = {}, dailyDist = {}, dailyCal = {}, dailyVal = {}, dailyMood = {}, dailyEnergy = {};
  const byHabitDates = new Map(), byHabitVals = new Map();
  const srcCounts = {}, catCounts = {};
  const rhythm = Array.from({ length: 7 }, () => Array(8).fill(0));
  let rhythmTotal = 0, priorLogs = 0;

  for (const r of db.logs) {
    if (r.logged_date < queryStart || !hMap.has(r.habit_id)) continue;
    if (hidFilter && r.habit_id !== hidFilter) continue;
    const d = r.logged_date;
    const h = hMap.get(r.habit_id);
    if (!byHabitDates.has(r.habit_id)) byHabitDates.set(r.habit_id, new Set());
    byHabitDates.get(r.habit_id).add(d);
    if (!byHabitVals.has(r.habit_id)) byHabitVals.set(r.habit_id, {});
    byHabitVals.get(r.habit_id)[d] = (byHabitVals.get(r.habit_id)[d] || 0) + Number(r.value);

    (dailySet[d] ||= new Set()).add(r.habit_id);
    dailyCnt[d] = (dailyCnt[d] || 0) + 1;
    dailyDur[d] = (dailyDur[d] || 0) + (Number(r.duration_min) || 0);
    dailyDist[d] = (dailyDist[d] || 0) + (Number(r.distance_km) || 0);
    dailyCal[d] = (dailyCal[d] || 0) + (Number(r.calories) || 0);
    dailyVal[d] = (dailyVal[d] || 0) + Number(r.value);
    if (r.mood != null) (dailyMood[d] ||= []).push(Number(r.mood));
    if (r.energy != null) (dailyEnergy[d] ||= []).push(Number(r.energy));

    if (d >= startIso) {
      srcCounts[r.source] = (srcCounts[r.source] || 0) + 1;
      catCounts[h.category] = (catCounts[h.category] || 0) + 1;
      const dt = new Date(r.logged_at);
      if (!Number.isNaN(dt.getTime())) {
        rhythm[(dt.getDay() + 6) % 7][Math.floor(dt.getHours() / 3)]++;
        rhythmTotal++;
      }
    } else if (d >= priorStartIso) {
      priorLogs++;
    }
  }

  const denom = hidFilter ? 1 : activeCount;
  const trendDates = [], trendScores = [], trendVals = [], trendMood = [], trendEnergy = [];
  const dowScores = Array.from({ length: 7 }, () => []);
  let winLogs = 0, winDur = 0, winDist = 0, winCal = 0;

  for (let i = 0; i < days; i++) {
    const d = addDays(startIso, i);
    trendDates.push(d);
    const pct = Math.min(100, Math.round((((dailySet[d]?.size || 0) / denom) * 100) * 10) / 10);
    trendScores.push(pct);
    trendVals.push(Math.round((dailyVal[d] || 0) * 100) / 100);
    trendMood.push(dailyMood[d] ? Math.round(mean(dailyMood[d]) * 100) / 100 : null);
    trendEnergy.push(dailyEnergy[d] ? Math.round(mean(dailyEnergy[d]) * 100) / 100 : null);
    winLogs += dailyCnt[d] || 0;
    winDur += dailyDur[d] || 0;
    winDist += dailyDist[d] || 0;
    winCal += dailyCal[d] || 0;
    dowScores[(new Date(`${d}T12:00:00`).getDay() + 6) % 7].push(pct);
  }

  let priorSum = 0;
  for (let i = 0; i < days; i++) {
    const d = addDays(priorStartIso, i);
    priorSum += Math.min(100, ((dailySet[d]?.size || 0) / denom) * 100);
  }
  const curAvg = mean(trendScores);
  const deltaPct = Math.round((curAvg - priorSum / days) * 10) / 10;
  const activeDays = trendScores.filter((s) => s > 0).length;
  const score = Math.max(0, Math.min(100, Math.round(0.55 * curAvg + 0.25 * ((activeDays / days) * 100) + 0.2 * mean(trendScores.slice(-7)))));

  const heatmap = [];
  for (let i = 0; i < 365; i++) {
    const d = addDays(heatStartIso, i);
    const done = hidFilter ? ((dailyCnt[d] || 0) > 0 ? 1 : 0) : (dailySet[d]?.size || 0);
    const pct = Math.min(100, Math.round((done / denom) * 100));
    const level = pct === 0 ? 0 : pct < 35 ? 1 : pct < 60 ? 2 : pct < 85 ? 3 : 4;
    heatmap.push({ date: d, count: dailyCnt[d] || 0, habits_done: done, pct, value: dailyVal[d] || 0, level });
  }

  const rankings = [];
  let activeStreaks = 0, bestEver = 0;
  for (const h of habits) {
    if (hidFilter && h.id !== hidFilter) continue;
    const dset = byHabitDates.get(h.id) || new Set();
    const [curS, longS] = computeStreaks(dset, today);
    if (curS > 0) activeStreaks++;
    bestEver = Math.max(bestEver, longS);
    const doneW = trendDates.filter((d) => dset.has(d)).length;
    const rate = Math.round((doneW / days) * 1000) / 10;
    let pDone = 0;
    for (let i = 0; i < days; i++) if (dset.has(addDays(priorStartIso, i))) pDone++;
    const vals = byHabitVals.get(h.id) || {};
    rankings.push({
      id: h.id, name: h.name, slug: h.slug, color: h.color, icon: h.icon, category: h.category, unit: h.unit, kind: h.kind,
      target_value: Number(h.target_value), completion_rate: rate, delta_rate: Math.round((rate - (pDone / days) * 100) * 10) / 10,
      current_streak: curS, longest_streak: longS, days_logged: doneW,
      total_volume: Math.round(trendDates.reduce((s, d) => s + (vals[d] || 0), 0) * 100) / 100,
      sparkline: trendDates.slice(-14).map((d) => vals[d] || 0),
    });
  }
  rankings.sort((a, b) => b.completion_rate - a.completion_rate || b.current_streak - a.current_streak);

  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const dowProfile = dayNames.map((day, i) => ({ day, avg_pct: Math.round(mean(dowScores[i]) * 10) / 10 }));
  const bestDay = dowProfile.reduce((a, b) => (b.avg_pct > a.avg_pct ? b : a), dowProfile[0]);
  const weakDay = dowProfile.reduce((a, b) => (b.avg_pct < a.avg_pct ? b : a), dowProfile[0]);

  // Auto-generated insights
  const insights = [];
  if (Math.abs(deltaPct) >= 3) {
    insights.push({
      type: deltaPct > 0 ? 'positive' : 'warning', tag: 'Momentum',
      title: `Consistency is ${deltaPct > 0 ? 'up' : 'down'} ${Math.abs(deltaPct).toFixed(1)}% vs prior period`,
      detail: deltaPct > 0 ? 'Your habit cadence is building strong momentum — protect your morning anchors.' : 'A small dip vs your previous window. Pick 2 core habits to restart tomorrow.',
      metric: `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`,
    });
  }
  const lagC = getCorrelationsLocal(db, Math.min(90, Math.max(30, days)), 1);
  const bl = lagC.top_pairs.find((p) => Math.abs(p.r) >= 0.25);
  if (bl) insights.push({ type: 'correlation', tag: 'Next-Day Effect', title: `${bl.label_a} predicts next-day ${bl.label_b}`, detail: bl.summary, metric: `r=${bl.r >= 0 ? '+' : ''}${bl.r.toFixed(2)}` });
  const sameC = getCorrelationsLocal(db, Math.min(90, Math.max(30, days)), 0);
  const bs = sameC.top_pairs.find((p) => Math.abs(p.r) >= 0.28);
  if (bs) insights.push({ type: 'correlation', tag: 'Hidden Link', title: `${bs.label_a} & ${bs.label_b} move together`, detail: bs.summary, metric: `r=${bs.r >= 0 ? '+' : ''}${bs.r.toFixed(2)}` });
  if (bestDay.avg_pct - weakDay.avg_pct >= 10) {
    insights.push({ type: 'pattern', tag: 'Weekly Rhythm', title: `${weakDay.day}s dip ${Math.round(bestDay.avg_pct - weakDay.avg_pct)}% below ${bestDay.day}s`, detail: `Peak consistency is ${bestDay.day} (${bestDay.avg_pct}%). Lower friction on ${weakDay.day}s.`, metric: `${weakDay.day} ${weakDay.avg_pct}%` });
  }
  const rising = rankings.filter((h) => h.delta_rate >= 8).sort((a, b) => b.delta_rate - a.delta_rate)[0];
  if (rising) insights.push({ type: 'positive', tag: 'Breakout Habit', title: `${rising.name} jumped +${Math.round(rising.delta_rate)}%`, detail: `Now at ${rising.completion_rate}% consistency with a ${rising.current_streak}-day streak.`, metric: `+${Math.round(rising.delta_rate)}%` });

  const moodNums = trendMood.filter((x) => x != null);
  const energyNums = trendEnergy.filter((x) => x != null);

  return {
    range_days: days,
    habit_id: hidFilter,
    kpis: {
      consistency_score: score, completion_rate: Math.round(curAvg * 10) / 10, completion_delta: deltaPct,
      total_logs: winLogs, prior_logs: priorLogs, active_streaks: activeStreaks, longest_streak: bestEver,
      total_duration_hrs: Math.round((winDur / 60) * 10) / 10, total_distance_km: Math.round(winDist * 10) / 10, total_calories: Math.round(winCal),
      avg_mood: moodNums.length ? Math.round(mean(moodNums) * 100) / 100 : null,
      avg_energy: energyNums.length ? Math.round(mean(energyNums) * 100) / 100 : null,
      best_day: bestDay, weakest_day: weakDay,
    },
    trend: { dates: trendDates, scores: trendScores, ma7: rollingAvg(trendScores, 7), ma30: rollingAvg(trendScores, Math.min(30, days)), values: trendVals, mood: trendMood, energy: trendEnergy },
    heatmap,
    rhythm: { days: dayNames, buckets: ['0–3', '3–6', '6–9', '9–12', '12–15', '15–18', '18–21', '21–24'], matrix: rhythm, total: rhythmTotal },
    day_of_week: dowProfile,
    sources: Object.entries(srcCounts).map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
    categories: Object.entries(catCounts).map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
    habit_rankings: rankings,
    insights: insights.slice(0, 6),
  };
}

export function getHabitDetailLocal(db, habitId, days = 90) {
  const hid = Number(habitId);
  const h = db.habits.find((x) => x.id === hid);
  if (!h) return null;
  days = Math.max(14, Math.min(365, Number(days) || 90));
  const today = todayLocalDate();
  const startIso = addDays(today, -(days - 1));
  const allDates = new Set(db.logs.filter((l) => l.habit_id === hid).map((l) => l.logged_date));
  const [curS, longS] = computeStreaks(allDates, today);

  const winLogs = db.logs.filter((l) => l.habit_id === hid && l.logged_date >= startIso).sort((a, b) => (a.logged_at || '').localeCompare(b.logged_at || ''));
  const dVal = {}, paces = [], dowCnt = Array(7).fill(0), hrCnt = Array(24).fill(0);
  let bestLog = null, totalDur = 0, totalDist = 0;

  for (const r of winLogs) {
    dVal[r.logged_date] = (dVal[r.logged_date] || 0) + Number(r.value);
    totalDur += Number(r.duration_min) || 0;
    totalDist += Number(r.distance_km) || 0;
    if (!bestLog || Number(r.value) > bestLog.value) bestLog = { date: r.logged_date, value: Number(r.value), unit: r.unit, raw_phrase: r.raw_phrase, duration_min: r.duration_min };
    if (r.distance_km > 0 && r.duration_min > 0) {
      const p = r.duration_min / r.distance_km;
      if (p >= 2 && p <= 15) paces.push({ date: r.logged_date, pace: Math.round(p * 100) / 100, pace_fmt: fmtPace(p), distance_km: r.distance_km });
    }
    const dt = new Date(r.logged_at);
    if (!Number.isNaN(dt.getTime())) { dowCnt[(dt.getDay() + 6) % 7]++; hrCnt[dt.getHours()]++; }
  }

  const dates = Array.from({ length: days }, (_, i) => addDays(startIso, i));
  const values = dates.map((d) => Math.round((dVal[d] || 0) * 100) / 100);
  const doneW = dates.filter((d) => d in dVal).length;
  const done30 = dates.slice(-30).filter((d) => d in dVal).length;
  const done7 = dates.slice(-7).filter((d) => d in dVal).length;

  const moodByDate = {};
  for (const l of db.logs) if (l.mood != null && l.logged_date >= startIso) (moodByDate[l.logged_date] ||= []).push(Number(l.mood));
  const mWith = [], mWithout = [];
  Object.entries(moodByDate).forEach(([d, arr]) => (d in dVal ? mWith : mWithout).push(mean(arr)));
  const moodDelta = mWith.length >= 3 && mWithout.length >= 3 ? Math.round((mean(mWith) - mean(mWithout)) * 100) / 100 : null;

  // Co-occurrence lifts
  const thisSet = new Set(Object.keys(dVal));
  const otherMap = new Map();
  for (const l of db.logs) if (l.habit_id !== hid && l.logged_date >= startIso) {
    if (!otherMap.has(l.habit_id)) otherMap.set(l.habit_id, new Set());
    otherMap.get(l.habit_id).add(l.logged_date);
  }
  const lifts = [];
  if (thisSet.size >= 5) {
    for (const [oid, oSet] of otherMap.entries()) {
      const oh = db.habits.find((x) => x.id === oid && !x.archived);
      if (!oh || oSet.size < 5) continue;
      let both = 0; for (const d of thisSet) if (oSet.has(d)) both++;
      const lift = (both / thisSet.size) / (oSet.size / days);
      if (lift >= 1.15 && both >= 4) lifts.push({ habit_id: oid, name: oh.name, color: oh.color, lift: Math.round(lift * 100) / 100, co_pct: Math.round((both / thisSet.size) * 100) });
    }
    lifts.sort((a, b) => b.lift - a.lift);
  }

  let paceTrendPct = null;
  if (paces.length >= 6) {
    const k = Math.max(1, Math.floor(paces.length / 3));
    const f = mean(paces.slice(0, k).map((x) => x.pace));
    const l = mean(paces.slice(-k).map((x) => x.pace));
    paceTrendPct = Math.round(((f - l) / f) * 1000) / 10;
  }

  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const maxDow = Math.max(...dowCnt);
  const maxHr = Math.max(...hrCnt);
  const totalVol = values.reduce((a, b) => a + b, 0);

  return {
    habit: { ...h },
    stats: {
      current_streak: curS, longest_streak: longS,
      rate_7d: Math.round((done7 / 7) * 100), rate_30d: Math.round((done30 / 30) * 100), rate_window: Math.round((doneW / days) * 100),
      total_volume: Math.round(totalVol * 100) / 100, avg_on_active_day: Math.round((totalVol / Math.max(1, doneW)) * 100) / 100,
      total_duration_hrs: Math.round((totalDur / 60) * 10) / 10, total_distance_km: Math.round(totalDist * 10) / 10,
      best_day_of_week: maxDow > 0 ? dayNames[dowCnt.indexOf(maxDow)] : '—',
      peak_hour: maxHr > 0 ? `${String(hrCnt.indexOf(maxHr)).padStart(2, '0')}:00` : '—',
      mood_delta: moodDelta, mood_with: mWith.length ? Math.round(mean(mWith) * 100) / 100 : null, mood_without: mWithout.length ? Math.round(mean(mWithout) * 100) / 100 : null,
      best_log: bestLog, pace_trend_pct: paceTrendPct,
    },
    trend: { dates, values, ma7: rollingAvg(values, 7), target: Number(h.target_value) },
    paces,
    dow_counts: dayNames.map((day, i) => ({ day, count: dowCnt[i] })),
    paired_habits: lifts.slice(0, 5),
    recent_logs: db.logs.filter((l) => l.habit_id === hid).sort((a, b) => (b.logged_at || '').localeCompare(a.logged_at || '')).slice(0, 20),
  };
}
