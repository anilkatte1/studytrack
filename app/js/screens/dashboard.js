// Subjects tab (port of DashboardScreen.kt): exam header, day strip, All/Due filter with the exam's
// completion and time, one card per subject (swipe left for ⋮, tap to expand its syllabus tree)
// and TrackIt's "Add New Subject" flow (Search Templates, Import Template, Add Custom).

import {
  App, html, raw, icon, ring, bar, segmented, pct, options, nameSheet, prompt, confirm, dialog, shareText, pickFile,
} from '../ui/app.js';
import { examHeader, dayStrip } from '../ui/shared.js';
import { Repo } from '../core/store.js';
import { children, progressOf, subjectProgress, examProgress, subjectColor } from '../core/model.js';
import { TEMPLATES } from '../core/templates.js';
import { SubjectTemplate } from '../core/subjectTemplate.js';
import { Time } from '../core/time.js';

export const name = 'dashboard';

// open: subject id → details shown; expanded: chapter id → children shown; slide: subject id → swipe offset (px);
// drag: subject id being dragged; add*: the one "Add New …" field that is open.
const S = () => App.st('dashboard', { dueOnly: false, open: {}, expanded: {}, slide: {}, drag: null, addKey: null, addText: '', addSid: null, addParent: null });

// TrackIt: swiping the card left slides its top row 108 dp and uncovers a round ⋮ (38 dp) on the right.
const REVEAL = 108;
const SLOP = 8;
const rowStyle = v => `transform:translateX(${v}px)`;
const moreStyle = v => `opacity:${+Math.min(1, Math.max(0, -v / REVEAL)).toFixed(3)}${v < 0 ? '' : ';visibility:hidden'}`;

/** Session time of the current exam, the running segment and per-subject totals. */
function totals(ctx) {
  const exam = ctx.exam, t = ctx.d.timer;
  const sessions = ctx.d.sessions.filter(s => s.examId === exam.id);
  const runningMs = t && t.examId === exam.id && t.runStart !== 0 ? ctx.now - t.runStart : 0;
  const subjectTime = id => sessions.reduce((a, s) => a + (s.subjectId === id ? s.end - s.start : 0), 0) + (t?.subjectId === id ? runningMs : 0);
  const total = sessions.reduce((a, s) => a + s.end - s.start, 0) + runningMs;
  return { sessions, runningMs, subjectTime, total };
}

function summary(e, total) {
  return [
    `${e.name} — ${pct(examProgress(e))} complete, ${Time.dh(total)} studied`,
    ...e.subjects.map(s => `• ${s.name}: ${Math.trunc(subjectProgress(s) * 100)}%`),
    'Tracked with StudyTrack',
  ].join('\n');
}

export function render(ctx) {
  const exam = ctx.exam;
  if (!exam) return '';
  const st = S();
  const { sessions, runningMs, subjectTime, total } = totals(ctx);
  const due = exam.subjects.filter(s => subjectProgress(s) < 1);
  const shown = st.dueOnly ? due : exam.subjects;
  // The date strip runs edge to edge; everything else keeps TrackIt's 16 dp side margin.
  // "Add New Subject" (TrackIt): 85 dp tall, 16 dp corners, 17 sp label, 54 dp white circle.
  return html`${examHeader(ctx, 'dashShare')}
    <div class="dash-list">
      ${dayStrip(sessions.map(s => [s.start, s.end - s.start]), ctx.now, runningMs)}
      <div class="dash-filter">
        <div><div class="dash-lbl">Filter</div>${segmented([`All (${exam.subjects.length})`, `Due (${due.length})`], st.dueOnly ? 1 : 0, 'dashFilter', { cls: 'fit' })}</div>
        <div class="grow"></div>
        ${statBox('Completed', pct(examProgress(exam)))}
        ${statBox('Time Spent', Time.dh(total))}
      </div>
      <div class="dash-cards">${shown.map(s => subjectCard(exam, s, subjectTime(s.id)))}</div>
      <button class="dash-add" data-act="addSubject"><span>Add New Subject</span><span class="dash-add-plus">${raw(icon('r.Add', 28))}</span></button>
    </div>`;
}

const statBox = (label, value) => html`<div class="dash-stat"><div class="dash-lbl">${label}</div><div class="dash-stat-box">${value}</div></div>`;

// TrackIt: 16 dp corners, 11 dp padding, 77 dp ring, 17 sp title and time, 54 dp play button.
function subjectCard(exam, s, timeMs) {
  const st = S();
  const accent = subjectColor(s.color), p = subjectProgress(s);
  const open = !!st.open[s.id], slide = st.slide[s.id] || 0;
  // Details: rows start at x31 (4 dp inside the ring column) under an inset divider (TrackIt).
  return html`<div class="panel sc" data-key="${s.id}" style="--c:${accent}" data-act="cardTap" data-long="cardLong" data-id="${s.id}">
    <div class="sc-top ${st.drag === s.id ? 'dragging' : ''}" data-id="${s.id}">
      <button class="sc-more" data-act="cardMore" data-id="${s.id}" aria-label="Options" style="${moreStyle(slide)}">${raw(icon('MoreVert', 20))}</button>
      <div class="sc-row" style="${rowStyle(slide)}">
        <div class="sc-ring" role="button" data-act="openSubject" data-id="${s.id}" aria-label="Open ${s.name}">${ring(p, 77, 8, accent, `${Math.round(p * 100)}%`)}</div>
        <div class="grow sc-text">
          <div class="sc-name">${s.name}</div>
          <div class="sc-time">${Time.dh(timeMs)}</div>
          <button class="sc-details" data-act="cardDetails" data-id="${s.id}">${open ? 'Hide Details' : 'See Details'}${raw(icon(open ? 'r.KeyboardArrowUp' : 'r.KeyboardArrowDown', 18))}</button>
        </div>
        <button class="sc-play" data-act="cardPlay" data-id="${s.id}" aria-label="Start">${raw(icon('r.PlayArrow', 34))}</button>
      </div>
    </div>
    ${open ? html`<div class="sc-body"><div class="sc-divider"></div>${items(s, null, 0)}</div>` : ''}
  </div>`;
}

const levelName = depth => ['Unit', 'Chapter', 'Topic'][depth] || 'Sub-topic';

/** One level of the syllabus tree: rows that expand in place, then "Add New <level>" (TrackIt's layout). */
function items(s, parent, depth) {
  const st = S();
  const rows = children(s, parent).map(c => {
    const p = progressOf(s, c);
    const leaf = !children(s, c.id).length;
    const done = leaf ? c.done : p >= 1;
    // TrackIt row: 15 sp name, 8 dp bar, 12 sp percentage, 32 dp tick and play buttons, 54.5 dp pitch.
    return html`<div class="ch-row" data-key="c${c.id}" data-act="chTap" data-long="chLong" data-sid="${s.id}" data-id="${c.id}" data-depth="${depth}">
        <div class="grow">
          <div class="ch-name">${c.name}</div>
          <div class="ch-bar">${bar(p, 'var(--c)')}<span>${p >= 1 ? '100%' : (p * 100).toFixed(1) + '%'}</span></div>
        </div>
        <button class="ch-tick ${done ? 'on' : ''}" data-act="chCheck" data-sid="${s.id}" data-id="${c.id}" aria-label="Done">${raw(icon('r.Check', 18))}</button>
        <button class="ch-play" data-act="chPlay" data-sid="${s.id}" data-id="${c.id}" aria-label="Study">${raw(icon('r.PlayArrow', 17))}</button>
      </div>
      ${st.expanded[c.id] ? html`<div class="ch-kids" data-key="k${c.id}"><div class="ch-line"></div><div class="grow">${items(s, c.id, depth + 1)}</div></div>` : ''}`;
  });
  return html`${rows}${addInline(`Add New ${levelName(depth)}`, s.id, parent)}`;
}

/** Outlined "Add New …" button that turns into a text field with save / cancel. */
function addInline(label, sid, parent) {
  const st = S();
  const key = `${sid}:${parent ?? 'r'}`;
  if (st.addKey !== key) return html`<button class="add-inline" data-key="a${key}" data-act="aiOpen" data-k="${key}" data-sid="${sid}" data-parent="${parent ?? ''}">${label}</button>`;
  return html`<div class="ai-edit" data-key="e${key}" data-act="noop">
    <input class="ai-input" data-input="aiInput" data-enter="aiSave" placeholder="Enter name" value="${st.addText}" autocomplete="off" autocapitalize="sentences" enterkeyhint="done">
    <button class="ai-ok" data-act="aiSave" aria-label="Save">${raw(icon('Check', 24))}</button>
    <button class="ai-cancel" data-act="aiCancel" aria-label="Cancel">${raw(icon('Close', 24))}</button>
  </div>`;
}

// ---- flows ----

const subjectOf = (ctx, el) => ctx.exam?.subjects.find(s => s.id === +(el.dataset.sid || el.dataset.id)) || null;

function openSubject(id) { App.ui.subjectId = id; App.ui.tab = 'Subjects'; }
function play(examId, sid, chapterId) { Repo.startTimer(examId, sid, chapterId); openSubject(sid); }

/** TrackIt's subject options. */
function subjectOptions(exam, s) {
  options([
    { label: 'Add Below', run: () => addSubjectFlow(exam.id, s.id) },
    {
      label: 'Edit', run: () => nameSheet({
        hint: 'Enter Subject Name', initial: s.name, color: s.color,
        onSave: (n, c) => { Repo.renameSubject(exam.id, s.id, n); if (c != null && c !== s.color) Repo.setSubjectColor(exam.id, s.id, c); },
      }),
    },
    { label: 'Copy', run: () => Repo.copySubject(exam.id, s.id) },
    { label: 'Share Template', run: () => shareText(SubjectTemplate.write(s)) },
    { label: 'Delete', run: () => confirm({ title: `Delete ${s.name}?`, text: 'Its chapters and study time will be removed.', onDone: ok => ok && Repo.deleteSubject(exam.id, s.id) }) },
  ]);
}

/**
 * TrackIt's "Add New Subject": an Options sheet (Search Templates, Import Template, Add Custom),
 * each leading to its own picker. `after` places the new subject right below that one.
 */
function addSubjectFlow(examId, after = null) {
  options([
    { label: 'Search Templates', run: () => subjectTemplateSearch((n, chs) => Repo.addSubject(examId, n, chs, after)) },
    // Runs inside the tap, so the file picker is allowed to open.
    {
      label: 'Import Template', run: () => pickFile('text/*,.txt').then(f => {
        if (!f) return;
        const parsed = SubjectTemplate.read(f.text);
        if (parsed) Repo.addSubjectTree(examId, parsed.name, parsed.chapters, after);
        else App.toast("That file isn't a subject template");
      }),
    },
    { label: 'Add Custom', run: () => nameSheet({ hint: 'Enter Subject Name', onSave: n => Repo.addSubject(examId, n, [], after) }) },
  ]);
}

/** Subjects from the built-in exam outlines, searchable by subject or exam name. onPick(name, chapters). */
function subjectTemplateSearch(onPick) {
  const all = TEMPLATES.flatMap(t => t.subjects.map(([n, chs]) => ({ n, chs, exam: t.name })));
  const st = { q: '' };
  const id = dialog({
    title: 'Search Templates', cls: 'ts-dialog',
    actions: {
      tsQ(el) { st.q = el.value; },
      tsPick(el) { const t = all[+el.dataset.i]; App.pop(id); onPick(t.n, t.chs); },
      tsClose() { App.pop(id); },
    },
    body: () => {
      const q = st.q.toLowerCase();
      return html`<input class="ts-input" data-input="tsQ" placeholder="Search subjects" value="${st.q}" autocomplete="off" enterkeyhint="search">
        <div class="ts-list">${all.map((t, i) => (t.n.toLowerCase().includes(q) || t.exam.toLowerCase().includes(q)) ? html`
          <button class="ts-row" data-key="t${i}" data-act="tsPick" data-i="${i}"><b>${t.n}</b><span>${t.exam} · ${t.chs.length} chapters</span></button>` : '')}</div>`;
    },
    buttons: [{ label: 'Close', act: 'tsClose' }],
  });
}

function chapterOptions(exam, s, c) {
  options([
    {
      label: 'Add Below', run: () => prompt({
        title: `Add below ${c.name}`, label: 'One per line', multiline: true,
        onDone: t => { if (t != null) Repo.addBelow(exam.id, s.id, c.id, t.split(/\r?\n/).map(l => l.trim()).filter(Boolean)); },
      }),
    },
    { label: 'Edit', run: () => prompt({ title: 'Edit', label: 'Name', initial: c.name, onDone: n => { if (n != null) Repo.renameChapter(exam.id, s.id, c.id, n); } }) },
    { label: 'Delete', run: () => confirm({ title: `Delete ${c.name}?`, text: 'It and anything under it will be removed.', onDone: ok => ok && Repo.deleteChapter(exam.id, s.id, c.id) }) },
  ]);
}

// ---- actions ----

export const actions = {
  dashShare(el, ev, ctx) { shareText(summary(ctx.exam, totals(ctx).total)); return false; },
  dashFilter(el) { S().dueOnly = +el.dataset.i === 1; },
  addSubject(el, ev, ctx) { addSubjectFlow(ctx.exam.id); },

  /** Tap on the card: close the swipe if it is open, otherwise show / hide the details. */
  cardTap(el) {
    const st = S(), id = +el.dataset.id;
    if (st.slide[id]) st.slide[id] = 0; else st.open[id] = !st.open[id];
  },
  cardDetails(el) { const st = S(), id = +el.dataset.id; st.open[id] = !st.open[id]; },
  cardLong(el, ev, ctx) {
    if (ev.target.closest?.('input')) return false;
    const s = subjectOf(ctx, el);
    if (s) subjectOptions(ctx.exam, s);
  },
  cardMore(el, ev, ctx) {
    S().slide[+el.dataset.id] = 0;
    const s = subjectOf(ctx, el);
    if (s) subjectOptions(ctx.exam, s);
  },
  cardPlay(el, ev, ctx) { play(ctx.exam.id, +el.dataset.id, null); },

  chTap(el) {
    if (+el.dataset.depth >= 3) return false;
    const st = S(), id = +el.dataset.id;
    st.expanded[id] = !st.expanded[id];
  },
  chCheck(el, ev, ctx) {
    const s = subjectOf(ctx, el), id = +el.dataset.id;
    if (!s) return false;
    if (!children(s, id).length) Repo.toggleChapter(ctx.exam.id, s.id, id);
    else S().expanded[id] = true;
  },
  chPlay(el, ev, ctx) { play(ctx.exam.id, +el.dataset.sid, +el.dataset.id); },
  chLong(el, ev, ctx) {
    const s = subjectOf(ctx, el), c = s?.chapters.find(x => x.id === +el.dataset.id);
    if (c) chapterOptions(ctx.exam, s, c);
    return false;
  },

  aiOpen(el) {
    const st = S();
    Object.assign(st, { addKey: el.dataset.k, addText: '', addSid: +el.dataset.sid, addParent: el.dataset.parent ? +el.dataset.parent : null });
    // Paint now and focus inside the tap, so iPad Safari shows the keyboard.
    App.paint?.();
    document.querySelector('#screen .ai-input')?.focus();
  },
  aiInput(el) { S().addText = el.value; return false; },
  aiSave(el, ev, ctx) {
    const st = S();
    const text = (document.querySelector('#screen .ai-input')?.value ?? st.addText).trim();
    if (text && ctx.exam) Repo.addChapters(ctx.exam.id, st.addSid, [text], st.addParent);
    Object.assign(st, { addKey: null, addText: '' });
  },
  aiCancel() { Object.assign(S(), { addKey: null, addText: '' }); },
  noop: () => false,
};

// ---- swipe to reveal ⋮ ----

const bound = new WeakSet();

export function afterRender(root) {
  for (const el of root.querySelectorAll('.sc-top')) if (!bound.has(el)) { bound.add(el); swipe(el); }
}

/** Horizontal drag on a card's top row (touch, pen or mouse); vertical moves are left to scrolling (touch-action: pan-y). */
function swipe(el) {
  let x0 = 0, y0 = 0, base = 0, armed = false, dragging = false, skipClick = false, skipT = null;
  const id = () => +el.dataset.id;
  const apply = v => {
    S().slide[id()] = v;
    const row = el.querySelector('.sc-row'), more = el.querySelector('.sc-more');
    if (row) row.style.cssText = rowStyle(v);
    if (more) more.style.cssText = moreStyle(v);
  };
  el.addEventListener('pointerdown', ev => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    armed = true; dragging = false; skipClick = false;
    x0 = ev.clientX; y0 = ev.clientY; base = S().slide[id()] || 0;
  });
  el.addEventListener('pointermove', ev => {
    if (!armed) return;
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!dragging) {
      if (Math.abs(dy) > SLOP && Math.abs(dy) >= Math.abs(dx)) { armed = false; return; } // a scroll, not a swipe
      if (Math.abs(dx) < SLOP) return;
      dragging = true; x0 = ev.clientX;
      S().drag = id(); el.classList.add('dragging');
      try { el.setPointerCapture(ev.pointerId); } catch {}
      return;
    }
    ev.preventDefault();
    apply(Math.max(-REVEAL, Math.min(0, base + ev.clientX - x0)));
  });
  const end = cancelled => () => {
    if (!armed) return;
    armed = false;
    if (!dragging) return;
    dragging = false;
    const st = S(), v = st.slide[id()] || 0;
    st.drag = null; el.classList.remove('dragging');
    // Settle (220 ms CSS transition): fully open past half way, otherwise closed.
    st.slide[id()] = !cancelled && v < -REVEAL / 2 ? -REVEAL : 0;
    skipClick = !cancelled;
    clearTimeout(skipT); skipT = setTimeout(() => { skipClick = false; }, 400);
    App.render();
  };
  el.addEventListener('pointerup', end(false));
  el.addEventListener('pointercancel', end(true));
  // The tap that ends a drag must not also toggle the card or start a timer.
  el.addEventListener('click', ev => { if (skipClick) { skipClick = false; ev.stopPropagation(); ev.preventDefault(); } }, true);
}
