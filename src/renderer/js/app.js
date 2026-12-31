// The main window: navigation, search, list, selection, adding documents.
import { $, $$, ask, attempt, call, confirmBox, debounce, dialog, docSub, esc, fillIcons, formatDay, money, num, on, pathForFile, plural, toast } from './util.js';
import { icon } from './icons.js';
import { L, t, tn, translatePage } from './i18n.js';
import { showMenu } from './menu.js';
import { openGate } from './gate.js';
import { DocList } from './list.js';
import { DocView } from './doc.js';
import * as pages from './pages.js';
import { settings } from './settings.js';
import { help } from './help.js';

const LISTS = {
  all: { title: 'All documents', filter: {} },
  inbox: { title: 'Inbox', filter: { is: ['inbox'] }, empty: ['All done', 'New documents wait here until you have checked their details.'] },
  favorites: { title: 'Favorites', filter: { is: ['favorite'] }, empty: ['No favorites yet', 'Press F in a document to mark it.'] },
  due: { title: 'Due dates', filter: { is: ['due'] }, sort: 'due', empty: ['Nothing due', 'Documents with an open due date appear here.'] },
  trash: { title: 'Trash', filter: { trash: true }, empty: ['The trash is empty', ''] },
};
const SORTS = { added: 'Added last', date: 'Newest date', oldest: 'Oldest date', title: 'Title', correspondent: 'Correspondent', type: 'Category', amount: 'Amount', due: 'Due date' };

const app = {
  config: null,
  names: { type: [], correspondent: [], tag: [] },
  folders: [],
  route: 'home',
  filter: {},
  searchText: '',
  order: [], // documents the arrows in the document view walk through
};
const input = $('#search-input');
let list;
let view;
let ready = false;

// ---------- names and folders ----------
app.refreshNames = async () => {
  const [type, correspondent, tag, folders, searches] = await Promise.all([...['type', 'correspondent', 'tag'].map((k) => call('names:list', k)), call('folders:list'), call('searches:list')]);
  app.names = { type, correspondent, tag };
  app.folders = folders;
  app.searches = searches;
  drawFolders();
  drawSearches();
  if (!$('#filters').hidden) drawFilters();
};
/** Documents are kept as normal files: then categories take the place of BoniDMS's own folders. */
app.inFolder = () => app.config?.storage === 'folder';
app.folderName = (id) => app.folders.find((f) => f.id === id)?.name || '?';
app.folderPath = (id) => {
  const f = app.folders.find((x) => x.id === id);
  return f ? [app.folderPath(f.parentId), f.name].filter(Boolean).join(' › ') : '';
};
const children = (id) => app.folders.filter((f) => (f.parentId || null) === id);
app.folderOptions = (selected, id = null, depth = 0) => children(id).map((f) => `<option value="${f.id}" ${f.id === selected ? 'selected' : ''}>${'&nbsp;&nbsp;&nbsp;'.repeat(depth)}${esc(f.name)}</option>${app.folderOptions(selected, f.id, depth + 1)}`).join('');

const closed = new Set();
function drawFolders() {
  const files = app.inFolder();
  $('#nav-folders-title').textContent = t(files ? 'Categories' : 'Folders');
  $('#nav-add-folder').hidden = files;
  $('#nav-add-type').hidden = !files;
  if (files) {
    $('#nav-folders').innerHTML = app.names.type.map((n) => L`<button class="nav-item" data-type="${n.id}">${icon('folder', 16)}<span class="label">${esc(n.name)}</span><span class="count">${n.count || ''}</span></button>`).join('');
    return markNav();
  }
  const tree = (id, depth) => children(id).map((f) => {
    const sub = children(f.id).length > 0;
    return L`<button class="nav-item" data-folder="${f.id}" style="padding-left:${10 + depth * 14}px">${sub ? L`<span class="fold${closed.has(f.id) ? ' closed' : ''}" data-fold="${f.id}">${icon('chevron', 14)}</span>` : icon('folder', 16)}<span class="label">${esc(f.name)}</span><span class="count">${f.count || ''}</span></button>${sub && !closed.has(f.id) ? tree(f.id, depth + 1) : ''}`;
  }).join('');
  $('#nav-folders').innerHTML = tree(null, 0);
  return markNav();
}
function drawSearches() {
  $('#nav-searches-group').hidden = !app.searches.length;
  $('#nav-searches').innerHTML = app.searches.map((s) => L`<button class="nav-item" data-search="${s.id}">${icon('search', 16)}<span class="label">${esc(s.name)}</span></button>`).join('');
}
function markNav() {
  for (const b of $$('.nav-item')) {
    const oneType = app.route === 'all' && app.inFolder() && app.filter.types?.length === 1 ? app.filter.types[0] : null;
    const on2 = b.dataset.type ? oneType === Number(b.dataset.type) : b.dataset.folder ? app.route === 'all' && app.filter.folderId === Number(b.dataset.folder) : b.dataset.route === app.route && !(app.route === 'all' && (app.filter.folderId || oneType));
    b.classList.toggle('active', on2);
    if (on2) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}

// ---------- routes ----------
const PAGES = { home: pages.home, correspondents: pages.names, types: pages.names, tags: pages.names, reports: (a) => pages.reports(a), rules: pages.rules, activity: pages.activity, settings, help };

app.go = async (route, filter = {}) => {
  if (view.isOpen) view.close();
  app.route = route;
  app.filter = filter;
  app.searchText = filter.text || '';
  input.value = app.searchText;
  $('#view-doc').hidden = true;
  $('#toolbar').hidden = false;
  list.select([]);
  markNav();
  drawTokens();
  await show();
};

async function show({ keep = false } = {}) {
  if (app.opening && !view.isOpen && keep) return; // a refresh must not bring the list back over an opening document
  const isList = !!LISTS[app.route];
  $('#view-list').hidden = !isList || view.isOpen;
  $('#view-page').hidden = isList || view.isOpen;
  $('#filters').hidden = !isList || view.isOpen || $('#btn-filters').getAttribute('aria-pressed') !== 'true';
  if (view.isOpen) return;
  if (isList) await loadList(keep);
  else {
    const p = $('#view-page');
    p.onchange = null;
    if (!keep) p.scrollTop = 0;
    await attempt(() => PAGES[app.route](app, app.route));
  }
}

const currentFilter = () => {
  const base = LISTS[app.route];
  return { ...app.filter, ...base.filter, is: [...new Set([...(base.filter.is || []), ...(app.filter.is || [])])], text: app.searchText, sort: app.filter.sort || base.sort || app.config.sort };
};
let loadNo = 0;
async function loadList(keep) {
  const n = ++loadNo;
  const base = LISTS[app.route];
  const f = currentFilter();
  const r = await attempt(() => call('docs:list', f));
  if (!r || n !== loadNo || !LISTS[app.route]) return;
  const single = app.filter.folderId && !app.searchText ? app.folderName(app.filter.folderId) : null;
  $('#list-title').textContent = single || t(base.title);
  const sums = Object.entries(r.sums).map(([c, a]) => money(a, c)).join(' + ');
  $('#list-sub').textContent = [plural(r.rows.length, 'document'), app.route !== 'trash' && sums && t('{sum} in total', { sum: sums }), app.route === 'trash' && t('deleted for good after {n}', { n: tn(app.config.trashDays, 'day') })].filter(Boolean).join(' · ');
  $('#list-tools').innerHTML = L`${filterCount() || app.searchText ? L`<button class="btn-ghost btn-sm" id="save-search">${icon('save', 14)}Save search</button>` : ''}
    ${app.route === 'trash' && r.rows.length ? '<button class="btn-outline btn-sm" id="empty-trash">Empty trash</button>' : ''}
    <label class="sr-only" for="sort">Sort by</label><select id="sort">${Object.entries(SORTS).map(([k, l]) => `<option value="${k}" ${k === f.sort ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select>`;
  list.showHead(f.sort);
  list.setRows(r.rows, { text: app.searchText, keepScroll: keep });
  const empty = $('#empty');
  empty.hidden = r.rows.length > 0;
  if (!r.rows.length) {
    const searching = app.searchText || filterCount();
    const [title, p] = searching ? ['Nothing found', 'Try fewer or shorter words, or remove a filter.'] : base.empty || ['No documents yet', 'Drop files or folders anywhere in this window to add them.'];
    empty.innerHTML = L`<div class="big">${icon(searching ? 'search' : 'inbox', 32)}</div><h2>${esc(t(title))}</h2><p>${esc(t(p))}</p>`;
  }
}
const reload = debounce(() => attempt(async () => {
  if (!ready) return;
  await counts();
  await app.refreshNames();
  if (view.isOpen) await view.refresh();
  // Pages with text fields are left alone while somebody types there.
  else if (LISTS[app.route] || app.route === 'home') await show({ keep: true });
}), 200);
async function counts() {
  const s = await call('stats');
  for (const el of $$('[data-count]')) el.textContent = s[el.dataset.count] ? num(s[el.dataset.count]) : '';
}

// ---------- search and filters ----------
const FACETS = [['types', 'type', 'Category'], ['correspondents', 'correspondent', 'Correspondent'], ['tags', 'tag', 'Tag']];
const IS = { inbox: 'In inbox', favorite: 'Favorite', due: 'Due', overdue: 'Overdue', protected: 'Protected', untagged: 'Without tags', unfiled: 'Without folder' };
const filterCount = () => FACETS.reduce((n, [k]) => n + (app.filter[k]?.length || 0), 0) + (app.filter.is?.length || 0) + ['folderId', 'from', 'to'].filter((k) => app.filter[k]).length;

function drawTokens() {
  const tokens = [];
  for (const [k, kind, label] of FACETS) for (const id of app.filter[k] || []) tokens.push([t(label), app.names[kind].find((n) => n.id === id)?.name || '?', k, id]);
  if (app.filter.folderId) tokens.push([t('Folder'), app.folderName(app.filter.folderId), 'folderId', '']);
  for (const i of app.filter.is || []) tokens.push(['', t(IS[i]), 'is', i]);
  if (app.filter.from) tokens.push([t('From'), formatDay(app.filter.from), 'from', '']);
  if (app.filter.to) tokens.push([t('Until'), formatDay(app.filter.to), 'to', '']);
  $('#tokens').innerHTML = tokens.map(([k, v, key, val]) => L`<span class="token">${k ? `<span class="k">${esc(k)}:</span>` : ''}<span class="v">${esc(v)}</span><button data-key="${key}" data-val="${esc(val)}" aria-label="Remove filter ${esc(v)}">×</button></span>`).join('');
  const n = filterCount();
  $('#filter-count').hidden = !n;
  $('#filter-count').textContent = n;
  if (!$('#filters').hidden) drawFilters();
}
function setFilter(key, val) {
  const f = { ...app.filter };
  if (Array.isArray(f[key]) || ['types', 'correspondents', 'tags', 'is'].includes(key)) {
    const s = new Set(f[key] || []);
    if (!s.delete(val)) s.add(val);
    f[key] = [...s];
  } else f[key] = val;
  app.filter = f;
  if (!LISTS[app.route]) app.route = 'all';
  markNav();
  drawTokens();
  show();
}
function drawFilters() {
  const box = $('#filters');
  const y = box.scrollTop;
  const chip = (key, val, label, count) => L`<button class="chip" data-key="${key}" data-val="${esc(val)}" aria-pressed="${(app.filter[key] || []).includes(val)}"><span>${esc(label)}</span>${count ? `<small>${num(count)}</small>` : ''}</button>`;
  const both = (k) => (k === 'types' && app.filter.types?.length > 1 ? L`<label class="check"><input type="checkbox" id="f-all-types" ${app.filter.allTypes ? 'checked' : ''}><span>Only documents in all chosen categories</span></label>` : '');
  box.innerHTML = L`<div class="filters-head"><h2>Filters</h2><button class="link-btn" id="f-clear">Clear</button></div>
    ${FACETS.map(([k, kind, label]) => {
    const all = app.names[kind].filter((n) => n.count || (app.filter[k] || []).includes(n.id)).sort((a, b) => b.count - a.count).slice(0, 20);
    return all.length ? L`<div class="facet"><span class="facet-title">${esc(t(label))}</span><div class="chips">${all.map((n) => chip(k, n.id, n.name, n.count)).join('')}</div>${both(k)}</div>` : '';
  }).join('')}
    <div class="facet"><span class="facet-title">Document date</span><div class="date-row"><label class="field"><span>From</span><input type="date" data-date="from" value="${esc(app.filter.from)}"></label><label class="field"><span>Until</span><input type="date" data-date="to" value="${esc(app.filter.to)}"></label></div></div>
    <div class="facet"><span class="facet-title">Status</span><div class="chips">${Object.entries(IS).filter(([k]) => k !== 'unfiled' || !app.inFolder()).map(([k, l]) => chip('is', k, t(l))).join('')}</div></div>
    <p class="muted small" style="line-height:1.6;margin:0">You can also type: <b>"exact words"</b>, <b>-without</b>, <b>from:telekom</b>, <b>type:invoice</b>, <b>tag:car</b>, <b>after:2024-03</b>, <b>before:2025</b>, <b>amount:&gt;100</b></p>`;
  box.scrollTop = y;
}

let sugs = [];
let sugAt = -1;
function suggest() {
  const q = input.value.trim().toLowerCase();
  const box = $('#suggest');
  sugs = [];
  if (q.length >= 2 && !/[:"]/.test(q)) {
    for (const [k, kind, label] of FACETS) for (const n of app.names[kind]) if (n.count && n.name.toLowerCase().includes(q)) sugs.push({ k, id: n.id, name: n.name, label, icon: { type: 'grid', correspondent: 'building', tag: 'tag' }[kind] });
    for (const f of app.folders) if (f.name.toLowerCase().includes(q)) sugs.push({ k: 'folderId', id: f.id, name: f.name, label: 'Folder', icon: 'folder' });
    sugs = sugs.sort((a, b) => b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)).slice(0, 7);
  }
  sugAt = -1;
  box.hidden = !sugs.length;
  box.innerHTML = sugs.map((s, i) => L`<button class="sug" role="option" data-i="${i}"><span class="sw">${icon(s.icon, 16)}</span><span class="t"><b>${esc(s.name)}</b><span>${esc(t(s.label))}</span></span></button>`).join('');
}
function takeSuggestion(i) {
  const s = sugs[i];
  input.value = '';
  app.searchText = '';
  $('#suggest').hidden = true;
  setFilter(s.k, s.id);
}
const runSearch = debounce(() => {
  if (input.value.trim() === app.searchText) return;
  app.searchText = input.value.trim();
  if (!LISTS[app.route]) {
    app.route = 'all';
    markNav();
  }
  show();
}, 180);
/** Plain words of the search, for highlighting inside a document. */
app.searchWords = () => [...app.searchText.replace(/-\S+|\b[a-z]+:("[^"]*"|\S+)/gi, ' ').toLowerCase().matchAll(/"([^"]+)"|[\p{L}\p{N}]{2,}/gu)].map((m) => m[1] || m[0]);

// ---------- documents ----------
app.openDoc = async (id, order = null) => {
  if (order) app.order = order;
  else if (!app.order.includes(id)) app.order = [id];
  // Visible first: the pages are drawn to fit the space they get.
  for (const s of ['#toolbar', '#selbar', '#view-list', '#view-page', '#filters']) $(s).hidden = true;
  $('#view-doc').hidden = false;
  app.opening = true;
  const ok = await attempt(async () => (await view.open(id), true));
  app.opening = false;
  if (!ok && !view.isOpen) app.close();
};
app.close = () => {
  app.opening = false;
  view.close();
  $('#view-doc').hidden = true;
  $('#toolbar').hidden = false;
  app.order = [];
  show({ keep: true });
  list.select([...list.sel]);
};
app.position = (id) => ({ i: app.order.indexOf(id), n: app.order.length });
/** Opens the next or previous document. Returns whether there was one. */
app.step = (dir) => {
  const id = app.order[app.order.indexOf(view.doc?.id) + dir];
  if (!id || !view.isOpen) return false;
  app.openDoc(id);
  return true;
};
app.afterChange = () => {}; // the main process announces changes; the list reloads then

app.trash = async (ids) => {
  const r = await attempt(() => call('docs:trash', ids));
  if (!r) return;
  if (view.isOpen && r.deleted) app.step(1) || app.close();
  list.select([]);
  if (r.protected) toast(t('Protected, cannot be deleted yet: {n}', { n: plural(r.protected, 'document') }), { long: true });
  else toast(t('Moved to trash: {n}', { n: plural(r.deleted, 'document') }), { action: 'Undo', run: () => call('docs:restore', ids) });
};
app.exportDocs = async (ids) => {
  const n = await attempt(() => call('export:docs', ids));
  if (n) toast(t('Exported: {n}. The copies are not encrypted.', { n: plural(n, 'document') }), { long: true });
};

/** Dialog to choose one other document. */
app.pickDoc = (title, except) => dialog({
  title, wide: true, ok: 'Link',
  body: '<label class="field"><span>Search</span><input autocomplete="off"></label><div class="scroll-list" role="listbox"></div>',
  setup: (d) => {
    const run = debounce(async () => {
      const r = await call('docs:list', { text: $('input', d).value, sort: 'added' }).catch(() => ({ rows: [] }));
      const box = $('.scroll-list', d);
      if (box) box.innerHTML = r.rows.filter((x) => x.id !== except).slice(0, 50).map((x) => L`<label class="row"><input type="radio" name="pick" value="${x.id}"><span class="t"><b>${esc(x.title)}</b><span>${esc(docSub(x))}</span></span></label>`).join('') || '<p class="muted" style="padding:14px;margin:0">Nothing found.</p>';
    }, 120);
    $('input', d).oninput = run;
    run();
  },
  read: (d) => {
    const x = $('input[name=pick]:checked', d);
    if (!x) throw new Error('Please choose a document.');
    return Number(x.value);
  },
});

// ---------- selection ----------
function drawSelbar(ids) {
  const bar = $('#selbar');
  bar.hidden = !ids.length || view?.isOpen || !LISTS[app.route];
  if (bar.hidden) return;
  const b = (a, ic, label) => L`<button class="btn-ghost" data-sel="${a}" title="${esc(t(label))}">${icon(ic, 16)}${esc(t(label))}</button>`;
  bar.innerHTML = L`<strong>${num(ids.length)} selected</strong>${app.route === 'trash' ? b('restore', 'undo', 'Restore') + b('purge', 'trash', 'Delete for good')
    : b('file', 'check', 'File it') + (app.inFolder() ? b('category', 'folder', 'Category') : b('folder', 'folder', 'Folder')) + b('tag', 'tag', 'Tag') + b('edit', 'pencil', 'Edit') + (ids.length > 1 ? b('combine', 'merge', 'Combine') : '') + b('export', 'download', 'Export') + b('trash', 'trash', 'Delete')}<button class="btn-ghost icon-btn" data-sel="clear" aria-label="Clear selection">${icon('x', 16)}</button>`;
}
const bulk = async (ids, patch, msg) => {
  if (await attempt(async () => (await call('docs:update', ids, patch), true))) toast(msg);
};
const selActions = {
  clear: () => list.select([]),
  file: (ids) => bulk(ids, { inbox: false }, t('Filed: {n}', { n: plural(ids.length, 'document') })),
  async folder(ids) {
    const r = await dialog({ title: 'Put in folder', body: L`<label class="field"><span>Folder</span><select><option value="">No folder</option>${app.folderOptions()}</select></label>`, ok: 'Move', read: (d) => ({ id: Number($('select', d).value) || null }) });
    if (r) bulk(ids, { folderId: r.id }, 'Moved');
  },
  async category(ids) {
    const name = await ask({ title: 'Set category', label: 'Category', suggestions: app.names.type.map((n) => n.name), ok: 'Set', hint: 'The files move to the folder of this category.' });
    if (name) bulk(ids, { type: name }, 'Saved');
  },
  async addCategory(ids) {
    const name = await ask({ title: 'Add category', label: 'Category', suggestions: app.names.type.map((n) => n.name), ok: 'Add' });
    if (name) bulk(ids, { addTypes: [name] }, 'Category added');
  },
  async tag(ids) {
    const name = await ask({ title: 'Add tag', label: 'Tag', suggestions: app.names.tag.map((n) => n.name), ok: 'Add' });
    if (name) bulk(ids, { addTags: [name] }, 'Tag added');
  },
  async edit(ids) {
    const opts = (k) => `<datalist id="b-${k}">${app.names[k].map((n) => `<option value="${esc(n.name)}"></option>`).join('')}</datalist>`;
    const r = await dialog({
      title: t('Edit {n}', { n: plural(ids.length, 'document') }),
      body: L`<p class="muted small">Empty fields stay as they are.</p><label class="field"><span>Correspondent</span><input id="b-c" list="b-correspondent"></label><label class="field"><span>Category</span><input id="b-t" list="b-type"></label>
        <div class="two"><label class="field"><span>Document date</span><input type="date" id="b-d"></label><label class="field"><span>Due date</span><input type="date" id="b-due"></label></div>
        <label class="field"><span>Due dates</span><select id="b-done"><option value="">Leave as they are</option><option value="1">Mark as done</option></select></label>${opts('correspondent')}${opts('type')}`,
      read: (d) => Object.fromEntries([['correspondent', $('#b-c', d).value.trim()], ['type', $('#b-t', d).value.trim()], ['docDate', $('#b-d', d).value], ['dueDate', $('#b-due', d).value], ['dueDone', $('#b-done', d).value ? true : '']].filter(([, x]) => x !== '')),
    });
    if (r && Object.keys(r).length) bulk(ids, r, 'Saved');
  },
  async combine(ids) {
    const inOrder = list.rows.filter((r) => list.sel.has(r.id));
    const r = await dialog({
      title: 'Combine into one PDF', wide: true, ok: 'Combine',
      body: L`<label class="field"><span>Title of the new document</span><input maxlength="200" value="${esc(inOrder[0].title)}"></label><p class="muted small">Order (move with the arrows). The original documents stay.</p><div class="scroll-list" id="c-list">${inOrder.map((x) => L`<div class="row" data-id="${x.id}"><span class="t"><b>${esc(x.title)}</b></span><button type="button" class="btn-ghost icon-btn" data-up aria-label="Move up">↑</button></div>`).join('')}</div>`,
      setup: (d) => ($('#c-list', d).onclick = (e) => {
        const row = e.target.closest('[data-up]')?.closest('.row');
        if (row?.previousElementSibling) row.previousElementSibling.before(row);
      }),
      read: async (d) => {
        const title = $('input', d).value.trim();
        if (!title) throw new Error('Please enter a title.');
        return call('docs:combine', $$('[data-id]', d).map((x) => Number(x.dataset.id)), title);
      },
    });
    if (r?.id) app.openDoc(r.id);
    else if (r?.duplicate) toast('This combination already exists.');
  },
  export: (ids) => app.exportDocs(ids),
  trash: (ids) => app.trash(ids),
  async restore(ids) {
    await attempt(() => call('docs:restore', ids));
    toast('Restored');
  },
  purge: (ids) => attempt(() => call('docs:purge', ids)),
};

// ---------- adding documents ----------
const folderNow = () => (app.route === 'all' && !view.isOpen ? app.filter.folderId || null : null);
/** The free version is full. Nothing happened to the files that were not added. */
async function full({ left, added = [] }) {
  const p = await call('plus:get');
  const ok = await dialog({
    title: 'Your free documents are used up', ok: 'See BoniDMS Plus', cancel: 'Not now',
    body: L`${added.length ? L`<p>${esc(t('Added: {n}', { n: num(added.length) }))}</p>` : ''}<p>${esc(t('Not added: {n}. The files are still where they were.', { n: num(left) }))}</p>
      <p class="muted">${esc(t('The free version takes {max} documents. Everything in BoniDMS stays yours: opening, searching, exporting and backups always work. With BoniDMS Plus there is no limit. Paid once, no subscription.', { max: num(p.free.documents) }))}</p>
      <p class="muted">If you already have a key, enter it in Settings.</p>`,
  });
  if (ok) call('plus:site');
}
/** After the button in the e-mail: says what came of the key. */
async function linkedKey() {
  const r = await call('key:linked');
  if (!r) return;
  if (r.status === 'other') toast(t('This key is for {apps}, not for BoniDMS.', { apps: r.apps.join(', ') }), { long: true });
  else if (r.status !== 'ok') toast('The key in this link is not valid. Copy the whole key from the e-mail into Settings.', { long: true });
  else toast(r.kind === 'free' ? 'Your key is active. BoniDMS stays free for you for life.' : 'Your key is active. Thank you!', { long: true });
  if (ready && app.route === 'settings') app.go('settings');
}
async function report(promise) {
  const r = await attempt(() => promise);
  if (!r) return;
  if (r.left) return void full(r);
  if (r.id) return void toast('Added');
  if (r.duplicate) return void toast(t('Already stored as “{name}”.', { name: r.duplicate.title }), { long: true });
  const parts = [['Added: {n}', r.added], ['Already there: {n}', r.duplicates], ['Skipped: {n}', r.skipped]].filter(([, l]) => l.length).map(([s, l]) => t(s, { n: num(l.length) }));
  const details = () => dialog({ title: 'Import result', wide: true, ok: 'Close', cancel: null, body: L`<div class="scroll-list">${[...r.skipped.map((s) => [s.name, t(s.reason)]), ...r.duplicates.map((d) => [d.name, t(d.inTrash ? 'already in the trash as “{name}”' : 'already stored as “{name}”', { name: d.title })])].slice(0, 500).map(([n, w]) => L`<div class="row"><span class="t"><b>${esc(n)}</b><span>${esc(w)}</span></span></div>`).join('')}</div>` });
  toast(parts.join(', ') || 'Nothing to add', r.skipped.length || r.duplicates.length ? { action: 'Details', run: details } : {});
}
app.importPick = async (what) => {
  let keepFolders = false;
  if (what === 'folder') {
    const r = await dialog({ title: 'Import a folder', body: L`<p class="muted">All documents in the folder and its subfolders are added.</p><p class="muted">${esc(t(app.config.importMode === 'move' ? 'The originals go to the Recycle Bin once BoniDMS has stored them.' : 'The originals stay where they are.'))}</p><label class="check" ${app.inFolder() ? 'hidden' : ''}><input type="checkbox" ${app.inFolder() ? '' : 'checked'}><span>Create the same folders in BoniDMS</span></label>`, ok: 'Choose folder…', read: (d) => ({ keep: $('input', d).checked }) });
    if (!r) return;
    keepFolders = r.keep;
  }
  report(call('import:pick', what, { folderId: folderNow(), keepFolders }));
};
const addMenu = (el) => showMenu(el, [
  { label: 'Files…', icon: 'file', sub: 'Ctrl O', run: () => app.importPick('files') },
  { label: 'A whole folder…', icon: 'folder', run: () => app.importPick('folder') },
  { label: 'From the clipboard', icon: 'copy', sub: 'Ctrl V', run: () => paste() },
  'sep',
  { label: 'Watch a folder (scanner)…', icon: 'eye', run: () => app.go('settings') },
]);
const paste = () => report(call('import:clipboard').then((r) => r || { added: [], duplicates: [], skipped: [] }));

function setupDrop() {
  const hint = $('#drop-hint');
  let depth = 0;
  const files = (e) => ready && e.dataTransfer?.types.includes('Files');
  window.addEventListener('dragenter', (e) => files(e) && (depth++, (hint.hidden = false)));
  window.addEventListener('dragleave', (e) => files(e) && --depth <= 0 && ((depth = 0), (hint.hidden = true)));
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    hint.hidden = true;
    depth = 0;
    if (!files(e)) return;
    const paths = [...e.dataTransfer.files].map(pathForFile).filter(Boolean);
    if (paths.length) report(call('import:paths', paths, { folderId: folderNow(), keepFolders: !app.inFolder() }));
  });
  // Documents dragged from the list onto a folder.
  const nav = $('#nav-folders');
  const target = (e) => (e.dataTransfer.types.includes('application/x-docubot') ? e.target.closest('[data-folder],[data-type]') : null);
  nav.addEventListener('dragover', (e) => {
    $$('.over', nav).forEach((x) => x.classList.remove('over'));
    target(e)?.classList.add('over');
  });
  nav.addEventListener('dragleave', () => $$('.over', nav).forEach((x) => x.classList.remove('over')));
  nav.addEventListener('drop', (e) => {
    const to = target(e);
    $$('.over', nav).forEach((x) => x.classList.remove('over'));
    if (!to || !list.sel.size) return;
    const type = app.names.type.find((n) => n.id === Number(to.dataset.type));
    const patch = type ? { type: type.name } : { folderId: Number(to.dataset.folder) };
    bulk([...list.sel], patch, t('Moved to {name}', { name: type?.name || app.folderName(patch.folderId) })).then(() => list.select([]));
  });
}

// ---------- folders menu ----------
async function newFolder(parentId = null) {
  const name = await ask({ title: parentId ? t('New folder in “{name}”', { name: app.folderName(parentId) }) : 'New folder', label: 'Name', ok: 'Create' });
  if (name) await attempt(() => call('folders:add', name, parentId));
}
function folderMenu(id, at) {
  const f = app.folders.find((x) => x.id === id);
  showMenu(at, [
    { label: 'New subfolder…', icon: 'plus', run: () => newFolder(id) },
    { label: 'Rename…', icon: 'pencil', run: async () => {
      const name = await ask({ title: 'Rename folder', label: 'Name', value: f.name });
      if (name) await attempt(() => call('folders:rename', id, name));
    } },
    { label: 'Move to…', icon: 'folder', run: async () => {
      const r = await dialog({ title: t('Move “{name}”', { name: f.name }), body: L`<label class="field"><span>Into</span><select><option value="">Top level</option>${app.folderOptions(f.parentId)}</select></label>`, ok: 'Move', read: async (d) => (await call('folders:move', id, Number($('select', d).value) || null), true) });
      if (r) toast('Moved');
    } },
    'sep',
    { label: 'Delete folder', icon: 'trash', danger: true, run: async () => {
      if (!(await confirmBox(t('Delete the folder “{name}”?', { name: f.name }), 'Its subfolders are deleted too. The documents stay and can be found under All documents.', 'Delete folder'))) return;
      await attempt(() => call('folders:remove', id));
      if (app.filter.folderId === id) app.go('all');
    } },
  ]);
}

// ---------- start ----------
function wire() {
  $('.sidebar').addEventListener('click', (e) => {
    const fold = e.target.closest('[data-fold]');
    if (fold) {
      const id = Number(fold.dataset.fold);
      if (!closed.delete(id)) closed.add(id);
      return drawFolders();
    }
    const b = e.target.closest('button');
    if (!b) return undefined;
    if (b.id === 'nav-import') return addMenu(b);
    if (b.id === 'nav-add-folder') return newFolder();
    if (b.id === 'nav-add-type') return pages.addName(app, 'types');
    if (b.id === 'nav-lock') return lock();
    if (b.dataset.type) return app.go('all', { types: [Number(b.dataset.type)] });
    if (b.dataset.folder) return app.go('all', { folderId: Number(b.dataset.folder) });
    if (b.dataset.search) return app.go('all', { ...app.searches.find((s) => s.id === Number(b.dataset.search)).filter });
    if (b.dataset.route) return app.go(b.dataset.route);
    return undefined;
  });
  $('.sidebar').addEventListener('contextmenu', (e) => {
    const b = e.target.closest('[data-folder],[data-search],[data-type]');
    if (!b) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    if (b.dataset.type) return void pages.nameMenu(app, 'types', app.names.type.find((n) => n.id === Number(b.dataset.type)), at);
    if (b.dataset.folder) folderMenu(Number(b.dataset.folder), at);
    else showMenu(at, [{ label: 'Remove saved search', icon: 'trash', danger: true, run: () => attempt(() => call('searches:remove', Number(b.dataset.search))) }]);
  });

  input.addEventListener('input', () => {
    suggest();
    runSearch();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!sugs.length) return;
      e.preventDefault();
      sugAt = (sugAt + (e.key === 'ArrowDown' ? 1 : -1) + sugs.length) % sugs.length;
      $$('.sug').forEach((x, i) => x.classList.toggle('active', i === sugAt));
    } else if (e.key === 'Enter') {
      if (sugAt >= 0) takeSuggestion(sugAt);
      $('#suggest').hidden = true;
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (!$('#suggest').hidden) $('#suggest').hidden = true;
      else {
        input.value = '';
        runSearch();
        input.blur();
      }
    } else if (e.key === 'Backspace' && !input.value) $('#tokens').lastElementChild?.querySelector('button').click();
  });
  input.addEventListener('blur', () => setTimeout(() => ($('#suggest').hidden = true), 150));
  $('#suggest').addEventListener('mousedown', (e) => {
    const b = e.target.closest('[data-i]');
    if (b) takeSuggestion(Number(b.dataset.i));
  });
  const chipClick = (e) => {
    const b = e.target.closest('[data-key]');
    if (!b) return;
    const { key, val } = b.dataset;
    setFilter(key, key === 'is' ? val : ['folderId', 'from', 'to'].includes(key) ? null : Number(val));
  };
  $('#tokens').addEventListener('click', chipClick);
  $('#filters').addEventListener('click', (e) => {
    if (e.target.id === 'f-clear') {
      app.filter = {};
      drawTokens();
      markNav();
      show();
    } else chipClick(e);
  });
  $('#filters').addEventListener('change', (e) => e.target.id === 'f-all-types' && setFilter('allTypes', e.target.checked));
  $('#filters').addEventListener('change', (e) => e.target.dataset.date && setFilter(e.target.dataset.date, e.target.value || null));
  $('#btn-filters').addEventListener('click', (e) => {
    const b = e.currentTarget;
    const on2 = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on2));
    if (on2) drawFilters();
    if (on2 && !LISTS[app.route]) app.go('all');
    else show({ keep: true });
  });
  const layout = (l) => $$('#seg-size button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.size === l)));
  layout(app.config.layout);
  $('#seg-size').addEventListener('click', (e) => {
    const l = e.target.closest('[data-size]')?.dataset.size;
    if (!l) return;
    layout(l);
    list.setLayout(l);
    call('settings:set', { layout: l });
  });
  // A click on a column title sorts by it, like the list of sort orders does.
  $('#list-cols').addEventListener('click', (e) => {
    const by = e.target.closest('[data-sort]')?.dataset.sort;
    if (!by) return;
    $('#sort').value = by;
    $('#sort').dispatchEvent(new Event('change', { bubbles: true }));
  });
  $('#list-tools').addEventListener('change', (e) => {
    if (e.target.id !== 'sort') return;
    app.filter.sort = e.target.value;
    if (app.route === 'all') {
      app.config.sort = e.target.value;
      call('settings:set', { sort: e.target.value });
    }
    show();
  });
  $('#list-tools').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (b?.id === 'empty-trash') attempt(() => call('docs:emptyTrash'));
    else if (b?.id === 'save-search') {
      const name = await ask({ title: 'Save this search', label: 'Name', value: app.searchText });
      if (name && (await attempt(async () => (await call('searches:save', name, { ...currentFilter(), trash: false }), true)))) toast('Saved in the sidebar');
    }
  });
  $('#selbar').addEventListener('click', (e) => {
    const a = e.target.closest('[data-sel]')?.dataset.sel;
    if (a) selActions[a]([...list.sel]);
  });

  document.addEventListener('keydown', keys);
  document.addEventListener('paste', (e) => {
    if (!ready || e.target.closest('input,textarea') || $('#dlg').open) return;
    const paths = [...(e.clipboardData?.files || [])].map(pathForFile).filter(Boolean);
    if (paths.length) report(call('import:paths', paths, { folderId: folderNow(), keepFolders: !app.inFolder() }));
    else paste();
  });
  setupDrop();

  on('changed', reload);
  on('full', (n) => toast(t('New files are waiting in your watched folders: {n}. The free version is full; the files stay where they are.', { n: num(n) }), { action: 'Details', run: () => app.go('settings') }));
  on('progress', (p) => work(p && { title: 'Reading documents…', count: p.left > 1 ? t('{n} left', { n: num(p.left) }) : '', sub: p.title, part: p.pages ? p.page / p.pages : null }));
  on('import', (p) => work(p.done < p.total ? { title: 'Adding documents…', count: `${num(p.done)} / ${num(p.total)}`, sub: '', part: p.done / p.total } : null));
  on('backup', (p) => work(p && { title: 'Working on your documents…', count: `${num(p.done)} / ${num(p.total)}`, sub: 'Please keep BoniDMS open', part: p.total ? p.done / p.total : null }));
  on('external', async (p) => {
    if (!p.title) return;
    if (await confirmBox('Save your changes?', t('“{name}” was changed in another program. Save it as a new version? The old one is kept.', { name: p.title }), 'Save new version', false)) (await attempt(() => call('external:save', p.token))) && toast('New version saved');
  });
}
function work(w) {
  $('#work-card').hidden = !w;
  if (!w) return;
  $('#work-title').textContent = t(w.title);
  $('#work-count').textContent = w.count;
  $('#work-sub').textContent = t(w.sub);
  $('#work-bar').parentElement.classList.toggle('indeterminate', w.part === null);
  $('#work-bar').style.width = `${(w.part || 0) * 100}%`;
}
/** Without protection there is nothing to lock. */
app.showLock = () => ($('#nav-lock').hidden = app.config.protection === 'none');
async function lock() {
  if (app.config.protection === 'none') return;
  if (view.isOpen) await view.flush();
  call('vault:lock').catch(() => {});
}

function keys(e) {
  if (!ready || $('#dlg').open || document.querySelector('.menu')) return;
  const typing = e.target.closest?.('input,textarea,select');
  const k = e.key.toLowerCase();
  const used = () => e.preventDefault();
  if (e.key === 'F1') return used(), void app.go('help');
  if (e.ctrlKey && k === 'l') return used(), void lock();
  if (e.ctrlKey && k === 'o') return used(), void app.importPick('files');
  if (e.ctrlKey && k === 'k') {
    used();
    if (view.isOpen) app.close();
    return void input.select();
  }
  if (view.isOpen) {
    if (e.key === 'Escape') return typing ? e.target.blur() : void app.close();
    if (e.altKey && e.key === 'ArrowLeft') return used(), void app.step(-1);
    if (e.altKey && e.key === 'ArrowRight') return used(), void app.step(1);
    if (e.ctrlKey && k === 'p') return used(), void view.act('print');
    if (e.ctrlKey && (k === '+' || k === '=')) return used(), void view.setZoom(1);
    if (e.ctrlKey && k === '-') return used(), void view.setZoom(-1);
    if (typing || e.ctrlKey || e.altKey) return undefined;
    if (k === 'f') return void view.act('fav');
    if (e.key === 'Delete' && !view.doc.deletedAt) return void app.trash([view.doc.id]);
    return undefined;
  }
  if (!LISTS[app.route] || typing) return undefined;
  if (e.ctrlKey && k === 'a') return used(), void list.selectAll();
  if (e.key === 'Escape') return void list.select([]);
  if (e.key === 'Delete' && list.sel.size) return void selActions[app.route === 'trash' ? 'purge' : 'trash']([...list.sel]);
  if (!e.ctrlKey && !e.altKey && !e.target.closest('button') && list.key(e)) used();
  return undefined;
}

async function opened() {
  const [state, conf] = await Promise.all([call('vault:state'), call('settings:get')]);
  app.config = { ...state, ...conf };
  document.documentElement.dataset.theme = conf.theme;
  app.showLock();
  view = new DocView(app);
  list = new DocList({
    onOpen: (i) => app.openDoc(list.rows[i].id, list.rows.map((r) => r.id)),
    onSelect: drawSelbar,
    folder: (r) => (app.inFolder() ? '' : app.folderPath(r.folderId)),
    onMenu: (at) => {
      const ids = [...list.sel];
      const item = (a, label, ic, extra = {}) => ({ label, icon: ic, run: () => selActions[a](ids), ...extra });
      showMenu(at, app.route === 'trash' ? [item('restore', 'Restore', 'undo'), item('purge', 'Delete for good', 'trash', { danger: true })] : [
        ...(ids.length === 1 ? [{ label: 'Open', icon: 'file', run: () => app.openDoc(ids[0], list.rows.map((r) => r.id)) }, { label: 'Open in app', icon: 'external', run: () => attempt(() => call('docs:openExternal', ids[0], null)) }, 'sep'] : []),
        item('file', 'File it', 'check'), app.inFolder() ? item('category', 'Set category…', 'folder') : item('folder', 'Put in folder…', 'folder'), item('addCategory', 'Add category…', 'grid'), item('tag', 'Add tag…', 'tag'), item('edit', 'Edit…', 'pencil'),
        { label: 'Favorite', icon: 'star', run: () => bulk(ids, { fav: true }, 'Marked as favorite') },
        item('export', 'Export…', 'download'), 'sep', item('trash', 'Move to trash', 'trash', { danger: true }),
      ]);
    },
  });
  list.layout = conf.layout;
  await app.refreshNames();
  wire();
  ready = true;
  await counts();
  await app.go('home');
  if (!state.programOk) toast('Some program files were changed. Please reinstall BoniDMS from a trusted download (Settings → Check the program).', { long: true });
}

translatePage(document.body);
$('#brand-mark').innerHTML = icon('logo', 20);
fillIcons();
on('key', () => attempt(linkedKey));
openGate(() => attempt(async () => {
  await opened();
  await linkedKey();
}));
