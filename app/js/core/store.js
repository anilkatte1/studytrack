// Single source of truth (port of Repo.kt). Every change goes through update(); the new state is
// written to this device's storage immediately and listeners (UI, Drive sync, reminders) are told.

import { DAY, MIN, Time } from './time.js';
import { decode, emptyData, encode, newId, timerElapsed } from './model.js';

const KEY = 'studytrack.data.v1';
const listeners = new Set();

export const Store = {
  data: emptyData(),

  /** Loads saved data (or starts fresh) — call once at startup. */
  init() {
    let d = null;
    try { const raw = localStorage.getItem(KEY); if (raw) d = decode(raw); } catch (e) { console.error('load failed', e); }
    d = d || emptyData();
    // Drop schedule blocks whose subject was deleted.
    const subjects = new Set(d.exams.flatMap(e => e.subjects.map(s => s.id)));
    d.events = d.events.filter(e => e.subjectId == null || subjects.has(e.subjectId));
    if (!d.exams.length) { const e = { id: newId(), name: 'My Exam', subjects: [] }; d.exams = [e]; d.currentExamId = e.id; }
    this.data = d;
    this.save();
  },

  /** listener(before, after, meta) — meta.remote is true when the change came from Google Drive. */
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  update(f, meta = {}) {
    const before = this.data;
    const after = f(before);
    if (!after || after === before) return;
    this.data = after;
    this.save();
    for (const fn of listeners) { try { fn(before, after, meta); } catch (e) { console.error(e); } }
  },

  save() {
    try { localStorage.setItem(KEY, encode(this.data)); }
    catch (e) { console.error('save failed', e); window.dispatchEvent(new CustomEvent('storage-error', { detail: e })); }
  },

  exportJson() { return encode(this.data); },

  /** Replaces everything (restore from a backup / Drive). */
  replaceAll(d, meta = {}) { this.update(() => d, meta); },

  /**
   * Applies an import preview {exams, sessions, events, notes, cards, settings, fullBackup}.
   * replace wipes the current data first; otherwise the imported exams are added alongside.
   */
  applyImport(p, replace) {
    this.update(d => {
      if (replace && p.fullBackup) return p.fullBackup;
      if (replace) {
        const exams = p.exams.length ? p.exams : [{ id: newId(), name: 'My Exam', subjects: [] }];
        return {
          ...emptyData(), exams, currentExamId: exams[0].id,
          sessions: p.sessions, events: p.events, notes: p.notes, cards: p.cards,
          settings: p.settings ? { ...p.settings, autoBackup: d.settings.autoBackup, lastBackup: d.settings.lastBackup } : d.settings,
        };
      }
      return {
        ...d,
        exams: [...d.exams, ...p.exams],
        currentExamId: p.exams[0]?.id ?? d.currentExamId,
        sessions: [...d.sessions, ...p.sessions], events: [...d.events, ...p.events],
        notes: [...d.notes, ...p.notes], cards: [...d.cards, ...p.cards],
      };
    });
  },
};

const U = f => Store.update(f);
const editExam = (examId, f) => U(d => ({ ...d, exams: d.exams.map(e => (e.id === examId ? f(e) : e)) }));
const editSubject = (examId, subjectId, f) => editExam(examId, e => ({ ...e, subjects: e.subjects.map(s => (s.id === subjectId ? f(s) : s)) }));
const move = (list, i, j) => { const a = [...list]; a.splice(j, 0, a.splice(i, 1)[0]); return a; };
const NEW_SUBJECT_COLORS = [15, 5, 11, 9, 2, 0, 18, 7, 3, 12, 16, 1];

/** All mutations, named as in Repo.kt. */
export const Repo = {
  // ---- exams ----
  addExam(name) { const e = { id: newId(), name, subjects: [] }; U(d => ({ ...d, exams: [...d.exams, e], currentExamId: e.id })); },
  renameExam: (id, name) => editExam(id, e => ({ ...e, name })),
  deleteExam(id) {
    U(d => {
      const gone = new Set((d.exams.find(e => e.id === id)?.subjects || []).map(s => s.id));
      let left = d.exams.filter(e => e.id !== id);
      if (!left.length) left = [{ id: newId(), name: 'My Exam', subjects: [] }];
      return {
        ...d, exams: left, currentExamId: left[0].id,
        sessions: d.sessions.filter(s => s.examId !== id), notes: d.notes.filter(n => n.examId !== id),
        cards: d.cards.filter(c => c.examId !== id), events: d.events.filter(e => e.subjectId == null || !gone.has(e.subjectId)),
        timer: d.timer && d.timer.examId === id ? null : d.timer,
      };
    });
  },
  selectExam: id => U(d => ({ ...d, currentExamId: id })),
  moveExam(id, delta) {
    U(d => { const i = d.exams.findIndex(e => e.id === id), j = i + delta; return i < 0 || j < 0 || j >= d.exams.length ? d : { ...d, exams: move(d.exams, i, j) }; });
  },
  /** Adds an exam with a ready-made syllabus: subjects = [[name, [chapter names]]]. */
  addExamFrom(name, subjects) {
    const palette = [15, 5, 11, 9, 2, 0, 18, 7, 3, 12];
    const e = { id: newId(), name, subjects: subjects.map(([s, chs], i) => ({ id: newId(), name: s, color: palette[i % palette.length], chapters: chs.map(c => ({ id: newId(), name: c, done: false, parentId: null })) })) };
    U(d => ({ ...d, exams: [...d.exams, e], currentExamId: e.id }));
  },

  // ---- subjects ----
  addSubject(examId, name, chapterNames, after = null) {
    Repo.addSubjectTree(examId, name, chapterNames.map(c => ({ id: newId(), name: c, done: false, parentId: null })), after);
  },
  /** Adds a subject (chapters may be nested) at the end, or right below `after`. */
  addSubjectTree(examId, name, chapters, after = null, color = null) {
    editExam(examId, e => {
      const used = new Set(e.subjects.map(s => s.color));
      const c = color ?? NEW_SUBJECT_COLORS.find(x => !used.has(x)) ?? (e.subjects.length % 20);
      const s = { id: newId(), name, color: c, chapters };
      const i = e.subjects.findIndex(x => x.id === after);
      const subjects = [...e.subjects];
      if (i < 0) subjects.push(s); else subjects.splice(i + 1, 0, s);
      return { ...e, subjects };
    });
  },
  copySubject(examId, subjectId) {
    const s = Store.data.exams.find(e => e.id === examId)?.subjects.find(x => x.id === subjectId);
    if (!s) return;
    const ids = new Map(s.chapters.map(c => [c.id, newId()]));
    const chapters = s.chapters.map(c => ({ id: ids.get(c.id), name: c.name, done: false, parentId: c.parentId != null ? ids.get(c.parentId) ?? null : null }));
    Repo.addSubjectTree(examId, `${s.name} (Copy)`, chapters, s.id, s.color);
  },
  renameSubject: (examId, subjectId, name) => editSubject(examId, subjectId, s => ({ ...s, name })),
  deleteSubject(examId, subjectId) {
    U(d => ({
      ...d,
      exams: d.exams.map(e => (e.id === examId ? { ...e, subjects: e.subjects.filter(s => s.id !== subjectId) } : e)),
      sessions: d.sessions.filter(s => s.subjectId !== subjectId),
      events: d.events.filter(e => e.subjectId !== subjectId),
      timer: d.timer && d.timer.subjectId === subjectId ? null : d.timer,
    }));
  },
  moveSubject(examId, subjectId, delta) {
    editExam(examId, e => { const i = e.subjects.findIndex(s => s.id === subjectId), j = i + delta; return i < 0 || j < 0 || j >= e.subjects.length ? e : { ...e, subjects: move(e.subjects, i, j) }; });
  },
  /** Moves a subject from index i to index j (drag to reorder). */
  reorderSubject(examId, i, j) { editExam(examId, e => (i === j ? e : { ...e, subjects: move(e.subjects, i, j) })); },
  setSubjectColor: (examId, subjectId, color) => editSubject(examId, subjectId, s => ({ ...s, color })),

  // ---- chapters ----
  addChapters(examId, subjectId, names, parentId = null) {
    editSubject(examId, subjectId, s => ({ ...s, chapters: [...s.chapters, ...names.map(n => ({ id: newId(), name: n, done: false, parentId }))] }));
  },
  /** Inserts siblings right after afterId ("Add Below"). */
  addBelow(examId, subjectId, afterId, names) {
    editSubject(examId, subjectId, s => {
      const i = s.chapters.findIndex(c => c.id === afterId);
      if (i < 0) return s;
      const anchor = s.chapters[i];
      const chapters = [...s.chapters];
      chapters.splice(i + 1, 0, ...names.map(n => ({ id: newId(), name: n, done: false, parentId: anchor.parentId })));
      return { ...s, chapters };
    });
  },
  toggleChapter: (examId, subjectId, chapterId) => editSubject(examId, subjectId, s => ({ ...s, chapters: s.chapters.map(c => (c.id === chapterId ? { ...c, done: !c.done } : c)) })),
  setChapterDone: (examId, subjectId, chapterId, done) => editSubject(examId, subjectId, s => ({ ...s, chapters: s.chapters.map(c => (c.id === chapterId ? { ...c, done } : c)) })),
  setAllChapters: (examId, subjectId, done) => editSubject(examId, subjectId, s => ({ ...s, chapters: s.chapters.map(c => ({ ...c, done })) })),
  renameChapter: (examId, subjectId, chapterId, name) => editSubject(examId, subjectId, s => ({ ...s, chapters: s.chapters.map(c => (c.id === chapterId ? { ...c, name } : c)) })),
  deleteChapter(examId, subjectId, chapterId) {
    editSubject(examId, subjectId, s => {
      const gone = new Set([chapterId]);
      let grew = true;
      while (grew) { grew = false; for (const c of s.chapters) if (c.parentId != null && gone.has(c.parentId) && !gone.has(c.id)) { gone.add(c.id); grew = true; } }
      return { ...s, chapters: s.chapters.filter(c => !gone.has(c.id)) };
    });
  },

  // ---- timer ----
  startTimer(examId, subjectId, chapterId) {
    Repo.stopTimer();
    U(d => ({ ...d, timer: { group: newId(), examId, subjectId, chapterId: chapterId ?? null, runStart: Date.now(), banked: 0, breakUntil: 0, rounds: 0 } }));
  },
  pauseTimer() {
    U(d => {
      const t = d.timer;
      if (!t || t.runStart === 0) return d;
      const now = Date.now();
      return { ...closeSegment(d, t, now), timer: { ...t, runStart: 0, banked: timerElapsed(t, now) } };
    });
  },
  resumeTimer() {
    U(d => {
      const t = d.timer;
      if (!t || t.runStart !== 0) return d;
      return { ...d, timer: { ...t, runStart: Date.now(), banked: t.breakUntil > 0 ? 0 : t.banked, breakUntil: 0 } };
    });
  },
  /** ↻ on a paused timer: keep what was saved, start the readout again from zero. */
  resetTimer() {
    U(d => { const t = d.timer; return !t || t.runStart !== 0 ? d : { ...d, timer: { ...t, group: newId(), banked: 0, breakUntil: 0 } }; });
  },
  /** Pomodoro: a focus block finished — save it and start a short (or every 4th, long) break. */
  startBreak() {
    U(d => {
      const t = d.timer;
      if (!t) return d;
      const now = Date.now(), rounds = t.rounds + 1;
      const mins = rounds % 4 === 0 ? d.settings.longBreakMin : d.settings.shortBreakMin;
      return { ...closeSegment(d, t, now), timer: { ...t, runStart: 0, banked: 0, breakUntil: now + mins * MIN, rounds } };
    });
  },
  stopTimer() {
    U(d => (d.timer ? { ...closeSegment(d, d.timer, Date.now()), timer: null } : d));
  },
  deleteSession: group => U(d => ({ ...d, sessions: d.sessions.filter(s => s.group !== group) })),
  addManualSession(examId, subjectId, chapterId, start, end) {
    const id = newId();
    U(d => ({ ...d, sessions: [...d.sessions, { id, group: id, examId, subjectId, chapterId: chapterId ?? null, start, end }] }));
  },

  // ---- schedule ----
  saveEvent: e => U(d => ({ ...d, events: d.events.some(x => x.id === e.id) ? d.events.map(x => (x.id === e.id ? e : x)) : [...d.events, e] })),
  deleteEvent: id => U(d => ({ ...d, events: d.events.filter(e => e.id !== id) })),
  /** Removes one occurrence of a repeating event. */
  skipOccurrence: (id, day) => U(d => ({ ...d, events: d.events.map(e => (e.id === id ? { ...e, skipped: [...e.skipped, Time.dayStart(day)] } : e)) })),

  // ---- notes ----
  saveNote: n => U(d => ({ ...d, notes: d.notes.some(x => x.id === n.id) ? d.notes.map(x => (x.id === n.id ? n : x)) : [...d.notes, n] })),
  deleteNote: id => U(d => ({ ...d, notes: d.notes.filter(n => n.id !== id) })),

  // ---- flashcards ----
  saveCard: c => U(d => ({ ...d, cards: d.cards.some(x => x.id === c.id) ? d.cards.map(x => (x.id === c.id ? c : x)) : [...d.cards, c] })),
  deleteCard: id => U(d => ({ ...d, cards: d.cards.filter(c => c.id !== id) })),
  /** Days until next review for a grade (0 Hard, 1 Medium, 2 Easy) at the card's level. */
  reviewDays: (level, grade) => Math.max(1, level) * (grade + 1),
  /** Hard keeps the level, Medium and Easy move the card up one level. */
  reviewCard(id, grade) {
    const now = Date.now();
    U(d => ({
      ...d,
      cards: d.cards.map(c => {
        if (c.id !== id) return c;
        const days = Repo.reviewDays(c.level, grade);
        return { ...c, interval: days, reps: c.reps + 1, level: grade === 0 ? Math.max(1, c.level) : c.level + 1, due: Time.dayStart(now) + days * DAY, lastReviewed: now };
      }),
    }));
  },

  // ---- settings ----
  setSettings: f => U(d => ({ ...d, settings: f(d.settings) })),
};

/** Closes the running segment and records it as a session (segments under 5 s are dropped). */
function closeSegment(d, t, now) {
  if (t.runStart === 0 || now - t.runStart < 5000) return d;
  return { ...d, sessions: [...d.sessions, { id: newId(), group: t.group, examId: t.examId, subjectId: t.subjectId, chapterId: t.chapterId ?? null, start: t.runStart, end: now }] };
}
