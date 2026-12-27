// Local-First Account Auth & Cross-Device Sync Bridge
// - Per-account isolated local storage (never loses offline data)
// - Salted SHA-256 password hashing (Web Crypto)
// - Merge-safe sync bundles for phone APK <-> web version syncing

const ACCOUNTS_KEY = 'cadence_accounts_v1';
const SESSION_KEY = 'cadence_session_v1';
const LEGACY_DB_KEY = 'cadence_standalone_db_v1';

function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(arr);
  else for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function makeUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${randomHex(4)}-${randomHex(2)}-4${randomHex(2).slice(1)}-${randomHex(2)}-${randomHex(6)}`;
}

async function hashPassword(password, salt) {
  const input = `${salt}:${password}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback for non-secure HTTP contexts where crypto.subtle is unavailable
  let h1 = 0xdeadbeef ^ input.length, h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function loadAccounts() {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveAccounts(list) {
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list));
}

export function getActiveSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function getActiveUser() {
  const sess = getActiveSession();
  if (!sess) return null;
  if (sess.mode === 'guest') {
    return { id: 'guest', name: 'Local Guest', email: 'Stored on this device', mode: 'guest', syncKey: '', syncEndpoint: '' };
  }
  const acc = loadAccounts().find((a) => a.id === sess.userId);
  return acc ? { ...acc, mode: 'account' } : null;
}

export function getStorageKeyForActiveSession() {
  const sess = getActiveSession();
  if (!sess || sess.mode === 'guest') return LEGACY_DB_KEY;
  return `cadence_db_${sess.userId}`;
}

export async function signUp({ name, email, password, seedDemo = false }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim() || cleanEmail.split('@')[0] || 'Athlete';
  if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Enter a valid email address.');
  if (String(password || '').length < 4) throw new Error('Password must be at least 4 characters.');

  const accounts = loadAccounts();
  if (accounts.some((a) => a.email === cleanEmail)) {
    throw new Error('An account with this email already exists on this device. Switch to Sign In.');
  }

  const salt = randomHex(12);
  const passwordHash = await hashPassword(password, salt);
  const user = {
    id: makeUuid(),
    name: cleanName,
    email: cleanEmail,
    salt,
    passwordHash,
    syncKey: `csync_${randomHex(16)}`,
    syncEndpoint: '',
    createdAt: new Date().toISOString(),
    lastSyncedAt: null,
  };
  accounts.push(user);
  saveAccounts(accounts);
  localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: user.id, mode: 'account', seedDemo: Boolean(seedDemo) }));
  return user;
}

export async function signIn({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const accounts = loadAccounts();
  const user = accounts.find((a) => a.email === cleanEmail);
  if (!user) throw new Error('No account found for that email on this device. Create one instead.');
  const check = await hashPassword(password, user.salt);
  if (check !== user.passwordHash) throw new Error('Incorrect password.');
  localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: user.id, mode: 'account' }));
  return user;
}

export function continueAsGuest() {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: 'guest', mode: 'guest' }));
  return getActiveUser();
}

export function signOut() {
  localStorage.removeItem(SESSION_KEY);
}

export function updateAccountMeta(userId, patch) {
  if (!userId || userId === 'guest') return null;
  const accounts = loadAccounts();
  const acc = accounts.find((a) => a.id === userId);
  if (!acc) return null;
  Object.assign(acc, patch);
  saveAccounts(accounts);
  return acc;
}

// Merge-safe bundle export/import for phone APK <-> desktop/web sync
export function buildSyncBundle(db, user) {
  const hById = new Map(db.habits.map((h) => [h.id, h.slug]));
  return {
    app: 'Cadence',
    format: 'cadence-sync-v1',
    account: user ? { id: user.id, email: user.email, name: user.name } : null,
    exported_at: new Date().toISOString(),
    settings: db.settings || {},
    habits: db.habits || [],
    logs: (db.logs || []).map((l) => ({
      ...l,
      habit_slug: hById.get(l.habit_id) || 'custom',
    })),
    activity_mappings: db.activity_mappings || [],
  };
}

export function mergeSyncBundle(db, bundle) {
  const incomingHabits = Array.isArray(bundle?.habits) ? bundle.habits : [];
  const incomingLogs = Array.isArray(bundle?.logs) ? bundle.logs : [];
  const slugToLocalId = new Map(db.habits.map((h) => [h.slug, h.id]));
  const incomingIdToSlug = new Map(incomingHabits.map((h) => [h.id, h.slug]));

  let habitsAdded = 0;
  for (const ih of incomingHabits) {
    if (!ih?.slug) continue;
    if (!slugToLocalId.has(ih.slug)) {
      const id = db.seq.habit++;
      db.habits.push({ ...ih, id });
      slugToLocalId.set(ih.slug, id);
      habitsAdded++;
    }
  }

  const existingKeys = new Set(
    db.logs.map((l) => {
      if (l.external_id) return `ext:${l.source}:${l.external_id}`;
      const slug = db.habits.find((h) => h.id === l.habit_id)?.slug || '';
      return `sig:${slug}|${l.logged_at}|${l.value}|${l.unit}`;
    })
  );

  let logsAdded = 0, skipped = 0;
  for (const il of incomingLogs) {
    const slug = il.habit_slug || incomingIdToSlug.get(il.habit_id) || 'custom';
    let localHid = slugToLocalId.get(slug);
    if (!localHid) {
      localHid = db.seq.habit++;
      db.habits.push({
        id: localHid, slug, name: slug.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        category: 'Custom', icon: 'sparkles', color: '#1F7A5C', unit: il.unit || 'times',
        target_value: 1, target_period: 'daily', frequency_per_week: 5, kind: 'positive',
        synonyms: [slug.replace(/_/g, ' ')], archived: 0, created_at: new Date().toISOString(),
      });
      slugToLocalId.set(slug, localHid);
      habitsAdded++;
    }
    const key = il.external_id
      ? `ext:${il.source || 'manual'}:${il.external_id}`
      : `sig:${slug}|${il.logged_at}|${il.value}|${il.unit}`;
    if (existingKeys.has(key)) { skipped++; continue; }
    existingKeys.add(key);
    const { habit_slug, ...clean } = il;
    db.logs.push({ ...clean, id: db.seq.log++, habit_id: localHid });
    logsAdded++;
  }
  return { habitsAdded, logsAdded, skipped };
}

export async function pushPullCloudSync(endpoint, user, localBundle) {
  const base = String(endpoint || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Enter a sync server URL first (e.g. http://192.168.1.10:8787).');
  const res = await fetch(`${base}/api/cloud/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Cadence-Sync-Email': user.email || '',
    },
    body: JSON.stringify({
      email: user.email || `${user.id}@local`,
      password_hash: user.passwordHash || '',
      user_id: user.id,
      name: user.name,
      bundle: localBundle,
    }),
  });
  if (!res.ok) {
    let msg = `Sync failed (${res.status})`;
    try { const e = await res.json(); if (e.error) msg = e.error; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

export function renderAuthScreen(onDone) {
  const host = document.getElementById('auth-screen');
  if (!host) return;
  const hasAccounts = loadAccounts().length > 0;
  let mode = hasAccounts ? 'signin' : 'signup';

  const draw = (errMsg = '') => {
    host.hidden = false;
    host.innerHTML = `
      <div class="auth-card">
        <div class="auth-brand">
          <div class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 28 28" width="24" height="24" fill="none">
              <circle cx="14" cy="14" r="10.5" stroke="currentColor" stroke-width="2.2" opacity="0.28"/>
              <path d="M5.5 15.5h4.2l2.4-6.2 3.8 11.4 2.6-6.2h4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <h1>Cadence</h1>
          <p>Simple phrase habit tracking, deep analytics &amp; offline-first sync across phone and web.</p>
        </div>

        <div class="auth-tabs" role="tablist">
          <button type="button" class="${mode === 'signin' ? 'active' : ''}" data-tab="signin">Sign In</button>
          <button type="button" class="${mode === 'signup' ? 'active' : ''}" data-tab="signup">Create Account</button>
        </div>

        ${errMsg ? `<div class="auth-err">${errMsg}</div>` : ''}

        <form class="form-stack" id="auth-form">
          ${mode === 'signup' ? `
            <div class="field">
              <label>Your name</label>
              <input class="input" name="name" autocomplete="name" placeholder="e.g. Alex" required />
            </div>` : ''}
          <div class="field">
            <label>Email</label>
            <input class="input" type="email" name="email" autocomplete="email" placeholder="you@example.com" required />
          </div>
          <div class="field">
            <label>Password</label>
            <input class="input" type="password" name="password" autocomplete="${mode === 'signin' ? 'current-password' : 'new-password'}" placeholder="At least 4 characters" required />
          </div>
          ${mode === 'signup' ? `
            <label class="auth-check">
              <input type="checkbox" name="seed_demo" checked />
              <span>Include 120-day sample data to explore analytics</span>
            </label>` : ''}
          <button class="btn btn-primary btn-lg" type="submit" style="width:100%;">
            ${mode === 'signin' ? 'Sign In' : 'Create Local Account'}
          </button>
        </form>

        <div class="auth-divider">or</div>

        <button class="btn" type="button" id="auth-guest" style="width:100%;">Continue as Local Guest</button>

        <p class="auth-note">
          Your account &amp; logs are stored privately on this device first (salted SHA-256 hash) and can sync to the desktop/web version anytime under <strong>Settings</strong>.
        </p>
      </div>`;

    host.querySelectorAll('[data-tab]').forEach((b) => {
      b.onclick = () => { mode = b.dataset.tab; draw(); };
    });

    host.querySelector('#auth-guest').onclick = () => {
      continueAsGuest();
      host.hidden = true;
      onDone();
    };

    host.querySelector('#auth-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        if (mode === 'signup') {
          await signUp({
            name: fd.get('name'),
            email: fd.get('email'),
            password: fd.get('password'),
            seedDemo: fd.get('seed_demo') === 'on',
          });
        } else {
          await signIn({ email: fd.get('email'), password: fd.get('password') });
        }
        host.hidden = true;
        onDone();
      } catch (err) {
        draw(String(err.message || err));
      }
    };
  };

  draw();
}
