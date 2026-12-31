// The free version's limit in the real app (BONI_PLUS=on). Run: xvfb-run -a node test/plus-e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, PASSWORD, check, launch, tempDir, sleep, until, results } from './harness.mjs';
import testKey from './test-key.js';

const tmp = tempDir('docubot-plus-');
const data = path.join(tmp, 'data');
const shots = path.join(ROOT, 'test', '.tmp', 'plus');
fs.mkdirSync(shots, { recursive: true });
const file = (dir, n) => {
  fs.mkdirSync(path.join(tmp, dir), { recursive: true });
  const f = path.join(tmp, dir, `Note ${n}.txt`);
  fs.writeFileSync(f, `Invoice number ${n} from the ${dir} folder`);
  return f;
};
const count = async (call) => (await call('docs:list', {})).rows.length;
let x = await launch(data);
try {
  await x.create();
  await x.call('import:paths', [1, 2, 3, 4].map((n) => file('before', n)), {});
  await x.idle();
  await check('switched off: nothing is limited', (await x.call('plus:get')).full);
  await x.app.close();

  x = await launch(data, { env: { BONI_PLUS: 'on' } });
  const { app, page, call } = x;
  await testKey.accept(app, { documents: 3 });
  await app.evaluate(({ shell }) => void (shell.openExternal = async (u) => (globalThis.opened = u)));
  await page.waitForSelector('.intro, #gate:not([hidden]) #pw');
  if (await page.$('.intro')) await x.skipIntro(true);
  await x.unlock();
  await page.waitForSelector('#app:not([hidden])');
  let p = await call('plus:get');
  await check('earlier documents do not count', !p.full && p.used === 0, p);
  let r = await call('import:paths', [1, 2, 3, 4, 5].map((n) => file('new', n)), {});
  await check('three are added, two are not', r.added.length === 3 && r.left === 2 && (await count(call)) === 7, r);
  await x.idle();
  await check('the files that were not added are untouched', fs.existsSync(path.join(tmp, 'new', 'Note 5.txt')));
  await check('everything stored can still be read', (await call('docs:text', r.added[0])).includes('Invoice'));
  await check('restoring from the trash always works', async () => {
    await call('docs:trash', [r.added[0]]);
    await call('docs:restore', [r.added[0]]);
    return (await count(call)) === 7;
  });

  await check('combining stored documents always works', async () => {
    const c = await call('docs:combine', r.added.slice(0, 2), 'Both');
    await x.idle();
    return c.id > 0;
  });
  const base = await count(call);

  const watched = path.dirname(file('scanner', 1));
  await app.evaluate(({ dialog }, d) => void (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] })), watched);
  await call('watch:add');
  await check('new files in a watched folder wait', until(async () => (await call('plus:get')).waiting === 1));
  await check('and the app says so', until(async () => /waiting/.test(await page.textContent('#toast'))));
  await check('the waiting file is still there', fs.existsSync(path.join(watched, 'Note 1.txt')) && (await count(call)) === base);

  await app.evaluate(({ dialog }, f) => void (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), file('new', 6));
  await page.keyboard.press('Control+o');
  await page.waitForSelector('#dlg[open]');
  await page.screenshot({ path: path.join(shots, '1-full.png') });
  await page.click('#dlg [type=submit]');
  await check('the button leads to the price page', until(async () => (await app.evaluate(() => globalThis.opened)) === 'https://bonitool.com/pricing'));
  await page.click('.sidebar [data-route=settings]');
  await page.waitForSelector('[data-do=plus]');
  await page.locator('[data-do=plus]').scrollIntoViewIfNeeded();
  await sleep(300);
  await page.screenshot({ path: path.join(shots, '2-settings.png') });

  await testKey.link(app, `bonidms://key/${testKey.key(['bonidms'])}`);
  await check('the link in the e-mail unlocks it', until(async () => (await call('plus:get')).full));
  await check('and the waiting file is added by itself', until(async () => (await count(call)) === base + 1));
  r = await call('import:paths', [7, 8, 9].map((n) => file('new', n)), {});
  await check('no limit any more', r.added.length === 3 && !r.left, r);
  await check('no errors in the console', x.errors.filter((e) => !/404/.test(e)).length === 0, x.errors);
} catch (e) {
  await check('run completed', false, e.stack);
  await x.page.screenshot({ path: path.join(shots, 'error.png') }).catch(() => {});
}
await x.app.close().catch(() => {});
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${results.pass} passed, ${results.fail} failed`);
process.exit(results.fail ? 1 : 0);
