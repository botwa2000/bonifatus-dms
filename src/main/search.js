'use strict';
// Turns what the person types into (1) a safe full-text expression and (2) filters.
//   rechnung telekom      all words (beginnings match: "rech" finds "Rechnung")
//   "exact phrase"        phrase
//   -word                 without
//   type: from: tag: folder: ref:  after: before: (YYYY[-MM[-DD]])  amount:>100  is:favorite …
const KEYS = { type: 'type', category: 'type', from: 'correspondent', correspondent: 'correspondent', tag: 'tag', folder: 'folder', in: 'folder', ref: 'ref', after: 'after', since: 'after', before: 'before', amount: 'amount', is: 'is' };
const IS = new Set(['inbox', 'favorite', 'due', 'overdue', 'protected', 'untagged', 'unfiled']);

const expandDate = (s, end) => {
  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${m[1]}-${m[2] ? p(m[2]) : end ? '12' : '01'}-${m[3] ? p(m[3]) : end ? '31' : '01'}`;
};

function parse(input) {
  const out = { match: null, exclude: null, names: {}, types: [], tags: [], ref: null, after: null, before: null, amount: [], is: [] };
  const plus = [];
  const minus = [];
  const re = /(-)?(?:([a-z]{2,14}):)?(?:"([^"]*)"|(\S+))/gi;
  let m;
  let n = 0;
  while ((m = re.exec(String(input))) && n++ < 40) {
    const neg = !!m[1];
    const key = KEYS[(m[2] || '').toLowerCase()];
    let word = m[3] ?? m[4] ?? '';
    const phrase = m[3] !== undefined;
    if (m[2] && !key) word = `${m[2]} ${word}`;
    if (!word) continue;
    if (key === 'tag') out.tags.push(word);
    else if (key === 'type') out.types.push(word);
    else if (key === 'ref') out.ref = word;
    else if (key === 'after') out.after = expandDate(word, false) || out.after;
    else if (key === 'before') out.before = expandDate(word, true) || out.before;
    else if (key === 'is') {
      if (IS.has(word.toLowerCase())) out.is.push(word.toLowerCase());
    } else if (key === 'amount') {
      const a = /^(>=?|<=?|=)?(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(word);
      if (a) out.amount.push({ op: a[1] || '=', cents: Number(a[2]) * 100 + Number((a[3] || '0').padEnd(2, '0')) });
    } else if (key) out.names[key] = word;
    else {
      // Only letters and digits reach the search engine, always inside quotes: no syntax can be injected.
      const tokens = word.match(/[\p{L}\p{N}]+/gu);
      if (!tokens) continue;
      (neg ? minus : plus).push(`"${tokens.join(' ')}"${phrase ? '' : '*'}`);
    }
  }
  if (plus.length) out.match = minus.length ? `(${plus.join(' AND ')})${minus.map((x) => ` NOT ${x}`).join('')}` : plus.join(' AND ');
  else if (minus.length) out.exclude = minus.join(' OR ');
  return out;
}

module.exports = { parse };
