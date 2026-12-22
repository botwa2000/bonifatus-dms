// Finds date, due date, amount, reference, IBAN and sender in a document's text.
// Runs inside the sandboxed processor, because it works on untrusted text.
// Word lists come from src/config/extraction.json.

const MAX = 60000; // the first pages hold everything of interest
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...list].sort((a, b) => b.length - a.length).map((w) => reEsc(w).replace(/ /g, '\\s{1,3}')).join('|')})(?![\\p{L}])`, 'giu');
const pad = (n) => String(n).padStart(2, '0');

function iso(y, m, d) {
  y = Number(y);
  if (y < 100) y += y > 70 ? 1900 : 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || y > 2100 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== Number(d)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** All dates in the text: [{ at, date }]. */
export function findDates(text, cfg, { dayFirst = true } = {}) {
  const out = [];
  const add = (m, y, mo, d) => {
    const date = iso(y, Number(mo), Number(d));
    if (date) out.push({ at: m.index, end: m.index + m[0].length, date });
  };
  for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) add(m, m[1], m[2], m[3]);
  for (const m of text.matchAll(/(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})(?![\d.]\d)/g)) add(m, m[3], m[2], m[1]);
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/g)) {
    const dayIsFirst = Number(m[1]) > 12 || (dayFirst && Number(m[2]) <= 12);
    add(m, m[3], dayIsFirst ? m[2] : m[1], dayIsFirst ? m[1] : m[2]);
  }
  const months = Object.keys(cfg.months).sort((a, b) => b.length - a.length).map(reEsc).join('|');
  for (const m of text.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})(?:\\.|st|nd|rd|th|er|º|°)?\\s{1,3}(?:de\\s)?(${months})\\.?,?\\s{1,3}(?:del?\\s)?(\\d{4})(?!\\d)`, 'giu'))) add(m, m[3], cfg.months[m[2].toLowerCase()], m[1]);
  for (const m of text.matchAll(new RegExp(`(?<!\\p{L})(${months})\\.?\\s{1,3}(\\d{1,2})(?:st|nd|rd|th)?,?\\s{1,3}(\\d{4})(?!\\d)`, 'giu'))) add(m, m[3], cfg.months[m[1].toLowerCase()], m[2]);
  return out.sort((a, b) => a.at - b.at);
}

/** "1.234,56" / "1,234.56" / "1234.5" → cents. */
export function toCents(s) {
  const t = s.replace(/[\s'’]/g, '');
  const m = /^(.*?)(?:[.,](\d{2}))?$/.exec(t);
  const whole = m[1].replace(/[.,]/g, '');
  return /^\d{1,11}$/.test(whole) ? Number(whole) * 100 + Number(m[2] || 0) : null;
}

function findAmount(text, cfg) {
  const symbols = Object.keys(cfg.currencies).sort((a, b) => b.length - a.length).map(reEsc).join('|');
  const num = '\\d{1,3}(?:[.,\'’ \u00a0\u202f]\\d{3}){0,3}[.,]\\d{2}|\\d{1,9}[.,]\\d{2}';
  const hits = [];
  for (const m of text.matchAll(new RegExp(`(?:(${symbols})\\s{0,3})?(?<![\\d.,])(${num})(?![\\d]|[.,]\\d)(?:\\s{0,3}(${symbols})(?!\\p{L}))?`, 'giu'))) {
    const cents = toCents(m[2]);
    const cur = (m[1] || m[3] || '').toLowerCase();
    if (cents) hits.push({ at: m.index, cents, currency: cfg.currencies[cur] || null });
  }
  if (!hits.length) return null;
  const skip = [...text.matchAll(wordRe(cfg.amountSkip))].map((m) => m.index);
  let best = null;
  for (const m of text.matchAll(wordRe(cfg.amountWords))) {
    if (skip.some((s) => s <= m.index && m.index - s < 14)) continue;
    const rank = cfg.amountWords.indexOf(m[0].toLowerCase().replace(/\s+/g, ' '));
    // On the same line or shortly after; a line can hold net, tax and total: the largest counts.
    const near = hits.filter((h) => h.at > m.index && h.at - m.index < 90);
    if (!near.length) continue;
    const line = text.slice(m.index).search(/\n/);
    const same = line > 0 ? near.filter((h) => h.at - m.index <= line) : near;
    const h = (same.length ? same : near.slice(0, 1)).reduce((a, b) => (b.cents > a.cents ? b : a));
    const score = (rank < 0 ? 99 : rank) * 10 - (h.currency ? 5 : 0);
    if (!best || score < best.score || (score === best.score && h.cents > best.cents)) best = { ...h, score };
  }
  if (!best) {
    const money = hits.filter((h) => h.currency);
    if (money.length === 1) best = money[0];
  }
  return best && { amount: best.cents, currency: best.currency || hits.find((h) => h.currency)?.currency || null };
}

/** IBAN with a correct checksum, or null. */
export function findIban(text) {
  for (const m of text.matchAll(/(?<![A-Z0-9])([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?)(?![A-Z0-9])/g)) {
    const words = m[1].split(' ');
    // Text right behind the number can look like part of it: try shorter readings too.
    for (let n = words.length; n > 0; n--) {
      const s = words.slice(0, n).join('');
      if (s.length < 15 || s.length > 34) continue;
      let r = 0;
      for (const ch of s.slice(4) + s.slice(0, 4)) {
        const v = parseInt(ch, 36);
        r = (r * (v > 9 ? 100 : 10) + v) % 97;
      }
      if (r === 1) return s;
    }
  }
  return null;
}

function findRef(text, cfg) {
  for (const m of text.matchAll(wordRe(cfg.refWords))) {
    const r = /^[\s.:#]{0,6}(?:nr\.?|no\.?|n[°º.]|№)?[\s.:#]{0,4}([A-Z0-9][A-Z0-9\-/._]{2,30})/i.exec(text.slice(m.index + m[0].length, m.index + m[0].length + 50));
    if (r && (r[1].match(/\d/g) || []).length >= 3) return r[1].replace(/[-/._]+$/, '');
  }
  return null;
}

/** A sender from the letterhead: the first line that names a company or an authority. */
function findSender(text, cfg) {
  const forms = cfg.companyForms.map(reEsc).sort((a, b) => b.length - a.length).join('|');
  const isCompany = new RegExp(`^(.{2,60}?\\s(?:${forms}))(?![\\p{L}\\p{N}])`, 'iu');
  const isOffice = new RegExp(`^((?:${cfg.companyPrefixes.map(reEsc).join('|')})(?:\\s[\\p{L}.\\-«»“”„"]{2,30}){0,3})`, 'iu');
  for (const raw of text.slice(0, 4000).split('\n').slice(0, 60)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (line.length < 4 || line.length > 160) continue;
    const m = isOffice.exec(line) || isCompany.exec(line);
    if (m && /\p{Lu}/u.test(m[1])) return m[1].replace(/^[^\p{L}\p{N}]+/u, '').slice(0, 80);
  }
  return null;
}

/**
 * @param {string} full text of the document
 * @param {object} cfg extraction.json
 * @param {{dayFirst:boolean, today:string}} opts
 */
export function extract(full, cfg, opts) {
  const text = full.slice(0, MAX);
  const dates = findDates(text, cfg, opts);
  const near = (words, ok) => {
    for (const m of text.matchAll(wordRe(words))) {
      const end = m.index + m[0].length;
      const hit = dates.find((d) => d.at >= end && d.at - end < 60 && ok(d.date));
      if (hit) return hit.date;
    }
    return null;
  };
  const past = (d) => d <= opts.today && d >= '1950-01-01';
  const dueDate = near(cfg.dueWords, (d) => d >= '2000-01-01');
  const docDate = near(cfg.dateWords, (d) => past(d) && d !== dueDate) || dates.find((d) => past(d.date) && d.date !== dueDate)?.date || null;
  const money = findAmount(text, cfg);
  return {
    docDate,
    dueDate: dueDate && (!docDate || dueDate >= docDate) ? dueDate : null,
    amount: money?.amount ?? null,
    currency: money?.currency ?? null,
    ref: findRef(text, cfg),
    iban: findIban(text),
    sender: findSender(text, cfg),
  };
}
