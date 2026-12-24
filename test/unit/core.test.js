'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const c = require('../../src/main/crypto');
const cfg = require('../../src/main/config');
const { Vault, passwordProblem, readHeader } = require('../../src/main/vault');
const { parse } = require('../../src/main/search');
const { openEncrypted } = require('../../src/main/native');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'docubot-unit-'));
const PW = 'correct horse battery';
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const dir = (n) => path.join(tmp, n);

test('files: round trip at all chunk boundaries, with the right hash', async () => {
  const key = c.randomKey();
  const n = cfg.crypto.chunkBytes;
  for (const size of [0, 1, n - 1, n, n + 1, 2 * n, 2 * n + 7]) {
    const data = crypto.randomBytes(size);
    const src = dir(`src${size}`);
    fs.writeFileSync(src, data);
    for (const [i, source] of [data, src].entries()) {
      const f = dir(`f${size}-${i}`);
      const r = await c.encryptTo(key, source, f);
      assert.equal(r.size, size);
      assert.equal(r.sha256, crypto.createHash('sha256').update(data).digest('hex'));
      assert.ok((await c.decryptToBuffer(key, f)).equals(data), `size ${size}`);
      assert.ok(!fs.existsSync(`${f}.part`));
    }
  }
});

test('files: any change, cut, extension or swap is detected', async () => {
  const key = c.randomKey();
  const n = cfg.crypto.chunkBytes;
  const f = dir('tamper');
  await c.encryptTo(key, crypto.randomBytes(3 * n), f);
  const good = fs.readFileSync(f);
  const refused = async (buf, why) => {
    fs.writeFileSync(f, buf);
    await assert.rejects(c.decryptToBuffer(key, f), c.CryptoError, why);
  };
  for (const at of [0, 5, 10, 30, 50, c.HEADER - 1, c.HEADER, c.HEADER + n + 20, good.length - 1]) {
    const b = Buffer.from(good);
    b[at] ^= 1;
    await refused(b, `bit flip at ${at}`);
  }
  const chunk = n + c.TAG;
  await refused(good.subarray(0, c.HEADER + 2 * chunk), 'last chunk removed');
  await refused(good.subarray(0, good.length - 1), 'one byte removed');
  await refused(Buffer.concat([good, good.subarray(c.HEADER, c.HEADER + chunk)]), 'chunk appended');
  await refused(Buffer.concat([good.subarray(0, c.HEADER), good.subarray(c.HEADER + chunk, c.HEADER + 2 * chunk), good.subarray(c.HEADER, c.HEADER + chunk), good.subarray(c.HEADER + 2 * chunk)]), 'chunks swapped');
  const other = dir('other');
  await c.encryptTo(key, crypto.randomBytes(3 * n), other);
  await refused(Buffer.concat([good.subarray(0, c.HEADER), fs.readFileSync(other).subarray(c.HEADER)]), 'body of another file');
  fs.writeFileSync(f, good);
  await assert.rejects(c.decryptToBuffer(c.randomKey(), f), c.CryptoError, 'wrong key');
  await c.decryptToBuffer(key, f);
});

test('files: size limit, no partial output, shredding', async () => {
  const key = c.randomKey();
  const f = dir('limit');
  await assert.rejects(c.encryptTo(key, Buffer.alloc(100), f, { maxBytes: 99 }), /too large/);
  assert.deepEqual(fs.readdirSync(tmp).filter((x) => x.startsWith('limit')), []);
  await c.encryptTo(key, Buffer.alloc(100), f);
  await c.shred(f);
  assert.ok(!fs.existsSync(f));
  await c.shred(f); // twice is fine
});

test('key derivation refuses weakened or excessive settings', () => {
  const ok = cfg.crypto.scrypt;
  c.checkKdf(ok);
  for (const k of [{ ...ok, N: 1024 }, { ...ok, N: ok.N + 1 }, { ...ok, N: 2 ** 30 }, { ...ok, r: 1 }, { ...ok, p: 0 }, null, { N: '131072', r: 8, p: 1 }]) assert.throws(() => c.checkKdf(k), c.CryptoError);
});

test('recovery key: format, entropy, forgiving input', () => {
  const keys = new Set(Array.from({ length: 200 }, c.newRecoveryKey));
  assert.equal(keys.size, 200);
  for (const k of keys) assert.match(k, /^([A-HJ-NP-Z2-9]{5}-){5}[A-HJ-NP-Z2-9]{5}$/);
  const [k] = keys;
  assert.equal(c.normalizeRecoveryKey(` ${k.toLowerCase().replace(/-/g, ' ')} `), k.replace(/-/g, ''));
  assert.equal(c.normalizeRecoveryKey(k.slice(1)), null);
});

test('password rules', () => {
  for (const bad of ['short', 'aaaaaaaaaaaaaaaa', 'password1234', 'Passwort2026!', '123456789012', 'qwertz123456!', 'abababababab']) assert.ok(passwordProblem(bad), bad);
  for (const ok of [PW, 'Blauer-Elefant-tanzt', 'xK9#mq2!vLp0z']) assert.equal(passwordProblem(ok), null, ok);
});

test('vault: full life cycle', async () => {
  const d = dir('vault');
  const vault = new Vault(d);
  const recovery = await vault.create(PW);
  assert.ok(vault.unlocked);
  const secret = 'TOPSECRETWORD in a letter';
  const stored = await vault.addFile(Buffer.from(secret));
  const id = vault.store.addDoc({ title: 'CONFIDENTIALTITLE', name: 'CONFIDENTIALNAME.txt', ext: 'txt', ...stored });
  vault.store.setText(id, secret);
  vault.lock();
  assert.equal(vault.keys, null);
  await assert.rejects(async () => vault.readFile(stored.blob), /locked/);

  // Nothing readable on disk, not even file names or the database format.
  const walk = (p) => fs.readdirSync(p, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(p, e.name)) : [path.join(p, e.name)]));
  for (const f of walk(d)) {
    const raw = fs.readFileSync(f).toString('latin1');
    for (const s of ['TOPSECRETWORD', 'CONFIDENTIAL', 'SQLite format', 'letter', PW, recovery]) assert.ok(!raw.includes(s) && !f.includes(s), `${s} found in ${f}`);
  }

  await assert.rejects(vault.unlock('wrong password 123'), /Wrong password/);
  await vault.unlock(PW);
  assert.equal((await vault.readFile(stored.blob)).toString(), secret);
  assert.equal(vault.store.doc(id).title, 'CONFIDENTIALTITLE');

  await assert.rejects(vault.changePassword('not the password', 'another good phrase'), /Wrong password/);
  await vault.changePassword(PW, 'another good phrase');
  vault.lock();
  await assert.rejects(vault.unlock(PW), /Wrong password/);
  await vault.unlock('another good phrase');
  vault.lock();

  await assert.rejects(vault.resetPassword(c.newRecoveryKey(), PW), /Wrong recovery key/);
  await vault.resetPassword(recovery.toLowerCase(), PW);
  const renewed = await vault.renewRecoveryKey(PW);
  vault.lock();
  await assert.rejects(vault.resetPassword(recovery, PW), /Wrong recovery key/);
  await vault.resetPassword(renewed, PW);
  assert.ok(vault.store.verifyActivity().ok);
  vault.lock();
});

test('vault: guessing is slowed down', async () => {
  const vault = new Vault(dir('guess'));
  await vault.create(PW);
  vault.lock();
  for (let i = 0; i < cfg.crypto.unlockDelayAfter; i++) await assert.rejects(vault.unlock(`wrong guess ${i} xyz`), /Wrong password/);
  await assert.rejects(vault.unlock(PW), /Too many attempts/);
  vault.blockedUntil = 0;
  await vault.unlock(PW);
  vault.lock();
});

test('vault: Windows Hello slot opens only with the same signature', async () => {
  // Stand-in for the TPM: a deterministic signature, as Windows Hello's RSA signatures are.
  const tpm = crypto.randomBytes(32);
  const sign = (k) => async (challenge) => crypto.createHmac('sha512', k).update(challenge).digest();
  const vault = new Vault(dir('hello'));
  await vault.create(PW);
  await assert.rejects(vault.helloSlot('not the password at all', sign(tpm)), /Wrong password/);
  const slot = await vault.helloSlot(PW, sign(tpm));
  assert.equal(slot.id, vault.headerId());
  assert.ok(!JSON.stringify(slot).includes(PW));
  vault.lock();
  await assert.rejects(vault.unlockWithHello(slot, sign(crypto.randomBytes(32))), (e) => e.code === 'hellogone');
  assert.equal(vault.unlocked, false);
  await assert.rejects(vault.unlockWithHello({ ...slot, id: 'f'.repeat(32) }, sign(tpm)), (e) => e.code === 'hello');
  await assert.rejects(vault.unlockWithHello(slot, async () => Buffer.alloc(8)), (e) => e.code === 'hello');
  await vault.unlockWithHello(slot, sign(tpm));
  assert.equal(vault.unlocked, true);
  // A new password keeps the slot working: it wraps the same master key.
  await vault.changePassword(PW, `${PW} two`);
  vault.lock();
  await vault.unlockWithHello(slot, sign(tpm));
  assert.equal(vault.unlocked, true);
  vault.lock();
});

test('vault: header and index tampering is refused', async () => {
  const d = dir('header');
  const vault = new Vault(d);
  await vault.create(PW);
  vault.lock();
  const file = path.join(d, 'vault.json');
  const good = fs.readFileSync(file, 'utf8');
  const weak = JSON.parse(good);
  weak.password.kdf.N = 2;
  fs.writeFileSync(file, JSON.stringify(weak));
  await assert.rejects(vault.unlock(PW), /key-derivation/);
  fs.writeFileSync(file, good.slice(0, 50));
  assert.throws(() => readHeader(d), /damaged/);
  fs.writeFileSync(file, good);
  const db = path.join(d, 'docubot.db');
  const raw = fs.readFileSync(db);
  raw[raw.length >> 1] ^= 1;
  fs.writeFileSync(db, raw);
  let noticed = false;
  try {
    await vault.unlock(PW);
    noticed = vault.store.check().length > 0;
  } catch {
    noticed = true;
  }
  assert.ok(noticed, 'a changed index page must be noticed');
  try { vault.lock(); } catch { /* damaged on purpose */ }
});

test('activity log: edits and deletions are noticed', () => {
  const { Store } = require('../../src/main/db');
  const key = c.randomKey();
  const make = () => {
    const s = new Store(openEncrypted(dir(`log-${crypto.randomUUID()}.db`), key), key);
    for (let i = 0; i < 5; i++) s.log('test', null, `entry ${i}`);
    assert.ok(s.verifyActivity().ok);
    return s;
  };
  for (const sql of ["UPDATE activity SET detail = 'x' WHERE id = 3", 'DELETE FROM activity WHERE id = 3', 'DELETE FROM activity WHERE id = 5', 'DELETE FROM activity']) {
    const s = make();
    s.db.exec(sql);
    assert.equal(s.verifyActivity().ok, false, sql);
    s.close();
  }
});

test('search syntax', () => {
  assert.equal(parse('rechnung telekom').match, '"rechnung"* AND "telekom"*');
  assert.equal(parse('"exakte wortfolge" -alt').match, '("exakte wortfolge") NOT "alt"*');
  assert.equal(parse('-alt').exclude, '"alt"*');
  const q = parse('type:invoice from:"Deutsche Telekom" tag:haus after:2024 before:2024-06 amount:>=99,90 is:inbox');
  assert.deepEqual([q.names, q.types, q.tags, q.after, q.before, q.amount, q.is], [{ correspondent: 'Deutsche Telekom' }, ['invoice'], ['haus'], '2024-01-01', '2024-06-31', [{ op: '>=', cents: 9990 }], ['inbox']]);
});

test('several categories: search, counts, merge, delete, upgrade of an older vault', () => {
  const { Store } = require('../../src/main/db');
  const file = dir('types.db');
  const key = c.randomKey();
  let s = new Store(openEncrypted(file, key), key);
  s.seedDefaults(cfg.defaults);
  const add = (n, patch) => {
    const id = s.addDoc({ title: `T${n}`, name: `T${n}.pdf`, ext: 'pdf', blob: String(n).padStart(32, '0'), size: 10, sha256: `types${n}` });
    s.update([id], patch);
    return id;
  };
  const a = add(1, { type: 'Invoice', amount: 100, currency: 'EUR' });
  // As left by the version before: no table for further categories.
  s.db.exec('DROP TABLE doc_types');
  s.db.pragma('user_version = 2');
  s.close();
  s = new Store(openEncrypted(file, key), key);
  assert.equal(s.doc(a).type, 'Invoice', 'the category survives the upgrade');
  assert.deepEqual(s.doc(a).moreTypes, []);

  s.update([a], { addTypes: ['Tax document', 'Real estate', 'invoice'] });
  const b = add(2, { type: 'Tax document' });
  const d = add(3, { addTypes: ['Real estate'] });
  assert.deepEqual([s.doc(a).type, s.doc(a).moreTypes], ['Invoice', ['Real estate', 'Tax document']], 'the main one is not repeated');
  assert.deepEqual([s.doc(d).type, s.doc(d).moreTypes], ['Real estate', []], 'the first category becomes the main one');
  const id = (n) => s.findName('type', n).id;
  const count = (n) => s.names('type').find((x) => x.name === n).count;
  const find = (f) => s.list(f).rows.map((r) => r.id).sort();
  assert.deepEqual([count('Invoice'), count('Tax document'), count('Real estate')], [1, 2, 2]);
  assert.deepEqual(find({ types: [id('Tax document')] }), [a, b]);
  assert.deepEqual(find({ types: [id('Tax document'), id('Real estate')] }), [a, b, d]);
  assert.deepEqual(find({ types: [id('Tax document'), id('Real estate')], allTypes: true }), [a]);
  assert.deepEqual(find({ text: 'type:tax' }), [a, b]);
  assert.deepEqual(find({ text: 'type:tax type:"real estate"' }), [a]);
  assert.deepEqual(find({ text: 'estate' }), [a, d], 'found by plain words too');
  assert.equal(s.report('type', {}).reduce((n, r) => n + r.count, 0), 1, 'an amount counts once');

  s.update([a], { type: 'Tax document' });
  assert.deepEqual([s.doc(a).type, s.doc(a).moreTypes], ['Tax document', ['Real estate']]);
  s.rename('type', id('Real estate'), 'Tax document');
  assert.deepEqual([s.doc(a).moreTypes, s.doc(d).type], [[], 'Tax document'], 'merging leaves no double');
  s.update([a], { addTypes: ['Letter', 'Medical'], removeTypes: ['Letter'] });
  s.removeName('type', id('Tax document'));
  assert.equal(s.doc(a).type, 'Letter', 'a deleted main category is replaced by a further one');
  assert.deepEqual(find({ text: 'type:tax' }), []);
  s.trash([a]);
  assert.equal(count('Medical'), 0);
  s.purge([a]);
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM doc_types').get().n, 0);
  assert.deepEqual(s.check(), []);
  s.close();
});

test('a file held by another program for a moment is not an error', async () => {
  const { patiently, patientlySync } = require('../../src/main/patient');
  const busy = (times, code = 'EPERM') => () => {
    if (times-- > 0) throw Object.assign(new Error('held'), { code });
    return 'done';
  };
  assert.equal(patientlySync(busy(2)), 'done');
  assert.equal(await patiently(busy(2, 'EBUSY')), 'done');
  assert.throws(() => patientlySync(busy(1, 'ENOENT')), /held/, 'other errors are reported at once');
  assert.throws(() => patientlySync(busy(99)), /held/, 'it does not wait forever');
});

test('documents: search, filters, merge, trash, protection', () => {
  const { Store, today } = require('../../src/main/db');
  const s = new Store(openEncrypted(dir('docs.db'), c.randomKey()), c.randomKey());
  s.seedDefaults(cfg.defaults);
  let n = 0;
  const add = (title, text, patch = {}) => {
    const id = s.addDoc({ title, name: `${title}.pdf`, ext: 'pdf', blob: String(n).padStart(32, '0'), size: 10, sha256: `sha${n++}` });
    s.setText(id, text);
    s.update([id], patch);
    return id;
  };
  const a = add('Strom 2024', 'Rechnung über Stromlieferung, Grüße aus Müllheim', { type: 'Invoice', correspondent: 'Stadtwerke', docDate: '2024-03-01', amount: 12345, currency: 'EUR', addTags: ['Haus'] });
  const b = add('Vertrag', 'Mietvertrag Wohnung', { type: 'Contract', correspondent: 'Hausverwaltung', docDate: '2023-01-01', inbox: false });
  const find = (text, f = {}) => s.list({ text, ...f }).rows.map((r) => r.id).sort();
  assert.deepEqual(find('rech'), [a]);
  assert.deepEqual(find('mullheim'), [a], 'umlauts match their base letter');
  assert.deepEqual(find('stadtwerke strom'), [a], 'correspondent and title are searchable');
  assert.deepEqual(find('-rechnung'), [b]);
  assert.deepEqual(find('is:inbox'), [a]);
  assert.deepEqual(find('tag:haus amount:>100'), [a]);
  assert.deepEqual(find('from:hausv before:2023'), [b]);
  for (const evil of ['" OR 1=1 --', 'NEAR(a b)', "'; DROP TABLE docs; --", '* ^ : ( ) { }', 'body:x', '%', '_', '"""']) assert.ok(Array.isArray(find(evil)), evil);
  assert.equal(s.list({}).sums.EUR, 12345);
  assert.match(s.snippets('strom', [a])[a], /\x01/);

  const hv = s.findName('correspondent', 'Hausverwaltung').id;
  s.rename('correspondent', hv, 'stadtwerke');
  assert.equal(s.findName('correspondent', 'Hausverwaltung'), null);
  assert.equal(s.doc(b).correspondent, 'Stadtwerke');

  const f1 = s.addFolder('A');
  const f2 = s.addFolder('B', f1);
  assert.throws(() => s.moveFolder(f1, f2), /itself/);
  s.update([a], { folderId: f2 });
  assert.deepEqual(find('', { folderId: f1 }), [a], 'a folder includes its subfolders');
  s.removeFolder(f1);
  assert.equal(s.doc(a).folderId, null);

  s.update([a], { protectedUntil: '2999-01-01' });
  assert.throws(() => s.update([a], { protectedUntil: today() }), /only be extended/);
  assert.throws(() => s.update([a], { protectedUntil: null }), /only be extended/);
  assert.deepEqual(s.trash([a, b]), { deleted: 1, protected: 1 });
  assert.deepEqual(s.purge([a]), [], 'only documents in the trash can be deleted for good');
  assert.equal(s.purge([b]).length, 1);
  assert.deepEqual(find('mietvertrag'), []);
  assert.deepEqual(s.check(), []);
  s.close();
});
