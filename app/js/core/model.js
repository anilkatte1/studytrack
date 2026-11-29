// Data model helpers and the backup codec. The JSON shape is byte-for-byte compatible with the
// Android app's Codec (Model.kt), so the phone and the iPad can share one Google Drive backup.
//
// AppData   { exams, currentExamId, sessions, events, notes, cards, timer, settings }
// Exam      { id, name, subjects }
// Subject   { id, name, color, chapters }          chapters: flat list, nested through parentId
// Chapter   { id, name, done, parentId }
// Session   { id, group, examId, subjectId, chapterId, start, end }
// Event     { id, title, start, end, subjectId, chapterId, anyTime, repeat, days, until, notify, skipped }
// Note      { id, examId, title, body, updated, subjectId }
// Card      { id, examId, front, back, due, interval, ease, reps, lastReviewed, subjectId, level }
// Timer     { group, examId, subjectId, chapterId, runStart, banked, breakUntil, rounds }  runStart 0 = paused

export const VERSION = 1;

export const DEFAULT_SETTINGS = Object.freeze({
  theme: 0, // 0 system, 1 light, 2 dark
  flashcards: true,
  notes: true,
  openOnSchedule: false,
  pomodoro: false,
  focusMin: 60,
  shortBreakMin: 10,
  longBreakMin: 20,
  subtleAlarm: true,
  reminderAlarm: false,
  ambient: 'none',
  autoBackup: true,
  lastBackup: 0,
});

export function emptyData() {
  return { exams: [], currentExamId: 0, sessions: [], events: [], notes: [], cards: [], timer: null, settings: { ...DEFAULT_SETTINGS } };
}

// ---- ids ----

let lastId = Date.now() * 1000;
/** Same scheme as Repo.newId(): microsecond-ish counter, unique and increasing. */
export function newId() {
  lastId = Math.max(lastId + 1, Date.now() * 1000);
  return lastId;
}

// ---- subjects / exams ----

export const children = (s, parent) => s.chapters.filter(c => (c.parentId ?? null) === (parent ?? null));

/** Completion of one item: its own tick if it is a leaf, else the average of its children. */
export function progressOf(s, c, depth = 0) {
  const kids = children(s, c.id);
  if (!kids.length || depth > 8) return c.done ? 1 : 0;
  return kids.reduce((a, k) => a + progressOf(s, k, depth + 1), 0) / kids.length;
}

export function subjectProgress(s) {
  const top = children(s, null);
  return top.length ? top.reduce((a, c) => a + progressOf(s, c), 0) / top.length : 0;
}

/** Items in display order with their nesting depth: [{c, depth}]. */
export function tree(s) {
  const out = [];
  const add = (parent, depth) => {
    if (depth > 8) return;
    for (const c of children(s, parent)) { out.push({ c, depth }); add(c.id, depth + 1); }
  };
  add(null, 0);
  return out;
}

/** Weighted by top-level items across every subject, 0..1. */
export function examProgress(e) {
  const parts = e.subjects.flatMap(s => children(s, null).map(c => progressOf(s, c)));
  return parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : 0;
}

export const currentExam = d => d.exams.find(e => e.id === d.currentExamId) || d.exams[0] || null;

export const findSubject = (d, id) => {
  for (const e of d.exams) { const s = e.subjects.find(x => x.id === id); if (s) return s; }
  return null;
};

// ---- timer ----

export const timerPaused = t => !t || t.runStart === 0;
export const timerElapsed = (t, now) => !t ? 0 : t.banked + (t.runStart === 0 ? 0 : now - t.runStart);

// ---- codec ----

const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const optNum = v => (typeof v === 'number' && isFinite(v) ? v : null);
const bool = (v, d = false) => (typeof v === 'boolean' ? v : d);
const str = (v, d = '') => (typeof v === 'string' ? v : d);
const arr = v => (Array.isArray(v) ? v : []);
const REPEATS = ['Once', 'Daily', 'Weekly', 'Monthly'];

/** Parses a StudyTrack backup (JSON text or object). Throws when it isn't one. */
export function decode(input) {
  const o = typeof input === 'string' ? JSON.parse(input) : input;
  if (!o || o.app !== 'StudyTrack') throw new Error('Not a StudyTrack backup');
  const st = o.settings || {};
  return {
    currentExamId: num(o.currentExamId),
    exams: arr(o.exams).map(e => ({
      id: num(e.id), name: str(e.name),
      subjects: arr(e.subjects).map(s => ({
        id: num(s.id), name: str(s.name), color: num(s.color, 15),
        chapters: arr(s.chapters).map(c => ({ id: num(c.id), name: str(c.name), done: bool(c.done), parentId: optNum(c.parentId) })),
      })),
    })),
    sessions: arr(o.sessions).map(s => ({
      id: num(s.id), group: num(s.group, num(s.id)), examId: num(s.examId), subjectId: num(s.subjectId),
      chapterId: optNum(s.chapterId), start: num(s.start), end: num(s.end),
    })),
    events: arr(o.events).map(e => ({
      id: num(e.id), title: str(e.title), start: num(e.start), end: num(e.end),
      subjectId: optNum(e.subjectId), chapterId: optNum(e.chapterId), anyTime: bool(e.anyTime),
      repeat: REPEATS.includes(e.repeat) ? e.repeat : 'Once',
      days: arr(e.days).map(Number).filter(n => n >= 1 && n <= 7),
      until: optNum(e.until), notify: bool(e.notify), skipped: arr(e.skipped).map(Number),
    })),
    notes: arr(o.notes).map(n => ({
      id: num(n.id), examId: num(n.examId), title: str(n.title), body: str(n.body), updated: num(n.updated), subjectId: optNum(n.subjectId),
    })),
    cards: arr(o.cards).map(c => ({
      id: num(c.id), examId: num(c.examId), front: str(c.front), back: str(c.back), due: num(c.due),
      interval: num(c.interval), ease: num(c.ease, 2.5), reps: num(c.reps), lastReviewed: num(c.lastReviewed),
      subjectId: optNum(c.subjectId), level: num(c.level, 1),
    })),
    timer: o.timer ? {
      group: num(o.timer.group), examId: num(o.timer.examId), subjectId: num(o.timer.subjectId),
      chapterId: optNum(o.timer.chapterId), runStart: num(o.timer.runStart), banked: num(o.timer.banked),
      breakUntil: num(o.timer.breakUntil), rounds: num(o.timer.rounds),
    } : null,
    settings: {
      theme: num(st.theme), flashcards: bool(st.flashcards, true), notes: bool(st.notes, true),
      openOnSchedule: bool(st.openOnSchedule), pomodoro: bool(st.pomodoro),
      focusMin: num(st.focusMin, 60), shortBreakMin: num(st.shortBreakMin, 10), longBreakMin: num(st.longBreakMin, 20),
      subtleAlarm: bool(st.subtleAlarm, true), reminderAlarm: bool(st.reminderAlarm), ambient: str(st.ambient, 'none'),
      autoBackup: bool(st.autoBackup, true), lastBackup: num(st.lastBackup),
    },
  };
}

/** Serialises AppData in the Android app's key order. */
export function encode(d) {
  const st = d.settings;
  const o = {
    app: 'StudyTrack',
    version: VERSION,
    currentExamId: d.currentExamId,
    exams: d.exams.map(e => ({
      id: e.id, name: e.name,
      subjects: e.subjects.map(s => ({
        id: s.id, name: s.name, color: s.color,
        chapters: s.chapters.map(c => ({ id: c.id, name: c.name, done: c.done, parentId: c.parentId ?? null })),
      })),
    })),
    sessions: d.sessions.map(s => ({ id: s.id, group: s.group, examId: s.examId, subjectId: s.subjectId, chapterId: s.chapterId ?? null, start: s.start, end: s.end })),
    events: d.events.map(e => ({
      id: e.id, title: e.title, start: e.start, end: e.end, subjectId: e.subjectId ?? null, chapterId: e.chapterId ?? null,
      anyTime: e.anyTime, repeat: e.repeat, days: [...e.days].sort((a, b) => a - b), until: e.until ?? null, notify: e.notify,
      skipped: [...e.skipped].sort((a, b) => a - b),
    })),
    notes: d.notes.map(n => ({ id: n.id, examId: n.examId, title: n.title, body: n.body, updated: n.updated, subjectId: n.subjectId ?? null })),
    cards: d.cards.map(c => ({
      id: c.id, examId: c.examId, front: c.front, back: c.back, due: c.due, interval: c.interval, ease: c.ease, reps: c.reps,
      lastReviewed: c.lastReviewed, subjectId: c.subjectId ?? null, level: c.level,
    })),
  };
  if (d.timer) {
    const t = d.timer;
    o.timer = { group: t.group, examId: t.examId, subjectId: t.subjectId, chapterId: t.chapterId ?? null, runStart: t.runStart, banked: t.banked, breakUntil: t.breakUntil, rounds: t.rounds };
  }
  o.settings = {
    theme: st.theme, flashcards: st.flashcards, notes: st.notes, openOnSchedule: st.openOnSchedule, pomodoro: st.pomodoro,
    focusMin: st.focusMin, shortBreakMin: st.shortBreakMin, longBreakMin: st.longBreakMin, subtleAlarm: st.subtleAlarm,
    reminderAlarm: st.reminderAlarm, ambient: st.ambient, autoBackup: st.autoBackup, lastBackup: st.lastBackup,
  };
  return JSON.stringify(o);
}

// ---- subject colours (TrackIt pColor indices) ----

export const SUBJECT_PALETTE = [
  '#E53935', '#D81B60', '#8E24AA', '#5E35B1', '#3949AB',
  '#3D5AFE', '#1E88E5', '#039BE5', '#00ACC1', '#00897B',
  '#43A047', '#FF8A00', '#F4511E', '#6D4C41', '#546E7A',
  '#7CB00F', '#C0CA33', '#FDD835', '#0FA47A', '#757575',
];
export const subjectColor = i => SUBJECT_PALETTE[((i % 20) + 20) % 20];
