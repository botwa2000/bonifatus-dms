// Windows Hello with the real fingerprint reader, on a throw-away test vault: npm run test:hello
// Needs a person at the PC: Windows asks for fingerprint, face or PIN three times.
import fs from 'node:fs';
import { PASSWORD, check, finish, launch, tempDir, until } from './harness.mjs';

const WAIT = 120000; // time for the person to touch the reader
const data = tempDir();
const x = await launch(data);
const { app, page, call } = x;
try {
  await x.create();
  await check('Windows Hello is available on this PC', async () => (await call('hello:state')).available, await call('hello:state'));

  console.log('\n>> Windows asks for your fingerprint twice now (set up, then confirm).');
  await page.click('.sidebar [data-route=settings]');
  await page.click('[data-do=hello]');
  await page.fill('#dlg input[type=password]', PASSWORD);
  await page.click('#dlg button[type=submit]');
  await check('turned on in Settings', () => until(async () => (await call('hello:state')).on, WAIT), await page.textContent('#dlg .err').catch(() => ''));

  console.log('\n>> Locking. Windows asks for your fingerprint once more to unlock.');
  await page.keyboard.press('Control+l');
  await check('locked', () => until(async () => (await x.raw('stats').catch(() => ({}))).code === 'locked', 10000));
  await page.waitForFunction(() => document.querySelector('#g-hello') || !document.querySelector('#app')?.hidden, null, { timeout: WAIT });
  if (await page.$('#g-hello:not([disabled])')) await page.click('#g-hello').catch(() => {});
  await check('unlocked with the fingerprint', () => until(async () => (await x.raw('stats')).ok, WAIT));
  await check('activity log names Windows Hello', async () => (await call('activity:list', null)).some((a) => a.action === 'vault.unlocked' && /Hello/.test(a.detail)));
  await check('turned off again, key removed from Windows', async () => (await call('hello:off')).on === false);
} catch (e) {
  await check('run completed', false, e.message);
} finally {
  await app.close().catch(() => {});
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
}
finish();
