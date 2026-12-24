// Validators, names, rules, export, backup and restore (without Electron).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sec = require('../../src/main/security');
const { Vault } = require('../../src/main/vault');
const { Pipeline, ruleMatches, typeByWords, moreTypesByWords, vote, GENERIC_NAME } = require('../../src/main/pipeline');
const { Backup, findBackups, restore, verifyVault } = require('../../src/main/backup');
const { Exporter, csvCell, exportName } = require('../../src/main/exporter');

const PW = 'only-for-tests Wolke Tisch 42';
const dir = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'docubot-unit-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }));
  return d;
};

test('file names: nothing dangerous survives', () => {
  assert.equal(sec.safeFileName('../../etc/passwd'), 'etc passwd');
  assert.equal(sec.safeFileName('CON'), '_CON');
  assert.equal(sec.safeFileName('a\u202Efdp.exe'), 'a fdp.exe');
  assert.equal(sec.safeFileName('...'), 'Document');
  assert.equal(sec.safeFileName('x. . '), 'x');
  for (const n of [`${'a'.repeat(191)}.bat.txt`, `${'a'.repeat(250)}.txt`, 'x.exe', 'x.txt', '..\\..\\x.txt', 'x.TXT', 'x.txt:evil.exe', '.txt']) {
    const s = sec.safeDocName(n, 'txt');
    assert.ok(s.endsWith('.txt') && s.length <= 200 && !/[\\/:]/.test(s), s);
  }
  assert.equal(sec.safeDocName('Rechnung 12.txt', 'txt'), 'Rechnung 12.txt');
  assert.equal(sec.allowedExt('x.exe'), null);
  assert.equal(sec.allowedExt('x.PDF'), 'pdf');
  assert.equal(sec.allowedExt('x.constructor'), null);
});

test('log lines are free of names and paths', () => {
  assert.equal(sec.redact("ENOENT: no such file, open 'C:\\Users\\x\\Scheidung.pdf'"), "ENOENT: no such file, open '…'");
  assert.equal(sec.redact('“Scheidung” cannot be read'), "'…' cannot be read");
});

test('validators', () => {
  const { v } = sec;
  const no = (fn) => assert.throws(fn, sec.ValidationError);
  no(() => v.id('1'));
  no(() => v.id(0));
  no(() => v.ids([1, 2], 1));
  no(() => v.date('2025-02-30'));
  no(() => v.date('99999-01-01'));
  assert.equal(v.date('2024-02-29'), '2024-02-29');
  no(() => v.patch({ amount: 1.5 }));
  no(() => v.patch({ currency: 'XXX' }));
  assert.deepEqual(v.patch({ evil: 1 }), {});
  no(() => v.filter({ is: ['x'] }));
  no(() => v.settingsPatch({ theme: 'x' }));
  assert.deepEqual(v.settingsPatch({ backupDir: 'C:\\x' }), {});
  no(() => v.paths(['\\\\server\\share']));
  no(() => v.paths(['relative']));
  no(() => v.rule({ name: 'x', enabled: true, all: true, when: [], then: {} }));
});

test('app pages resolve only inside the renderer folder', () => {
  assert.ok(sec.resolveAppFile('app://docubot/index.html'));
  for (const u of ['app://docubot/%2e%2e/main/main.js', 'app://docubot/..%5cmain', 'app://docubot/c:/x', 'app://evil/index.html', 'app://docubot/%00', 'nonsense']) {
    const f = sec.resolveAppFile(u);
    assert.ok(!f || sec.isInside(f, sec.RENDERER_DIR), u);
  }
  assert.equal(sec.isInside('D:\\x', 'C:\\x'), false);
  assert.equal(sec.isInside('C:\\vault2', 'C:\\vault'), false);
});

test('rules, type recognition, learning', () => {
  const r = { enabled: true, all: true, when: [{ field: 'text', op: 'contains', value: 'Stadt  werke' }, { field: 'title', op: 'not', value: 'alt' }] };
  assert.ok(ruleMatches(r, { text: 'die STADT\nWERKE', title: 'neu' }));
  assert.ok(!ruleMatches(r, { text: 'die STADT WERKE', title: 'Altes' }));
  assert.ok(ruleMatches({ ...r, all: false }, { text: '', title: 'neu' }));
  assert.ok(!ruleMatches({ ...r, enabled: false }, { text: 'stadt werke', title: '' }));
  assert.equal(typeByWords([{ name: 'A', words: ['rechnung'] }, { name: 'B', words: ['vertrag', 'laufzeit'] }], 'Vertrag mit Laufzeit, siehe Rechnung'), 'B');
  assert.equal(typeByWords([{ name: 'A', words: [] }], 'x'), null);
  const own = [...require('../../src/main/config').defaults.types, { name: 'Real estate', words: ['hausgeld'] }];
  assert.deepEqual(moreTypesByWords(own, 'Sehr geehrte Damen, Rechnung, Rechnungsnummer 7', 'Contract'), [], 'one common word is not enough');
  assert.deepEqual(moreTypesByWords(own, 'Rechnung über Hausgeld, Finanzamt, Steuerbescheid', 'Invoice'), ['Tax document', 'Real estate']);
  assert.equal(vote([{ t: 1 }, { t: 1 }, { t: 2 }], (d) => d.t), 1);
  assert.equal(vote([{ t: 1 }], (d) => d.t), null);
  assert.ok(GENERIC_NAME.test('scan001') && GENERIC_NAME.test('IMG 20240101 1234') && !GENERIC_NAME.test('Mietvertrag'));
});

test('CSV cells cannot become formulas', () => {
  assert.equal(csvCell('=cmd|x'), "'=cmd|x");
  assert.equal(csvCell('-12,50'), '-12,50');
  assert.equal(csvCell('a;b"c'), '"a;b""c"');
  assert.equal(exportName({ id: 1, title: 'A/B', docDate: '2025-01-02', correspondent: '' }, '{date} {correspondent} {title}'), '2025-01-02 A B');
});

test('import, backup, loss, restore', async (t) => {
  const d = dir(t);
  const vault = new Vault(path.join(d, 'vault'));
  await vault.create(PW);
  const settings = () => ({ backupDir: path.join(d, 'bak'), backupKeep: 2, backupEveryDays: 1, exportPattern: '{title}', autoFill: true, currency: 'EUR' });
  const pipeline = new Pipeline({ vault, processor: null, settings, log: () => {} });
  pipeline.pump = () => {};
  const src = path.join(d, 'a.txt');
  fs.writeFileSync(src, 'one');
  const a = await pipeline.importOne('a.txt', src, {});
  assert.ok(a.id);
  assert.ok((await pipeline.importOne('copy.txt', src, {})).duplicate);
  assert.equal((await vault.listFiles()).length, 1, 'a duplicate leaves no file behind');
  await assert.rejects(pipeline.importOne('a.exe', Buffer.from('x'), {}), /not supported/);
  await assert.rejects(pipeline.importOne('a.pdf', Buffer.from('MZ12'), {}), /program/);
  await pipeline.addVersion(a.id, 'b.txt', Buffer.from('two'));
  assert.deepEqual(await pipeline.addVersion(a.id, 'b.txt', Buffer.from('two')), { same: true });

  fs.mkdirSync(path.join(d, 'bak'));
  const backup = new Backup({ vault, settings, log: () => {} });
  assert.deepEqual(await backup.run(path.join(d, 'bak')), { files: 2, copied: 2, missing: 0 });
  await pipeline.importOne('c.txt', Buffer.from('three'), {});
  assert.deepEqual(await backup.run(path.join(d, 'bak')), { files: 3, copied: 1, missing: 0 });
  await backup.run(path.join(d, 'bak'));
  const found = findBackups(path.join(d, 'bak'));
  assert.equal(found.length, 2, 'keeps as many as chosen');
  await assert.rejects(backup.run(path.join(d, 'vault')), /outside/);
  for (const f of fs.readdirSync(path.join(d, 'bak'), { recursive: true })) {
    const p = path.join(d, 'bak', f);
    if (fs.statSync(p).isFile()) assert.ok(!fs.readFileSync(p).includes('three'));
  }

  const exp = new Exporter({ vault, settings });
  fs.mkdirSync(path.join(d, 'out'));
  const r = await exp.everything(path.join(d, 'out'));
  assert.equal(r.count, 2);
  assert.ok(fs.existsSync(path.join(r.dir, 'Older versions')));
  assert.equal((await verifyVault(vault)).problems.length, 0);

  // One stored file is damaged: the check names it.
  const { file } = (await vault.listFiles())[0];
  const good = fs.readFileSync(file);
  const bad = Buffer.from(good);
  bad[bad.length - 1] ^= 1;
  fs.writeFileSync(file, bad);
  assert.equal((await verifyVault(vault)).problems.length, 1);
  vault.lock();

  const target = path.join(d, 'vault');
  await assert.rejects(restore(found[0], 'wrong password here', target));
  assert.ok(fs.existsSync(path.join(target, 'vault.json')), 'a failed restore changes nothing');
  const { aside } = await restore(found[0], PW, target);
  assert.ok(fs.existsSync(aside), 'the old vault is kept');
  await vault.unlock(PW);
  assert.equal((await verifyVault(vault)).problems.length, 0);
  assert.equal(vault.store.list({}).rows.length, 2);
  vault.lock();

  // A damaged backup is refused.
  const some = fs.readdirSync(path.join(found[0].root, 'files'), { recursive: true }).find((f) => f.endsWith('.dbx'));
  fs.writeFileSync(path.join(found[0].root, 'files', some), bad);
  await assert.rejects(restore(found[0], PW, target), /damaged/);
  await vault.unlock(PW);
  vault.lock();
});

test('a lock in the middle of background work does not stop it for good', async (t) => {
  const d = dir(t);
  const vault = new Vault(path.join(d, 'vault'));
  await vault.create(PW);
  let release;
  let runs = 0;
  const processor = {
    run: () => (++runs === 1 ? new Promise((_ok, bad) => (release = () => bad(new Error('stopped')))) : Promise.resolve({ pages: 1, ocr: false, text: 'fertig gelesen', thumb: Buffer.from([0xff, 0xd8]), found: {}, mail: null })),
    recycle() {},
  };
  const settings = () => ({ autoFill: true, currency: 'EUR', ocrLangs: ['deu'] });
  const p = new Pipeline({ vault, processor, settings, log: (m) => t.diagnostic(m) });
  const { id } = await p.importBytes('a.txt', Buffer.from('eins'), {});
  while (!release) await new Promise((r) => setTimeout(r, 10));
  vault.lock();
  await vault.unlock(PW);
  p.pump(); // what main.js does after unlocking, while the old work is still ending
  release();
  for (let i = 0; i < 100 && !vault.store.text(id); i++) await new Promise((r) => setTimeout(r, 20));
  assert.match(vault.store.text(id), /fertig gelesen/);
  vault.lock();
});

test('a missing or wrong index never costs documents', async (t) => {
  const d = dir(t);
  const vault = new Vault(path.join(d, 'vault'));
  await vault.create(PW);
  const add = async (n) => vault.store.addDoc({ title: n, name: `${n}.txt`, ext: 'txt', ...(await vault.addFile(Buffer.from(n))) });
  await add('eins');
  vault.lock();
  const db = path.join(d, 'vault', 'docubot.db');
  const old = fs.readFileSync(db);
  await vault.unlock(PW);
  for (const n of ['zwei', 'drei', 'vier', 'fünf']) await add(n);
  vault.lock();
  // An old index is put back: four documents are unknown to it, but must survive.
  const now = fs.readFileSync(db);
  fs.writeFileSync(db, old);
  await vault.unlock(PW);
  assert.equal(await vault.pruneOrphans(0), 0);
  assert.equal((await vault.listFiles()).length, 5);
  vault.lock();
  fs.rmSync(db);
  await assert.rejects(vault.unlock(PW), /missing/);
  assert.ok(!fs.existsSync(db), 'no empty index is created');
  fs.writeFileSync(db, now);
  await vault.unlock(PW);
  assert.equal(vault.store.list({}).rows.length, 5);
  // One real leftover is removed.
  await vault.addFile(Buffer.from('rest'));
  assert.equal(await vault.pruneOrphans(0), 1);
  vault.lock();
});

test('a vault that could not be created leaves nothing behind', async (t) => {
  const d = path.join(dir(t), 'vault');
  fs.mkdirSync(path.join(d, 'docubot.db-wal'), { recursive: true }); // SQLite cannot work here
  const vault = new Vault(d);
  const ok = await vault.create(PW).then(() => true, () => false);
  if (ok) return vault.lock();
  assert.ok(!vault.exists());
});
test('the window may ask exactly what the main process answers', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '../../src', f), 'utf8');
  const answers = [...read('main/ipc.js').matchAll(/\bhandle\('([\w:]+)'/g)].map((m) => m[1]);
  const allowed = [...read('preload/preload.js').matchAll(/'([a-zA-Z]\w*:\w+|stats|report)'/g)].map((m) => m[1]);
  assert.deepEqual(answers.filter((x) => !allowed.includes(x)), [], 'missing in preload.js');
  const asked = fs.readdirSync(path.join(__dirname, '../../src/renderer/js')).flatMap((f) => [...read(`renderer/js/${f}`).matchAll(/\bcall\('([\w:]+)'/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(asked)].filter((x) => !allowed.includes(x) || !answers.includes(x)), [], 'asked, but not answered');
});
