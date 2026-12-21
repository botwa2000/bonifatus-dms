'use strict';
// Writes THIRD-PARTY-NOTICES.txt from the licence files of everything BoniDMS ships.
// The file is committed; the build checks that it is current. Run: npm run notices
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const nm = path.join(root, 'node_modules');
const pkg = (p) => JSON.parse(fs.readFileSync(path.join(nm, p, 'package.json'), 'utf8'));
const licence = (p) => {
  const f = fs.readdirSync(path.join(nm, p)).find((n) => /^(licen[cs]e|copying)/i.test(n));
  if (!f) throw new Error(`no licence file in ${p}`);
  return fs.readFileSync(path.join(nm, p, f), 'utf8').replace(/\r\n/g, '\n').trim();
};

// [package, what it is used for]
const parts = [
  ['electron', 'Program runtime. Chromium and Node.js licences: LICENSES.chromium.html in the program folder.'],
  ['better-sqlite3-multiple-ciphers', 'Encrypted index. Contains SQLite (public domain, https://sqlite.org/copyright.html) and SQLite3 Multiple Ciphers by Ulrich Telle (MIT).'],
  ['pdfjs-dist', 'Showing and reading PDF files.'],
  ['@cantoo/pdf-lib', 'Combining documents into one PDF.'],
  ['culori', 'Part of pdf-lib.'],
  ['fflate', 'Part of pdf-lib.'],
  ['node-html-better-parser', 'Part of pdf-lib.'],
  ['tslib', 'Part of pdf-lib.'],
  ['tesseract.js', 'Text recognition (OCR).'],
  ['tesseract.js-core', 'Text recognition (OCR), the Tesseract engine compiled to WebAssembly. Language data from https://github.com/tesseract-ocr/tessdata_best, Apache License 2.0.'],
  ['postal-mime', 'Reading e-mail files.'],
  ['utif2', 'Reading TIFF images.'],
  ['pako', 'Part of the TIFF reader.'],
];

const line = '='.repeat(78);
let out = 'BoniDMS uses the following third-party software. Thank you to everyone who made it.\n';
for (const [p, use] of parts) {
  const { version, license, homepage } = pkg(p);
  out += `\n${line}\n${p} ${version} (${license})${homepage ? `\n${homepage}` : ''}\n${use}\n${line}\n\n${licence(p)}\n`;
}

const file = path.join(root, 'THIRD-PARTY-NOTICES.txt');
if (process.argv.includes('--check')) {
  const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
  if (have !== out) {
    console.error('THIRD-PARTY-NOTICES.txt is out of date: run npm run notices');
    process.exit(1);
  }
  console.log('THIRD-PARTY-NOTICES.txt is current.');
} else {
  fs.writeFileSync(file, out);
  console.log(`wrote ${path.relative(process.cwd(), file)} (${parts.length} parts)`);
}
