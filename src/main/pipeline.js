'use strict';
// From a file on disk to a filed document: import → encrypt → read text (sandbox) → fill in → rules.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const cfg = require('./config');
const sec = require('./security');
const { today } = require('./db');

const { limits } = cfg;
const GENERIC_NAME = /^(scan|scanned|img|image|bild|foto|photo|doc|document|dokument|datei|file|unbenannt|untitled|screenshot|pxl|dsc|whatsapp image|adobe scan)?[\s_\-.()\d]*(at|um)?[\s_\-.()\d]*$/i;

/** Does a rule apply? `doc` = { text, title, correspondent, type }. */
function ruleMatches(rule, doc) {
  const test = (c) => {
    const has = String(doc[c.field] || '').toLowerCase().replace(/\s+/g, ' ').includes(c.value.toLowerCase().replace(/\s+/g, ' '));
    return c.op === 'not' ? !has : has;
  };
  return rule.enabled && (rule.all ? rule.when.every(test) : rule.when.some(test));
}

/** Type whose words appear most often in the beginning of the text. */
function typeByWords(types, text) {
  const head = text.slice(0, 6000).toLowerCase();
  let best = null;
  for (const t of types) {
    let score = 0;
    for (const w of t.words) {
      const at = head.indexOf(w.toLowerCase());
      if (at >= 0) score += 1 + (at < 1200 ? 1 : 0) + Math.min(w.length / 30, 0.5);
    }
    if (score && (!best || score > best.score)) best = { name: t.name, score };
  }
  return best?.name || null;
}

const SHIPPED = new Set(cfg.defaults.types.flatMap((x) => x.words.map((w) => w.toLowerCase())));
/**
 * Further categories a text belongs to. One word the person entered is enough; the shipped words are common
 * ("receipt", "patient"), so several different ones must appear.
 */
function moreTypesByWords(types, text, main) {
  const all = text.toLowerCase();
  return types.filter((x) => {
    if (x.name === main) return false;
    const hits = x.words.map((w) => w.toLowerCase()).filter((w) => all.includes(w));
    // "invoice" inside "invoice number" is not a second word.
    const different = hits.filter((w) => !hits.some((o) => o !== w && o.includes(w)));
    return hits.some((w) => !SHIPPED.has(w)) || different.length >= cfg.categories.moreMinWords;
  }).map((x) => x.name);
}

/** The value most of the similar, already filed documents agree on. */
function vote(docs, pick) {
  const n = new Map();
  for (const d of docs) if (pick(d)) n.set(pick(d), (n.get(pick(d)) || 0) + 1);
  const [top] = [...n].sort((a, b) => b[1] - a[1]);
  return top && top[1] >= 2 && top[1] > docs.length / 2 ? top[0] : null;
}

class Pipeline extends EventEmitter {
  /** @param room how many more documents the free version takes (see plus.js)
   *  @param discard moves a file to the Recycle Bin (used when documents are moved instead of copied) */
  constructor({ vault, processor, settings, log, discard = null, room = () => Infinity }) {
    super();
    Object.assign(this, { vault, processor, settings, log, discard, room });
    this.running = false;
    this.failures = new Map();
    this.progress = null;
  }

  // ---------- import ----------
  /** Files below the given paths, without following links. */
  async #collect(paths) {
    const files = [];
    const skipped = [];
    const visit = async (p, root, depth) => {
      if (files.length >= limits.importFilesPerRun) return;
      const st = await fs.promises.lstat(p).catch(() => null);
      if (!st || st.isSymbolicLink()) skipped.push({ name: path.basename(p), reason: st ? 'links are not followed' : 'not found' });
      else if (st.isDirectory()) {
        if (depth > limits.folderDepth) return;
        for (const name of (await fs.promises.readdir(p).catch(() => [])).sort()) await visit(path.join(p, name), root, depth + 1);
      } else if (st.isFile()) {
        // Hidden and temporary files inside folders are ignored silently.
        if (root !== p && /^(\.|~\$|thumbs\.db$|desktop\.ini$)/i.test(path.basename(p))) return;
        files.push({ file: p, rel: root === p ? [] : path.relative(path.dirname(root), path.dirname(p)).split(path.sep).filter(Boolean) });
      }
    };
    for (const p of paths) await visit(p, p, 0);
    return { files, skipped };
  }

  /**
   * Imports files and folders.
   * @returns {Promise<{added:number[], duplicates:object[], skipped:object[], left:number}>} left: not added because the free version is full
   */
  async importPaths(paths, { folderId = null, keepFolders = false, source = 'import' } = {}) {
    const { files, skipped } = await this.#collect(paths);
    const res = { added: [], duplicates: [], skipped, left: 0 };
    for (const [i, { file, rel }] of files.entries()) {
      if (!this.vault.unlocked) throw new Error('BoniDMS was locked during the import.');
      if (this.room() < 1) {
        res.left = files.length - i;
        break;
      }
      this.emit('import', { done: i, total: files.length });
      let target = folderId;
      if (keepFolders) for (const name of rel) target = this.vault.store.addFolder(sec.safeFileName(name, 80), target);
      try {
        const one = await this.importOne(path.basename(file), file, { folderId: target, source });
        this.#note(res, one);
        if (one.id && source === 'import' && this.settings().importMode === 'move') await this.#discard(one.id, file);
      } catch (e) {
        if (!this.vault.unlocked) throw e;
        res.skipped.push({ name: path.basename(file), reason: e.code === 'EBUSY' || e.code === 'EPERM' ? 'in use or not readable' : e.message.slice(0, 200) });
      }
    }
    this.emit('import', { done: files.length, total: files.length });
    this.emit('changed');
    this.pump();
    return res;
  }

  /** "Move": the original goes to the Recycle Bin once the stored copy was read back and is identical. */
  async #discard(id, file) {
    try {
      const ver = this.vault.store.version(id, 1);
      if ((await this.vault.hashFile(ver.blob)) !== ver.sha256) throw new Error('the stored copy differs');
      await this.discard?.(file);
    } catch (e) {
      this.log(`an original was kept: ${e.message}`);
    }
  }

  #note(res, one) {
    if (one.id) res.added.push(one.id);
    else res.duplicates.push(one.duplicate);
    return res;
  }

  async #prepare(name, source) {
    const ext = sec.allowedExt(name);
    if (!ext) throw new Error('this kind of file is not supported');
    let head;
    if (Buffer.isBuffer(source)) head = source.subarray(0, 4);
    else {
      const fh = await fs.promises.open(source, 'r');
      try {
        if ((await fh.stat()).size > limits.importFileBytes) throw new Error('the file is too large');
        head = Buffer.alloc(4);
        await fh.read(head, 0, 4, 0);
      } finally {
        await fh.close();
      }
    }
    if (head[0] === 0x4d && head[1] === 0x5a && ext !== 'txt') throw new Error('this is a program, not a document');
    return ext;
  }

  /** Stores one file (path or bytes). Returns { id } or { duplicate }. */
  async importOne(name, source, opts = {}) {
    const ext = await this.#prepare(name, source);
    const { store } = this.vault;
    const stored = await this.vault.addFile(source, { maxBytes: limits.importFileBytes });
    const dup = this.vault.store === store ? store.findDuplicate(stored.sha256) : null;
    if (dup || this.vault.store !== store) {
      await this.vault.deleteFile(stored.blob);
      if (!dup) throw new Error('BoniDMS was locked during the import.');
      return { duplicate: { name, id: dup.id, title: dup.title, inTrash: !!dup.deletedAt } };
    }
    const title = sec.safeFileName(path.basename(name, path.extname(name)), 250).replace(/_/g, ' ');
    const id = store.addDoc({ title, name: sec.safeDocName(name, ext), ext, ...stored, ...opts });
    return { id };
  }

  async importBytes(name, bytes, opts) {
    // Combining documents that are already here is never refused.
    if (opts.source !== 'combined' && this.room() < 1) return { left: 1 };
    const r = await this.importOne(name, bytes, opts);
    this.emit('changed');
    this.pump();
    return r;
  }

  /** Adds a new version to a document. */
  async addVersion(docId, name, source, note = '') {
    const ext = await this.#prepare(name, source);
    const { store } = this.vault;
    if (!store.doc(docId)) throw new Error('no such document');
    const stored = await this.vault.addFile(source, { maxBytes: limits.importFileBytes });
    if (this.vault.store !== store) {
      await this.vault.deleteFile(stored.blob);
      throw new Error('BoniDMS was locked.');
    }
    if (store.version(docId).sha256 === stored.sha256) {
      await this.vault.deleteFile(stored.blob);
      return { same: true };
    }
    const n = store.addVersion(docId, { name: sec.safeDocName(name, ext), ext, ...stored, note });
    this.emit('changed');
    this.pump();
    return { version: n };
  }

  // ---------- background work ----------
  pump() {
    if (this.running) return;
    this.running = true;
    const { store } = this.vault;
    this.#work().catch((e) => this.log(`background work: ${e.message}`)).finally(() => {
      this.running = false;
      this.progress = null;
      this.emit('progress', null);
      // Locked and unlocked while a document was being read: carry on with the new session.
      if (this.vault.unlocked && this.vault.store !== store) this.pump();
    });
  }

  async #work() {
    let job;
    while (this.vault.unlocked && (job = this.vault.store.nextPending())) {
      const { store } = this.vault;
      const kind = cfg.fileTypes[job.ext].kind;
      this.#report(job, null);
      try {
        if (kind === 'file' || job.size > limits.previewBytes) {
          store.finish(job.id, { state: 'done', problem: kind === 'file' ? 'There is no preview for this kind of file.' : 'This file is too large for a preview.' });
          this.#fill(store, job, { text: '', found: {}, mail: null });
        } else {
          const s = this.settings();
          const { mime } = cfg.fileTypes[job.ext];
          const { ocrDpi, ocrMaxPages, ocrMinTextChars, thumbWidth } = cfg.processor;
          const data = {
            bytes: await this.vault.readFile(job.blob), kind, ext: job.ext, mime, limits: { ...limits, textPreviewPages: cfg.processor.textPreviewPages },
            opts: { ocr: s.ocr, ocrLangs: [...s.ocrLangs], ocrDpi, ocrMaxPages, ocrMinTextChars, thumbWidth, dayFirst: s.dayFirst, today: today(), extraction: cfg.extraction },
          };
          const r = await this.processor.run('analyze', data, { timeout: cfg.processor.analyzeTimeoutMs, progress: (p) => this.#report(job, p) });
          if (this.vault.store !== store) return;
          const isCurrent = store.version(job.doc_id)?.id === job.id;
          store.tx(() => {
            store.finish(job.id, { state: 'done', pages: r.pages, ocr: r.ocr });
            if (!isCurrent) return;
            store.setText(job.doc_id, r.text);
            store.setThumb(job.doc_id, r.thumb);
            this.#fill(store, job, r);
          });
          await this.#attachments(store, job, r.mail);
          this.processor.recycle();
        }
      } catch (e) {
        if (this.vault.store !== store) return; // locked meanwhile: continues after unlocking
        const n = (this.failures.get(job.id) || 0) + 1;
        this.failures.set(job.id, n);
        if (e.problem || n >= cfg.processor.maxAttempts) {
          this.log(`document ${job.doc_id} could not be read: ${e.message}`);
          store.finish(job.id, { state: 'problem', problem: e.problem || 'This document could not be read. It is stored safely and can still be opened.' });
        }
        this.processor.recycle(true);
      }
      this.emit('changed', job.doc_id);
    }
  }

  #report(job, p) {
    const left = this.vault.store?.pendingCount() ?? 0;
    this.progress = { title: job.title, left, page: Number.isSafeInteger(p?.page) ? p.page : null, pages: Number.isSafeInteger(p?.pages) ? p.pages : null };
    this.emit('progress', this.progress);
  }

  async #attachments(store, job, mail) {
    if (!mail?.attachments.length || job.n !== 1) return;
    for (const a of mail.attachments) {
      if (!sec.allowedExt(a.name)) continue;
      const r = await this.importOne(a.name, a.bytes, { source: 'mail', linkTo: job.doc_id }).catch((e) => this.log(`attachment: ${e.message}`));
      if (this.vault.store !== store) return;
      if (r?.duplicate) store.link(job.doc_id, r.duplicate.id);
    }
  }

  /** Fills empty fields of a new document. Nothing a person entered is overwritten. */
  #fill(store, job, { text, found, mail }) {
    const doc = store.doc(job.doc_id);
    if (!doc || !doc.inbox) return;
    if (this.settings().autoFill && job.n === 1) {
      const like = text ? store.similar(doc.id, { limit: 5, filedOnly: true }) : [];
      const head = text.slice(0, 3000).toLowerCase();
      const known = store.names('correspondent').map((c) => c.name).filter((n) => n.length >= 4 && head.includes(n.toLowerCase())).sort((a, b) => b.length - a.length)[0];
      const guess = {
        docDate: mail?.date || found.docDate, dueDate: found.dueDate, ref: found.ref, iban: found.iban,
        correspondent: mail?.sender || known || vote(like, (d) => d.correspondent) || found.sender,
        type: mail ? null : typeByWords(store.names('type'), text) || vote(like, (d) => d.type),
        folderId: vote(like, (d) => d.folderId),
      };
      const patch = {};
      // A combined PDF repeats its parts: their amounts and due dates would count twice.
      if (job.source === 'combined') found = { ...found, amount: null };
      if (job.source === 'combined') guess.dueDate = null;
      for (const [k, val] of Object.entries(guess)) if (val && !doc[k]) patch[k] = val;
      if (patch.type) {
        const learned = like.map((d) => store.moreTypes(d.id));
        const agreed = [...new Set(learned.flat())].filter((name) => vote(learned, (l) => l.includes(name) && name));
        patch.addTypes = [...new Set([...moreTypesByWords(store.names('type'), text, patch.type), ...agreed])];
      }
      if (found.amount && doc.amount == null) Object.assign(patch, { amount: found.amount, currency: found.currency || this.settings().currency });
      if (mail?.subject) patch.title = mail.subject;
      else if (GENERIC_NAME.test(doc.title) && (patch.type || patch.correspondent)) patch.title = [patch.type, patch.correspondent, patch.docDate].filter(Boolean).join(' – ');
      store.update([doc.id], patch);
    }
    this.applyRules([doc.id]);
  }

  /** Runs the rules on documents. Returns how many documents matched. */
  applyRules(ids) {
    const { store } = this.vault;
    const rules = store.rules().filter((r) => r.enabled);
    let n = 0;
    if (!rules.length) return n;
    store.tx(() => {
      for (const id of ids) {
        const d = store.doc(id);
        if (!d) continue;
        const text = store.text(id);
        let hit = false;
        for (const r of rules) {
          if (!ruleMatches(r, { text, title: d.title, correspondent: d.correspondent, type: [d.type, ...d.moreTypes].join('\n') })) continue;
          hit = true;
          const patch = { addTags: r.then.tags, addTypes: r.then.types || [] };
          if (r.then.type) patch.type = r.then.type;
          if (r.then.correspondent) patch.correspondent = d.correspondent = r.then.correspondent;
          if (r.then.folderId && store.folderPath(r.then.folderId).length) patch.folderId = r.then.folderId;
          if (r.then.file) patch.inbox = false;
          store.update([id], patch);
          d.moreTypes = store.moreTypes(id);
          d.type = store.doc(id).type;
        }
        if (hit) n++;
      }
    });
    return n;
  }
}

module.exports = { Pipeline, ruleMatches, typeByWords, moreTypesByWords, vote, GENERIC_NAME };
