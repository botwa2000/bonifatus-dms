'use strict';
// Keeps documents where the person wants them:
//   vault    every file is encrypted inside the vault
//   folder   the current file of each document is a normal file: <folder>\<category>\<name>
// In both cases the index is encrypted, and so are older versions and documents in the trash.
// `sync` compares every document with where it belongs and moves what is elsewhere. It can stop at
// any point (lock, crash, unplugged drive) and simply carries on the next time.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const cfg = require('./config');
const sec = require('./security');
const { targetOf } = require('./naming');

const stampOf = (st) => `${st.size}:${Math.round(st.mtimeMs)}`;
const key = (p) => p.toLowerCase();
/** Virus scanners and the search index hold a new file for a moment: try again a few times. */
async function patiently(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= cfg.folder.busyTries || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await new Promise((r) => setTimeout(r, cfg.folder.busyWaitMs));
    }
  }
}
const rename = (a, b) => patiently(() => fs.promises.rename(a, b));
const remove = (f) => patiently(() => fs.promises.rm(f, { force: true }));
const statOrNull = (p) => fs.promises.stat(p).catch(() => null);

class Organizer extends EventEmitter {
  constructor({ vault, settings, log }) {
    super();
    Object.assign(this, { vault, settings, log });
    this.running = null;
    this.again = false;
    this.missing = new Set(); // documents whose file is gone
    this.offline = false; // the chosen folder is not there (drive not connected)
    this.busy = () => false; // set by main.js: files stay put while a backup runs
    this.stuck = 0; // files in use, tried again later
  }

  get inFolder() {
    return this.settings().storage === 'folder';
  }

  /** Runs soon after the last change; several requests become one run. */
  request(ms = cfg.folder.settleMs) {
    clearTimeout(this.soon);
    this.soon = setTimeout(() => this.sync().catch((e) => this.log(`organizer: ${e.message}`)), ms);
    this.soon.unref?.();
  }
  stop() {
    clearTimeout(this.soon);
  }

  /** Puts every document where it belongs. Resolves when nothing is left to do. */
  sync(opts = {}) {
    if (this.busy()) {
      this.request(cfg.folder.retryMs);
      return Promise.resolve(0);
    }
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      let moved = 0;
      do {
        this.again = false;
        moved += await this.#pass(opts);
      } while (this.again && this.vault.unlocked);
      return moved;
    })().finally(() => {
      this.running = null;
      this.emit('progress', null);
    });
    return this.running;
  }

  async #pass({ progress = false }) {
    const { vault } = this;
    const { store } = vault;
    if (!store) return 0;
    const s = this.settings();
    const folder = s.storage === 'folder';
    const rows = store.placements();
    if (!folder && !rows.some((r) => r.path)) return 0;
    this.offline = !!s.folderRoot && !(await statOrNull(s.folderRoot))?.isDirectory();
    // Without the folder nothing can be moved out of it or into it.
    if (this.offline) return 0;
    const taken = new Map(rows.filter((r) => r.path).map((r) => [key(r.path), r.id]));
    let moved = 0;
    this.stuck = 0;
    for (const [i, r] of rows.entries()) {
      if (vault.store !== store) return moved;
      if (progress && i % 10 === 0) this.emit('progress', { done: i, total: rows.length });
      const want = folder && r.current && !r.deleted ? targetOf(r, s) : null;
      try {
        if (want && !r.path) await this.#place(store, r, want, s.folderRoot, taken);
        else if (want && !r.pinned && !this.#fits(r.path, want, s.folderRoot)) {
          if (!(await this.#move(store, r, want, s.folderRoot, taken))) continue;
        } else if (!want && r.path) {
          if (!(await this.#seal(store, r, taken))) continue;
        } else continue;
        moved++;
      } catch (e) {
        if (vault.store !== store) return moved;
        this.stuck++;
        this.log(`document ${r.docId} could not be moved: ${e.code || e.message}`);
      }
    }
    if (moved) this.emit('moved', moved);
    if (this.stuck) {
      this.request(cfg.folder.retryMs);
    }
    return moved;
  }

  /** Is the file already where it belongs? "name (2).pdf" is fine too. */
  #fits(file, want, root) {
    if (key(path.dirname(file)) !== key(path.join(root, want.dir))) return false;
    const base = path.basename(file, path.extname(file));
    return base === want.base || (base.startsWith(want.base) && /^ \(\d+\)$/.test(base.slice(want.base.length)));
  }

  /** A free name, or an existing file with exactly this content that belongs to no other document. */
  async #free(r, want, root, taken) {
    const dir = path.join(root, want.dir);
    await fs.promises.mkdir(dir, { recursive: true });
    for (let i = 1; ; i++) {
      const file = path.join(dir, `${want.base}${i > 1 ? ` (${i})` : ''}.${want.ext}`);
      if (taken.has(key(file)) && taken.get(key(file)) !== r.id) continue;
      const st = await statOrNull(file);
      if (!st) return { file, same: false };
      if (st.isFile() && st.size === r.size && (await this.vault.hashPlain(file)) === r.sha256) return { file, same: true };
    }
  }

  async #record(store, r, file, taken, pinned = false) {
    const st = await fs.promises.stat(file);
    if (this.vault.store !== store) throw new Error('locked');
    store.setPath(r.id, file, stampOf(st), pinned);
    if (r.path) taken.delete(key(r.path));
    taken.set(key(file), r.id);
  }

  /** Encrypted file → normal file. The encrypted one is deleted only after the copy was read back. */
  async #place(store, r, want, root, taken) {
    const { file, same } = await this.#free(r, want, root, taken);
    if (!same) {
      const part = `${file}.part`;
      await remove(part);
      try {
        await this.vault.exportFile(r.blob, part);
        if ((await this.vault.hashPlain(part)) !== r.sha256) throw new Error('the copy differs');
        await rename(part, file);
      } catch (e) {
        await remove(part).catch(() => {});
        throw e;
      }
    }
    try {
      await this.#record(store, r, file, taken);
    } catch (e) {
      if (!same) await remove(file).catch(() => {});
      throw e;
    }
    await this.vault.deleteBlob(r.blob);
  }

  async #move(store, r, want, root, taken) {
    if (!(await statOrNull(r.path))) return false; // `refresh` looks for it
    const { file, same } = await this.#free(r, want, root, taken);
    if (!same) {
      try {
        await rename(r.path, file);
      } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        const part = `${file}.part`;
        await fs.promises.copyFile(r.path, part);
        if ((await this.vault.hashPlain(part)) !== (await this.vault.hashPlain(r.path))) throw new Error('the copy differs', { cause: e });
        await rename(part, file);
      }
    }
    await this.#record(store, r, file, taken);
    if (key(r.path) !== key(file)) await remove(r.path).catch(() => {});
    await this.#tidy(path.dirname(r.path), root);
    return true;
  }

  /** Normal file → encrypted file (trash, older version, or back to the vault). */
  async #seal(store, r, taken) {
    if (!(await statOrNull(r.path))) return false;
    const { size, sha256 } = await this.vault.sealFile(r.blob, r.path);
    if (this.vault.store !== store) throw new Error('locked');
    if ((await this.vault.hashFile(r.blob, { sealed: true })) !== sha256) throw new Error('the copy differs');
    store.setSealed(r.id, size, sha256);
    taken.delete(key(r.path));
    await remove(r.path);
    await this.#tidy(path.dirname(r.path), this.settings().folderRoot);
    return true;
  }

  /** Removes a category folder that has become empty; never the chosen folder itself. */
  async #tidy(dir, root) {
    if (root && key(dir) !== key(root) && sec.isInside(dir, root)) await fs.promises.rmdir(dir).catch(() => {});
  }

  /**
   * Files in a normal folder can be edited, moved or deleted by other programs. Changed files are
   * read again; moved ones are found by their content and stay where the person put them.
   */
  async refresh() {
    const { store } = this.vault;
    const root = this.settings().folderRoot;
    if (!store || !this.inFolder || this.running) return { changed: 0, found: 0, missing: this.missing.size };
    this.offline = !(await statOrNull(root))?.isDirectory();
    if (this.offline) return { changed: 0, found: 0, missing: 0 };
    const rows = store.placements().filter((r) => r.path);
    const lost = [];
    let changed = 0;
    for (const r of rows) {
      const st = await statOrNull(r.path);
      if (this.vault.store !== store || this.running) return { changed, found: 0, missing: this.missing.size };
      if (!st) lost.push(r);
      else if (stampOf(st) !== r.stamp) {
        const sha256 = await this.vault.hashPlain(r.path).catch(() => null);
        if (!sha256 || this.vault.store !== store) continue; // in use: next time
        if (sha256 === r.sha256) store.setPath(r.id, r.path, stampOf(st), r.pinned);
        else {
          store.contentChanged(r.id, this.vault.newBlob(), st.size, sha256, stampOf(st));
          changed++;
        }
      }
    }
    const found = lost.length ? await this.#find(store, root, lost, rows) : 0;
    if (this.vault.store !== store) return { changed, found, missing: 0 };
    this.missing = new Set(lost.filter((r) => !r.found).map((r) => r.docId));
    if (changed || found) this.emit('refreshed', { changed, found });
    return { changed, found, missing: this.missing.size };
  }

  async #find(store, root, lost, rows) {
    const known = new Set(rows.map((r) => key(r.path)));
    const sizes = new Set(lost.map((r) => r.size));
    let left = cfg.folder.scanFiles;
    let found = 0;
    const visit = async (dir, depth) => {
      for (const ent of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (left-- <= 0 || this.vault.store !== store || lost.every((r) => r.found)) return;
        const file = path.join(dir, ent.name);
        if (ent.isDirectory() && depth < cfg.limits.folderDepth) await visit(file, depth + 1);
        else if (ent.isFile() && sec.allowedExt(ent.name) && !known.has(key(file))) {
          const st = await statOrNull(file);
          if (!st || !sizes.has(st.size)) continue;
          const sha256 = await this.vault.hashPlain(file).catch(() => null);
          const r = lost.find((x) => !x.found && x.sha256 === sha256);
          if (!r || this.vault.store !== store) continue;
          r.found = true;
          found++;
          store.tx(() => {
            // Moved into another category's folder: that is a decision about the category.
            const parent = path.basename(path.dirname(file));
            const type = key(path.dirname(path.dirname(file))) === key(root) ? store.names('type').find((t) => key(sec.safeFileName(t.name, cfg.folder.dirChars)) === key(parent)) : null;
            if (type) store.update([r.docId], { type: type.name });
            store.setPath(r.id, file, stampOf(st), true);
          });
        }
      }
    };
    await visit(root, 0);
    return found;
  }
}

module.exports = { Organizer, patiently };
