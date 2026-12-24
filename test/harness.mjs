// Starts BoniDMS with an own, temporary data folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright';

export const ROOT = path.join(import.meta.dirname, '..');
export const PASSWORD = 'only-for-tests Wolke Tisch 42';
export const results = { pass: 0, fail: 0 };
export async function check(name, ok, extra) {
  let good = false;
  try {
    good = typeof ok === 'function' ? await ok() : ok;
  } catch (e) {
    extra = e.message;
  }
  results[good ? 'pass' : 'fail']++;
  console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${good ? '' : `  → ${extra === undefined ? '' : JSON.stringify(extra)}`}`);
  return good;
}
export const tempDir = (n = 'docubot-test-') => fs.mkdtempSync(path.join(os.tmpdir(), n));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (fn, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await fn()) return true;
  return false;
};

export async function launch(dir, { exe = null, env = {} } = {}) {
  const app = await _electron.launch({
    ...(exe ? { executablePath: exe, args: [] } : { args: [ROOT] }),
    env: { ...process.env, DOCUBOT_DATA_DIR: dir, DOCUBOT_WATCH_POLL_MS: '700', DOCUBOT_WATCH_SETTLE_MS: '300', ...env },
  });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    page = app.windows().find((w) => w.url().endsWith('/index.html'));
    if (!page) await sleep(100);
  }
  // Nobody touches the mouse during a test; without this BoniDMS would lock itself.
  await app.evaluate(({ powerMonitor }) => {
    powerMonitor.getSystemIdleTime = () => globalThis.idleSeconds || 0;
  });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.stack));
  page.setDefaultTimeout(15000);
  /** Calls the main process like the interface does; answers {ok, value|code, message}. */
  const raw = (channel, ...args) => page.evaluate(([c, a]) => window.docubot.call(c, ...a), [channel, args]);
  const call = async (channel, ...args) => {
    const r = await raw(channel, ...args);
    if (!r.ok) throw new Error(`${channel}: ${r.message}`);
    return r.value;
  };
  const idle = async (ms = 180000) => {
    const end = Date.now() + ms;
    for (;;) {
      const s = await call('stats');
      const { rows } = await call('docs:list', {});
      if (!s.progress && rows.every((r) => r.state !== 'pending')) return rows;
      if (Date.now() > end) throw new Error(`still reading: ${JSON.stringify(s.progress)}`);
      await sleep(300);
    }
  };
  const submit = () => page.click('#gate button[type=submit]');
  /** Closes the slides that introduce BoniDMS. */
  const skipIntro = async (never = false) => {
    await page.waitForSelector('.intro');
    if (never) await page.check('.intro-hide');
    await page.click('[data-intro=skip]');
    await page.waitForSelector('.intro', { state: 'detached' });
  };
  /** The setup up to the choice of protection. */
  const setup = async ({ folder = null, mode = 'copy' } = {}) => {
    if (await page.waitForSelector('.intro, #gate:not([hidden]) form').then((el) => el.evaluate((x) => x.classList.contains('intro')))) await skipIntro();
    await page.check(`input[name=storage][value=${folder ? 'folder' : 'vault'}]`);
    await submit();
    await page.waitForSelector('#s-mode');
    if (folder) {
      await choose(folder);
      await page.click('#s-pick');
      await page.waitForFunction((f) => document.querySelector('#s-root').textContent === f, folder);
      await page.check('#s-accept');
    }
    await page.selectOption('#s-mode', mode);
    await submit();
    await page.waitForSelector('input[name=protect]');
  };
  const create = async ({ protect = 'password', ...where } = {}) => {
    if (!(await page.$('input[name=protect]'))) await setup(where);
    await page.check(`input[name=protect][value=${protect}]`);
    if (protect === 'password' || protect === 'both') {
      await page.fill('#pw', PASSWORD);
      await page.fill('#pw2', PASSWORD);
    } else if (protect === 'none') await page.check('#p-accept');
    await submit();
    await page.waitForSelector('#g-key');
    const key = await page.textContent('#g-key');
    await page.check('#g-ok');
    await submit();
    await page.waitForSelector('#app:not([hidden])');
    return key;
  };
  const unlock = async (pw = PASSWORD) => {
    if (await page.waitForSelector('.intro, #gate:not([hidden]) #pw').then((el) => el.evaluate((n) => n.classList.contains('intro')))) await skipIntro(true);
    await page.waitForSelector('#pw');
    await page.fill('#pw', pw);
    await submit();
  };
  /** Answers the choice of protection after a password with "keep it as it is". */
  const keep = async () => {
    await page.click('#g-keep');
    await page.waitForSelector('#app:not([hidden])');
  };
  /** The next open/save dialog answers with these paths. */
  const choose = (...paths) => app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: p });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: p[0] });
  }, paths);
  return { app, page, raw, call, idle, create, setup, skipIntro, unlock, keep, choose, errors };
}
export function finish() {
  console.log(`\n${results.pass} passed, ${results.fail} failed`);
  process.exit(results.fail ? 1 : 0);
}
