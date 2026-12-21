'use strict';
// The vault: a folder with
//   vault.json   key slots (the master key, wrapped by the password and by the recovery key)
//   docubot.db   encrypted index: metadata, text, thumbnails, settings, activity log
//   files/       encrypted documents
// While locked, no key exists in memory.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const c = require('./crypto');
const cfg = require('./config');
const { openEncrypted } = require('./native');
const { Store } = require('./db');

const HEADER_FILE = 'vault.json';
const DB_FILE = 'docubot.db';
const FILES_DIR = 'files';
const FORMAT = 1;

class VaultError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function writeAtomic(file, data) {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function readHeader(dir) {
  let h;
  try {
    h = JSON.parse(fs.readFileSync(path.join(dir, HEADER_FILE), 'utf8'));
  } catch (e) {
    throw new VaultError(e.code === 'ENOENT' ? 'none' : 'damaged', e.code === 'ENOENT' ? 'There is no vault here.' : 'The vault header is damaged.');
  }
  const b64 = (s) => typeof s === 'string' && /^[A-Za-z0-9+/=]{20,200}$/.test(s);
  if (h?.format !== FORMAT || !/^[0-9a-f]{32}$/.test(h.id) || !b64(h.password?.salt) || !b64(h.password?.key) || !b64(h.recovery?.key)) {
    throw new VaultError('damaged', 'The vault header is damaged or from a newer version.');
  }
  return h;
}

const aad = (id, slot, kdf) => JSON.stringify(['docubot', FORMAT, id, slot, kdf ? [kdf.N, kdf.r, kdf.p] : null]);

async function passwordSlot(id, master, password) {
  const salt = crypto.randomBytes(32);
  const kdf = { ...cfg.crypto.scrypt };
  const kek = await c.passwordKey(password, salt, kdf);
  const key = c.seal(kek, master, aad(id, 'password', kdf)).toString('base64');
  c.wipe(kek);
  return { kdf, salt: salt.toString('base64'), key };
}

function recoverySlot(id, master, recoveryKey) {
  const kek = c.subkey(Buffer.from(c.normalizeRecoveryKey(recoveryKey)), Buffer.from(id, 'hex'), 'recovery');
  const key = c.seal(kek, master, aad(id, 'recovery')).toString('base64');
  c.wipe(kek);
  return { key };
}

async function helloKey(sign, id, challenge) {
  const sig = await sign(challenge);
  if (!Buffer.isBuffer(sig) || sig.length < 64) throw new VaultError('hello', 'Windows Hello gave no usable answer.');
  const kek = c.subkey(sig, Buffer.concat([Buffer.from(id, 'hex'), challenge]), 'windows-hello');
  c.wipe(sig);
  return kek;
}

/** Password rules: long, not trivially repetitive, not one of the famous ones. */
function passwordProblem(pw) {
  const { passwordMinLength: lo, passwordMaxLength: hi } = cfg.crypto;
  if (typeof pw !== 'string' || pw.length < lo) return `Use at least ${lo} characters.`;
  if (pw.length > hi) return `Use at most ${hi} characters.`;
  if (new Set(pw.toLowerCase()).size < 6) return 'Use more different characters.';
  if (/^(?:password|passwort|qwert[yz]|123456|docubot|letmein|iloveyou|admin|[\d\W])+$/i.test(pw)) return 'This password is too easy to guess.';
  return null;
}

class Vault extends EventEmitter {
  constructor(dir) {
    super();
    this.dir = dir;
    this.keys = null;
    this.store = null;
    this.failures = 0;
    this.blockedUntil = 0;
    this.busy = false;
  }

  get filesDir() {
    return path.join(this.dir, FILES_DIR);
  }
  get unlocked() {
    return !!this.store;
  }
  exists() {
    return fs.existsSync(path.join(this.dir, HEADER_FILE));
  }
  filePath(blob) {
    if (!/^[0-9a-f]{32}$/.test(blob)) throw new Error('bad file name');
    return path.join(this.filesDir, blob.slice(0, 2), `${blob}.dbx`);
  }

  /** Creates a new vault and leaves it unlocked. Returns the recovery key (shown once). */
  async create(password) {
    if (this.exists()) throw new VaultError('exists', 'There is already a vault here.');
    const bad = passwordProblem(password);
    if (bad) throw new VaultError('weak', bad);
    fs.mkdirSync(this.filesDir, { recursive: true, mode: 0o700 });
    if (fs.existsSync(path.join(this.dir, DB_FILE))) throw new VaultError('exists', 'This folder already contains vault data without its header. Restore a backup instead.');
    const id = crypto.randomBytes(16).toString('hex');
    const master = c.randomKey();
    const recoveryKey = c.newRecoveryKey();
    const header = { format: FORMAT, id, created: new Date().toISOString(), password: await passwordSlot(id, master, password), recovery: recoverySlot(id, master, recoveryKey) };
    writeAtomic(path.join(this.dir, HEADER_FILE), JSON.stringify(header, null, 1));
    try {
      this.#open(id, master, () => {
        this.store.seedDefaults(cfg.defaults);
        this.store.log('vault.created');
      }, true);
    } catch (e) {
      // Nothing is in it yet. Without this, a vault would remain whose recovery key nobody has seen.
      for (const f of [HEADER_FILE, DB_FILE]) fs.rmSync(path.join(this.dir, f), { force: true });
      throw e;
    }
    return recoveryKey;
  }

  #open(id, master, first = () => {}, isNew = false) {
    const salt = Buffer.from(id, 'hex');
    const keys = { files: c.subkey(master, salt, 'files'), db: c.subkey(master, salt, 'database'), audit: c.subkey(master, salt, 'activity-log') };
    c.wipe(master);
    let db = null;
    try {
      db = openEncrypted(path.join(this.dir, DB_FILE), keys.db, { fileMustExist: !isNew });
      this.store = new Store(db, keys.audit);
    } catch (e) {
      db?.close();
      c.wipe(...Object.values(keys));
      this.store = null;
      if (e.code === 'DRIVER') throw new VaultError('program', e.message);
      if (!isNew && !fs.existsSync(path.join(this.dir, DB_FILE))) throw new VaultError('damaged', `The index (${DB_FILE}) is missing from ${this.dir}. Your encrypted documents were not touched. Put the file back or restore a backup.`);
      throw new VaultError('damaged', `The index could not be opened (${e.message}). Restore a backup.`);
    }
    c.wipe(keys.db);
    this.keys = keys;
    this.failures = 0;
    first();
    this.emit('unlocked');
  }

  async #guard(fn) {
    const wait = this.blockedUntil - Date.now();
    if (wait > 0) throw new VaultError('wait', `Too many attempts. Try again in ${Math.ceil(wait / 1000)} seconds.`);
    if (this.busy) throw new VaultError('wait', 'Still checking the last attempt.');
    this.busy = true;
    try {
      return await fn();
    } catch (e) {
      if (e.code === 'wrong') {
        this.failures++;
        const { unlockDelayAfter, unlockDelayBaseMs, unlockDelayMaxMs } = cfg.crypto;
        const over = this.failures - unlockDelayAfter;
        if (over >= 0) this.blockedUntil = Date.now() + Math.min(unlockDelayMaxMs, unlockDelayBaseMs * 2 ** Math.min(over, 10));
      }
      throw e;
    } finally {
      this.busy = false;
    }
  }

  async #masterFromPassword(password) {
    const h = readHeader(this.dir);
    const kek = await c.passwordKey(password, Buffer.from(h.password.salt, 'base64'), h.password.kdf);
    try {
      return { h, master: c.open(kek, Buffer.from(h.password.key, 'base64'), aad(h.id, 'password', h.password.kdf)) };
    } catch {
      throw new VaultError('wrong', 'Wrong password.');
    } finally {
      c.wipe(kek);
    }
  }

  #masterFromRecovery(recoveryKey) {
    const h = readHeader(this.dir);
    const norm = c.normalizeRecoveryKey(recoveryKey);
    if (!norm) throw new VaultError('wrong', 'This is not a complete recovery key (30 letters and digits).');
    const kek = c.subkey(Buffer.from(norm), Buffer.from(h.id, 'hex'), 'recovery');
    try {
      return { h, master: c.open(kek, Buffer.from(h.recovery.key, 'base64'), aad(h.id, 'recovery')) };
    } catch {
      throw new VaultError('wrong', 'Wrong recovery key.');
    } finally {
      c.wipe(kek);
    }
  }

  #saveHeader(h) {
    writeAtomic(path.join(this.dir, HEADER_FILE), JSON.stringify(h, null, 1));
  }

  async unlock(password) {
    if (this.unlocked) return;
    await this.#guard(async () => {
      const failed = this.failures;
      const { h, master } = await this.#masterFromPassword(password);
      this.#open(h.id, master, () => this.store.log('vault.unlocked', null, failed ? `after ${failed} failed attempts` : ''));
    });
  }

  /** Forgotten password: the recovery key sets a new one. The recovery key stays valid. */
  async resetPassword(recoveryKey, password) {
    const bad = passwordProblem(password);
    if (bad) throw new VaultError('weak', bad);
    await this.#guard(async () => {
      const { h, master } = this.#masterFromRecovery(recoveryKey);
      h.password = await passwordSlot(h.id, master, password);
      this.#saveHeader(h);
      if (this.unlocked) {
        c.wipe(master);
        this.store.log('vault.passwordReset');
      } else this.#open(h.id, master, () => this.store.log('vault.passwordReset'));
    });
  }

  checkPassword(password) {
    return this.#guard(async () => c.wipe((await this.#masterFromPassword(password)).master));
  }

  async changePassword(current, password) {
    const bad = passwordProblem(password);
    if (bad) throw new VaultError('weak', bad);
    await this.#guard(async () => {
      const { h, master } = await this.#masterFromPassword(current);
      h.password = await passwordSlot(h.id, master, password);
      c.wipe(master);
      this.#saveHeader(h);
      this.store?.log('vault.passwordChanged');
    });
  }

  /** Replaces the recovery key; the old one stops working for this vault. */
  renewRecoveryKey(current) {
    return this.#guard(async () => {
      const { h, master } = await this.#masterFromPassword(current);
      const recoveryKey = c.newRecoveryKey();
      h.recovery = recoverySlot(h.id, master, recoveryKey);
      c.wipe(master);
      this.#saveHeader(h);
      this.store?.log('vault.recoveryRenewed');
      return recoveryKey;
    });
  }

  /** The vault's id, or null when there is no readable vault. */
  headerId() {
    try {
      return readHeader(this.dir).id;
    } catch {
      return null;
    }
  }

  /**
   * Windows Hello: wraps the master key with a key derived from a TPM signature of a random
   * challenge. The result is kept on this PC only (prefs), never in the vault or its backups.
   * `sign(challenge)` returns the signature after Windows has checked the person.
   */
  async helloSlot(password, sign) {
    const { h, master } = await this.#guard(() => this.#masterFromPassword(password));
    try {
      const challenge = crypto.randomBytes(32);
      const kek = await helloKey(sign, h.id, challenge);
      const key = c.seal(kek, master, aad(h.id, 'hello')).toString('base64');
      c.wipe(kek);
      this.store?.log('vault.helloOn');
      return { id: h.id, challenge: challenge.toString('base64'), key };
    } finally {
      c.wipe(master);
    }
  }

  async unlockWithHello(slot, sign) {
    if (this.unlocked) return;
    const h = readHeader(this.dir);
    if (slot?.id !== h.id) throw new VaultError('hello', 'Windows Hello was set up for another vault. Unlock with your password.');
    // The prompt can take a while, so the person may type the password meanwhile: the guard comes after it.
    const kek = await helloKey(sign, h.id, Buffer.from(slot.challenge, 'base64'));
    await this.#guard(async () => {
      if (this.unlocked) return;
      let master;
      try {
        master = c.open(kek, Buffer.from(slot.key, 'base64'), aad(h.id, 'hello'));
      } catch {
        throw new VaultError('hello', 'Windows Hello no longer opens this vault. Unlock with your password and turn Windows Hello on again in Settings.');
      } finally {
        c.wipe(kek);
      }
      this.#open(h.id, master, () => this.store.log('vault.unlocked', null, 'Windows Hello'));
    });
  }

  lock(reason = 'manual') {
    if (!this.unlocked) return;
    this.emit('locking', reason);
    const { store, keys } = this;
    this.store = null;
    this.keys = null;
    try {
      store.log('vault.locked', null, reason);
      store.close();
    } finally {
      c.wipe(...Object.values(keys));
      this.emit('locked', reason);
    }
  }

  // ---------- encrypted files ----------
  #filesKey() {
    if (!this.keys) throw new VaultError('locked', 'BoniDMS is locked.');
    // A copy: locking wipes the original, and each operation finishes or fails on its own.
    return Buffer.from(this.keys.files);
  }
  async #withKey(fn) {
    const key = this.#filesKey();
    try {
      return await fn(key);
    } finally {
      c.wipe(key);
    }
  }
  addFile(source, opts) {
    return this.#withKey(async (key) => {
      const blob = crypto.randomBytes(16).toString('hex');
      const dest = this.filePath(blob);
      await fs.promises.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
      const { size, sha256 } = await c.encryptTo(key, source, dest, opts);
      return { blob, size, sha256 };
    });
  }
  readFile(blob) {
    return this.#withKey((key) => c.decryptToBuffer(key, this.filePath(blob)));
  }
  exportFile(blob, dest) {
    return this.#withKey((key) => c.decryptToFile(key, this.filePath(blob), dest));
  }
  hashFile(blob) {
    return this.#withKey((key) => c.hashDecrypted(key, this.filePath(blob)));
  }
  deleteFile(blob) {
    return c.shred(this.filePath(blob));
  }

  /** Every encrypted file on disk: [{ blob, file }]. */
  async listFiles() {
    const out = [];
    for (const d of await fs.promises.readdir(this.filesDir).catch(() => [])) {
      if (!/^[0-9a-f]{2}$/.test(d)) continue;
      for (const f of await fs.promises.readdir(path.join(this.filesDir, d))) {
        const m = /^([0-9a-f]{32})\.dbx$/.exec(f);
        if (m) out.push({ blob: m[1], file: path.join(this.filesDir, d, f) });
      }
    }
    return out;
  }

  /**
   * Removes encrypted files no document refers to (left by a crash during import or deletion).
   * A crash leaves one or two. Many mean the index is not the right one, for example an old copy
   * somebody put back, so then nothing is deleted.
   */
  async pruneOrphans(minAgeMs = 3600e3) {
    const { store } = this;
    const orphans = [];
    for (const { blob, file } of await this.listFiles()) {
      const st = await fs.promises.stat(file).catch(() => null);
      if (this.store !== store) return 0;
      if (st && Date.now() - st.mtimeMs >= minAgeMs && !store.hasBlob(blob)) orphans.push(file);
    }
    if (orphans.length > cfg.trash.maxOrphans) return 0;
    for (const file of orphans) await c.shred(file);
    return orphans.length;
  }
}

module.exports = { Vault, VaultError, readHeader, passwordProblem, HEADER_FILE, DB_FILE, FILES_DIR };
