// Settings: security, backup, import, reading, appearance.
import { $, ask, attempt, call, confirmBox, dialog, esc, fillIcons, formatTime, plural, toast } from './util.js';
import { icon } from './icons.js';
import { passwordParts } from './gate.js';

const page = $('#view-page');
const row = (title, sub, control) => `<div class="set-row"><div class="t"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>${control}</div>`;
const sw = (key, s, title, sub) => row(title, sub, `<button class="switch" role="switch" aria-checked="${!!s[key]}" data-switch="${key}" aria-label="${esc(title)}"></button>`);
const sel = (key, s, title, sub, options) => row(title, sub, `<select data-select="${key}" aria-label="${esc(title)}">${options.map(([v, l]) => `<option value="${esc(v)}" ${v === s[key] ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
const btn = (action, label, ic) => `<button class="btn-outline" data-do="${action}">${icon(ic, 16)}${esc(label)}</button>`;
const card = (title, ic, body) => `<section class="info-card" style="gap:2px"><h2>${icon(ic, 18)}${esc(title)}</h2>${body}</section>`;

export async function settings(app) {
  const [s, watched, st, hello] = await Promise.all([call('settings:get'), call('watch:list'), call('stats'), call('hello:state')]);
  const { choices } = app.config;
  const days = { 0: 'Only by hand', 1: 'Every day', 7: 'Every week', 30: 'Every month' };
  page.innerHTML = `<div class="page-head"><h1>Settings</h1><span class="muted small">BoniDMS ${esc(app.config.version)}</span></div>
    ${card('Security', 'shield', `
      ${row('Master password', 'Encrypts everything. Nobody can reset it without your recovery key.', btn('password', 'Change…', 'key'))}
      ${row('Recovery key', 'Create a new one if the old key was lost or seen by someone.', btn('recovery', 'New key…', 'key'))}
      ${row('Unlock with Windows Hello', hello.available ? `Fingerprint, face or Windows PIN, on this PC only. The master password is still asked every ${hello.everyDays} days.` : 'Not available: set up a fingerprint, face or PIN in Windows Settings → Accounts → Sign-in options.', `<button class="switch" role="switch" aria-checked="${hello.on}" data-do="hello" aria-label="Unlock with Windows Hello" ${hello.available || hello.on ? '' : 'disabled'}></button>`)}
      ${sel('autoLockMinutes', s, 'Lock when not used', 'BoniDMS forgets all keys and closes the vault.', choices.autoLockMinutes.map((m) => [m, `After ${plural(m, 'minute')}`]))}
      ${sw('lockOnScreenLock', s, 'Lock together with Windows', 'Also locks whenever the PC goes to sleep.')}
      ${sw('hideFromCapture', s, 'Hide from screenshots', 'The window stays black in screenshots, screen sharing and Windows Recall.')}
      ${row('Check the vault', st.lastCheck ? `Last check ${formatTime(st.lastCheck.at)}: ${st.lastCheck.problems.length ? plural(st.lastCheck.problems.length, 'problem') : `${plural(st.lastCheck.files, 'file')}, all fine`}` : 'Reads every document and compares it with its fingerprint.', btn('verify', 'Check now', 'shield'))}
      ${st.lastCheck?.problems.length ? `<ul>${st.lastCheck.problems.slice(0, 20).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      ${row('Check the program', 'Compares the installed files with the original build.', btn('program', 'Check now', 'shield'))}
      ${row('Activity log', 'Who did what and when: unlocking, exporting, deleting …', btn('activity', 'Show', 'list'))}`)}
    ${card('Backup', 'drive', `
      ${row('Backup folder', s.backupDir || 'None yet. Choose another drive, so that your documents survive a broken disk. Backups are encrypted.', btn('backupDir', s.backupDir ? 'Change…' : 'Choose…', 'folder'))}
      ${sel('backupEveryDays', s, 'Automatic backup', '', choices.backupEveryDays.map((d) => [d, days[d]]))}
      ${sel('backupKeep', s, 'Keep', 'Older states you can go back to.', choices.backupKeep.map((n) => [n, `${n} backups`]))}
      ${row('Last backup', st.lastBackup ? `${formatTime(st.lastBackup.at)}, ${plural(st.lastBackup.files, 'file')}` : 'Never', btn('backup', 'Back up now', 'save'))}
      ${row('Export everything', 'A normal folder with all documents, a list and all details. Not encrypted!', btn('exportAll', 'Export…', 'download'))}`)}
    ${card('Adding documents', 'inbox', `
      <p class="small">Watched folders: new documents there (from a scanner or your downloads) are added by themselves while BoniDMS is unlocked.</p>
      ${watched.map((w) => `<div class="set-row" data-watch="${w.id}"><div class="t"><b>${esc(w.path)}</b>${w.offline ? '<span class="danger-text">Not available</span>' : ''}</div><select data-after aria-label="After adding"><option value="keep">Keep the original</option><option value="trash" ${w.after === 'trash' ? 'selected' : ''}>Move the original to the Recycle Bin</option></select><button class="btn-ghost icon-btn" data-unwatch aria-label="Stop watching">${icon('x', 16)}</button></div>`).join('')}
      <div class="set-row">${btn('watch', 'Watch a folder…', 'plus')}</div>
      ${sw('autoFill', s, 'Fill in details', 'Finds date, sender, amount, type and due date in new documents and learns from the ones you filed.')}
      ${row('Rules', 'Your own “when … then …” instructions for new documents.', btn('rules', 'Edit rules', 'rules'))}`)}
    ${card('Reading', 'text', `
      ${sw('ocr', s, 'Read scans and photos (OCR)', 'Runs on this PC only.')}
      ${row('Languages in your documents', 'Choose up to four. Fewer is faster and more accurate.', `<div class="chips">${choices.ocrLangs.map((l) => `<button class="chip" data-lang="${l.id}" aria-pressed="${s.ocrLangs.includes(l.id)}">${esc(l.label)}</button>`).join('')}</div>`)}
      ${sel('dayFirst', s, 'Dates like 03/04/2025', '', [[true, 'Day first (3 April)'], [false, 'Month first (March 4)']])}
      ${sel('currency', s, 'Usual currency', '', choices.currency.map((c) => [c, c]))}`)}
    ${card('Appearance and export', 'settings', `
      ${sel('theme', s, 'Theme', '', [['system', 'Same as Windows'], ['light', 'Light'], ['dark', 'Dark']])}
      ${row('File names when exporting', 'Possible parts: {date} {year} {title} {correspondent} {type} {folder} {ref} {id}', `<input type="text" data-text="exportPattern" value="${esc(s.exportPattern)}" maxlength="120" style="width:280px" aria-label="File names when exporting">`)}`)}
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
    const t = e.target;
    if (t.dataset.select) {
      const k = t.dataset.select;
      const was = s[k];
      await set({ [k]: typeof was === 'number' ? Number(t.value) : typeof was === 'boolean' ? t.value === 'true' : t.value });
    } else if (t.dataset.text) await set({ [t.dataset.text]: t.value });
    else if (t.dataset.after !== undefined) {
      if (t.value === 'trash' && !(await confirmBox('Move originals to the Recycle Bin?', 'Each file is removed from this folder after BoniDMS has stored it and read it back without differences.', 'Yes, move them', false))) return again();
      await attempt(() => call('watch:after', Number(t.closest('[data-watch]').dataset.watch), t.value));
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

const actions = {
  async password() {
    const ok = await dialog({
      title: 'Change master password',
      body: `<label class="field"><span>Current password</span><input type="password" id="p0" autocomplete="current-password"></label><label class="field"><span>New password</span><input type="password" id="p1" autocomplete="new-password"></label>${passwordParts.strengthBar}<label class="field"><span>Repeat new password</span><input type="password" id="p2" autocomplete="new-password"></label>`,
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
      body: '<p class="muted">Enter your master password. Windows then asks for your fingerprint, face or PIN to set up a key that only this PC can use.</p><label class="field"><span>Master password</span><input type="password" autocomplete="current-password"></label>',
      ok: 'Turn on',
      read: async (d) => (await call('hello:on', $('input', d).value), true),
    });
    if (ok) toast('Windows Hello is on. Keep your master password: it is still needed on other PCs and every few weeks.', { long: true });
    return again();
  },
  async recovery() {
    let key = null;
    const ok = await dialog({ title: 'New recovery key', body: '<p class="muted">The old key stops working. Enter your master password to continue.</p><label class="field"><span>Master password</span><input type="password" autocomplete="current-password"></label>', ok: 'Create', read: async (d) => ((key = await call('vault:renewRecovery', $('input', d).value)), true) });
    if (!ok) return;
    await dialog({
      title: 'Your new recovery key', body: `<div class="recovery">${esc(key)}</div><div class="warn">Print it or keep it in a password manager, not on this PC. It is shown only now.</div><button type="button" class="btn-outline" id="rk-save" style="align-self:flex-start">Save as file…</button>`, ok: 'I have stored it', cancel: null,
      setup: (d) => ($('#rk-save', d).onclick = () => call('vault:saveRecovery', key).catch((e) => toast(e.message))),
    });
    key = null;
  },
  async verify(app, again) {
    const r = await call('vault:verify');
    toast(r.problems.length ? `${plural(r.problems.length, 'problem')} found` : `${plural(r.files, 'file')} checked, all fine`, { long: true });
    again();
  },
  async program() {
    const r = await call('app:verify');
    if (r.status === 'skipped') toast(`Not checked: ${r.reason}.`, { long: true });
    else if (r.status === 'ok') toast(`All ${r.files} program files are original.`, { long: true });
    else await dialog({ title: 'The program files differ', body: `<p>${esc(r.reason || 'Please download BoniDMS again and reinstall it. Your documents stay.')}</p><p class="muted small">${['changed', 'missing', 'extra'].filter((k) => r[k].length).map((k) => `${k}: ${esc(r[k].slice(0, 8).join(', '))}`).join('<br>')}</p>`, ok: 'Close', cancel: null });
  },
  activity: (app) => app.go('activity'),
  rules: (app) => app.go('rules'),
  async backupDir(app, again) {
    if (!(await call('backup:chooseDir'))) return;
    again();
    const r = await call('backup:run');
    toast(`Backup complete: ${plural(r.files, 'file')}`);
    again();
  },
  async backup(app, again) {
    const r = await call('backup:run');
    toast(`Backup complete: ${plural(r.files, 'file')}, ${r.copied} new`);
    again();
  },
  async exportAll() {
    const pw = await ask({ title: 'Export everything', label: 'Master password', password: true, ok: 'Continue', hint: 'The exported documents are not encrypted. Delete them when you no longer need them.' });
    if (!pw) return;
    const n = await call('export:all', pw);
    if (n !== null) toast(`${plural(n, 'document')} exported`);
  },
  async watch(app, again) {
    if (await call('watch:add')) again();
  },
};
