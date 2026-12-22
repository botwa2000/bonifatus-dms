'use strict';
// Opening a document in another program (pdfBot, Word …) needs a readable copy on disk for a while.
// The copy lives in the vault folder (other programs can't see a Store app's private AppData), is marked as untrusted for Windows, is watched for changes
// (which can be saved as a new version), and is deleted when BoniDMS locks, quits or starts.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { shell } = require('electron');
const cfg = require('./config');
const { t } = require('./i18n');
const { safeDocName } = require('./security');

class External extends EventEmitter {
  constructor({ dirOf, vault, pipeline, log }) {
    super();
    Object.assign(this, { dirOf, vault, pipeline, log });
    this.open = new Map(); // token → { docId, file, dir, stamp }
    this.timer = null;
  }

  get dir() {
    return this.dirOf();
  }

  async openDoc(docId, n = null) {
    const ver = this.vault.store.version(docId, n);
    if (!ver || !Object.hasOwn(cfg.fileTypes, ver.ext)) throw new Error('no such document');
    if (ver.path) {
      // Kept as a normal file: opened where it is. Changes are noticed by the organizer.
      if (!fs.existsSync(ver.path)) throw new Error('The file is no longer in its folder. It was moved or deleted outside BoniDMS.');
      this.vault.store.log('doc.opened', docId, 'in another program');
      const problem = await shell.openPath(ver.path);
      if (problem) throw new Error(t('Windows could not open this file: {reason}', { reason: problem }));
      return { copy: false };
    }
    const token = crypto.randomBytes(8).toString('hex');
    const dir = path.join(this.dir, token);
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    // Windows decides by the ending what runs: it is always the checked one, never a program or script.
    const file = path.join(dir, safeDocName(ver.name, ver.ext, 120));
    await this.vault.exportFile(ver.blob, file);
    if (process.platform === 'win32') {
      // Mark of the web: Office opens the file in Protected View, macros stay off.
      await fs.promises.writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
    }
    this.open.set(token, { docId, file, dir, stamp: this.#stamp(file) });
    this.vault.store.log('doc.opened', docId, 'in another program');
    this.timer ||= setInterval(() => this.#poll(), cfg.watch.pollMs);
    const err = await shell.openPath(file);
    if (err) throw new Error(t('Windows could not open this file: {reason}', { reason: err }));
    return { copy: true };
  }

  #stamp(file) {
    try {
      const st = fs.statSync(file);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return null;
    }
  }

  #poll() {
    for (const [token, o] of this.open) {
      const s = this.#stamp(o.file);
      // Report once the file was the same for a whole interval, so half-written files are not offered.
      if (s && s !== o.stamp && s === o.seen) {
        o.stamp = s;
        this.emit('changed', { token, docId: o.docId, title: this.vault.store?.title(o.docId) });
      }
      o.seen = s;
    }
  }

  async saveVersion(token) {
    const o = this.open.get(token);
    if (!o) throw new Error('This copy is no longer open.');
    return this.pipeline.addVersion(o.docId, path.basename(o.file), o.file, 'edited in another program');
  }

  /** Deletes all readable copies. Files still open in a program are retried until they are free. */
  async clean() {
    clearInterval(this.timer);
    this.timer = null;
    this.open.clear();
    clearTimeout(this.retry);
    try {
      await fs.promises.rm(this.dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
    } catch (e) {
      this.log(`a readable copy is still open in another program (${e.code})`);
      this.retry = setTimeout(() => this.open.size || this.clean(), cfg.externalTools.cleanRetryMs);
      this.retry.unref?.();
    }
  }
  cleanSync() {
    try {
      fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* deleted at the next start */
    }
  }
}

module.exports = { External };
