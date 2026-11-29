// Tiny view layer: screens render HTML strings, morph() patches the live DOM to match.
// Patching (rather than replacing) keeps scroll positions, focus, text selection and running CSS
// animations intact even though the whole screen re-renders every second while a timer runs.

/** Escapes text for HTML content and attribute values. */
export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Tagged template that escapes interpolated values unless they are raw() or arrays of strings from html``. */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += value(values[i]);
  });
  return new Raw(out);
}
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Raw(String(s ?? ''));
function value(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(value).join('');
  return esc(v);
}

/** Class list helper: cls('a', cond && 'b') → "a b". */
export const cls = (...a) => a.filter(Boolean).join(' ');

/** Inline style helper: sty({color: x, '--k': y}) → "color:x;--k:y". */
export const sty = o => Object.entries(o).filter(([, v]) => v != null && v !== false).map(([k, v]) => `${k}:${v}`).join(';');

const tpl = document.createElement('template');

/** Makes `target`'s children match the HTML string. */
export function morph(target, htmlString) {
  tpl.innerHTML = String(htmlString);
  patchChildren(target, tpl.content);
}

function patchChildren(parent, next) {
  const oldKids = [...parent.childNodes];
  const newKids = [...next.childNodes];
  // Keyed children (data-key) are matched by key so reordered lists keep their nodes.
  const keyed = new Map();
  for (const n of oldKids) { const k = keyOf(n); if (k != null) keyed.set(k, n); }
  let ref = parent.firstChild;
  for (const nn of newKids) {
    const k = keyOf(nn);
    let match = null;
    if (k != null) match = keyed.get(k) || null;
    else if (ref && keyOf(ref) == null && same(ref, nn)) match = ref;
    if (match) {
      if (match !== ref) parent.insertBefore(match, ref);
      else ref = ref.nextSibling;
      patch(match, nn);
      if (k != null) keyed.delete(k);
    } else {
      parent.insertBefore(nn.cloneNode(true), ref);
    }
  }
  while (ref) { const n = ref.nextSibling; parent.removeChild(ref); ref = n; }
  for (const n of keyed.values()) if (n.parentNode === parent) parent.removeChild(n);
}

const keyOf = n => (n.nodeType === 1 ? n.getAttribute('data-key') : null);
const same = (a, b) => a.nodeType === b.nodeType && (a.nodeType !== 1 || a.tagName === b.tagName);

function patch(el, nn) {
  if (el.nodeType === 3 || el.nodeType === 8) { if (el.nodeValue !== nn.nodeValue) el.nodeValue = nn.nodeValue; return; }
  if (el.nodeType !== 1) return;
  // Attributes
  // data-x-* attributes are set at runtime by imperative code (gesture hooks etc.) and survive patches.
  for (const a of [...el.attributes]) if (!nn.hasAttribute(a.name) && !a.name.startsWith('data-x-')) el.removeAttribute(a.name);
  for (const a of nn.attributes) if (el.getAttribute(a.name) !== a.value) el.setAttribute(a.name, a.value);
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    // Leave what the user is typing alone; otherwise reflect the rendered value.
    if (document.activeElement !== el) {
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = nn.hasAttribute('checked');
      else {
        const v = tag === 'TEXTAREA' ? nn.textContent : nn.getAttribute('value') ?? '';
        if (el.value !== v && !el.hasAttribute('data-uncontrolled')) el.value = v;
      }
    }
    if (tag !== 'SELECT') return;
  }
  if (el.hasAttribute('data-keep')) return; // subtree owned by imperative code (canvas, audio…)
  patchChildren(el, nn);
}
