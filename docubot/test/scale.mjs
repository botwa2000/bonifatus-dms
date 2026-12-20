// How it feels with many documents: node test/scale.mjs [count]
import { check, finish, launch, PASSWORD, sleep, tempDir, until } from './harness.mjs';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const N = Number(process.argv[2]) || 20000;
const require = createRequire(import.meta.url);
const { Vault } = require('../src/main/vault.js');
const tmp = tempDir('docubot-scale-');
const vault = new Vault(path.join(tmp, 'data', 'vault'));
await vault.create(PASSWORD);
const words = 'Rechnung Vertrag Versicherung Strom Wasser Miete Kaution Zahlung Betrag Konto Steuer Bescheid Auto Haus Garten Reise Termin Kunde Nummer Datum'.split(' ');
const pick = (i, n) => words[(i * 7 + n * 13) % words.length];
vault.store.tx(() => {
  for (let i = 0; i < N; i++) {
    const id = vault.store.addDoc({ title: `${pick(i, 1)} ${pick(i, 2)} ${i}`, name: `d${i}.txt`, ext: 'txt', blob: i.toString(16).padStart(32, '0'), size: 1000, sha256: i.toString(16).padStart(64, '0') });
    vault.store.q("UPDATE versions SET state = 'done' WHERE doc_id = ?").run(id);
    vault.store.setText(id, Array.from({ length: 250 }, (_, k) => `${pick(i + k, k)}${(i * k) % 997}`).join(' '));
    vault.store.q('UPDATE docs SET doc_date = ?, amount = ? WHERE id = ?').run(`20${10 + (i % 16)}-0${1 + (i % 9)}-11`, i, id);
  }
});
vault.lock();
const x = await launch(path.join(tmp, 'data'));
let t = Date.now();
const lap = async (name, max, fn) => {
  t = Date.now();
  const ok = await fn();
  const ms = Date.now() - t;
  await check(`${name}: ${ms} ms`, ok !== false && ms < max);
};
await lap('unlock and overview', 6000, async () => {
  await x.unlock();
  await x.page.waitForSelector('.tiles', { timeout: 60000 });
});
await lap(`list of ${N}`, 2500, async () => {
  await x.page.click('.sidebar [data-route=all]');
  await x.page.waitForSelector('.lrow');
});
await lap('search a common word', 2500, async () => {
  await x.page.fill('#search-input', 'Versicherung');
  return until(() => x.page.evaluate(() => document.querySelectorAll('.lrow mark').length > 3));
});
await lap('search a rare word', 1500, async () => {
  await x.page.fill('#search-input', 'Garten 19999');
  return until(async () => /^\d+ documents?/.test(await x.page.textContent('#list-sub')) && (await x.page.locator('.lrow').count()) < 12);
});
await x.page.fill('#search-input', '');
await sleep(800);
await lap('scroll to the end', 1500, async () => {
  await x.page.evaluate(() => (document.querySelector('#scroller').scrollTop = 1e9));
  return until(() => x.page.evaluate((n) => !!document.querySelector(`[data-i="${n - 1}"]`), N));
});
await x.app.close();
fs.rmSync(tmp, { recursive: true, force: true });
finish();
