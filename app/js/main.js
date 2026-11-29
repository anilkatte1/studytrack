// App shell: boots the store, Drive sync and alerts, renders the current tab with the bottom bar,
// the mini timer and any open layers, and keeps one clock for every live readout.

import { App, context, installEvents, miniTimerBar, html, raw, icon, dialog } from './ui/app.js';
import { morph } from './ui/dom.js';
import { openExamPicker } from './ui/shared.js';
import { Store, Repo } from './core/store.js';
import { Cloud } from './core/cloud.js';
import { Alerts, unlockAudio } from './core/alerts.js';
import { Time } from './core/time.js';
import { subjectColor } from './core/model.js';

import * as Dashboard from './screens/dashboard.js';
import * as Subject from './screens/subject.js';
import * as ScheduleScreen from './screens/schedule.js';
import * as Notes from './screens/notes.js';
import * as Cards from './screens/cards.js';
import * as Stats from './screens/stats.js';
import * as Settings from './screens/settings.js';

const TABS = [
  { id: 'Schedule', icon: 'r.CalendarViewDay', label: 'Schedule' },
  { id: 'Subjects', icon: 'r.Dashboard', label: 'Subjects' },
  { id: 'Notes', icon: 'r.Article', label: 'Notes' },
  { id: 'Cards', icon: 'r.ViewAgenda', label: 'Flashcards' },
  { id: 'Stats', icon: 'r.Analytics', label: 'Stats' },
];

function visibleTabs(s) { return TABS.filter(t => (t.id !== 'Notes' || s.notes) && (t.id !== 'Cards' || s.flashcards)); }

function currentScreen(ctx) {
  switch (ctx.ui.tab) {
    case 'Schedule': return ScheduleScreen;
    case 'Notes': return Notes;
    case 'Cards': return Cards;
    case 'Stats': return Stats;
    default: return ctx.subject ? Subject : Dashboard;
  }
}

function paint() {
  App.now = Date.now();
  const ctx = context();
  const ui = ctx.ui;
  if (ui.subjectId && !ctx.subject) ui.subjectId = null;
  const tabs = visibleTabs(ctx.settings);
  if (!tabs.some(t => t.id === ui.tab)) ui.tab = 'Subjects';
  const scr = currentScreen(context());
  App.currentScreen = scr;
  const c = context();
  const fullPage = App.layers.some(l => l.kind === 'page') || c.ui.fullPage;
  const showMini = !(c.subject && ui.tab === 'Subjects' && c.d.timer?.subjectId === c.subject.id);

  document.documentElement.style.setProperty('--accent', c.accent);
  const bannerHtml = banner();

  morph(App.root, html`
    ${bannerHtml}
    <main id="screen" class="screen screen-${scr.name || ui.tab}" data-key="screen-${ui.tab}-${c.subject ? 's' : 'd'}">${scr.render(c)}</main>
    ${fullPage ? '' : html`<nav class="bottom" data-key="bottom">
      ${showMini ? miniTimerBar(c) : ''}
      <div class="tabs">${tabs.map(t => {
        const back = c.subject && t.id === 'Schedule';
        const sel = !back && ui.tab === t.id;
        return html`<button class="tab ${sel ? 'on' : ''}" data-act="${back ? 'subjectBack' : 'tab'}" data-tab="${t.id}" aria-label="${back ? 'Back' : t.label}">
          ${raw(icon(back ? 'r.ArrowBackIos' : t.icon, back ? 24 : 34))}</button>`;
      })}</div></nav>`}
    <div id="layers" data-key="layers">${App.layers.map((l, i) => html`
      <div class="layer layer-${l.kind} ${raw(l.cls || '')}" data-key="${l.id}" ${l.kind !== 'page' ? raw('data-scrim') : ''} style="z-index:${100 + i}">
        <div class="${l.kind === 'page' ? 'page' : l.kind === 'dialog' ? 'dialog' : 'sheet'}" role="dialog" aria-modal="true">${l.render(c)}</div>
      </div>`)}</div>`);

  scr.afterRender?.(document.getElementById('screen'), c);
  for (const l of App.layers) l.afterRender?.(App.root.querySelector(`[data-key="${l.id}"]`), c);
  // Newly opened layers: focus their first field.
  for (const l of App.layers) if (l.autofocus && !l._focused) {
    l._focused = true;
    const el = App.root.querySelector(`[data-key="${l.id}"] input, [data-key="${l.id}"] textarea`);
    if (el) setTimeout(() => { el.focus(); const v = el.value; el.value = ''; el.value = v; }, 60);
  }
  // Day strips stay scrolled to today until the user scrolls them (fonts can widen them after first paint).
  for (const el of App.root.querySelectorAll('[data-scroll-end]:not([data-x-user])')) {
    el.scrollLeft = el.scrollWidth;
    if (!el.hasAttribute('data-x-hooked')) {
      el.setAttribute('data-x-hooked', '');
      const mark = () => el.setAttribute('data-x-user', '');
      el.addEventListener('pointerdown', mark, { once: true });
      el.addEventListener('wheel', mark, { once: true, passive: true });
      const ro = new ResizeObserver(() => { if (!el.hasAttribute('data-x-user')) el.scrollLeft = el.scrollWidth; });
      ro.observe(el);
      for (const c of el.children) ro.observe(c);
    }
  }
  document.body.classList.toggle('modal-open', App.layers.length > 0);
  App.saveUi();
}
App.paint = paint;

function banner() {
  if (!Cloud.email) return '';
  if (Cloud.status === 'reconnect') return html`<button class="cloud-banner" data-key="banner" data-act="cloudReconnect">${raw(icon('Sync', 18))}<span>${Cloud.message || 'Reconnect Google Drive'} — tap here</span></button>`;
  if (Cloud.status === 'error' && Cloud.message) return html`<button class="cloud-banner warn" data-key="banner" data-act="openSettings">${raw(icon('ErrorOutline', 18))}<span>${Cloud.message}</span></button>`;
  return '';
}

// ---- global actions ----

Object.assign(App.globalActions, {
  tab(el) {
    const t = el.dataset.tab;
    App.ui.tab = t;
    if (t === 'Schedule') App.ui.subjectId = null;
    document.getElementById('screen')?.scrollTo?.(0, 0);
  },
  subjectBack() { App.ui.subjectId = null; App.ui.tab = 'Subjects'; },
  openSettings() { Settings.open(); },
  examPick() { openExamPicker(); },
  miniOpen() { const t = Store.data.timer; if (t) { App.ui.subjectId = t.subjectId; App.ui.tab = 'Subjects'; } },
  miniStop(el, ev) { ev.stopPropagation(); Repo.stopTimer(); },
  miniToggle(el, ev) { ev.stopPropagation(); const t = Store.data.timer; if (!t) return; if (t.runStart === 0) Repo.resumeTimer(); else Repo.pauseTimer(); },
  cloudReconnect() { Cloud.reconnect(); },
  /** Opens a subject page (TrackIt subject mode). */
  openSubject(el) { App.ui.subjectId = +el.dataset.id; App.ui.tab = 'Subjects'; },
});

/** Drive found changes from another device while this one has its own. */
let chooseOpen = null;
function cloudChanged() {
  if (Cloud.status === 'choose' && !chooseOpen) {
    chooseOpen = dialog({
      title: 'Backup found on Google Drive',
      dismissable: false,
      body: () => html`<p>Google Drive has StudyTrack data from ${Time.fmt('yyyy-MM-dd HH:mm', Cloud.cloudTime)} (from another device). Load it on this iPad, or replace it with this iPad's data?</p>`,
      actions: {
        chCloud() { App.pop(chooseOpen); chooseOpen = null; Cloud.choose(true); },
        chLocal() { App.pop(chooseOpen); chooseOpen = null; Cloud.choose(false); },
      },
      buttons: [{ label: 'Keep this iPad\'s', act: 'chLocal' }, { label: 'Load from Drive', act: 'chCloud' }],
    });
  }
  App.render();
}

// ---- theme ----

const dark = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const m = Store.data.settings.theme;
  const isDark = m === 2 || (m === 0 && dark.matches);
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark ? '#111214' : '#F6F6F6');
}
dark.addEventListener?.('change', () => { applyTheme(); App.render(); });

// ---- clock ----

let tickT = null;
function tick() {
  clearTimeout(tickT);
  const t = Store.data.timer;
  const live = t && (t.runStart !== 0 || t.breakUntil > Date.now());
  Alerts.check();
  App.render();
  // Align to the next whole second so readouts flip together.
  tickT = setTimeout(tick, live ? 1000 - (Date.now() % 1000) + 5 : 30_000);
}

// ---- boot ----

async function boot() {
  App.root = document.getElementById('app');
  Store.init();
  App.loadUi();
  if (!sessionStorage.getItem('studytrack.ui.v1')) {
    App.ui.tab = Store.data.settings.openOnSchedule ? 'Schedule' : 'Subjects';
    const t = Store.data.timer;
    if (t && t.runStart !== 0) App.ui.subjectId = t.subjectId; // reopen on the running subject, like the phone
  }
  applyTheme();
  installEvents(App.root);
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  Store.subscribe(() => { applyTheme(); tick(); });
  Cloud.subscribe(cloudChanged);
  Alerts.init((title, text) => App.toast(`${title} — ${text}`, 6000));
  if (App.ui.page === 'settings') Settings.open();
  tick();
  document.fonts?.ready.then(() => App.render());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  window.addEventListener('storage-error', () => App.toast('This device is out of storage space — export a backup from Settings'));
  await Cloud.init();
  try { await navigator.storage?.persist?.(); } catch {}
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
}

boot();
