// Everything before the vault is open: first start, unlocking, recovery, restoring a backup.
import { $, $$, call, esc, fillIcons, formatTime, on, toast } from './util.js';
import { icon } from './icons.js';
import { L, lang, languages, t } from './i18n.js';
import { chosen, follow, folderForm, helloOnlyNote, modeField, openRisks, protectCards, readFolder, storageCards, wireFolder } from './choices.js';
import { introduce } from './slides.js';

const gate = $('#gate');
let state;
let opened;

const brand = L`<div class="brand"><span class="brand-mark">${icon('logo', 20)}</span><span>BoniDMS</span></div>`;
const pwField = (id, label, auto) => L`<label class="field"><span>${esc(t(label))}</span><input id="${id}" type="password" autocomplete="${auto}" maxlength="256" required></label>`;

function show(html) {
  gate.innerHTML = L`<div class="gate-card">${brand}${html}</div>`;
  gate.hidden = false;
  $('#app').hidden = true;
  fillIcons(gate);
  setTimeout(() => $('input:not([type=radio])', gate)?.focus());
}

/** Runs a form action with a busy button and shows errors below the fields. */
function form(run) {
  const f = $('form', gate);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = $('[type=submit]', f);
    const label = b.textContent;
    const err = $('.err', f);
    err.textContent = '';
    b.disabled = true;
    b.textContent = t('One moment…');
    try {
      await run(f);
    } catch (x) {
      err.textContent = x.message;
      b.disabled = false;
      b.textContent = label;
      $('input[type=password]', f)?.select();
    }
  };
}

const strengthBar = L`<div class="strength"><div class="bar"><div class="bar-fill"></div></div><span></span></div>
  <div class="pw-tools"><button type="button" class="link-btn" data-pw="suggest">Suggest a strong password</button><button type="button" class="link-btn" data-pw="show">Show</button><button type="button" class="link-btn" data-pw="copy" hidden>Copy</button></div>`;

const newPwFields = (box) => $$('input[autocomplete=new-password]', box);

/** Fills every new-password field next to `input` with a random password and shows it. */
export async function suggestPassword(input) {
  const box = input.closest('form, dialog') || gate;
  const pw = await call('vault:suggestPassword');
  for (const f of newPwFields(box)) {
    f.value = pw;
    f.type = 'text';
    f.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const showBtn = $('[data-pw=show]', box);
  if (showBtn) showBtn.textContent = t('Hide');
  toast('Strong password filled in. Copy it into your password manager before you continue.', { long: true });
}

function watchStrength(input) {
  const box = input.closest('form, dialog') || gate;
  const bar = $('.strength .bar-fill', box);
  const note = bar.parentElement.nextElementSibling;
  const copyBtn = $('[data-pw=copy]', box);
  $('[data-pw=suggest]', box).onclick = () => suggestPassword(input).catch((e) => toast(e.message));
  $('[data-pw=show]', box).onclick = (e) => {
    const hidden = newPwFields(box)[0].type === 'password';
    for (const f of newPwFields(box)) f.type = hidden ? 'text' : 'password';
    e.currentTarget.textContent = t(hidden ? 'Hide' : 'Show');
  };
  copyBtn.onclick = async () => {
    const s = await call('clipboard:writeSecret', input.value).catch((e) => toast(e.message));
    if (s) toast(t('Copied. BoniDMS clears the clipboard in {n} seconds.', { n: s }));
  };
  input.addEventListener('input', () => (copyBtn.hidden = !input.value));
  input.addEventListener('input', async () => {
    const pw = input.value;
    const problem = pw ? await call('vault:checkPassword', pw) : '';
    if (pw !== input.value) return;
    // A rough guide: length counts most. The rules themselves are checked in the main process.
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((r) => r.test(pw)).length;
    const score = problem ? Math.min(25, pw.length * 2) : Math.min(100, pw.length * 3.2 + kinds * 6);
    bar.style.width = `${score}%`;
    bar.className = `bar-fill ${problem ? 'low' : score < 70 ? 'mid' : 'high'}`;
    note.textContent = problem || (t(score < 70 ? 'Good' : 'Very good'));
  });
}
export const passwordParts = { strengthBar, watchStrength };

/** @param why shown above the password, when the fingerprint did not work */
async function unlock(why = '') {
  const hello = await call('hello:state').catch(() => ({}));
  if (state.protection !== 'password') return withoutPassword(hello);
  const useHello = hello.available && hello.on && !hello.passwordDue;
  let choose = hello.ask;
  show(L`<h1>Unlock</h1>
    ${why ? L`<div class="warn">${esc(why)}</div>` : ''}
    <div class="note" id="g-choose" ${choose ? '' : 'hidden'}>${icon('fingerprint', 18)}<span>Enter your master password once. Then you choose how BoniDMS opens from now on: with your fingerprint, with the password or without protection.</span></div>
    ${useHello ? L`<button class="btn-primary" type="button" id="g-hello">${icon('fingerprint', 18)}Unlock with Windows Hello</button><p class="muted small center">Fingerprint, face or Windows PIN. Or use your master password:</p>` : ''}
    ${hello.on && hello.passwordDue ? L`<p class="muted small">BoniDMS asks for your master password every ${hello.everyDays} days, so that you keep it in mind. Windows Hello works again afterwards.</p>` : ''}
    <form>${pwField('pw', 'Master password', 'current-password')}<p class="err" role="alert"></p><button class="${useHello ? 'btn-outline' : 'btn-primary'}" type="submit">Unlock</button></form>
    <div class="gate-links"><button class="link-btn" id="g-forgot">Forgot password?</button><button class="link-btn" id="g-protect" ${choose ? 'hidden' : ''}>Change protection</button><button class="link-btn" id="g-restore">Restore a backup</button></div>`);
  form(async () => {
    const pw = $('#pw').value;
    await call('vault:unlock', pw);
    if (choose) await chooseProtection(pw);
    else done();
  });
  $('#g-protect').onclick = (e) => {
    choose = true;
    $('#g-choose').hidden = false;
    e.currentTarget.hidden = true;
    $('#pw').focus();
  };
  $('#g-forgot').onclick = () => recover();
  $('#g-restore').onclick = restore;
  if (useHello) askHello();
  return undefined;
}

/** The Windows Hello button: asks at once when BoniDMS is in front, otherwise when the person comes back to it. */
function askHello() {
  const b = $('#g-hello');
  const err = $('.err', gate);
  const tryHello = async () => {
    if (b.disabled || !b.isConnected) return;
    b.disabled = true;
    err.textContent = '';
    try {
      await call('hello:unlock');
      done();
    } catch (x) {
      if (x.code === 'hellogone') return void (state.protection === 'password' ? unlock(x.message) : recover(x.message));
      if (x.code !== 'cancelled') err.textContent = x.message;
      b.disabled = false;
    }
  };
  b.onclick = tryHello;
  // Ask at once when BoniDMS is in front; otherwise when the person comes back to it.
  if (document.hasFocus()) tryHello();
  else window.addEventListener('focus', tryHello, { once: true });
}

/** Vaults that open with Windows Hello only, or by themselves. */
async function withoutPassword(hello) {
  if (state.protection === 'none') {
    try {
      await call('vault:autoUnlock');
      return done();
    } catch (e) {
      return recover(e.message);
    }
  }
  if (state.protection !== 'hello' || !hello.available) return recover(state.protection === 'hello' ? 'Windows Hello is not available right now. Set it up again in Windows, or use your recovery key.' : 'This vault was set up without a password on another PC or Windows account. Your recovery key opens it here.');
  show(L`<h1>Unlock</h1><button class="btn-primary" type="button" id="g-hello">${icon('fingerprint', 18)}Unlock with Windows Hello</button><p class="muted small center">Fingerprint, face or Windows PIN</p><p class="err" role="alert"></p>
    <div class="gate-links"><button class="link-btn" id="g-forgot">Use the recovery key</button><button class="link-btn" id="g-restore">Restore a backup</button></div>`);
  $('#g-forgot').onclick = () => recover();
  $('#g-restore').onclick = restore;
  return askHello();
}

/** After the password: how BoniDMS opens from now on. `pw` is the password just entered. */
async function chooseProtection(pw) {
  const hello = await call('hello:state');
  show(L`<h1>How should BoniDMS open from now on?</h1>
    <form><div class="choices">${protectCards(hello.available ? 'both' : 'password', hello.available)}</div>
      <div data-for="hello" class="form">${helloOnlyNote()}</div>
      <div data-for="none" class="form">${openRisks()}</div>
      <p class="err" role="alert"></p><button class="btn-primary" type="submit">Continue</button></form>
    <div class="gate-links"><button class="link-btn" id="g-keep">Keep it as it is</button></div>`);
  follow(gate, 'protect');
  form(async () => {
    const protect = chosen(gate, 'protect');
    const same = protect === (hello.on ? 'both' : 'password');
    await (same ? call('protect:keep') : call('protect:set', { protect, password: '', acceptOpen: $('#p-accept').checked }, pw));
    done();
    toast(same ? 'You can change this at any time in Settings → Security.' : 'Protection changed.', { long: true });
  });
  $('#g-keep').onclick = async () => {
    await call('protect:keep').catch((e) => toast(e.message));
    done();
  };
}

// ---------- first start: where, how named, how protected ----------
let w;
const step = (n) => L`<p class="muted small">Step ${n} of 3</p>`;

function create() {
  w ||= { storage: 'vault', folderRoot: state.defaultRoot, ...state.defaults, protect: null };
  show(L`${step(1)}<h1>Where should your documents be kept?</h1>
    <div class="note">${icon('shield', 18)}<span>Private by design: everything stays on this PC. No account, no cloud, no internet.</span></div>
    <form><div class="choices">${storageCards(w.storage)}</div><p class="muted small">You can change this later in Settings. Your documents then move over.</p><p class="err" role="alert"></p><button class="btn-primary" type="submit">Next</button></form>
    <div class="gate-links"><button class="link-btn" id="g-restore">I have a backup</button><label class="lang"><span class="sr-only">Language</span><select id="g-lang">${languages.map((l) => `<option value="${l.id}" ${l.id === lang ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}</select></label></div>`, true);
  form(async () => {
    w.storage = chosen(gate, 'storage');
    details();
  });
  $('#g-lang').onchange = (e) => call('i18n:set', e.target.value).catch((x) => toast(x.message));
  $('#g-restore').onclick = restore;
}

function details() {
  const inFolder = w.storage === 'folder';
  show(L`${step(2)}<h1>${esc(t(inFolder ? 'Your folder' : 'Your vault'))}</h1>
    <form>${inFolder ? folderForm(w, true) : modeField(w)}
      ${inFolder ? '' : L`<div class="field"><span>Folder of the encrypted vault</span><div class="pick"><span class="mono" id="g-dir">${esc(state.dir)}</span><button type="button" class="btn-outline btn-sm" id="g-choose">Change…</button></div></div>`}
      <p class="err" role="alert"></p><button class="btn-primary" type="submit">Next</button></form>
    <div class="gate-links"><button class="link-btn" id="g-back">Back</button></div>`, true);
  if (inFolder) wireFolder(gate);
  else {
    $('#g-choose').onclick = async () => {
      const r = await call('vault:chooseDir').catch((e) => toast(e.message));
      if (!r) return;
      Object.assign(state, r);
      if (r.exists) start();
      else $('#g-dir').textContent = r.dir;
    };
  }
  form(async () => {
    if (inFolder) {
      Object.assign(w, readFolder(gate), { folderRoot: $('#s-root').textContent });
      await call('storage:example', { naming: w.naming, namePattern: w.namePattern }); // refuses a wrong pattern
    } else w.importMode = $('#s-mode').value;
    protection();
  });
  $('#g-back').onclick = create;
}

async function protection() {
  const hello = await call('hello:state').catch(() => ({}));
  w.protect ||= hello.available ? 'both' : 'password';
  show(L`${step(3)}<h1>How should BoniDMS be protected?</h1>
    <form><div class="choices">${protectCards(w.protect, hello.available)}</div>
      <div data-for="both password" class="form">${pwField('pw', 'Master password', 'new-password')}${strengthBar}${pwField('pw2', 'Repeat password', 'new-password')}
        <p class="muted small">Tip: let BoniDMS suggest a strong password and keep it in your password manager, or use four or five random words you can remember.</p></div>
      <div data-for="hello" class="form">${helloOnlyNote()}</div>
      <div data-for="none" class="form">${openRisks()}</div>
      <p class="err" role="alert"></p><button class="btn-primary" type="submit">Finish setup</button></form>
    <div class="gate-links"><button class="link-btn" id="g-back">Back</button></div>`, true);
  watchStrength($('#pw'));
  follow(gate, 'protect');
  form(async () => {
    w.protect = chosen(gate, 'protect');
    const o = { ...w, acceptOpen: $('#p-accept').checked };
    delete o.folderRoot; // the main process remembers the folder that was picked
    if (w.protect === 'password' || w.protect === 'both') {
      if ($('#pw').value !== $('#pw2').value) throw new Error(t('The two passwords are different.'));
      o.password = $('#pw').value;
    }
    showRecovery(await call('vault:create', o));
  });
  $('#g-back').onclick = details;
}

function showRecovery(key) {
  show(L`<h1>Your recovery key</h1>
    <p class="muted">If you forget your password, or Windows can no longer open the vault, this key is the <b>only</b> way back. Nobody can reset it for you.</p>
    <div class="recovery" id="g-key"></div>
    <div class="gate-links"><button class="btn-outline" id="g-save"><span data-icon="save" data-size="16"></span>Save as file</button></div>
    <div class="warn">Print it or keep it in a password manager, not on this PC. It is shown only now.</div>
    <form><label class="check"><input type="checkbox" id="g-ok" required><span>I have stored the recovery key in a safe place.</span></label><p class="err"></p>
    <button class="btn-primary" type="submit">Open BoniDMS</button></form>`);
  $('#g-key').textContent = key;
  $('#g-save').onclick = async () => (await call('vault:saveRecovery', key).catch((e) => toast(e.message))) && toast('Saved');
  form(async () => done());
}

function recover(why = '') {
  show(L`<h1>${esc(t(why ? 'Recovery key needed' : 'Forgot your password?'))}</h1>
    ${why ? L`<div class="warn">${esc(t(why))}</div>` : ''}<p class="muted">Enter your recovery key and choose a new master password. Then you choose how BoniDMS opens from now on.</p>
    <form><label class="field"><span>Recovery key</span><input id="rk" autocomplete="off" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" required></label>
      ${pwField('pw', 'New master password', 'new-password')}${strengthBar}${pwField('pw2', 'Repeat password', 'new-password')}
      <p class="err" role="alert"></p><button class="btn-primary" type="submit">Set new password</button></form>
    <div class="gate-links"><button class="link-btn" id="g-back">Back</button><button class="link-btn" id="g-new">Lost both? Start with a new vault</button></div>`);
  watchStrength($('#pw'));
  form(async () => {
    if ($('#pw').value !== $('#pw2').value) throw new Error(t('The two passwords are different.'));
    const pw = $('#pw').value;
    await call('vault:reset', $('#rk').value, pw);
    await chooseProtection(pw);
    toast('New password set. Your recovery key stays valid.', { long: true });
  });
  $('#g-back').onclick = () => start();
  $('#g-new').onclick = async () => {
    const aside = await call('vault:startOver').catch((e) => toast(e.message, { long: true }));
    if (!aside) return;
    w = null;
    await start();
    toast(t('Your old vault is kept in {dir}', { dir: aside }), { long: true });
  };
}

async function restore() {
  show(L`<h1>Restore a backup</h1>
    <p class="muted"><span>Choose the folder or drive that holds your BoniDMS backup.</span>${state.exists ? ` ${esc(t('Your current vault is kept in a separate folder next to the restored one.'))}` : ''}</p>
    <button class="btn-outline" id="g-find"><span data-icon="drive"></span>Choose folder…</button>
    <form hidden><label class="field"><span>Backup from</span><select id="g-which"></select></label>${pwField('pw', 'Password or recovery key of this backup', 'current-password')}
      <p class="err" role="alert"></p><button class="btn-primary" type="submit">Restore</button></form>
    <div class="gate-links"><button class="link-btn" id="g-back">Back</button></div>`);
  $('#g-back').onclick = () => start();
  $('#g-find').onclick = async () => {
    const found = await call('restore:find').catch((e) => toast(e.message));
    if (!found) return;
    if (!found.length) return void toast('No BoniDMS backup found in this folder.');
    $('#g-which').innerHTML = found.map((b) => `<option value="${b.i}">${esc(formatTime(b.date))}</option>`).join('');
    $('form', gate).hidden = false;
    $('#pw').focus();
  };
  form(async () => {
    await call('restore:run', Number($('#g-which').value), $('#pw').value);
    toast('Backup restored and checked. It opens with the password or recovery key it had.', { long: true });
    start();
  });
}

on('backup', (p) => {
  const b = $('form [type=submit]', gate);
  if (p && b?.disabled && !gate.hidden) b.textContent = t('Checking {done} of {total}…', p);
});

function done() {
  gate.innerHTML = '';
  gate.hidden = true;
  $('#app').hidden = false;
  opened();
}

async function start() {
  state = await call('vault:state');
  if (state.unlocked) done();
  else if (state.go === 'restore') restore();
  else if (state.exists) unlock();
  else create();
}

/** Shows the right first screen; calls `onOpen` once the vault is open. */
export async function openGate(onOpen) {
  opened = onOpen;
  await introduce().catch(() => {});
  return start();
}
