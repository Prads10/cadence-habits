// Shared drawers & modals: Day Inspector, Habit Deep Dive, Log Editor, Phrase Preview Chips
import { api } from '../api.js';
import { barChartSVG, trendChartSVG } from '../charts.js';
import { icon } from '../icons.js';
import { bindTooltips, closeDrawer, closeModal, esc, fmtLongDate, fmtShortDate, fmtTime, fmtVal, openDrawer, openModal, sourceLabel, toast } from '../ui.js';

export function renderParsedChips(items) {
  if (!items || !items.length) {
    return `<span style="color:var(--ink-muted);font-size:12px;">Type naturally — e.g. <em>"ran 5km in 28m and drank 500ml water"</em>, <em>"slept 7h 45m feeling refreshed"</em>, or <em>"read 30 pages yesterday"</em>.</span>`;
  }
  return items.map((it) => {
    const pace = it.pace_min_km ? `${Math.floor(it.pace_min_km)}:${String(Math.round((it.pace_min_km % 1) * 60)).padStart(2, '0')}/km` : null;
    const pills = [
      `<span class="preview-pill accent">${esc(fmtVal(it.value, it.unit))}</span>`,
      it.duration_min && it.unit !== 'min' ? `<span class="preview-pill">${Math.round(it.duration_min)} min</span>` : '',
      pace ? `<span class="preview-pill">${esc(pace)}</span>` : '',
      it.calories ? `<span class="preview-pill">${Math.round(it.calories)} kcal</span>` : '',
      it.avg_hr ? `<span class="preview-pill">${Math.round(it.avg_hr)} bpm</span>` : '',
      it.mood ? `<span class="preview-pill">Mood ${it.mood}/5</span>` : '',
      it.rpe ? `<span class="preview-pill">RPE ${it.rpe}</span>` : '',
      it.logged_date !== new Date().toISOString().slice(0, 10) ? `<span class="preview-pill">${esc(fmtShortDate(it.logged_date))}</span>` : '',
      ...(it.tags || []).slice(0, 2).map((t) => `<span class="preview-pill">${esc(t)}</span>`),
      it.is_new_habit ? `<span class="preview-pill new">+ New habit</span>` : '',
    ].filter(Boolean).join('');
    return `<div class="preview-card"><span class="preview-dot" style="background:${esc(it.habit_color)}"></span><strong>${esc(it.habit_name)}</strong>${pills}</div>`;
  }).join('');
}

export function renderLogRow(log, { showDate = false } = {}) {
  const badges = [
    `<span class="badge src-${esc(log.source)}">${esc(sourceLabel(log.source))}</span>`,
    log.duration_min && log.unit !== 'min' ? `<span class="badge">${Math.round(log.duration_min)} min</span>` : '',
    log.pace_formatted ? `<span class="badge">${esc(log.pace_formatted)}</span>` : '',
    log.calories ? `<span class="badge">${Math.round(log.calories)} kcal</span>` : '',
    log.avg_hr ? `<span class="badge">${Math.round(log.avg_hr)} bpm</span>` : '',
    log.hrv_ms ? `<span class="badge">HRV ${Math.round(log.hrv_ms)}ms</span>` : '',
    log.mood ? `<span class="badge">Mood ${log.mood}/5</span>` : '',
    log.rpe ? `<span class="badge">RPE ${log.rpe}</span>` : '',
  ].filter(Boolean).join('');

  return `
    <div class="log-row" data-log-id="${log.id}">
      <div class="log-left">
        <span class="log-dot" style="background:${esc(log.habit_color || 'var(--accent)')}"></span>
        <div class="log-main">
          <div class="log-title">
            <span>${esc(log.habit_name)}</span>
            <span class="tabular" style="color:var(--accent);font-weight:700;">${esc(fmtVal(log.value, log.unit))}</span>
          </div>
          ${log.raw_phrase ? `<div class="log-phrase">“${esc(log.raw_phrase)}”</div>` : ''}
          <div class="log-badges">${badges}</div>
        </div>
      </div>
      <div class="log-right">
        <span class="log-time">${showDate ? esc(fmtShortDate(log.logged_date)) + ' · ' : ''}${esc(fmtTime(log.logged_at))}</span>
        <button class="icon-btn" data-action="edit-log" data-id="${log.id}" title="Edit">${icon('edit', 14)}</button>
        <button class="icon-btn" data-action="delete-log" data-id="${log.id}" title="Delete">${icon('trash', 14)}</button>
      </div>
    </div>`;
}

export async function openDayDrawer(dateStr, onChanged = () => {}) {
  const body = openDrawer(fmtLongDate(dateStr), `<div class="loading-state">Loading logs…</div>`);
  try {
    const data = await api.logs({ date: dateStr, limit: 100 });
    body.innerHTML = `
      <form class="phrase-hero" id="day-log-form" style="padding:12px 14px;box-shadow:none;">
        <div class="phrase-form">
          <input class="phrase-input" id="day-log-input" style="font-size:14px;" placeholder="Add a phrase for this day (e.g. walked 30 min)…" />
          <button class="btn btn-primary btn-sm" type="submit">Log</button>
        </div>
      </form>
      <div class="card" style="padding:12px 16px;">
        <div class="card-head" style="margin-bottom:6px;">
          <h3 class="card-title">${data.total} ${data.total === 1 ? 'activity' : 'activities'}</h3>
        </div>
        <div class="log-list" id="day-log-list">
          ${data.logs.length ? data.logs.map((l) => renderLogRow(l)).join('') : `<div class="empty-state">No entries logged on ${esc(dateStr)}.</div>`}
        </div>
      </div>`;

    body.querySelector('#day-log-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = body.querySelector('#day-log-input').value.trim();
      if (!v) return;
      const daysDiff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(`${dateStr}T00:00:00`).getTime()) / 86400000);
      const phrase = daysDiff === 1 ? `${v} yesterday` : (daysDiff > 1 ? `${v} ${daysDiff} days ago` : v);
      await api.logPhrase(phrase);
      toast('Logged to ' + fmtShortDate(dateStr));
      onChanged();
      openDayDrawer(dateStr, onChanged);
    });

    bindLogRowActions(body, () => {
      onChanged();
      openDayDrawer(dateStr, onChanged);
    }, data.logs);
  } catch (err) {
    body.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
  }
}

export async function openHabitDrawer(habitId, days = 90) {
  const body = openDrawer('Habit Deep Dive', `<div class="loading-state">Analyzing habit…</div>`);
  try {
    const data = await api.habitAnalytics(habitId, days);
    const { habit, stats, trend, dow_counts, paired_habits, recent_logs } = data;
    document.getElementById('drawer-title').textContent = habit.name;

    body.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <span class="badge" style="background:${esc(habit.color)}20;color:${esc(habit.color)};border-color:transparent;font-weight:700;">${esc(habit.category)}</span>
        <span class="badge">Target: ${esc(fmtVal(habit.target_value, habit.unit))}/day</span>
        <span class="badge">${esc(habit.kind)}</span>
      </div>

      <div class="kpi-grid" style="grid-template-columns:repeat(2,1fr);">
        <div class="kpi-card">
          <span class="kpi-label">Current / Best Streak</span>
          <span class="kpi-value">${stats.current_streak}d <span style="font-size:15px;color:var(--ink-muted);font-weight:500;">/ ${stats.longest_streak}d</span></span>
          <span class="kpi-sub">30d rate: <strong>${stats.rate_30d}%</strong></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">${days}d Volume</span>
          <span class="kpi-value">${esc(fmtVal(stats.total_volume, habit.unit))}</span>
          <span class="kpi-sub">Avg ${esc(fmtVal(stats.avg_on_active_day, habit.unit))}/active day</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Peak Rhythm</span>
          <span class="kpi-value">${esc(stats.best_day_of_week)}</span>
          <span class="kpi-sub">Most logged around ${esc(stats.peak_hour)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Mood Impact</span>
          <span class="kpi-value ${stats.mood_delta > 0 ? 'delta-up' : (stats.mood_delta < 0 ? 'delta-down' : '')}">${stats.mood_delta !== null ? (stats.mood_delta >= 0 ? '+' : '') + stats.mood_delta : '—'}</span>
          <span class="kpi-sub">${stats.mood_with ? `${stats.mood_with} vs ${stats.mood_without} /5` : 'Needs more mood tags'}</span>
        </div>
      </div>

      ${stats.pace_trend_pct !== null ? `
        <div class="card" style="padding:12px 16px;background:var(--accent-soft);border-color:transparent;">
          <strong>Pace Efficiency Trend:</strong>
          <span class="${stats.pace_trend_pct >= 0 ? 'delta-up' : 'delta-down'}">${stats.pace_trend_pct >= 0 ? '+' : ''}${stats.pace_trend_pct}%</span>
          ${stats.pace_trend_pct >= 0 ? 'faster' : 'slower'} comparing early vs recent third of your ${days}d window.
        </div>` : ''}

      <div class="card" style="padding:14px;">
        <div class="card-head" style="margin-bottom:8px;">
          <h3 class="card-title">Daily Volume &amp; 7-Day Average</h3>
        </div>
        <div class="chart-wrap">
          ${trendChartSVG(trend.dates.slice(-45), trend.values.slice(-45), trend.ma7.slice(-45), [], { unit: ' ' + habit.unit, target: trend.target, barColor: habit.color, ma7Color: habit.color, height: 185, width: 470 })}
        </div>
      </div>

      <div class="card" style="padding:14px;">
        <div class="card-head" style="margin-bottom:8px;"><h3 class="card-title">Day-of-Week Distribution</h3></div>
        <div class="chart-wrap">
          ${barChartSVG(dow_counts.map((d) => ({ label: d.day, value: d.count })), { color: habit.color + '88', highlightColor: habit.color, unit: ' logs', height: 145, width: 440 })}
        </div>
      </div>

      ${paired_habits.length ? `
        <div class="card" style="padding:14px;">
          <div class="card-head" style="margin-bottom:8px;"><h3 class="card-title">Strongest Habit Pairings</h3></div>
          <div style="display:flex;flex-wrap:wrap;gap:7px;">
            ${paired_habits.map((p) => `<span class="badge" style="padding:5px 10px;"><span class="preview-dot" style="background:${esc(p.color)}"></span>${esc(p.name)} <strong>${p.lift}× lift</strong> (${p.co_pct}%)</span>`).join('')}
          </div>
        </div>` : ''}

      ${stats.best_log ? `
        <div class="card" style="padding:12px 16px;">
          <div class="kpi-label">Personal Best (${esc(fmtShortDate(stats.best_log.date))})</div>
          <div style="font-size:15px;font-weight:700;margin-top:3px;">${esc(fmtVal(stats.best_log.value, stats.best_log.unit))} <span style="font-weight:400;color:var(--ink-secondary);">— “${esc(stats.best_log.raw_phrase)}”</span></div>
        </div>` : ''}

      <div class="card" style="padding:12px 16px;">
        <div class="card-head" style="margin-bottom:6px;"><h3 class="card-title">Recent Entries</h3></div>
        <div class="log-list">
          ${recent_logs.slice(0, 8).map((l) => `
            <div class="log-row">
              <div class="log-main">
                <div class="log-title">${esc(fmtVal(l.value, l.unit))} <span class="badge src-${esc(l.source)}">${esc(sourceLabel(l.source))}</span></div>
                <div class="log-phrase">${esc(l.raw_phrase)}</div>
              </div>
              <span class="log-time">${esc(fmtShortDate(l.logged_date))}</span>
            </div>`).join('') || '<div class="empty-state">No logs yet.</div>'}
        </div>
      </div>

      <div style="display:flex;justify-content:flex-end;">
        <button class="btn" id="drawer-done-btn">Close</button>
      </div>`;

    bindTooltips(body);
    body.querySelector('#drawer-done-btn').onclick = closeDrawer;
  } catch (err) {
    body.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
  }
}

export function openEditLogModal(log, onSaved) {
  const body = openModal('Edit Activity Log', `
    <form class="form-stack" id="edit-log-form">
      <div class="field">
        <label>Original phrase</label>
        <input class="input" name="raw_phrase" value="${esc(log.raw_phrase || '')}" />
      </div>
      <div class="field-row">
        <div class="field">
          <label>Value</label>
          <input class="input" type="number" step="any" name="value" value="${esc(log.value)}" required />
        </div>
        <div class="field">
          <label>Unit</label>
          <input class="input" name="unit" value="${esc(log.unit)}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>Duration (min)</label>
          <input class="input" type="number" step="any" name="duration_min" value="${esc(log.duration_min ?? '')}" />
        </div>
        <div class="field">
          <label>Calories</label>
          <input class="input" type="number" step="any" name="calories" value="${esc(log.calories ?? '')}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>Mood (1–5)</label>
          <input class="input" type="number" min="1" max="5" step="0.5" name="mood" value="${esc(log.mood ?? '')}" />
        </div>
        <div class="field">
          <label>Energy (1–5)</label>
          <input class="input" type="number" min="1" max="5" step="0.5" name="energy" value="${esc(log.energy ?? '')}" />
        </div>
      </div>
      <div class="field">
        <label>Notes</label>
        <textarea class="textarea" name="notes" rows="2">${esc(log.notes || '')}</textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn" id="edit-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Save changes</button>
      </div>
    </form>`);

  body.querySelector('#edit-cancel').onclick = closeModal;
  body.querySelector('#edit-log-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const patch = {
      raw_phrase: fd.get('raw_phrase'),
      value: Number(fd.get('value')),
      unit: fd.get('unit'),
      duration_min: fd.get('duration_min') !== '' ? Number(fd.get('duration_min')) : null,
      calories: fd.get('calories') !== '' ? Number(fd.get('calories')) : null,
      mood: fd.get('mood') !== '' ? Number(fd.get('mood')) : null,
      energy: fd.get('energy') !== '' ? Number(fd.get('energy')) : null,
      notes: fd.get('notes'),
    };
    await api.updateLog(log.id, patch);
    closeModal();
    toast('Updated log');
    onSaved();
  });
}

export function bindLogRowActions(container, onChanged, logsArr) {
  const byId = new Map((logsArr || []).map((l) => [Number(l.id), l]));
  container.querySelectorAll('[data-action="delete-log"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const item = byId.get(id);
      await api.deleteLog(id);
      onChanged();
      toast('Deleted entry', item?.raw_phrase ? 'Undo' : null, async () => {
        if (item?.raw_phrase) {
          await api.logPhrase(item.raw_phrase, item.source || 'manual');
          onChanged();
        }
      });
    });
  });

  container.querySelectorAll('[data-action="edit-log"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const log = byId.get(Number(btn.dataset.id));
      if (log) openEditLogModal(log, onChanged);
    });
  });
}
