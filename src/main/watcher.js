'use strict';
// Watched folders: documents that appear there (scanner, downloads) are imported by themselves.
// Runs only while the vault is unlocked. Polling is used because it also works on network drives
// and tells when a scanner has finished writing.
const fs = require('fs');
const path = require('path');
const { shell } = require('electron');
const cfg = require('./config');
const sec = require('./security');

const DEPTH = 4;

class Watcher {
  constructor({ vault, pipeline, log }) {
    Object.assign(this, { vault, pipeline, log });
    this.timer = null;
    this.busy = false;
    this.sizes = new Map();
    this.offline = new Set();
  }
  start() {
    this.stop();
    this.timer = setInterval(() => this.tick(), cfg.watch.pollMs);
    this.tick();
  }
  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.sizes.clear();
  }

  async *#files(dir, depth = 0) {
    for (const ent of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (/^(\.|~\$)/.test(ent.name) || /\.(part|crdownload|tmp)$/i.test(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory() && depth < DEPTH) yield* this.#files(full, depth + 1);
      else if (ent.isFile() && sec.allowedExt(ent.name)) yield full;
    }
  }

  async tick() {
    if (this.busy || !this.vault.unlocked) return;
    this.busy = true;
    const { store } = this.vault;
    try {
      for (const w of store.watched()) {
        try {
          for await (const file of this.#files(w.path)) {
            if (this.vault.store !== store || !this.timer) return;
            await this.#consider(store, w, file);
          }
          this.offline.delete(w.id);
        } catch (e) {
          if (this.vault.store !== store) return;
          if (!this.offline.has(w.id)) this.log(`watched folder not available: ${e.code || e.message}`);
          this.offline.add(w.id);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  async #consider(store, w, file) {
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st || !st.size || this.vault.store !== store) return;
    const stamp = `${st.size}:${Math.round(st.mtimeMs)}`;
    if (store.isSeen(file, stamp)) return;
    // Wait until the file has stopped growing.
    const last = this.sizes.get(file);
    if (last?.stamp !== stamp) {
      this.sizes.set(file, { stamp, since: Date.now() });
      return;
    }
    if (Date.now() - last.since < cfg.watch.settleMs) return;
    const r = await this.pipeline.importPaths([file], { source: 'watch' });
    if (this.vault.store !== store) return;
    const id = r.added[0] || r.duplicates.find((d) => !d.inTrash)?.id;
    this.sizes.delete(file);
    if (r.skipped.some((s) => /in use/.test(s.reason))) return; // try again later
    store.markSeen(file, stamp);
    if (w.after !== 'trash' || !id) return;
    // The original goes to the Recycle Bin only after the stored copy was read back and is identical.
    const version = store.version(id, r.added[0] ? 1 : null);
    if (r.added[0] && (await this.vault.hashFile(version.blob)) !== version.sha256) {
      this.log('stored copy differs from the original; the original was kept');
      return;
    }
    if (r.added[0]) await shell.trashItem(file).catch((e) => this.log(`could not move an imported file to the Recycle Bin: ${e.message}`));
  }
}

module.exports = { Watcher };
