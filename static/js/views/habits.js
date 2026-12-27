// Habits View — Configure habits, targets, and natural-language trigger words
import { api } from '../api.js';
import { icon } from '../icons.js';
import { closeModal, esc, fmtVal, openModal, toast } from '../ui.js';
import { openHabitDrawer } from './shared.js';

const COLORS = ['#1F7A5C', '#3E5C8A', '#C85A32', '#7B61A6', '#B8860B', '#2578A6', '#5A8A62', '#A34F63', '#4F4D8C'];

function openHabitModal(habit, onSaved) {
  const isEdit = Boolean(habit);
  const body = openModal(isEdit ? `Edit ${habit.name}` : 'Create Habit', `
    <form class="form-stack" id="habit-form">
      <div class="field-row">
        <div class="field">
          <label>Name</label>
          <input class="input" name="name" required value="${esc(habit?.name || '')}" placeholder="e.g. Cold Shower" />
        </div>
        <div class="field">
          <label>Category</label>
          <select class="select" name="category" style="width:100%;">
            ${['Fitness', 'Recovery', 'Health', 'Mind', 'Productivity', 'Custom'].map((c) => `<option ${habit?.category === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>Daily Target</label>
          <input class="input" type="number" step="any" name="target_value" required value="${esc(habit?.target_value ?? 1)}" />
        </div>
        <div class="field">
          <label>Unit</label>
          <input class="input" name="unit" value="${esc(habit?.unit || 'min')}" placeholder="km, min, pages, ml, times" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>Type</label>
          <select class="select" name="kind" style="width:100%;">
            <option value="positive" ${habit?.kind === 'positive' ? 'selected' : ''}>Build (target or more)</option>
            <option value="metric" ${habit?.kind === 'metric' ? 'selected' : ''}>Metric (sleep, HRV, caffeine)</option>
            <option value="avoidance" ${habit?.kind === 'avoidance' ? 'selected' : ''}>Avoidance (no sugar, etc.)</option>
          </select>
        </div>
        <div class="field">
          <label>Color</label>
          <div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:4px;">
            ${COLORS.map((c, idx) => `
              <label style="cursor:pointer;">
                <input type="radio" name="color" value="${c}" ${(habit?.color || COLORS[0]) === c ? 'checked' : ''} style="display:none;" />
                <span class="color-swatch" data-color="${c}" style="display:inline-block;width:24px;height:24px;border-radius:50%;background:${c};border:2px solid ${(habit?.color || COLORS[0]) === c ? 'var(--ink)' : 'transparent'};"></span>
              </label>`).join('')}
          </div>
        </div>
      </div>
      <div class="field">
        <label>Phrase trigger words (comma-separated)</label>
        <input class="input" name="synonyms" value="${esc((habit?.synonyms || []).join(', '))}" placeholder="cold shower, plunge, ice bath" />
        <small style="color:var(--ink-muted);font-size:11.5px;">Typing any of these words in the phrase bar auto-logs this habit.</small>
      </div>
      <div style="display:flex;justify-content:space-between;gap:8px;margin-top:4px;">
        ${isEdit ? `<button type="button" class="btn btn-danger" id="habit-archive">Archive</button>` : '<span></span>'}
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="habit-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save' : 'Create habit'}</button>
        </div>
      </div>
    </form>`);

  body.querySelectorAll('.color-swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      body.querySelectorAll('.color-swatch').forEach((x) => (x.style.borderColor = 'transparent'));
      sw.style.borderColor = 'var(--ink)';
    });
  });
  body.querySelector('#habit-cancel').onclick = closeModal;
  const archBtn = body.querySelector('#habit-archive');
  if (archBtn) {
    archBtn.onclick = async () => {
      await api.deleteHabit(habit.id);
      closeModal();
      toast(`Archived ${habit.name}`);
      onSaved();
    };
  }
  body.querySelector('#habit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      name: fd.get('name'),
      category: fd.get('category'),
      target_value: Number(fd.get('target_value')),
      unit: fd.get('unit') || 'times',
      kind: fd.get('kind'),
      color: fd.get('color') || COLORS[0],
      synonyms: fd.get('synonyms'),
    };
    if (isEdit) {
      await api.updateHabit(habit.id, payload);
      toast(`Updated ${payload.name}`);
    } else {
      await api.createHabit(payload);
      toast(`Created ${payload.name}`);
    }
    closeModal();
    onSaved();
  });
}

export async function renderHabits(root) {
  const data = await api.habits();
  const byCat = {};
  data.habits.forEach((h) => {
    (byCat[h.category] ||= []).push(h);
  });

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Habits &amp; Phrase Triggers</h1>
        <p class="page-subtitle">Manage your targets and the simple trigger words Cadence understands automatically</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" id="btn-new-habit">${icon('plus', 15)} New habit</button>
      </div>
    </div>

    ${Object.entries(byCat).map(([cat, items]) => `
      <section class="card">
        <div class="card-head">
          <h2 class="card-title">${esc(cat)} <span style="color:var(--ink-muted);font-weight:500;">(${items.length})</span></h2>
        </div>
        <div class="grid-3">
          ${items.map((h) => `
            <div class="card" style="padding:14px;background:var(--surface-alt);display:flex;flex-direction:column;gap:10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div style="display:flex;align-items:center;gap:8px;font-weight:650;">
                  <span class="preview-dot" style="background:${esc(h.color)};width:10px;height:10px;"></span>
                  <span>${esc(h.name)}</span>
                </div>
                <span class="badge">${esc(h.kind)}</span>
              </div>
              <div style="font-size:12.5px;color:var(--ink-secondary);" class="tabular">
                Target: <strong>${esc(fmtVal(h.target_value, h.unit))}</strong>/day · ${h.total_logs} total logs
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:4px;">
                ${h.synonyms.slice(0, 6).map((s) => `<span class="preview-pill" style="font-size:11px;">${esc(s)}</span>`).join('')}
                ${h.synonyms.length > 6 ? `<span class="preview-pill" style="font-size:11px;">+${h.synonyms.length - 6}</span>` : ''}
              </div>
              <div style="display:flex;gap:6px;margin-top:auto;padding-top:6px;">
                <button class="btn btn-sm" data-analyze="${h.id}">${icon('chart', 13)} Analyze</button>
                <button class="btn btn-sm" data-edit="${h.id}">${icon('edit', 13)} Edit</button>
              </div>
            </div>`).join('')}
        </div>
      </section>`).join('')}
  `;

  root.querySelector('#btn-new-habit').onclick = () => openHabitModal(null, () => renderHabits(root));
  root.querySelectorAll('[data-analyze]').forEach((btn) => {
    btn.onclick = () => openHabitDrawer(Number(btn.dataset.analyze), 90);
  });
  root.querySelectorAll('[data-edit]').forEach((btn) => {
    const h = data.habits.find((x) => x.id === Number(btn.dataset.edit));
    btn.onclick = () => openHabitModal(h, () => renderHabits(root));
  });
}
