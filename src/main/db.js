'use strict';
// The encrypted index. All values are bound parameters; table and column names never come from input.
const { hmac } = require('./crypto');
const { parse } = require('./search');
const { newCode } = require('./naming');
const cfg = require('./config');
const { t } = require('./i18n');

const SCHEMA = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE types (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, words TEXT NOT NULL DEFAULT '[]');
  CREATE TABLE correspondents (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
  CREATE TABLE folders (id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE);
  CREATE UNIQUE INDEX folders_name ON folders (ifnull(parent_id, 0), name);
  CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
  CREATE TABLE docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    type_id INTEGER REFERENCES types(id) ON DELETE SET NULL,
    correspondent_id INTEGER REFERENCES correspondents(id) ON DELETE SET NULL,
    folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    doc_date TEXT, due_date TEXT, due_done INTEGER NOT NULL DEFAULT 0,
    amount INTEGER, currency TEXT, ref TEXT, iban TEXT,
    notes TEXT NOT NULL DEFAULT '',
    inbox INTEGER NOT NULL DEFAULT 1, fav INTEGER NOT NULL DEFAULT 0,
    protected_until TEXT,
    source TEXT,
    added_at TEXT NOT NULL, modified_at TEXT NOT NULL, deleted_at TEXT,
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX docs_added ON docs (deleted_at, added_at);
  CREATE INDEX docs_due ON docs (due_date) WHERE due_date IS NOT NULL;
  CREATE INDEX docs_folder ON docs (folder_id);
  CREATE INDEX docs_correspondent ON docs (correspondent_id);
  CREATE INDEX docs_type ON docs (type_id);
  CREATE TABLE versions (
    id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, n INTEGER NOT NULL,
    blob TEXT NOT NULL UNIQUE, name TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', pages INTEGER,
    state TEXT NOT NULL DEFAULT 'pending', problem TEXT, ocr INTEGER NOT NULL DEFAULT 0,
    UNIQUE (doc_id, n)
  );
  CREATE INDEX versions_sha ON versions (sha256);
  CREATE INDEX versions_state ON versions (state);
  CREATE TABLE doc_tags (doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (doc_id, tag_id)) WITHOUT ROWID;
  CREATE INDEX doc_tags_tag ON doc_tags (tag_id);
  CREATE TABLE links (a INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, b INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, PRIMARY KEY (a, b)) WITHOUT ROWID;
  CREATE INDEX links_b ON links (b);
  CREATE TABLE fields (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
  CREATE TABLE doc_fields (doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, field_id INTEGER NOT NULL REFERENCES fields(id) ON DELETE CASCADE, value TEXT NOT NULL, PRIMARY KEY (doc_id, field_id)) WITHOUT ROWID;
  CREATE TABLE thumbs (doc_id INTEGER PRIMARY KEY REFERENCES docs(id) ON DELETE CASCADE, jpeg BLOB NOT NULL);
  CREATE TABLE searches (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, filter TEXT NOT NULL);
  CREATE TABLE rules (id INTEGER PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, body TEXT NOT NULL);
  CREATE TABLE watched (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, after TEXT NOT NULL DEFAULT 'keep');
  CREATE TABLE seen (path TEXT PRIMARY KEY, stamp TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE activity (id INTEGER PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, doc_id INTEGER, detail TEXT NOT NULL DEFAULT '', mac TEXT NOT NULL);
  CREATE INDEX activity_doc ON activity (doc_id);
  CREATE VIRTUAL TABLE fts USING fts5(title, meta, notes, body, tokenize = "unicode61 remove_diacritics 2", prefix = '2 3');
  `,
  // 2: categories have a short code; the current file of a document can be a normal file.
  `
  ALTER TABLE types ADD COLUMN code TEXT;
  ALTER TABLE versions ADD COLUMN path TEXT;
  ALTER TABLE versions ADD COLUMN stamp TEXT;
  ALTER TABLE versions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX versions_path ON versions (path) WHERE path IS NOT NULL;
  `,
  // 3: further categories. docs.type_id stays the main one: it decides the file's folder, name and sums. Never holds the main one too.
  `
  CREATE TABLE doc_types (doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE, type_id INTEGER NOT NULL REFERENCES types(id) ON DELETE CASCADE, PRIMARY KEY (doc_id, type_id)) WITHOUT ROWID;
  CREATE INDEX doc_types_type ON doc_types (type_id);
  `,
];

const now = () => new Date().toISOString();
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => isoDay(new Date());
const addDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
const marks = (a) => a.map(() => '?').join(',');
const NAMED = { type: 'types', correspondent: 'correspondents', tag: 'tags', field: 'fields' };
const SORTS = {
  added: 'd.added_at DESC, d.id DESC',
  date: 'd.doc_date IS NULL, d.doc_date DESC, d.id DESC',
  oldest: 'd.doc_date IS NULL, d.doc_date, d.id',
  title: 'd.title COLLATE NOCASE, d.id',
  correspondent: 'c.name IS NULL, c.name COLLATE NOCASE, d.doc_date DESC',
  type: 't.name IS NULL, t.name COLLATE NOCASE, d.doc_date DESC, d.id DESC',
  amount: 'd.amount IS NULL, d.amount DESC, d.id DESC',
  due: 'd.due_date IS NULL, d.due_date, d.id',
};
const OPS = { '>': '>', '>=': '>=', '<': '<', '<=': '<=', '=': '=' };
const COLS = { title: 'title', folderId: 'folder_id', docDate: 'doc_date', dueDate: 'due_date', dueDone: 'due_done', amount: 'amount', currency: 'currency', ref: 'ref', iban: 'iban', notes: 'notes', inbox: 'inbox', fav: 'fav', protectedUntil: 'protected_until' };
const ROW = `d.id, d.title, d.type_id AS typeId, t.name AS type, d.correspondent_id AS correspondentId, c.name AS correspondent,
  d.folder_id AS folderId, d.doc_date AS docDate, d.due_date AS dueDate, d.due_done AS dueDone, d.amount, d.currency, d.inbox, d.fav,
  d.protected_until AS protectedUntil, d.added_at AS addedAt, d.modified_at AS modifiedAt, d.deleted_at AS deletedAt, d.version, v.ext, v.size, v.pages, v.state,
  (SELECT group_concat(g.name, char(31)) FROM doc_tags x JOIN tags g ON g.id = x.tag_id WHERE x.doc_id = d.id) AS tags,
  (SELECT group_concat(name, char(31)) FROM (SELECT g.name FROM doc_types x JOIN types g ON g.id = x.type_id WHERE x.doc_id = d.id ORDER BY g.name COLLATE NOCASE)) AS moreTypes`;
const FROM = `FROM docs d JOIN versions v ON v.doc_id = d.id AND v.n = d.version LEFT JOIN types t ON t.id = d.type_id LEFT JOIN correspondents c ON c.id = d.correspondent_id`;

const toRow = (r) => ({ ...r, tags: r.tags ? r.tags.split('\x1f') : [], moreTypes: r.moreTypes ? r.moreTypes.split('\x1f') : [], fav: !!r.fav, inbox: !!r.inbox, dueDone: !!r.dueDone });

class Store {
  constructor(db, auditKey) {
    this.db = db;
    this.auditKey = auditKey;
    this.cache = new Map();
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    db.pragma('temp_store = MEMORY'); // never spill plaintext into temp files
    db.pragma('secure_delete = ON');
    db.pragma('trusted_schema = OFF');
    this.migrate();
  }

  migrate() {
    const have = this.db.pragma('user_version', { simple: true });
    if (have > SCHEMA.length) throw new Error('made by a newer version of BoniDMS');
    for (let i = have; i < SCHEMA.length; i++) {
      this.tx(() => {
        this.db.exec(SCHEMA[i]);
        this.db.pragma(`user_version = ${i + 1}`);
      });
    }
    this.#codes();
  }
  /** Every category has its own code. */
  #codes() {
    const all = this.q('SELECT id, name, code FROM types ORDER BY id').all();
    const taken = new Set(all.map((t) => t.code).filter(Boolean));
    for (const t of all) {
      if (t.code) continue;
      const usual = cfg.defaults.types.find((d) => d.name === t.name)?.code;
      const code = usual && !taken.has(usual) ? usual : newCode(t.name, taken);
      taken.add(code);
      this.q('UPDATE types SET code = ? WHERE id = ?').run(code, t.id);
    }
  }
  checkpoint() {
    this.db.pragma('wal_checkpoint(TRUNCATE)');
  }
  close() {
    this.checkpoint();
    this.cache.clear();
    this.db.close();
  }
  q(sql) {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      if (this.cache.size > 300) this.cache.clear();
      this.cache.set(sql, s);
    }
    return s;
  }
  tx(fn) {
    return this.db.inTransaction ? fn() : this.db.transaction(fn)();
  }

  seedDefaults({ types, folders }) {
    this.tx(() => {
      for (const x of types) this.q('INSERT OR IGNORE INTO types (name, words, code) VALUES (?, ?, ?)').run(x.name, JSON.stringify(x.words), x.code);
      for (const f of folders) this.addFolder(f);
    });
  }

  // ---------- settings ----------
  getSetting(key, fallback = null) {
    const r = this.q('SELECT value FROM settings WHERE key = ?').get(key);
    return r ? JSON.parse(r.value) : fallback;
  }
  setSetting(key, value) {
    this.q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  }

  // ---------- activity log: each entry authenticates the one before it ----------
  log(action, docId = null, detail = '') {
    this.tx(() => {
      const prev = this.q('SELECT id, mac FROM activity ORDER BY id DESC LIMIT 1').get();
      const id = (prev?.id || 0) + 1;
      const at = now();
      const text = String(detail).slice(0, 500);
      const mac = hmac(this.auditKey, JSON.stringify([prev?.mac || '', id, at, action, docId, text]));
      this.q('INSERT INTO activity (id, at, action, doc_id, detail, mac) VALUES (?, ?, ?, ?, ?, ?)').run(id, at, action, docId, text, mac);
      this.setSetting('activityHead', { id, mac });
    });
  }
  activity({ before = null, docId = null, limit = 200 } = {}) {
    return this.q(`SELECT a.id, a.at, a.action, a.doc_id AS docId, a.detail, d.title FROM activity a LEFT JOIN docs d ON d.id = a.doc_id
      WHERE a.id < ifnull(?, 9e15) AND (? IS NULL OR a.doc_id = ?) ORDER BY a.id DESC LIMIT ?`).all(before, docId, docId, limit);
  }
  verifyActivity() {
    let mac = '';
    let id = 0;
    for (const r of this.db.prepare('SELECT id, at, action, doc_id, detail, mac FROM activity ORDER BY id').all()) {
      id++;
      if (r.id !== id || r.mac !== hmac(this.auditKey, JSON.stringify([mac, r.id, r.at, r.action, r.doc_id, r.detail]))) return { ok: false, entries: id };
      mac = r.mac;
    }
    const head = this.getSetting('activityHead');
    return { ok: (head?.id || 0) === id && (head?.mac || '') === mac, entries: id };
  }

  // ---------- names: types, correspondents, tags, custom fields ----------
  findName(kind, name) {
    return this.q(`SELECT id, name FROM ${NAMED[kind]} WHERE name = ?`).get(name) || null;
  }
  nameId(kind, name) {
    const have = this.findName(kind, name);
    if (have) return have.id;
    const id = Number(this.q(`INSERT INTO ${NAMED[kind]} (name) VALUES (?)`).run(name).lastInsertRowid);
    if (kind === 'type') this.#codes();
    return id;
  }
  names(kind) {
    if (kind === 'tag') return this.q('SELECT g.id, g.name, count(d.id) AS count FROM tags g LEFT JOIN doc_tags x ON x.tag_id = g.id LEFT JOIN docs d ON d.id = x.doc_id AND d.deleted_at IS NULL GROUP BY g.id ORDER BY g.name COLLATE NOCASE').all();
    if (kind === 'field') return this.q('SELECT f.id, f.name, count(x.doc_id) AS count FROM fields f LEFT JOIN doc_fields x ON x.field_id = f.id GROUP BY f.id ORDER BY f.name COLLATE NOCASE').all();
    if (kind === 'type') {
      return this.q(`SELECT n.id, n.name, n.words, n.code, count(d.id) AS count, max(d.doc_date) AS last FROM types n
        LEFT JOIN (SELECT id AS doc_id, type_id FROM docs WHERE type_id IS NOT NULL UNION ALL SELECT doc_id, type_id FROM doc_types) x ON x.type_id = n.id
        LEFT JOIN docs d ON d.id = x.doc_id AND d.deleted_at IS NULL GROUP BY n.id ORDER BY n.name COLLATE NOCASE`).all().map((r) => ({ ...r, words: JSON.parse(r.words) }));
    }
    return this.q(`SELECT n.id, n.name, count(d.id) AS count, max(d.doc_date) AS last FROM ${NAMED[kind]} n LEFT JOIN docs d ON d.${kind}_id = n.id AND d.deleted_at IS NULL GROUP BY n.id ORDER BY n.name COLLATE NOCASE`).all();
  }
  docsWith(kind, id) {
    const sql = kind === 'tag' ? 'SELECT doc_id AS id FROM doc_tags WHERE tag_id = ?' : kind === 'field' ? 'SELECT doc_id AS id FROM doc_fields WHERE field_id = ?' : `SELECT id FROM docs WHERE ${kind}_id = ?`;
    const ids = this.q(sql).all(id).map((r) => r.id);
    return kind === 'type' ? ids.concat(this.q('SELECT doc_id AS id FROM doc_types WHERE type_id = ?').all(id).map((r) => r.id)) : ids;
  }
  /** Further categories exist only next to a main one: without it, the first of them takes its place. */
  #mainType(docId) {
    const next = this.q('SELECT x.type_id AS id FROM doc_types x JOIN types t ON t.id = x.type_id JOIN docs d ON d.id = x.doc_id WHERE x.doc_id = ? AND d.type_id IS NULL ORDER BY t.name COLLATE NOCASE LIMIT 1').get(docId);
    if (next) this.q('UPDATE docs SET type_id = ? WHERE id = ?').run(next.id, docId);
    this.q('DELETE FROM doc_types WHERE doc_id = ? AND type_id = (SELECT type_id FROM docs WHERE id = ?)').run(docId, docId);
  }
  /** Renames; if the new name exists already, the two are merged. */
  rename(kind, id, name) {
    const table = NAMED[kind];
    this.tx(() => {
      const docs = this.docsWith(kind, id);
      const other = this.q(`SELECT id FROM ${table} WHERE name = ? AND id <> ?`).get(name, id);
      if (!other) this.q(`UPDATE ${table} SET name = ? WHERE id = ?`).run(name, id);
      else {
        if (kind === 'tag') this.q('INSERT OR IGNORE INTO doc_tags (doc_id, tag_id) SELECT doc_id, ? FROM doc_tags WHERE tag_id = ?').run(other.id, id);
        else if (kind === 'field') this.q('INSERT OR IGNORE INTO doc_fields (doc_id, field_id, value) SELECT doc_id, ?, value FROM doc_fields WHERE field_id = ?').run(other.id, id);
        else this.q(`UPDATE docs SET ${kind}_id = ? WHERE ${kind}_id = ?`).run(other.id, id);
        if (kind === 'type') this.q('INSERT OR IGNORE INTO doc_types (doc_id, type_id) SELECT doc_id, ? FROM doc_types WHERE type_id = ?').run(other.id, id);
        this.q(`DELETE FROM ${table} WHERE id = ?`).run(id);
        if (kind === 'type') docs.forEach((d) => this.#mainType(d));
      }
      docs.forEach((d) => this.reindex(d));
    });
  }
  removeName(kind, id) {
    this.tx(() => {
      const docs = this.docsWith(kind, id);
      this.q(`DELETE FROM ${NAMED[kind]} WHERE id = ?`).run(id);
      if (kind === 'type') docs.forEach((d) => this.#mainType(d));
      docs.forEach((d) => this.reindex(d));
    });
  }
  setTypeWords(id, words) {
    this.q('UPDATE types SET words = ? WHERE id = ?').run(JSON.stringify(words), id);
  }

  setTypeCode(id, code) {
    const other = this.q('SELECT name FROM types WHERE code = ? AND id <> ?').get(code, id);
    if (other) throw new Error(t('The code {code} already belongs to “{name}”.', { code, name: other.name }));
    this.q('UPDATE types SET code = ? WHERE id = ?').run(code, id);
  }

  // ---------- where files are ----------
  /** Every stored file with what decides its place and name. */
  placements() {
    return this.q(`SELECT v.id, v.doc_id AS docId, v.name, v.ext, v.blob, v.size, v.sha256, v.path, v.stamp, v.pinned, v.n = d.version AS current,
      d.title, d.inbox, d.ref, d.doc_date AS docDate, d.added_at AS addedAt, d.deleted_at IS NOT NULL AS deleted, t.name AS type, t.code, c.name AS correspondent
      FROM versions v JOIN docs d ON d.id = v.doc_id LEFT JOIN types t ON t.id = d.type_id LEFT JOIN correspondents c ON c.id = d.correspondent_id ORDER BY v.id`).all();
  }
  placement(docId) {
    return this.placements().find((r) => r.docId === docId && r.current) || null;
  }
  pathOf(blob) {
    return this.q('SELECT path FROM versions WHERE blob = ?').get(blob)?.path || null;
  }
  setPath(versionId, file, stamp, pinned = false) {
    this.q('UPDATE versions SET path = ?, stamp = ?, pinned = ? WHERE id = ?').run(file, stamp, pinned ? 1 : 0, versionId);
  }
  setSealed(versionId, size, sha256) {
    this.q('UPDATE versions SET path = NULL, stamp = NULL, pinned = 0, size = ?, sha256 = ? WHERE id = ?').run(size, sha256, versionId);
  }
  /** After a restore all files are in the vault again. */
  forgetPaths() {
    this.db.prepare('UPDATE versions SET path = NULL, stamp = NULL, pinned = 0').run();
  }
  /** The file was edited outside BoniDMS: read it again. A new file id makes the next backup take it. */
  contentChanged(versionId, blob, size, sha256, stamp) {
    this.tx(() => {
      this.q("UPDATE versions SET blob = ?, size = ?, sha256 = ?, stamp = ?, state = 'pending', problem = NULL WHERE id = ?").run(blob, size, sha256, stamp, versionId);
      const { doc_id: id } = this.q('SELECT doc_id FROM versions WHERE id = ?').get(versionId);
      this.q('UPDATE docs SET modified_at = ? WHERE id = ?').run(now(), id);
      this.log('doc.editedOutside', id);
    });
  }

  // ---------- folders ----------
  folders() {
    return this.q('SELECT f.id, f.name, f.parent_id AS parentId, count(d.id) AS count FROM folders f LEFT JOIN docs d ON d.folder_id = f.id AND d.deleted_at IS NULL GROUP BY f.id ORDER BY f.name COLLATE NOCASE').all();
  }
  addFolder(name, parentId = null) {
    const r = this.q('SELECT id FROM folders WHERE name = ? AND ifnull(parent_id, 0) = ?').get(name, parentId || 0);
    return r ? r.id : Number(this.q('INSERT INTO folders (name, parent_id) VALUES (?, ?)').run(name, parentId).lastInsertRowid);
  }
  #reindexTree(id) {
    for (const f of this.folderTree(id)) this.docsIn(f).forEach((d) => this.reindex(d));
  }
  docsIn(folderId) {
    return this.q('SELECT id FROM docs WHERE folder_id = ?').all(folderId).map((r) => r.id);
  }
  renameFolder(id, name) {
    this.tx(() => {
      this.q('UPDATE folders SET name = ? WHERE id = ?').run(name, id);
      this.#reindexTree(id);
    });
  }
  moveFolder(id, parentId) {
    if (parentId && this.folderTree(id).includes(parentId)) throw new Error('A folder cannot be moved into itself.');
    this.tx(() => {
      this.q('UPDATE folders SET parent_id = ? WHERE id = ?').run(parentId, id);
      this.#reindexTree(id);
    });
  }
  /** Removes a folder and its subfolders. The documents stay, without a folder. */
  removeFolder(id) {
    this.tx(() => {
      const docs = this.folderTree(id).flatMap((f) => this.docsIn(f));
      this.q('DELETE FROM folders WHERE id = ?').run(id);
      docs.forEach((d) => this.reindex(d));
    });
  }
  folderTree(id) {
    return this.q('WITH RECURSIVE s(id) AS (SELECT ? UNION SELECT f.id FROM folders f JOIN s ON f.parent_id = s.id) SELECT id FROM s').all(id).map((r) => r.id);
  }
  folderPath(id) {
    const names = [];
    for (let i = 0; id && i < 64; i++) {
      const f = this.q('SELECT name, parent_id FROM folders WHERE id = ?').get(id);
      if (!f) break;
      names.unshift(f.name);
      id = f.parent_id;
    }
    return names;
  }

  /** The newest document's number, and how many documents came after it (without the trash). */
  lastDocId() {
    return this.q('SELECT ifnull(max(id), 0) AS n FROM docs').get().n;
  }
  addedAfter(id) {
    return this.q('SELECT count(*) AS n FROM docs WHERE id > ? AND deleted_at IS NULL').get(id).n;
  }

  // ---------- documents ----------
  addDoc({ title, name, ext, blob, size, sha256, source = null, folderId = null, tags = [], linkTo = null }) {
    return this.tx(() => {
      const at = now();
      const id = Number(this.q('INSERT INTO docs (title, folder_id, source, added_at, modified_at) VALUES (?, ?, ?, ?, ?)').run(title, folderId, source, at, at).lastInsertRowid);
      this.q('INSERT INTO versions (doc_id, n, blob, name, ext, size, sha256, created_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?)').run(id, blob, name, ext, size, sha256, at);
      for (const t of tags) this.q('INSERT OR IGNORE INTO doc_tags (doc_id, tag_id) VALUES (?, ?)').run(id, this.nameId('tag', t));
      if (linkTo) this.link(id, linkTo);
      this.q("INSERT INTO fts (rowid, title, meta, notes, body) VALUES (?, ?, '', '', '')").run(id, title);
      this.reindex(id);
      this.log('doc.added', id, name);
      return id;
    });
  }
  addVersion(docId, { name, ext, blob, size, sha256, note = '' }) {
    return this.tx(() => {
      const n = this.q('SELECT max(n) AS n FROM versions WHERE doc_id = ?').get(docId).n + 1;
      this.q('INSERT INTO versions (doc_id, n, blob, name, ext, size, sha256, created_at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(docId, n, blob, name, ext, size, sha256, now(), note);
      this.q('UPDATE docs SET version = ?, modified_at = ? WHERE id = ?').run(n, now(), docId);
      this.log('doc.version', docId, `version ${n}: ${name}`);
      return n;
    });
  }
  useVersion(docId, n) {
    this.tx(() => {
      if (!this.q('SELECT 1 FROM versions WHERE doc_id = ? AND n = ?').get(docId, n)) throw new Error('no such version');
      this.q('UPDATE docs SET version = ?, modified_at = ? WHERE id = ?').run(n, now(), docId);
      this.requeue([docId]);
      this.log('doc.versionRestored', docId, `version ${n}`);
    });
  }
  findDuplicate(sha256) {
    return this.q('SELECT d.id, d.title, d.deleted_at AS deletedAt FROM versions v JOIN docs d ON d.id = v.doc_id WHERE v.sha256 = ? ORDER BY d.deleted_at IS NOT NULL LIMIT 1').get(sha256) || null;
  }
  version(docId, n = null) {
    return this.q('SELECT v.*, d.title, d.deleted_at, d.version AS current FROM versions v JOIN docs d ON d.id = v.doc_id WHERE v.doc_id = ? AND v.n = ifnull(?, d.version)').get(docId, n) || null;
  }
  nextPending() {
    return this.q("SELECT v.*, d.title, d.source, d.inbox FROM versions v JOIN docs d ON d.id = v.doc_id AND d.version = v.n WHERE v.state = 'pending' ORDER BY v.id LIMIT 1").get() || null;
  }
  pendingCount() {
    return this.q("SELECT count(*) AS n FROM versions v JOIN docs d ON d.id = v.doc_id AND d.version = v.n WHERE v.state = 'pending'").get().n;
  }
  finish(versionId, { state, pages = null, problem = null, ocr = false }) {
    this.q('UPDATE versions SET state = ?, pages = ?, problem = ?, ocr = ? WHERE id = ?').run(state, pages, problem, ocr ? 1 : 0, versionId);
  }
  requeue(ids) {
    this.tx(() => ids.forEach((id) => this.q("UPDATE versions SET state = 'pending', problem = NULL WHERE doc_id = ? AND n = (SELECT version FROM docs WHERE id = ?)").run(id, id)));
  }
  setText(docId, body) {
    this.q('UPDATE fts SET body = ? WHERE rowid = ?').run(body, docId);
  }
  text(docId) {
    return this.q('SELECT body FROM fts WHERE rowid = ?').get(docId)?.body || '';
  }
  setThumb(docId, jpeg) {
    this.q('INSERT INTO thumbs (doc_id, jpeg) VALUES (?, ?) ON CONFLICT (doc_id) DO UPDATE SET jpeg = excluded.jpeg').run(docId, jpeg);
  }
  thumb(docId) {
    return this.q('SELECT jpeg FROM thumbs WHERE doc_id = ?').get(docId)?.jpeg || null;
  }
  docTags(id) {
    return this.q('SELECT g.name FROM doc_tags x JOIN tags g ON g.id = x.tag_id WHERE x.doc_id = ? ORDER BY g.name COLLATE NOCASE').all(id).map((r) => r.name);
  }
  moreTypes(id) {
    return this.q('SELECT t.name FROM doc_types x JOIN types t ON t.id = x.type_id WHERE x.doc_id = ? ORDER BY t.name COLLATE NOCASE').all(id).map((r) => r.name);
  }
  /** Keeps the searchable title, names, tags and notes of a document up to date. */
  reindex(id) {
    const d = this.q(`SELECT d.title, d.notes, d.ref, d.iban, d.folder_id, t.name AS type, c.name AS corr, v.name AS file ${FROM} WHERE d.id = ?`).get(id);
    if (!d) return;
    const fields = this.q('SELECT value FROM doc_fields WHERE doc_id = ?').all(id).map((r) => r.value);
    const meta = [d.corr, d.type, ...this.moreTypes(id), d.ref, d.iban, d.file, ...this.docTags(id), ...fields, ...this.folderPath(d.folder_id)].filter(Boolean).join(' \n ');
    this.q('UPDATE fts SET title = ?, meta = ?, notes = ? WHERE rowid = ?').run(d.title, meta, d.notes, id);
  }

  doc(id) {
    const r = this.q(`SELECT ${ROW}, d.ref, d.iban, d.notes, d.source, v.name AS fileName, v.problem, v.ocr, v.sha256 ${FROM} WHERE d.id = ?`).get(id);
    if (!r) return null;
    return {
      ...toRow(r),
      ocr: !!r.ocr,
      folderPath: this.folderPath(r.folderId),
      fields: this.q('SELECT f.id, f.name, x.value FROM doc_fields x JOIN fields f ON f.id = x.field_id WHERE x.doc_id = ? ORDER BY f.name COLLATE NOCASE').all(id),
      versions: this.q('SELECT n, name, ext, size, created_at AS createdAt, note, pages FROM versions WHERE doc_id = ? ORDER BY n DESC').all(id),
      links: this.q('SELECT d.id, d.title, d.doc_date AS docDate FROM links l JOIN docs d ON d.id = CASE WHEN l.a = @id THEN l.b ELSE l.a END WHERE (l.a = @id OR l.b = @id) AND d.deleted_at IS NULL ORDER BY d.title').all({ id }),
    };
  }

  /** Changes one or many documents. `patch` was validated in security.js. */
  update(ids, patch) {
    this.tx(() => {
      const set = [];
      const val = [];
      for (const [k, col] of Object.entries(COLS)) {
        if (!(k in patch)) continue;
        set.push(`${col} = ?`);
        val.push(typeof patch[k] === 'boolean' ? Number(patch[k]) : patch[k]);
      }
      for (const kind of ['type', 'correspondent']) {
        if (!(kind in patch)) continue;
        set.push(`${kind}_id = ?`);
        val.push(patch[kind] ? this.nameId(kind, patch[kind]) : null);
      }
      for (const id of ids) {
        const cur = this.q('SELECT protected_until AS until FROM docs WHERE id = ?').get(id);
        if (!cur) continue;
        if ('protectedUntil' in patch && cur.until && cur.until >= today() && (!patch.protectedUntil || patch.protectedUntil < cur.until)) {
          throw new Error(`This document is protected until ${cur.until}. Protection can only be extended.`);
        }
        if (set.length) this.q(`UPDATE docs SET ${set.join(', ')}, modified_at = ? WHERE id = ?`).run(...val, now(), id);
        if ('type' in patch) this.#mainType(id);
        for (const name of patch.removeTypes || []) this.q('DELETE FROM doc_types WHERE doc_id = ? AND type_id = (SELECT id FROM types WHERE name = ?)').run(id, name);
        for (const name of patch.addTypes || []) {
          this.q('INSERT OR IGNORE INTO doc_types (doc_id, type_id) VALUES (?, ?)').run(id, this.nameId('type', name));
          this.#mainType(id);
        }
        for (const t of patch.addTags || []) this.q('INSERT OR IGNORE INTO doc_tags (doc_id, tag_id) VALUES (?, ?)').run(id, this.nameId('tag', t));
        for (const t of patch.removeTags || []) this.q('DELETE FROM doc_tags WHERE doc_id = ? AND tag_id = (SELECT id FROM tags WHERE name = ?)').run(id, t);
        for (const [name, value] of Object.entries(patch.fields || {})) {
          if (value) this.q('INSERT INTO doc_fields (doc_id, field_id, value) VALUES (?, ?, ?) ON CONFLICT (doc_id, field_id) DO UPDATE SET value = excluded.value').run(id, this.nameId('field', name), value);
          else this.q('DELETE FROM doc_fields WHERE doc_id = ? AND field_id = (SELECT id FROM fields WHERE name = ?)').run(id, name);
        }
        // A file the person moved by hand stays there until its details change here.
        if (['title', 'type', 'addTypes', 'correspondent', 'docDate', 'ref', 'inbox'].some((k) => k in patch)) this.q('UPDATE versions SET pinned = 0 WHERE doc_id = ? AND pinned = 1').run(id);
        this.reindex(id);
      }
    });
  }
  link(a, b) {
    if (a !== b) this.q('INSERT OR IGNORE INTO links (a, b) VALUES (?, ?)').run(Math.min(a, b), Math.max(a, b));
  }
  unlink(a, b) {
    this.q('DELETE FROM links WHERE a = ? AND b = ?').run(Math.min(a, b), Math.max(a, b));
  }

  // ---------- trash ----------
  title(id) {
    return this.q('SELECT title FROM docs WHERE id = ?').get(id)?.title || '';
  }
  isProtected(id) {
    return !!this.q('SELECT 1 FROM docs WHERE id = ? AND protected_until >= ?').get(id, today());
  }
  trash(ids) {
    const res = { deleted: 0, protected: 0 };
    this.tx(() => {
      for (const id of ids) {
        if (this.isProtected(id)) res.protected++;
        else if (this.q('UPDATE docs SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(now(), id).changes) {
          this.log('doc.trashed', id, this.title(id));
          res.deleted++;
        }
      }
    });
    return res;
  }
  restore(ids) {
    this.tx(() => {
      for (const id of ids) if (this.q('UPDATE docs SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL').run(id).changes) this.log('doc.restored', id, this.title(id));
    });
  }
  /** Deletes for good and returns the files to delete: [{ blob, path }]. Only documents in the trash. */
  purge(ids) {
    const blobs = [];
    this.tx(() => {
      for (const id of ids) {
        const d = this.q('SELECT title FROM docs WHERE id = ? AND deleted_at IS NOT NULL').get(id);
        if (!d || this.isProtected(id)) continue;
        blobs.push(...this.q('SELECT blob, path FROM versions WHERE doc_id = ?').all(id));
        this.q('DELETE FROM fts WHERE rowid = ?').run(id);
        this.q('DELETE FROM docs WHERE id = ?').run(id);
        this.log('doc.purged', id, d.title);
      }
    });
    return blobs;
  }
  expiredTrash(days) {
    return this.q('SELECT id FROM docs WHERE deleted_at < ?').all(new Date(Date.now() - days * 864e5).toISOString()).map((r) => r.id);
  }
  trashIds() {
    return this.q('SELECT id FROM docs WHERE deleted_at IS NOT NULL').all().map((r) => r.id);
  }
  hasBlob(blob) {
    return !!this.q('SELECT 1 FROM versions WHERE blob = ?').get(blob);
  }
  allVersions() {
    return this.q('SELECT v.id, v.doc_id AS docId, v.n, v.blob, v.path, v.sha256, v.name, d.title FROM versions v JOIN docs d ON d.id = v.doc_id').all();
  }

  // ---------- search ----------
  where(f) {
    const w = [f.trash ? 'd.deleted_at IS NOT NULL' : 'd.deleted_at IS NULL'];
    const p = [];
    const add = (sql, ...vals) => {
      w.push(sql);
      p.push(...vals);
    };
    const like = (x) => `%${x.replace(/[\\%_]/g, '\\$&')}%`;
    const inFolders = (ids) => add(ids.length ? `d.folder_id IN (${marks(ids)})` : '0', ...ids);
    const s = parse(f.text || '');
    const is = new Set([...(f.is || []), ...s.is]);
    if (s.match) add('d.id IN (SELECT rowid FROM fts WHERE fts MATCH ?)', s.match);
    if (s.exclude) add('d.id NOT IN (SELECT rowid FROM fts WHERE fts MATCH ?)', s.exclude);
    const inTypes = (ids) => add(`(d.type_id IN (${marks(ids)}) OR d.id IN (SELECT doc_id FROM doc_types WHERE type_id IN (${marks(ids)})))`, ...ids, ...ids);
    if (f.types?.length) (f.allTypes ? f.types.map((x) => [x]) : [f.types]).forEach(inTypes);
    if (f.correspondents?.length) add(`d.correspondent_id IN (${marks(f.correspondents)})`, ...f.correspondents);
    for (const t of f.tags || []) add('d.id IN (SELECT doc_id FROM doc_tags WHERE tag_id = ?)', t);
    if (f.folderId) inFolders(this.folderTree(f.folderId));
    for (const name of s.types) add("(t.name LIKE ? ESCAPE '\\' OR d.id IN (SELECT x.doc_id FROM doc_types x JOIN types g ON g.id = x.type_id WHERE g.name LIKE ? ESCAPE '\\'))", like(name), like(name));
    if (s.names.correspondent) add("c.name LIKE ? ESCAPE '\\'", like(s.names.correspondent));
    if (s.names.folder) inFolders(this.q("SELECT id FROM folders WHERE name LIKE ? ESCAPE '\\'").all(like(s.names.folder)).flatMap((r) => this.folderTree(r.id)));
    for (const t of s.tags) add('d.id IN (SELECT x.doc_id FROM doc_tags x JOIN tags g ON g.id = x.tag_id WHERE g.name = ?)', t);
    if (s.ref) add("d.ref LIKE ? ESCAPE '\\'", like(s.ref));
    for (const from of [f.from, s.after]) if (from) add('d.doc_date >= ?', from);
    for (const to of [f.to, s.before]) if (to) add('d.doc_date <= ?', to);
    for (const a of s.amount) add(`d.amount ${OPS[a.op]} ?`, a.cents);
    if (is.has('inbox')) add('d.inbox = 1');
    if (is.has('favorite')) add('d.fav = 1');
    if (is.has('due')) add('d.due_date IS NOT NULL AND d.due_done = 0');
    if (is.has('overdue')) add('d.due_date < ? AND d.due_done = 0', today());
    if (is.has('protected')) add('d.protected_until >= ?', today());
    if (is.has('untagged')) add('d.id NOT IN (SELECT doc_id FROM doc_tags)');
    if (is.has('unfiled')) add('d.folder_id IS NULL');
    return { sql: w.join(' AND '), params: p };
  }
  list(filter) {
    const w = this.where(filter);
    const rows = this.q(`SELECT ${ROW} ${FROM} WHERE ${w.sql} ORDER BY ${SORTS[filter.sort] || SORTS.added} LIMIT 200000`).all(...w.params).map(toRow);
    const sums = {};
    for (const r of rows) if (r.amount != null && r.currency) sums[r.currency] = (sums[r.currency] || 0) + r.amount;
    return { rows, sums };
  }
  /** Text excerpts around the hits for the visible rows. Hits are wrapped in \x01 … \x02. */
  snippets(text, ids) {
    const { match } = parse(text);
    if (!match || !ids.length) return {};
    const rows = this.q(`SELECT rowid AS id, snippet(fts, 3, char(1), char(2), '…', 16) AS s FROM fts WHERE fts MATCH ? AND rowid IN (${marks(ids)})`).all(match, ...ids);
    return Object.fromEntries(rows.map((r) => [r.id, r.s]));
  }
  /** Documents with similar wording: the rarest shared words of this one, ranked with BM25. */
  similar(id, { limit = 6, filedOnly = false } = {}) {
    const words = [...new Set(this.text(id).slice(0, 20000).toLowerCase().match(/\p{L}{4,24}/gu) || [])].slice(0, 400);
    const total = this.q('SELECT count(*) AS n FROM docs').get().n;
    const rare = words
      .map((w) => ({ w, df: this.q('SELECT count(*) AS n FROM (SELECT rowid FROM fts WHERE fts MATCH ? LIMIT 2000)').get(`body:"${w}"`).n }))
      .filter((x) => x.df > 1 && x.df < Math.max(4, total * 0.6))
      .sort((a, b) => a.df - b.df)
      .slice(0, 25);
    if (!rare.length) return [];
    return this.q(`SELECT d.id, d.title, d.doc_date AS docDate, d.type_id AS typeId, t.name AS type, c.name AS correspondent, d.folder_id AS folderId, -bm25(fts) AS score
      FROM fts JOIN docs d ON d.id = fts.rowid LEFT JOIN types t ON t.id = d.type_id LEFT JOIN correspondents c ON c.id = d.correspondent_id
      WHERE fts MATCH ? AND d.id <> ? AND d.deleted_at IS NULL AND (? = 0 OR d.inbox = 0) ORDER BY bm25(fts) LIMIT ?`).all(rare.map((x) => `body:"${x.w}"`).join(' OR '), id, filedOnly ? 1 : 0, limit);
  }

  // ---------- overview ----------
  stats() {
    const n = (sql, ...p) => this.q(`SELECT count(*) AS n FROM docs WHERE ${sql}`).get(...p).n;
    return {
      docs: n('deleted_at IS NULL'),
      inbox: n('deleted_at IS NULL AND inbox = 1'),
      favorites: n('deleted_at IS NULL AND fav = 1'),
      trash: n('deleted_at IS NOT NULL'),
      due: n('deleted_at IS NULL AND due_done = 0 AND due_date <= ?', addDays(cfg.reminders.soonDays)),
      overdue: n('deleted_at IS NULL AND due_done = 0 AND due_date < ?', today()),
      bytes: this.q('SELECT ifnull(sum(size), 0) AS n FROM versions').get().n,
      pending: this.pendingCount(),
    };
  }
  /** Sums per year, correspondent or type, separately for each currency. */
  report(by, filter) {
    const w = this.where(filter);
    const col = { year: "ifnull(substr(d.doc_date, 1, 4), 'No date')", correspondent: "ifnull(c.name, 'No correspondent')", type: "ifnull(t.name, 'No category')" }[by];
    return this.q(`SELECT ${col} AS label, ifnull(d.currency, '') AS currency, count(*) AS count, sum(d.amount) AS amount ${FROM} WHERE ${w.sql} AND d.amount IS NOT NULL GROUP BY 1, 2 ORDER BY ${by === 'year' ? '1 DESC' : '4 DESC'} LIMIT 200`).all(...w.params);
  }

  // ---------- saved searches, rules, watched folders ----------
  searches() {
    return this.q('SELECT id, name, filter FROM searches ORDER BY name COLLATE NOCASE').all().map((r) => ({ ...r, filter: JSON.parse(r.filter) }));
  }
  saveSearch(name, filter) {
    this.q('INSERT INTO searches (name, filter) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET filter = excluded.filter').run(name, JSON.stringify(filter));
  }
  removeSearch(id) {
    this.q('DELETE FROM searches WHERE id = ?').run(id);
  }
  rules() {
    return this.q('SELECT id, name, enabled, body FROM rules ORDER BY id').all().map((r) => ({ ...JSON.parse(r.body), id: r.id, name: r.name, enabled: !!r.enabled }));
  }
  saveRule({ id, name, enabled, all, when, then }) {
    const body = JSON.stringify({ all, when, then });
    if (id) this.q('UPDATE rules SET name = ?, enabled = ?, body = ? WHERE id = ?').run(name, Number(enabled), body, id);
    else this.q('INSERT INTO rules (name, enabled, body) VALUES (?, ?, ?)').run(name, Number(enabled), body);
  }
  removeRule(id) {
    this.q('DELETE FROM rules WHERE id = ?').run(id);
  }
  watched() {
    return this.q('SELECT id, path, after FROM watched ORDER BY path').all();
  }
  addWatched(path, after) {
    this.q('INSERT INTO watched (path, after) VALUES (?, ?) ON CONFLICT (path) DO UPDATE SET after = excluded.after').run(path, after);
  }
  removeWatched(id) {
    this.q('DELETE FROM watched WHERE id = ?').run(id);
  }
  isSeen(path, stamp) {
    return this.q('SELECT stamp FROM seen WHERE path = ?').get(path)?.stamp === stamp;
  }
  markSeen(path, stamp) {
    this.q('INSERT INTO seen (path, stamp) VALUES (?, ?) ON CONFLICT (path) DO UPDATE SET stamp = excluded.stamp').run(path, stamp);
  }

  check() {
    const problems = [];
    const q = this.db.pragma('integrity_check').map((r) => Object.values(r)[0]).join('; ');
    if (q !== 'ok') problems.push(`Index: ${q.slice(0, 300)}`);
    const fk = this.db.pragma('foreign_key_check').length;
    if (fk) problems.push(`Index: ${fk} broken links`);
    if (!this.verifyActivity().ok) problems.push('The activity log was changed outside BoniDMS.');
    return problems;
  }
}

module.exports = { Store, SORTS: Object.keys(SORTS), NAMED: Object.keys(NAMED), today, addDays };
