'use strict';
// Interface languages. The English text is the key; src/locales/<language>.json holds the others.
// What is missing in a language is shown in English.
const fs = require('fs');
const path = require('path');
const cfg = require('./config');

const DIR = path.join(__dirname, '..', 'locales');
const ids = cfg.languages.map((l) => l.id);
let lang = 'en';
let dict = {};

const isLanguage = (x) => ids.includes(x);
function load(id) {
  if (id === 'en') return {};
  return JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8'));
}
/** `wanted`: the person's choice or, on the first start, the languages Windows uses. */
function setLanguage(...wanted) {
  lang = wanted.map((w) => String(w || '').slice(0, 2).toLowerCase()).find(isLanguage) || 'en';
  dict = load(lang);
  return lang;
}
const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);
const t = (s, vars) => fill(typeof dict[s] === 'string' ? dict[s] : s, vars);
/** Number + noun, for example tn(3, 'document'). Forms are in the dictionary under "#document". */
function tn(n, noun) {
  const forms = dict[`#${noun}`];
  const word = forms ? forms[new Intl.PluralRules(lang).select(n)] || forms.other : n === 1 ? noun : `${noun}s`;
  return `${new Intl.NumberFormat(lang).format(n)} ${word}`;
}

module.exports = { t, tn, load, setLanguage, isLanguage, current: () => ({ lang, dict, languages: cfg.languages }) };
