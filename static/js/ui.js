// Shared UI utilities: escaping, formatting, toasts, drawers, modals, tooltips

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SOURCE_LABELS = {
  manual: 'Phrase',
  apple_health: 'Apple Health',
  strava: 'Strava',
  oura: 'Oura',
  garmin: 'Garmin',
  fitbit: 'Fitbit',
  whoop: 'WHOOP',
  health_connect: 'Health Connect',
  webhook: 'Webhook',
  import: 'Imported',
};

export function sourceLabel(src) {
  return SOURCE_LABELS[src] || src;
}

export function fmtTime(iso) {
  if (!iso) return '';
  const m = String(iso).match(/T(\d{2}):(\d{2})/);
  if (!m) return '';
  let h = Number(m[1]);
  const min = m[2];
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${min} ${ap}`;
}

export function fmtShortDate(isoDate) {
  if (!isoDate) return '';
  const dt = new Date(`${isoDate}T12:00:00`);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function fmtLongDate(isoDate) {
  if (!isoDate) return '';
  const dt = new Date(`${isoDate}T12:00:00`);
  return dt.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

export function fmtRelTime(isoUtc) {
  if (!isoUtc) return 'Never';
  const diffSec = Math.max(0, (Date.now() - new Date(isoUtc).getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function fmtVal(value, unit) {
  const n = Number(value);
  if (Number.isNaN(n)) return `${value} ${unit || ''}`.trim();
  const str = unit === 'steps' || unit === 'ml' || unit === 'ms' ? Math.round(n).toLocaleString() : Number(n.toFixed(2)).toString();
  return `${str} ${unit || ''}`.trim();
}

export function toast(message, actionLabel = null, onAction = null, duration = 4200) {
  const host = document.getElementById('toast-host');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(message)}</span>`;
  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.textContent = actionLabel;
    btn.onclick = () => {
      onAction();
      el.remove();
    };
    el.appendChild(btn);
  }
  host.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

// Drawer
export function openDrawer(title, html) {
  const backdrop = document.getElementById('drawer-backdrop');
  const drawer = document.getElementById('drawer');
  document.getElementById('drawer-title').textContent = title;
  document.getElementById('drawer-body').innerHTML = html;
  backdrop.hidden = false;
  requestAnimationFrame(() => drawer.classList.add('open'));
  drawer.setAttribute('aria-hidden', 'false');
  return document.getElementById('drawer-body');
}

export function closeDrawer() {
  const backdrop = document.getElementById('drawer-backdrop');
  const drawer = document.getElementById('drawer');
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  setTimeout(() => { backdrop.hidden = true; }, 220);
}

// Modal
export function openModal(title, html) {
  const backdrop = document.getElementById('modal-backdrop');
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = html;
  backdrop.hidden = false;
  return document.getElementById('modal-body');
}

export function closeModal() {
  document.getElementById('modal-backdrop').hidden = true;
}

// Tooltip binding for SVG charts
export function bindTooltips(container) {
  const tip = document.getElementById('chart-tooltip');
  if (!tip) return;
  container.querySelectorAll('[data-tip]').forEach((el) => {
    el.addEventListener('mouseenter', (e) => {
      tip.innerHTML = el.dataset.tip;
      tip.hidden = false;
      moveTip(e);
    });
    el.addEventListener('mousemove', moveTip);
    el.addEventListener('mouseleave', () => {
      tip.hidden = true;
    });
  });

  function moveTip(e) {
    const pad = 14;
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    const rect = tip.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 10) x = e.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 10) y = e.clientY - rect.height - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  }
}

export function downloadTextFile(filename, content, mime = 'text/plain') {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 500);
}
