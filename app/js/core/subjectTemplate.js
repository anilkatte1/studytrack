// Port of SubjectTemplate.kt.
// Plain-text subject outline used by "Share Template" and "Import Template":
// the first line is the subject name, then one "- item" per line, indented two spaces per level.

import { newId, tree } from './model.js';

const removePrefix = (s, p) => (s.startsWith(p) ? s.slice(p.length) : s);

export const SubjectTemplate = {
  /** Subject → outline text (same text the phone shares). */
  write(s) {
    const lines = [s.name, ...tree(s).map(({ c, depth }) => '  '.repeat(depth) + '- ' + c.name)];
    return lines.join('\n').trimEnd();
  },

  /** { name, chapters } with parent links, or null if the text has no name line. */
  read(text) {
    const lines = String(text ?? '').split(/\r\n|\n|\r/).filter(l => l.trim());
    const name = lines.length ? removePrefix(lines[0].trim(), '- ').trim() : '';
    if (!name) return null;
    const stack = [];   // [depth, id] of the open ancestors
    const out = [];
    for (const line of lines.slice(1)) {
      const indent = line.length - line.trimStart().length;
      const depth = Math.min(Math.floor(indent / 2), 3);
      const label = removePrefix(removePrefix(line.trim(), '-'), '•').trim();
      if (!label) continue;
      while (stack.length && stack[stack.length - 1][0] >= depth) stack.pop();
      const c = { id: newId(), name: label, done: false, parentId: stack.length ? stack[stack.length - 1][1] : null };
      out.push(c);
      stack.push([depth, c.id]);
    }
    return { name, chapters: out };
  },
};
