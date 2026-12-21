// Overview, correspondents/types/tags, amounts, rules, activity.
import { $, $$, ask, attempt, call, confirmBox, dialog, docSub, esc, fillIcons, formatBytes, formatDay, formatTime, isLate, money, num, plural, toast, today } from './util.js';
import { icon } from './icons.js';
import { showMenu } from './menu.js';

const page = $('#view-page');
const ACTIONS = {
  'doc.added': 'Added', 'doc.version': 'New version', 'doc.versionRestored': 'Version restored', 'doc.trashed': 'Moved to trash', 'doc.restored': 'Restored from trash', 'doc.purged': 'Deleted for good',
  'doc.exported': 'Exported', 'doc.printed': 'Printed', 'doc.opened': 'Opened', 'vault.created': 'Vault created', 'vault.unlocked': 'Unlocked', 'vault.locked': 'Locked', 'vault.passwordChanged': 'Password changed',
  'vault.passwordReset': 'Password reset with recovery key', 'vault.recoveryRenewed': 'New recovery key', 'vault.helloOn': 'Windows Hello turned on', 'vault.helloOff': 'Windows Hello turned off', 'vault.exported': 'Everything exported', 'vault.backup': 'Backup', 'vault.restored': 'Backup restored', 'vault.checked': 'Vault checked',
  'watch.added': 'Watched folder added', 'list.exported': 'List exported', 'settings.security': 'Security setting changed',
};
export const actionName = (a) => ACTIONS[a] || a;
const head = (title, sub = '', acts = '') => `<div class="page-head"><h1>${esc(title)}</h1>${sub ? `<span class="muted small">${esc(sub)}</span>` : ''}<div class="acts">${acts}</div></div>`;
const render = (html) => {
  page.innerHTML = html;
  fillIcons(page);
};
const docRow = (d, right = '') => `<button class="row" data-doc="${d.id}">${icon('file', 18)}<span class="t"><b>${esc(d.title)}</b>${docSub(d) ? `<span>${esc(docSub(d))}</span>` : ''}</span>${right}</button>`;

export async function home(app) {
  const [s, recent, due] = await Promise.all([call('stats'), call('docs:list', { sort: 'added' }), call('docs:list', { is: ['due'], sort: 'due' })]);
  const soon = today(app.config.soonDays);
  const dueSoon = due.rows.filter((d) => d.dueDate <= soon).slice(0, 8);
  const b = s.lastBackup;
  const old = !b || Date.now() - Date.parse(b.at) > 8 * 864e5;
  if (!s.docs) {
    render(`<div class="empty"><div class="big">${icon('inbox', 32)}</div><h2>Add your first documents</h2>
      <p>Drop files or folders anywhere in this window. BoniDMS encrypts them, reads their text (also from scans), and fills in date, sender and amount.</p>
      <button class="btn-primary" data-import="files">${icon('plus', 16)}Choose files…</button><button class="link-btn" data-route="settings">Or watch your scanner’s folder</button></div>`);
  } else {
    render(`${head('Overview')}
      <div class="tiles">
        <button class="stat" data-route="inbox"><b>${num(s.inbox)}</b><span>to review in the inbox</span></button>
        <button class="stat${s.overdue ? ' alert' : ''}" data-route="due"><b>${num(s.due)}</b><span>due soon${s.overdue ? `, ${num(s.overdue)} overdue` : ''}</span></button>
        <button class="stat" data-route="all"><b>${num(s.docs)}</b><span>documents, ${esc(formatBytes(s.bytes))} encrypted</span></button>
        <button class="stat${old ? ' alert' : ''}" data-route="settings"><b>${b ? esc(formatDay(b.at.slice(0, 10))) : 'None'}</b><span>last backup</span></button>
      </div>
      ${dueSoon.length ? `<h2 class="section-title">Due dates</h2><div class="rows">${dueSoon.map((d) => `<div class="row link">${icon('bell', 18)}<button class="open" data-doc="${d.id}"><span class="t"><b>${esc(d.title)}</b><span>${esc(docSub(d))}</span></span></button><span class="num">${esc(money(d.amount, d.currency))}</span><span class="due${isLate(d) ? ' late' : ''}">${esc(formatDay(d.dueDate))}</span><button class="btn-outline btn-sm" data-done="${d.id}">Done</button></div>`).join('')}</div>` : ''}
      <h2 class="section-title">Added recently</h2><div class="rows">${recent.rows.slice(0, 8).map((d) => docRow(d, `<span class="num muted">${esc(money(d.amount, d.currency))}</span>`)).join('')}</div>`);
  }
  page.onclick = async (e) => {
    const b2 = e.target.closest('button');
    if (b2?.dataset.doc) app.openDoc(Number(b2.dataset.doc), b2.closest('.rows') ? $$('[data-doc]', b2.closest('.rows')).map((x) => Number(x.dataset.doc)) : null);
    else if (b2?.dataset.route) app.go(b2.dataset.route);
    else if (b2?.dataset.import) app.importPick(b2.dataset.import);
    else if (b2?.dataset.done) {
      const ids = [Number(b2.dataset.done)];
      await attempt(() => call('docs:update', ids, { dueDone: true }));
      toast('Done', { action: 'Undo', run: () => call('docs:update', ids, { dueDone: false }) });
    }
  };
}

const KINDS = {
  correspondents: { kind: 'correspondent', title: 'Correspondents', one: 'correspondent', icon: 'building', filter: 'correspondents', none: 'People, companies and authorities your documents come from appear here.' },
  types: { kind: 'type', title: 'Types', one: 'type', icon: 'grid', filter: 'types', none: '' },
  tags: { kind: 'tag', title: 'Tags', one: 'tag', icon: 'tag', filter: 'tags', none: 'Tags you add to documents appear here.' },
};
export async function names(app, route) {
  const k = KINDS[route];
  const list = await call('names:list', k.kind);
  render(`${head(k.title, plural(list.length, k.one), `<button class="btn-outline" data-add>${icon('plus', 16)}New ${k.one}</button>`)}
    ${list.length ? `<div class="rows">${list.map((n) => `<div class="row link" data-id="${n.id}">${icon(k.icon, 18)}<button class="open"><span class="t"><b>${esc(n.name)}</b>${n.words ? `<span>${esc(n.words.length ? `Recognised by: ${n.words.join(', ')}` : 'Not recognised automatically')}</span>` : ''}</span></button>
      <span class="muted small num">${plural(n.count, 'document')}</span><button class="btn-ghost icon-btn" data-more aria-label="More for ${esc(n.name)}">${icon('more')}</button></div>`).join('')}</div>` : `<div class="empty"><div class="big">${icon(k.icon, 32)}</div><p>${esc(k.none)}</p></div>`}`);
  const again = async () => {
    await app.refreshNames();
    names(app, route);
  };
  page.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.add !== undefined) {
      const name = await ask({ title: `New ${k.one}`, label: 'Name' });
      if (name && (await attempt(async () => (await call('names:add', k.kind, name), true)))) again();
      return;
    }
    const n = list.find((x) => x.id === Number(b.closest('[data-id]')?.dataset.id));
    if (!n) return;
    if (b.dataset.more === undefined) return void app.go('all', { [k.filter]: [n.id] });
    showMenu(b, [
      { label: 'Rename or merge…', icon: 'pencil', run: async () => {
        const name = await ask({ title: `Rename “${n.name}”`, label: 'Name', value: n.name, suggestions: list.map((x) => x.name), hint: 'Choose a name that exists already to merge the two.' });
        if (name && name !== n.name && (await attempt(async () => (await call('names:rename', k.kind, n.id, name), true)))) again();
      } },
      ...(n.words ? [{ label: 'Recognition words…', icon: 'sparkle', run: async () => {
        const r = await dialog({ title: `Recognise “${n.name}”`, body: `<label class="field"><span>New documents that contain these words get this type. One word or phrase per line.</span><textarea rows="8" style="min-height:160px">${esc(n.words.join('\n'))}</textarea></label>`, read: (d) => $('textarea', d).value.split('\n').map((x) => x.trim()).filter(Boolean) });
        if (r && (await attempt(async () => (await call('types:words', n.id, r), true)))) again();
      } }] : []),
      'sep',
      { label: 'Delete', icon: 'trash', danger: true, run: async () => {
        if (n.count && !(await confirmBox(`Delete “${n.name}”?`, `${plural(n.count, 'document')} will lose this ${k.one}. The documents stay.`, 'Delete'))) return;
        if (await attempt(async () => (await call('names:remove', k.kind, n.id), true))) again();
      } },
    ], { align: 'right' });
  };
}

export async function reports(app, by = 'year') {
  const list = await call('report', by, {});
  const max = {};
  for (const r of list) max[r.currency] = Math.max(max[r.currency] || 0, Math.abs(r.amount));
  render(`${head('Amounts', 'All documents with an amount', `<div class="seg">${[['year', 'By year'], ['correspondent', 'By correspondent'], ['type', 'By type']].map(([k, l]) => `<button data-by="${k}" aria-pressed="${k === by}">${l}</button>`).join('')}</div><button class="btn-outline" data-csv>${icon('download', 16)}Export list</button>`)}
    ${list.length ? `<div class="rows">${list.map((r, i) => `<button class="row" data-i="${i}"><span class="t"><b>${esc(r.label)}</b><span>${plural(r.count, 'document')}</span></span><span class="hbar"><div style="width:${max[r.currency] ? (Math.abs(r.amount) / max[r.currency]) * 100 : 0}%"></div></span><span class="num" style="width:130px;text-align:right">${esc(money(r.amount, r.currency || null))}</span></button>`).join('')}</div>` : `<div class="empty"><div class="big">${icon('chart', 32)}</div><p>Amounts found on invoices and receipts are added up here.</p></div>`}`);
  page.onclick = async (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.by) reports(app, b.dataset.by);
    else if (b?.dataset.csv !== undefined) (await attempt(() => call('export:csv', {}))) && toast('List saved');
    else if (b?.dataset.i) {
      const r = list[b.dataset.i];
      if (by === 'year') app.go('all', /^\d{4}$/.test(r.label) ? { from: `${r.label}-01-01`, to: `${r.label}-12-31` } : {});
      else {
        const n = app.names[by].find((x) => x.name === r.label);
        app.go('all', n ? { [`${by}s`]: [n.id] } : {});
      }
    }
  };
}

// ---------- rules ----------
const FIELDS = { text: 'Text', title: 'Title', correspondent: 'Correspondent', type: 'Type' };
const describe = (app, r) => {
  const when = r.when.map((c) => `${FIELDS[c.field]} ${c.op === 'not' ? 'does not contain' : 'contains'} “${c.value}”`).join(r.all ? ' and ' : ' or ');
  const then = [r.then.type && `type ${r.then.type}`, r.then.correspondent && `from ${r.then.correspondent}`, r.then.folderId && `folder ${app.folderName(r.then.folderId)}`, r.then.tags.length && `tags ${r.then.tags.join(', ')}`, r.then.file && 'file it'].filter(Boolean).join(', ');
  return `${when} → ${then || 'nothing yet'}`;
};
async function editRule(app, rule) {
  const r = rule || { name: '', enabled: true, all: true, when: [{ field: 'text', op: 'contains', value: '' }], then: { tags: [] } };
  const cond = (c) => `<div class="cond"><select>${Object.entries(FIELDS).map(([k, l]) => `<option value="${k}" ${k === c.field ? 'selected' : ''}>${l}</option>`).join('')}</select><select><option value="contains">contains</option><option value="not" ${c.op === 'not' ? 'selected' : ''}>does not contain</option></select><input maxlength="200" value="${esc(c.value)}"><button type="button" class="btn-ghost icon-btn" data-del aria-label="Remove condition">${icon('x', 16)}</button></div>`;
  const opts = (k) => app.names[k].map((n) => `<option value="${esc(n.name)}"></option>`).join('');
  return dialog({
    title: rule ? 'Edit rule' : 'New rule', wide: true,
    body: `<label class="field"><span>Name</span><input id="r-name" maxlength="80" value="${esc(r.name)}"></label>
      <label class="field"><span>When a document matches</span><select id="r-all"><option value="1">all of these conditions</option><option value="" ${r.all ? '' : 'selected'}>any of these conditions</option></select></label>
      <div id="r-conds" class="form">${r.when.map(cond).join('')}</div><button type="button" class="link-btn" id="r-add">Add condition</button>
      <div class="two"><label class="field"><span>Set type</span><input id="r-type" list="r-types" value="${esc(r.then.type)}"></label><label class="field"><span>Set correspondent</span><input id="r-corr" list="r-corrs" value="${esc(r.then.correspondent)}"></label></div>
      <div class="two"><label class="field"><span>Put in folder</span><select id="r-folder"><option value="">Leave as it is</option>${app.folderOptions(r.then.folderId)}</select></label><label class="field"><span>Add tags (separated by commas)</span><input id="r-tags" value="${esc(r.then.tags.join(', '))}"></label></div>
      <label class="check"><input type="checkbox" id="r-file" ${r.then.file ? 'checked' : ''}><span>File it without review (skip the inbox)</span></label>
      <datalist id="r-types">${opts('type')}</datalist><datalist id="r-corrs">${opts('correspondent')}</datalist>`,
    setup: (d) => {
      $('#r-add', d).onclick = () => {
        $('#r-conds', d).insertAdjacentHTML('beforeend', cond({ field: 'text', op: 'contains', value: '' }));
        $('#r-conds', d).lastElementChild.querySelector('input').focus();
      };
      $('#r-conds', d).onclick = (e) => e.target.closest('[data-del]') && $$('.cond', d).length > 1 && e.target.closest('.cond').remove();
    },
    read: async (d) => {
      const when = $$('.cond', d).map((c) => ({ field: c.children[0].value, op: c.children[1].value, value: $('input', c).value.trim() })).filter((c) => c.value);
      const name = $('#r-name', d).value.trim();
      if (!name) throw new Error('Please give the rule a name.');
      if (!when.length) throw new Error('Please enter at least one condition.');
      const then = { type: $('#r-type', d).value.trim() || null, correspondent: $('#r-corr', d).value.trim() || null, folderId: Number($('#r-folder', d).value) || null, tags: $('#r-tags', d).value.split(',').map((t) => t.trim()).filter(Boolean), file: $('#r-file', d).checked };
      await call('rules:save', { id: rule?.id ?? null, enabled: r.enabled, name, all: !!$('#r-all', d).value, when, then });
      return true;
    },
  });
}
export async function rules(app) {
  const list = await call('rules:list');
  render(`${head('Rules', 'Applied to every new document, from top to bottom', `${list.length ? `<button class="btn-outline" data-run>${icon('refresh', 16)}Apply to all documents</button>` : ''}<button class="btn-primary" data-new>${icon('plus', 16)}New rule</button>`)}
    ${list.length ? `<div class="rows">${list.map((r) => `<div class="row link" data-id="${r.id}"><button class="switch" role="switch" aria-checked="${r.enabled}" aria-label="Rule ${esc(r.name)} active"></button><button class="open" data-edit><span class="t"><b>${esc(r.name)}</b><span>${esc(describe(app, r))}</span></span></button><button class="btn-ghost icon-btn" data-del aria-label="Delete rule ${esc(r.name)}">${icon('trash')}</button></div>`).join('')}</div>` : `<div class="empty"><div class="big">${icon('rules', 32)}</div><h2>Let BoniDMS do the filing</h2><p>For example: when the text contains “Stadtwerke”, set the type to Invoice, put it in the folder Home and add the tag electricity.</p></div>`}`);
  page.onclick = async (e) => {
    const b = e.target.closest('button');
    const r = list.find((x) => x.id === Number(b?.closest('[data-id]')?.dataset.id));
    if (!b) return;
    if (b.dataset.new !== undefined) (await editRule(app)) && rules(app);
    else if (b.dataset.run !== undefined) {
      if (!(await confirmBox('Apply all rules now?', 'Rules change type, correspondent, folder and tags of every document they match, also of documents you filed by hand.', 'Apply', false))) return;
      const n = await attempt(() => call('docs:applyRules', null));
      if (n !== undefined) toast(`${plural(n, 'document')} matched`);
    } else if (!r) return;
    else if (b.dataset.edit !== undefined) (await editRule(app, r)) && rules(app);
    else if (b.dataset.del !== undefined) {
      if (!(await confirmBox(`Delete the rule “${r.name}”?`, 'Documents it already filed stay as they are.', 'Delete'))) return;
      await attempt(() => call('rules:remove', r.id));
      rules(app);
    } else {
      await attempt(() => call('rules:save', { ...r, enabled: !r.enabled }));
      rules(app);
    }
  };
}

export async function activity() {
  let list = await call('activity:list', null);
  const rows = (l) => l.map((a) => `<div class="row"><span class="t"><b>${esc(actionName(a.action))}${a.title ? `: ${esc(a.title)}` : ''}</b><span>${esc(a.detail)}</span></span><span class="muted small num">${esc(formatTime(a.at))}</span></div>`).join('');
  render(`${head('Activity', 'Every entry is sealed. Later changes would be noticed.', `<button class="btn-outline" data-check>${icon('shield', 16)}Check the log</button>`)}<div class="rows">${rows(list)}</div>${list.length >= 200 ? '<button class="btn-outline" data-more style="width:auto;align-self:flex-start">Show more</button>' : ''}`);
  page.onclick = async (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.check !== undefined) {
      const r = await attempt(() => call('activity:verify'));
      if (r) toast(r.ok ? `The log is complete and unchanged (${plural(r.entries, 'entry', 'entries')}).` : 'The log was changed outside BoniDMS!', { long: true });
    } else if (b?.dataset.more !== undefined) {
      const more = await call('activity:list', list.at(-1).id);
      list = more;
      $('.rows', page).insertAdjacentHTML('beforeend', rows(more));
      if (more.length < 200) b.remove();
    }
  };
}
