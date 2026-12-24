'use strict';
// Documents in normal folders, file names, protection without a password, languages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const cfg = require('../../src/main/config');
const { Vault, readHeader } = require('../../src/main/vault');
const { Pipeline } = require('../../src/main/pipeline');
const { Organizer } = require('../../src/main/organizer');
const { patiently } = require('../../src/main/patient');
const { Backup, findBackups, restore, verifyVault } = require('../../src/main/backup');
const { fillPattern, newCode, patternProblem, targetOf } = require('../../src/main/naming');
const { v } = require('../../src/main/security');

const PW = 'correct horse battery';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'docubot-folder-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));

async function setup(name, more = {}) {
  const d = path.join(tmp, name);
  const root = path.join(d, 'Documents');
  fs.mkdirSync(root, { recursive: true });
  const vault = new Vault(path.join(d, 'index'));
  const key = await vault.create(PW);
  const conf = { ...cfg.settings, storage: 'folder', folderRoot: root, backupKeep: 3, ...more };
  const discarded = [];
  const logs = [];
  const log = (m) => logs.push(m);
  const pipeline = new Pipeline({ vault, processor: null, settings: () => conf, log, discard: async (f) => (discarded.push(f), fs.rmSync(f)) });
  pipeline.pump = () => {};
  const organizer = new Organizer({ vault, settings: () => conf, log });
  const tree = () => fs.readdirSync(root, { recursive: true }).filter((f) => fs.statSync(path.join(root, f)).isFile()).map((f) => f.replaceAll('\\', '/')).sort();
  return { d, root, vault, key, conf, pipeline, organizer, discarded, logs, tree };
}
const add = async (x, name, text) => (await x.pipeline.importOne(name, Buffer.from(text), {})).id;
const blobs = async (x) => (await x.vault.listFiles()).length;

test('names: patterns, missing parts, codes', () => {
  const p = '{code}_{date}_{name}';
  assert.equal(fillPattern(p, { code: 'INV', date: '2026-03-14', name: 'Power bill' }), 'INV_2026-03-14_Power bill');
  assert.equal(fillPattern(p, { code: 'INV', name: 'Power bill' }), 'INV_Power bill');
  assert.equal(fillPattern('{correspondent} - {name}', { name: 'A' }), 'A');
  assert.equal(fillPattern('{name} [{ref}]', { name: 'A' }), 'A');
  for (const bad of ['{code}', '{name}/{date}', '{name}{nope}', '{name', 'x:{name}']) assert.ok(patternProblem(bad), bad);
  assert.equal(patternProblem(p), null);
  assert.equal(newCode('Invoice', new Set()), 'INV');
  assert.equal(newCode('Invoice', new Set(['INV'])), 'INO');
  assert.equal(newCode('Рахунок', new Set()), 'РАХ');
  assert.equal(newCode('A', new Set()), 'AXX');
  const doc = { name: 'scan.pdf', ext: 'pdf', title: 'A/B: ..\\..\\evil', type: 'In/voice', code: 'INV', docDate: null, addedAt: '2026-01-02T10:00:00Z', inbox: 0 };
  const t = targetOf(doc, cfg.settings);
  assert.ok(!/[\\/:]/.test(t.dir + t.base), 'a title can never leave the folder');
  assert.ok(t.base.startsWith('INV_2026-01-02_'));
  assert.throws(() => v.code('AB'));
  assert.equal(v.code('ab1'), 'AB1');
});

test('folder mode: import, inbox, filing, renaming, original names', async () => {
  const x = await setup('basic');
  const id = await add(x, 'scan_0042.txt', 'power bill');
  await x.organizer.sync();
  assert.deepEqual(x.tree(), ['_Inbox/scan_0042.txt']);
  assert.equal(await blobs(x), 0, 'no second, encrypted copy stays');
  const { store } = x.vault;
  assert.equal((await x.vault.readFile(store.version(id).blob)).toString(), 'power bill');
  store.update([id], { type: 'Invoice', docDate: '2026-03-14', title: 'Power bill', inbox: false });
  await x.organizer.sync();
  assert.deepEqual(x.tree(), ['Invoice/INV_2026-03-14_Power bill.txt']);
  assert.ok(!fs.existsSync(path.join(x.root, '_Inbox')), 'empty folders go');
  // Same name twice, a foreign file in the way, code and category changes, original names.
  fs.writeFileSync(path.join(x.root, 'Invoice', 'INV_2026-03-14_Power bill (2).txt'), 'somebody else’s');
  const b = await add(x, 'b.txt', 'second');
  store.update([b], { type: 'Invoice', docDate: '2026-03-14', title: 'Power bill', inbox: false });
  await x.organizer.sync();
  assert.deepEqual(x.tree(), ['Invoice/INV_2026-03-14_Power bill (2).txt', 'Invoice/INV_2026-03-14_Power bill (3).txt', 'Invoice/INV_2026-03-14_Power bill.txt']);
  assert.equal(await x.organizer.sync(), 0, 'nothing moves twice');
  const type = store.findName('type', 'Invoice');
  store.setTypeCode(type.id, 'BIL');
  assert.throws(() => store.setTypeCode(type.id, 'CON'), /already belongs/);
  store.rename('type', type.id, 'Bills');
  await x.organizer.sync();
  assert.ok(x.tree().includes('Bills/BIL_2026-03-14_Power bill.txt'));
  x.conf.naming = 'original';
  await x.organizer.sync();
  assert.ok(x.tree().includes('Bills/scan_0042.txt') && x.tree().includes('Bills/b.txt'));
  assert.ok(x.tree().includes('Invoice/INV_2026-03-14_Power bill (2).txt'), 'files of others are never touched');
  // Without a category.
  store.update([b], { type: null });
  await x.organizer.sync();
  assert.ok(x.tree().includes('Other/b.txt'));
  assert.equal((await verifyVault(x.vault)).problems.length, 0);
  x.vault.lock();
});

test('folder mode: move takes the original away only after a verified copy', async () => {
  const x = await setup('move', { importMode: 'move' });
  const src = path.join(x.d, 'letter.txt');
  fs.writeFileSync(src, 'dear sir');
  const r = await x.pipeline.importPaths([src]);
  assert.equal(r.added.length, 1);
  assert.deepEqual(x.discarded, [src]);
  // A duplicate keeps its original.
  fs.writeFileSync(src, 'dear sir');
  assert.equal((await x.pipeline.importPaths([src])).duplicates.length, 1);
  assert.ok(fs.existsSync(src));
  // A damaged stored copy keeps the original too.
  const src2 = path.join(x.d, 'other.txt');
  fs.writeFileSync(src2, 'other');
  x.vault.hashFile = async () => 'different';
  await x.pipeline.importPaths([src2]);
  assert.ok(fs.existsSync(src2));
  x.vault.lock();
});

test('folder mode: trash and older versions are encrypted, restore brings the file back', async () => {
  const x = await setup('trash');
  const id = await add(x, 'a.txt', 'secret one');
  await x.organizer.sync();
  await x.pipeline.addVersion(id, 'a.txt', Buffer.from('secret two'));
  await x.organizer.sync();
  assert.deepEqual(x.tree(), ['_Inbox/a.txt']);
  assert.equal(fs.readFileSync(path.join(x.root, '_Inbox', 'a.txt'), 'utf8'), 'secret two');
  assert.equal(await blobs(x), 1, 'the older version');
  x.vault.store.trash([id]);
  await x.organizer.sync();
  assert.deepEqual(x.tree(), []);
  assert.equal(await blobs(x), 2);
  for (const { file } of await x.vault.listFiles()) assert.ok(!fs.readFileSync(file).includes('secret'));
  x.vault.store.restore([id]);
  await x.organizer.sync();
  assert.deepEqual(x.tree(), ['_Inbox/a.txt']);
  // Deleted for good before the organizer had a chance to act.
  x.vault.store.trash([id]);
  for (const f of x.vault.store.purge([id])) await x.vault.deleteFile(f);
  assert.deepEqual(x.tree(), []);
  assert.equal(await blobs(x), 0);
  x.vault.lock();
});

test('folder mode: files edited, moved or deleted by other programs', async () => {
  const x = await setup('outside');
  const { store } = x.vault;
  const [a, b, c] = [await add(x, 'a.txt', 'aaa'), await add(x, 'b.txt', 'bbbb'), await add(x, 'c.txt', 'ccccc')];
  store.update([a, b, c], { type: 'Letter', inbox: false });
  x.conf.naming = 'original';
  await x.organizer.sync();
  const at = (f) => path.join(x.root, f);
  const before = store.version(a).blob;
  fs.writeFileSync(at('Letter/a.txt'), 'aaa and more');
  fs.mkdirSync(at('Contract'));
  await patiently(async () => fs.renameSync(at('Letter/b.txt'), at('Contract/my name.txt')));
  fs.rmSync(at('Letter/c.txt'));
  const r = await x.organizer.refresh();
  assert.deepEqual(r, { changed: 1, found: 1, missing: 1 });
  assert.notEqual(store.version(a).blob, before);
  assert.equal(store.version(a).state, 'pending');
  assert.equal(store.doc(b).type, 'Contract', 'moved into another category');
  await x.organizer.sync();
  assert.ok(fs.existsSync(at('Contract/my name.txt')), 'stays where the person put it');
  store.update([b], { title: 'New title' });
  await x.organizer.sync();
  assert.ok(fs.existsSync(at('Contract/b.txt')), 'until its details change in BoniDMS');
  await assert.rejects(x.vault.readFile(store.version(c).blob), (e) => e.code === 'missing');
  // The drive is not connected: nothing is lost, nothing is created.
  await patiently(async () => fs.renameSync(x.root, `${x.root}-away`));
  store.update([b], { title: 'Another' });
  assert.equal(await x.organizer.sync(), 0);
  assert.equal(x.organizer.offline, true);
  assert.ok(!fs.existsSync(x.root));
  await patiently(async () => fs.renameSync(`${x.root}-away`, x.root));
  x.vault.lock();
});

test('switching between vault and folder keeps every document', async () => {
  const x = await setup('switch', { storage: 'vault' });
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push(await add(x, `f${i}.txt`, `text ${i}`));
  await x.organizer.sync();
  assert.deepEqual(x.tree(), []);
  x.conf.storage = 'folder';
  assert.equal(await x.organizer.sync(), 5);
  assert.equal(x.tree().length, 5);
  assert.equal(await blobs(x), 0);
  const other = path.join(x.d, 'Elsewhere');
  fs.mkdirSync(other);
  x.conf.folderRoot = other;
  assert.equal(await x.organizer.sync(), 5);
  assert.deepEqual(x.tree(), []);
  x.conf.storage = 'vault';
  assert.equal(await x.organizer.sync(), 5);
  assert.deepEqual(fs.readdirSync(other), []);
  assert.equal(await blobs(x), 5);
  assert.equal((await verifyVault(x.vault)).problems.length, 0);
  // Locked in the middle: it carries on later.
  x.conf.storage = 'folder';
  const place = x.vault.exportFile.bind(x.vault);
  let n = 0;
  x.vault.exportFile = async (...args) => {
    await place(...args);
    if (++n === 2) x.vault.lock();
  };
  await x.organizer.sync();
  delete x.vault.exportFile;
  await x.vault.unlock(PW);
  await x.organizer.sync();
  assert.equal(fs.readdirSync(path.join(other, '_Inbox')).length, 5);
  assert.equal((await verifyVault(x.vault)).problems.length, 0);
  assert.equal(await blobs(x), 0);
  x.vault.lock();
});

test('backup of a folder is encrypted and restores, also with the recovery key', async () => {
  const x = await setup('backup');
  const [a] = [await add(x, 'a.txt', 'plain words'), await add(x, 'gone.txt', 'gone soon')];
  await x.organizer.sync();
  const dir = path.join(x.d, 'bak');
  fs.mkdirSync(dir);
  const backup = new Backup({ vault: x.vault, settings: () => x.conf, log: () => {}, organizer: x.organizer });
  assert.deepEqual(await backup.run(dir), { files: 2, copied: 2, missing: 0 });
  fs.writeFileSync(path.join(x.root, '_Inbox', 'a.txt'), 'plain words, edited');
  fs.rmSync(path.join(x.root, '_Inbox', 'gone.txt'));
  assert.deepEqual(await backup.run(dir), { files: 2, copied: 1, missing: 0 }, 'the backup still has the deleted file');
  for (const f of fs.readdirSync(dir, { recursive: true })) if (fs.statSync(path.join(dir, f)).isFile()) assert.ok(!fs.readFileSync(path.join(dir, f)).includes('plain words'));
  await assert.rejects(backup.run(x.root), /outside/);
  x.vault.lock();
  await restore(findBackups(dir)[0], x.key, x.vault.dir);
  await x.vault.unlock(PW);
  assert.equal((await x.vault.readFile(x.vault.store.version(a).blob)).toString(), 'plain words, edited');
  await x.organizer.sync();
  assert.deepEqual(x.tree(), ['_Inbox/a.txt', '_Inbox/gone.txt'], 'an identical file is taken over, not doubled');
  x.vault.lock();
});

test('protection: none and Windows Hello only, and back to a password', async () => {
  const vault = new Vault(path.join(tmp, 'protect'));
  await assert.rejects(vault.create(null), /protected/);
  await assert.rejects(vault.create(null, { slots: async () => { throw new Error('cancelled'); } }), /cancelled/);
  assert.ok(!vault.exists(), 'cancelling Windows Hello leaves nothing behind');
  let kept;
  const key = await vault.create(null, { slots: (_id, master) => (kept = Buffer.from(master)) });
  assert.equal(readHeader(vault.dir).password, null);
  assert.equal(vault.hasPassword, false);
  vault.lock();
  await assert.rejects(vault.unlock(PW), (e) => e.code === 'nopassword');
  await vault.unlockWith({ account: kept }, 'test');
  await assert.rejects(vault.setProtection({ account: crypto.randomBytes(32) }, PW), (e) => e.code === 'wrong');
  // To Windows Hello only.
  const tpm = crypto.randomBytes(32);
  const sign = async (ch) => crypto.createHmac('sha512', tpm).update(ch).digest();
  let slot;
  await vault.setProtection({ account: kept }, null, { slots: async (id, master) => (slot = await Vault.wrapForHello(id, master, sign)) });
  vault.lock();
  await vault.unlockWithHello(slot, sign);
  await vault.checkPassword({ hello: slot, sign });
  // To a password.
  await vault.setProtection({ hello: slot, sign }, PW);
  vault.lock();
  await vault.unlock(PW);
  await assert.rejects(vault.setProtection('wrong password', null, { slots: () => {} }), (e) => e.code === 'wrong');
  vault.lock();
  await vault.resetPassword(key, `${PW} new`);
  vault.lock();
});
