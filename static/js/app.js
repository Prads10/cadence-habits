// Cadence Main App Shell — Router, Keyboard Shortcuts, Theme & Quick Phrase Modal
import { api } from './api.js';
import { getActiveSession, getActiveUser, renderAuthScreen, signOut } from './auth.js';
import { hydrateIcons, icon } from './icons.js';
import { closeDrawer, closeModal, openModal, toast } from './ui.js';
import { listenForPhrase } from './voice.js';
import { renderAnalytics } from './views/analytics.js';
import { renderHabits } from './views/habits.js';
import { renderHistory } from './views/history.js';
import { renderSettings } from './views/settings.js';
import { renderParsedChips } from './views/shared.js';
import { renderSync } from './views/sync.js';
import { renderToday } from './views/today.js';

const ROUTES = {
  today: renderToday,
  analytics: renderAnalytics,
  habits: renderHabits,
  sync: renderSync,
  history: renderHistory,
  settings: renderSettings,
};

let currentRoute = 'today';

function setTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  localStorage.setItem('cadence_theme', t);
  const lbl = document.getElementById('theme-label');
  if (lbl) lbl.textContent = t === 'dark' ? 'Light mode' : 'Dark mode';
}

function updateActiveNav(route) {
  document.querySelectorAll('[data-route]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.route === route);
  });
}

async function navigate(route) {
  const target = ROUTES[route] ? route : 'today';
  currentRoute = target;
  window.location.hash = `#/${target}`;
  updateActiveNav(target);
  const root = document.getElementById('view-root');
  root.innerHTML = `<div class="loading-state">Loading…</div>`;
  try {
    await ROUTES[target](root, ctx);
    window.scrollTo({ top: 0, behavior: 'instant' });
  } catch (err) {
    root.innerHTML = `<div class="card"><div class="empty-state">Something went wrong: ${err.message}</div></div>`;
  }
}

function updateAccountChip() {
  const user = getActiveUser();
  const chip = document.getElementById('sidebar-account');
  if (!chip) return;
  if (!user) { chip.hidden = true; return; }
  chip.hidden = false;
  document.getElementById('sidebar-avatar').textContent = (user.name || 'A').slice(0, 1).toUpperCase();
  document.getElementById('sidebar-acc-name').textContent = user.name || 'Account';
  document.getElementById('sidebar-acc-email').textContent = user.email || 'Local';
}

function showSignIn() {
  renderAuthScreen(() => {
    api.resetLocalCache();
    updateAccountChip();
    navigate('today');
  });
}

function openQuickLogModal() {
  const body = openModal('Quick Phrase Log', `
    <form class="form-stack" id="ql-form">
      <div style="display:flex;gap:8px;align-items:center;">
        <input class="input" id="ql-input" style="font-size:16px;padding:12px;flex:1;" autocomplete="off"
          placeholder="e.g. drank 500ml water, meditated 10m" />
        <button type="button" class="icon-btn" id="ql-voice" title="Speak phrase" aria-label="Voice input">${icon('mic', 18)}</button>
      </div>
      <div class="phrase-preview" id="ql-preview" style="border-top:none;padding-top:0;margin-top:0;">
        ${renderParsedChips([])}
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn" id="ql-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Log activity</button>
      </div>
    </form>`);
  const inp = body.querySelector('#ql-input');
  const prev = body.querySelector('#ql-preview');
  const vBtn = body.querySelector('#ql-voice');
  let timer;
  inp.focus();
  const refresh = () => {
    clearTimeout(timer);
    const v = inp.value.trim();
    if (!v) { prev.innerHTML = renderParsedChips([]); return; }
    timer = setTimeout(async () => {
      const r = await api.parse(v);
      prev.innerHTML = renderParsedChips(r.items);
    }, 100);
  };
  inp.addEventListener('input', refresh);
  vBtn.addEventListener('click', () => {
    listenForPhrase({
      onStart: () => vBtn.classList.add('recording'),
      onEnd: () => vBtn.classList.remove('recording'),
      onResult: (t) => { inp.value = t; refresh(); toast(`Heard: "${t}"`); },
      onError: (m) => toast(m),
    });
  });
  body.querySelector('#ql-cancel').onclick = closeModal;
  body.querySelector('#ql-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = inp.value.trim();
    if (!v) return;
    const res = await api.logPhrase(v);
    closeModal();
    toast(`Logged ${res.count} ${res.count === 1 ? 'entry' : 'entries'}`);
    navigate(currentRoute);
  });
}

const ctx = { navigate, setTheme, signOutAndShowLogin: () => { signOut(); api.resetLocalCache(); updateAccountChip(); showSignIn(); }, updateAccountChip };

function boot() {
  hydrateIcons(document);
  setTheme(localStorage.getItem('cadence_theme') || 'light');

  document.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.route));
  });

  document.getElementById('btn-theme-toggle').addEventListener('click', () => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  document.getElementById('btn-theme-mobile').addEventListener('click', () => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  document.getElementById('btn-settings-mobile').addEventListener('click', () => navigate('settings'));
  document.getElementById('btn-sidebar-signout').addEventListener('click', () => {
    signOut();
    api.resetLocalCache();
    updateAccountChip();
    showSignIn();
  });
  document.getElementById('btn-cmd-palette').addEventListener('click', openQuickLogModal);

  document.getElementById('drawer-close').addEventListener('click', closeDrawer);
  document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (e.key === 'Escape') {
      closeModal();
      closeDrawer();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openQuickLogModal();
      return;
    }
    if (typing) return;
    if (e.key === '/') {
      e.preventDefault();
      const todayInput = document.getElementById('today-phrase-input');
      if (todayInput) todayInput.focus();
      else openQuickLogModal();
    } else if (e.key === '1') navigate('today');
    else if (e.key === '2') navigate('analytics');
    else if (e.key === '3') navigate('habits');
    else if (e.key === '4') navigate('sync');
    else if (e.key === '5') navigate('history');
  });

  // Register Service Worker for PWA installability (skip inside native Capacitor shell)
  if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.() && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  updateAccountChip();
  const hashRoute = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  if (!getActiveSession()) {
    showSignIn();
  } else {
    navigate(ROUTES[hashRoute] ? hashRoute : 'today');
  }
}

boot();
