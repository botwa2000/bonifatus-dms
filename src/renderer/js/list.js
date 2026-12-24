// The document list: rows or preview cards, drawn only where visible, so it stays fast with
// tens of thousands of documents.
import { $, call, debounce, docSub, esc, formatDay, isLate, money, thumbUrl, typeNames } from './util.js';
import { icon } from './icons.js';
import { L, t, tn } from './i18n.js';

const ROW = 68;
const CARD = { small: { w: 150, h: 238 }, medium: { w: 230, h: 356 } };
const GAP = 14;
/** Column titles, in the order of the cells in #row: title, explanation, sort order, its opposite, class. */
const HEAD = [
  ['Title', '', 'title'], ['Correspondent', 'Who sent the document or whom it concerns', 'correspondent'], ['Category', '', 'type', '', 'opt'],
  ['Date', 'The date on the document, not when it was added', 'date', 'oldest'], ['Amount', 'The total that BoniDMS found in the document', 'amount', '', 'r'],
  ['Status', 'Bell: open due date. Shield: protected from deletion. Star: favorite.', '', '', 'r'],
];

export class DocList {
  /** @param folder names the folder of a document, or '' */
  constructor({ onOpen, onSelect, onMenu, folder }) {
    Object.assign(this, { onOpen, onSelect, onMenu, folder });
    this.scroller = $('#scroller');
    this.el = $('#vlist');
    this.head = $('#list-cols');
    this.rows = [];
    this.sel = new Set();
    this.anchor = -1;
    this.cursor = 0;
    this.layout = 'list';
    this.text = '';
    this.snips = new Map();
    this.drawn = new Map();
    this.scroller.addEventListener('scroll', () => this.draw(), { passive: true });
    new ResizeObserver(() => this.relayout()).observe(this.scroller);
    this.el.addEventListener('click', (e) => this.#click(e));
    this.el.addEventListener('dblclick', (e) => e.target.closest('[data-i]') && !e.target.closest('.tick') && this.onOpen(this.#index(e)));
    this.el.addEventListener('contextmenu', (e) => {
      const i = this.#index(e);
      if (i < 0) return;
      e.preventDefault();
      if (!this.sel.has(this.rows[i].id)) this.select([this.rows[i].id], i);
      this.onMenu({ x: e.clientX, y: e.clientY });
    });
    this.el.addEventListener('dragstart', (e) => {
      const i = this.#index(e);
      if (i < 0) return;
      if (!this.sel.has(this.rows[i].id)) this.select([this.rows[i].id], i);
      e.dataTransfer.setData('application/x-docubot', 'docs');
      e.dataTransfer.effectAllowed = 'move';
    });
    this.el.addEventListener('error', (e) => e.target.tagName === 'IMG' && e.target.remove(), true);
    // A refresh between pressing and releasing the mouse would swallow the click: it waits.
    this.el.addEventListener('pointerdown', () => (this.pressed = true));
    const released = () => setTimeout(() => {
      this.pressed = false;
      const late = this.waiting;
      this.waiting = null;
      if (late) this.setRows(...late);
    });
    for (const ev of ['pointerup', 'pointercancel', 'dragend', 'blur']) window.addEventListener(ev, released);
    this.fetchSnips = debounce(() => this.#loadSnips(), 80);
  }

  #index(e) {
    const el = e.target.closest('[data-i]');
    return el ? Number(el.dataset.i) : -1;
  }
  #click(e) {
    const i = this.#index(e);
    if (i < 0) return;
    const { id } = this.rows[i];
    if (e.shiftKey && this.anchor >= 0) {
      const [a, b] = [Math.min(this.anchor, i), Math.max(this.anchor, i)];
      this.select([...this.sel, ...this.rows.slice(a, b + 1).map((r) => r.id)], this.anchor);
    } else if (e.ctrlKey || e.target.closest('.tick')) {
      const s = new Set(this.sel);
      if (!s.delete(id)) s.add(id);
      this.select([...s], i);
    } else if (this.sel.size) this.select([], i);
    else this.onOpen(i);
  }

  setRows(rows, { text = '', keepScroll = false } = {}) {
    if (this.pressed && keepScroll) return void (this.waiting = [rows, { text, keepScroll }]);
    this.waiting = null;
    this.rows = rows;
    if (text !== this.text || !keepScroll) this.snips.clear();
    this.text = text;
    const ids = new Set(rows.map((r) => r.id));
    this.select([...this.sel].filter((id) => ids.has(id)), this.anchor, false);
    if (!keepScroll) this.scroller.scrollTop = 0;
    this.cursor = Math.min(this.cursor, Math.max(0, rows.length - 1));
    this.relayout();
    return undefined;
  }
  /** @param sort the current sort order, marked in the column titles */
  showHead(sort) {
    this.head.innerHTML = `<span></span><span></span>${HEAD.map(([label, hint, by, back, cls]) => {
      const on = by && [by, back].includes(sort);
      const up = ['title', 'correspondent', 'type', 'oldest'].includes(sort);
      const text = L`<span>${esc(t(label))}</span>${on ? L`<span class="dir${up ? ' up' : ''}">${icon('chevron', 12)}</span>` : ''}`;
      return by ? L`<button class="${cls || ''}" data-sort="${sort === by && back ? back : by}" aria-pressed="${!!on}" title="${esc(t(hint || 'Sort by this column'))}">${text}</button>` : L`<span class="${cls || ''}" title="${esc(t(hint))}">${text}</span>`;
    }).join('')}`;
  }
  setLayout(l) {
    this.layout = l;
    this.relayout();
  }
  select(ids, anchor = -1, redraw = true) {
    this.sel = new Set(ids);
    this.anchor = anchor;
    if (anchor >= 0) this.cursor = anchor;
    document.body.classList.toggle('selecting', this.sel.size > 0);
    this.onSelect([...this.sel]);
    if (redraw) this.relayout();
  }
  selectAll() {
    this.select(this.rows.map((r) => r.id));
  }

  relayout() {
    for (const el of this.drawn.values()) el.remove();
    this.drawn.clear();
    this.head.hidden = this.layout !== 'list' || !this.rows.length;
    const width = this.el.clientWidth;
    if (this.layout === 'list') {
      this.cols = 1;
      this.rowH = ROW;
    } else {
      const { w, h } = CARD[this.layout];
      this.cols = Math.max(1, Math.floor((width + GAP) / (w + GAP)));
      this.cardW = (width - GAP * (this.cols - 1)) / this.cols;
      this.rowH = h + GAP;
    }
    this.el.style.height = `${Math.ceil(this.rows.length / this.cols) * this.rowH}px`;
    this.draw();
  }

  draw() {
    if (!this.scroller.clientHeight) return;
    const top = this.scroller.scrollTop - this.el.offsetTop;
    const from = Math.max(0, Math.floor(top / this.rowH) - 3) * this.cols;
    const to = Math.min(this.rows.length, (Math.ceil((top + this.scroller.clientHeight) / this.rowH) + 3) * this.cols);
    for (const [i, el] of this.drawn) {
      if (i >= from && i < to) continue;
      el.remove();
      this.drawn.delete(i);
    }
    const add = document.createDocumentFragment();
    for (let i = from; i < to; i++) {
      if (this.drawn.has(i)) continue;
      const el = this.layout === 'list' ? this.#row(i) : this.#card(i);
      this.drawn.set(i, el);
      add.append(el);
    }
    this.el.append(add);
    if (this.text && this.layout === 'list') this.fetchSnips();
  }

  #make(cls, i, html) {
    const r = this.rows[i];
    const el = document.createElement('div');
    el.className = `${cls}${this.sel.has(r.id) ? ' sel' : ''}`;
    el.dataset.i = i;
    el.draggable = true;
    el.setAttribute('role', 'row');
    el.setAttribute('aria-label', r.title);
    el.tabIndex = i === this.cursor ? 0 : -1;
    el.innerHTML = html;
    return el;
  }
  #tick(r) {
    return L`<button class="tick" role="checkbox" aria-checked="${this.sel.has(r.id)}" aria-label="Select" tabindex="-1">${icon('check', 14)}</button>`;
  }
  #pic(r) {
    return r.state === 'pending' ? icon('clock', 18) : L`${esc(r.ext.toUpperCase())}<img alt="" src="${esc(thumbUrl(r))}" draggable="false">`;
  }
  #subHtml(r) {
    const s = this.snips.get(r.id);
    if (s?.includes('\x01')) return esc(s.replace(/\s+/g, ' ')).replaceAll('\x01', '<mark>').replaceAll('\x02', '</mark>');
    if (r.state === 'pending') return esc(t('Reading text…'));
    return r.tags.length ? r.tags.map((t) => L`<span class="minitag">${esc(t)}</span>`).join('') : esc([this.folder(r) || typeNames(r), r.pages > 1 ? tn(r.pages, 'page') : ''].filter(Boolean).join(' · '));
  }
  #row(i) {
    const r = this.rows[i];
    const due = r.dueDate && !r.dueDone ? L`<span class="due${isLate(r) ? ' late' : ''}" title="Due ${esc(formatDay(r.dueDate))}">${icon('bell', 16)}</span>` : '';
    const el = this.#make('lrow', i, L`${this.#tick(r)}<div class="lt">${this.#pic(r)}</div>
      <div class="name">${r.inbox && !r.deletedAt ? L`<b class="new" title="In inbox">${esc(r.title)}</b>` : `<b>${esc(r.title)}</b>`}<span data-sub>${this.#subHtml(r)}</span></div>
      <div class="c">${esc(r.correspondent)}</div><div class="c opt" title="${esc(typeNames(r))}">${esc(typeNames(r))}</div><div class="c">${esc(formatDay(r.docDate))}</div>
      <div class="c r">${esc(money(r.amount, r.currency))}</div>
      <div class="flags">${due}${r.protectedUntil ? L`<span title="Protected until ${esc(formatDay(r.protectedUntil))}">${icon('shield', 16)}</span>` : ''}${r.fav ? L`<span class="on" title="Favorite">${icon('star', 16)}</span>` : ''}</div>`);
    el.style.top = `${i * ROW}px`;
    if (i === 0) el.dataset.first = '';
    if (i === this.rows.length - 1) el.dataset.last = '';
    return el;
  }
  #card(i) {
    const r = this.rows[i];
    const el = this.#make('dcard', i, L`<div class="pic">${this.#pic(r)}</div><b class="${r.inbox && !r.deletedAt ? 'new' : ''}">${esc(r.title)}</b><span class="sub">${esc(docSub(r)) || '&nbsp;'}</span>
      ${this.#tick(r)}${r.fav ? L`<span class="star">${icon('star', 18)}</span>` : ''}`);
    Object.assign(el.style, { left: `${(i % this.cols) * (this.cardW + GAP)}px`, top: `${Math.floor(i / this.cols) * this.rowH}px`, width: `${this.cardW}px`, height: `${this.rowH - GAP}px` });
    return el;
  }

  async #loadSnips() {
    const { text } = this;
    const need = [...this.drawn.keys()].map((i) => this.rows[i]?.id).filter((id) => id && !this.snips.has(id)).slice(0, 200);
    if (!need.length) return;
    const got = await call('docs:snippets', text, need).catch(() => null);
    if (!got || text !== this.text) return;
    for (const id of need) this.snips.set(id, got[id] || '');
    for (const [i, el] of this.drawn) {
      const s = $('[data-sub]', el);
      if (s && need.includes(this.rows[i].id)) s.innerHTML = this.#subHtml(this.rows[i]);
    }
  }

  /** Arrow keys, Enter and Space. Returns true when the key was used. */
  key(e) {
    const step = { ArrowDown: this.cols, ArrowUp: -this.cols, ArrowRight: this.cols > 1 ? 1 : 0, ArrowLeft: this.cols > 1 ? -1 : 0, PageDown: 8 * this.cols, PageUp: -8 * this.cols, Home: -1e9, End: 1e9 }[e.key];
    if (!this.rows.length) return false;
    if (step) {
      this.cursor = Math.max(0, Math.min(this.rows.length - 1, this.cursor + step));
      const y = this.el.offsetTop + Math.floor(this.cursor / this.cols) * this.rowH;
      const { scrollTop, clientHeight } = this.scroller;
      const top = this.head.offsetHeight; // the column titles stay on top of the rows
      if (y - top < scrollTop) this.scroller.scrollTop = y - top;
      else if (y + this.rowH > scrollTop + clientHeight) this.scroller.scrollTop = y + this.rowH - clientHeight;
      this.draw();
      for (const [i, el] of this.drawn) el.tabIndex = i === this.cursor ? 0 : -1;
      this.drawn.get(this.cursor)?.focus({ preventScroll: true });
      return true;
    }
    if (e.key === 'Enter') return this.onOpen(this.cursor), true;
    if (e.key === ' ') {
      const { id } = this.rows[this.cursor];
      const s = new Set(this.sel);
      if (!s.delete(id)) s.add(id);
      this.select([...s], this.cursor);
      this.drawn.get(this.cursor)?.focus({ preventScroll: true });
      return true;
    }
    return false;
  }
}
