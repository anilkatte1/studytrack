// TrackIt's subject page (port of SubjectScreen.kt): progress summary, Mark as Done, the focus timer,
// and the subject's Unit / Chapter / Topic tree (rows as on the dashboard card, DashboardScreen.kt Items).
// Sheets: today's sessions (+ manual session), Ambient Sound, timer Settings; Full screen → flip clock.

import { App, html, raw, icon, options, prompt, confirm, sheet, dialog, shareText, subjectHeader } from '../ui/app.js';
import { dayStrip } from '../ui/shared.js';
import { Repo, Store } from '../core/store.js';
import { children, progressOf, subjectProgress, tree, timerElapsed, findSubject } from '../core/model.js';
import { Time, MIN, HOUR, DAY } from '../core/time.js';
import { Alerts } from '../core/alerts.js';
import { Ambient } from '../core/ambient.js';
import { openFlipClock } from './flipclock.js';
import * as ScheduleScreen from './schedule.js';

export const name = 'subject';

// TrackIt's button tint is a little stronger than its chip tint (CSS: --tint = 15 % accent on the
// background, --soft = 12 % accent on the card; see subject.css).

const st = () => App.st('subject', { expanded: {}, adding: null, addText: '' });
const sum = list => list.reduce((a, x) => a + (x.end - x.start), 0);
const levelName = depth => ['Unit', 'Chapter', 'Topic'][depth] || 'Sub-topic';

/** Everything the page and its handlers derive from the data. */
function model(ctx) {
  const { d, now, subject: s } = ctx;
  const t = d.timer && d.timer.subjectId === s.id ? d.timer : null;
  const running = t && t.runStart !== 0 ? now - t.runStart : 0;
  const sessions = d.sessions.filter(x => x.subjectId === s.id);
  const today = Time.dayStart(now);
  const todaySessions = sessions.filter(x => x.start >= today);
  const top = children(s, null);
  return {
    t, running, sessions, today, todaySessions, top,
    spentToday: sum(todaySessions) + running,
    spentTotal: sum(sessions) + running,
    partsDone: top.filter(c => progressOf(s, c) >= 1).length,
    target: t ? s.chapters.find(c => c.id === t.chapterId) || null : null,
    progress: subjectProgress(s),
  };
}

export function render(ctx) {
  const { now, subject: s, settings } = ctx;
  const accent = ctx.accent;
  const m = model(ctx);
  const { t, top, partsDone, target, progress } = m;
  const done = target ? target.done : top.length > 0 && partsDone === top.length;

  // Timer readouts
  const onBreak = !!t && t.breakUntil > now;
  const focusMs = settings.focusMin * MIN;
  const elapsed = t ? timerElapsed(t, now) : 0;
  const fraction = onBreak
    ? (t.breakUntil - now) / ((t.rounds % 4 === 0 ? settings.longBreakMin : settings.shortBreakMin) * MIN)
    : settings.pomodoro ? 1 - elapsed / focusMs : 1;
  const label = onBreak ? 'break' : !t ? 'ready' : t.runStart === 0 ? 'paused'
    : settings.pomodoro ? `focus · round ${t.rounds + 1}` : 'focus mode';
  const time = Time.stopwatch(onBreak ? t.breakUntil - now : settings.pomodoro ? Math.max(0, focusMs - elapsed) : elapsed);
  const playing = !!t && t.runStart !== 0;

  return html`<div class="subj" style="--accent:${accent}">
    ${subjectHeader(s.name, accent, 'subjShare')}
    ${dayStrip(m.sessions.map(x => [x.start, x.end - x.start]), now, m.running)}
    <div class="subj-body">
      <!-- Summary card (TrackIt: 153 dp tall, 15 dp padding, 10 dp bar, 59 dp chips). -->
      <div class="panel subj-summary">
        <div class="subj-target">${target?.name || s.name}</div>
        <div class="subj-prog">
          <div class="subj-bar"><div style="width:${Math.max(0, Math.min(1, progress)) * 100}%"></div></div>
          <span>${Math.round(progress * 100)}%</span>
        </div>
        <div class="subj-chips">
          ${chip('Spent Today', Time.hm(m.spentToday))}
          ${chip('Spent Total', Time.dh(m.spentTotal))}
          ${chip('Parts Done', `${partsDone}/${top.length}`)}
        </div>
      </div>
      <!-- Mark as Done + schedule (TrackIt: 51 dp tall, 12 dp corners, 13 dp gap). -->
      <div class="subj-actions">
        <button class="subj-done" data-act="subjDone">${raw(icon(done ? 'r.CheckCircle' : 'r.RadioButtonUnchecked', 21))}<span>${done ? 'Done' : 'Mark as Done'}</span></button>
        <button class="subj-sched" data-act="subjSchedule" aria-label="Schedule">${raw(icon('r.CalendarMonth', 22))}</button>
      </div>
      <!-- Timer card (TrackIt: 391 dp tall; 270° arc, 16 dp stroke, 161 dp radius; 64 dp button). -->
      <div class="panel subj-timer">
        <div class="subj-timer-top">
          <button class="subj-count" data-act="subjSessions">${new Set(m.todaySessions.map(x => x.group)).size} +</button>
          <span class="grow"></span>
          <button class="subj-ib" data-act="subjFull" aria-label="Full screen">${raw(icon('r.Fullscreen', 25))}</button>
          <button class="subj-ib ${settings.ambient !== 'none' ? 'on' : ''}" data-act="subjSound" aria-label="Ambient sound">${raw(icon('r.MusicNote', 25))}</button>
          <button class="subj-ib" data-act="subjTimerSettings" aria-label="Timer settings">${raw(icon('r.Settings', 25))}</button>
        </div>
        ${gauge(fraction, label, time, Time.stopwatch(m.spentToday), playing)}
      </div>
      <!-- Syllabus tree: Unit / Chapter / Topic rows; ▶ on a row times that item. -->
      <div class="panel subj-tree">${items(ctx, null, 0)}</div>
    </div>
  </div>`;
}

/** TrackIt: 59 dp tall, 10 dp corners, 11.5 sp label in the subject colour, 16 sp value. */
const chip = (label, value) => html`<div class="subj-chip"><span>${label}</span><b>${value}</b></div>`;

// The arc: centre 169 dp down, 158 dp radius, 21 dp stroke, from 135° clockwise through 270°.
const R = 158, C = 169, ARC = R * 1.5 * Math.PI;
const pt = deg => { const a = deg * Math.PI / 180; return `${(C + R * Math.cos(a)).toFixed(2)} ${(C + R * Math.sin(a)).toFixed(2)}`; };
const ARC_PATH = `M${pt(135)} A${R} ${R} 0 1 1 ${pt(45)}`;

/**
 * TrackIt's focus gauge: a 270° arc with the readout inside and the play / pause button sitting in the
 * arc's opening.
 */
function gauge(fraction, label, time, total, playing) {
  const f = Math.max(0, Math.min(1, fraction));
  return html`<div class="subj-gauge">
    <svg width="338" height="338" viewBox="0 0 338 338" aria-hidden="true">
      <path d="${ARC_PATH}" fill="none" stroke="var(--tint)" stroke-width="21" stroke-linecap="round"/>
      <!-- TrackIt keeps the arc full and bright; it only shrinks while a Pomodoro block or break counts down. -->
      <path d="${ARC_PATH}" fill="none" stroke="var(--accent)" stroke-width="21" stroke-linecap="round"
        stroke-dasharray="${(ARC * f).toFixed(2)} ${(ARC + 40).toFixed(0)}" ${f === 0 ? raw('stroke-opacity="0"') : ''}/>
    </svg>
    <div class="subj-readout"><span>${label}</span><b>${time}</b><span>${total}</span></div>
    <!-- Running: ⏸ alone. Paused / ready: ↻ reset, ▶, ⏭ finish (38 dp side buttons 70 dp off centre). -->
    <button class="subj-play" data-act="subjToggle" aria-label="${playing ? 'Pause' : 'Start'}">${raw(icon(playing ? 'r.Pause' : 'r.PlayArrow', 40))}</button>
    ${playing ? '' : html`
      <button class="subj-side left" data-act="subjReset" aria-label="Reset">${raw(icon('r.Replay', 23))}</button>
      <button class="subj-side right" data-act="subjFinish" aria-label="Finish session">${raw(icon('r.SkipNext', 23))}</button>`}
  </div>`;
}

/** One level of the syllabus tree: rows that expand in place, then "Add New <level>" (TrackIt's layout). */
function items(ctx, parent, depth) {
  const s = ctx.subject, S = st();
  const rows = children(s, parent).map(c => {
    const p = progressOf(s, c);
    const leaf = !children(s, c.id).length;
    const isDone = leaf ? c.done : p >= 1;
    const open = !!S.expanded[c.id];
    // TrackIt row: 15 sp name, 8 dp bar, 12 sp percentage, 32 dp tick and play buttons, 54.5 dp pitch.
    return html`<div class="tr-item" data-key="c${c.id}">
      <div class="tr-row" data-act="trRow" data-long="trOptions" data-id="${c.id}" data-depth="${depth}">
        <div class="grow">
          <div class="tr-name">${c.name}</div>
          <div class="tr-prog"><div class="bar"><div style="width:${Math.max(0, Math.min(1, p)) * 100}%;background:var(--accent)"></div></div>
            <span>${p >= 1 ? '100%' : (p * 100).toFixed(1) + '%'}</span></div>
        </div>
        <button class="tr-tick ${isDone ? 'on' : ''}" data-act="trTick" data-id="${c.id}" aria-label="Done">${raw(icon('r.Check', 18))}</button>
        <button class="tr-play" data-act="trPlay" data-id="${c.id}" aria-label="Study">${raw(icon('r.PlayArrow', 17))}</button>
      </div>
      ${open && depth < 3 ? html`<div class="tr-kids">${items(ctx, c.id, depth + 1)}</div>` : ''}
    </div>`;
  });
  return html`${rows}${addInline(parent, `Add New ${levelName(depth)}`)}`;
}

/** Outlined "Add New …" button that turns into a text field with save / cancel. */
function addInline(parent, label) {
  const S = st(), key = parent == null ? 'root' : String(parent);
  if (S.adding !== key) return html`<button class="tr-add" data-act="addOpen" data-p="${key}">${label}</button>`;
  return html`<div class="tr-add-row">
    <input class="tr-add-input" data-input="addInput" data-enter="addSave" data-p="${key}" placeholder="Enter name" value="${S.addText}" autocomplete="off" enterkeyhint="done">
    <button class="tr-round ok" data-act="addSave" data-p="${key}" aria-label="Save">${raw(icon('Check', 24))}</button>
    <button class="tr-round no" data-act="addCancel" aria-label="Cancel">${raw(icon('Close', 24))}</button>
  </div>`;
}

let focusAdd = false;
let pendingBreak = false;

export function afterRender(root, ctx) {
  if (!ctx.subject) return;
  const t = ctx.d.timer;
  const runningNow = !!t && t.subjectId === ctx.subject.id && t.runStart !== 0;
  // Pomodoro: end the focus block on time even if the alarm has not fired yet.
  if (runningNow && ctx.settings.pomodoro && timerElapsed(t, ctx.now) >= ctx.settings.focusMin * MIN && !pendingBreak) {
    pendingBreak = true;
    setTimeout(() => {
      pendingBreak = false;
      Alerts.check(); // starts the break with its chime when the alert is due
      const t2 = Store.data.timer, s2 = Store.data.settings;
      if (t2 && t2.group === t.group && t2.rounds === t.rounds && t2.runStart !== 0 && s2.pomodoro
        && timerElapsed(t2, Date.now()) >= s2.focusMin * MIN) Repo.startBreak();
    }, 0);
  }
  // Ambient sound plays while this subject is being studied.
  syncAmbient();
  if (focusAdd) {
    focusAdd = false;
    const el = root.querySelector('.tr-add-input');
    if (el) setTimeout(() => el.focus(), 30);
  }
}

// ---- ambient sound ----
// Android: DisposableEffect(runningNow, ambient) plays / stops, and leaving the page (onDispose) stops it.
// The web screen has no dispose hook, so a light watcher stops the sound once the page is gone.

let watch = null;
function ambientWanted() {
  const d = Store.data, t = d.timer, ui = App.ui;
  const here = App.currentScreen?.name === name && ui.tab === 'Subjects' && ui.subjectId != null
    && !App.layers.some(l => l.kind === 'page' && !l.flipClock); // Settings covers the page; the flip clock is part of it
  return here && t && t.subjectId === ui.subjectId && t.runStart !== 0 ? d.settings.ambient : 'none';
}
function syncAmbient() {
  const kind = ambientWanted();
  if (kind !== 'none') Ambient.play(kind); else Ambient.stop();
  if (kind !== 'none' && !watch) {
    watch = setInterval(() => {
      const k = ambientWanted();
      if (k === 'none') { Ambient.stop(); clearInterval(watch); watch = null; }
      else Ambient.play(k);
    }, 400);
  }
}

// ---- actions ----

export const actions = {
  subjShare(el, ev, ctx) {
    const s = ctx.subject, m = model(ctx);
    shareText(`${s.name}: ${Math.trunc(m.progress * 100)}% done, ${Time.dh(m.spentTotal)} studied, ${m.partsDone}/${m.top.length} parts complete.\nTracked with StudyTrack`);
    return false;
  },
  subjDone(el, ev, ctx) {
    const { exam, subject: s } = ctx, m = model(ctx);
    if (m.target) { Repo.toggleChapter(exam.id, s.id, m.target.id); return; }
    const allDone = m.top.length > 0 && m.partsDone === m.top.length;
    confirm({
      title: allDone ? `Mark ${s.name} as not done?` : `Mark all of ${s.name} as done?`,
      text: allDone ? 'Every chapter will be unticked.' : 'Every chapter in this subject will be ticked.',
      action: allDone ? 'Untick all' : 'Mark done',
      onDone: ok => { if (ok) Repo.setAllChapters(exam.id, s.id, !allDone); },
    });
  },
  subjSchedule(el, ev, ctx) {
    const s = ctx.subject, m = model(ctx);
    const start = m.today + (Time.hourOf(ctx.now) + 1) * HOUR;
    const e = {
      id: 0, title: s.name, start, end: start + HOUR, subjectId: s.id, chapterId: m.target?.id ?? null,
      anyTime: false, repeat: 'Once', days: [], until: null, notify: false, skipped: [],
    };
    const open = ScheduleScreen.openScheduleSheet;
    if (typeof open === 'function') open(e, m.today);
    else App.toast('Scheduling is not available yet');
  },
  subjSessions(el, ev, ctx) { openSessions(ctx.exam.id, ctx.subject.id, ctx.accent); },
  subjFull(el, ev, ctx) {
    const sid = ctx.subject.id;
    openFlipClock({
      accent: ctx.accent,
      title: c => {
        const s = findSubject(c.d, sid);
        const t = c.d.timer?.subjectId === sid ? c.d.timer : null;
        return (t && s?.chapters.find(x => x.id === t.chapterId)?.name) || s?.name || '';
      },
      elapsed: c => (c.d.timer?.subjectId === sid ? timerElapsed(c.d.timer, c.now) : 0),
    });
  },
  subjSound(el, ev, ctx) { Ambient.unlock(); openAmbient(ctx.accent); },
  subjTimerSettings(el, ev, ctx) { openTimerSettings(ctx.accent); },
  subjToggle(el, ev, ctx) {
    Ambient.unlock(); // iOS: audio may only start from this tap
    const t = model(ctx).t;
    if (!t) Repo.startTimer(ctx.exam.id, ctx.subject.id, null);
    else if (t.runStart === 0) Repo.resumeTimer();
    else Repo.pauseTimer();
  },
  subjReset(el, ev, ctx) { if (model(ctx).t) Repo.resetTimer(); },
  subjFinish(el, ev, ctx) { if (model(ctx).t) Repo.stopTimer(); },

  // ---- tree ----
  trRow(el) { const id = +el.dataset.id, S = st(); if (+el.dataset.depth < 3) S.expanded[id] = !S.expanded[id]; },
  trTick(el, ev, ctx) {
    const id = +el.dataset.id, s = ctx.subject;
    if (!children(s, id).length) Repo.toggleChapter(ctx.exam.id, s.id, id);
    else st().expanded[id] = true;
  },
  trPlay(el, ev, ctx) {
    Ambient.unlock();
    Repo.startTimer(ctx.exam.id, ctx.subject.id, +el.dataset.id);
    document.getElementById('screen')?.scrollTo?.({ top: 0, behavior: 'smooth' });
  },
  trOptions(el, ev, ctx) {
    const examId = ctx.exam.id, sid = ctx.subject.id;
    const c = ctx.subject.chapters.find(x => x.id === +el.dataset.id);
    if (!c) return false;
    options([
      { label: 'Add Below', run: () => prompt({ title: `Add below ${c.name}`, label: 'One per line', multiline: true, onDone: txt => {
        if (txt != null) Repo.addBelow(examId, sid, c.id, txt.split('\n').map(x => x.trim()).filter(Boolean));
      } }) },
      { label: 'Edit', run: () => prompt({ title: 'Edit', label: 'Name', initial: c.name, onDone: n => { if (n != null) Repo.renameChapter(examId, sid, c.id, n); } }) },
      { label: 'Delete', run: () => confirm({ title: `Delete ${c.name}?`, text: 'It and anything under it will be removed.', onDone: ok => { if (ok) Repo.deleteChapter(examId, sid, c.id); } }) },
    ]);
  },
  addOpen(el) { const S = st(); S.adding = el.dataset.p; S.addText = ''; focusAdd = true; },
  addInput(el) { st().addText = el.value; return false; },
  addSave(el, ev, ctx) {
    const S = st(), text = S.addText.trim(), key = S.adding;
    if (text && key != null) Repo.addChapters(ctx.exam.id, ctx.subject.id, [text], key === 'root' ? null : +key);
    S.adding = null; S.addText = '';
  },
  addCancel() { const S = st(); S.adding = null; S.addText = ''; },
};

// ---- Today's sessions (the "N +" chip): review, delete, or log one by hand ----

function openSessions(examId, subjectId, accent) {
  const id = sheet({
    cls: 'subj-sheet',
    actions: {
      ssDelete(el) {
        const g = +el.dataset.g;
        confirm({ title: 'Delete this session?', text: 'Its study time will be removed.', onDone: ok => { if (ok) Repo.deleteSession(g); } });
      },
      ssAdd() { App.pop(id); openManualSession(examId, subjectId); },
    },
    body: ctx => {
      const s = findSubject(ctx.d, subjectId);
      if (!s) return '';
      const day = Time.dayStart(ctx.now), next = Time.addDays(day, 1);
      const byGroup = new Map();
      for (const x of ctx.d.sessions) {
        if (x.subjectId !== subjectId || x.start < day || x.start >= next) continue;
        if (!byGroup.has(x.group)) byGroup.set(x.group, []);
        byGroup.get(x.group).push(x);
      }
      const groups = [...byGroup.values()].sort((a, b) => Math.min(...b.map(x => x.start)) - Math.min(...a.map(x => x.start)));
      return html`<div class="ss" style="--accent:${accent}">
        <div class="ss-title">Today's sessions</div>
        ${groups.length ? '' : html`<div class="ss-empty muted">Nothing logged today yet</div>`}
        ${groups.map(g => {
          const start = Math.min(...g.map(x => x.start)), end = Math.max(...g.map(x => x.end));
          const chapter = s.chapters.find(c => c.id === g[0].chapterId);
          return html`<div class="panel ss-row" data-key="g${g[0].group}">
            <div class="grow"><div class="ss-time">${Time.fmt('h:mm a', start)} – ${Time.fmt('h:mm a', end)}</div>
              <div class="muted ss-sub">${chapter?.name || s.name}</div></div>
            <b class="ss-len">${Time.hm(sum(g))}</b>
            <button class="icon-btn" data-act="ssDelete" data-g="${g[0].group}" aria-label="Delete session">${raw(icon('DeleteOutline', 24))}</button>
          </div>`;
        })}
        <button class="ss-add" data-act="ssAdd">Add session manually</button>
        <div style="height:24px"></div>
      </div>`;
    },
  });
  return id;
}

/** Log time studied without the timer. */
function openManualSession(examId, subjectId) {
  const now = Date.now();
  const m = { start: now - HOUR, end: now, chapterId: null };
  const valid = () => m.end > m.start && m.end - m.start < DAY;
  const timeOf = v => (v ? v.split(':').map(Number) : null);
  const setTime = (tm, v) => { const hm = timeOf(v); if (!hm) return tm; const d = new Date(tm); d.setHours(hm[0], hm[1]); return d.getTime(); };
  const id = dialog({
    title: 'Add study session',
    cls: 'ms-dialog',
    actions: {
      msDate(el) {
        if (!el.value) return;
        const [y, mo, dd] = el.value.split('-').map(Number);
        const d = new Date(m.start); d.setFullYear(y, mo - 1, dd);
        const shift = d.getTime() - m.start;
        m.start += shift; m.end += shift;
      },
      msFrom(el) { m.start = setTime(m.start, el.value); },
      msTo(el) { const v = setTime(m.end, el.value); m.end = v <= m.start ? v + DAY : v; },
      msChapter(el) { m.chapterId = el.value ? +el.value : null; },
      msCancel() { App.pop(id); },
      msAdd() { if (!valid()) return false; App.pop(id); Repo.addManualSession(examId, subjectId, m.chapterId, m.start, m.end); },
    },
    body: ctx => {
      const s = findSubject(ctx.d, subjectId);
      if (!s) return '';
      return html`<div class="ms">
        <label class="ms-btn"><span>${Time.fmt('EEE, MMM d, yyyy', m.start)}</span>
          <input type="date" data-change="msDate" value="${Time.fmt('yyyy-MM-dd', m.start)}" aria-label="Date"></label>
        <div class="ms-times">
          <label class="ms-btn"><span>From ${Time.fmt('h:mm a', m.start)}</span>
            <input type="time" data-change="msFrom" value="${Time.fmt('HH:mm', m.start)}" aria-label="From"></label>
          <label class="ms-btn"><span>To ${Time.fmt('h:mm a', m.end)}</span>
            <input type="time" data-change="msTo" value="${Time.fmt('HH:mm', m.end)}" aria-label="To"></label>
        </div>
        ${s.chapters.length ? html`<label class="field"><span>Chapter</span>
          <select data-change="msChapter" value="${m.chapterId ?? ''}">
            <option value="" ${m.chapterId == null ? raw('selected') : ''}>Whole subject</option>
            ${tree(s).map(({ c, depth }) => html`<option value="${c.id}" ${c.id === m.chapterId ? raw('selected') : ''}>${'  '.repeat(depth)}${c.name}</option>`)}
          </select></label>` : ''}
        <div class="muted">Length: ${Time.hm(m.end - m.start)}</div>
      </div>`;
    },
    buttons: [{ label: 'Cancel', act: 'msCancel' }, { label: 'Add', act: 'msAdd', get disabled() { return !valid(); } }],
  });
  // Desktop browsers only open a date / time picker from its icon: open it from anywhere on the button.
  App.layers.find(l => l.id === id).afterRender = el => {
    if (!el || 'ontouchend' in document) return;
    for (const inp of el.querySelectorAll('.ms-btn input')) if (!inp._picker) {
      inp._picker = true;
      inp.addEventListener('click', () => { try { inp.showPicker?.(); } catch {} });
    }
  };
  return id;
}

// ---- Ambient Sound sheet ----

const AMBIENT_ICONS = {
  none: 'o.MusicOff', crowd: 'o.Groups', bird: 'o.FlutterDash', fan: 'o.Air', forest: 'o.Forest', ocean: 'o.Waves',
  rain: 'o.Thunderstorm', cafe: 'o.LocalCafe', river: 'o.Water', thunder: 'o.FlashOn', filler: 'o.GraphicEq', chime: 'o.NotificationsActive',
};

/** TrackIt's "Ambient Sound" sheet: a 4 x 3 grid of square tiles; the chosen one is solid accent. */
function openAmbient(accent) {
  // TrackIt: no drag handle, title 34 dp down, 96 dp tiles 5 dp apart, four to a row.
  return sheet({
    handle: false, cls: 'amb-sheet',
    actions: {
      ambPick(el) { Ambient.unlock(); const k = el.dataset.k; Repo.setSettings(s => ({ ...s, ambient: k })); },
    },
    body: ctx => html`<div class="amb" style="--accent:${accent}">
      <div class="amb-title">Ambient Sound</div>
      <div class="amb-grid">${Ambient.kinds.map(([k, label]) => html`
        <button class="amb-tile ${k === ctx.settings.ambient ? 'on' : ''}" data-act="ambPick" data-k="${k}">
          ${raw(icon(AMBIENT_ICONS[k] || 'r.MusicNote', 26))}<span>${label}</span></button>`)}</div>
    </div>`,
  });
}

// ---- Timer Settings sheet (also opened from Settings) ----

const STEPPERS = {
  focusMin: { label: 'Pomodoro Length', step: 5, min: 5, max: 240 },
  shortBreakMin: { label: 'Short Break Length', step: 1, min: 1, max: 60 },
  longBreakMin: { label: 'Long Break Length', step: 5, min: 5, max: 120 },
};

/**
 * TrackIt's timer "Settings" sheet: Reminder Alarm, Subtle Alarm (only with the reminder), Use Pomodoro,
 * then three length steppers that grey out while Pomodoro is off.
 */
export function openTimerSettings(accent = 'var(--primary)') {
  // TrackIt: every switch in its own 62 dp card, 8 dp apart.
  const switchRow = (title, sub, key, on, enabled = true) => html`<div class="ts-card ${enabled ? '' : 'off'}">
    <div class="grow"><div class="ts-t">${title}</div>${sub ? html`<div class="ts-s">${sub}</div>` : ''}</div>
    <label class="switch"><input type="checkbox" data-change="tsSwitch" data-k="${key}" aria-label="${title}"
      ${on ? raw('checked') : ''} ${enabled ? '' : raw('disabled')}><span></span></label>
  </div>`;
  const stepper = (key, s) => {
    const o = STEPPERS[key], on = s.pomodoro, v = s[key];
    // TrackIt: 48 dp accent discs with a white sign, faded while Pomodoro is off.
    return html`<div class="ts-label ${on ? '' : 'off'}">${o.label}</div>
      <div class="ts-step ${on ? '' : 'off'}">
        <button class="ts-round" data-act="tsStep" data-k="${key}" data-d="-1" ${on ? '' : raw('disabled')} aria-label="Decrease">−</button>
        <span>${v >= 60 ? Time.hm(v * MIN) : `${v}m`}</span>
        <button class="ts-round" data-act="tsStep" data-k="${key}" data-d="1" ${on ? '' : raw('disabled')} aria-label="Increase">+</button>
      </div>`;
  };
  return sheet({
    cls: 'ts-sheet',
    actions: {
      tsSwitch(el) { const k = el.dataset.k, v = el.checked; Repo.setSettings(s => ({ ...s, [k]: v })); },
      tsStep(el) {
        const k = el.dataset.k, o = STEPPERS[k], dir = +el.dataset.d;
        Repo.setSettings(s => (s.pomodoro ? { ...s, [k]: Math.max(o.min, Math.min(o.max, s[k] + dir * o.step)) } : s));
      },
    },
    body: ctx => {
      const s = ctx.settings;
      return html`<div class="ts" style="--accent:${accent}">
        <div class="ts-title">Settings</div>
        ${switchRow('Reminder Alarm', null, 'reminderAlarm', s.reminderAlarm)}
        ${switchRow('Subtle Alarm', 'Play a soft chime instead of the alarm', 'subtleAlarm', s.subtleAlarm, s.reminderAlarm)}
        ${switchRow('Use Pomodoro', null, 'pomodoro', s.pomodoro)}
        ${stepper('focusMin', s)}
        ${stepper('shortBreakMin', s)}
        ${stepper('longBreakMin', s)}
      </div>`;
    },
  });
}
