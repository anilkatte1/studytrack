// Notes tab (port of NotesScreen.kt): two-column grid of note cards, "Add Notes" FAB, and the NoteEditor
// page that TrackIt tints with the exam/subject colour. Works for the whole exam or one subject (subject mode).

import { App, html, raw, icon, esc, addFab, subjectHeader, options, confirm, shareText, saveFile, pickFile } from '../ui/app.js';
import { examHeader } from '../ui/shared.js';
import { Repo, Store } from '../core/store.js';
import { findSubject, newId, subjectColor } from '../core/model.js';
import { Time } from '../core/time.js';

export const name = 'notes';

const notesOf = ctx => ctx.d.notes
  .filter(n => n.examId === ctx.exam.id && (!ctx.subject || n.subjectId === ctx.subject.id))
  .sort((a, b) => b.updated - a.updated);

/**
 * TrackIt lays notes out as a two-column staggered grid (LazyVerticalStaggeredGrid): each card goes into the
 * shorter lane. The web has no masonry layout, so lane heights are estimated from the text that will show
 * (title ≤ 2 lines, body ≤ 6 lines at roughly 27 / 32 characters per line in a ~300 px card).
 */
function lanes(notes) {
  const lines = (s, per) => s.split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(l.length / per)), 0);
  const est = n => Math.min(2, lines(n.title.trim() ? n.title : 'Untitled', 27)) * 22
    + (n.body.trim() ? Math.min(6, lines(n.body, 32)) * 19 : 0) + 58 + 12;
  const out = [[], []], h = [0, 0];
  for (const n of notes) { const i = h[1] < h[0] ? 1 : 0; out[i].push(n); h[i] += est(n); }
  return out;
}

const noteCard = n => html`<div class="panel note-card" data-key="${n.id}" data-act="openNote" data-id="${n.id}">
  <div class="nc-title">${n.title.trim() ? n.title : 'Untitled'}</div>
  ${n.body.trim() ? html`<div class="nc-body muted">${n.body}</div>` : ''}
  <div class="nc-date muted">${Time.fmt('MMM d, yyyy', n.updated)}</div></div>`;

export function render(ctx) {
  if (!ctx.exam) return '';
  const notes = notesOf(ctx);
  const [left, right] = lanes(notes);
  return html`<div class="notes-wrap">
    ${ctx.subject ? subjectHeader(ctx.subject.name, ctx.accent, 'notesShare') : examHeader(ctx, 'notesShare')}
    ${notes.length
      ? html`<div class="notes-grid"><div class="notes-lane">${left.map(noteCard)}</div><div class="notes-lane">${right.map(noteCard)}</div></div>`
      : html`<div class="notes-empty">${raw(icon('FolderOff', 124))}<span>No Notes</span></div>`}
    <div class="fab-wrap">${addFab('Add Notes', ctx.accent, 'addNote')}</div>
  </div>`;
}

export const actions = {
  notesShare(el, ev, ctx) {
    const notes = notesOf(ctx);
    shareText(notes.map(n => `${n.title}\n${n.body}`).join('\n\n') || 'No notes yet');
    return false;
  },
  openNote(el, ev, ctx) {
    const n = ctx.d.notes.find(x => x.id === +el.dataset.id);
    if (n) openNoteEditor(n);
  },
  addNote(el, ev, ctx) {
    openNoteEditor({ id: 0, examId: ctx.exam.id, title: '', body: '', updated: 0, subjectId: ctx.subject?.id ?? null });
  },
};

// ---- NoteEditor ----

/**
 * Full-screen note page. `note.id === 0` is a new note. Unlike the phone (which saves on Back only), the web
 * also saves while typing (debounced) and when the page is hidden, so nothing is lost if Safari unloads the tab.
 */
export function openNoteEditor(initial) {
  const st = { title: initial.title, body: initial.body };
  let id = initial.id || 0;                              // 0 until the note is first saved
  let saved = { title: initial.title, body: initial.body };
  let timer = null, discard = false;

  const save = () => {
    clearTimeout(timer); timer = null;
    if (discard) return;
    const changed = st.title !== saved.title || st.body !== saved.body;
    if (!changed || (!st.title.trim() && !st.body.trim())) return;
    if (!id) id = newId();
    const cur = Store.data.notes.find(n => n.id === id) || initial;
    Repo.saveNote({ ...cur, id, title: st.title.trim(), body: st.body, updated: Date.now() });
    saved = { title: st.title, body: st.body };
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 600); };
  const onHide = () => { if (document.visibilityState === 'hidden') save(); };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', save);

  const fileName = () => (st.title.trim() || 'note').replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 40) || 'note';
  const exportAs = async kind => {
    const name = `${fileName()}.${kind}`;
    try {
      const ok = kind === 'md'
        ? await saveFile(name, '# ' + st.title + '\n\n' + st.body, 'text/markdown')
        : await saveFile(name, st.title + '\n\n' + st.body, 'text/plain');
      if (ok) App.toast('Note exported');
    } catch { App.toast('Export failed'); }
  };
  let oldTitle = null;
  const exportPdf = () => {
    // The phone draws an A4 PdfDocument; Safari has no PDF writer, so print a print-only copy of the note
    // (title 20 pt bold, body 12 pt, 48 pt margins — see notes.css) and the print sheet offers Save as PDF.
    document.getElementById('note-print')?.remove();
    const el = document.createElement('div');
    el.id = 'note-print';
    el.innerHTML = `<h1>${esc(st.title.trim() ? st.title : 'Untitled')}</h1><div class="np-body">${esc(st.body)}</div>`;
    document.body.appendChild(el);
    if (oldTitle == null) oldTitle = document.title;
    document.title = fileName(); // Safari names the PDF after the page title
    setTimeout(() => { try { window.print(); } catch { App.toast('Export failed'); } }, 60);
  };

  const pageId = App.push({
    kind: 'page', cls: 'note-layer',
    onClose() {
      save();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
      document.getElementById('note-print')?.remove();
      if (oldTitle != null) document.title = oldTitle;
    },
    actions: {
      neTitle(el) { st.title = el.value; later(); return false; },
      neBody(el) { st.body = el.value; later(); return false; },
      neTitleEnter() { document.querySelector('.note-page .ne-body')?.focus(); return false; },
      neBack() { App.pop(pageId); },
      neMenu() {
        options([
          { label: 'Export as PDF', run: exportPdf },
          { label: 'Export as Markdown', run: () => exportAs('md') },
          { label: 'Export as Text File', run: () => exportAs('txt') },
          { label: 'Import from txt file', run: async () => {
            const f = await pickFile('text/*,.txt,.md');
            if (!f) return;
            st.body = st.body.trim() ? st.body + '\n' + f.text : f.text;
            later();
            App.render();
          } },
        ]);
      },
      neDelete() {
        if (!id) { discard = true; clearTimeout(timer); App.pop(pageId); return; }
        confirm({
          title: 'Delete note?', text: 'This note will be removed.',
          onDone: ok => { if (!ok) return; discard = true; clearTimeout(timer); Repo.deleteNote(id); App.pop(pageId); },
        });
      },
    },
    render: ctx => {
      const subject = findSubject(ctx.d, initial.subjectId);
      const accent = subject ? subjectColor(subject.color) : 'var(--primary)';
      return html`<div class="note-page" style="--note-accent:${accent}">
        <div class="ne-col">
          <div class="ne-bar">
            <button class="icon-btn" data-act="neBack" aria-label="Back">${raw(icon('ArrowBack', 28))}</button>
            <span class="grow"></span>
            <button class="icon-btn" data-act="neMenu" aria-label="Import or export">${raw(icon('ImportExport', 30))}</button>
            <button class="icon-btn ne-del" data-act="neDelete" aria-label="Delete">${raw(icon('Delete', 30))}</button>
          </div>
          <div class="ne-edited muted">Last Edited: ${initial.updated === 0 ? 'Just now' : Time.fmt('MMM d, h:mm a', initial.updated)}</div>
          <input class="ne-title" data-input="neTitle" data-enter="neTitleEnter" placeholder="Title" value="${st.title}" autocomplete="off" enterkeyhint="next">
          <textarea class="ne-body" data-input="neBody" placeholder="Note">${'\n'}${st.body}</textarea>
        </div></div>`;
    },
  });
  return pageId;
}
