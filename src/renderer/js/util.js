import { icon } from './icons.js';
import { L, locale, t, tn } from './i18n.js';

const bridge = window.docubot;

/** A request to the main process. Failures become errors with a readable message. */
export async function call(channel, ...args) {
  const r = await bridge.call(channel, ...args);
  if (r.ok) return r.value;
  throw Object.assign(new Error(r.message), { code: r.code });
}
export const on = bridge.on;
export const pathForFile = bridge.pathForFile;

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Everything that came from a document or a person goes through this before it becomes HTML. */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
export function fillIcons(root = document) {
  for (const el of $$('[data-icon]', root)) if (!el.firstChild) el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 18);
}

const fmtShort = new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short', year: 'numeric' });
const fmtFull = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtNum = new Intl.NumberFormat(locale);
export const formatDay = (s) => (s ? fmtShort.format(new Date(`${s}T12:00:00`)) : '');
export const formatTime = (s) => (s ? fmtFull.format(new Date(s)) : '');
export const num = (n) => fmtNum.format(n || 0);
export const plural = tn;
export function formatBytes(b) {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log2(b) / 10));
  return `${(b / 1024 ** i).toFixed(i < 2 ? 0 : 1)} ${u[i]}`;
}
export const money = (cents, currency) => (cents == null ? '' : currency ? new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100) : new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(cents / 100));
/** "1.234,56", "1,234.56" or "1234" → cents; '' → null; anything else → undefined. */
export function parseMoney(s) {
  const t = s.replace(/[\s'’]/g, '');
  if (!t) return null;
  const m = /^(-?)([\d.,]*?)(?:[.,](\d{1,2}))?$/.exec(t);
  const whole = m?.[2].replace(/[.,]/g, '') || '0';
  if (!m || !/^\d{1,11}$/.test(whole) || !/\d/.test(t)) return undefined;
  return (m[1] ? -1 : 1) * (Number(whole) * 100 + Number((m[3] || '0').padEnd(2, '0')));
}
export function today(plusDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + plusDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

let toastTimer;
/** Short message at the bottom; with `action` it has a button (e.g. Undo) and stays longer. */
export function toast(msg, { action, run, long = false } = {}) {
  const el = $('#toast');
  el.textContent = t(msg);
  if (action) {
    const b = document.createElement('button');
    b.textContent = t(action);
    b.onclick = () => {
      el.hidden = true;
      run();
    };
    el.append(b);
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), action ? 12000 : long ? 7000 : 2800);
}
/** Runs something a person asked for and shows what went wrong, if anything. */
export async function attempt(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e.code !== 'locked') toast(e.message, { long: true });
    return undefined;
  }
}

/**
 * The one dialog. `body` is trusted markup (values escaped by the caller). `read(dlg)` returns the
 * result, or throws to show a message and stay open. Resolves with null when cancelled.
 */
export function dialog({ title, body = '', ok = 'Save', cancel = 'Cancel', danger = false, wide = false, read = () => true, setup = () => {} }) {
  return new Promise((resolve) => {
    const dlg = $('#dlg');
    if (dlg.open) dlg.close();
    dlg.className = `dialog${wide ? ' wide' : ''}`;
    dlg.innerHTML = L`<form method="dialog"><h2>${esc(t(title))}</h2><div class="form">${body}</div><p class="err" role="alert"></p>
      <div class="dialog-actions">${cancel ? L`<button type="button" class="btn-outline" data-cancel>${esc(t(cancel))}</button>` : ''}<button type="submit" class="btn-primary${danger ? ' danger' : ''}">${esc(t(ok))}</button></div></form>`;
    let result = null;
    $('form', dlg).onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('[type=submit]', dlg);
      btn.disabled = true;
      $('.err', dlg).textContent = '';
      try {
        result = await read(dlg);
        dlg.close();
      } catch (err) {
        $('.err', dlg).textContent = t(err.message);
        btn.disabled = false;
      }
    };
    if (cancel) $('[data-cancel]', dlg).onclick = () => dlg.close();
    dlg.onclose = () => {
      dlg.innerHTML = '';
      resolve(result);
    };
    setup(dlg);
    fillIcons(dlg);
    dlg.showModal();
    $('input:not([type=checkbox]),select,textarea', dlg)?.focus();
  });
}

export const confirmBox = (title, message, ok, danger = true) => dialog({ title, body: L`<p class="muted">${esc(t(message))}</p>`, ok, danger });

let listNo = 0;
/** Asks for one value, with optional suggestions. Empty input is not accepted unless `optional`. */
export async function ask({ title, label, value = '', suggestions = [], ok = 'Save', optional = false, hint = '', password = false }) {
  const id = `dl${++listNo}`;
  return dialog({
    title, ok,
    body: L`<label class="field"><span>${esc(t(label))}</span><input ${password ? 'type="password"' : `list="${id}"`} autocomplete="off" value="${esc(value)}"></label>
      <datalist id="${id}">${suggestions.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>${hint ? L`<p class="muted small">${esc(t(hint))}</p>` : ''}`,
    setup: (d) => setTimeout(() => $('input', d)?.select()),
    read: (d) => {
      const x = password ? $('input', d).value : $('input', d).value.trim();
      if (!x && !optional) throw new Error('Please enter something.');
      return x;
    },
  });
}

export const thumbUrl = (d) => `dv://thumb/${d.id}?v=${d.version}-${d.state}`;
export const pageUrl = (id, n, page, w) => `dv://page/${id}/${n}/${page}?w=${Math.round(w)}`;
/** All categories of a document, the main one first. */
export const typeNames = (d) => [d.type, ...(d.moreTypes || [])].filter(Boolean).join(', ');
export const docSub = (d) => [d.correspondent, typeNames(d), formatDay(d.docDate)].filter(Boolean).join(' · ');
export const isLate = (d) => d.dueDate && !d.dueDone && d.dueDate < today();
