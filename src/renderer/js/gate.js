// Everything before the vault is open: first start, unlocking, recovery, restoring a backup.
import { $, $$, call, dialog, esc, fillIcons, formatTime, on, toast } from './util.js';
import { icon } from './icons.js';

const gate = $('#gate');
let state;
let opened;

const brand = `<div class="brand"><span class="brand-mark">${icon('logo', 20)}</span><span>BoniDMS</span></div>`;
const pwField = (id, label, auto) => `<label class="field"><span>${label}</span><input id="${id}" type="password" autocomplete="${auto}" maxlength="256" required></label>`;

function show(html) {
  gate.innerHTML = `<div class="gate-card">${brand}${html}</div>`;
  gate.hidden = false;
  $('#app').hidden = true;
  fillIcons(gate);
  setTimeout(() => $('input', gate)?.focus());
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
    b.textContent = 'One moment…';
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

const strengthBar = `<div class="strength"><div class="bar"><div class="bar-fill"></div></div><span></span></div>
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
  if (showBtn) showBtn.textContent = 'Hide';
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
    e.currentTarget.textContent = hidden ? 'Hide' : 'Show';
  };
  copyBtn.onclick = async () => {
    const s = await call('clipboard:writeSecret', input.value).catch((e) => toast(e.message));
    if (s) toast(`Copied. BoniDMS clears the clipboard in ${s} seconds.`);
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
    note.textContent = problem || (score < 70 ? 'Good' : 'Very good');
  });
}
export const passwordParts = { strengthBar, watchStrength };

async function unlock() {
  const hello = await call('hello:state').catch(() => ({}));
  const useHello = hello.available && hello.on && !hello.passwordDue;
  show(`<h1>Unlock</h1>
    ${useHello ? `<button class="btn-primary" type="button" id="g-hello">${icon('fingerprint', 18)}Unlock with Windows Hello</button><p class="muted small center">Fingerprint, face or Windows PIN. Or use your master password:</p>` : ''}
    ${hello.on && hello.passwordDue ? `<p class="muted small">BoniDMS asks for your master password every ${hello.everyDays} days, so that you keep it in mind. Windows Hello works again afterwards.</p>` : ''}
    <form>${pwField('pw', 'Master password', 'current-password')}<p class="err" role="alert"></p><button class="${useHello ? 'btn-outline' : 'btn-primary'}" type="submit">Unlock</button></form>
    <div class="gate-links"><button class="link-btn" id="g-forgot">Forgot password?</button><button class="link-btn" id="g-restore">Restore a backup</button></div>`);
  form(async () => {
    const pw = $('#pw').value;
    await call('vault:unlock', pw);
    done();
    if (hello.offer) offerHello(pw);
  });
  $('#g-forgot').onclick = recover;
  $('#g-restore').onclick = restore;
  if (!useHello) return;
  const b = $('#g-hello');
  const err = $('form .err', gate);
  const tryHello = async () => {
    if (b.disabled || !b.isConnected) return;
    b.disabled = true;
    err.textContent = '';
    try {
      await call('hello:unlock');
      done();
    } catch (x) {
      if (x.code !== 'cancelled') err.textContent = x.message;
      b.disabled = false;
    }
  };
  b.onclick = tryHello;
  // Ask at once when BoniDMS is in front; otherwise when the person comes back to it.
  if (document.hasFocus()) tryHello();
  else window.addEventListener('focus', tryHello, { once: true });
}

function create() {
  show(`<h1>Set up your vault</h1>
    <p class="muted">All documents are encrypted with a master password that only you know. Nothing is ever sent over the internet.</p>
    <form>${pwField('pw', 'Master password', 'new-password')}${strengthBar}${pwField('pw2', 'Repeat password', 'new-password')}
      <p class="muted small">Tip: let BoniDMS suggest a strong password and keep it in your password manager, or use four or five random words you can remember.</p>
      <p class="err" role="alert"></p><button class="btn-primary" type="submit">Create vault</button></form>
    <p class="muted small">Stored in <span id="g-dir">${esc(state.dir)}</span> <button class="link-btn" id="g-choose">Change…</button></p>
    <div class="gate-links"><button class="link-btn" id="g-restore">I have a backup</button></div>`);
  watchStrength($('#pw'));
  form(async () => {
    if ($('#pw').value !== $('#pw2').value) throw new Error('The two passwords are different.');
    showRecovery(await call('vault:create', $('#pw').value));
  });
  $('#g-choose').onclick = async () => {
    const r = await call('vault:chooseDir').catch((e) => toast(e.message));
    if (!r) return;
    state.dir = r.dir;
    state.exists = r.exists;
    if (r.exists) unlock();
    else $('#g-dir').textContent = r.dir;
  };
  $('#g-restore').onclick = restore;
}

function showRecovery(key) {
  show(`<h1>Your recovery key</h1>
    <p class="muted">If you forget your password, this key is the <b>only</b> way back to your documents. Nobody can reset it for you.</p>
    <div class="recovery" id="g-key"></div>
    <div class="gate-links"><button class="btn-outline" id="g-save"><span data-icon="save" data-size="16"></span>Save as file</button></div>
    <div class="warn">Print it or keep it in a password manager, not on this PC. It is shown only now.</div>
    <form><label class="check"><input type="checkbox" id="g-ok" required><span>I have stored the recovery key in a safe place.</span></label><p class="err"></p>
    <button class="btn-primary" type="submit">Open BoniDMS</button></form>`);
  $('#g-key').textContent = key;
  $('#g-save').onclick = async () => (await call('vault:saveRecovery', key).catch((e) => toast(e.message))) && toast('Saved');
  form(async () => done());
}

function recover() {
  show(`<h1>Forgot your password?</h1>
    <p class="muted">Enter your recovery key and choose a new master password.</p>
    <form><label class="field"><span>Recovery key</span><input id="rk" autocomplete="off" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" required></label>
      ${pwField('pw', 'New master password', 'new-password')}${strengthBar}${pwField('pw2', 'Repeat password', 'new-password')}
      <p class="err" role="alert"></p><button class="btn-primary" type="submit">Set new password</button></form>
    <div class="gate-links"><button class="link-btn" id="g-back">Back</button></div>`);
  watchStrength($('#pw'));
  form(async () => {
    if ($('#pw').value !== $('#pw2').value) throw new Error('The two passwords are different.');
    await call('vault:reset', $('#rk').value, $('#pw').value);
    done();
    toast('New password set. Your recovery key stays valid.', { long: true });
  });
  $('#g-back').onclick = start;
}

async function restore() {
  show(`<h1>Restore a backup</h1>
    <p class="muted">Choose the folder or drive that holds your BoniDMS backup.${state.exists ? ' Your current vault is kept in a separate folder next to the restored one.' : ''}</p>
    <button class="btn-outline" id="g-find"><span data-icon="drive"></span>Choose folder…</button>
    <form hidden><label class="field"><span>Backup from</span><select id="g-which"></select></label>${pwField('pw', 'Master password of this backup', 'current-password')}
      <p class="err" role="alert"></p><button class="btn-primary" type="submit">Restore</button></form>
    <div class="gate-links"><button class="link-btn" id="g-back">Back</button></div>`);
  $('#g-back').onclick = start;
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
    toast('Backup restored and checked. Unlock it with its password.', { long: true });
    start();
  });
}

on('backup', (p) => {
  const b = $('form [type=submit]', gate);
  if (p && b?.disabled && !gate.hidden) b.textContent = `Checking ${p.done} of ${p.total}…`;
});

// After a password unlock on a PC with Windows Hello: offer it once, with the password just typed.
async function offerHello(pw) {
  const ok = await dialog({
    title: 'Unlock with your fingerprint next time?',
    body: `<p>This PC has Windows Hello. BoniDMS can unlock with your fingerprint, face or Windows PIN instead of the master password.</p><p class="muted small">Windows then asks you to confirm with your fingerprint. The key stays on this PC. The master password is still asked every few weeks. You can change this in Settings → Security.</p>`,
    ok: 'Turn on',
    cancel: 'Not now',
    read: async () => (await call('hello:on', pw), true),
  }).catch(() => false);
  pw = '';
  if (ok) toast('Windows Hello is on. Next time, unlock with your fingerprint.', { long: true });
  else await call('hello:decline').catch(() => {});
}

function done() {
  gate.innerHTML = '';
  gate.hidden = true;
  $('#app').hidden = false;
  opened();
}

async function start() {
  state = await call('vault:state');
  if (state.unlocked) done();
  else if (state.exists) unlock();
  else create();
}

/** Shows the right first screen; calls `onOpen` once the vault is open. */
export function openGate(onOpen) {
  opened = onOpen;
  return start();
}
