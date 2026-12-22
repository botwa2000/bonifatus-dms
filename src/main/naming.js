'use strict';
// File names and category codes for documents kept in normal folders.
const cfg = require('./config');
const sec = { safeFileName: (...a) => require('./security').safeFileName(...a) }; // on demand: security.js needs db.js, which needs this file

const TOKENS = ['code', 'date', 'name', 'category', 'correspondent', 'year', 'ref'];

/** Why a pattern cannot be used, or null. It must keep documents apart, so {name} is required. */
function patternProblem(p) {
  if (/[<>:"/\\|?*]/.test(p)) return 'The pattern contains characters that are not allowed in file names.';
  const used = [...p.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
  if (used.some((t) => !TOKENS.includes(t)) || /[{}]/.test(p.replace(/\{\w+\}/g, ''))) return 'The pattern contains an unknown placeholder.';
  return used.includes('name') ? null : 'The pattern must contain {name}.';
}

/** Fills a pattern. A placeholder without a value takes the separator in front of it away with it. */
function fillPattern(pattern, values) {
  let out = '';
  let sep = '';
  let gap = false; // the last placeholder had no value: the text after it is dropped as well
  for (const part of pattern.split(/(\{\w+\})/)) {
    const token = /^\{(\w+)\}$/.exec(part)?.[1];
    if (!token) {
      if (!gap) sep = part;
      else if (!out) sep = '';
    } else if (values[token]) {
      out += sep + values[token];
      sep = '';
      gap = false;
    } else {
      gap = true;
      if (!out) sep = '';
    }
  }
  return gap ? out : out + sep;
}

const stem = (name, ext) => (name.toLowerCase().endsWith(`.${ext}`) ? name.slice(0, -ext.length - 1) : name);

/** Where a document belongs below the chosen folder: { dir, base, ext }. */
function targetOf(d, s) {
  const original = sec.safeFileName(stem(d.name, d.ext), cfg.folder.nameChars);
  if (d.inbox) return { dir: cfg.folder.inboxDir, base: original, ext: d.ext };
  const category = d.type || s.otherName;
  const dir = sec.safeFileName(category, cfg.folder.dirChars);
  if (s.naming === 'original') return { dir, base: original, ext: d.ext };
  const date = d.docDate || d.addedAt.slice(0, 10);
  const clean = (x) => (x ? sec.safeFileName(x, cfg.folder.nameChars) : '');
  const values = { code: d.type ? d.code : cfg.folder.otherCode, date, year: date.slice(0, 4), name: clean(d.title), category: clean(category), correspondent: clean(d.correspondent), ref: clean(d.ref) };
  return { dir, base: sec.safeFileName(fillPattern(s.namePattern, values), cfg.folder.nameChars), ext: d.ext };
}

/** A free code for a category: its first letters, then letters from the rest, then numbers. */
function newCode(name, taken) {
  const n = cfg.folder.codeLength;
  const letters = name.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase() || 'CAT';
  const tries = [letters.slice(0, n)];
  for (let i = n; i < letters.length; i++) tries.push(letters.slice(0, n - 1) + letters[i]);
  for (let i = 1; i < 100; i++) tries.push(letters.slice(0, n - String(i).length) + i);
  return tries.map((x) => x.padEnd(n, 'X')).find((x) => !taken.has(x)) || letters.slice(0, n).padEnd(n, 'X');
}

module.exports = { TOKENS, patternProblem, fillPattern, targetOf, newCode };
