// UI runtime: navigation state, layers (sheets, dialogs, full pages), event delegation and the render loop.
//
// Screens are modules exporting:
//   render(ctx) -> html            the page (ctx: see context())
//   actions = { name(el, ev, ctx) } handlers for data-act / data-input / data-change / data-enter / data-long
//   afterRender(root, ctx)          optional imperative work after each patch (charts, gestures)
//
// Markup conventions:
//   data-act="name"     click / tap        data-input="name"  'input' events     data-change="name"  'change'
//   data-enter="name"   Enter key in input data-long="name"   long press (550 ms) data-key="…"        stable list identity
// Handlers are looked up in the top layer first, then the current screen, then App.globalActions.

import { esc, html, morph, raw } from './dom.js';
import { icon } from './icons.js';
import { Store } from '../core/store.js';
import { currentExam, subjectColor, timerElapsed, findSubject } from '../core/model.js';
import { Time } from '../core/time.js';

const UI_KEY = 'studytrack.ui.v1';

export const App = {
  /** Navigation + per-screen UI state; survives reloads within a session (e.g. the Google redirect). */
  ui: {
    tab: 'Subjects',   // Schedule | Subjects | Notes | Cards | Stats
    subjectId: null,   // subject mode (TrackIt): the tabs show one subject
    s: {},             // per-screen scratch state: App.ui.s[screenName]
  },
  screens: {},
  layers: [],
  globalActions: {},
  now: Date.now(),
  root: null,
  _pending: false,

  /** Shorthand for a screen's scratch state object. */
  st(name, init = {}) { return (this.ui.s[name] ||= structuredClone(init)); },

  render() {
    if (this._pending) return;
    this._pending = true;
    requestAnimationFrame(() => { this._pending = false; this.paint(); });
  },

  /** Pushes a layer: { kind: 'sheet'|'dialog'|'page', render(ctx), actions, cls, onClose, dismissable } */
  push(layer) {
    layer.id ||= 'L' + Math.random().toString(36).slice(2, 8);
    this.layers.push(layer);
    this.render();
    return layer.id;
  },
  /** Closes the top layer (or a given one). */
  pop(id) {
    const i = id ? this.layers.findIndex(l => l.id === id) : this.layers.length - 1;
    if (i < 0) return;
    const [l] = this.layers.splice(i, 1);
    l.onClose?.();
    this.render();
  },
  closeAll() { while (this.layers.length) this.pop(); },
  top() { return this.layers[this.layers.length - 1] || null; },

  saveUi() { try { sessionStorage.setItem(UI_KEY, JSON.stringify({ tab: this.ui.tab, subjectId: this.ui.subjectId, page: this.ui.page || null })); } catch {} },
  loadUi() {
    try { const u = JSON.parse(sessionStorage.getItem(UI_KEY)); if (u) Object.assign(this.ui, { tab: u.tab, subjectId: u.subjectId, page: u.page }); } catch {}
  },

  toast(text, ms = 2600) {
    let t = document.getElementById('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => t.classList.remove('show'), ms);
  },
};

/** Everything a render function needs. */
export function context() {
  const d = Store.data;
  const exam = currentExam(d);
  const subject = exam && App.ui.subjectId ? exam.subjects.find(s => s.id === App.ui.subjectId) || null : null;
  return {
    d, now: App.now, ui: App.ui, exam, subject,
    settings: d.settings,
    accent: subject ? subjectColor(subject.color) : 'var(--primary)',
    timer: d.timer,
  };
}

// ---- events ----

function handler(kind, name) {
  for (let i = App.layers.length - 1; i >= 0; i--) {
    const h = App.layers[i].actions?.[name];
    if (h) return h;
    if (App.layers[i].kind !== 'page' || i === App.layers.length - 1) break; // modal: only the top layer
  }
  const scr = App.currentScreen;
  return scr?.actions?.[name] || App.globalActions[name] || null;
}

function dispatch(kind, el, ev) {
  const name = el.getAttribute('data-' + kind);
  const h = handler(kind, name);
  if (!h) { console.warn('no handler', kind, name); return; }
  const r = h(el, ev, context());
  if (r !== false) App.render();
}

export function installEvents(root) {
  root.addEventListener('click', ev => {
    if (longFired) { longFired = false; ev.preventDefault(); return; }
    const scrim = ev.target.closest('[data-scrim]');
    if (scrim && ev.target === scrim) { const l = App.top(); if (l && l.dismissable !== false) App.pop(); return; }
    const el = ev.target.closest('[data-act]');
    if (el && !el.hasAttribute('disabled')) { ev.preventDefault(); dispatch('act', el, ev); }
  });
  root.addEventListener('input', ev => { const el = ev.target.closest('[data-input]'); if (el) dispatch('input', el, ev); });
  root.addEventListener('change', ev => { const el = ev.target.closest('[data-change]'); if (el) dispatch('change', el, ev); });
  root.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && !ev.shiftKey) { const el = ev.target.closest('[data-enter]'); if (el) { ev.preventDefault(); dispatch('enter', el, ev); } }
    if (ev.key === 'Escape' && App.layers.length) { const l = App.top(); if (l.dismissable !== false) App.pop(); }
  });
  // Long press
  let lpTimer = null, lpStart = null, longFired = false;
  root.addEventListener('pointerdown', ev => {
    const el = ev.target.closest('[data-long]');
    if (!el) return;
    lpStart = [ev.clientX, ev.clientY];
    lpTimer = setTimeout(() => { longFired = true; dispatch('long', el, ev); try { navigator.vibrate?.(15); } catch {} }, 550);
  });
  const cancel = ev => {
    if (!lpTimer) return;
    if (ev.type === 'pointermove' && lpStart && Math.hypot(ev.clientX - lpStart[0], ev.clientY - lpStart[1]) < 10) return;
    clearTimeout(lpTimer); lpTimer = null;
  };
  root.addEventListener('pointermove', cancel);
  root.addEventListener('pointerup', cancel);
  root.addEventListener('pointercancel', cancel);
  root.addEventListener('contextmenu', ev => { if (ev.target.closest('[data-long]')) ev.preventDefault(); });
}

// ---- shared components ----

export const pct = p => (p * 100).toFixed(2) + '%';

/** Rounded card with a hairline border. */
export const panel = (content, extra = '') => html`<div class="panel ${raw(extra)}">${content}</div>`;

/** Circular progress ring (SVG). */
export function ring(progress, size, stroke, color = 'var(--green)', label = null) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, progress));
  return html`<div class="ring" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--track)" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
        stroke-dasharray="${c * p} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})" ${p === 0 ? raw('stroke-opacity="0"') : ''}/>
    </svg>${label != null ? html`<span class="ring-label">${label}</span>` : ''}</div>`;
}

/** 8 px progress bar. */
export const bar = (progress, color = 'var(--green)') =>
  html`<div class="bar"><div style="width:${Math.max(0, Math.min(1, progress)) * 100}%;background:${color}"></div></div>`;

/** Segmented control. act receives data-i. */
export function segmented(options, selected, act, { accent = 'var(--primary)', cls = '' } = {}) {
  return html`<div class="seg ${cls}" style="--accent:${accent}">${options.map((o, i) =>
    html`<button class="${i === selected ? 'on' : ''}" data-act="${act}" data-i="${i}">${o}</button>`)}</div>`;
}

export const bigButton = (text, act) => html`<button class="big-btn" data-act="${act}">${text}${raw(icon('Add', 22))}</button>`;

/** TrackIt's floating "Add …" pill. */
export const addFab = (label, accent, act) => html`<button class="fab" style="background:${accent}" data-act="${act}">${label}</button>`;

/** Generic bottom sheet. body: (ctx) => html. */
export function sheet({ title = null, body, actions = {}, cls = '', onClose, dismissable = true, handle = true }) {
  return App.push({
    kind: 'sheet', cls, actions, onClose, dismissable,
    render: ctx => html`${handle ? raw('<div class="sheet-handle"></div>') : ''}${title ? html`<div class="sheet-title">${title}</div>` : ''}${body(ctx)}`,
  });
}

/** Centered dialog. buttons: [{label, act, danger}] */
export function dialog({ title, body, buttons, actions = {}, onClose, dismissable = true, cls = '' }) {
  return App.push({
    kind: 'dialog', actions, onClose, dismissable, cls,
    render: ctx => html`${title ? html`<h2 class="dlg-title">${title}</h2>` : ''}<div class="dlg-body">${typeof body === 'function' ? body(ctx) : body}</div>
      <div class="dlg-buttons">${(buttons || []).map(b => html`<button class="text-btn ${b.danger ? 'danger' : ''}" data-act="${b.act}" ${b.disabled ? raw('disabled') : ''}>${b.label}</button>`)}</div>`,
  });
}

const OPTION_ICONS = {
  'Add Below': 'Add', 'Add Custom': 'Add', Edit: 'Edit', Copy: 'ContentCopy', 'Share Template': 'Share', Share: 'Share',
  Delete: 'Delete', 'Search Templates': 'Search', 'Import Template': 'FileCopy', 'Open subject page': 'OpenInNew',
  'Change colour': 'Palette', 'Move up': 'ArrowUpward', 'Move down': 'ArrowDownward', 'Use a Template': 'Search', View: 'OpenInNew',
};

/** TrackIt's "Options" sheet. options: [{label, run, icon?, danger?}] */
export function options(list, title = 'Options') {
  const id = App.push({
    kind: 'sheet', cls: 'options-sheet soft-scrim',
    actions: {
      opt(el) { const o = list[+el.dataset.i]; App.pop(id); o.run(); },
    },
    render: () => html`<div class="sheet-handle"></div><div class="sheet-title">${title}</div>
      <div class="opt-list">${list.map((o, i) => {
        const ic = o.icon ?? OPTION_ICONS[o.label];
        const danger = o.danger ?? o.label === 'Delete';
        return html`<button class="opt ${danger ? 'danger' : ''}" data-act="opt" data-i="${i}">${ic ? raw(icon(ic, 24)) : raw('<span class="ic-space"></span>')}<span>${o.label}</span></button>`;
      })}</div>`,
  });
  return id;
}

/** Name sheet: pill field + square ✓, and colour dots when `color` is given. onSave(name, color). */
export function nameSheet({ hint, initial = '', color = null, onSave }) {
  const st = { name: initial, color };
  const order = [5, 15, 8, 0, 6, 2, 18, 12, 17, 10];
  const all = [...order, ...Array.from({ length: 20 }, (_, i) => i).filter(i => !order.includes(i))];
  const save = () => { const n = st.name.trim(); if (!n) return false; App.pop(id); onSave(n, st.color); };
  const id = App.push({
    kind: 'sheet', cls: 'name-sheet soft-scrim', autofocus: true,
    actions: {
      nsInput(el) { st.name = el.value; },
      nsSave: save, nsEnter: save,
      nsColor(el) { st.color = +el.dataset.c; },
    },
    render: () => html`<div class="ns-row">
        <input class="pill-input" data-input="nsInput" data-enter="nsEnter" placeholder="${hint}" value="${st.name}" autocapitalize="words" enterkeyhint="done" autocomplete="off">
        <button class="ns-ok ${st.name.trim() ? '' : 'dim'}" data-act="nsSave" aria-label="Save">${raw(icon('Check', 20))}</button>
      </div>
      ${color != null ? html`<div class="ns-colors">${all.map(i => html`<button class="dot" style="background:${subjectColor(i)}" data-act="nsColor" data-c="${i}" aria-label="Colour ${i}">${i === st.color ? raw(icon('Check', 18)) : ''}</button>`)}</div>` : ''}`,
  });
  return id;
}

/** Single-line (or multi-line) text dialog. onDone(text|null). */
export function prompt({ title, label = '', initial = '', multiline = false, action = 'Save', onDone }) {
  const st = { text: initial };
  let done = false;
  const finish = v => { done = true; App.pop(id); onDone(v); };
  const id = dialog({
    title,
    onClose: () => { if (!done) onDone(null); },
    actions: {
      pInput(el) { st.text = el.value; return false; },
      pOk() { if (st.text.trim()) finish(st.text.trim()); },
      pCancel() { finish(null); },
    },
    body: () => multiline
      ? html`<label class="field"><span>${label}</span><textarea rows="4" data-input="pInput">${st.text}</textarea></label>`
      : html`<label class="field"><span>${label}</span><input data-input="pInput" data-enter="pOk" value="${st.text}" autocomplete="off" enterkeyhint="done"></label>`,
    buttons: [{ label: 'Cancel', act: 'pCancel' }, { label: action, act: 'pOk' }],
  });
  App.layers.find(l => l.id === id).autofocus = true;
  return id;
}

/** Yes/no dialog. onDone(bool). */
export function confirm({ title, text, action = 'Delete', danger = true, onDone }) {
  let done = false;
  const finish = v => { done = true; App.pop(id); onDone(v); };
  const id = dialog({
    title, body: html`<p>${text}</p>`,
    onClose: () => { if (!done) onDone(false); },
    actions: { cOk: () => finish(true), cNo: () => finish(false) },
    buttons: [{ label: 'Cancel', act: 'cNo' }, { label: action, act: 'cOk', danger }],
  });
  return id;
}

export function alertBox(title, text) {
  const id = dialog({ title, body: html`<p>${text}</p>`, actions: { aOk: () => App.pop(id) }, buttons: [{ label: 'OK', act: 'aOk' }] });
  return id;
}

/** Share text: the system share sheet where available, otherwise copy to the clipboard. */
export async function shareText(text, title = 'StudyTrack') {
  try {
    if (navigator.share) { await navigator.share({ title, text }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); App.toast('Copied to clipboard'); }
  catch { App.toast('Sharing is not available here'); }
}

/** Saves a file: share sheet with a file on iPad (Save to Files), download link elsewhere. */
export async function saveFile(name, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  try {
    const file = new File([blob], name, { type });
    if (navigator.canShare?.({ files: [file] }) && /iPad|iPhone|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document) {
      await navigator.share({ files: [file], title: name });
      return true;
    }
  } catch (e) { if (e.name === 'AbortError') return false; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return true;
}

/** Opens a file picker; resolves with {name, text, bytes} or null. */
export function pickFile(accept = '') {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file'; if (accept) inp.accept = accept;
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return resolve(null);
      const bytes = new Uint8Array(await f.arrayBuffer());
      resolve({ name: f.name, bytes, text: new TextDecoder().decode(bytes) });
    };
    inp.click();
  });
}

/** Subject page header: name in its colour, share button. */
export const subjectHeader = (title, accent, shareAct) => html`<header class="subject-header">
  <h1 style="color:${accent}">${title}</h1>
  <button class="icon-btn" data-act="${shareAct}" aria-label="Share">${raw(icon('r.Share', 28))}</button></header>`;

/** Mini player shown above the tabs while a session is running or paused. */
export function miniTimerBar(ctx) {
  const t = ctx.d.timer;
  if (!t) return '';
  const subject = findSubject(ctx.d, t.subjectId);
  if (!subject) return '';
  const accent = subjectColor(subject.color);
  const chapter = subject.chapters.find(c => c.id === t.chapterId);
  const onBreak = t.breakUntil > ctx.now;
  const paused = t.runStart === 0;

  const readout = onBreak ? 'Break · ' + Time.stopwatch(t.breakUntil - ctx.now) : Time.stopwatch(timerElapsed(t, ctx.now));
  return html`<div class="mini-timer" style="--accent:${accent}" data-act="miniOpen">
    <button class="icon-btn" data-act="miniStop" aria-label="Stop and save">${raw(icon('Close', 24))}</button>
    <div class="mt-text"><b>${chapter?.name || subject.name}</b><span>${readout}</span></div>
    <button class="icon-btn" data-act="miniToggle" aria-label="${paused ? 'Resume' : 'Pause'}">${raw(icon(paused ? 'PlayArrow' : 'Pause', 32))}</button>
  </div>`;
}

export { html, raw, esc, icon };
