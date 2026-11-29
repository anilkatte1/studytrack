// Settings (port of SettingsScreen.kt) and the import flow (port of ImportDialog.kt).
//
// A full-screen page layer over the tabs. App.ui.page = 'settings' while it is open so the shell reopens it
// after the Google sign-in redirect; the sub-page (General, Rearrange, Backup) is remembered for the same reason.
//
// Web differences: "Widgets" became "Notifications" (no home-screen widgets on iPad); the Android
// "Automatic daily backup to Downloads" became "Download backup file" (Drive keeps the dated daily copies).

import { App, html, raw, icon, sheet, dialog, prompt, confirm, alertBox, saveFile, pickFile, pct } from '../ui/app.js';
import { Repo, Store } from '../core/store.js';
import { Cloud } from '../core/cloud.js';
import { Alerts } from '../core/alerts.js';
import { APP_VERSION } from '../core/config.js';
import { examProgress } from '../core/model.js';
import { Time } from '../core/time.js';
import { parseImport } from '../core/importer.js';
import * as SubjectScreen from './subject.js'; // openTimerSettings(accent)

const PAGE_KEY = 'studytrack.settings.page';
const MAIN = 0, GENERAL = 1, REARRANGE = 2, BACKUP = 3;
const GOLD = '#F5B301';

let layerId = null;

/** Opens Settings (no-op when it is already open). */
export function open() {
  if (layerId && App.layers.some(l => l.id === layerId)) return;
  const st = { page: loadPage() };
  const setPage = p => { st.page = p; savePage(p); document.querySelector('.settings-scroll')?.scrollTo?.(0, 0); };
  const unsubscribe = Cloud.subscribe(() => App.render());
  App.ui.page = 'settings';

  layerId = App.push({
    kind: 'page', cls: 'settings-layer',
    onClose() { unsubscribe(); layerId = null; App.ui.page = null; savePage(MAIN); App.saveUi(); },
    render: ctx => html`<div class="page-scroll settings-scroll"><div class="settings">
      <button class="set-back" data-act="setBack" aria-label="Back">${raw(icon('ArrowBack', 26))}</button>
      ${st.page === GENERAL ? generalPage(ctx) : st.page === REARRANGE ? rearrangePage(ctx) : st.page === BACKUP ? backupPage(ctx) : mainPage(ctx)}
    </div></div>`,
    actions: {
      setBack() { if (st.page !== MAIN) setPage(MAIN); else App.pop(layerId); },
      setPage(el) { setPage(+el.dataset.page); },

      // ---- main page ----
      setTheme() { themeSheet(); },
      setNotify() { notifications(); },
      setTimer() {
        if (SubjectScreen.openTimerSettings) SubjectScreen.openTimerSettings('var(--primary)');
        else App.toast('Timer settings are not available yet');
      },
      setRename(el, ev, ctx) {
        const exam = ctx.exam;
        if (exam) prompt({ title: 'Rename', label: 'Name', initial: exam.name, onDone: n => { if (n) Repo.renameExam(exam.id, n); } });
      },
      setDelete(el, ev, ctx) {
        const exam = ctx.exam;
        if (exam) confirm({ title: `Delete ${exam.name}?`, text: 'All its subjects, study time, notes and cards will be removed.', onDone: ok => { if (ok) Repo.deleteExam(exam.id); } });
      },
      setExport() { exportData('studytrack-backup.json'); return false; },
      setImport() { importFile(); return false; },

      // ---- general ----
      setToggle(el) {
        const k = el.dataset.k;
        Repo.setSettings(s => ({ ...s, [k]: !s[k] }));
      },

      // ---- rearrange ----
      moveExam(el) { Repo.moveExam(+el.dataset.id, +el.dataset.d); },
      moveSubject(el, ev, ctx) { if (ctx.exam) Repo.moveSubject(ctx.exam.id, +el.dataset.id, +el.dataset.d); },

      // ---- backup ----
      gSignIn() {
        if (Cloud.status === 'busy') return;
        App.ui.page = 'settings'; App.saveUi(); savePage(BACKUP);
        Cloud.signIn();
      },
      gReconnect() { App.saveUi(); savePage(BACKUP); Cloud.reconnect(); },
      gBackup() { if (Cloud.status !== 'busy') Cloud.backupNow(); },
      gRestore() {
        if (Cloud.status === 'busy') return;
        confirm({ title: 'Restore from Google Drive?', text: 'This iPad\'s StudyTrack data will be replaced by the copy on Drive.', action: 'Restore', onDone: ok => { if (ok) Cloud.restoreNow(); } });
      },
      gSignOut() {
        confirm({ title: 'Sign out of Google?', text: 'Backups stop. Your data stays on this iPad and on Drive.', action: 'Sign out', onDone: ok => { if (ok) Cloud.signOut(); } });
      },
      fileBackup() { exportData(`studytrack-backup-${Time.fmt('yyyyMMdd-HHmm', Date.now())}.json`); return false; },
      fileRestore() { importFile(); return false; },
    },
  });
  return layerId;
}

function loadPage() { try { const p = +sessionStorage.getItem(PAGE_KEY); return p >= 0 && p <= 3 ? p : MAIN; } catch { return MAIN; } }
function savePage(p) { try { sessionStorage.setItem(PAGE_KEY, String(p)); } catch {} }

// ---- building blocks (Group / Divider / Item / Header / Toggle in the Kotlin) ----

const group = rows => html`<div class="group">${rows}</div>`;
const divider = raw('<div class="divider"></div>');

/** TrackIt row: 70 dp tall, 22 dp icon at x40, 16 sp medium label at x83, chevron at the right. */
const item = (ic, label, act, attrs = '') =>
  html`<button class="row-item" data-act="${act}" ${raw(attrs)}>${raw(icon(ic, 22))}<span class="grow">${label}</span>${raw(icon('KeyboardArrowRight', 24))}</button>`;

const header = (ic, label) =>
  html`<div class="set-header">${raw(icon(ic, 24))}<span>${label}</span></div>${divider}`;

const toggle = (label, key, value) =>
  html`<label class="set-toggle"><span class="grow">${label}</span>
    <span class="switch" style="--accent:var(--primary)"><input type="checkbox" data-change="setToggle" data-k="${key}" ${value ? raw('checked') : ''}><span></span></span></label>`;

const spacer = h => raw(`<div style="height:${h}px"></div>`);

// ---- pages ----

// The plan card sits in the same slot as TrackIt's: a 75 dp row under the logo (everything here is free).
function mainPage(ctx) {
  const exam = ctx.exam;
  return html`
    <div class="set-logo">
      <div class="set-logo-box">${raw(LOGO)}</div>
      <span>StudyTrack</span>
    </div>
    <div class="panel set-plan">
      ${raw(icon('WorkspacePremium', 24, `style="color:${GOLD}"`))}
      <span class="set-plan-name">StudyTrack <b style="color:${GOLD}">Complete</b></span>
      <span class="set-plan-free">FREE</span>
    </div>
    ${group([item('Palette', 'Theme', 'setTheme'), divider, item('Notifications', 'Notifications', 'setNotify')])}
    ${spacer(16)}
    ${group([
      item('Settings', 'General Settings', 'setPage', `data-page="${GENERAL}"`), divider,
      item('Timer', 'Timer & Pomodoro', 'setTimer'), divider,
      item('Reorder', 'Rearrange', 'setPage', `data-page="${REARRANGE}"`),
    ])}
    ${spacer(16)}
    ${exam ? group([item('Edit', `Rename "${exam.name}"`, 'setRename'), divider, item('Delete', `Delete "${exam.name}"`, 'setDelete')]) : ''}
    ${spacer(16)}
    ${group([
      item('CloudUpload', 'Backup & Restore', 'setPage', `data-page="${BACKUP}"`), divider,
      item('Upload', 'Export Data', 'setExport'), divider,
      item('Download', 'Import Data', 'setImport'),
    ])}
    <p class="set-footer muted">Version ${APP_VERSION} · ${Cloud.email ? 'backed up to Google Drive' : 'all data stays on this iPad'}</p>`;
}

function generalPage(ctx) {
  const s = ctx.settings;
  return html`
    <div class="set-hero">${raw(icon('Settings', 72))}<h1>General Settings</h1></div>
    ${group([header('Settings', 'App Features'), toggle('Flashcards', 'flashcards', s.flashcards), toggle('Notes', 'notes', s.notes)])}
    ${spacer(12)}
    ${group([header('Info', 'Start Screen'), toggle('Open on Schedule', 'openOnSchedule', s.openOnSchedule)])}`;
}

/** Reorder exams and the current exam's subjects. */
function rearrangePage(ctx) {
  const d = ctx.d, exam = ctx.exam;
  const moveRow = (label, bold, act, id) => html`<div class="set-move ${bold ? 'bold' : ''}" data-key="${id}">
      <span class="grow">${label}</span>
      <button class="icon-btn" data-act="${act}" data-id="${id}" data-d="-1" aria-label="Move up">${raw(icon('ArrowUpward', 24))}</button>
      <button class="icon-btn" data-act="${act}" data-id="${id}" data-d="1" aria-label="Move down">${raw(icon('ArrowDownward', 24))}</button>
    </div>`;
  return html`
    <h1 class="set-title">Reorder</h1>
    ${group(d.exams.map((e, i) => html`${i > 0 ? divider : ''}${moveRow(e.name, true, 'moveExam', e.id)}`))}
    ${exam ? html`<p class="set-sub muted">${exam.name}</p>
      ${exam.subjects.length ? group(exam.subjects.map((s, i) => html`${i > 0 ? divider : ''}${moveRow(s.name, false, 'moveSubject', s.id)}`)) : ''}` : ''}`;
}

function backupPage() {
  return html`
    <h1 class="set-title">Backup &amp; Restore</h1>
    ${googleBackup()}
    ${spacer(24)}
    ${group([
      item('Download', 'Download backup file', 'fileBackup'), divider,
      item('Restore', 'Restore from a backup file', 'fileRestore'),
    ])}
    <p class="set-note muted">Saves all your StudyTrack data as a .json file (Files, iCloud Drive …). It can be restored here or in the Android app.</p>`;
}

/** Google account card: sign in, then every change is copied to the user's Google Drive. */
function googleBackup() {
  const who = Cloud.email;
  const st = Cloud.status;
  const busy = st === 'busy';
  const failed = (st === 'error' || st === 'reconnect') && Cloud.message;
  const line = busy ? 'Working…'
    : who == null ? 'Sign in to back up every change to your Google Drive'
    : Cloud.lastUpload === 0 ? 'Not backed up yet'
    : 'Backed up ' + Time.fmt('yyyy-MM-dd HH:mm:ss', Cloud.lastUpload);
  const rows = who == null
    ? [item('Login', 'Sign in with Google', 'gSignIn', Cloud.configured ? '' : 'disabled')]
    : [
      ...(st === 'reconnect' ? [item('Sync', 'Reconnect Google Drive', 'gReconnect'), divider] : []),
      item('CloudUpload', 'Back up to Drive now', 'gBackup'), divider,
      item('CloudDownload', 'Restore from Drive', 'gRestore'), divider,
      item('Logout', 'Sign out', 'gSignOut'),
    ];
  return html`
    ${group(html`
      <div class="g-head">
        <span class="g-avatar">${raw(icon('AccountCircle', 36))}</span>
        <div class="grow"><div class="g-who">${who || 'Google Drive backup'}</div><div class="g-line muted">${line}</div></div>
        ${busy ? raw('<span class="g-spin" role="progressbar" aria-label="Working"></span>') : ''}
      </div>
      ${failed ? html`<p class="g-error">${Cloud.message}</p>` : ''}
      ${!Cloud.configured && who == null ? html`<p class="g-config muted">Google sign-in isn't configured yet for this web app.</p>` : ''}
      ${divider}${rows}`)}
    <p class="set-note muted">Stored in StudyTrack's private folder in your Google Drive (only this app can see it). A dated copy is also kept for each of the last 7 days.</p>`;
}

// ---- sheets and flows ----

function themeSheet() {
  const modes = [[0, 'BrightnessAuto', 'System'], [1, 'LightMode', 'Light'], [2, 'DarkMode', 'Dark']];
  const id = sheet({
    cls: 'surface theme-sheet',
    actions: { themePick(el) { const m = +el.dataset.m; Repo.setSettings(s => ({ ...s, theme: m })); App.pop(id); } },
    body: ctx => html`<div class="theme-title">Options</div>
      <div class="theme-list">${modes.map(([m, ic, label]) => html`
        <button class="panel theme-opt ${ctx.settings.theme === m ? 'on' : ''}" data-act="themePick" data-m="${m}">${raw(icon(ic, 24))}<span>${label}</span></button>`)}
        <div style="height:24px"></div></div>`,
  });
}

/** Replaces Android's "Widgets": turn on alert notifications, with a test chime so the sound can be checked. */
async function notifications() {
  Alerts.test(); // straight from the tap, so iPad lets the audio play
  let r;
  try { r = await Alerts.enableNotifications(); } catch { r = 'unsupported'; }
  const text = {
    granted: 'Notifications are on. Pomodoro, focus and schedule alerts appear while StudyTrack is open, with the chime you just heard.',
    denied: 'Notifications are blocked for StudyTrack. Allow them in the iPad\'s Settings ▸ Notifications ▸ StudyTrack. Alerts still show inside the app with the chime you just heard.',
    default: 'Notifications weren\'t allowed. Alerts still show inside the app with the chime you just heard.',
    unsupported: 'This browser can\'t show notifications. On iPad, add StudyTrack to the Home Screen (Share ▸ Add to Home Screen) and open it from there. Alerts still show inside the app with the chime you just heard.',
  }[r] || String(r);
  alertBox('Notifications', text);
}

async function exportData(name) {
  try { if (await saveFile(name, Store.exportJson())) App.toast('Backup saved'); }
  catch (e) { App.toast('Export failed: ' + (e?.message || e), 4000); }
}

/** Import Data: pick a TrackIt export (.isar) or a StudyTrack backup (.json), preview it, then Replace / Add. */
export async function importFile() {
  const f = await pickFile();
  if (!f) return;
  // Reading…
  const reading = dialog({
    title: 'Reading file…', dismissable: false,
    body: html`<div class="imp-reading"><span class="g-spin big"></span></div>`,
    buttons: [],
  });
  await new Promise(r => setTimeout(r, 50)); // let the dialog paint before the (synchronous) parse
  let p = null, error = null;
  try { p = parseImport(f.bytes); } catch (e) { error = e?.message || e?.name || String(e); }
  App.pop(reading);
  if (error != null) { alertBox('Can\'t import this file', error); return; }
  importPreview(p);
}

function importPreview(p) {
  const d = Store.data;
  const hasData = d.sessions.length > 0 || d.exams.some(e => e.subjects.length > 0) || d.notes.length > 0 || d.cards.length > 0;
  const finish = replace => {
    App.pop(id);
    Store.applyImport(p, replace);
    alertBox('Import complete', `${p.exams.length} exam(s), ${p.sessions.length} study sessions (${Time.dh(p.totalMs)}) imported.`);
  };
  const buttons = [];
  // A StudyTrack backup reuses its ids, so it can only replace.
  if (hasData && p.fullBackup == null) buttons.push({ label: 'Add', act: 'impAdd' });
  buttons.push({ label: 'Cancel', act: 'impCancel' });
  buttons.push({ label: hasData ? 'Replace' : 'Import', act: 'impReplace' });
  const id = dialog({
    title: `Import ${p.source}?`, cls: 'imp-dialog',
    actions: { impReplace: () => finish(true), impAdd: () => finish(false), impCancel: () => App.pop(id) },
    body: html`<div class="imp-body">
      ${p.exams.map(e => html`<b>${e.name}</b>
        <span class="muted">${e.subjects.length} subject(s) · ${e.subjects.reduce((a, s) => a + s.chapters.length, 0)} chapters/topics · ${pct(examProgress(e))} complete</span>`)}
      <span class="imp-gap">${p.sessions.length} study sessions · ${Time.dh(p.totalMs)} total</span>
      ${p.notes.length ? html`<span>${p.notes.length} notes</span>` : ''}
      ${p.cards.length ? html`<span>${p.cards.length} flashcards</span>` : ''}
      ${p.events.length ? html`<span>${p.events.length} schedule blocks</span>` : ''}
      ${hasData ? html`<span class="muted imp-gap">Replace removes what is in StudyTrack now. Add keeps it and puts the import next to it.</span>` : ''}
    </div>`,
    buttons,
  });
}

/** ic_launcher_fg (108 dp viewport) drawn at 71 dp, as the Android logo row does. */
const LOGO = `<svg width="71" height="71" viewBox="0 0 108 108" aria-hidden="true">
  <path fill="#fff" d="M34,62h9a2,2 0,0 1,2 2v12h-13v-12a2,2 0,0 1,2 -2z"/>
  <path fill="#fff" d="M50,52h9a2,2 0,0 1,2 2v22h-13v-22a2,2 0,0 1,2 -2z"/>
  <path fill="#fff" d="M66,42h9a2,2 0,0 1,2 2v32h-13v-32a2,2 0,0 1,2 -2z"/>
  <path fill="none" stroke="#B6F23A" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" d="M32,46l9,8l18,-20"/></svg>`;
