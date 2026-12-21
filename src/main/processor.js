'use strict';
// Runs the sandboxed document processor windows and checks everything they send back.
// Two windows: one for background work (text, OCR), one for the viewer, so reading never waits.
const path = require('path');
const { BrowserWindow, ipcMain } = require('electron');
const cfg = require('./config');
const sec = require('./security');

const { limits } = cfg;

class ProcessorError extends Error {
  constructor(message, problem = null) {
    super(message);
    this.problem = problem; // text that may be shown to the person
  }
}
const bad = () => {
  throw new ProcessorError('the processor returned invalid data');
};

// ---------- checks on results: a hostile document may have taken over the sandbox ----------
const cleanText = (s, max, multiline = false) => (typeof s === 'string' ? s.slice(0, max).replace(multiline ? /[\x00-\x08\x0b\x0e-\x1f\x7f]/g : /[\x00-\x1f\x7f]/g, ' ') : '');
const cleanDate = (s) => (typeof s === 'string' && /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) ? s : null);
const bytesOf = (x, max) => {
  if (!(x instanceof Uint8Array) || !x.length || x.length > max) bad();
  return Buffer.from(x);
};
const jpegOf = (x, max) => {
  const b = bytesOf(x, max);
  if (b[0] !== 0xff || b[1] !== 0xd8) bad();
  return b;
};
const count = (n, max) => (Number.isSafeInteger(n) && n >= 1 && n <= max ? n : bad());
const num = (n, lo, hi) => (typeof n === 'number' && n >= lo && n <= hi ? n : bad());

const check = {
  analyze(r) {
    const f = r?.found || {};
    const trimmed = (s, max) => cleanText(s, max).replace(/\s+/g, ' ').trim() || null;
    const m = r?.mail;
    return {
      pages: count(r?.pages, limits.pages),
      text: cleanText(r.text, limits.textChars, true),
      ocr: r.ocr === true,
      thumb: jpegOf(r.thumb, limits.thumbBytes),
      found: {
        docDate: cleanDate(f.docDate), dueDate: cleanDate(f.dueDate),
        amount: Number.isSafeInteger(f.amount) && f.amount > 0 && f.amount < 1e13 ? f.amount : null,
        currency: cfg.choices.currency.includes(f.currency) ? f.currency : null,
        ref: trimmed(f.ref, 60), iban: /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(f.iban) ? f.iban : null, sender: trimmed(f.sender, 80),
      },
      mail: !m ? null : {
        subject: trimmed(m.subject, 250), sender: trimmed(m.sender, 80), date: cleanDate(m.date),
        attachments: (Array.isArray(m.attachments) ? m.attachments : []).slice(0, limits.attachments)
          .filter((a) => typeof a?.name === 'string' && a.bytes instanceof Uint8Array && a.bytes.length && a.bytes.length <= limits.previewBytes)
          .map((a) => ({ name: sec.safeFileName(a.name.slice(0, 500)), bytes: Buffer.from(a.bytes) })),
      },
    };
  },
  open(r) {
    if (!Array.isArray(r?.pages)) bad();
    count(r.pages.length, limits.pages);
    return { pages: r.pages.map((p) => [num(p?.[0], 1e-3, 1e6), num(p?.[1], 1e-3, 1e6)]) };
  },
  render: (r) => ({ jpeg: jpegOf(r?.jpeg, limits.pageImageBytes) }),
  words(r) {
    if (!Array.isArray(r?.words)) bad();
    return r.words.slice(0, 5000).map((w) => ({ s: cleanText(w?.s, 1000), x: num(w?.x, -5, 5), y: num(w?.y, -5, 5), w: num(w?.w, 0, 10), h: num(w?.h, 0, 5) }));
  },
  combine: (r) => {
    const bytes = bytesOf(r?.bytes, limits.importFileBytes);
    if (bytes.toString('latin1', 0, 5) !== '%PDF-') bad();
    return { pages: count(r.pages, 1e6), bytes };
  },
  close: () => null,
};

class Processor {
  /** @param {{name:string, session:Electron.Session, log:(m:string)=>void}} opts */
  constructor({ name, session, log }) {
    this.name = name;
    this.session = session;
    this.log = log;
    this.win = null;
    this.jobs = new Map();
    this.nextId = 1;
    this.done = 0;
    this.queue = Promise.resolve();
    const mine = (e) => this.win && sec.isTrustedFrame(e.senderFrame, this.win.webContents);
    this.listeners = {
      'proc:ready': (e) => mine(e) && this.whenReady?.(),
      'proc:progress': (e, id, p) => mine(e) && this.jobs.get(id)?.progress(p),
      'proc:done': (e, id, r) => mine(e) && this.#settle(id, r, null),
      'proc:failed': (e, id, err) => mine(e) && this.#settle(id, null, new ProcessorError(cleanText(err?.message, 500), err?.problem ? cleanText(err.problem, 300) : null)),
    };
    for (const [ch, fn] of Object.entries(this.listeners)) ipcMain.on(ch, fn);
  }

  #settle(id, result, error) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    clearTimeout(job.timer);
    if (error) job.reject(error);
    else {
      try {
        job.resolve(check[job.name](result));
      } catch (e) {
        job.reject(e);
      }
    }
  }

  async #start() {
    if (this.win) return;
    const win = new BrowserWindow({
      show: false, width: 800, height: 600, skipTaskbar: true, focusable: false, title: `BoniDMS ${this.name}`,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'processor-preload.js'), session: this.session,
        contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false, spellcheck: false, devTools: false, backgroundThrottling: false,
      },
    });
    this.win = win;
    this.done = 0;
    win.webContents.on('render-process-gone', (_e, d) => this.win === win && this.stop(`stopped: ${d.reason}`));
    win.webContents.on('console-message', (e) => e.level === 'error' && this.log(`${this.name}: ${cleanText(e.message, 300)}`));
    const ready = new Promise((resolve, reject) => {
      this.whenReady = resolve;
      setTimeout(() => reject(new ProcessorError('the processor did not start')), cfg.processor.renderTimeoutMs).unref?.();
    });
    win.loadURL(`${sec.APP_ORIGIN}/${sec.PROCESSOR_PAGE}`).catch(() => {});
    try {
      await ready;
    } catch (e) {
      this.stop(e.message);
      throw e;
    }
  }

  /** Jobs run one after the other. */
  run(name, data, opts) {
    const result = this.queue.then(() => this.#run(name, data, opts));
    this.queue = result.catch(() => {});
    return result;
  }

  async #run(name, data, { timeout = cfg.processor.renderTimeoutMs, progress = () => {} } = {}) {
    await this.#start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop('took too long'), timeout);
      this.jobs.set(id, { name, resolve, reject, progress, timer });
      this.win.webContents.send('job', { id, name, data });
    });
  }

  /** A fresh process every few documents: whatever a hostile file did to the sandbox ends with it. */
  recycle(force = false) {
    if (++this.done >= cfg.processor.recycleAfterJobs || force) this.stop('recycled');
  }

  stop(reason = 'closed') {
    const { win } = this;
    this.win = null;
    for (const [id, job] of [...this.jobs]) {
      this.jobs.delete(id);
      clearTimeout(job.timer);
      job.reject(new ProcessorError(`processor ${reason}`));
    }
    if (win && !win.isDestroyed()) win.destroy();
  }

  dispose() {
    for (const [ch, fn] of Object.entries(this.listeners)) ipcMain.removeListener(ch, fn);
    this.stop();
  }
}

module.exports = { Processor, ProcessorError, check };
