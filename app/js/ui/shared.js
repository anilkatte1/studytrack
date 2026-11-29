// Components used by several screens: the exam header (with its exam picker) and the day strip.

import { App, html, raw, icon, options, prompt, confirm, sheet, panel, pct, bigButton } from './app.js';
import { examProgress } from '../core/model.js';
import { Repo, Store } from '../core/store.js';
import { TEMPLATES } from '../core/templates.js';
import { Time } from '../core/time.js';

/** Blue exam selector pill with share and settings buttons. onShare: action name for the share button. */
export function examHeader(ctx, shareAct = 'examShare') {
  const exam = ctx.exam;
  if (!exam) return '';
  return html`<header class="exam-header">
    <button class="exam-pill" data-act="examPick"><span>${exam.name}</span>${raw(icon('r.KeyboardArrowDown', 24))}</button>
    <button class="icon-btn" data-act="${shareAct}" aria-label="Share">${raw(icon('r.Share', 28))}</button>
    <button class="icon-btn" data-act="openSettings" aria-label="Settings">${raw(icon('r.Settings', 31))}</button>
  </header>`;
}

/** The exam picker sheet and everything reachable from it. */
export function openExamPicker() {
  const id = sheet({
    title: 'Select', cls: 'exam-picker',
    actions: {
      exSelect(el) { Repo.selectExam(+el.dataset.id); App.pop(id); },
      exOptions(el) { examOptions(+el.dataset.id, id); },
      exAdd() {
        options([
          { label: 'Use a Template', run: () => templatePicker(t => { App.pop(id); Repo.addExamFrom(t.name, t.subjects); }) },
          { label: 'Add Custom', run: () => prompt({ title: 'Add New', label: 'Enter Exam or Project Name', onDone: n => { if (n) { Repo.addExam(n); App.pop(id); } } }) },
        ]);
      },
    },
    body: ctx => html`<div class="exam-list">${ctx.d.exams.map(e => html`
        <div class="panel exam-row" data-key="${e.id}" data-act="exSelect" data-long="exOptions" data-id="${e.id}">
          <div class="grow"><div class="t15m">${e.name}</div><div class="muted">Completed: ${pct(examProgress(e))}</div></div>
          <button class="icon-btn small" data-act="exOptions" data-id="${e.id}" aria-label="Exam options">${raw(icon('MoreVert', 22))}</button>
        </div>`)}
        ${bigButton('Add New Exam/Project', 'exAdd')}
        <div style="height:24px"></div></div>`,
  });
}

function examOptions(examId, pickerId) {
  const e = Store.data.exams.find(x => x.id === examId);
  if (!e) return;
  options([
    { label: 'View', run: () => { Repo.selectExam(e.id); App.pop(pickerId); } },
    { label: 'Edit', run: () => prompt({ title: 'Edit', label: 'Exam or project name', initial: e.name, onDone: n => n && Repo.renameExam(e.id, n) }) },
    { label: 'Move up', run: () => Repo.moveExam(e.id, -1) },
    { label: 'Move down', run: () => Repo.moveExam(e.id, 1) },
    { label: 'Delete', run: () => confirm({ title: `Delete ${e.name}?`, text: 'This deletes all its subjects, sessions, notes and flashcards.', onDone: ok => ok && Repo.deleteExam(e.id) }) },
  ]);
}

/** Built-in exam templates with search. onPick(template). */
export function templatePicker(onPick) {
  const st = { q: '' };
  const id = sheet({
    title: 'Templates', cls: 'tall',
    actions: {
      tpQ(el) { st.q = el.value; },
      tpPick(el) { const t = TEMPLATES[+el.dataset.i]; App.pop(id); onPick(t); },
    },
    body: () => {
      const q = st.q.toLowerCase();
      return html`<div class="pad16"><input class="pill-input" data-input="tpQ" placeholder="Search exams" value="${st.q}" autocomplete="off"></div>
        <div class="tpl-list">${TEMPLATES.map((t, i) => (!q || t.name.toLowerCase().includes(q) || t.about.toLowerCase().includes(q)) ? html`
          <button class="tpl-row" data-act="tpPick" data-i="${i}"><b>${t.name}</b><span class="muted">${t.about} · ${t.subjects.length} subjects</span></button>` : '')}</div>`;
    },
  });
}

/** Horizontal strip of recent days with time studied; today at the right end. spans: [[start, length]] */
export function dayStrip(spans, now, runningMs) {
  const today = Time.dayStart(now);
  const perDay = new Map();
  for (const [start, len] of spans) { const k = Time.dayStart(start); perDay.set(k, (perDay.get(k) || 0) + len); }
  const cols = [];
  for (let i = 59; i >= 0; i--) {
    const day = Time.addDays(today, -i);
    const ms = (perDay.get(day) || 0) + (i === 0 ? runningMs : 0);
    cols.push(html`<div class="ds-col ${i === 0 ? 'today' : ''}" data-key="${day}">
      <span class="ds-m">${Time.fmt('MMM', day)}</span><span class="ds-d">${Time.dayOfMonth(day)}</span><span class="ds-t">${Time.clock(ms)}</span></div>`);
  }
  return html`<div class="day-strip" data-scroll-end>${cols}</div>`;
}

export { panel };
