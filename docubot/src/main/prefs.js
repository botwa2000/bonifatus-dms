'use strict';
// The few things DocuBot must know before the vault is open. Not encrypted, so nothing private
// goes in here: theme, window position, vault folder, result of the last program check.
const fs = require('fs');
const path = require('path');

const VALID = {
  theme: (x) => ['system', 'light', 'dark'].includes(x),
  maximized: (x) => typeof x === 'boolean',
  window: (b) => [b?.x, b?.y].every((n) => Number.isInteger(n) && Math.abs(n) <= 16000) && [[b?.width, 900], [b?.height, 600]].every(([n, lo]) => Number.isInteger(n) && n >= lo && n <= 16000),
  vaultDir: (x) => typeof x === 'string' && path.isAbsolute(x) && !/^[\\/]{2}/.test(x),
  programCheck: (x) => typeof x?.version === 'string' && x.version.length < 30 && ['ok', 'problems'].includes(x.status),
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
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
  bounds() {
    return this.data.window || { width: 1400, height: 900 };
  }
}

module.exports = { Prefs };
