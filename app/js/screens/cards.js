// Flashcards tab (port of CardsScreen.kt): the "All" panel (due ring, counters, Study Cards), the card list,
// the full-page Add/Edit Flashcard editor and the StudyCardsScreen review session.
// Works for the whole exam or one subject (subject mode).

import { App, html, raw, icon, addFab, subjectHeader, options, confirm, shareText, pickFile } from '../ui/app.js';
import { examHeader } from '../ui/shared.js';
import { Repo, Store } from '../core/store.js';
import { currentExam, newId } from '../core/model.js';
import { DAY, Time } from '../core/time.js';

export const name = 'cards';

const cardsOf = (d, examId, subjectId) => d.cards.filter(c => c.examId === examId && (subjectId == null || c.subjectId === subjectId));
const pad2 = n => String(n).padStart(2, '0');

/** Card with the Kotlin data-class defaults. */
const newCard = (examId, today, subjectId) => ({
  id: 0, examId, front: '', back: '', due: today, interval: 0, ease: 2.5, reps: 0, lastReviewed: 0, subjectId: subjectId ?? null, level: 1,
});

function countdown(ms, accent) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const parts = [[Math.floor(s / 86400), 'days'], [Math.floor(s / 3600) % 24, 'hours'], [Math.floor(s / 60) % 60, 'minutes']];
  return html`<div class="cd-row" style="color:${accent}">${parts.map(([v, l], i) => html`
    ${i > 0 ? html`<span class="cd-sep">&nbsp;:&nbsp;</span>` : ''}
    <div class="cd-part"><b>${pad2(v)}</b><span class="muted">${l}</span></div>`)}</div>`;
}

const counter = (ic, n, label, tint) => html`<div class="cc-counter">
  <div class="cc-n"><span style="color:${tint}">${raw(icon(ic, 20))}</span><b>&nbsp;${n}</b></div><span class="cc-label">${label}</span></div>`;

function cardRow(c, today, accent) {
  const days = Math.max(0, Math.trunc((c.due - today) / DAY));
  return html`<div class="panel card-row" data-key="${c.id}" data-act="editCard" data-id="${c.id}">
    <div class="cr-top" style="color:${accent}">${raw(icon('AccessTime', 20))}<span class="grow">&nbsp;&nbsp;${days <= 1 ? `In ${days} day` : `In ${days} days`}</span>
      <button class="icon-btn" data-act="cardOptions" data-id="${c.id}" aria-label="Card options">${raw(icon('MoreVert', 24))}</button></div>
    <div class="cr-front">${c.front}</div>
    <div class="cr-stars muted">*******</div></div>`;
}

export function render(ctx) {
  if (!ctx.exam) return '';
  const { accent, now } = ctx;
  const cards = cardsOf(ctx.d, ctx.exam.id, ctx.subject?.id);
  const today = Time.dayStart(now);
  const due = cards.filter(c => c.due < today + DAY).length;
  const revised = cards.filter(c => c.lastReviewed >= today).length;
  const later = cards.filter(c => c.due >= today + DAY);
  const next = later.length ? Math.min(...later.map(c => c.due)) : null;

  let status;
  if (!cards.length) status = html`<div class="cp-status">No cards added in this section</div>`;
  else if (due === 0 && next != null) status = html`<div class="cp-status">The section is finished for now!</div>
    <div class="cp-avail muted">Cards will be available in</div>${countdown(next - now, accent)}`;
  else status = html`<div class="cp-status">Cards available for today</div>`;

  return html`<div class="cards-wrap">
    ${ctx.subject ? subjectHeader(ctx.subject.name, accent, 'cardsShare') : examHeader(ctx, 'cardsShare')}
    <div class="cards-list">
      <!-- TrackIt: 15 dp padding, 16 / 12 / 14 sp text, 115 dp ring, 67 dp counters, 65 dp button. -->
      <div class="panel cards-panel"><div class="cp-in">
        <div class="cp-all">All</div>
        <div class="cp-sub muted">Memorize using: spaced repetition</div>
        <div style="height:26px"></div>
        ${status}
        ${!cards.length || due > 0 ? html`<div class="cp-ring-box"><div class="cp-ring" style="border-color:${due > 0 ? accent : 'var(--track)'}">${due}</div></div>` : ''}
        <div class="cp-counters" style="background:color-mix(in srgb, ${accent} 12%, var(--card))">
          ${counter('CalendarMonth', due, 'Due Today', accent)}
          ${counter('EventAvailable', revised, 'Revised', 'var(--on-bg)')}
        </div>
        ${due > 0 || !cards.length ? html`<button class="cp-study" style="--cp-accent:${accent}" data-act="study" ${due > 0 ? '' : raw('disabled')}>Study Cards</button>` : ''}
      </div></div>
      <div class="cards-count">Cards in subject (${cards.length})</div>
      ${[...cards].sort((a, b) => a.due - b.due).map(c => cardRow(c, today, accent))}
    </div>
    <div class="fab-wrap">${addFab('Add Cards', accent, 'addCards')}</div>
  </div>`;
}

export const actions = {
  cardsShare(el, ev, ctx) {
    const cards = cardsOf(ctx.d, ctx.exam.id, ctx.subject?.id);
    shareText(cards.map(c => `Q: ${c.front}\nA: ${c.back}\n`).join('\n') || 'No cards yet');
    return false;
  },
  study(el, ev, ctx) { openStudy(ctx.subject?.id ?? null); },
  editCard(el, ev, ctx) {
    const c = ctx.d.cards.find(x => x.id === +el.dataset.id);
    if (c) openCardEditor(c, ctx.accent);
  },
  cardOptions(el, ev, ctx) {
    const c = ctx.d.cards.find(x => x.id === +el.dataset.id);
    if (!c) return;
    const today = Time.dayStart(Date.now());
    options([
      { label: 'Edit', run: () => openCardEditor(c, ctx.accent) },
      { label: 'Reset progress', run: () => Repo.saveCard({ ...c, level: 1, due: today, interval: 0 }) },
      { label: 'Delete', run: () => confirm({ title: 'Delete this card?', text: c.front.slice(0, 80), onDone: ok => ok && Repo.deleteCard(c.id) }) },
    ]);
  },
  addCards(el, ev, ctx) {
    const examId = ctx.exam.id, subjectId = ctx.subject?.id ?? null, accent = ctx.accent;
    options([
      { label: 'Import From JSON', run: () => importJson(examId, subjectId) },
      { label: 'Add Manually', run: () => openCardEditor(newCard(examId, Time.dayStart(Date.now()), subjectId), accent) },
    ]);
  },
};

/** Imports a JSON list of {"question", "answer"} (or {"front", "back"}) as new cards due today. */
async function importJson(examId, subjectId) {
  const f = await pickFile('application/json,text/plain,.json');
  if (!f) return;
  const today = Time.dayStart(Date.now());
  // Like JSONObject.optString: a missing key falls back, anything else becomes text.
  const opt = (o, k, fb) => (Object.prototype.hasOwnProperty.call(o, k) && o[k] != null ? String(o[k]) : fb);
  let n = -1;
  try {
    const a = JSON.parse(f.text);
    if (!Array.isArray(a) || a.some(o => !o || typeof o !== 'object' || Array.isArray(o))) throw new Error('not a list of objects');
    const cards = a.map(o => ({ ...newCard(examId, today, subjectId), id: newId(), front: opt(o, 'question', opt(o, 'front', '')), back: opt(o, 'answer', opt(o, 'back', '')) }))
      .filter(c => c.front.trim() && c.back.trim());
    cards.forEach(c => Repo.saveCard(c));
    n = cards.length;
  } catch { n = -1; }
  App.toast(n >= 0 ? `${n} cards imported` : 'Expected a JSON list of {"question", "answer"}', 4000);
}

// ---- Add / Edit Flashcard ----

/** Full-page "Add Flashcard" laid out like TrackIt: 15 sp labels, white inputs with a blue top edge, 58 dp pill button. */
function openCardEditor(initial, accent) {
  const st = { front: initial.front, back: initial.back, added: 0 };
  const isNew = initial.id === 0;
  const pageId = App.push({
    kind: 'page', cls: 'card-editor-layer',
    actions: {
      ceFront(el) { st.front = el.value; return false; },
      ceBack(el) { st.back = el.value; return false; },
      ceClose() { App.pop(pageId); },
      ceSave(el) {
        if (!st.front.trim() || !st.back.trim()) return false;
        Repo.saveCard({ ...initial, id: isNew ? newId() : initial.id, front: st.front.trim(), back: st.back.trim() });
        if (!isNew) { App.pop(pageId); return; }
        st.front = ''; st.back = ''; st.added++;
        // A focused field is not overwritten by the next render, so clear the fields here.
        el.closest('.ce-page')?.querySelectorAll('textarea').forEach(t => { t.value = ''; });
      },
    },
    render: () => html`<div class="ce-page" style="--ce-accent:${accent}">
      <div class="ce-bar">
        <button class="icon-btn" data-act="ceClose" aria-label="Back">${raw(icon('ArrowBack', 26))}</button>
        <span class="ce-title">${isNew ? 'Add Flashcard' : 'Edit Flashcard'}</span>
      </div>
      <div class="ce-body">
        <div class="ce-label" style="padding-top:77px">Question:</div>
        <div class="ce-input"><div class="ce-edge"></div><textarea data-input="ceFront" placeholder="front side of the card">${'\n'}${st.front}</textarea></div>
        <div class="ce-label" style="padding-top:81px">Answer:</div>
        <div class="ce-input"><div class="ce-edge"></div><textarea data-input="ceBack" placeholder="back side of the card">${'\n'}${st.back}</textarea></div>
        <button class="ce-save" data-act="ceSave">${isNew ? 'ADD CARD' : 'SAVE'}</button>
        <div class="ce-hint">${st.added > 0 ? `${st.added} card(s) added` : 'Add important facts that you want to revise and memorize by heart'}</div>
      </div></div>`,
  });
  return pageId;
}

// ---- StudyCardsScreen ----

const GRADES = [['Hard', '#7E3B33', '#FF6B5B'], ['Medium', '#7A4F2A', '#FFB347'], ['Easy', '#2F5E43', '#7BE0A0']];

/** Review session: "1/N · Level", Show Answer, then Hard / Medium / Easy with the next interval. */
export function openStudy(subjectId = null) {
  const d = Store.data;
  const examId = currentExam(d)?.id ?? 0;
  const today = Time.dayStart(Date.now());
  // The queue is fixed when the session starts so reviewed cards don't reshuffle it.
  const queue = cardsOf(d, examId, subjectId).filter(c => c.due < today + DAY).sort((a, b) => a.due - b.due).map(c => c.id);
  const st = { index: 0, showBack: false };
  const cardAt = data => { const id = queue[st.index]; return id == null ? null : data.cards.find(c => c.id === id) || null; };

  const pageId = App.push({
    kind: 'page', cls: 'study-layer',
    actions: {
      stClose() { App.pop(pageId); },
      stFlip() { st.showBack = !st.showBack; },
      stShow() { st.showBack = true; },
      stGrade(el) {
        const c = cardAt(Store.data);
        if (!c) return;
        st.showBack = false; st.index++;
        Repo.reviewCard(c.id, +el.dataset.g);
      },
      stMenu() {
        const id = queue[st.index];
        options([
          { label: 'Skip for today', run: () => { st.showBack = false; st.index++; App.render(); } },
          { label: 'Delete card', run: () => { st.showBack = false; st.index++; if (id != null) Repo.deleteCard(id); App.render(); } },
        ]);
      },
    },
    render: ctx => {
      const card = cardAt(ctx.d);
      const head = html`<div class="sc-bar">
        <button class="icon-btn" data-act="stClose" aria-label="Back">${raw(icon('ArrowBack', 24))}</button>
        <span class="sc-title">Flashcard</span></div>`;
      if (!card) return html`<div class="study">${head}
        <div class="sc-done">
          <div class="sc-done-t">Completed</div>
          <div class="sc-done-s muted">These cards will be reshown to you in future for revision</div>
          <button class="sc-gotit" data-act="stClose">Got It!</button>
        </div></div>`;
      return html`<div class="study">${head}
        <div class="sc-meta"><span class="grow">${st.index + 1}/${queue.length}</span><span>Level: ${card.level}</span></div>
        <div class="sc-card">
          <div class="sc-edge"></div>
          <div class="sc-face" data-act="stFlip">
            <div class="sc-text">${st.showBack ? card.back : card.front}</div>
            <!-- TrackIt keeps a card menu in the corner. -->
            <button class="icon-btn sc-menu" data-act="stMenu" aria-label="Card options">${raw(icon('MoreVert', 24))}</button>
          </div>
        </div>
        <div style="height:27px;flex:none"></div>
        ${st.showBack
          ? html`<div class="sc-grades">${GRADES.map(([label, bg, fg], g) => html`
              <button class="sc-grade" style="background:${bg}" data-act="stGrade" data-g="${g}">
                <span class="sc-gl">${label}</span><span class="sc-gd" style="color:${fg}">+${Repo.reviewDays(card.level, g)}d</span></button>`)}</div>`
          : html`<button class="sc-show" data-act="stShow">Show Answer</button>`}
      </div>`;
    },
  });
  return pageId;
}
