// Google sign-in plus a live backup of the data to the user's Google Drive (port of CloudBackup.kt).
//
// The file is studytrack.json in Drive's hidden appDataFolder — the same file the Android app writes,
// because both apps belong to the same Google Cloud project. One dated copy per day is kept too (7 days).
//
// Sign-in uses Google's OAuth redirect (implicit) flow rather than a popup: popups are unreliable in an
// iPad home-screen app, while a same-window redirect always works. Access tokens last an hour; when one
// expires the app silently gets a new one (prompt=none) at the next natural moment, and every change is
// kept on the device in the meantime, so nothing is lost while offline or signed out.

import { DRIVE_SCOPE, GOOGLE_CLIENT_ID } from './config.js';
import { decode, encode } from './model.js';
import { Store } from './store.js';
import { Time } from './time.js';

const MAIN = 'studytrack.json';
const DAILY_PREFIX = 'studytrack-';
const KEEP_DAILY = 7;
const DEBOUNCE_MS = 4000;
const RETRY_MS = 60_000;
const KEY = 'studytrack.cloud.v1';
const NO_DRIVE = 'Drive access wasn\'t allowed. Sign in again and tick "See, create, and delete its own configuration data in your Google Drive".';

// Persisted bookkeeping: { email, token, exp, fileId, remoteVersion, dirty, lastUpload, daily }
let s = load();
let timer = null;
let busy = false;
const listeners = new Set();

/** UI-facing state. status: 'off' | 'idle' | 'busy' | 'error' | 'reconnect' | 'choose' */
export const Cloud = {
  status: s.email ? 'idle' : 'off',
  message: '',
  cloudTime: 0,
  get email() { return s.email || null; },
  get lastUpload() { return s.lastUpload || 0; },
  get dirty() { return !!s.dirty; },
  get configured() { return !!GOOGLE_CLIENT_ID; },

  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  /** Call once at startup, after Store.init(). Handles a returning OAuth redirect. */
  async init() {
    Store.subscribe((before, after, meta) => { if (!meta.remote) this.changed(); });
    const handled = await handleRedirect();
    if (!s.email) return set('off');
    if (!handled) await this.sync({ auto: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.sync({ auto: true });
      else if (s.dirty && tokenValid()) flush(); // best effort before the app is hidden
    });
    window.addEventListener('online', () => this.sync({ auto: true }));
  },

  /** Called after every local change: upload a few seconds after the last edit. */
  changed() {
    if (!s.email) return;
    s.dirty = true; persist();
    schedule(DEBOUNCE_MS);
    emit();
  },

  /** Full-page redirect to Google's account picker + consent screen. */
  signIn() {
    if (!GOOGLE_CLIENT_ID) return set('error', 'Google sign-in isn\'t set up for this web app yet (no OAuth client ID).');
    redirect({ prompt: 'select_account consent' });
  },

  /** Silent token renewal (no screens if the user is still signed in to Google in this browser). */
  reconnect() { redirect({ prompt: 'none', login_hint: s.email || undefined }); },

  /**
   * Forgets the account on this device only. The token is deliberately not revoked: Google grants access per
   * Cloud project, so revoking here would also cut off the phone app (it shares the project).
   */
  async signOut() {
    clearTimeout(timer);
    s = {}; persist();
    set('off');
  },

  backupNow() { return run(async () => { await upload(); }); },

  restoreNow() {
    return run(async () => {
      const m = await findMain();
      if (!m) throw new Error('No backup on Google Drive yet');
      await restore(m);
    });
  },

  /** Resolves the 'choose' state: true loads Drive's copy, false overwrites it with this device's data. */
  choose(useCloud) {
    return run(async () => {
      if (useCloud) { const m = await findMain(); if (!m) throw new Error('The Drive backup is gone'); await restore(m); }
      else await upload();
    });
  },

  /**
   * Two-device sync: pull Drive's copy when another device changed it and this one has nothing new,
   * push when only this device changed, ask when both did.
   */
  sync({ auto = false } = {}) {
    if (!s.email || busy) return;
    if (!navigator.onLine) return set(s.dirty ? 'error' : 'idle', s.dirty ? 'Offline — changes are saved on this iPad and will upload later' : '');
    if (!tokenValid()) {
      // Renew silently once per app session; after that, wait for a tap on "Reconnect".
      if (auto && !sessionStorage.getItem('st.reconnected')) { sessionStorage.setItem('st.reconnected', '1'); return this.reconnect(); }
      return set('reconnect', 'Google Drive needs a quick reconnect');
    }
    return run(async () => {
      const m = await findMain();
      if (!m) { await upload(); return; }
      if (m.version === s.remoteVersion) { if (s.dirty) await upload(); return; }
      if (!s.remoteVersion && isEmpty(Store.data)) { await restore(m); return; }
      if (!s.dirty && s.remoteVersion) { await restore(m); return; }
      Cloud.cloudTime = m.modified;
      throw Object.assign(new Error('choose'), { choose: true });
    });
  },
};

// ---- flow ----

async function run(job) {
  if (busy) return;
  busy = true; set('busy');
  try {
    await job();
    set('idle');
  } catch (e) {
    if (e.choose) set('choose');
    else if (e.status === 401 || e.reconnect) { s.token = null; persist(); set('reconnect', 'Google Drive needs a quick reconnect'); }
    else if (e instanceof TypeError) { set('error', 'No internet connection — will retry'); schedule(RETRY_MS); }
    else set('error', e.message || String(e));
  } finally {
    busy = false; emit();
  }
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!s.email || !s.dirty) return;
    if (!tokenValid()) return set('reconnect', 'Google Drive needs a quick reconnect');
    if (Cloud.status === 'choose') return;
    run(async () => {
      // Never overwrite changes another device made since our last sync.
      const m = await findMain();
      if (m && s.remoteVersion && m.version !== s.remoteVersion) { Cloud.cloudTime = m.modified; throw Object.assign(new Error('choose'), { choose: true }); }
      await upload();
    });
  }, ms);
}

/** Upload without waiting for the debounce (page being hidden). */
function flush() { clearTimeout(timer); run(upload); }

async function upload() {
  const body = encode(Store.data);
  let id = s.fileId || (await findMain())?.id;
  let meta;
  if (id) {
    try { meta = await api('PATCH', `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media&fields=id,version,modifiedTime`, body, 'application/json'); }
    catch (e) { if (e.status === 404) id = null; else throw e; }
  }
  if (!id) meta = await create(MAIN, body);
  s.fileId = meta.id; s.remoteVersion = meta.version; s.dirty = false; s.lastUpload = Date.now();
  persist();
  await daily(body).catch(e => console.warn('daily copy', e));
}

/** One dated copy per day (shared with the phone, so check Drive rather than local memory). */
async function daily(body) {
  const today = Time.fmt('yyyy-MM-dd', Date.now());
  if (s.daily === today) return;
  const name = `${DAILY_PREFIX}${today}.json`;
  const copies = await list(`name contains '${DAILY_PREFIX}'`);
  if (!copies.some(f => f.name === name)) await create(name, body);
  s.daily = today; persist();
  const old = copies.filter(f => f.name !== MAIN && f.name !== name).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(KEEP_DAILY - 1);
  for (const f of old) await api('DELETE', `https://www.googleapis.com/drive/v3/files/${f.id}`).catch(() => {});
}

async function restore(m) {
  const text = await api('GET', `https://www.googleapis.com/drive/v3/files/${m.id}?alt=media`, null, null, true);
  const d = decode(text);
  // In step with Drive now, so the card shows this as the last sync.
  s.fileId = m.id; s.remoteVersion = m.version; s.dirty = false; s.lastUpload = Date.now(); persist();
  Store.replaceAll(d, { remote: true });
}

async function findMain() {
  const q = encodeURIComponent(`name = '${MAIN}' and trashed = false`);
  const r = await api('GET', `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,version,modifiedTime)&orderBy=modifiedTime%20desc`);
  const f = r.files?.[0];
  return f ? { id: f.id, version: f.version, modified: Date.parse(f.modifiedTime) || 0 } : null;
}

async function list(query) {
  const q = encodeURIComponent(`${query} and trashed = false`);
  const r = await api('GET', `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name)&pageSize=100`);
  return r.files || [];
}

async function create(name, body) {
  const boundary = 'studytrack' + Date.now();
  const meta = JSON.stringify({ name, parents: ['appDataFolder'] });
  const payload = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
  return api('POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version,modifiedTime', payload, `multipart/related; boundary=${boundary}`);
}

async function api(method, url, body = null, type = null, text = false) {
  if (!tokenValid()) throw Object.assign(new Error('Google Drive needs a quick reconnect'), { reconnect: true });
  const headers = { Authorization: `Bearer ${s.token}` };
  if (type) headers['Content-Type'] = type;
  const r = await fetch(url, { method, headers, body });
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { msg = (await r.json()).error?.message || msg; } catch {}
    if (r.status === 403 && /insufficient/i.test(msg)) msg = NO_DRIVE;
    throw Object.assign(new Error(msg), { status: r.status });
  }
  if (method === 'DELETE') return null;
  return text ? r.text() : r.json();
}

// ---- OAuth redirect ----

/** Must match an Authorized redirect URI of the web client exactly (…/app/ or http://localhost:5180/). */
function redirectUri() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

function redirect(extra) {
  const nonce = Math.random().toString(36).slice(2);
  sessionStorage.setItem('st.oauth', nonce);
  const p = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: `${DRIVE_SCOPE} email profile`,
    include_granted_scopes: 'true',
    state: nonce,
  });
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p);
}

/** Reads the token Google put in the URL fragment after a redirect. Returns true if one was handled. */
async function handleRedirect() {
  if (!location.hash.includes('access_token=') && !location.hash.includes('error=')) return false;
  const p = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
  if (p.get('state') !== sessionStorage.getItem('st.oauth')) return false;
  sessionStorage.removeItem('st.oauth');
  const err = p.get('error');
  if (err) {
    if (s.email && /interaction_required|login_required|consent_required/.test(err)) set('reconnect', 'Google Drive needs a quick reconnect');
    else if (err !== 'access_denied') set('error', `Google sign-in failed (${err})`);
    else set(s.email ? 'idle' : 'off');
    return true;
  }
  if (!(p.get('scope') || '').split(' ').includes(DRIVE_SCOPE)) { set('error', NO_DRIVE); return true; }
  s.token = p.get('access_token');
  s.exp = Date.now() + (Number(p.get('expires_in')) || 3600) * 1000 - 60_000;
  sessionStorage.removeItem('st.reconnected');
  try {
    const who = await api('GET', 'https://www.googleapis.com/oauth2/v3/userinfo');
    if (s.email && who.email !== s.email) { s.fileId = null; s.remoteVersion = null; }
    s.email = who.email;
  } catch (e) { set('error', e.message); persist(); return true; }
  persist();
  await Cloud.sync();
  return true;
}

// ---- helpers ----

function tokenValid() { return !!s.token && Date.now() < (s.exp || 0); }

function isEmpty(d) {
  return !d.sessions.length && !d.notes.length && !d.cards.length && d.exams.every(e => !e.subjects.length);
}

function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function persist() { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }

function set(status, message = '') { Cloud.status = status; Cloud.message = message; emit(); }
function emit() { for (const fn of listeners) { try { fn(Cloud); } catch (e) { console.error(e); } } }
