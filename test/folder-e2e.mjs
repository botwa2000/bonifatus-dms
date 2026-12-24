// Normal folder instead of the vault, protection choices, introduction, languages: the real program.
// node test/folder-e2e.mjs ["<folder for screenshots>"]
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, launch, PASSWORD, tempDir, until } from './harness.mjs';

const shots = process.argv[2] && path.resolve(process.argv[2]);
const locales = path.join(import.meta.dirname, '..', 'src', 'locales');

const run = async (name, fn) => {
  const tmp = tempDir(`docubot-${name}-`);
  const open = [];
  const start = async (dir = 'data', opts = {}) => {
    const x = await launch(path.join(tmp, dir), opts);
    open.push(x);
    x.shot = async (n) => shots && (await x.page.waitForTimeout(450), x.page.screenshot({ path: path.join(shots, `${n}.png`) }));
    return x;
  };
  try {
    await fn({ tmp, start });
    await check(`${name}: no errors in the console`, open.every((x) => !x.errors.filter((e) => !/404/.test(e)).length), open.flatMap((x) => x.errors));
  } catch (e) {
    await check(`${name}: run completed`, false, e.stack);
    if (shots) await open.at(-1)?.page.screenshot({ path: path.join(shots, `error-${name}.png`) }).catch(() => {});
  }
  for (const x of open) await x.app.close().catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
};
const files = (root) => (fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }).filter((f) => fs.statSync(path.join(root, f), { throwIfNoEntry: false })?.isFile()).map((f) => f.replaceAll('\\', '/')).sort() : []);
const invoice = 'Stadtwerke Musterstadt GmbH\nRechnung\nRechnungsnummer: RE-77\nRechnungsdatum: 14.03.2026\nGesamtbetrag: 124,95 EUR\n';

const folderMode = () => run('folder', async ({ tmp, start }) => {
  const root = path.join(tmp, 'My papers');
  const src = path.join(tmp, 'scan_0042.txt');
  fs.mkdirSync(root);
  fs.writeFileSync(src, invoice);
  const x = await start();
  const { page, call, app } = x;
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (f) => ((globalThis.trashed ||= []).push(f), process.getBuiltinModule('fs').rmSync(f));
    shell.openPath = async (f) => ((globalThis.opened = f), '');
    shell.showItemInFolder = (f) => (globalThis.shown = f);
  });
  await x.skipIntro();
  await page.check('input[name=storage][value=folder]');
  await page.click('#gate button[type=submit]');
  await page.waitForSelector('#s-example:not(:empty)');
  await check('example of the pattern', async () => (await page.textContent('#s-example')) === 'Invoice\\INV_2026-03-14_Electricity bill.pdf', await page.textContent('#s-example'));
  await page.fill('#s-pattern', '{code}-{nonsense}');
  await check('a wrong pattern is explained', () => until(async () => (await page.getAttribute('#s-example', 'class')).includes('danger')));
  await page.fill('#s-pattern', '{code}_{date}_{name}');
  await x.shot('20-folder-setup');
  await page.click('#g-back');
  await x.setup({ folder: root, mode: 'move' });
  await x.create();
  await page.waitForSelector('#view-page .empty');
  await check('categories instead of folders in the sidebar', async () => (await page.locator('#nav-folders [data-type]').count()) === 11 && !(await page.isVisible('#nav-add-folder')));

  await call('import:paths', [src], { folderId: null, keepFolders: false });
  const [doc] = await x.idle();
  await check('waits in the inbox folder with its own name', () => until(() => files(root).join() === '_Inbox/scan_0042.txt'), files(root));
  await check('moved: the original went to the Recycle Bin', async () => !fs.existsSync(src) && (await app.evaluate(() => globalThis.trashed.length)) === 1);
  await check('category and date are suggested', doc.type === 'Invoice' && doc.docDate === '2026-03-14', doc);
  await page.click('.sidebar [data-route=inbox]');
  await page.click('.lrow .name');
  await page.waitForSelector('#d-place b');
  await check('shows where it will be filed', /^Will be filed as Invoice\\INV_2026-03-14_/.test(await page.textContent('#d-place')), await page.textContent('#d-place'));
  await page.fill('[data-f=title]', 'Strom');
  await page.press('[data-f=title]', 'Tab');
  await check('the new name shows at once', () => until(async () => (await page.textContent('#d-place')).endsWith('INV_2026-03-14_Strom.txt')));
  await x.shot('21-folder-document');
  await page.click('[data-a=file]');
  await check('filed by category and pattern', () => until(() => files(root).join() === 'Invoice/INV_2026-03-14_Strom.txt'), files(root));
  await check('the file is readable in other programs', fs.readFileSync(path.join(root, 'Invoice/INV_2026-03-14_Strom.txt'), 'utf8') === invoice);

  await page.click('.sidebar [data-route=types]');
  await page.waitForSelector('.code');
  await x.shot('22-categories');
  const invoiceType = (await call('names:list', 'type')).find((n) => n.name === 'Invoice');
  await page.click(`[data-id="${invoiceType.id}"] [data-more]`);
  await page.click('.menu [role=menuitem]:has-text("Change code")');
  await page.fill('#dlg input', 'bil');
  await page.click('#dlg [type=submit]');
  await check('changing a code renames the files', () => until(() => files(root).join() === 'Invoice/BIL_2026-03-14_Strom.txt'), files(root));

  await call('docs:openExternal', doc.id, null);
  await check('opens the file itself, no copy', async () => (await app.evaluate(() => globalThis.opened)).endsWith('BIL_2026-03-14_Strom.txt'));
  await call('docs:showInFolder', doc.id);
  await check('show in folder', async () => (await app.evaluate(() => globalThis.shown)).endsWith('BIL_2026-03-14_Strom.txt'));
  fs.appendFileSync(path.join(root, 'Invoice/BIL_2026-03-14_Strom.txt'), 'Nachtrag Tomaten');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible()).emit('focus'));
  await check('a change made outside becomes searchable', () => until(async () => (await call('docs:list', { text: 'Tomaten' })).rows.length === 1));
  const other = path.join(tmp, 'watch');
  fs.mkdirSync(path.join(root, 'sub'));
  await x.choose(path.join(root, 'sub'));
  await check('the folder itself cannot be watched', async () => !(await x.raw('watch:add')).ok);
  fs.rmdirSync(path.join(root, 'sub'));
  await x.choose(path.join(tmp, 'data', 'vault'));
  await check('the vault cannot be the folder', async () => !(await x.raw('storage:pickRoot')).ok);
  await check('without accepting the risk nothing changes', async () => (await call('storage:set', { storage: 'vault' })).moved === 1 && !(await x.raw('storage:set', { storage: 'folder' })).ok);
  await check('back in the vault, folder empty', files(root).length === 0, files(root));

  await page.click('.sidebar [data-route=settings]');
  await page.click('[data-do=storage]');
  await page.check('#dlg input[name=storage][value=folder]');
  await x.choose(root);
  await page.click('#s-pick');
  await page.selectOption('#s-naming', 'original');
  await page.check('#s-accept');
  await x.shot('23-storage-dialog');
  await page.click('#dlg [type=submit]');
  await check('switched in Settings, original names', () => until(() => files(root).join() === 'Invoice/scan_0042.txt'), files(root));
  await x.shot('24-settings');
  await call('docs:trash', [doc.id]);
  await check('the trash is not in the folder', () => until(() => files(root).length === 0));
  await check('nothing is reported as damaged', async () => (await call('vault:verify')).problems.length === 0);
  fs.rmSync(other, { recursive: true, force: true });
});

const protection = () => run('protection', async ({ tmp, start }) => {
  let x = await start('data', { env: { DOCUBOT_TEST_HELLO: '1' } });
  await x.setup();
  await x.page.check('input[name=protect][value=none]');
  await x.shot('25-risks');
  await x.page.click('#gate button[type=submit]');
  await check('risks have to be accepted', async () => (await x.page.isVisible('#p-accept')) && !(await x.raw('vault:create', { storage: 'vault', importMode: 'copy', naming: 'original', protect: 'none' })).ok);
  const key = await x.create({ protect: 'none' });
  await check('no lock button', !(await x.page.isVisible('#nav-lock')));
  await x.call('vault:lock');
  await check('does not lock itself', async () => (await x.raw('stats')).ok);
  const saved = fs.readFileSync(path.join(tmp, 'data', 'prefs.json'), 'utf8');
  await check('the key is stored only encrypted by Windows', /"account"/.test(saved) && !/master/.test(saved));
  await x.app.close();

  x = await start('data', { env: { DOCUBOT_TEST_HELLO: '1' } });
  await check('the slides come again until switched off', () => x.skipIntro(true).then(() => true));
  await x.page.waitForSelector('#app:not([hidden])');
  await check('opens by itself', async () => (await x.call('vault:state')).unlocked);
  await x.page.click('.sidebar [data-route=settings]');
  await x.page.click('[data-do=protect]');
  await x.page.check('#dlg input[name=protect][value=password]');
  await x.page.fill('#p1', PASSWORD);
  await x.page.fill('#p2', PASSWORD);
  await x.page.click('#dlg [type=submit]');
  await check('changed to a password', () => until(async () => (await x.call('vault:state')).protection === 'password' && (await x.page.isVisible('#nav-lock'))));
  await check('the Windows key is gone', !/"key"/.test(JSON.stringify(JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'prefs.json'), 'utf8')).account ?? null)));
  await check('changing needs the password', async () => !(await x.raw('protect:set', { protect: 'none', acceptOpen: true }, 'wrong password 1234')).ok);
  await x.call('protect:set', { protect: 'hello' }, PASSWORD);
  await check('changed to Windows Hello only', async () => (await x.call('vault:state')).protection === 'hello');
  await check('Windows Hello cannot be switched off then', async () => !(await x.raw('hello:off')).ok);
  await x.call('vault:lock');
  await x.page.waitForSelector('#gate:not([hidden]) #g-hello, #app:not([hidden])');
  await check('no password field', !(await x.page.isVisible('#pw')));
  if (await x.page.isVisible('#g-hello')) await x.page.click('#g-hello').catch(() => {});
  await check('opens with Windows Hello', () => until(async () => (await x.raw('stats')).ok));
  await x.app.close();

  // Another PC or Windows account: only the recovery key helps.
  const p = path.join(tmp, 'data', 'prefs.json');
  const prefs = JSON.parse(fs.readFileSync(p, 'utf8'));
  delete prefs.hello;
  fs.writeFileSync(p, JSON.stringify(prefs));
  x = await start('data');
  await x.page.waitForSelector('#rk');
  await check('slides stay away after "do not show again"', !(await x.page.$('.intro')));
  await x.shot('26-recovery');
  await x.page.fill('#rk', key);
  await x.page.fill('#pw', PASSWORD);
  await x.page.fill('#pw2', PASSWORD);
  await x.page.click('#gate button[type=submit]');
  await x.keep();
  await check('the recovery key opens it and sets a password', async () => (await x.call('vault:state')).protection === 'password');
});

/** A main folder with one subfolder for each car, flat or employer: imported as it is and usable at every level. */
const nested = () => run('nested', async ({ tmp, start }) => {
  const papers = { Cars: { 'BMW 320': ['insurance', 'repair'], 'VW Golf': ['purchase'] }, Immo: { 'Flat Berlin': ['rent'], 'Flat Munich': ['heating', 'tax'] }, Jobs: { Siemens: ['contract'], Bosch: ['payslip'] } };
  for (const [main, subs] of Object.entries(papers)) for (const [sub, names] of Object.entries(subs)) {
    fs.mkdirSync(path.join(tmp, 'src', main, sub), { recursive: true });
    for (const n of names) fs.writeFileSync(path.join(tmp, 'src', main, sub, `${n}.txt`), `${main} ${sub} ${n} paper`);
  }
  const x = await start();
  const { page, call } = x;
  await x.create();
  await call('import:paths', Object.keys(papers).map((m) => path.join(tmp, 'src', m)), { folderId: null, keepFolders: true });
  await x.idle();
  const folders = await call('folders:list');
  const id = (name, parent = null) => folders.find((f) => f.name === name && (f.parentId || null) === parent)?.id;
  await check('subfolders are kept below their main folder', Object.entries(papers).every(([m, subs]) => id(m) && Object.keys(subs).every((s) => id(s, id(m)))), folders);
  const count = async (f) => (await call('docs:list', f)).rows.length;
  await check('main folder shows all, subfolder only its own', async () => (await count({ folderId: id('Cars') })) === 3 && (await count({ folderId: id('BMW 320', id('Cars')) })) === 2 && (await count({ folderId: id('Immo') })) === 3);
  await check('search inside a main folder and by folder name', async () => (await count({ folderId: id('Immo'), text: 'heating' })) === 1 && (await count({ text: 'folder:cars' })) === 3);
  await page.click(`#nav-folders [data-folder="${id('Cars')}"]`);
  await page.waitForSelector('.lrow');
  await check('each document names its folder', () => until(async () => (await page.$$eval('.lrow [data-sub]', (l) => l.map((s) => s.textContent).sort().join())) === 'Cars › BMW 320,Cars › BMW 320,Cars › VW Golf'));
  await page.setViewportSize({ width: 1100, height: 520 });
  await page.waitForTimeout(300);
  await check('narrow window: titles still match the columns', () => page.evaluate(() => {
    const seen = (el) => [...el.children].filter((c) => c.offsetParent).map((c) => Math.round(c.getBoundingClientRect().left));
    return seen(document.querySelector('#list-cols')).join() === seen(document.querySelector('.lrow')).join();
  }));
  await page.setViewportSize({ width: 1400, height: 900 });
  await x.shot('33-nested');
  // New papers dropped while a folder is open go there; more subfolders can be added by hand.
  const flat = await call('folders:add', 'Flat Hamburg', id('Immo'));
  await check('a further subfolder', async () => (await call('folders:list')).some((f) => f.name === 'Flat Hamburg' && f.parentId === id('Immo')), flat);
});

/** Texts on screen that are still English although the language has a translation. */
const untranslated = (page, dict) => page.evaluate((d) => {
  const own = '.intro-lang, #g-lang, #ui-lang, .mono, .rows, .vlist, #nav-folders, code';
  const found = new Set();
  const look = (s) => s && typeof d[s] === 'string' && d[s] !== s && !Object.values(d).includes(s) && found.add(s);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!walk.currentNode.parentElement.closest(`${own}, script`)) look(walk.currentNode.data.trim());
  for (const a of ['title', 'aria-label', 'placeholder']) for (const el of document.querySelectorAll(`[${a}]`)) if (!el.closest(own)) look(el.getAttribute(a));
  return [...found];
}, dict);

const languages = () => run('languages', async ({ tmp, start }) => {
  const read = (l) => JSON.parse(fs.readFileSync(path.join(locales, `${l}.json`), 'utf8'));
  const x = await start();
  const { page, call } = x;
  await page.waitForSelector('.intro');
  const pick = async (l) => {
    await page.selectOption('.intro-lang', l);
    await page.waitForFunction((id) => document.documentElement.lang === id && document.querySelector('.intro'), l);
  };
  for (const l of fs.readdirSync(locales).map((f) => f.slice(0, 2))) {
    await pick(l);
    await check(`${l}: slides`, async () => !(await untranslated(page, read(l))).length, await untranslated(page, read(l)));
    // Long words must not break the layout.
    await check(`${l}: slides fit`, () => page.evaluate(() => [...document.querySelectorAll('.intro-slide')].every((s) => s.scrollWidth <= s.clientWidth + 1)));
    if (l === 'uk') await x.shot('27-slides-uk');
  }
  await pick('de');
  await x.shot('28-slides-de');
  const de = read('de');
  const clean = async (name) => check(`German: ${name}`, async () => !(await untranslated(page, de)).length, await untranslated(page, de));
  await x.skipIntro();
  await clean('storage choice');
  await x.setup();
  await clean('protection choice');
  await x.shot('29-setup-de');
  await x.create();
  await call('vault:lock');
  await page.waitForSelector('#g-protect');
  await clean('lock screen');
  await page.click('#g-protect');
  await x.unlock();
  await page.waitForSelector('#g-keep');
  await clean('choice after the password');
  await x.shot('32-choice-de');
  await x.keep();
  await check('categories start in German', async () => (await call('names:list', 'type')).some((n) => n.name === de.Invoice));
  fs.writeFileSync(path.join(tmp, 'a.txt'), invoice);
  await call('import:paths', [path.join(tmp, 'a.txt')], { folderId: null, keepFolders: false });
  await x.idle();
  for (const r of ['home', 'inbox', 'due', 'favorites', 'trash', 'correspondents', 'types', 'tags', 'reports', 'help', 'settings']) {
    await page.click(`.sidebar [data-route=${r}]`);
    await page.waitForTimeout(250);
    await clean(r);
    if (['home', 'help', 'settings', 'types'].includes(r)) await x.shot(`30-de-${r}`);
  }
  for (const b of ['storage', 'protect', 'password', 'recovery']) {
    await page.click(`[data-do=${b}]`);
    await page.waitForSelector('#dlg[open]');
    await clean(`dialog ${b}`);
    await page.keyboard.press('Escape');
  }
  await page.click('[data-do=rules]');
  await page.click('[data-new]');
  await clean('rule');
  await page.keyboard.press('Escape');
  await page.click('.sidebar [data-route=inbox]');
  await page.click('.lrow .name');
  await page.waitForSelector('.dpage img, .doc-none p');
  for (const tab of ['details', 'text', 'history']) {
    await page.click(`[data-tab=${tab}]`);
    await page.waitForTimeout(250);
    await clean(`document, ${tab}`);
  }
  await page.click('[data-a=more]');
  await clean('menu');
  await x.shot('31-de-document');
  await page.keyboard.press('Escape');
  await check('errors in German', async () => (await x.raw('types:code', 1, '??')).message.startsWith(de['Invalid input: {reason}.'].split('{')[0]));
  await page.keyboard.press('Escape');
  await page.click('.sidebar [data-route=settings]');
  await page.selectOption('#ui-lang', 'fr');
  await page.waitForFunction(() => document.documentElement.lang === 'fr' && !document.querySelector('#app').hidden);
  await check('the language changes without unlocking again', async () => (await page.textContent('.sidebar [data-route=inbox] .grow')) === read('fr').Inbox);
});

await Promise.all([folderMode(), protection(), nested(), ...(fs.readdirSync(locales).length ? [languages()] : [])]);
finish();
