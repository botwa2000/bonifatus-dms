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
  /** @param onFull called once per session when new files wait because the free version is full */
  constructor({ vault, pipeline, log, onFull = () => {} }) {
    Object.assign(this, { vault, pipeline, log, onFull });
    this.waiting = 0;
    this.told = false;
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
    let waiting = 0;
    const { store } = this.vault;
    try {
      for (const w of store.watched()) {
        try {
          for await (const file of this.#files(w.path)) {
            if (this.vault.store !== store || !this.timer) return;
            if (await this.#consider(store, w, file)) waiting++;
          }
          this.offline.delete(w.id);
        } catch (e) {
          if (this.vault.store !== store) return;
          if (!this.offline.has(w.id)) this.log(`watched folder not available: ${e.code || e.message}`);
          this.offline.add(w.id);
        }
      }
      this.waiting = waiting;
      if (waiting && !this.told) {
        this.told = true;
        this.onFull(waiting);
      }
    } finally {
      this.busy = false;
    }
  }

  /** Adds one file when it is new and complete. Returns true when it has to wait: the free version is full. */
  async #consider(store, w, file) {
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st || !st.size || this.vault.store !== store) return false;
    const stamp = `${st.size}:${Math.round(st.mtimeMs)}`;
    if (store.isSeen(file, stamp)) return false;
    // Wait until the file has stopped growing.
    const last = this.sizes.get(file);
    if (last?.stamp !== stamp) {
      this.sizes.set(file, { stamp, since: Date.now() });
      return false;
    }
    if (Date.now() - last.since < cfg.watch.settleMs) return false;
    // Left where it is and not marked as seen, so it is added as soon as there is room or a key.
    if (this.pipeline.room() < 1) return true;
    const r = await this.pipeline.importPaths([file], { source: 'watch' });
    if (this.vault.store !== store) return false;
    if (r.left) return true;
    const id = r.added[0] || r.duplicates.find((d) => !d.inTrash)?.id;
    this.sizes.delete(file);
    if (r.skipped.some((s) => /in use/.test(s.reason))) return false; // try again later
    store.markSeen(file, stamp);
    if (w.after !== 'trash' || !id) return false;
    // The original goes to the Recycle Bin only after the stored copy was read back and is identical.
    const version = store.version(id, r.added[0] ? 1 : null);
    if (r.added[0] && (await this.vault.hashFile(version.blob)) !== version.sha256) {
      this.log('stored copy differs from the original; the original was kept');
      return false;
    }
    if (r.added[0]) await shell.trashItem(file).catch((e) => this.log(`could not move an imported file to the Recycle Bin: ${e.message}`));
    return false;
  }
}

module.exports = { Watcher };
