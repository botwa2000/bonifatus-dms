// Small popup menus.
import { icon } from './icons.js';
import { call, esc } from './util.js';
import { suggestPassword } from './gate.js';
import { L, t } from './i18n.js';

let open = null;

export function closeMenu() {
  if (!open) return;
  open.remove();
  open = null;
  document.removeEventListener('mousedown', onOutside, true);
  window.removeEventListener('keydown', onKey, true);
}
function onOutside(e) {
  if (open && !open.contains(e.target)) closeMenu();
}
function onKey(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    closeMenu();
  }
}

/**
 * Shows a menu under `anchor` (an element, or {x, y} for context menus).
 * items: [{ label, icon?, sub?, run, disabled?, danger?, checked? }] or 'sep' or { head: 'Title' }.
 */
export function showMenu(anchor, items, { dark = false, align = 'left' } = {}) {
  closeMenu();
  const el = document.createElement('div');
  el.className = `menu${dark ? ' dark' : ''}`;
  el.setAttribute('role', 'menu');
  el.innerHTML = items
    .map((it, i) => {
      if (it === 'sep') return '<div class="menu-sep" role="separator"></div>';
      if (it.head) return L`<div class="menu-head">${esc(t(it.head))}</div>`;
      const ic = it.checked !== undefined ? (it.checked ? icon('check', 16) : '<span class="menu-gap"></span>') : it.icon ? icon(it.icon, 16) : '<span class="menu-gap"></span>';
      return L`<button role="menuitem" data-i="${i}"${it.disabled ? ' disabled' : ''} class="${it.danger ? 'danger' : ''}">${ic}<span>${esc(t(it.label))}</span>${it.sub ? `<small>${esc(t(it.sub))}</small>` : ''}</button>`;
    })
    .join('');
  document.body.appendChild(el);
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const w = el.offsetWidth;
  const hgt = el.offsetHeight;
  let left = align === 'right' ? r.right - w : r.left;
  left = Math.min(left, window.innerWidth - w - 8);
  let top = r.bottom + (anchor instanceof Element ? 6 : 0);
  if (top + hgt > window.innerHeight - 8) top = Math.max(8, (anchor instanceof Element ? r.top - 6 : r.top) - hgt);
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${top}px`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b || b.disabled) return;
    const item = items[+b.dataset.i];
    closeMenu();
    item.run();
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  open = el;
  window.addEventListener('keydown', onKey, true);
  setTimeout(() => document.addEventListener('mousedown', onOutside, true));
  el.querySelector('button:not([disabled])')?.focus();
}

// Right-click in a text field: cut, copy, paste and select all, as in a browser. Password fields
// offer only paste (for example from a password manager), and new-password fields a strong suggestion.
const TEXT_TYPES = ['text', 'search', 'password', 'email', 'url', 'number', 'tel'];
document.addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented) return;
  const f = e.target.closest('input, textarea, [contenteditable=""], [contenteditable=true]');
  const field = f && (f.tagName !== 'INPUT' || TEXT_TYPES.includes(f.type)) ? f : null;
  const selected = String(window.getSelection() || '');
  if (!field && !selected) return;
  e.preventDefault();
  const run = (action) => () => {
    field?.focus();
    call('edit:run', action);
  };
  const at = { x: e.clientX, y: e.clientY };
  if (!field) return void showMenu(at, [{ label: 'Copy', icon: 'copy', sub: 'Ctrl C', run: run('copy') }]);
  const secret = field.type === 'password' || field.autocomplete === 'new-password';
  const editable = !field.readOnly && !field.disabled;
  const hasSel = field.selectionStart !== undefined && field.selectionStart !== null ? field.selectionStart !== field.selectionEnd : !!selected;
  const items = [];
  if (field.autocomplete === 'new-password' && editable) items.push({ label: 'Suggest a strong password', icon: 'key', run: () => suggestPassword(field) }, 'sep');
  if (!secret && editable) items.push({ label: 'Cut', sub: 'Ctrl X', disabled: !hasSel, run: run('cut') });
  if (!secret) items.push({ label: 'Copy', icon: 'copy', sub: 'Ctrl C', disabled: !hasSel, run: run('copy') });
  if (editable) items.push({ label: 'Paste', sub: 'Ctrl V', run: run('paste') });
  items.push('sep', { label: 'Select all', sub: 'Ctrl A', run: run('selectAll') });
  showMenu(at, items);
});
