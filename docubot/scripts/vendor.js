// Copies the third-party browser files the document processor needs into src/renderer/vendor
// (gitignored) and pins the hash of the database driver. Runs after `npm install` / `npm ci`.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const nm = path.join(root, 'node_modules');
const out = path.join(root, 'src', 'renderer', 'vendor');
const { choices } = require('../src/config/app.json');

const copies = [
  ['pdfjs-dist/build/pdf.min.mjs', 'pdfjs/pdf.min.mjs'],
  ['pdfjs-dist/build/pdf.worker.min.mjs', 'pdfjs/pdf.worker.min.mjs'],
  ['pdfjs-dist/LICENSE', 'pdfjs/LICENSE'],
  ['pdfjs-dist/cmaps', 'pdfjs/cmaps'],
  ['pdfjs-dist/standard_fonts', 'pdfjs/standard_fonts'],
  ['pdfjs-dist/wasm', 'pdfjs/wasm'],
  ['pdfjs-dist/iccs', 'pdfjs/iccs'],
  ['@cantoo/pdf-lib/dist/pdf-lib.esm.min.js', 'pdf-lib/pdf-lib.esm.min.js'],
  ['@cantoo/pdf-lib/LICENSE.md', 'pdf-lib/LICENSE.md'],
  ['tesseract.js/dist/tesseract.esm.min.js', 'tesseract/tesseract.esm.min.js'],
  ['tesseract.js/dist/worker.min.js', 'tesseract/worker.min.js'],
  ['tesseract.js/LICENSE.md', 'tesseract/LICENSE.md'],
  ['tesseract.js-core/LICENSE', 'tesseract/core/LICENSE'],
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map((v) => [`tesseract.js-core/tesseract-core-${v}.wasm.js`, `tesseract/core/tesseract-core-${v}.wasm.js`]),
  ...choices.ocrLangs.map(({ id }) => [`@tesseract.js-data/${id}/4.0.0_best_int/${id}.traineddata.gz`, `tesseract/lang/${id}.traineddata.gz`]),
  ['postal-mime/dist/esm', 'postal-mime'],
  ['postal-mime/LICENSE.txt', 'postal-mime/LICENSE.txt'],
  ['utif2/UTIF.js', 'utif/UTIF.js'],
  ['utif2/LICENSE', 'utif/LICENSE'],
  ['pako/dist/pako.min.js', 'utif/pako.min.js'],
  ['pako/LICENSE', 'utif/LICENSE-pako'],
];

fs.rmSync(out, { recursive: true, force: true });
let n = 0;
for (const [from, to] of copies) {
  const src = path.join(nm, from);
  if (!fs.existsSync(src)) {
    if (/LICENSE/.test(from)) continue;
    throw new Error(`missing ${from}`);
  }
  const dest = path.join(out, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
  n++;
}
console.log(`vendored ${n} entries to ${path.relative(root, out)}`);

// The driver runs outside the ASAR integrity check; src/main/native.js compares it with these hashes.
const prebuilds = path.join(nm, 'better-sqlite3-multiple-ciphers', 'prebuilds');
const hashes = {};
for (const f of fs.readdirSync(prebuilds).sort()) hashes[f] = crypto.createHash('sha256').update(fs.readFileSync(path.join(prebuilds, f))).digest('hex');
const file = path.join(root, 'src', 'config', 'native-hashes.json');
const text = `${JSON.stringify(hashes, null, 2)}\n`;
// The file is committed. A different driver must show up as a deliberate change, not slip in.
if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== text && !process.env.DOCUBOT_ACCEPT_DRIVER) {
  throw new Error('The database driver differs from src/config/native-hashes.json. If you updated it on purpose, set DOCUBOT_ACCEPT_DRIVER=1.');
}
fs.writeFileSync(file, text);
