import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { extract, findDates, findIban, toCents } from '../../src/renderer/js/extract.js';
import { unzip, rtfText, decodeText } from '../../src/renderer/js/formats.js';

const require = createRequire(import.meta.url);
const cfg = require('../../src/config/extraction.json');
const opts = { dayFirst: true, today: '2026-06-01' };

test('German invoice', () => {
  const r = extract(`Stadtwerke Musterstadt GmbH
Hauptstraße 1, 12345 Musterstadt
Rechnungsnummer: RE-2025-00417      Rechnungsdatum: 12.03.2025
Kundennummer 998877
Lieferung vom 01.01.2024 bis 31.12.2024
Nettobetrag            1.037,27 €
Zwischensumme          1.037,27 €
MwSt 19 %                197,08 €
Gesamtbetrag           1.234,35 €
Bitte überweisen Sie den Betrag bis zum 26. März 2025 auf IBAN DE89 3704 0044 0532 0130 00 BIC COBADEFF`, cfg, opts);
  assert.deepEqual(r, { docDate: '2025-03-12', dueDate: '2025-03-26', amount: 123435, currency: 'EUR', ref: 'RE-2025-00417', iban: 'DE89370400440532013000', sender: 'Stadtwerke Musterstadt GmbH' });
});

test('English invoice', () => {
  const r = extract('Acme Tools Ltd\nInvoice number: INV-77123\nInvoice date: March 5, 2025\nDue date: April 4, 2025\nSubtotal $900.00\nTax $72.00\nTotal due $972.00', cfg, opts);
  assert.deepEqual([r.docDate, r.dueDate, r.amount, r.currency, r.ref, r.sender], ['2025-03-05', '2025-04-04', 97200, 'USD', 'INV-77123', 'Acme Tools Ltd']);
});

test('dates: formats, impossible ones, day or month first', () => {
  const d = (t, o = opts) => findDates(t, cfg, o).map((x) => x.date);
  assert.deepEqual(d('2024-02-29 und 31.02.2024 und 1. Januar 2024 und 5.6.24'), ['2024-02-29', '2024-01-01', '2024-06-05']);
  assert.deepEqual(d('03/04/2025'), ['2025-04-03']);
  assert.deepEqual(d('03/04/2025', { dayFirst: false }), ['2025-03-04']);
  assert.deepEqual(d('13/04/2025', { dayFirst: false }), ['2025-04-13']);
  assert.deepEqual(d('Version 1.2.3.4 Tel. 0123.45.67.89'), []);
});

test('amounts and IBAN', () => {
  assert.equal(toCents('1.234,56'), 123456);
  assert.equal(toCents('1,234.56'), 123456);
  assert.equal(toCents('12.345.678,90'), 1234567890);
  assert.equal(findIban('DE89 3704 0044 0532 0130 01'), null, 'wrong checksum');
  assert.equal(findIban('IBAN AT611904300234573201 x'), 'AT611904300234573201');
});

test('nothing found is null, and hostile text stays fast', () => {
  assert.deepEqual(Object.values(extract('hello world', cfg, opts)), Array(7).fill(null));
  const t = Date.now();
  for (const s of ['1.'.repeat(60000), '1 '.repeat(60000), 'a '.repeat(60000), 'DE89 '.repeat(20000), 'total '.repeat(15000), '1.1.2020 '.repeat(8000), ' '.repeat(120000), 'gmbh '.repeat(20000)]) extract(s, cfg, opts);
  assert.ok(Date.now() - t < 8000, `took ${Date.now() - t} ms`);
});

test('rtf and text encodings', () => {
  assert.equal(rtfText('{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\*\\generator x;}Gr\\\'fc\\\'dfe \\u8364?5\\par Zeile 2}').trim(), 'Grüße €5\nZeile 2');
  assert.equal(decodeText(new Uint8Array([0x47, 0xfc])), 'Gü');
  assert.equal(decodeText(new TextEncoder().encode('Gü')), 'Gü');
});

test('zip bombs and broken containers are refused', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const data = deflateRawSync(Buffer.alloc(5e6));
  const name = Buffer.from('word/document.xml');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  const zip = new Uint8Array(Buffer.concat([local, name, data, cd, name, end]));
  const all = () => true;
  assert.equal((await unzip(zip, all, { maxEntries: 10, maxBytes: 6e6 })).get('word/document.xml').length, 5e6);
  await assert.rejects(unzip(zip, all, { maxEntries: 10, maxBytes: 1e6 }), /too much/);
  await assert.rejects(unzip(zip, all, { maxEntries: 0, maxBytes: 1e6 }), /too many/);
  await assert.rejects(unzip(new Uint8Array(100), all, { maxEntries: 10, maxBytes: 1e6 }), /not a valid/);
});

const LANGUAGES = {
  fr: ['Énergie Lumière SARL\nFacture n° FA-2031\nDate de facturation : 3 février 2026\nSous-total 100,00 €\nTotal TTC : 1 120,50 €\nDate d’échéance : 1er mars 2026', 'Énergie Lumière SARL', '2026-02-03', '2026-03-01', 112050, 'EUR', 'FA-2031'],
  it: ['Luce Chiara S.r.l.\nFattura n. 2031/26\nData fattura: 3 febbraio 2026\nImponibile 100,00 €\nTotale da pagare: € 1.120,50\nScadenza: 1 marzo 2026', 'Luce Chiara S.r.l.', '2026-02-03', '2026-03-01', 112050, 'EUR', '2031/26'],
  es: ['Luz Clara S.L.\nFactura nº F-2031\nFecha de factura: 3 de febrero de 2026\nBase imponible 100,00 €\nTotal a pagar: 1.120,50 €\nVencimiento: 1 de marzo de 2026', 'Luz Clara S.L.', '2026-02-03', '2026-03-01', 112050, 'EUR', 'F-2031'],
  ru: ['ООО «Ясный свет»\nСчёт на оплату № 2031 от 3 февраля 2026 г.\nПодытог 100,00 руб.\nИтого к оплате: 1 120,50 руб.\nОплатить до 1 марта 2026 г.', 'ООО «Ясный свет»', '2026-02-03', '2026-03-01', 112050, 'RUB', '2031'],
  uk: ['ТОВ «Ясне світло»\nРахунок на оплату № 2031 від 3 лютого 2026 р.\nБез ПДВ 100,00 грн\nСума до сплати: 1 120,50 грн\nСплатити до 1 березня 2026 р.', 'ТОВ «Ясне світло»', '2026-02-03', '2026-03-01', 112050, 'UAH', '2031'],
};
for (const [lang, [text, sender, docDate, dueDate, amount, currency, ref]] of Object.entries(LANGUAGES)) {
  test(`an invoice in ${lang}`, () => {
    const f = extract(text, cfg, { dayFirst: true, today: '2026-04-01' });
    assert.deepEqual({ ...f }, { sender, docDate, dueDate, amount, currency, ref, iban: null });
  });
}
