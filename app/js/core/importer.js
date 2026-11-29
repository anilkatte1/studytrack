// Data import (port of IsarReader.kt, TrackItImport.kt and the Importer object).
// No DOM here: parseImport() takes the file's bytes and returns a preview the Settings screen shows
// before anything is written (Store.applyImport does the writing).
//
// ImportPreview { source, exams, sessions, events, notes, cards, settings, fullBackup, itemCount, totalMs }
//   fullBackup: a full StudyTrack backup (AppData) — replacing restores it exactly.

import { DEFAULT_SETTINGS, decode, newId } from './model.js';
import { DAY, DAY_CODES, HOUR, MIN, Time } from './time.js';

/** Detects the format and parses it. Throws with a readable message when the file isn't supported. */
export function parseImport(bytes) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (IsarReader.isIsar(bytes)) return trackItImport(new IsarReader(bytes));
  // First non-whitespace byte is '{' (a UTF-8 byte-order mark is skipped too — iOS editors add one).
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (i < bytes.length && isSpace(bytes[i])) i++;
  if (bytes[i] === 0x7b) {
    const d = decode(new TextDecoder().decode(bytes));
    return preview('StudyTrack backup', d.exams, d.sessions, d.events, d.notes, d.cards, d.settings, d);
  }
  throw new Error("This file isn't a TrackIt export (.isar) or a StudyTrack backup (.json)");
}

const isSpace = b => b === 0x20 || (b >= 0x09 && b <= 0x0d) || (b >= 0x1c && b <= 0x1f);

function preview(source, exams, sessions, events, notes, cards, settings, fullBackup = null) {
  return {
    source, exams, sessions, events, notes, cards, settings, fullBackup,
    itemCount: exams.reduce((a, e) => a + e.subjects.reduce((b, s) => b + s.chapters.length, 0), 0),
    totalMs: sessions.reduce((a, s) => a + (s.end - s.start), 0),
  };
}

// ---- Isar ----

const HDR = 20;
const MAIN_TREE = 0x6c;
const P_BRANCH = 0x01;
const P_DUPFIX = 0x20;
const F_BIGDATA = 0x01;
const F_SUBDATA = 0x02;
const MAGIC = [0x11, 0x4c, 0xef, 0xbd, 0x9d, 0x65, 0x59];
const LONG_MIN = -(2n ** 63n);
const utf8 = new TextDecoder();

/** 64-bit value → Number when exact, BigInt otherwise (Isar ids can be 64-bit hashes). */
const long = v => (v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v);

/**
 * Read-only reader for an Isar 3 database file (libmdbx storage), as written by
 * TrackIt's "Export Data" (trackit_backup_db.isar).
 *
 * Layout used:
 *  - libmdbx: 3 meta pages, the one with the highest txnid is current; its MAIN tree
 *    lists named sub-databases (one per Isar collection, plus `_info` holding the
 *    schema JSON of each collection).
 *  - Isar object: u16 static size, then each property in schema order
 *    (Bool 1 byte 0/1/2 = null/false/true, Int/Float 4, Long/Double/DateTime 8,
 *    String/List = u24 offset to [u24 length][payload]). Null Long = Long.MIN_VALUE.
 *  - Object key: id as u64 little-endian with the sign bit flipped.
 *
 * Longs come back as Numbers (BigInt only when they don't fit exactly), Ints and Bytes as Numbers.
 */
export class IsarReader {
  /** libmdbx magic at byte 0x14 of the first meta page. */
  static isIsar(b) { return b.length > 4096 * 3 && MAGIC.every((m, i) => b[0x15 + i] === m); }

  constructor(bytes) {
    if (!IsarReader.isIsar(bytes)) throw new Error('Not an Isar database file');
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pageSize = this.detectPageSize();
    this.dbs = new Map(); // collection -> root page
    let meta = 0;
    for (let i = 1; i < 3; i++) if (this.u32(i * this.pageSize + 28) > this.u32(meta * this.pageSize + 28)) meta = i;
    const mainRoot = this.u32(meta * this.pageSize + MAIN_TREE + 8);
    const entries = [];
    this.walk(mainRoot, 0, (key, data, flags) => { if (flags & F_SUBDATA) entries.push([key, data]); });
    for (const [k, off] of entries) this.dbs.set(utf8.decode(k), this.u32(off + 8));
    this._schemas = null;
  }

  get collections() { return new Set([...this.dbs.keys()].filter(k => !k.startsWith('_'))); }

  get schemas() {
    if (this._schemas) return this._schemas;
    const m = new Map();
    const root = this.dbs.get('_info');
    if (root != null) {
      this.forEach(root, (_, value) => {
        try { const o = JSON.parse(utf8.decode(value)); if (typeof o?.name === 'string') m.set(o.name, o); } catch {}
      });
    }
    return (this._schemas = m);
  }

  /** Records of a collection: [{ id, f: {property: value} }]. */
  read(collection) {
    const root = this.dbs.get(collection);
    const schema = this.schemas.get(collection);
    if (root == null || !schema) return [];
    const props = schema.properties || [];
    const out = [];
    this.forEach(root, (key, value) => {
      const k = new DataView(key.buffer, key.byteOffset, key.byteLength).getBigInt64(0, true);
      out.push({ id: long(BigInt.asIntN(64, k ^ LONG_MIN)), f: this.decode(value, props) });
    });
    return out;
  }

  // ---- libmdbx ----

  detectPageSize() {
    const ps = [4096, 8192, 16384, 65536, 2048, 1024].find(ps =>
      [1, 2].every(k => k * ps + 20 <= this.bytes.length && this.u32(k * ps + 16) === k));
    if (!ps) throw new Error('Unsupported database page size');
    return ps;
  }

  u16(o) { return this.view.getUint16(o, true); }
  u32(o) { return this.view.getInt32(o, true); }

  /** Calls f(key, absolute offset of node data, node flags) for every leaf node under root. */
  walk(root, depth, f) {
    if (root < 0 || depth > 32 || (root + 1) * this.pageSize > this.bytes.length) return;
    const o = root * this.pageSize;
    const flags = this.u16(o + 10);
    if (flags & P_DUPFIX) return; // only used by index sub-pages
    const n = this.u16(o + 12) >> 1;
    for (let i = 0; i < n; i++) {
      const p = o + HDR + this.u16(o + HDR + i * 2);
      if (flags & P_BRANCH) { this.walk(this.u32(p), depth + 1, f); continue; }
      const ks = this.u16(p + 6);
      f(this.bytes.slice(p + 8, p + 8 + ks), p + 8 + ks, this.bytes[p + 4]);
    }
  }

  /** Leaf (key, value) pairs in key order, resolving values stored on large pages. */
  forEach(root, f) {
    this.walk(root, 0, (key, off, flags) => {
      const size = this.u32(off - key.length - 8);
      let value;
      if (flags & F_BIGDATA) {
        const pg = this.u32(off);
        value = this.bytes.slice(pg * this.pageSize + HDR, pg * this.pageSize + HDR + size);
      } else value = this.bytes.slice(off, off + size);
      f(key, value);
    });
  }

  // ---- Isar object ----

  decode(d, props) {
    const b = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const staticSize = b.getUint16(0, true);
    const u24 = o => d[o] | (d[o + 1] << 8) | (d[o + 2] << 16);
    const str = off => (off === 0 || off + 3 > d.length ? null : utf8.decode(d.subarray(off + 3, off + 3 + u24(off))));
    const m = {};
    let p = 2;
    for (const pr of props) {
      const { name, type } = pr;
      const size = type === 'Bool' || type === 'Byte' ? 1 : type === 'Int' || type === 'Float' ? 4
        : type === 'Long' || type === 'Double' || type === 'DateTime' ? 8 : 3;
      if (p + size > staticSize) { m[name] = null; continue; } // property added after this object was written
      switch (type) {
        case 'Bool': m[name] = d[p] === 0 ? null : d[p] === 2; break;
        case 'Byte': m[name] = d[p]; break;
        case 'Int': { const v = b.getInt32(p, true); m[name] = v === -2147483648 ? null : v; break; }
        case 'Float': { const v = b.getFloat32(p, true); m[name] = Number.isNaN(v) ? null : v; break; }
        case 'Long': case 'DateTime': { const v = b.getBigInt64(p, true); m[name] = v === LONG_MIN ? null : long(v); break; }
        case 'Double': { const v = b.getFloat64(p, true); m[name] = Number.isNaN(v) ? null : v; break; }
        case 'String': m[name] = str(u24(p)); break;
        default: {
          const off = u24(p);
          if (off === 0) { m[name] = null; break; }
          const n = u24(off);
          const idx = Array.from({ length: n }, (_, i) => i);
          switch (type) {
            case 'StringList': {
              // [count][(length + 1) per item, 0 = null][item bytes back to back]
              let p2 = off + 3 + n * 3;
              m[name] = idx.map(i => {
                const l = u24(off + 3 + i * 3);
                if (l === 0) return null;
                const s = utf8.decode(d.subarray(p2, p2 + l - 1));
                p2 += l - 1;
                return s;
              });
              break;
            }
            case 'LongList': case 'DateTimeList': m[name] = idx.map(i => long(b.getBigInt64(off + 3 + i * 8, true))); break;
            case 'IntList': m[name] = idx.map(i => b.getInt32(off + 3 + i * 4, true)); break;
            case 'BoolList': m[name] = idx.map(i => d[off + 3 + i] === 2); break;
            case 'DoubleList': m[name] = idx.map(i => b.getFloat64(off + 3 + i * 8, true)); break;
            default: m[name] = null;
          }
        }
      }
      p += size;
    }
    return m;
  }
}

// ---- TrackIt → StudyTrack ----

const LEVELS = ['Book', 'Chapter', 'Topic', 'SubTopic'];
const num = v => (v == null ? null : Number(v));
const bool = v => (typeof v === 'boolean' ? v : null);
const text = v => (typeof v === 'string' ? v : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Maps TrackIt's collections onto StudyTrack:
 *  Exam -> Exam, Subject -> Subject, Book/Chapter/Topic/SubTopic -> nested items,
 *  StudySession -> Session, Note -> Note, Flashcard -> Card, TimeTable -> Events,
 *  UserPref -> Settings. Every id is re-issued so imports never collide with existing data.
 */
function trackItImport(r) {
  const ids = new Map();
  const nid = (kind, old) => { const k = `${kind}:${old}`; if (!ids.has(k)) ids.set(k, newId()); return ids.get(k); };
  const lookup = (kind, old) => (old == null ? null : ids.get(`${kind}:${old}`) ?? null);
  const micros = v => { const n = num(v); return n == null ? null : n > 100_000_000_000_000 ? Math.trunc(n / 1000) : n; };
  const notDisabled = rec => rec.f.isDisabled !== true;

  const rawExams = r.read('Exam');
  const rawSubjects = r.read('Subject').filter(notDisabled);
  const levelRecs = Object.fromEntries(LEVELS.map(k => [k, r.read(k).filter(notDisabled)]));

  // Map every item id first so children can point at parents regardless of read order.
  rawExams.forEach(e => nid('Exam', e.id));
  rawSubjects.forEach(s => nid('Subject', s.id));
  for (const k of LEVELS) levelRecs[k].forEach(x => nid(k, x.id));

  const parentKind = level => { const i = LEVELS.indexOf(level); return i === 0 ? 'Subject' : LEVELS[i - 1]; };

  // Which subject each item belongs to, following parentId chains upward.
  const subjectOf = new Map();
  function resolveSubject(level, rec, depth = 0) {
    const key = `${level}:${rec.id}`;
    if (subjectOf.has(key)) return subjectOf.get(key);
    const pk = parentKind(level);
    const pid = rec.f.parentId;
    if (pid == null) return null;
    let res = null;
    if (pk === 'Subject') res = ids.get(`Subject:${pid}`) ?? null;
    else if (depth <= 6) {
      const parent = levelRecs[pk]?.find(x => x.id == pid); // == : Number vs BigInt ids
      if (parent) res = resolveSubject(pk, parent, depth + 1);
    }
    if (res != null) subjectOf.set(key, res);
    return res;
  }

  const itemsBySubject = new Map();
  for (const level of LEVELS) for (const rec of levelRecs[level]) {
    const subject = resolveSubject(level, rec);
    if (subject == null) continue;
    const pk = parentKind(level);
    // Items hanging directly off a subject are top level; deeper ones nest under their parent.
    const parent = pk === 'Subject' ? null : lookup(pk, rec.f.parentId);
    const name = (text(rec.f.title) || '').trim() || 'Untitled';
    const ch = { id: nid(level, rec.id), name, done: rec.f.isCompleted === true, parentId: parent };
    if (!itemsBySubject.has(subject)) itemsBySubject.set(subject, []);
    itemsBySubject.get(subject).push([num(rec.f.position) ?? 0, ch]);
  }

  const byFirst = (a, b) => a[0] - b[0]; // stable, like sortedBy
  const subjectsByExam = new Map();
  for (const s of rawSubjects) {
    const exam = lookup('Exam', s.f.examId);
    if (exam == null) continue;
    const sid = nid('Subject', s.id);
    const chapters = (itemsBySubject.get(sid) || []).sort(byFirst).map(x => x[1]);
    if (!subjectsByExam.has(exam)) subjectsByExam.set(exam, []);
    subjectsByExam.get(exam).push([num(s.f.position) ?? 0, {
      id: sid, name: (text(s.f.title) || '').trim() || 'Untitled', color: num(s.f.pColor) ?? 15, chapters,
    }]);
  }

  const exams = [...rawExams].sort((a, b) => (num(a.f.createdAt) ?? 0) - (num(b.f.createdAt) ?? 0)).map(e => {
    const id = nid('Exam', e.id);
    return { id, name: (text(e.f.name) || '').trim() || 'Imported exam', subjects: (subjectsByExam.get(id) || []).sort(byFirst).map(x => x[1]) };
  });

  // Most specific item studied, if any.
  const itemOf = f => lookup('SubTopic', f.subTopicId) ?? lookup('Topic', f.topicId) ?? lookup('Chapter', f.chapterId) ?? lookup('Book', f.bookId);

  const sessions = [];
  for (const s of r.read('StudySession')) {
    const exam = lookup('Exam', s.f.examId);
    const subject = lookup('Subject', s.f.subjectId);
    const start = micros(s.f.startTime);
    if (exam == null || subject == null || start == null) continue;
    // totalSeconds is what TrackIt counts (pauses excluded), so the session length follows it.
    const secs = num(s.f.totalSeconds) ?? Math.trunc(((micros(s.f.endTime) ?? start) - start) / 1000);
    const id = newId();
    sessions.push({ id, group: id, examId: exam, subjectId: subject, chapterId: itemOf(s.f), start, end: start + Math.max(0, secs) * 1000 });
  }

  const notes = [];
  for (const n of r.read('Note')) {
    const exam = lookup('Exam', n.f.examId) ?? exams[0]?.id ?? null;
    if (exam == null) continue;
    const body = plainText(text(n.f.text) || '');
    if (n.f.isEmpty === true && !body.trim() && !(text(n.f.title) || '').trim()) continue;
    notes.push({
      id: newId(), examId: exam, title: text(n.f.title) || '', body,
      updated: micros(n.f.updatedAt ?? n.f.createdAt) ?? 0, subjectId: lookup('Subject', n.f.subjectId),
    });
  }

  const today = Time.dayStart(Date.now());
  const cards = [];
  for (const c of r.read('Flashcard')) {
    const exam = lookup('Exam', c.f.examId) ?? exams[0]?.id ?? null;
    if (exam == null) continue;
    const q = text(c.f.questionText) || '', a = text(c.f.answerText) || '';
    if (!q.trim() && !a.trim()) continue;
    const level = Math.max(0, Math.trunc(num(c.f.level) ?? 0));
    const next = micros(c.f.nextAttempt);
    cards.push({
      id: newId(), examId: exam, front: plainText(q), back: plainText(a),
      due: next != null ? Time.dayStart(next) : today,
      interval: level === 0 ? 0 : 1 << Math.min(level - 1, 8),
      ease: 2.5, reps: level, lastReviewed: micros(c.f.lastAttempt) ?? 0,
      subjectId: lookup('Subject', c.f.subjectId), level: Math.max(1, level),
    });
  }

  const events = [];
  for (const t of r.read('TimeTable')) {
    const e = timetable(t.f, lookup('Subject', t.f.subjectId),
      lookup('SubTopic', t.f.subTopicId) ?? lookup('Topic', t.f.topicId) ?? lookup('Chapter', t.f.chapterId) ?? lookup('Book', t.f.bookId));
    if (e) events.push(e);
  }

  const p = r.read('UserPref')[0]?.f;
  const settings = p ? {
    ...DEFAULT_SETTINGS,
    theme: p.isDarkMode === true ? 2 : 0,
    flashcards: bool(p.isFlashcardEnabled) ?? true,
    notes: bool(p.isNotesEnabled) ?? true,
    openOnSchedule: /schedul/i.test(text(p.startTab) || ''),
    pomodoro: p.isPomodoroDisabled === false,
    focusMin: clamp(Math.trunc((num(p.focusTime) ?? 3600) / 60), 5, 600),
    shortBreakMin: clamp(Math.trunc((num(p.shortBreakTime) ?? 600) / 60), 1, 120),
    longBreakMin: clamp(Math.trunc((num(p.longBreakTime) ?? 1200) / 60), 1, 180),
    subtleAlarm: bool(p.isSubtleAlarmEnabled) ?? true,
    reminderAlarm: p.isPomodoroReminderEnabled === true,
    ambient: text(p.ambientAudio)?.toLowerCase() ?? 'none',
  } : null;

  return preview('TrackIt export', exams, sessions, events, notes, cards, settings);
}

/** TrackIt stores rich text as a Quill delta; keep just the text. */
function plainText(s) {
  const t = s.trim();
  if (!t.startsWith('[')) return s;
  try {
    const a = JSON.parse(t);
    if (!Array.isArray(a)) return s;
    return a.map(o => (o && typeof o === 'object' && typeof o.insert === 'string' ? o.insert : '')).join('').trimEnd();
  } catch { return s; }
}

/** TrackIt timetable entry -> repeating StudyTrack event. Times are microseconds; days are "MO".."SU". */
function timetable(f, subjectId, chapterId) {
  const ms = v => { const n = num(v); return n == null ? null : n > 100_000_000_000_000 ? Math.trunc(n / 1000) : n; };
  const from = ms(f.from);
  if (from == null) return null;
  const to = ms(f.to) ?? from + HOUR;
  const first = Time.dayStart(ms(f.startDate) ?? from);
  const start = first + Time.minuteOfDay(from) * MIN;
  let len = to - from;
  if (len <= 0) len += DAY;
  len = clamp(len, MIN, DAY);
  const repeat = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' }[(text(f.repeat) || '').toLowerCase()] || 'Once';
  const days = new Set();
  for (const code of Array.isArray(f.days) ? f.days : []) {
    const i = DAY_CODES.findIndex(c => c.toLowerCase() === (code ?? '').slice(0, 2).toLowerCase());
    if (i >= 0) days.add(i + 1);
  }
  const skipped = new Set();
  for (const v of Array.isArray(f.skippedDates) ? f.skippedDates : []) { const m = ms(v); if (m != null) skipped.add(Time.dayStart(m)); }
  return {
    id: newId(), title: (text(f.subjectTitle) || '').trim() || 'Study', start, end: start + len,
    subjectId, chapterId, anyTime: f.isAnyTime === true, repeat,
    days: [...days].sort((a, b) => a - b), until: ms(f.endDate), notify: f.isEnableNotification === true,
    skipped: [...skipped].sort((a, b) => a - b),
  };
}
