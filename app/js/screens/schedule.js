// Schedule tab (port of ScheduleScreen.kt): TrackIt-style day / week time grid, a date strip with dots on
// scheduled days, and the Add / Edit Schedule sheet (category, start date, time, repeat, end date, reminder).
// The phone's DatePickerDialog / TimePickerDialog become native <input type="date|time"> laid invisibly over
// the pill or title that opens them, so one tap shows the iPad's own picker.

import { App, html, raw, icon, segmented, dialog } from '../ui/app.js';
import { Repo, Store } from '../core/store.js';
import { Time, Schedule, DAY_CODES, HOUR, DAY } from '../core/time.js';
import { currentExam, findSubject, newId, progressOf, subjectColor, subjectProgress, tree } from '../core/model.js';
import { Alerts } from '../core/alerts.js';

export const name = 'schedule';

const HOUR_H = 76; // TrackIt
const TOP_PAD = 10;
const REPEATS = ['Once', 'Daily', 'Weekly', 'Monthly'];

const st = () => App.st('schedule', { selected: Time.dayStart(Date.now()), week: false, viewMenu: false });

// ---- helpers ----

const ymd = t => Time.fmt('yyyy-MM-dd', t);
const hhmm = t => Time.fmt('HH:mm', t);

/** "2026-11-29" → the same time of day as base on that date (Calendar.set(y, m, d)). */
function withDate(value, base) {
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return null;
  const t = new Date(base);
  t.setFullYear(y, m - 1, d);
  return t.getTime();
}

/** "14:30" → base's date at that time (Calendar.set(HOUR_OF_DAY, MINUTE)). */
function withTime(value, base) {
  const [h, mi] = value.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(mi)) return null;
  const t = new Date(base);
  t.setHours(h, mi);
  return t.getTime();
}

/** Invisible native picker stretched over its pill / title; disabled keeps it from opening. */
const picker = (type, value, act, label, disabled = false) =>
  html`<input class="sc-pick" type="${type}" value="${value}" data-change="${act}" aria-label="${label}" ${disabled ? raw('disabled') : ''}>`;

/** Mouse / trackpad: a click on a date field only focuses it, so open the picker explicitly. */
function wirePickers(root) {
  if (!root) return;
  for (const inp of root.querySelectorAll('input.sc-pick')) {
    if (inp._wired) continue;
    inp._wired = true;
    inp.addEventListener('click', () => {
      if (inp.disabled || !matchMedia('(pointer: fine)').matches) return;
      try { inp.showPicker?.(); } catch {}
    });
  }
}

const toggle = (on, act) =>
  html`<label class="switch"><input type="checkbox" data-change="${act}" ${on ? raw('checked') : ''}><span></span></label>`;

/** A new block on [day] at [hour]: one hour, repeating weekly on that weekday (TrackIt's default). */
function newAt(day, hour) {
  const s = day + hour * HOUR;
  return {
    id: 0, title: '', start: s, end: s + HOUR, subjectId: null, chapterId: null, anyTime: false,
    repeat: 'Weekly', days: [Schedule.weekday(day)], until: null, notify: false, skipped: [],
  };
}

const HOUR_LABELS = Array.from({ length: 24 }, (_, h) => {
  const label = h === 0 ? '12' : h <= 12 ? String(h) : String(h - 12);
  return `<div class="sc-h"><div><span>${label}</span><small>${h < 12 ? ' AM' : ' PM'}</small></div></div>`;
}).join('');

// ---- screen ----

export function render(ctx) {
  const s = st();
  const d = ctx.d, now = ctx.now;
  const selected = s.selected, week = s.week;
  const weekStart = Time.weekStart(selected);
  const days = week ? [0, 1, 2, 3, 4, 5, 6].map(i => Time.addDays(weekStart, i)) : [selected];
  const today = Time.dayStart(now);

  // TrackIt: title row centred at y69 with a 88 x 33 dp view pill and a 38 dp add button.
  const head = html`<header class="sc-head">
    <div class="sc-title">
      ${week
        ? html`<b>${Time.fmt('MMMM', weekStart)}</b><span> ${Time.dayOfMonth(weekStart)} – ${Time.dayOfMonth(Time.addDays(weekStart, 6))}</span>`
        : html`<b>${Time.fmt('EEEE', selected)}</b><span> ${Time.fmt('MMM d', selected)}</span>`}
      ${raw(icon('KeyboardArrowDown', 24))}
      ${picker('date', ymd(selected), 'pickDay', 'Go to date')}
    </div>
    <div class="sc-view-wrap">
      <button class="sc-view" data-act="viewMenu">${raw(icon(week ? 'ViewWeek' : 'ViewDay', 20))}<span>${week ? ' Week' : ' Day'}</span>${raw(icon('KeyboardArrowDown', 24))}</button>
      ${s.viewMenu ? html`<div class="sc-menu-catch" data-act="viewClose"></div>
        <div class="sc-menu" role="menu"><button data-act="setView" data-w="0" role="menuitem">Day</button><button data-act="setView" data-w="1" role="menuitem">Week</button></div>` : ''}
    </div>
    <button class="sc-add" data-act="add" aria-label="Add schedule">${raw(icon('Add', 26))}</button>
  </header>`;

  // Date strip: week view shows the week; day view shows three days either side. Dots mark scheduled days.
  const strip = week ? days : [-3, -2, -1, 0, 1, 2, 3].map(i => Time.addDays(selected, i));
  const stripHtml = html`<div class="sc-strip ${week ? 'wk' : ''}">${strip.map(day => {
    const on = day === selected;
    const isToday = day === today;
    const has = d.events.some(e => Schedule.occursOn(e, day));
    const c = [on && !week ? 'on' : '', isToday ? 'today' : '', week && isToday ? 'wk-today' : '', has ? 'has' : ''].join(' ');
    return html`<button class="sc-d ${c}" data-act="selectDay" data-day="${day}" data-key="${day}">
      <span class="w">${week ? Time.fmt('EEEEE', day) : Time.fmt('EEE', day)}</span><span class="n">${Time.dayOfMonth(day)}</span><i></i></button>`;
  })}</div>`;

  const cols = days.map(day => {
    const next = Time.addDays(day, 1);
    const blocks = Schedule.between(d.events, day, next).map(o =>
      block(d, o.event, day, o.event.anyTime ? day + 8 * HOUR : o.start, o.event.anyTime ? day + 9 * HOUR : o.end, week));
    const nowLine = now >= day && now < next
      ? html`<div class="sc-now" style="top:${HOUR_H * (Time.minuteOfDay(now) / 60) + TOP_PAD - 6}px"></div>` : '';
    return html`<div class="sc-col ${week ? 'wk' : ''}" data-act="gridTap" data-day="${day}" data-key="c${day}">${blocks}${nowLine}</div>`;
  });

  return html`<div class="sc-root">
    ${head}
    ${stripHtml}
    <div class="sc-scroll">
      <div class="sc-grid" style="height:${HOUR_H * 24 + TOP_PAD * 2}px">
        <div class="sc-hours">${raw(HOUR_LABELS)}</div>
        ${cols}
      </div>
    </div>
  </div>`;
}

/** TrackIt-style block: soft subject colour, accent bar, tick + strikethrough when the subject is done. */
function block(d, e, day, start, end, compact) {
  const subject = e.subjectId != null ? findSubject(d, e.subjectId) : null;
  const item = subject?.chapters.find(c => c.id === e.chapterId) || null;
  const accent = subject ? subjectColor(subject.color) : 'var(--primary)';
  const done = item ? progressOf(subject, item) >= 1 : subject ? subjectProgress(subject) >= 1 : false;
  const spent = !subject ? 0 : d.sessions
    .filter(x => x.subjectId === subject.id && (!item || x.chapterId === item.id))
    .reduce((a, x) => a + Time.overlap(x, day, Time.addDays(day, 1)), 0);
  const top = HOUR_H * ((start - day) / HOUR) + TOP_PAD;
  const h = Math.max(HOUR_H * ((end - start) / HOUR), 30);
  return html`<div class="sc-block" role="button" style="top:${top}px;height:${h}px;--c:${accent}" data-act="editEvent" data-id="${e.id}" data-day="${day}" data-key="${e.id}-${day}">
    <i></i><div class="sc-bt">
      <b class="${done ? 'done' : ''}">${done ? raw(icon('CheckCircle', 14)) : ''}<span>${item?.name ?? e.title}</span></b>
      ${!compact && h > 44 ? html`<small>${e.anyTime ? 'Any time' : Time.fmt('h:mm a', start) + ' – ' + Time.fmt('h:mm a', end)}</small>` : ''}
      ${!compact && h > 62 && subject ? html`<small class="sp">Spent ${Time.hm(spent)} today</small>` : ''}
    </div></div>`;
}

export function afterRender(root, ctx) {
  const sc = root.querySelector('.sc-scroll');
  // Open scrolled to an hour before now (LaunchedEffect in the Kotlin screen).
  if (sc && !sc._init) { sc._init = true; sc.scrollTop = HOUR_H * Math.max(0, Time.hourOf(ctx.now) - 1); }
  wirePickers(root);
}

export const actions = {
  pickDay(el) { const v = el.value ? withDate(el.value, st().selected) : null; if (v == null) return false; st().selected = Time.dayStart(v); },
  viewMenu() { st().viewMenu = true; },
  viewClose() { st().viewMenu = false; },
  setView(el) { const s = st(); s.week = el.dataset.w === '1'; s.viewMenu = false; },
  selectDay(el) { st().selected = +el.dataset.day; },
  add(el, ev, ctx) { const day = st().selected; openSheet(newAt(day, Math.min(Time.hourOf(ctx.now) + 1, 23)), day); },
  gridTap(el, ev) {
    const day = +el.dataset.day;
    const y = ev.clientY - el.getBoundingClientRect().top;
    openSheet(newAt(day, Math.max(0, Math.min(23, Math.floor((y - TOP_PAD) / HOUR_H)))), day);
  },
  editEvent(el) {
    const e = Store.data.events.find(x => x.id === +el.dataset.id);
    if (e) openSheet(e, +el.dataset.day);
  },
};

// ---- add / edit sheet ----

/** Add / edit schedule sheet, laid out like TrackIt's. [day] is the occurrence that was tapped. */
function openSheet(initial, day) {
  const isNew = initial.id === 0;
  const S = {
    e: { ...initial, days: [...initial.days], skipped: [...initial.skipped] },
    customTitle: initial.subjectId == null && initial.title.trim() !== '',
  };
  const set = patch => { S.e = { ...S.e, ...patch }; };
  const subjectOf = () => (S.e.subjectId != null ? findSubject(Store.data, S.e.subjectId) : null);
  const valid = () => (subjectOf() != null || S.e.title.trim() !== '') && S.e.end > S.e.start;

  const id = App.push({
    kind: 'sheet', cls: 'sc-sheet',
    afterRender: wirePickers,
    actions: {
      scCategory() { categoryPicker(S); },
      scTitle(el) { set({ title: el.value }); },
      scStartDate(el) {
        const v = el.value ? withDate(el.value, S.e.start) : null;
        if (v == null) return false;
        const len = S.e.end - S.e.start; set({ start: v, end: v + len });
      },
      scStartTime(el) {
        const v = !S.e.anyTime && el.value ? withTime(el.value, S.e.start) : null;
        if (v == null) return false;
        const len = S.e.end - S.e.start; set({ start: v, end: v + len });
      },
      scEndTime(el) {
        // The phone sets the picked time on the end's own date; here it is taken on the start's date so that
        // a time wheel firing on every step can't push the end a day further each time it passes the start.
        let v = !S.e.anyTime && el.value ? withTime(el.value, S.e.start) : null;
        if (v == null) return false;
        if (v <= S.e.start) v += DAY;
        set({ end: v });
      },
      scAnyTime(el) { set({ anyTime: el.checked }); },
      scRepeat(el) {
        const r = REPEATS[+el.dataset.i];
        set({ repeat: r, days: r === 'Weekly' && !S.e.days.length ? [Schedule.weekday(S.e.start)] : S.e.days });
      },
      scDay(el) {
        const n = +el.dataset.d;
        const on = S.e.days.includes(n);
        const nd = on ? S.e.days.filter(x => x !== n) : [...S.e.days, n].sort((a, b) => a - b);
        if (nd.length) set({ days: nd });
      },
      scUntil(el) {
        const v = el.value ? withDate(el.value, S.e.until ?? Time.addDays(S.e.start, 30)) : null;
        if (v == null) return false;
        set({ until: Time.dayStart(v) });
      },
      scNever() { set({ until: null }); },
      scNotify(el) {
        set({ notify: el.checked });
        // Reminders are shown by core/alerts.js; the system notification needs permission, asked from this tap.
        if (el.checked) {
          Alerts.enableNotifications().then(r => {
            if (r !== 'granted') App.toast('Reminders will show while StudyTrack is open');
          }).catch(() => {});
        }
      },
      scDelete() { deleteDialog(initial, day, id); },
      scSave() {
        if (!valid()) return false;
        const subject = subjectOf();
        const item = subject?.chapters.find(c => c.id === S.e.chapterId);
        const title = item?.name ?? subject?.name ?? S.e.title.trim();
        Repo.saveEvent({ ...S.e, id: isNew ? newId() : S.e.id, title });
        App.pop(id);
      },
    },
    render: () => {
      const e = S.e;
      const subject = subjectOf();
      const item = subject?.chapters.find(c => c.id === e.chapterId) || null;
      const dim = e.anyTime;
      return html`<div class="sheet-handle"></div>
      <div class="sc-form">
        <div class="sc-sheet-title">${isNew ? 'Add Schedule' : 'Edit Schedule'}</div>
        <div class="panel sc-row tap" data-act="scCategory">
          <span class="sc-label">Category</span>
          <span class="sc-catv muted ellipsis">${item?.name ?? subject?.name ?? ''}</span>${raw(icon('KeyboardArrowRight', 24))}
        </div>
        ${subject == null && S.customTitle ? html`<label class="field sc-title-field"><span>Title</span>
          <input data-input="scTitle" value="${e.title}" autocomplete="off" autocapitalize="sentences" enterkeyhint="done"></label>` : ''}
        <div class="panel sc-row">
          <span class="sc-label">Starts</span>
          <label class="sc-pill"><span>${Time.fmt('EEE, d MMM yyyy', e.start)}</span>${picker('date', ymd(e.start), 'scStartDate', 'Start date')}</label>
        </div>
        <div class="panel">
          <div class="sc-row">
            <span class="sc-label">Time</span>
            <label class="sc-pill ${dim ? 'dim' : ''}"><span>${Time.fmt('h:mm a', e.start)}</span>${picker('time', hhmm(e.start), 'scStartTime', 'Start time', dim)}</label>
            <span class="sc-arrow">${raw(icon('ArrowForward', 20))}</span>
            <label class="sc-pill ${dim ? 'dim' : ''}"><span>${Time.fmt('h:mm a', e.end)}</span>${picker('time', hhmm(e.end), 'scEndTime', 'End time', dim)}</label>
          </div>
          <div class="sc-row sc-any"><span class="muted grow">No specific time</span>${toggle(e.anyTime, 'scAnyTime')}</div>
        </div>
        <div class="panel sc-repeat">
          <span class="sc-label">Repeat</span>
          ${segmented(REPEATS, REPEATS.indexOf(e.repeat), 'scRepeat', { accent: 'var(--primary)' })}
          ${e.repeat === 'Weekly' ? html`<div class="sc-days">${DAY_CODES.map((code, i) =>
            html`<button class="${e.days.includes(i + 1) ? 'on' : ''}" data-act="scDay" data-d="${i + 1}">${code}</button>`)}</div>` : ''}
        </div>
        ${e.repeat !== 'Once' ? html`<div class="panel sc-row">
          <span class="sc-label">Ends</span>
          <label class="sc-pill ${e.until == null ? 'never' : ''}"><span>${e.until != null ? Time.fmt('d MMM yyyy', e.until) : 'Never'}</span>${picker('date', ymd(e.until ?? Time.addDays(e.start, 30)), 'scUntil', 'End date')}</label>
          ${e.until != null ? html`<button class="text-btn" data-act="scNever">Never</button>` : ''}
        </div>` : ''}
        <div class="panel sc-row"><span class="sc-label">Receive Notification</span>${toggle(e.notify, 'scNotify')}</div>
        <div class="sc-foot">
          <span class="sc-sum muted">${Schedule.summary(e)}</span>
          ${!isNew ? html`<button class="text-btn danger" data-act="scDelete">Delete</button>` : ''}
          <button class="text-btn sc-save" data-act="scSave" ${valid() ? '' : raw('disabled')}>Save</button>
        </div>
        <div style="height:24px"></div>
      </div>`;
    },
  });
  return id;
}

function deleteDialog(initial, day, sheetId) {
  const repeating = initial.repeat !== 'Once';
  const id = dialog({
    title: 'Delete schedule?',
    body: html`<p>${repeating ? "Delete only this day's block, or every repeat?" : 'This block will be removed.'}</p>`,
    actions: {
      dAll() { Repo.deleteEvent(initial.id); App.pop(id); App.pop(sheetId); },
      dDay() { Repo.skipOccurrence(initial.id, day); App.pop(id); App.pop(sheetId); },
      dNo() { App.pop(id); },
    },
    buttons: [
      ...(repeating ? [{ label: 'This day', act: 'dDay' }] : []),
      { label: 'Cancel', act: 'dNo' },
      { label: repeating ? 'All' : 'Delete', act: 'dAll', danger: true },
    ],
  });
}

/** Subject or any chapter/topic of the current exam. */
function categoryPicker(S) {
  const pick = (subjectId, chapterId) => {
    S.e = { ...S.e, subjectId, chapterId };
    S.customTitle = subjectId == null;
    App.pop(id);
  };
  const id = dialog({
    title: 'Select Category', cls: 'sc-cat',
    actions: {
      catNone() { pick(null, null); },
      catSubject(el) { pick(+el.dataset.s, null); },
      catItem(el) { pick(+el.dataset.s, +el.dataset.c); },
      catClose() { App.pop(id); },
    },
    body: ctx => {
      const exam = currentExam(ctx.d);
      return html`<button class="sc-cat-none" data-act="catNone">None (custom title)</button>
        ${(exam?.subjects || []).map(s => html`
          <button class="sc-cat-s" data-act="catSubject" data-s="${s.id}"><i style="background:${subjectColor(s.color)}"></i><span>${s.name}</span></button>
          ${tree(s).map(({ c, depth }) => html`<button class="sc-cat-c" style="padding-left:${22 + depth * 16}px" data-act="catItem" data-s="${s.id}" data-c="${c.id}">${c.name}</button>`)}`)}`;
    },
    buttons: [{ label: 'Close', act: 'catClose' }],
  });
}

/** Add/Edit Schedule sheet, also opened from the subject page's calendar button (id 0 = new block). */
export const openScheduleSheet = openSheet;
