// Deep Analytics View — Trends, Moving Averages, Heatmap, Rhythm, Correlations & Scatter Explorer
import { api } from '../api.js';
import {
  barChartSVG,
  correlationMatrixSVG,
  heatmapSVG,
  rhythmMatrixSVG,
  scatterPlotSVG,
  scoreRingSVG,
  sparklineSVG,
  trendChartSVG,
} from '../charts.js';
import { icon } from '../icons.js';
import { bindTooltips, esc, fmtVal, sourceLabel } from '../ui.js';
import { openDayDrawer, openHabitDrawer } from './shared.js';

const state = {
  days: 30,
  habitId: '',
  lag: 0,
  pairA: '',
  pairB: '',
};

export async function renderAnalytics(root) {
  const [habitsData, ov, corr] = await Promise.all([
    api.habits(),
    api.overview(state.days, state.habitId),
    api.correlations(Math.max(30, state.days), state.lag, state.pairA, state.pairB),
  ]);

  // Default scatter pair to strongest discovered correlation
  let activeScatter = corr.scatter;
  if (!activeScatter && corr.top_pairs.length) {
    const p0 = corr.top_pairs[0];
    state.pairA = p0.key_a;
    state.pairB = p0.key_b;
    const sc = await api.correlations(Math.max(30, state.days), state.lag, state.pairA, state.pairB);
    activeScatter = sc.scatter;
  }

  const { kpis, trend, heatmap, rhythm, day_of_week, sources, habit_rankings, insights } = ov;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Analytics &amp; Correlations</h1>
        <p class="page-subtitle">Deep statistical breakdown of consistency, momentum, timing rhythms, and cross-habit effects</p>
      </div>
      <div class="header-actions">
        <select class="select" id="an-habit-filter" aria-label="Filter by habit">
          <option value="">All habits</option>
          ${habitsData.habits.map((h) => `<option value="${h.id}" ${String(h.id) === String(state.habitId) ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
        </select>
        <div class="segmented" id="an-range">
          ${[7, 30, 90, 365].map((d) => `<button data-days="${d}" class="${state.days === d ? 'active' : ''}">${d === 365 ? '1Y' : d + 'D'}</button>`).join('')}
        </div>
        <button class="btn" id="an-export-csv">${icon('download', 14)} CSV</button>
      </div>
    </div>

    <!-- Consistency Ring + KPIs -->
    <section class="grid-analytics-top">
      <div class="card score-card">
        <div class="kpi-label">Consistency Score</div>
        <div class="ring-wrap">
          ${scoreRingSVG(kpis.consistency_score, 132, 11)}
          <div class="ring-center">
            <span class="ring-num">${kpis.consistency_score}</span>
            <span class="ring-sub">out of 100</span>
          </div>
        </div>
        <div class="kpi-sub">
          <span class="${kpis.completion_delta >= 0 ? 'delta-up' : 'delta-down'}">${kpis.completion_delta >= 0 ? '+' : ''}${kpis.completion_delta}%</span> vs prior ${state.days}d
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Avg Completion</span>
          <span class="kpi-value">${kpis.completion_rate}%</span>
          <span class="kpi-sub">Best day: <strong>${esc(kpis.best_day.day)}</strong> (${kpis.best_day.avg_pct}%)</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Total Logged</span>
          <span class="kpi-value">${kpis.total_logs.toLocaleString()}</span>
          <span class="kpi-sub">Prior window: ${kpis.prior_logs.toLocaleString()}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Active Streaks</span>
          <span class="kpi-value">${kpis.active_streaks}</span>
          <span class="kpi-sub">Longest ever: <strong>${kpis.longest_streak}d</strong></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Total Distance</span>
          <span class="kpi-value">${kpis.total_distance_km} km</span>
          <span class="kpi-sub">${kpis.total_calories.toLocaleString()} kcal recorded</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Tracked Duration</span>
          <span class="kpi-value">${kpis.total_duration_hrs} hrs</span>
          <span class="kpi-sub">Workouts, sleep &amp; mindfulness</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Mood / Energy</span>
          <span class="kpi-value">${kpis.avg_mood ?? '—'} <span style="font-size:15px;color:var(--ink-muted);font-weight:500;">/ ${kpis.avg_energy ?? '—'}</span></span>
          <span class="kpi-sub">Out of 5.0 average</span>
        </div>
      </div>
    </section>

    <!-- Trend + Moving Averages -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Completion Trend &amp; Rolling Moving Averages</h2>
          <p class="card-desc">Daily completion % with 7-day rolling curve (solid emerald) and 30-day trend (dashed terracotta)</p>
        </div>
        <div style="display:flex;gap:12px;font-size:11.5px;color:var(--ink-secondary);">
          <span><span style="display:inline-block;width:10px;height:3px;background:var(--accent);vertical-align:middle;margin-right:4px;"></span>7d avg</span>
          <span><span style="display:inline-block;width:10px;height:3px;background:var(--terra);vertical-align:middle;margin-right:4px;"></span>30d avg</span>
        </div>
      </div>
      <div class="chart-wrap">
        ${trendChartSVG(trend.dates, trend.scores, trend.ma7, trend.ma30, { unit: '%', maxY: 100 })}
      </div>
    </section>

    <!-- 365-Day Heatmap -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">365-Day Activity Heatmap</h2>
          <p class="card-desc">Click any day square to inspect or add entries for that exact date</p>
        </div>
        <div style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--ink-muted);">
          <span>Less</span>
          ${[0, 1, 2, 3, 4].map((l) => `<span style="width:11px;height:11px;border-radius:2px;background:var(--heat-${l});display:inline-block;"></span>`).join('')}
          <span>More</span>
        </div>
      </div>
      <div class="chart-wrap">${heatmapSVG(heatmap)}</div>
    </section>

    <!-- Insights Deck -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Automated Statistical Insights</h2>
          <p class="card-desc">Patterns calculated live from streaks, lag-1 correlations, and weekly variance</p>
        </div>
      </div>
      <div class="insight-grid">
        ${insights.map((ins) => `
          <div class="insight-card ${esc(ins.type)}">
            <div class="insight-top">
              <span class="insight-tag">${esc(ins.tag)}</span>
              <span class="insight-metric">${esc(ins.metric)}</span>
            </div>
            <div class="insight-title">${esc(ins.title)}</div>
            <div class="insight-detail">${esc(ins.detail)}</div>
          </div>`).join('')}
      </div>
    </section>

    <!-- Day-of-Week + Time Rhythm + Source Mix -->
    <div class="grid-2">
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Day-of-Week Consistency</h2>
            <p class="card-desc">Weakest day: <strong>${esc(kpis.weakest_day.day)}</strong> (${kpis.weakest_day.avg_pct}%)</p>
          </div>
        </div>
        <div class="chart-wrap">
          ${barChartSVG(day_of_week.map((d) => ({ label: d.day, value: d.avg_pct })), { unit: '%', suffix: '%', maxY: 100 })}
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Time-of-Day Rhythm Matrix</h2>
            <p class="card-desc">When your ${rhythm.total} activities happened across the week</p>
          </div>
        </div>
        <div class="chart-wrap">${rhythmMatrixSVG(rhythm)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;padding-top:10px;border-top:1px solid var(--border);">
          ${sources.map((s) => `<span class="badge src-${esc(s.source)}">${esc(sourceLabel(s.source))}: <strong>${s.count}</strong></span>`).join('')}
        </div>
      </section>
    </div>

    <!-- Correlation Matrix & Scatter Explorer -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Habit &amp; Recovery Correlation Matrix</h2>
          <p class="card-desc">Real Pearson r across ${corr.days} days — click any cell to inspect its scatter plot and trendline</p>
        </div>
        <div class="segmented" id="corr-lag-toggle">
          <button data-lag="0" class="${state.lag === 0 ? 'active' : ''}">Same Day</button>
          <button data-lag="1" class="${state.lag === 1 ? 'active' : ''}">Next Day (Lag-1)</button>
        </div>
      </div>

      <div class="grid-2" style="align-items:start;">
        <div class="chart-wrap">${correlationMatrixSVG(corr)}</div>

        <div style="display:flex;flex-direction:column;gap:14px;">
          <div class="card" style="padding:14px;background:var(--surface-alt);">
            <div class="card-head" style="margin-bottom:6px;">
              <h3 class="card-title">${activeScatter ? `${esc(activeScatter.a.label)} vs ${state.lag ? 'Next-Day ' : ''}${esc(activeScatter.b.label)}` : 'Select a pair'}</h3>
              ${activeScatter && activeScatter.r !== null ? `<span class="badge ${Math.abs(activeScatter.r) >= 0.3 ? 'good' : ''}">r = ${activeScatter.r >= 0 ? '+' : ''}${activeScatter.r.toFixed(2)} · n=${activeScatter.n}</span>` : ''}
            </div>
            <div class="chart-wrap">${activeScatter ? scatterPlotSVG(activeScatter) : `<div class="empty-state">Click any cell on the matrix to inspect its scatter plot.</div>`}</div>
          </div>

          <div>
            <div class="kpi-label" style="margin-bottom:6px;">Strongest ${state.lag ? 'Next-Day ' : ''}Signals</div>
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${corr.top_pairs.slice(0, 5).map((p) => `
                <button class="btn" style="justify-content:space-between;text-align:left;padding:8px 11px;" data-pair-a="${esc(p.key_a)}" data-pair-b="${esc(p.key_b)}">
                  <span style="font-size:12.5px;">${esc(p.label_a)} → ${state.lag ? 'next-day ' : ''}${esc(p.label_b)}</span>
                  <span class="badge ${p.r >= 0 ? 'good' : 'bad'}" style="font-family:var(--mono);">${p.r >= 0 ? '+' : ''}${p.r.toFixed(2)}</span>
                </button>`).join('') || `<div class="empty-state">Log more overlapping days to reveal correlations.</div>`}
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Habit Rankings Table -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Habit Leaderboard &amp; Momentum</h2>
          <p class="card-desc">Click any row for a full per-habit deep dive (pace trend, mood delta, pairings, personal bests)</p>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Habit</th>
              <th>Rate (${state.days}d)</th>
              <th>Change</th>
              <th>Streak</th>
              <th>Volume</th>
              <th>14d Trend</th>
            </tr>
          </thead>
          <tbody>
            ${habit_rankings.map((h) => `
              <tr class="clickable" data-habit-row="${h.id}">
                <td>
                  <div style="display:flex;align-items:center;gap:8px;font-weight:600;">
                    <span class="preview-dot" style="background:${esc(h.color)}"></span>
                    <span>${esc(h.name)}</span>
                  </div>
                </td>
                <td class="tabular"><strong>${h.completion_rate}%</strong> <span style="color:var(--ink-muted);font-size:11.5px;">(${h.days_logged}d)</span></td>
                <td class="tabular ${h.delta_rate >= 0 ? 'delta-up' : 'delta-down'}">${h.delta_rate >= 0 ? '+' : ''}${h.delta_rate}%</td>
                <td class="tabular"><strong>${h.current_streak}d</strong> <span style="color:var(--ink-muted);font-size:11.5px;">/ ${h.longest_streak}d</span></td>
                <td class="tabular">${esc(fmtVal(h.total_volume, h.unit))}</td>
                <td>${sparklineSVG(h.sparkline, h.color)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  bindTooltips(root);

  root.querySelector('#an-export-csv').addEventListener('click', () => api.exportCsv());

  root.querySelector('#an-habit-filter').addEventListener('change', (e) => {
    state.habitId = e.target.value;
    renderAnalytics(root);
  });

  root.querySelectorAll('#an-range button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.days = Number(btn.dataset.days);
      renderAnalytics(root);
    });
  });

  root.querySelectorAll('#corr-lag-toggle button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lag = Number(btn.dataset.lag);
      state.pairA = '';
      state.pairB = '';
      renderAnalytics(root);
    });
  });

  root.querySelectorAll('.corr-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      state.pairA = cell.dataset.a;
      state.pairB = cell.dataset.b;
      renderAnalytics(root);
    });
  });

  root.querySelectorAll('[data-pair-a]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.pairA = btn.dataset.pairA;
      state.pairB = btn.dataset.pairB;
      renderAnalytics(root);
    });
  });

  root.querySelectorAll('.heatmap-cell[data-date]').forEach((rect) => {
    rect.addEventListener('click', () => openDayDrawer(rect.dataset.date, () => renderAnalytics(root)));
  });

  root.querySelectorAll('[data-habit-row]').forEach((tr) => {
    tr.addEventListener('click', () => openHabitDrawer(Number(tr.dataset.habitRow), Math.max(30, state.days)));
  });
}
