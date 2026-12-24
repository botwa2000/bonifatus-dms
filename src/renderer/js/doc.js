// One document: its pages on the left, everything known about it on the right.
// Pages are pictures drawn by the sandboxed processor; this window never opens the file itself.
import { $, $$, attempt, call, confirmBox, dialog, esc, fillIcons, formatBytes, formatDay, formatTime, h, money, pageUrl, parseMoney, plural, toast, today } from './util.js';
import { icon } from './icons.js';
import { showMenu } from './menu.js';
import { L, t } from './i18n.js';
import { actionName } from './pages.js';

const view = $('#view-doc');
const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];

export class DocView {
  /** @param app shared helpers: { names, folders, folderOptions, close, step, position, searchWords, config, afterChange, trash } */
  constructor(app) {
    this.app = app;
    this.doc = null;
    this.zoom = 1;
    this.tab = 'details';
    this.saving = Promise.resolve();
    this.visit = 0; // counts openings: answers that belong to an earlier one are ignored
  }
  get isOpen() {
    return !!this.doc;
  }

  async open(id, version = null) {
    const visit = ++this.visit;
    await this.flush();
    const doc = await call('docs:get', id);
    if (visit !== this.visit) return undefined;
    if (!doc) return this.app.close();
    this.doc = doc;
    this.version = version || doc.version;
    this.build();
    await this.#loadPages();
    return undefined;
  }
  close() {
    this.visit++;
    this.flush();
    this.observer?.disconnect();
    this.doc = null;
    view.innerHTML = '';
  }
  /** Fields save on change; leaving a field by a shortcut must not lose it. */
  async flush() {
    if (view.contains(document.activeElement)) document.activeElement.blur();
    await this.saving;
  }

  build() {
    const d = this.doc;
    const pos = this.app.position(d.id);
    view.innerHTML = L`
      <header class="toolbar doc-bar">
        <button class="btn-ghost icon-btn" data-a="back" title="Back (Esc)" aria-label="Back"><span data-icon="back"></span></button>
        <div class="ttl"><b></b><span></span></div>
        <button class="btn-ghost icon-btn" data-a="prev" title="Previous document (Alt+←)" aria-label="Previous document" ${pos.i > 0 ? '' : 'disabled'}><span data-icon="back"></span></button>
        <span class="muted small">${pos.i >= 0 ? `${pos.i + 1} / ${pos.n}` : ''}</span>
        <button class="btn-ghost icon-btn" data-a="next" title="Next document (Alt+→)" aria-label="Next document" ${pos.i >= 0 && pos.i < pos.n - 1 ? '' : 'disabled'}><span data-icon="next"></span></button>
        <button class="btn-ghost icon-btn" data-a="out" title="Smaller (Ctrl+−)" aria-label="Zoom out"><span data-icon="zoomOut"></span></button>
        <button class="btn-ghost icon-btn" data-a="in" title="Larger (Ctrl++)" aria-label="Zoom in"><span data-icon="zoomIn"></span></button>
        <button class="btn-ghost icon-btn" data-a="fav" title="Favorite (F)" aria-label="Favorite" aria-pressed="${d.fav}"><span class="${d.fav ? 'star-on' : ''}" data-icon="star"></span></button>
        <button class="btn-ghost icon-btn" data-a="print" title="Print (Ctrl+P)" aria-label="Print"><span data-icon="print"></span></button>
        <button class="btn-outline" data-a="external" title="Open in the program Windows uses for this kind of file"><span data-icon="external" data-size="16"></span>Open in app</button>
        <button class="btn-outline icon-btn" data-a="more" title="More" aria-label="More" aria-haspopup="menu"><span data-icon="more"></span></button>
      </header>
      <div class="doc-main">
        <div class="doc-pages" tabindex="0" aria-label="Pages"></div>
        <aside class="doc-side">
          <div class="seg" role="tablist"><button role="tab" data-tab="details">Details</button><button role="tab" data-tab="text">Text</button><button role="tab" data-tab="history">History</button></div>
          <div class="side-body"></div>
          <div class="side-foot"></div>
        </aside>
      </div>`;
    fillIcons(view);
    view.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      const tab = e.target.closest('[data-tab]')?.dataset.tab;
      if (a) this.act(a, e.target.closest('[data-a]'));
      if (tab) this.setTab(tab);
    };
    this.#head();
    this.setTab(this.tab);
    this.#foot();
  }
  #head() {
    const d = this.doc;
    $('.ttl b', view).textContent = d.title;
    $('.ttl span', view).textContent = [this.version !== d.version ? t('Version {n} (older)', { n: this.version }) : '', d.fileName, formatBytes(d.size)].filter(Boolean).join(' · ');
  }
  #foot() {
    const d = this.doc;
    const foot = $('.side-foot', view);
    foot.innerHTML = d.deletedAt ? L`<button class="btn-primary" data-a="restore"><span data-icon="undo" data-size="16"></span>Restore from trash</button>`
      : d.inbox ? L`<button class="btn-primary" data-a="file"><span data-icon="check" data-size="16"></span>Looks good – file it</button>`
        : L`<button class="btn-outline" data-a="unfile"><span data-icon="inbox" data-size="16"></span>Back to inbox</button>`;
    fillIcons(foot);
  }

  // ---------- pages ----------
  async #loadPages() {
    const { doc, version, visit } = this;
    const box = $('.doc-pages', view);
    this.observer?.disconnect();
    box.innerHTML = '<div class="doc-none">Opening…</div>';
    let pages;
    try {
      ({ pages } = await call('view:open', doc.id, version));
    } catch (e) {
      if (this.visit !== visit || e.code === 'locked') return;
      box.innerHTML = L`<div class="doc-none">${icon('file', 48)}<p>${esc(e.message)}</p><button class="btn-primary" data-a="external">${icon('external', 16)}Open in app</button></div>`;
      return;
    }
    if (this.visit !== visit) return;
    this.pages = pages;
    box.innerHTML = '';
    for (const [i] of pages.entries()) box.append(h(L`<div class="dpage" data-p="${i}"></div>`));
    this.observer = new IntersectionObserver((list) => list.forEach((x) => (x.isIntersecting ? this.#drawPage(x.target) : this.#dropPage(x.target))), { root: box, rootMargin: '600px 0px' });
    this.#size();
    $$('.dpage', box).forEach((p) => this.observer.observe(p));
    box.onwheel = (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.setZoom(e.deltaY < 0 ? 1 : -1);
    };
  }
  #size() {
    const box = $('.doc-pages', view);
    const room = Math.min(box.clientWidth - 40, 900);
    for (const p of $$('.dpage', box)) {
      const [w, hgt] = this.pages[p.dataset.p];
      p.style.width = `${Math.round(room * this.zoom)}px`;
      p.style.height = `${Math.round((room * this.zoom * hgt) / w)}px`;
    }
  }
  setZoom(dir) {
    if (!this.pages) return;
    const i = ZOOMS.indexOf(this.zoom);
    this.zoom = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + dir))];
    const box = $('.doc-pages', view);
    const at = box.scrollTop / box.scrollHeight;
    this.#size();
    box.scrollTop = at * box.scrollHeight;
    for (const p of $$('.dpage', box)) if (p.firstChild) this.#drawPage(p, true);
  }
  #dropPage(p) {
    p.innerHTML = '';
  }
  async #drawPage(p, again = false) {
    if (p.firstChild && !again) return;
    const { doc, version, visit } = this;
    const page = Number(p.dataset.p);
    const img = new Image();
    img.alt = t('Page {n}', { n: page + 1 });
    img.draggable = false;
    img.src = pageUrl(doc.id, version, page, p.clientWidth * window.devicePixelRatio);
    img.onload = () => {
      if (!p.isConnected || (again && !p.firstChild)) return;
      $$('img', p).forEach((o) => o !== img && o.remove());
    };
    p.prepend(img);
    const words = await call('view:words', doc.id, version, page).catch(() => []);
    if (this.visit !== visit || !p.contains(img)) return;
    $('.words', p)?.remove();
    const layer = document.createElement('div');
    layer.className = 'words';
    const { clientWidth: W, clientHeight: H } = p;
    const find = this.app.searchWords();
    const measure = (this.ruler ||= document.createElement('canvas').getContext('2d'));
    for (const w of words) {
      const s = document.createElement('span');
      s.textContent = w.s;
      const size = w.h * H;
      measure.font = `${size}px Arial`;
      const natural = measure.measureText(w.s).width || 1;
      s.style.cssText = `left:${w.x * W}px;top:${w.y * H}px;font-size:${size}px;transform:scaleX(${(w.w * W) / natural})`;
      layer.append(s, '\n');
      const low = w.s.toLowerCase();
      for (const f of find) {
        for (let at = low.indexOf(f); at >= 0; at = low.indexOf(f, at + f.length)) {
          const i = document.createElement('i');
          const part = (n) => (measure.measureText(w.s.slice(0, n)).width / natural) * w.w * W;
          i.style.cssText = `left:${w.x * W + part(at)}px;top:${w.y * H}px;width:${part(at + f.length) - part(at)}px;height:${size * 1.1}px`;
          layer.append(i);
        }
      }
    }
    p.append(layer);
  }

  // ---------- side panel ----------
  setTab(tab) {
    this.tab = tab;
    $$('[data-tab]', view).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
    const body = $('.side-body', view);
    body.innerHTML = '';
    ({ details: () => this.#details(body), text: () => this.#text(body), history: () => this.#history(body) })[tab]();
  }

  save(patch) {
    const { id } = this.doc;
    this.saving = this.saving.then(() => attempt(async () => {
      await call('docs:update', [id], patch);
      if (this.doc?.id !== id) return;
      this.doc = await call('docs:get', id);
      this.#head();
      const place = $('#d-place', view);
      if (place) place.innerHTML = this.#place();
      this.app.afterChange();
    }));
    return this.saving;
  }

  #details(body) {
    const d = this.doc;
    const { names, folderOptions, config } = this.app;
    const list = (id, kind) => `<datalist id="${id}">${names[kind].map((n) => `<option value="${esc(n.name)}"></option>`).join('')}</datalist>`;
    body.innerHTML = L`
      ${d.problem ? L`<div class="warn">${esc(t(d.problem))}</div>` : ''}${d.state === 'pending' ? L`<div class="note">The text is being read. Details are filled in by themselves.</div>` : ''}
      <label class="field"><span>Title</span><input data-f="title" value="${esc(d.title)}" maxlength="300"></label>
      <label class="field"><span>Correspondent</span><input data-f="correspondent" list="dl-corr" value="${esc(d.correspondent)}" placeholder="Who is it from?" maxlength="120"></label>${list('dl-corr', 'correspondent')}
      <div class="two">
        <label class="field"><span>Category</span><input data-f="type" list="dl-type" value="${esc(d.type)}" maxlength="120"></label>${list('dl-type', 'type')}
        ${this.app.inFolder() ? '' : L`<label class="field"><span>Folder</span><select data-f="folderId"><option value="">No folder</option>${folderOptions(d.folderId)}</select></label>`}
      </div>
      <div class="more-types"><span>Also in these categories</span><div class="chips">${d.moreTypes.map((x) => L`<span class="chip"><span>${esc(x)}</span><button class="x" data-untype="${esc(x)}" aria-label="Remove category ${esc(x)}">×</button></span>`).join('')}<input class="type-add" list="dl-type" placeholder="Add category…" maxlength="120" aria-label="Add category"></div></div>
      <div class="place" id="d-place">${this.#place()}</div>
      <div class="two">
        <label class="field"><span>Document date</span><input type="date" data-f="docDate" value="${esc(d.docDate)}"></label>
        <label class="field"><span>Due date</span><input type="date" data-f="dueDate" value="${esc(d.dueDate)}"></label>
      </div>
      ${d.dueDate ? L`<label class="check"><input type="checkbox" data-f="dueDone" ${d.dueDone ? 'checked' : ''}><span>Done (paid, answered, cancelled …)</span></label>` : ''}
      <div class="two">
        <label class="field"><span>Amount</span><input data-f="amount" inputmode="decimal" value="${d.amount == null ? '' : esc(money(d.amount, null))}"></label>
        <label class="field"><span>Currency</span><select data-f="currency">${[...new Set([d.currency || config.currency, ...config.choices.currency])].map((c) => `<option ${c === (d.currency || config.currency) ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      </div>
      <div class="two">
        <label class="field"><span>Reference number</span><input data-f="ref" value="${esc(d.ref)}" maxlength="120"></label>
        <label class="field"><span>IBAN</span><input data-f="iban" value="${esc(d.iban)}" maxlength="42"></label>
      </div>
      <h3>Tags</h3>
      <div class="chips">${d.tags.map((x) => L`<span class="chip"><span>${esc(x)}</span><button class="x" data-untag="${esc(x)}" aria-label="Remove tag ${esc(x)}">×</button></span>`).join('')}<input class="tag-add" list="dl-tag" placeholder="Add tag…" maxlength="60" aria-label="Add tag"></div>${list('dl-tag', 'tag')}
      <label class="field"><span>Notes</span><textarea data-f="notes" maxlength="20000">${esc(d.notes)}</textarea></label>
      <h3>Own fields</h3>
      <div class="mini">${d.fields.map((f) => L`<div class="mrow"><span><span class="muted">${esc(f.name)}:</span> ${esc(f.value)}</span><button class="link-btn" data-field="${esc(f.name)}">Edit</button></div>`).join('')}<button class="link-btn" data-field="">Add field…</button></div>
      <h3>Linked documents</h3>
      <div class="mini">${d.links.map((l) => L`<div class="mrow"><button class="link-btn" data-go="${l.id}">${esc(l.title)}</button><button class="link-btn" data-unlink="${l.id}" aria-label="Remove link">×</button></div>`).join('')}<button class="link-btn" data-linkto>Link a document…</button></div>
      <h3>Similar documents</h3><div class="mini" id="similar"><span class="muted small">Looking…</span></div>
      <h3>Protection</h3>
      <label class="field"><span>Cannot be deleted before</span><input type="date" data-f="protectedUntil" min="${today()}" value="${esc(d.protectedUntil)}"></label>`;
    for (const el of $$('[data-f]', body)) el.onchange = () => this.#field(el);
    for (const [sel, key] of [['.tag-add', 'addTags'], ['.type-add', 'addTypes']]) {
      $(sel, body).onchange = async (e) => {
        const name = e.target.value.trim();
        if (!name) return;
        await this.save({ [key]: [name] });
        await this.app.refreshNames();
        this.setTab('details');
        $(sel, view)?.focus();
      };
    }
    body.onclick = (e) => this.#detailClick(e);
    call('docs:similar', d.id).then((l) => {
      const box = $('#similar');
      if (this.doc?.id === d.id && box) box.innerHTML = l.map((x) => L`<div class="mrow"><button class="link-btn" data-go="${x.id}">${esc(x.title)}</button><span class="muted small">${esc(formatDay(x.docDate))}</span></div>`).join('') || L`<span class="muted small">None found.</span>`;
    }, () => {});
  }

  /** Normal folder: where the file is, and where it goes when the document is filed. */
  #place() {
    const { place, inbox } = this.doc;
    if (!place) return '';
    return inbox ? L`Will be filed as <b>${esc(place.target)}</b>` : L`Filed as <b>${esc(place.target)}</b>`;
  }

  async #field(el) {
    const k = el.dataset.f;
    let val = el.type === 'checkbox' ? el.checked : el.value.trim();
    if (k === 'title' && !val) return void (el.value = this.doc.title);
    if (k === 'amount') {
      val = parseMoney(el.value);
      if (val === undefined) {
        toast('Please enter an amount like 1234.56');
        return void (el.value = this.doc.amount == null ? '' : money(this.doc.amount, null));
      }
      await this.save({ amount: val, currency: val === null ? null : $('[data-f=currency]', view).value });
      return void (el.value = val === null ? '' : money(val, null));
    }
    if (k === 'currency' && this.doc.amount == null) return undefined;
    if (k === 'protectedUntil' && val && !(await confirmBox('Protect this document?', t('It cannot be deleted before {day}. The date can be moved later, but not earlier.', { day: formatDay(val) }), 'Protect', false))) return void (el.value = this.doc.protectedUntil || '');
    if (k === 'folderId') val = val ? Number(val) : null;
    const more = this.doc.moreTypes.join();
    await this.save({ [k]: val === '' && k !== 'notes' ? null : val });
    if (this.doc.moreTypes.join() !== more) this.setTab('details');
    if (k === 'dueDate' || k === 'protectedUntil') this.setTab('details');
    if (k === 'type' || k === 'correspondent') this.app.refreshNames();
    return undefined;
  }

  async #detailClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    const { doc } = this;
    if (b.dataset.untag !== undefined) await this.save({ removeTags: [b.dataset.untag] });
    else if (b.dataset.untype !== undefined) {
      await this.save({ removeTypes: [b.dataset.untype] });
      this.app.refreshNames();
    }
    else if (b.dataset.go) return void this.app.openDoc(Number(b.dataset.go));
    else if (b.dataset.unlink) {
      await attempt(() => call('docs:unlink', doc.id, Number(b.dataset.unlink)));
      this.doc = await call('docs:get', doc.id);
    } else if (b.dataset.linkto !== undefined) {
      const id = await this.app.pickDoc('Link a document', doc.id);
      if (!id) return;
      await attempt(() => call('docs:link', doc.id, id));
      this.doc = await call('docs:get', doc.id);
    } else if (b.dataset.field !== undefined) {
      const name = b.dataset.field;
      const old = doc.fields.find((f) => f.name === name);
      const known = await call('names:list', 'field');
      const r = await dialog({
        title: name ? 'Edit field' : 'Add field',
        body: L`<label class="field"><span>Name</span><input id="f-name" list="f-names" maxlength="60" value="${esc(name)}" ${name ? 'disabled' : ''}></label><datalist id="f-names">${known.map((n) => `<option value="${esc(n.name)}">`).join('')}</datalist>
          <label class="field"><span>${esc(t(name ? 'Value (empty to remove)' : 'Value'))}</span><input id="f-val" maxlength="1000" value="${esc(old?.value)}"></label>`,
        read: () => {
          const n = $('#f-name').value.trim();
          if (!n) throw new Error('Please enter a name.');
          return { [n]: $('#f-val').value.trim() };
        },
      });
      if (!r) return;
      await this.save({ fields: r });
    } else return;
    if (this.doc?.id === doc.id) this.setTab('details');
  }

  async #text(body) {
    const { doc, visit } = this;
    const text = await call('docs:text', doc.id).catch(() => '');
    if (this.visit !== visit || this.tab !== 'text') return;
    body.innerHTML = L`<div class="gate-links"><span class="muted small">${esc(t(doc.ocr ? 'Recognised from the picture (OCR)' : 'Text of the document'))}</span><button class="link-btn">Copy all</button></div><div class="plain"></div>`;
    $('.plain', body).textContent = text.trim() || t('No text was found in this document.');
    $('button', body).onclick = async () => {
      if (!text.trim()) return;
      await attempt(() => call('clipboard:write', text));
      toast('Copied');
    };
  }

  async #history(body) {
    const { doc, visit } = this;
    const log = await call('docs:activity', doc.id).catch(() => []);
    if (this.visit !== visit || this.tab !== 'history') return;
    body.innerHTML = L`<h3>Versions</h3><div class="mini">${doc.versions.map((v) => L`<div class="mrow"><button class="link-btn" data-v="${v.n}">Version ${v.n}</button>${v.n === doc.version ? L`<span class="muted small">current</span>` : ''}<span class="muted small">${esc(formatTime(v.createdAt))} · ${esc(formatBytes(v.size))}</span></div>${v.note ? L`<span class="muted small">${esc(t(v.note))}</span>` : ''}`).join('')}</div>
      ${this.version !== doc.version ? L`<button class="btn-outline" data-use>${icon('undo', 16)}Make version ${this.version} current</button>` : ''}
      <button class="btn-outline" data-new>${icon('upload', 16)}Add a new version…</button>
      <h3>Activity</h3><div class="mini">${log.map((a) => L`<div class="mrow"><span>${esc(actionName(a.action))}${a.detail ? L` <span class="muted">${esc(t(a.detail))}</span>` : ''}</span><span class="muted small">${esc(formatTime(a.at))}</span></div>`).join('')}</div>
      <h3>File</h3><p class="muted small" style="overflow-wrap:anywhere;margin:0">${esc(doc.fileName)} · ${doc.pages ? `${plural(doc.pages, 'page')} · ` : ''}${esc(t('added {time}', { time: formatTime(doc.addedAt) }))}<br>SHA-256 ${esc(doc.sha256)}</p>`;
    body.onclick = async (e) => {
      const b = e.target.closest('button');
      if (b?.dataset.v) return this.open(doc.id, Number(b.dataset.v));
      if (b?.dataset.use !== undefined) await attempt(() => call('docs:useVersion', doc.id, this.version));
      else if (b?.dataset.new !== undefined) {
        if (!(await attempt(() => call('docs:newVersion', doc.id)))) return undefined;
      } else return undefined;
      return this.open(doc.id);
    };
  }

  // ---------- actions ----------
  async act(a, el) {
    const { doc } = this;
    const { app } = this;
    if (a === 'back') app.close();
    else if (a === 'prev') app.step(-1);
    else if (a === 'next') app.step(1);
    else if (a === 'in') this.setZoom(1);
    else if (a === 'out') this.setZoom(-1);
    else if (a === 'fav') {
      await this.save({ fav: !doc.fav });
      const b = $('[data-a=fav]', view);
      b?.setAttribute('aria-pressed', String(!doc.fav));
      b?.firstElementChild.classList.toggle('star-on', !doc.fav);
    } else if (a === 'print') {
      toast('Preparing pages…');
      await attempt(() => call('docs:print', doc.id));
    } else if (a === 'external') {
      const r = await attempt(() => call('docs:openExternal', doc.id, this.version));
      if (r?.copy) toast('Opened as a temporary copy. It is deleted when BoniDMS locks or closes.', { long: true });
    } else if (a === 'file') {
      await this.flush();
      const last = !app.step(1, true);
      await attempt(() => call('docs:update', [doc.id], { inbox: false }));
      app.afterChange();
      if (last) app.close();
      toast('Filed', { action: 'Undo', run: () => call('docs:update', [doc.id], { inbox: true }).then(() => app.openDoc(doc.id)) });
    } else if (a === 'unfile') {
      await this.save({ inbox: true });
      this.#foot();
    } else if (a === 'restore') {
      await attempt(() => call('docs:restore', [doc.id]));
      this.open(doc.id);
    } else if (a === 'more') {
      showMenu(el, [
        ...(doc.place?.file ? [{ label: 'Show in folder', icon: 'folder', run: () => attempt(() => call('docs:showInFolder', doc.id)) }] : []),
        { label: 'Export…', icon: 'download', run: () => app.exportDocs([doc.id]) },
        { label: 'Add a new version…', icon: 'upload', run: async () => (await attempt(() => call('docs:newVersion', doc.id))) && this.open(doc.id) },
        { label: 'Read text again', icon: 'refresh', run: async () => (await attempt(async () => (await call('docs:reread', [doc.id]), true))) && toast('Reading again…') },
        { label: 'Apply rules', icon: 'rules', run: async () => (await attempt(() => call('docs:applyRules', [doc.id])), this.open(doc.id)) },
        'sep',
        { label: 'Move to trash', icon: 'trash', danger: true, sub: 'Del', disabled: !!doc.deletedAt, run: () => app.trash([doc.id]) },
      ], { align: 'right' });
    }
  }

  async refresh() {
    if (!this.doc) return;
    const { id } = this.doc;
    const d = await call('docs:get', id).catch(() => null);
    if (!d || this.doc?.id !== id) return;
    const was = this.doc;
    this.doc = d;
    // New text or details arrived; do not disturb somebody who is typing.
    if (was.state !== d.state && !$('.doc-side', view).contains(document.activeElement)) this.setTab(this.tab);
    if (was.version !== d.version) this.open(id);
  }
}
