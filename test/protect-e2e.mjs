// Every way BoniDMS can be protected and opened, with the real program: npm run test:protect
// Windows Hello is answered by the test stand-in (see src/main/hello.js); test:hello uses the real reader.
// node test/protect-e2e.mjs ["<folder for screenshots>"]
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, launch, PASSWORD, tempDir, until } from './harness.mjs';

const shots = process.argv[2] && path.resolve(process.argv[2]);
const run = async (name, fn) => {
  const tmp = tempDir(`docubot-${name}-`);
  const data = path.join(tmp, 'data');
  const prefsFile = path.join(data, 'prefs.json');
  const errors = [];
  let x = null;
  const t = {
    data,
    prefs: () => JSON.parse(fs.readFileSync(prefsFile, 'utf8')),
    /** Changes the settings file while BoniDMS is closed. */
    edit: (f) => {
      const p = t.prefs();
      f(p);
      fs.writeFileSync(prefsFile, JSON.stringify(p));
    },
    stop: async () => {
      if (x) errors.push(...x.errors.filter((e) => !/404/.test(e)));
      await x?.app.close().catch(() => {});
      x = null;
    },
    /** @param hello what Windows Hello answers: 1, cancel, gone or off */
    start: async (hello) => {
      await t.stop();
      x = await launch(data, { env: { DOCUBOT_TEST_HELLO: hello } });
      x.shot = async (n) => shots && (await x.page.waitForTimeout(450), x.page.screenshot({ path: path.join(shots, `${n}.png`) }));
      x.visible = (s) => until(() => x.page.isVisible(s));
      x.opened = () => x.visible('#app:not([hidden])');
      x.mode = async () => `${(await x.call('vault:state')).protection}${(await x.call('hello:state')).on ? '+hello' : ''}`;
      x.pick = async (mode) => {
        await x.page.check(`#gate input[name=protect][value=${mode}]`);
        if (mode === 'none') await x.page.check('#p-accept');
        await x.page.click('#gate button[type=submit]');
      };
      /** Windows Hello is asked at once when BoniDMS is in front, otherwise by its button. */
      x.finger = async () => {
        await x.page.waitForFunction(() => document.querySelector('#g-hello, #rk, #gate .warn') || !document.querySelector('#app').hidden);
        if (await x.page.$('#g-hello:not([disabled])')) await x.page.click('#g-hello', { timeout: 2000 }).catch(() => {});
      };
      return x;
    },
    /** A vault as version 1.0 left it: a password, nothing about a choice. Slides switched off. */
    old: async () => {
      const a = await t.start('1');
      const key = await a.create({ protect: 'password' });
      await t.stop();
      t.edit((p) => {
        delete p.protectAsked;
        p.introHidden = true;
      });
      return key;
    },
  };
  try {
    await fn(t);
    await t.stop();
    await check(`${name}: no errors in the console`, !errors.length, errors);
  } catch (e) {
    await check(`${name}: run completed`, false, e.stack);
    if (shots) await x?.page.screenshot({ path: path.join(shots, `error-${name}.png`) }).catch(() => {});
  }
  await t.stop();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
};

const upgrade = () => run('upgrade', async (t) => {
  await t.old();
  let x = await t.start('1');
  await check('old vault: the lock screen announces the choice', () => x.visible('#g-choose'));
  await x.shot('40-lock-announces');
  await x.unlock('a wrong password 123');
  await check('old vault: no choice after a wrong password', async () => (await until(async () => (await x.page.textContent('.err')).length > 3)) && !(await x.page.$('#g-keep')));
  await x.unlock();
  await check('old vault: the choice comes after the password', () => x.visible('#g-keep'));
  await check('old vault: four choices, fingerprint and password suggested', async () => (await x.page.locator('#gate input[name=protect]:not([disabled])').count()) === 4 && (await x.page.isChecked('input[value=both]')));
  await x.shot('41-choice');
  await x.page.click('#gate button[type=submit]');
  await check('old vault: open, fingerprint turned on', async () => (await x.opened()) && (await x.mode()) === 'password+hello', await x.mode());
  await x.call('vault:lock');
  await x.finger();
  await check('old vault: opens with the fingerprint after locking', () => x.opened());
  x = await t.start('1');
  await x.finger();
  await check('old vault: opens with the fingerprint after a restart', () => x.opened());

  // The password is due after some weeks; then the fingerprint works again.
  await t.stop();
  t.edit((p) => (p.hello.passwordAt -= 400 * 864e5));
  x = await t.start('1');
  await check('password due: asked with an explanation, no fingerprint button', async () => (await x.visible('#pw')) && !(await x.page.$('#g-hello')) && /every \d+ days/.test(await x.page.textContent('.gate-card')));
  await x.unlock();
  await check('password due: opens straight away, no question again', () => x.opened());
  await x.call('vault:lock');
  await x.finger();
  await check('password due: then the fingerprint again', () => x.opened());

  // Windows lost the key (new TPM, PIN reset).
  x = await t.start('gone');
  await x.finger();
  await check('key lost: explained, password asked', async () => (await x.visible('#gate .warn')) && (await x.page.isVisible('#pw')) && (await x.page.isVisible('#g-choose')));
  await x.unlock();
  await check('key lost: the choice comes again', () => x.visible('#g-keep'));
});

const decline = () => run('decline', async (t) => {
  await t.old();
  let x = await t.start('cancel');
  await x.unlock();
  await x.visible('#g-keep');
  await x.pick('both');
  await check('fingerprint cancelled: explained, choice stays open', () => until(async () => /cancelled/.test(await x.page.textContent('#gate .err'))));
  await check('fingerprint cancelled: nothing changed', async () => (await x.mode()) === 'password' && !t.prefs().hello);
  await x.page.click('#g-keep');
  await check('kept as it was', async () => (await x.opened()) && (await x.mode()) === 'password');

  x = await t.start('1');
  await check('not asked again, but the lock screen has the link', async () => (await x.visible('#g-protect')) && !(await x.page.isVisible('#g-choose')));
  await x.shot('42-lock-link');
  await x.page.click('#g-protect');
  await x.unlock();
  await x.visible('#g-keep');
  await x.page.check('input[value=none]');
  await x.page.click('#gate button[type=submit]');
  await check('no protection: only after the risks are accepted', async () => (await until(async () => (await x.page.textContent('#gate .err')).length > 3)) && (await x.mode()) === 'password');
  await x.shot('43-choice-none');
  await x.pick('none');
  await check('no protection: chosen from the lock screen', async () => (await x.opened()) && (await x.mode()) === 'none', await x.mode());
  x = await t.start('1');
  await check('no protection: opens by itself after a restart', () => x.opened());

  // Every change in Settings.
  const change = async (mode, { now = null, next = null } = {}) => {
    await x.page.click('.sidebar [data-route=settings]');
    await x.page.click('[data-do=protect]');
    await x.page.waitForSelector('#dlg[open]');
    if (now) await x.page.fill('#dlg input[autocomplete=current-password]', now);
    await x.page.check(`#dlg input[name=protect][value=${mode}]`);
    if (next) for (const f of ['#p1', '#p2']) await x.page.fill(f, next);
    if (mode === 'none') await x.page.check('#p-accept');
    await x.page.click('#dlg [type=submit]');
    await until(async () => !(await x.page.isVisible('#dlg[open]')));
    return x.mode();
  };
  const seen = [];
  const to = async (want, ...a) => seen.push(`${want}: ${(await change(...a)) === want}`);
  await to('password+hello', 'both', { next: PASSWORD });
  await to('password', 'password', { now: PASSWORD });
  await to('password+hello', 'both', { now: PASSWORD });
  await x.shot('44-settings');
  await to('hello+hello', 'hello', { now: PASSWORD });
  await to('none', 'none');
  await to('hello+hello', 'hello');
  await to('password', 'password', { next: PASSWORD });
  await check('Settings: every change of protection works', seen.every((s) => s.endsWith('true')), seen);
  await x.call('vault:lock');
  await x.unlock();
  await check('Settings: the last one opens', () => x.opened());
  await x.call('protect:set', { protect: 'both' }, PASSWORD);
  const held = JSON.stringify(t.prefs().hello);
  x = await t.start('cancel');
  await x.unlock();
  await x.opened();
  await check('setting the fingerprint up again and cancelling keeps the old key', async () => !(await x.raw('protect:set', { protect: 'both' }, PASSWORD)).ok && !(await x.raw('hello:on', PASSWORD)).ok && JSON.parse(held).key === t.prefs().hello.key);
});

const lost = () => run('lost', async (t) => {
  const key = await t.old();
  const header = () => fs.readFileSync(path.join(t.data, 'vault', 'vault.json'), 'utf8');
  const before = header();
  let x = await t.start('1');
  const answer = (n) => x.app.evaluate(({ dialog }, r) => (dialog.showMessageBox = async () => ({ response: r })), n);
  await x.page.click('#g-forgot');
  await answer(1);
  await x.page.click('#g-new');
  await x.page.waitForTimeout(500);
  await check('new vault: cancelled, nothing changed', async () => header() === before && (await x.page.isVisible('#rk')));
  await x.shot('45-forgot');
  await answer(0);
  await x.page.click('#g-new');
  await check('new vault: the setup starts', () => x.visible('input[name=storage]'));
  const aside = fs.readdirSync(t.data).filter((f) => f.startsWith('vault-old-'));
  await check('new vault: the old one is kept complete', aside.length === 1 && fs.readFileSync(path.join(t.data, aside[0], 'vault.json'), 'utf8') === before && fs.existsSync(path.join(t.data, aside[0], 'docubot.db')), aside);
  await x.setup();
  await check('setup: four choices, fingerprint and password suggested', async () => (await x.page.locator('#gate input[name=protect]:not([disabled])').count()) === 4 && (await x.page.isChecked('input[value=both]')));
  await x.shot('46-setup');
  await x.create({ protect: 'both' });
  await check('setup: fingerprint and password at once', async () => (await x.mode()) === 'password+hello');
  x = await t.start('1');
  await x.finger();
  await check('setup: opens with the fingerprint at the next start', () => x.opened());
  await x.call('protect:set', { protect: 'hello' }, PASSWORD);

  // Fingerprint only, and Windows lost the key: recovery key, or start again.
  x = await t.start('gone');
  await x.finger();
  await check('fingerprint only, key lost: recovery key asked', () => x.visible('#rk'));
  await check('a locked vault cannot be asked for anything', async () => (await x.raw('protect:keep')).code === 'locked' && (await x.raw('protect:set', { protect: 'none', acceptOpen: true }, null)).code === 'locked');

  // Back to the old vault with its recovery key.
  await t.stop();
  fs.renameSync(path.join(t.data, 'vault'), path.join(t.data, 'vault-second'));
  fs.renameSync(path.join(t.data, aside[0]), path.join(t.data, 'vault'));
  x = await t.start('1');
  await x.page.click('#g-forgot');
  await x.page.fill('#rk', key);
  for (const f of ['#pw', '#pw2']) await x.page.fill(f, `${PASSWORD} neu`);
  await x.page.click('#gate button[type=submit]');
  await check('recovery key: the choice follows', () => x.visible('#g-keep'));
  await x.pick('hello');
  await check('recovery key: then fingerprint only', async () => (await x.opened()) && (await x.mode()) === 'hello+hello');
});

const without = () => run('without', async (t) => {
  let x = await t.start('off');
  await x.setup();
  await check('PC without Windows Hello: password suggested, reason shown', async () => (await x.page.isChecked('input[value=password]')) && (await x.page.isDisabled('input[value=both]')) && (await x.page.isDisabled('input[value=hello]')) && /Sign-in options/.test(await x.page.textContent('.choices')));
  await x.create({ protect: 'password' });
  await t.stop();
  t.edit((p) => delete p.protectAsked);
  x = await t.start('off');
  await x.skipIntro(true);
  await x.unlock();
  await x.visible('#g-keep');
  await x.pick('password');
  await check('password only confirmed', () => x.opened());
  // Set up in Windows later: the lock screen leads to it.
  x = await t.start('1');
  await x.page.click('#g-protect');
  await x.unlock();
  await x.visible('#g-keep');
  await x.pick('hello');
  await check('fingerprint only from the lock screen', async () => (await x.opened()) && (await x.mode()) === 'hello+hello');
  await x.call('vault:lock');
  await x.finger();
  await check('fingerprint only: opens, no password field', async () => (await x.opened()) && !(await x.page.$('#gate #pw')));
  x = await t.start('off');
  await check('fingerprint only, Windows Hello switched off: recovery key', () => x.visible('#rk'));
});

await Promise.all([upgrade(), decline(), lost(), without()]);
finish();
