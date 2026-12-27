// Today View — Ultra-simple phrase logging + live daily pulse
import { api } from '../api.js';
import { scoreRingSVG } from '../charts.js';
import { icon } from '../icons.js';
import { esc, fmtLongDate, fmtRelTime, fmtVal, toast } from '../ui.js';
import { bindLogRowActions, openHabitDrawer, renderLogRow, renderParsedChips } from './shared.js';

const SUGGESTED_PHRASES = [
  'ran 5km in 28m feeling great',
  'drank 500ml water',
  'meditated 15 min',
  'read 25 pages',
  'strength workout 45m rpe 8',
  'slept 7h 45m feeling refreshed',
  'stretched 20 min #recovery',
  'no sugar today',
];

function greetingForHour() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export async function renderToday(root, ctx) {
  const [today, overview] = await Promise.all([
    api.today(),
    api.overview(30),
  ]);

  const topInsights = (overview.insights || []).slice(0, 3);
  const voiceSupported = 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">${greetingForHour()}</h1>
        <p class="page-subtitle">${esc(fmtLongDate(today.date))} · ${today.completed_count} of ${today.total_habits} habits complete · Consistency Score <strong>${overview.kpis.consistency_score}/100</strong></p>
      </div>
      <div class="header-actions">
        <button class="btn" data-nav="sync">${icon('sync', 14)} ${today.connected_integrations.length} apps connected</button>
        <button class="btn" data-nav="analytics">${icon('chart', 14)} Deep analytics</button>
      </div>
    </div>

    <!-- Hero Simple Phrase Logger -->
    <section class="phrase-hero" aria-label="Log activity with a phrase">
      <form class="phrase-form" id="today-phrase-form">
        <span style="color:var(--accent);display:flex;padding-left:2px;">${icon('sparkles', 19)}</span>
        <input
          class="phrase-input"
          id="today-phrase-input"
          type="text"
          autocomplete="off"
          placeholder="What did you do? e.g. ran 5km in 28m and drank 500ml water…"
        />
        ${voiceSupported ? `<button type="button" class="icon-btn" id="btn-voice" title="Speak phrase">${icon('mic', 17)}</button>` : ''}
        <button class="btn btn-primary btn-lg" type="submit" id="btn-log-submit">Log</button>
      </form>
      <div class="phrase-preview" id="today-phrase-preview">
        ${renderParsedChips([])}
      </div>
      <div class="quick-chips">
        ${SUGGESTED_PHRASES.map((p) => `<button type="button" class="chip-btn" data-phrase="${esc(p)}">+ ${esc(p)}</button>`).join('')}
      </div>
    </section>

    <div class="grid-today">
      <!-- Left: Habit Progress Grid -->
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Today’s Habits</h2>
            <p class="card-desc">Click any tile for deep analytics, or quick-log via phrase above</p>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <div style="position:relative;width:44px;height:44px;">
              ${scoreRingSVG(today.completion_pct, 44, 5)}
              <span style="position:absolute;inset:0;display:grid;place-items:center;font-size:10.5px;font-weight:700;" class="tabular">${today.completion_pct}%</span>
            </div>
          </div>
        </div>
        <div class="habit-progress-grid">
          ${today.habits.map((h) => `
            <div class="habit-tile ${h.completed ? 'done' : ''}" data-habit-id="${h.id}">
              <div class="habit-tile-top">
                <div class="habit-name-row">
                  <span class="preview-dot" style="background:${esc(h.color)}"></span>
                  <span>${esc(h.name)}</span>
                </div>
                ${h.current_streak > 0 ? `<span class="streak-pill">${h.current_streak}d</span>` : ''}
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width:${h.progress_pct}%;background:${esc(h.color)}"></div>
              </div>
              <div class="habit-meta-row">
                <span>${esc(fmtVal(h.today_value, h.unit))}</span>
                <span>Goal ${esc(fmtVal(h.target_value, h.unit))}</span>
              </div>
            </div>`).join('')}
        </div>
      </section>

      <!-- Right: Today's Log Feed + Connected Pulse -->
      <div style="display:flex;flex-direction:column;gap:16px;">
        <section class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">Today’s Activity Feed</h2>
              <p class="card-desc">${today.logs_count} logged ${today.logs_count === 1 ? 'entry' : 'entries'}</p>
            </div>
            <button class="btn btn-sm" data-nav="history">View all</button>
          </div>
          <div class="log-list" id="today-log-list">
            ${today.logs.length ? today.logs.map((l) => renderLogRow(l)).join('') : `<div class="empty-state">Nothing logged yet today — type a short phrase above to start!</div>`}
          </div>
        </section>

        <section class="card">
          <div class="card-head" style="margin-bottom:10px;">
            <h2 class="card-title">Synced Apps</h2>
            <button class="btn btn-sm" data-nav="sync">Manage</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${today.connected_integrations.map((i) => `
              <div style="display:flex;align-items:center;justify-content:space-between;font-size:12.5px;padding:6px 0;border-bottom:1px solid var(--border);">
                <span style="font-weight:600;">${esc(i.name)}</span>
                <span style="color:var(--ink-muted);">Synced ${esc(fmtRelTime(i.last_sync_at))}</span>
              </div>`).join('') || `<div class="empty-state">No apps connected yet.</div>`}
          </div>
        </section>
      </div>
    </div>

    <!-- Compact Insights Peek -->
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Fresh Insights</h2>
          <p class="card-desc">Automatically discovered patterns from your habits and synced wearable metrics</p>
        </div>
        <button class="btn btn-sm" data-nav="analytics">Explore correlations →</button>
      </div>
      <div class="insight-grid">
        ${topInsights.map((ins) => `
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
  `;

  // Live phrase parsing preview
  const input = root.querySelector('#today-phrase-input');
  const preview = root.querySelector('#today-phrase-preview');
  const form = root.querySelector('#today-phrase-form');
  let parseTimer = null;

  const refreshPreview = () => {
    clearTimeout(parseTimer);
    const val = input.value.trim();
    if (!val) {
      preview.innerHTML = renderParsedChips([]);
      return;
    }
    parseTimer = setTimeout(async () => {
      try {
        const res = await api.parse(val);
        preview.innerHTML = renderParsedChips(res.items);
      } catch {}
    }, 110);
  };

  input.addEventListener('input', refreshPreview);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = input.value.trim();
    if (!val) return;
    const btn = root.querySelector('#btn-log-submit');
    btn.disabled = true;
    try {
      const res = await api.logPhrase(val);
      const createdIds = res.created.map((c) => c.id);
      input.value = '';
      toast(
        `Logged ${res.count} ${res.count === 1 ? 'activity' : 'activities'}: ${res.created.map((c) => `${c.habit_name} ${fmtVal(c.value, c.unit)}`).join(', ')}`,
        'Undo',
        async () => {
          await Promise.all(createdIds.map((id) => api.deleteLog(id)));
          renderToday(root, ctx);
        },
        5500
      );
      renderToday(root, ctx);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    }
  });

  // Quick phrase chips
  root.querySelectorAll('[data-phrase]').forEach((btn) => {
    btn.addEventListener('click', () => {
      input.value = btn.dataset.phrase;
      input.focus();
      refreshPreview();
    });
  });

  // Voice input (Web Speech API)
  const voiceBtn = root.querySelector('#btn-voice');
  if (voiceBtn) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    voiceBtn.addEventListener('click', () => {
      const recog = new SR();
      recog.lang = 'en-US';
      recog.interimResults = false;
      voiceBtn.classList.add('recording');
      recog.onresult = (ev) => {
        const text = ev.results[0][0].transcript;
        input.value = text;
        refreshPreview();
      };
      recog.onerror = () => toast('Voice input unavailable right now');
      recog.onend = () => voiceBtn.classList.remove('recording');
      recog.start();
    });
  }

  // Tile click -> habit analytics drawer
  root.querySelectorAll('.habit-tile').forEach((tile) => {
    tile.addEventListener('click', () => openHabitDrawer(Number(tile.dataset.habitId), 90));
  });

  // Log edit/delete actions
  bindLogRowActions(root, () => renderToday(root, ctx), today.logs);

  // Navigation buttons
  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigate(btn.dataset.nav));
  });
}
