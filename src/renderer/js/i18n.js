// Interface language. The English text is the key; the main process supplies the dictionary.
// t('Saved')                        a plain text
// t('Version {n}', { n })           with values
// tn(3, 'document')                 number + noun in the right form
// L`<button title="Close">Close</button>`  markup: texts and titles are translated, values are not
const known = globalThis.window?.docubot ? await window.docubot.call('i18n:get') : null;
export const { lang, dict, languages } = known?.ok ? known.value : { lang: 'en', dict: {}, languages: [] };
/** Dates and amounts look as set up in Windows, unless another language was chosen. */
export const locale = globalThis.navigator?.language?.startsWith(lang) ? undefined : lang;

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);
export const t = (s, vars) => fill(typeof dict[s] === 'string' ? dict[s] : String(s ?? ''), vars);
const rules = new Intl.PluralRules(lang);
const fmt = new Intl.NumberFormat(locale);
export function tn(n, noun) {
  const forms = dict[`#${noun}`];
  return `${fmt.format(n || 0)} ${forms ? forms[rules.select(n)] || forms.other : n === 1 ? noun : `${noun}s`.replace(/([^aeiou])ys$/, '$1ies')}`;
}

const VALUE = /\uE000(\d+)\uE001/g;
// Short inline tags stay inside a sentence, so that it is translated as a whole.
const SPLIT = /(<(?!\/?(?:b|i|kbd|code|br)>)[^>]*>)/;
const ATTR = /\b(title|aria-label|placeholder|alt)="([^"]*)"/g;
const words = (s) => /\p{L}{2}/u.test(s.replace(VALUE, '').replace(/<[^>]*>|&\w+;/g, ''));

/** Cuts a template into plain pieces and { key, vars } texts. Also used by the test that looks for missing texts. */
export function pieces(strings) {
  const out = [];
  const plain = (s) => s && out.push(s);
  const text = (s) => {
    if (!words(s)) return plain(s);
    let body = s;
    // Icons and other values directly before or after a text are not part of it.
    const lead = /^(?:\s|\uE000\d+\uE001(?=\S))*/.exec(body)[0];
    body = body.slice(lead.length);
    const trail = /(?:(?<=\S)\uE000\d+\uE001|\s)*$/.exec(body)[0];
    body = body.slice(0, body.length - trail.length);
    let [open, close] = ['', ''];
    const wrap = /^<(b|i|kbd|code)>((?:(?!<\/?\1>).)*)<\/\1>$/s.exec(body);
    if (wrap) {
      open = `<${wrap[1]}>`;
      close = `</${wrap[1]}>`;
      body = wrap[2];
    }
    plain(lead + open);
    const vars = [];
    out.push({ key: body.replace(VALUE, (_m, i) => `{${vars.push(i) - 1}}`).replace(/\s+/g, ' '), vars });
    return plain(close + trail);
  };
  const src = strings.reduce((a, s, i) => `${a}\uE000${i - 1}\uE001${s}`);
  for (const part of src.split(SPLIT)) {
    if (!part.startsWith('<') || /^<\/?(?:b|i|kbd|code|br)>/.test(part)) text(part);
    else {
      let at = 0;
      for (const m of part.matchAll(ATTR)) {
        const from = m.index + m[0].length - m[2].length - 1;
        plain(part.slice(at, from));
        text(m[2]);
        at = from + m[2].length;
      }
      plain(part.slice(at));
    }
  }
  return out;
}

const cache = new WeakMap();
export function L(strings, ...values) {
  if (!cache.has(strings)) {
    // Translated once per template; the values are put in each time.
    cache.set(strings, pieces(strings).map((p) => (typeof p === 'string' ? p : t(p.key).replace(/\{(\d+)\}/g, (_m, i) => `\uE000${p.vars[i]}\uE001`))).join(''));
  }
  return cache.get(strings).replace(VALUE, (_m, i) => values[i]);
}
/** Translates the texts that are already in the page. */
export function translatePage(root) {
  document.documentElement.lang = lang;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode;
    if (words(n.data)) n.data = n.data.replace(n.data.trim(), () => t(n.data.trim()));
  }
  for (const a of ['title', 'aria-label', 'placeholder']) for (const el of root.querySelectorAll(`[${a}]`)) el.setAttribute(a, t(el.getAttribute(a)));
}
