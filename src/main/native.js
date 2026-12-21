'use strict';
// Loads the encrypted-SQLite driver. The .node file has to live outside app.asar, i.e. outside
// Electron's ASAR integrity check, so its SHA-256 is pinned inside the ASAR and verified first.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let Database = null;
let binding = null;

function load() {
  if (Database) return;
  const pkg = path.dirname(require.resolve('better-sqlite3-multiple-ciphers/package.json'));
  const name = `${process.platform}-${process.arch}.node`;
  const file = path.join(pkg, 'prebuilds', name).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  const want = require('../config/native-hashes.json')[name];
  const got = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (!want || want !== got) throw Object.assign(new Error('The database component was modified. Please reinstall BoniDMS from a trusted download.'), { code: 'DRIVER' });
  Database = require('better-sqlite3-multiple-ciphers');
  binding = file;
}

/** Opens an encrypted database (SQLCipher 4 format: AES-256, HMAC-SHA512 on every page). */
function openEncrypted(file, key, opts = {}) {
  load();
  const db = new Database(file, { ...opts, nativeBinding: binding });
  try {
    db.pragma("cipher='sqlcipher'");
    db.pragma('legacy=4');
    db.pragma(`key="x'${key.toString('hex')}'"`);
    db.prepare('SELECT count(*) FROM sqlite_master').get(); // fails with a wrong key
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

module.exports = { openEncrypted };
