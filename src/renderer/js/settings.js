// Settings: security, backup, import, reading, appearance.
import { $, ask, attempt, call, confirmBox, dialog, esc, fillIcons, formatTime, num, plural, toast } from './util.js';
import { icon } from './icons.js';
import { passwordParts } from './gate.js';
import { L, lang, languages, t } from './i18n.js';
import { chosen, follow, folderForm, helloOnlyNote, openRisks, protectCards, readFolder, storageCards, wireFolder } from './choices.js';

const page = $('#view-page');
const row = (title, sub, control) => L`<div class="set-row"><div class="t"><b>${esc(t(title))}</b>${sub ? `<span>${esc(t(sub))}</span>` : ''}</div>${control}</div>`;
const sw = (key, s, title, sub) => row(title, sub, L`<button class="switch" role="switch" aria-checked="${!!s[key]}" data-switch="${key}" aria-label="${esc(t(title))}"></button>`);
const sel = (key, s, title, sub, options) => row(title, sub, L`<select data-select="${key}" aria-label="${esc(t(title))}">${options.map(([v, l]) => `<option value="${esc(v)}" ${v === s[key] ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select>`);
const btn = (action, label, ic) => L`<button class="btn-outline" data-do="${action}">${icon(ic, 16)}${esc(t(label))}</button>`;
const card = (title, ic, body) => L`<section class="info-card" style="gap:2px"><h2>${icon(ic, 18)}${esc(t(title))}</h2>${body}</section>`;

export async function settings(app) {
  const [s, watched, st, hello, state, place, key, plus] = await Promise.all([call('settings:get'), call('watch:list'), call('stats'), call('hello:state'), call('vault:state'), call('storage:get'), call('key:get'), call('plus:get')]);
  app.config = { ...app.config, ...s, protection: state.protection };
  app.showLock();
  const mode = state.protection;
  const inFolder = s.storage === 'folder';
  const { choices } = app.config;
  const days = { 0: 'Only by hand', 1: 'Every day', 7: 'Every week', 30: 'Every month' };
  page.innerHTML = L`<div class="page-head"><h1>Settings</h1><span class="muted small">BoniDMS ${esc(app.config.version)}</span></div>
    ${card('Where documents are kept', 'folder', `
      ${row(inFolder ? 'Normal folder' : 'Encrypted vault', inFolder ? place.folderRoot : app.config.dir, btn('storage', 'Change…', 'folder'))}
      ${place.offline ? L`<p class="danger-text small">${esc(t('The folder is not available. Is the drive connected? BoniDMS files your documents as soon as it is back.'))}</p>` : ''}
      ${place.missing ? L`<p class="danger-text small">${esc(t('Files that are no longer in their folder: {n}. They were moved or deleted outside BoniDMS.', { n: place.missing }))}</p>` : ''}
      ${place.stuck ? L`<p class="danger-text small">${esc(t('Files that could not be moved yet: {n}. They may be open in another program. BoniDMS tries again.', { n: place.stuck }))}</p>` : ''}
      ${inFolder ? row('File names', s.naming === 'pattern' ? s.namePattern : 'Original names', '') : ''}
      ${sel('importMode', s, 'When you add documents', '', [['copy', 'Copy them'], ['move', 'Move them (originals go to the Recycle Bin)']])}
      ${row('Categories', 'Names, short codes and the words they are recognised by.', btn('types', 'Edit…', 'grid'))}`)}
    ${card('Security', 'shield', `
      ${mode === 'none' ? L`<div class="warn">BoniDMS has no protection. Anyone who uses your Windows account can open it.</div>` : ''}
      ${row('Protection', { password: hello.on ? 'Fingerprint and password' : 'Password only', hello: 'Fingerprint only', none: 'No protection' }[mode] || 'Password only', btn('protect', 'Change…', 'shield'))}
      ${mode === 'password' ? row('Master password', 'Nobody can reset it without your recovery key.', btn('password', 'Change…', 'key')) : ''}
      ${row('Recovery key', 'Create a new one if the old key was lost or seen by someone.', btn('recovery', 'New key…', 'key'))}
      ${mode !== 'password' ? '' : row('Unlock with Windows Hello', hello.available ? t('Fingerprint, face or Windows PIN, on this PC only. The master password is still asked every {n} days.', { n: hello.everyDays }) : 'Not available: set up a fingerprint, face or PIN in Windows Settings → Accounts → Sign-in options.', L`<button class="switch" role="switch" aria-checked="${hello.on}" data-do="hello" aria-label="Unlock with Windows Hello" ${hello.available || hello.on ? '' : 'disabled'}></button>`)}
      ${mode === 'none' ? '' : sel('autoLockMinutes', s, 'Lock when not used', 'BoniDMS forgets all keys and closes the vault.', choices.autoLockMinutes.map((m) => [m, t('After {n}', { n: plural(m, 'minute') })]))}
      ${mode === 'none' ? '' : sw('lockOnScreenLock', s, 'Lock together with Windows', 'Also locks whenever the PC goes to sleep.')}
      ${sw('hideFromCapture', s, 'Hide from screenshots', 'The window stays black in screenshots, screen sharing and Windows Recall.')}
      ${row('Check the vault', st.lastCheck ? t(st.lastCheck.problems.length ? 'Last check {time}. Problems: {n}' : 'Last check {time}. All fine: {n}', { time: formatTime(st.lastCheck.at), n: st.lastCheck.problems.length ? num(st.lastCheck.problems.length) : plural(st.lastCheck.files, 'file') }) : 'Reads every document and compares it with its fingerprint.', btn('verify', 'Check now', 'shield'))}
      ${st.lastCheck?.problems.length ? `<ul>${st.lastCheck.problems.slice(0, 20).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      ${row('Check the program', 'Compares the installed files with the original build.', btn('program', 'Check now', 'shield'))}
      ${row('Activity log', 'Who did what and when: unlocking, exporting, deleting …', btn('activity', 'Show', 'list'))}`)}
    ${card('Backup', 'drive', `
      ${row('Backup folder', s.backupDir || 'None yet. Choose another drive, so that your documents survive a broken disk. Backups are encrypted.', btn('backupDir', s.backupDir ? 'Change…' : 'Choose…', 'folder'))}
      ${sel('backupEveryDays', s, 'Automatic backup', '', choices.backupEveryDays.map((d) => [d, days[d]]))}
      ${sel('backupKeep', s, 'Keep', 'Older states you can go back to.', choices.backupKeep.map((n) => [n, plural(n, 'backup')]))}
      ${row('Last backup', st.lastBackup ? `${formatTime(st.lastBackup.at)}, ${plural(st.lastBackup.files, 'file')}` : 'Never', btn('backup', 'Back up now', 'save'))}
      ${row('Export everything', 'A normal folder with all documents, a list and all details. Not encrypted!', btn('exportAll', 'Export…', 'download'))}
      ${row('Restore a backup', 'Goes back to an earlier state. Your current one is kept in a separate folder.', btn('restore', 'Restore…', 'undo'))}`)}
    ${card('Adding documents', 'inbox', L`
      <p class="small">Watched folders: new documents there (from a scanner or your downloads) are added by themselves while BoniDMS is unlocked.</p>
      ${watched.map((w) => L`<div class="set-row" data-watch="${w.id}"><div class="t"><b>${esc(w.path)}</b>${w.offline ? L`<span class="danger-text">Not available</span>` : ''}</div><select data-after aria-label="After adding"><option value="keep">Keep the original</option><option value="trash" ${w.after === 'trash' ? 'selected' : ''}>Move the original to the Recycle Bin</option></select><button class="btn-ghost icon-btn" data-unwatch aria-label="Stop watching">${icon('x', 16)}</button></div>`).join('')}
      <div class="set-row">${btn('watch', 'Watch a folder…', 'plus')}</div>
      ${sw('autoFill', s, 'Fill in details', 'Finds date, sender, amount, category and due date in new documents and learns from the ones you filed.')}
      ${row('Rules', 'Your own “when … then …” instructions for new documents.', btn('rules', 'Edit rules', 'rules'))}`)}
    ${card('Reading', 'text', `
      ${sw('ocr', s, 'Read scans and photos (OCR)', 'Runs on this PC only.')}
      ${row('Languages in your documents', 'Choose up to four. Fewer is faster and more accurate.', L`<div class="chips">${choices.ocrLangs.map((l) => L`<button class="chip" data-lang="${l.id}" aria-pressed="${s.ocrLangs.includes(l.id)}">${esc(t(l.label))}</button>`).join('')}</div>`)}
      ${sel('dayFirst', s, 'Dates like 03/04/2025', '', [[true, 'Day first (3 April)'], [false, 'Month first (March 4)']])}
      ${sel('currency', s, 'Usual currency', '', choices.currency.map((c) => [c, c]))}`)}
    ${card('Appearance and export', 'settings', `
      ${row('Language', '', L`<select id="ui-lang" aria-label="${esc(t('Language'))}">${languages.map((l) => `<option value="${l.id}" ${l.id === lang ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}</select>`)}
      ${sel('theme', s, 'Theme', '', [['system', 'Same as Windows'], ['light', 'Light'], ['dark', 'Dark']])}
      ${row('File names when exporting', [t('Possible parts:'), ...PARTS].join(' '), L`<input type="text" data-text="exportPattern" value="${esc(s.exportPattern)}" maxlength="120" style="width:280px" aria-label="${esc(t('File names when exporting'))}">`)}`)}
    ${card('Activation key', 'key', row(key.status === 'ok' ? 'Your key is valid' : 'No key entered', keyText(key, plus), btn('key', key.status === 'ok' ? 'Change…' : 'Enter key…', 'key')) + (plus.full ? '' : row('BoniDMS Plus', plus.waiting ? t('New files are waiting in your watched folders: {n}. The free version is full; the files stay where they are.', { n: num(plus.waiting) }) : 'No limit on documents. Paid once, no subscription.', btn('plus', 'See BoniDMS Plus', 'open'))))}
    <div class="note">${icon('lock', 18)}<span>BoniDMS works without internet. It has no account, no cloud and no telemetry. Your vault: ${esc(app.config.dir)}</span></div>
    <div class="note"><span>BoniDMS ${esc(app.config.version)} by Bonifatus.</span><button class="btn-outline btn-sm" data-open-text="PRIVACY.txt">Privacy</button><button class="btn-outline btn-sm" data-open-text="THIRD-PARTY-NOTICES.txt">Licences</button></div>`;
  fillIcons(page);

  const again = async () => {
    const y = page.scrollTop;
    await settings(app);
    page.scrollTop = y;
  };
  const set = async (patch) => {
    const r = await attempt(() => call('settings:set', patch));
    if (r) app.config = { ...app.config, ...r };
    if (r && 'theme' in patch) document.documentElement.dataset.theme = r.theme;
    return again();
  };
  page.onchange = async (e) => {
    const el = e.target;
    if (el.id === 'ui-lang') return void attempt(() => call('i18n:set', el.value));
    if (el.dataset.select) {
      const k = el.dataset.select;
      const was = s[k];
      await set({ [k]: typeof was === 'number' ? Number(el.value) : typeof was === 'boolean' ? el.value === 'true' : el.value });
    } else if (el.dataset.text) await set({ [el.dataset.text]: el.value });
    else if (el.dataset.after !== undefined) {
      if (el.value === 'trash' && !(await confirmBox('Move originals to the Recycle Bin?', 'Each file is removed from this folder after BoniDMS has stored it and read it back without differences.', 'Yes, move them', false))) return again();
      await attempt(() => call('watch:after', Number(el.closest('[data-watch]').dataset.watch), el.value));
    }
    return undefined;
  };
  page.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.openText) return void attempt(() => call('app:openText', b.dataset.openText));
    if (b.dataset.switch) return void set({ [b.dataset.switch]: !s[b.dataset.switch] });
    if (b.dataset.lang) {
      const l = s.ocrLangs.includes(b.dataset.lang) ? s.ocrLangs.filter((x) => x !== b.dataset.lang) : [...s.ocrLangs, b.dataset.lang];
      if (!l.length || l.length > 4) return void toast('Choose one to four languages.');
      return void set({ ocrLangs: l });
    }
    if (b.dataset.unwatch !== undefined) {
      await attempt(() => call('watch:remove', Number(b.closest('[data-watch]').dataset.watch)));
      return void again();
    }
    const run = actions[b.dataset.do];
    if (!run) return;
    b.disabled = true;
    await attempt(() => run(app, again));
    b.disabled = false;
  };
}

const PARTS = ['{date}', '{year}', '{title}', '{correspondent}', '{category}', '{folder}', '{ref}', '{id}'];
const hasPassword = (app) => app.config.protection === 'password';
const currentPassword = () => L`<label class="field"><span>Current password</span><input type="password" autocomplete="current-password"></label>`;
const backupDone = (r) => toast(r.missing ? t('Backup complete, but files are missing from their folder: {n}', { n: num(r.missing) }) : t('Backup complete: {n}', { n: plural(r.files, 'file') }), { long: !!r.missing });

const keyText = (k, plus) => {
  if (k.status !== 'ok' && !plus.full) return t('Free version: {n} of {max} documents used. What you have stored always stays accessible.', { n: num(Math.min(plus.used, plus.free.documents)), max: num(plus.free.documents) });
  if (k.status !== 'ok') return t('BoniDMS is free today, with all features. If you have a key from bonitool.com, enter it here.');
  return k.kind === 'free' ? t('BoniDMS stays free for you for life.') : t('Paid version, valid for: {apps}', { apps: k.apps.join(', ') });
};

const actions = {
  plus: () => call('plus:site'),
  async key(app, again) {
    const ok = await dialog({
      title: 'Activation key',
      body: L`<label class="field"><span>Paste the whole key from the e-mail</span><textarea id="key-text" rows="4" maxlength="1000" spellcheck="false" autocomplete="off"></textarea></label><p class="small muted">The key is checked on this PC. BoniDMS does not go online for it.</p>`,
      ok: 'Save',
      read: async (d) => {
        await call('key:set', $('#key-text', d).value);
        return true;
      },
    });
    if (ok) toast('Your key is valid. Thank you!');
    return again();
  },
  async password() {
    const ok = await dialog({
      title: 'Change master password',
      body: L`<label class="field"><span>Current password</span><input type="password" id="p0" autocomplete="current-password"></label><label class="field"><span>New password</span><input type="password" id="p1" autocomplete="new-password"></label>${passwordParts.strengthBar}<label class="field"><span>Repeat new password</span><input type="password" id="p2" autocomplete="new-password"></label>`,
      ok: 'Change',
      setup: (d) => passwordParts.watchStrength($('#p1', d)),
      read: async (d) => {
        if ($('#p1', d).value !== $('#p2', d).value) throw new Error('The two new passwords are different.');
        await call('vault:changePassword', $('#p0', d).value, $('#p1', d).value);
        return true;
      },
    });
    if (ok) toast('Password changed. Older backups still open with the old password until the next backup.', { long: true });
  },
  async hello(app, again) {
    const h = await call('hello:state');
    if (h.on) {
      await call('hello:off');
      toast('Windows Hello turned off. Unlock with your master password.');
      return again();
    }
    const ok = await dialog({
      title: 'Unlock with Windows Hello',
      body: L`<p class="muted">Enter your master password. Windows then asks for your fingerprint, face or PIN to set up a key that only this PC can use.</p>${currentPassword()}`,
      ok: 'Turn on',
      read: async (d) => (await call('hello:on', $('input', d).value), true),
    });
    if (ok) toast('Windows Hello is on. Keep your master password: it is still needed on other PCs and every few weeks.', { long: true });
    return again();
  },
  async recovery(app) {
    let key = null;
    const ok = await dialog({ title: 'New recovery key', body: L`<p class="muted">The old key stops working.</p>${hasPassword(app) ? currentPassword() : ''}`, ok: 'Create', read: async (d) => ((key = await call('vault:renewRecovery', $('input', d)?.value ?? null)), true) });
    if (!ok) return;
    await dialog({
      title: 'Your new recovery key', body: L`<div class="recovery">${esc(key)}</div><div class="warn">Print it or keep it in a password manager, not on this PC. It is shown only now.</div><button type="button" class="btn-outline" id="rk-save" style="align-self:flex-start">Save as file…</button>`, ok: 'I have stored it', cancel: null,
      setup: (d) => ($('#rk-save', d).onclick = () => call('vault:saveRecovery', key).catch((e) => toast(e.message))),
    });
    key = null;
  },
  async verify(app, again) {
    const r = await call('vault:verify');
    toast(r.problems.length ? t('Problems found: {n}', { n: num(r.problems.length) }) : t('Checked, all fine: {n}', { n: plural(r.files, 'file') }), { long: true });
    again();
  },
  async program() {
    const r = await call('app:verify');
    if (r.status === 'skipped') toast(t('Not checked: {reason}.', { reason: t(r.reason) }), { long: true });
    else if (r.status === 'ok') toast(t('All {n} program files are original.', { n: num(r.files) }), { long: true });
    else await dialog({ title: 'The program files differ', body: L`<p>${esc(t(r.reason || 'Please download BoniDMS again and reinstall it. Your documents stay.'))}</p><p class="muted small">${[['changed', 'changed'], ['missing', 'missing'], ['extra', 'added']].filter(([k]) => r[k].length).map(([k, l]) => `${esc(t(l))}: ${esc(r[k].slice(0, 8).join(', '))}`).join('<br>')}</p>`, ok: 'Close', cancel: null });
  },
  activity: (app) => app.go('activity'),
  rules: (app) => app.go('rules'),
  types: (app) => app.go('types'),
  async restore() {
    if (await confirmBox('Restore a backup?', 'BoniDMS closes your documents and shows the restore screen. Your current state is kept.', 'Continue', false)) await call('vault:toRestore');
  },
  async storage(app, again) {
    const o = await call('storage:get');
    const patch = await dialog({
      title: 'Where documents are kept', wide: true, ok: 'Apply',
      body: L`<div class="choices">${storageCards(o.storage)}</div>
        <div data-for="folder" class="form">${folderForm(o, o.storage !== 'folder')}</div>
        <p class="muted small">Documents that are already in BoniDMS move to the new place. This can take a while.</p>`,
      setup: (d) => {
        wireFolder(d);
        follow(d, 'storage');
      },
      read: (d) => (chosen(d, 'storage') === 'folder' ? { storage: 'folder', ...readFolder(d) } : { storage: 'vault' }),
    });
    if (!patch) return;
    toast('Moving your documents…', { long: true });
    const r = await call('storage:set', patch);
    app.config = { ...app.config, ...(await call('settings:get')) };
    await app.refreshNames();
    toast(r.stuck || r.offline ? 'Some files could not be moved yet. BoniDMS tries again by itself.' : t('Done. Files moved: {n}', { n: num(r.moved) }), { long: true });
    again();
  },
  async protect(app, again) {
    const hello = await call('hello:state');
    const keeps = hasPassword(app);
    const now = keeps && hello.on ? 'both' : app.config.protection;
    const ok = await dialog({
      title: 'How BoniDMS is protected', wide: true, ok: 'Apply',
      body: L`${keeps ? currentPassword() : ''}<div class="choices">${protectCards(now, hello.available)}</div>
        <div data-for="both password" class="form">${keeps ? L`<p class="muted small">Leave the new password empty to keep the current one.</p>` : ''}<label class="field"><span>New password</span><input type="password" id="p1" autocomplete="new-password"></label>${passwordParts.strengthBar}<label class="field"><span>Repeat new password</span><input type="password" id="p2" autocomplete="new-password"></label></div>
        <div data-for="hello" class="form">${helloOnlyNote()}</div>
        <div data-for="none" class="form">${openRisks()}</div><p class="muted small">Your recovery key stays valid.</p>`,
      setup: (d) => {
        passwordParts.watchStrength($('#p1', d));
        follow(d, 'protect');
      },
      read: async (d) => {
        const protect = chosen(d, 'protect');
        if (['both', 'password'].includes(protect) && $('#p1', d).value !== $('#p2', d).value) throw new Error('The two new passwords are different.');
        await call('protect:set', { protect, password: $('#p1', d).value, acceptOpen: $('#p-accept', d).checked }, $('input[autocomplete=current-password]', d)?.value ?? null);
        return true;
      },
    });
    if (ok) toast('Protection changed.');
    again();
  },
  async backupDir(app, again) {
    if (!(await call('backup:chooseDir'))) return;
    again();
    const r = await call('backup:run');
    backupDone(r);
    again();
  },
  async backup(app, again) {
    const r = await call('backup:run');
    backupDone(r);
    again();
  },
  async exportAll(app) {
    const hint = 'The exported documents are not encrypted. Delete them when you no longer need them.';
    const pw = hasPassword(app) ? await ask({ title: 'Export everything', label: 'Master password', password: true, ok: 'Continue', hint }) : await confirmBox('Export everything', hint, 'Continue', false);
    if (!pw) return;
    const n = await call('export:all', hasPassword(app) ? pw : null);
    if (n !== null) toast(t('Exported: {n}. The copies are not encrypted.', { n: plural(n, 'document') }));
  },
  async watch(app, again) {
    if (await call('watch:add')) again();
  },
};
