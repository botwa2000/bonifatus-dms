// The whole app like a user sees it: npm run test:e2e [-- screenshot folder]
import fs from 'node:fs';
import path from 'node:path';
import { check, finish, launch, PASSWORD, sleep, tempDir, until } from './harness.mjs';
import { DATE, DUE, iso, makeFixtures, pdf } from './fixtures.mjs';

const shots = process.argv[2];
if (shots) fs.mkdirSync(shots, { recursive: true });
const tmp = tempDir();
const data = path.join(tmp, 'data');
const docs = path.join(tmp, 'docs');
const out = path.join(tmp, 'out');
const bak = path.join(tmp, 'backup');
const watch = path.join(tmp, 'scanner');
[docs, out, bak, watch].forEach((d) => fs.mkdirSync(d));
let x = await launch(data, { env: { DOCUBOT_TEST_HELLO: '1' } }); // Windows Hello answered by the test stand-in
let { app, page, call } = x;
const shot = async (n) => shots && (await page.waitForTimeout(350), page.screenshot({ path: path.join(shots, `${n}.png`) }));
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible())?.setSize(1360, 860));
  await page.waitForSelector('.intro');
  for (let i = 1; i <= 5; i++) {
    await shot(`00-slide-${i}`);
    if (i < 5) await page.click('[data-intro=next]');
  }
  await check('five slides introduce BoniDMS', async () => (await page.locator('.intro-slide').count()) === 5 && (await page.getAttribute('.intro-slide:nth-child(5)', 'aria-hidden')) === 'false');
  await page.click('[data-intro=next]');
  await page.waitForSelector('input[name=storage]');
  await shot('00-storage');
  await x.setup();
  await shot('00-protection');
  await page.fill('#pw', 'short');
  await check('weak password is explained', () => until(async () => (await page.textContent('.strength span')).length > 5));
  await page.click('#pw', { button: 'right' });
  const pwMenu = await page.$$eval('.menu [role=menuitem] span', (s) => s.map((x) => x.textContent));
  await check('password field menu: suggest and paste, no copy', pwMenu.includes('Suggest a strong password') && pwMenu.includes('Paste') && !pwMenu.includes('Copy'), pwMenu);
  await page.click('.menu [role=menuitem]:has-text("Suggest a strong password")');
  await check('suggested password fills both fields and passes the rules', () =>
    until(async () => {
      const [a, b] = [await page.inputValue('#pw'), await page.inputValue('#pw2')];
      return a.length >= 25 && a === b && !(await call('vault:checkPassword', a));
    }));
  await check('suggestions differ', (await call('vault:suggestPassword')) !== (await call('vault:suggestPassword')));
  await page.click('#pw', { button: 'right' });
  await page.click('.menu [role=menuitem]:has-text("Paste")');
  await page.fill('#pw', PASSWORD);
  await shot('01-setup');
  const key = await x.create();
  await check('recovery key has 150 bits', /^([0-9A-Z]{5}-){5}[0-9A-Z]{5}$/.test(key.trim()), key);
  await page.waitForSelector('#view-page .empty');
  await shot('02-empty');

  await makeFixtures(docs, page);
  const r = await call('import:paths', [docs], { folderId: null, keepFolders: true });
  await check('supported files added, others skipped', r.added.length === 10 && r.skipped.length === 1, { added: r.added.length, skipped: r.skipped });
  await shot('03-reading');
  const rows = await x.idle();
  const by = (name) => rows.find((d) => d.title.toLowerCase().includes(name)) || {};
  console.log(rows.map((d) => `   ${d.ext} | ${d.title} | ${d.type} | ${d.correspondent} | ${d.docDate} | ${d.dueDate} | ${d.amount} | ${d.state}`).join('\n'));
  const bill = rows.find((d) => d.ext === 'pdf' && d.amount) || {};
  const b = await call('docs:get', bill.id);
  await check('invoice: amount', b.amount === 12495 && b.currency === 'EUR', [b.amount, b.currency]);
  await check('invoice: dates', b.docDate === iso(DATE) && b.dueDate === iso(DUE), [b.docDate, b.dueDate]);
  await check('invoice: type, sender, number, IBAN', /invoice/i.test(b.type) && /Stadtwerke/.test(b.correspondent) && b.ref === 'RE-2025-00417' && /^DE89/.test(b.iban), b);
  await check('invoice: pages and folder', b.pages === 3 && !!b.folderId, [b.pages, b.folderId]);
  const find = async (text) => (await call('docs:list', { text })).rows;
  await check('OCR of a photo', async () => (await find('Kaution Obergeschoss')).length === 1);
  await check('OCR of a scanned PDF', async () => (await find('Hausratversicherung')).length === 1);
  await check('Word text', async () => (await find('Unterlagen Zeugnisse')).length === 1);
  await check('Excel text', async () => (await find('Februar 1310')).length === 1);
  await check('text with umlauts', async () => (await find('äpfel')).length === 1 && (await find('apfel')).length === 1);
  await check('web page text', async () => (await find('Seriennummer 4711')).length === 1);
  await check('TIFF is read', async () => (await find('Fahrzeugschein Kennzeichen')).length === 1);
  await check('mail and its attachment', async () => (await find('Reiseunterlagen')).length === 1 && (await find('Abflug')).length === 1, (await find('Teneriffa')).map((d) => d.title));
  await check('broken PDF is kept and reported', async () => !!(await call('docs:get', by('kaputt').id)).problem, by('kaputt'));
  await check('search operators', async () => (await find('type:invoice from:stadtwerke amount:>100 is:inbox -kaution')).length === 1);
  const again = await call('import:paths', [path.join(docs, 'notiz.txt')], { folderId: null, keepFolders: true });
  await check('duplicates are recognised', again.duplicates.length === 1 && !again.added.length, again);
  await shot('04-overview');

  // ---------- list ----------
  await page.click('[data-route=all]');
  await page.waitForSelector('.lrow');
  await check('list shows all documents', async () => (await page.locator('.lrow').count()) === rows.length, rows.length);
  await check('screenshots are possible unless switched off in Settings', async () => {
    const hidden = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible()).isContentProtected());
    const before = await hidden();
    await call('settings:set', { hideFromCapture: true });
    const on = await hidden();
    await call('settings:set', { hideFromCapture: false });
    return !before && on && !(await hidden());
  });
  const heads = () => page.$$eval('#list-cols > *', (l) => l.map((h) => h.innerText.trim()).filter(Boolean).join());
  await check('every column has a title', async () => (await heads()) === 'Title,Correspondent,Category,Date,Amount,Status', await heads());
  await check('titles stand above their columns', () => page.evaluate(() => {
    const cells = [...document.querySelector('.lrow').children];
    return [...document.querySelector('#list-cols').children].every((h, i) => i < 2 || Math.abs(h.getBoundingClientRect().left - cells[i].getBoundingClientRect().left) < 2 && Math.abs(h.getBoundingClientRect().right - cells[i].getBoundingClientRect().right) < 2);
  }));
  const sorted = async (by, want) => {
    // A narrow window has no category column (the build server's screen is small): the sort list does it there.
    if (await page.isVisible(`#list-cols [data-sort=${by}]`)) await page.click(`#list-cols [data-sort=${by}]`);
    else await page.selectOption('#sort', by);
    return until(async () => (await page.inputValue('#sort')) === by && (await want()));
  };
  const cell = (n) => page.evaluate((i) => [...document.querySelectorAll('.lrow')].sort((a, b) => a.dataset.i - b.dataset.i).map((r) => r.children[i].innerText.trim()), n);
  const filled = (l) => l.filter(Boolean);
  await check('a click on a title sorts: category, then date both ways', async () => (await sorted('type', async () => {
    const l = filled(await cell(4));
    return l.length > 2 && l.join() === [...l].sort().join();
  })) && (await sorted('date', async () => true)) && (await sorted('oldest', async () => true)) && (await sorted('title', async () => true)) && (await sorted('amount', async () => !!(await cell(6))[0])));
  await page.selectOption('#sort', 'added');
  await shot('05-list');
  await page.fill('#search-input', 'Musterstadt');
  await check('search as you type with snippets', () => until(async () => (await page.locator('.lrow mark').count()) > 0));
  await shot('06-search');
  await page.fill('#search-input', 'stadtw');
  await page.waitForSelector('.sug');
  await page.press('#search-input', 'ArrowDown');
  await page.press('#search-input', 'Enter');
  await check('suggestion becomes a filter', () => until(async () => (await page.locator('.token').count()) === 1 && (await page.locator('.lrow').count()) === 1));
  await page.click('#btn-filters');
  await page.click('#f-clear');
  await page.waitForFunction((n) => document.querySelectorAll('.lrow').length === n, rows.length);
  await shot('07-filters');
  await page.click('#btn-filters');
  await page.click('[data-size=medium]');
  await page.waitForSelector('.dcard');
  await check('previews have pictures', () => until(async () => page.evaluate(() => [...document.querySelectorAll('.dcard img')].filter((i) => i.naturalWidth > 50).length >= 8)));
  await shot('08-cards');
  await page.click('[data-size=list]');

  // ---------- document ----------
  await page.fill('#search-input', 'Stromlieferung');
  await page.waitForFunction(() => document.querySelectorAll('.lrow').length === 1);
  await page.click('.lrow .name');
  await page.waitForSelector('.dpage img');
  await check('page picture is drawn', () => until(() => page.evaluate(() => { const i = document.querySelector('.dpage img'); return i.naturalWidth > 100 && i.naturalWidth >= i.clientWidth * 0.95; })));
  await check('text can be selected and hits are marked', () => until(() => page.evaluate(() => document.querySelectorAll('.words span').length >= 12 && document.querySelectorAll('.words i').length >= 1)));
  await shot('09-document');
  await page.fill('[data-f=title]', 'Strom Jahresabrechnung');
  await page.press('[data-f=title]', 'Tab');
  await page.fill('.tag-add', 'wohnung');
  await page.press('.tag-add', 'Enter');
  await check('edits are saved', () => until(async () => {
    const d = await call('docs:get', b.id);
    return d.title === 'Strom Jahresabrechnung' && d.tags.includes('wohnung');
  }));
  for (const name of ['Tax document', 'Real estate']) {
    await page.fill('.type-add', name);
    await page.press('.type-add', 'Enter');
    await page.waitForSelector(`[data-untype="${name}"]`);
  }
  const main = (await call('docs:get', b.id)).type;
  await check('a document has several categories', async () => {
    const d = await call('docs:get', b.id);
    return !!main && main !== 'Real estate' && ['Tax document', 'Real estate'].every((n) => d.moreTypes.includes(n));
  });
  await check('and is found under each of them', async () => {
    for (const q of [`type:"${main}"`, 'type:tax', 'type:"real estate"', `type:"${main}" type:tax type:"real estate"`]) if (!(await find(q)).some((d) => d.id === b.id)) return false;
    return true;
  });
  await shot('09-categories');
  await page.fill('.type-add', 'Medical');
  await page.press('.type-add', 'Enter');
  await page.click('[data-untype="Medical"]');
  await check('a further category can be removed', () => until(async () => !(await call('docs:get', b.id)).moreTypes.includes('Medical') && (await page.locator('[data-untype="Medical"]').count()) === 0));
  await page.fill('[data-f=amount]', '1.234,50');
  await page.press('[data-f=amount]', 'Tab');
  await check('typed amount is understood', () => until(async () => (await call('docs:get', b.id)).amount === 123450));
  await page.click('[data-tab=text]');
  await check('text tab', () => until(async () => /Gesamtbetrag/.test(await page.textContent('.side-body'))));
  await page.click('[data-tab=history]');
  await check('history tab', () => until(async () => /Version 1/.test(await page.textContent('.side-body'))));
  await shot('10-history');
  const v2 = path.join(tmp, 'neu.pdf');
  fs.writeFileSync(v2, await pdf(['Korrigierte Rechnung', 'Sonderzeichenwort']));
  await x.choose(v2);
  await page.click('[data-new]');
  await check('new version', () => until(async () => (await call('docs:get', b.id)).version === 2));
  await x.idle();
  await check('new version is searchable, old text is gone', async () => (await find('Sonderzeichenwort')).length === 1 && (await find('Stromlieferung')).length === 0);
  await call('docs:useVersion', b.id, 1);
  await x.idle();
  await check('old version restored', async () => (await find('Stromlieferung')).length === 1);

  // Printing: the system dialog is replaced, the pages are real.
  await app.evaluate(({ app: a }) => {
    a.on('web-contents-created', (_e, c) => {
      c.print = async (_o, cb) => {
        globalThis.printed = await c.executeJavaScript('[...document.images].filter((i) => i.naturalWidth > 500).length');
        cb(true);
      };
    });
  });
  await call('docs:print', b.id);
  await check('printing has all pages', async () => (await app.evaluate(() => globalThis.printed)) === 3);

  // Opening in another program and saving back.
  await app.evaluate(({ shell }) => {
    shell.openPath = async (p) => ((globalThis.opened = p), '');
  });
  const noteId = (await find('Einkaufsliste'))[0].id;
  await call('docs:openExternal', noteId, null);
  const opened = await app.evaluate(() => globalThis.opened);
  await check('temporary copy for another program', fs.existsSync(opened) && fs.readFileSync(opened, 'utf8').startsWith('Einkaufsliste'), opened);
  await sleep(1500);
  fs.writeFileSync(opened, 'Einkaufsliste geändert Tomaten');
  await page.waitForSelector('#dlg[open]', { timeout: 20000 });
  await page.click('#dlg [type=submit], #dlg .btn-primary');
  await check('changes come back as a new version', () => until(async () => (await call('docs:get', noteId)).version >= 2));
  await page.click('[data-a=back]');
  await page.waitForSelector('#toolbar:not([hidden])');

  // ---------- workflows ----------
  await page.click('.sidebar [data-route=inbox]');
  await page.waitForFunction(() => document.querySelectorAll('.lrow').length > 4);
  await page.hover('.lrow');
  await page.click('.lrow .tick');
  await page.locator('.lrow').nth(2).click({ modifiers: ['Shift'] });
  await check('range selection', async () => /3 selected/.test(await page.textContent('#selbar')));
  await shot('11-selection');
  const before = (await call('stats')).inbox;
  await page.click('[data-sel=file]');
  await check('filing several', () => until(async () => (await call('stats')).inbox === before - 3));
  const two = [b.id, (await find('Kaution'))[0].id];
  const comb = await call('docs:combine', two, 'Zusammen');
  await x.idle();
  await check('combine into one PDF', async () => (await call('docs:get', comb.id)).pages === 4, comb);
  await check('a combined PDF does not count amounts twice', async () => (await call('docs:get', comb.id)).amount === null);
  const folder = (await call('folders:list'))[0].id;
  await call('rules:save', { id: null, enabled: true, name: 'Reisen', all: true, when: [{ field: 'text', op: 'contains', value: 'teneriffa' }], then: { type: null, correspondent: null, folderId: folder, tags: ['urlaub'], file: true } });
  await call('rules:save', { id: null, enabled: true, name: 'Urlaub', all: true, when: [{ field: 'text', op: 'contains', value: 'teneriffa' }], then: { type: null, types: ['Travel', 'Tax document'], correspondent: null, folderId: null, tags: [], file: false } });
  await call('docs:applyRules', null);
  await check('rules add categories', async () => (await find('type:travel type:tax')).length === 2, (await find('type:travel')).map((d) => [d.type, d.moreTypes]));
  await page.click('.sidebar [data-route=all]');
  await page.waitForSelector('.lrow');
  await page.click('#btn-filters');
  const typeId = async (n) => (await call('names:list', 'type')).find((z) => z.name === n).id;
  for (const n of ['Tax document', 'Real estate']) await page.click(`#filters [data-key=types][data-val="${await typeId(n)}"]`);
  const either = await page.waitForFunction(() => document.querySelectorAll('.lrow').length).then((h) => h.jsonValue());
  await page.click('#f-all-types');
  await check('filter: only documents in all chosen categories', () => until(async () => (await page.locator('.lrow').count()) === 1 && either > 1 && /Real estate/.test(await page.textContent('.lrow .opt'))), either);
  await shot('07-all-categories');
  await page.click('#f-clear');
  await page.click('#btn-filters');
  await check('rules', async () => (await find('tag:urlaub')).length === 2, (await find('tag:urlaub')).length);
  for (const [route, sel] of [['correspondents', '.rows'], ['types', '.rows'], ['tags', '.rows'], ['reports', '.hbar'], ['due', '.lrow'], ['help', '.help .steps'], ['settings', '.set-row']]) {
    await page.click(`.sidebar [data-route=${route}]`);
    await page.waitForSelector(`${sel} >> visible=true`);
    await shot(`12-${route}`);
  }
  const openTextErr = await call('app:openText', 'nothing.txt').then(() => 'opened', (e) => e.message);
  await check('Privacy and Licences buttons reach the app', /invalid/i.test(openTextErr), openTextErr);
  await page.click('[data-do=rules]');
  await page.click('[data-edit]');
  await page.waitForSelector('#dlg .cond');
  await shot('13-rule');
  await page.keyboard.press('Escape');
  await page.click('.sidebar [data-route=settings]');
  await page.click('[data-do=activity]');
  await page.click('[data-check]');
  await check('activity log is intact', () => until(async () => /complete and unchanged/.test(await page.textContent('#toast'))));
  await shot('14-activity');

  // ---------- trash, protection ----------
  await call('docs:update', [noteId], { protectedUntil: iso(new Date(Date.now() + 864e6)) });
  await check('protected document cannot be deleted', async () => (await call('docs:trash', [noteId])).protected === 1);
  await call('docs:trash', [comb.id]);
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0 });
  });
  const files = () => fs.readdirSync(path.join(data, 'vault', 'files'), { recursive: true }).filter((f) => f.endsWith('.dbx')).length;
  const n0 = files();
  await page.click('.sidebar [data-route=trash]');
  await page.click('#empty-trash');
  await check('emptying the trash deletes the file', () => until(() => files() === n0 - 1, 5000), [n0, files()]);

  // ---------- export, backup, watched folder ----------
  await app.evaluate(({ shell }) => {
    shell.openPath = async () => '';
  });
  await x.choose(out);
  await call('export:docs', [b.id]);
  const exported = fs.readdirSync(out);
  await check('export is identical to the original', exported.length === 1 && fs.readFileSync(path.join(out, exported[0])).equals(fs.readFileSync(path.join(docs, 'Haus/Strom/stromrechnung.pdf'))), exported);
  await check('export everything', async () => (await call('export:all', PASSWORD)) === (await call('stats')).docs);
  await check('export everything needs the password', async () => !(await x.raw('export:all', 'wrong password here')).ok);
  await x.choose(bak);
  await call('backup:chooseDir');
  await check('backup', async () => (await call('backup:run')).files > 8);
  await check('second backup copies only what is new', async () => (await call('backup:run')).copied === 0);
  await check('vault check finds no problem', async () => (await call('vault:verify')).problems.length === 0);
  await x.choose(watch);
  await call('watch:add');
  const w = (await call('watch:list'))[0];
  await call('watch:after', w.id, 'trash');
  fs.writeFileSync(path.join(watch, 'scan001.pdf'), await pdf(['Zeugnis Grundschule', 'Musterkind']));
  await check('watched folder adds a new scan', () => until(async () => (await find('Grundschule')).length === 1));
  await check('original moved away after import', () => until(() => !fs.existsSync(path.join(watch, 'scan001.pdf'))));
  await call('watch:remove', w.id);

  // ---------- lock, password, restore ----------
  await page.keyboard.press('Control+l');
  await page.waitForSelector('#gate:not([hidden]) #pw');
  await shot('15-locked');
  await check('locked: nothing is answered', async () => (await x.raw('docs:list', {})).code === 'locked');
  await check('temporary copies are gone', !fs.existsSync(opened));
  await x.unlock('this is the wrong one');
  await check('wrong password', () => until(async () => (await page.textContent('.err')).length > 3));
  await x.unlock();
  await page.waitForSelector('#app:not([hidden])');
  await check('unlocked again with all documents', async () => (await call('stats')).docs === rows.length + 1, (await call('stats')).docs);

  // Windows Hello (the test stand-in answers instead of a fingerprint reader); every other way: protect-e2e.mjs
  await check('Windows Hello needs the right password', async () => (await x.raw('hello:on', 'not the password')).code === 'wrong');
  await page.click('.sidebar [data-route=settings]');
  await page.click('[data-do=hello]');
  await page.fill('#dlg input[type=password]', PASSWORD);
  await page.click('#dlg button[type=submit]');
  await check('Windows Hello can be turned on in Settings', () => until(async () => (await call('hello:state')).on));
  await check('Settings show Windows Hello as on', () => until(async () => (await page.getAttribute('[data-do=hello]', 'aria-checked')) === 'true'));
  await check('a wrong activation key is refused and not kept', async () => !(await x.raw('key:set', 'BONIDMS-ABC')).ok && (await call('key:get')).status === 'none');
  await page.keyboard.press('Control+l');
  // With BoniDMS in front, the unlock screen asks Windows Hello at once; otherwise its button does.
  await page.waitForFunction(() => document.querySelector('#g-hello') || !document.querySelector('#app')?.hidden);
  if (await page.$('#g-hello:not([disabled])')) await page.click('#g-hello').catch(() => {});
  await page.waitForSelector('#app:not([hidden])');
  await check('unlocked with Windows Hello', async () => (await call('stats')).docs === rows.length + 1);
  await check('Windows Hello unlock is in the activity log', async () => (await call('activity:list', null)).some((a) => a.action === 'vault.unlocked' && /Hello/.test(a.detail || '')), (await call('activity:list', null)).slice(0, 3));
  await check('Windows Hello can be turned off', async () => (await call('hello:off')).on === false);
  await page.keyboard.press('Control+l');
  await page.waitForSelector('#gate:not([hidden]) #pw');
  await check('without Windows Hello the password is asked', async () => !(await page.$('#g-hello')));
  await x.unlock();
  await page.waitForSelector('#app:not([hidden])');
  await check('turned off on purpose: not offered again', async () => (await call('hello:state')).ask === false);
  await call('settings:set', { theme: 'dark' });
  await page.reload();
  await page.waitForSelector('.tiles');
  await shot('16-dark-overview');
  await page.click('.sidebar [data-route=all]');
  await page.waitForSelector('.lrow');
  await shot('17-dark-list');
  await page.click('.lrow .name');
  await page.waitForSelector('.dpage img, .doc-none button');
  await shot('18-dark-document');
  await check('no errors in the console', x.errors.filter((e) => !/404/.test(e)).length === 0, x.errors);
  await app.close();

  // A lost PC: new data folder, vault from the backup.
  x = await launch(path.join(tmp, 'data2'));
  ({ app, page, call } = x);
  await x.skipIntro();
  await page.click('#g-restore');
  await x.choose(bak);
  await page.click('#g-find');
  await page.waitForSelector('form:not([hidden]) #g-which');
  await shot('19-restore');
  await page.fill('#pw', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForSelector('#g-forgot', { timeout: 60000 });
  await page.click('#g-forgot');
  await page.fill('#rk', key.toLowerCase().replaceAll('-', ' '));
  await page.fill('#pw', `${PASSWORD} neu`);
  await page.fill('#pw2', `${PASSWORD} neu`);
  await page.click('button[type=submit]');
  await x.keep();
  await check('restored vault opened with the recovery key', async () => (await call('docs:list', { text: 'Stromlieferung' })).rows.length === 1);
  await check('restored vault is complete', async () => (await call('vault:verify')).problems.length === 0);
} catch (e) {
  await check('run completed', false, e.stack);
  if (shots) await page.screenshot({ path: path.join(shots, 'error.png') }).catch(() => {});
  console.log(x.errors, fs.existsSync(path.join(data, 'docubot.log')) ? fs.readFileSync(path.join(data, 'docubot.log'), 'utf8').slice(-3000) : '');
}
await app.close().catch(() => {});
fs.rmSync(tmp, { recursive: true, force: true });
finish();
