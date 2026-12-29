'use strict';
// The few things BoniDMS must know before the vault is open. Not encrypted, so nothing that can be read
// on its own goes in here: theme, window position, vault folder, last program check, and the vault key
// wrapped for Windows Hello, which only this PC's TPM can unwrap after fingerprint, face or PIN.
const fs = require('fs');
const path = require('path');
const { renameSync } = require('./patient');
const { clean } = require('./keys');

const VALID = {
  theme: (x) => ['system', 'light', 'dark'].includes(x),
  maximized: (x) => typeof x === 'boolean',
  window: (b) => [b?.x, b?.y].every((n) => Number.isInteger(n) && Math.abs(n) <= 16000) && [[b?.width, 900], [b?.height, 600]].every(([n, lo]) => Number.isInteger(n) && n >= lo && n <= 16000),
  vaultDir: (x) => typeof x === 'string' && path.isAbsolute(x) && !/^[\\/]{2}/.test(x),
  programCheck: (x) => typeof x?.version === 'string' && x.version.length < 30 && ['ok', 'problems'].includes(x.status),
  language: (x) => typeof x === 'string' && /^[a-z]{2}$/.test(x),
  introHidden: (x) => typeof x === 'boolean',
  // Activation key from bonitool.com; checked again at every use (keys.js), so editing the file gains nothing.
  activationKey: (x) => clean(x) === x,
  // No protection chosen: the vault key, encrypted by Windows for this Windows account.
  account: (x) => /^[0-9a-f]{32}$/.test(x?.id) && typeof x.key === 'string' && /^[A-Za-z0-9+/=]{40,2000}$/.test(x.key),
  // The vault whose owner has chosen its protection (older versions never asked).
  protectAsked: (x) => /^[0-9a-f]{32}$/.test(x),
  // Windows Hello: the vault key wrapped by a key only this PC's TPM can produce, after fingerprint, face or PIN.
  hello: (x) => /^[0-9a-f]{32}$/.test(x?.id) && typeof x.name === 'string' && x.name.length <= 100 && [x.challenge, x.key].every((s) => typeof s === 'string' && /^[A-Za-z0-9+/=]{20,200}$/.test(s)) && Number.isFinite(x.passwordAt),
};

class Prefs {
  constructor(file) {
    this.file = file;
    this.data = {};
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [k, ok] of Object.entries(VALID)) if (ok(raw?.[k])) this.data[k] = raw[k];
    } catch {
      /* first start */
    }
  }
  get(key) {
    return this.data[key];
  }
  set(key, value) {
    if (JSON.stringify(this.data[key]) === JSON.stringify(value)) return;
    if (value === null) delete this.data[key];
    else if (VALID[key]?.(value)) this.data[key] = value;
    else return;
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 1), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }
  bounds() {
    return this.data.window || { width: 1400, height: 900 };
  }
}

module.exports = { Prefs };
