'use strict';
// Getting documents out again: single files, a CSV list, or everything (no lock-in).
const fs = require('fs');
const path = require('path');
const sec = require('./security');

/** A free file name in `dir`: "name.pdf", "name (2).pdf" … */
function freeName(dir, base, ext) {
  for (let i = 1; ; i++) {
    const p = path.join(dir, `${base}${i > 1 ? ` (${i})` : ''}.${ext}`);
    if (!fs.existsSync(p)) return p;
  }
}

function exportName(doc, pattern) {
  const values = { date: doc.docDate, year: doc.docDate?.slice(0, 4), title: doc.title, correspondent: doc.correspondent, type: doc.type, category: doc.type, folder: doc.folderPath?.at(-1), ref: doc.ref, id: String(doc.id) };
  const s = pattern.replace(/\{(\w+)\}/g, (_, k) => values[k] || '');
  return sec.safeFileName(s.replace(/\s+/g, ' ').trim() || doc.title);
}

/** One CSV cell. Cells that a spreadsheet would run as a formula are defused. */
function csvCell(x) {
  let s = x == null ? '' : String(x);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const COLUMNS = ['id', 'title', 'correspondent', 'type', 'folder', 'date', 'due', 'amount', 'currency', 'reference', 'iban', 'tags', 'notes', 'added', 'file', 'more_categories'];
function csv(docs, files = new Map()) {
  const rows = docs.map((d) => [d.id, d.title, d.correspondent, d.type, (d.folderPath || []).join(' / '), d.docDate, d.dueDate, d.amount == null ? '' : (d.amount / 100).toFixed(2), d.currency, d.ref, d.iban, d.tags.join(', '), d.notes, d.addedAt, files.get(d.id) || '', d.moreTypes.join(', ')]);
  return `\ufeff${[COLUMNS, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
}

class Exporter {
  constructor({ vault, settings }) {
    Object.assign(this, { vault, settings });
  }

  async files(ids, dir) {
    const { store } = this.vault;
    const pattern = this.settings().exportPattern;
    let n = 0;
    for (const id of ids) {
      const d = store.doc(id);
      if (!d) continue;
      await this.vault.exportFile(store.version(id).blob, freeName(dir, exportName(d, pattern), d.ext));
      store.log('doc.exported', id);
      n++;
    }
    return n;
  }

  /** Everything in readable form: folders, files (all versions), index.csv and documents.json. */
  async everything(dir, progress = () => {}) {
    const { store } = this.vault;
    const root = path.join(dir, `BoniDMS export ${new Date().toISOString().slice(0, 10)}`);
    if (fs.existsSync(root)) throw new Error('There is already an export from today in this folder.');
    await fs.promises.mkdir(root, { recursive: true });
    const rows = store.list({}).rows;
    const pattern = this.settings().exportPattern;
    const docs = [];
    const names = new Map();
    for (const [i, { id }] of rows.entries()) {
      progress({ done: i, total: rows.length });
      const d = store.doc(id);
      const sub = path.join(root, ...d.folderPath.map((f) => sec.safeFileName(f, 60)));
      await fs.promises.mkdir(sub, { recursive: true });
      const base = exportName(d, pattern);
      const file = freeName(sub, base, d.ext);
      await this.vault.exportFile(store.version(id).blob, file);
      names.set(id, path.relative(root, file));
      for (const v of d.versions) {
        if (v.n === d.version) continue;
        const old = path.join(root, 'Older versions');
        await fs.promises.mkdir(old, { recursive: true });
        await this.vault.exportFile(store.version(id, v.n).blob, freeName(old, `${base} v${v.n}`, v.ext));
      }
      docs.push({ ...d, file: names.get(id), text: store.text(id) });
    }
    await fs.promises.writeFile(path.join(root, 'index.csv'), csv(docs, names));
    await fs.promises.writeFile(path.join(root, 'documents.json'), JSON.stringify({ app: 'BoniDMS', exported: new Date().toISOString(), documents: docs }, null, 1));
    store.log('vault.exported', null, `${docs.length} documents`);
    return { dir: root, count: docs.length };
  }

  list(filter) {
    const { store } = this.vault;
    return csv(store.list(filter).rows.map((r) => store.doc(r.id)));
  }
}

module.exports = { Exporter, csvCell, exportName, freeName };
