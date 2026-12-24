'use strict';
// Finds every text a person can see, by reading the source. Used by the unit test that keeps the
// languages complete, and on its own: node scripts/i18n-scan.js [--missing]
const fs = require('fs');
const path = require('path');

/** Strings and template literals of a JavaScript file: { kind, value | strings, tag, at, before }. */
function literals(src) {
  const out = [];
  let i = 0;
  const before = (at) => src.slice(Math.max(0, at - 60), at);
  const template = (at) => {
    const strings = [''];
    const tag = /([\w$]+)$/.exec(src.slice(Math.max(0, at - 20), at))?.[1] || '';
    i = at + 1;
    while (src[i] !== '`') {
      if (src[i] === '\\') {
        const n = src[i + 1];
        const hex = { u: 4, x: 2 }[n];
        strings[strings.length - 1] += hex ? String.fromCharCode(parseInt(src.slice(i + 2, i + 2 + hex), 16)) : { n: '\n', r: '\r', t: '\t' }[n] ?? n;
        i += hex || 0;
        i += 2;
      } else if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        code('}');
        i++;
        strings.push('');
      } else strings[strings.length - 1] += src[i++];
    }
    i++;
    out.push({ kind: 'template', strings, tag: /return$|typeof$/.test(tag) ? '' : tag, at, before: before(at) });
  };
  const code = (end) => {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === end && !depth) return;
      if (c === '{') depth++;
      if (c === '}') depth--;
      if (src.startsWith('//', i)) i = src.indexOf('\n', i);
      else if (src.startsWith('/*', i)) i = src.indexOf('*/', i) + 2;
      else if (c === "'" || c === '"') {
        const at = i++;
        let value = '';
        while (src[i] !== c) value += src[i] === '\\' ? (i++, { n: '\n', r: '\r', t: '\t' }[src[i]] ?? src[i]) : src[i], i++;
        i++;
        out.push({ kind: 'string', value, at, before: before(at) });
      } else if (c === '`') template(i);
      else if (c === '/' && /(?:[(,=:[!&|?{};>+]|return|^)\s*$/.test(before(i))) {
        for (let cls = false, j = i + 1; ; j++) {
          if (src[j] === '\\') j++;
          else if (src[j] === '[') cls = true;
          else if (src[j] === ']') cls = false;
          else if (src[j] === '/' && !cls) {
            i = j + 1;
            break;
          }
        }
      } else i++;
      if (i < 0) return;
    }
  };
  code(null);
  return out;
}

const ROOT = path.join(__dirname, '..');
const NOT_TEXT = new Set(require('./i18n-ignore.json'));
// A sentence or a word with a capital letter; not code, selectors, SQL or file names.
const CODE = /^bad |^[a-z]\.\w+ |^ifnull|px\b|^dv:|\[name=|^\[data|^bar-fill|^(?:menu|dialog|dl)$|^INV_|^list=|^translateX|vendor\/|^could not load/; // SQL, selectors, styles, internal errors
const withValue = (s) => /\{\w+\}/.test(s) && /\p{L}{2}/u.test(s.replace(/\{\w+\}/g, '')) && !/[<=;$]/.test(s);
const looksLikeText = (s) => withValue(s) || /\p{L}{2}/u.test(s) && !NOT_TEXT.has(s) && !CODE.test(s) && !/^(?:<(?!b>)|[#.])|[{;]\s*$|^\S*}$|[^\w]}$|=|^\S*[_/\\]\S*$/.test(s.trim()) && (/^[“\p{Lu}]/u.test(s.trim()) || /\p{L} \p{L}/u.test(s));

const numbered = (l) => l.strings.reduce((a, x, i) => `${a}{${i - 1}}${x}`);

// Single words in small letters, and notes in the activity log.
const ALSO = ['Ctrl', 'password and Windows Hello', 'and', 'or', 'changed', 'missing', 'added', 'manual', 'sleep', 'no activity', 'Windows was locked', 'restore', 'password', 'none', 'day', 'minute', 'document', 'file', 'page', 'backup', 'category', 'correspondent', 'tag'];
const NOUNS = new Set(['day', 'minute', 'document', 'file', 'page', 'backup', 'category', 'correspondent', 'tag']);

/** @returns {{ texts: Map<string, string>, loose: string[] }} texts with the file they are in, and texts that bypass translation */
function scan(pieces) {
  const texts = new Map();
  const loose = [];
  const dir = path.join(ROOT, 'src/renderer/js');
  const add = (key, file) => key && !NOT_TEXT.has(key) && !CODE.test(key) && texts.set(key, file);
  for (const f of fs.readdirSync(dir).filter((x) => !['i18n.js', 'icons.js', 'extract.js', 'formats.js', 'print.js'].includes(x))) {
    for (const l of literals(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      if (l.kind === 'string') looksLikeText(l.value) && add(l.value, f);
      else if (l.tag === 'L') pieces(l.strings).forEach((p) => p.key && add(p.key, f));
      else if (/Problem\($/.test(l.before)) add(numbered(l), f);
      else if (pieces(l.strings).some((p) => p.key && !NOT_TEXT.has(p.key) && !CODE.test(p.key))) loose.push(`${f}: ${l.strings.join('${}').slice(0, 140)}`);
    }
  }
  const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8').replace(/^[\s\S]*<body>|<script[\s\S]*$/g, '');
  pieces([html]).forEach((p) => p.key && add(p.key, 'index.html'));
  // The main process: what is thrown, passed to t(), or used as a button or title.
  const main = path.join(ROOT, 'src/main');
  for (const f of fs.readdirSync(main)) {
    for (const l of literals(fs.readFileSync(path.join(main, f), 'utf8'))) {
      if (l.kind === 'template') /Error\((?:'\w+', )?$|problem: $/.test(l.before) && add(numbered(l), `main/${f}`);
      else if ((/\bt\($/.test(l.before) || (/Error\((?:'\w+', )?$|problem: $|fail\($|return $|confirm\($|\? $|: $|, $|pickFolder\($/.test(l.before) && looksLikeText(l.value) && / /.test(l.value)))) add(l.value, `main/${f}`);
    }
  }
  for (const x of ['No date', 'No correspondent', 'No category', require('../src/config/app.json').settings.otherName]) add(x, 'main/db.js');
  for (const x of ALSO) texts.set(NOUNS.has(x) ? `#${x}` : x, 'words');
  for (const l of require('../src/config/app.json').choices.ocrLangs) add(l.label, 'app.json');
  const { types, folders } = require('../src/config/defaults.json');
  for (const x of [...types.map((y) => y.name), ...folders]) add(x, 'defaults.json');
  return { texts, loose };
}

module.exports = { literals, scan };

if (require.main === module) {
  import('../src/renderer/js/i18n.js').then(({ pieces }) => {
    const { texts, loose } = scan(pieces);
    const wanted = process.argv.includes('--missing') ? require('../src/config/app.json').languages.map((l) => l.id).filter((l) => l !== 'en') : [];
    for (const l of wanted) {
      const file = path.join(ROOT, 'src/locales', `${l}.json`);
      const have = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
      console.log(`${l}: missing ${[...texts.keys()].filter((k) => !have[k]).length}`);
    }
    if (!wanted.length) for (const [k, f] of texts) console.log(`${f}\t${k}`);
    if (loose.length) console.log(`\nNot translated:\n${loose.join('\n')}`);
    console.log(`\n${texts.size} texts`);
  });
}
