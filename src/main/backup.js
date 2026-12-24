'use strict';
// Encrypted backups. A backup folder contains only ciphertext, so it can live on a USB drive,
// a network drive or a cloud folder:
//   <chosen folder>/BoniDMS backup/<vault id>/
//     vault.json            key slots (password and recovery key still needed)
//     files/                encrypted documents, copied once
//     index/<time>.db       encrypted index, one per backup
//     index/<time>.files    which encrypted files belong to it (random names only)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const { isInside } = require('./security');
const { normalizeRecoveryKey } = require('./crypto');
const { Vault, VaultError, readHeader, HEADER_FILE, DB_FILE, FILES_DIR } = require('./vault');

const INDEX = 'index';

function hash(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
/** Copies and reads the copy back. It appears under its final name only when identical. */
async function copyVerified(from, to) {
  const tmp = `${to}.part`;
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  await fs.promises.copyFile(from, tmp);
  if ((await hash(from)) !== (await hash(tmp))) {
    await fs.promises.rm(tmp, { force: true });
    throw new Error('A copied file was damaged on the way. Please check the backup drive.');
  }
  await fs.promises.rename(tmp, to);
}
const blobPath = (root, blob) => path.join(root, FILES_DIR, blob.slice(0, 2), `${blob}.dbx`);

function snapshots(root) {
  try {
    return fs.readdirSync(path.join(root, INDEX)).filter((f) => /^\d{8}-\d{9}\.db$/.test(f)).map((f) => f.slice(0, -3)).filter((s) => fs.existsSync(path.join(root, INDEX, `${s}.files`))).sort();
  } catch {
    return [];
  }
}
const snapshotDate = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`;

class Backup {
  constructor({ vault, settings, log, organizer = null, onProgress = () => {} }) {
    Object.assign(this, { vault, settings, log, organizer, onProgress });
    this.running = null;
  }

  async run(dir) {
    if (this.running) return this.running;
    this.running = this.#run(dir).finally(() => {
      this.running = null;
      this.onProgress(null);
    });
    return this.running;
  }

  async #run(dir) {
    const { store } = this.vault;
    // Files in normal folders may have been edited since BoniDMS last looked.
    await this.organizer?.running;
    await this.organizer?.refresh();
    const header = readHeader(this.vault.dir);
    const root = path.join(dir, cfg.backup.dirName, header.id);
    const { storage, folderRoot } = this.settings();
    if (storage === 'folder' && isInside(root, folderRoot)) throw new Error('The backup must be outside the folder with your documents.');
    if (isInside(root, this.vault.dir)) throw new Error('The backup must be outside the vault folder.');
    await fs.promises.mkdir(path.join(root, INDEX), { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:.Z]/g, '').replace('T', '-');

    // A consistent copy of the index: nothing else can write during these two synchronous calls.
    const db = path.join(root, INDEX, `${stamp}.db`);
    store.checkpoint();
    fs.copyFileSync(path.join(this.vault.dir, DB_FILE), `${db}.part`);
    const versions = store.allVersions();
    const blobs = [];

    let copied = 0;
    let missing = 0;
    for (const [i, { blob, sha256 }] of versions.entries()) {
      if (this.vault.store !== store) throw new Error('BoniDMS was locked during the backup.');
      const to = blobPath(root, blob);
      // A normal file is encrypted on its way into the backup. Its file id changes with its content.
      const plain = store.pathOf(blob);
      if (plain) {
        if (!fs.existsSync(to)) {
          const sealed = await this.vault.sealFile(blob, plain, to).catch((e) => e);
          if (sealed.sha256 !== sha256) {
            await fs.promises.rm(to, { force: true });
            if (sealed.code !== 'ENOENT') this.log(`backup: a file was not readable (${sealed.code || 'changed meanwhile'})`);
            missing++;
            continue;
          }
          copied++;
        }
        blobs.push(blob);
        if (i % 20 === 0) this.onProgress({ done: i, total: versions.length });
        continue;
      }
      blobs.push(blob);
      const from = this.vault.filePath(blob);
      const have = await fs.promises.stat(to).catch(() => null);
      if (!have || have.size !== (await fs.promises.stat(from)).size) {
        await copyVerified(from, to);
        copied++;
      }
      if (i % 20 === 0) this.onProgress({ done: i, total: versions.length });
    }
    await copyVerified(path.join(this.vault.dir, HEADER_FILE), path.join(root, HEADER_FILE));
    await fs.promises.writeFile(path.join(root, INDEX, `${stamp}.files`), blobs.join('\n'));
    await fs.promises.rename(`${db}.part`, db);
    await this.#prune(root);
    if (this.vault.store === store) {
      store.setSetting('lastBackup', { at: new Date().toISOString(), dir, files: blobs.length, missing });
      store.log('vault.backup', null, `${blobs.length} files, ${copied} new${missing ? `, ${missing} missing` : ''}`);
    }
    return { files: blobs.length, copied, missing };
  }

  /** Keeps the newest index copies and removes files that none of them needs. */
  async #prune(root) {
    const all = snapshots(root);
    const keep = all.slice(-this.settings().backupKeep);
    for (const s of all.slice(0, -this.settings().backupKeep)) for (const e of ['db', 'files']) await fs.promises.rm(path.join(root, INDEX, `${s}.${e}`), { force: true });
    const need = new Set();
    for (const s of keep) for (const b of (await fs.promises.readFile(path.join(root, INDEX, `${s}.files`), 'utf8')).split('\n')) need.add(b);
    for (const d of await fs.promises.readdir(path.join(root, FILES_DIR)).catch(() => [])) {
      for (const f of await fs.promises.readdir(path.join(root, FILES_DIR, d)).catch(() => [])) {
        const m = /^([0-9a-f]{32})\.dbx$/.exec(f);
        if (m && !need.has(m[1])) await fs.promises.rm(path.join(root, FILES_DIR, d, f), { force: true });
      }
    }
  }

  /** Runs when the last backup is older than the chosen interval. */
  async auto() {
    const s = this.settings();
    if (!this.vault.unlocked || !s.backupDir || !s.backupEveryDays) return;
    const last = this.vault.store.getSetting('lastBackup');
    if (last && last.dir === s.backupDir && Date.now() - Date.parse(last.at) < s.backupEveryDays * 864e5) return;
    if (!fs.existsSync(s.backupDir)) return; // drive not connected: try again later
    await this.run(s.backupDir);
  }
}

/** Finds backups at or below a chosen folder: [{ root, snapshot, date, files }], newest first. */
function findBackups(dir) {
  const roots = [dir, ...[dir, path.join(dir, cfg.backup.dirName)].flatMap((d) => {
    try {
      return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[0-9a-f]{32}$/.test(e.name)).map((e) => path.join(d, e.name));
    } catch {
      return [];
    }
  })];
  return roots.filter((r) => fs.existsSync(path.join(r, HEADER_FILE))).flatMap((root) => snapshots(root).map((s) => ({ root, snapshot: s, date: snapshotDate(s) }))).sort((a, b) => b.snapshot.localeCompare(a.snapshot));
}

/** Moves a vault folder out of the way, next to where it was. Nothing is ever deleted. */
async function setAside(dir, why) {
  const aside = `${dir}-${why}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  await fs.promises.rename(dir, aside);
  return aside;
}

/**
 * Restores a backup into `vaultDir`. Everything is copied and checked (password, index, every
 * file) next to the target first. An existing vault is moved aside, never deleted.
 */
async function restore({ root, snapshot }, secret, vaultDir, onProgress = () => {}) {
  if (!snapshots(root).includes(snapshot)) throw new VaultError('none', 'This backup is incomplete.');
  const stage = `${vaultDir}.restoring`;
  await fs.promises.rm(stage, { recursive: true, force: true });
  await fs.promises.mkdir(path.join(stage, FILES_DIR), { recursive: true, mode: 0o700 });
  const vault = new Vault(stage);
  try {
    await fs.promises.copyFile(path.join(root, HEADER_FILE), path.join(stage, HEADER_FILE));
    await fs.promises.copyFile(path.join(root, INDEX, `${snapshot}.db`), path.join(stage, DB_FILE));
    // The password of that time, or the recovery key.
    if (normalizeRecoveryKey(secret)) await vault.unlockWith({ recovery: secret }, 'recovery key');
    else await vault.unlock(secret);
    const problems = vault.store.check();
    if (problems.length) throw new VaultError('damaged', `The backup is damaged. ${problems[0]}`);
    const versions = vault.store.allVersions();
    for (const [i, v] of versions.entries()) {
      const from = blobPath(root, v.blob);
      if (!fs.existsSync(from) && v.path) {
        // The person had deleted this file from its folder before the backup.
        vault.store.finish(v.id, { state: 'problem', problem: 'The file is no longer in its folder. It was moved or deleted outside BoniDMS.' });
        continue;
      }
      if (!fs.existsSync(from)) throw new VaultError('damaged', `The backup is incomplete: “${v.title}” is missing.`);
      const to = vault.filePath(v.blob);
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.copyFile(from, to);
      if ((await vault.hashFile(v.blob, { sealed: true })) !== v.sha256) throw new VaultError('damaged', `The backup is damaged: “${v.title}” cannot be read.`);
      onProgress({ done: i + 1, total: versions.length });
    }
    vault.store.forgetPaths();
    vault.store.log('vault.restored', null, `backup from ${snapshotDate(snapshot)}`);
    vault.lock('restore');
  } catch (e) {
    vault.lock('restore failed');
    await fs.promises.rm(stage, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  let aside = null;
  if (fs.existsSync(vaultDir)) {
    if (fs.readdirSync(vaultDir).length) aside = await setAside(vaultDir, 'before-restore');
    else await fs.promises.rmdir(vaultDir);
  }
  await fs.promises.rename(stage, vaultDir);
  return { aside };
}

/** Reads every document back and compares it with its fingerprint. */
async function verifyVault(vault, onProgress = () => {}) {
  const { store } = vault;
  const problems = store.check();
  const versions = store.allVersions();
  for (const [i, v] of versions.entries()) {
    if (i % 10 === 0) onProgress({ done: i, total: versions.length });
    try {
      if ((await vault.hashFile(v.blob)) !== v.sha256) throw new Error('the content changed');
    } catch (e) {
      if (vault.store !== store) throw new Error('BoniDMS was locked during the check.');
      if (store.hasBlob(v.blob)) problems.push(`“${v.title}” (version ${v.n}): ${e.code === 'ENOENT' || e.code === 'missing' ? 'the stored file is missing' : e.message}`);
    }
  }
  const report = { at: new Date().toISOString(), files: versions.length, problems: problems.slice(0, 200) };
  store.setSetting('lastCheck', report);
  store.log('vault.checked', null, problems.length ? `${problems.length} problems` : `${versions.length} files, no problems`);
  return report;
}

module.exports = { Backup, findBackups, restore, setAside, verifyVault, snapshots };
