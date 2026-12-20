// Documents for the end-to-end tests, made on the fly. All names and numbers are invented.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';

const UTIF = createRequire(import.meta.url)('utif2');
const day = (d) => new Date(Date.now() + d * 864e5);
export const de = (d) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const DATE = day(-9);
export const DUE = day(5);

export const invoice = [
  'Stadtwerke Musterstadt GmbH', 'Energieweg 1, 12345 Musterstadt', '', 'Rechnung', '',
  'Rechnungsnummer: RE-2025-00417', `Rechnungsdatum: ${de(DATE)}`, 'Kundennummer: 884512', '',
  'Stromlieferung Abrechnung', 'Nettobetrag 105,00 EUR', 'MwSt. 19 % 19,95 EUR', 'Gesamtbetrag: 124,95 EUR', '',
  `Bitte zahlen Sie den Betrag bis zum ${de(DUE)}`, 'IBAN: DE89 3704 0044 0532 0130 00',
];
export async function pdf(lines, pages = 1) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([595, 842]);
    (p ? [`Seite ${p + 1}`, 'Weitere Angaben zum Zaehlerstand'] : lines).forEach((l, i) => page.drawText(l, { x: 60, y: 770 - i * 24, size: 13, font }));
  }
  return Buffer.from(await doc.save());
}
export function zip(files) {
  const local = [];
  const central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const n = Buffer.from(name);
    const z = zlib.deflateRawSync(data);
    const h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0);
    h.writeUInt16LE(0x800, 2);
    h.writeUInt16LE(8, 4);
    h.writeUInt32LE(zlib.crc32(data), 10);
    h.writeUInt32LE(z.length, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt16LE(n.length, 22);
    const l = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), h, n, z]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), h, tail, n]));
    local.push(l);
    at += l.length;
  }
  const c = Buffer.concat(central);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(central.length, 4);
  end.writeUInt16LE(central.length, 6);
  end.writeUInt32LE(c.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...local, c, Buffer.from([0x50, 0x4b, 5, 6]), end]);
}
export const docx = (paras) => zip({
  '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`,
});
export const xlsx = (rows) => zip({
  'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Haushalt" sheetId="1"/></sheets></workbook>',
  'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((c, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`,
});

/** Draws text like a scanned page. `page` is any browser page. */
export const scan = async (page, lines, { angle = 0, w = 1240, h = 1754 } = {}) => {
  const r = await page.evaluate(([ls, a, W, H]) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fbfaf6';
    g.fillRect(0, 0, W, H);
    g.translate(W / 2, H / 2);
    g.rotate((a * Math.PI) / 180);
    g.translate(-W / 2, -H / 2);
    g.fillStyle = '#222';
    g.font = '30px Arial';
    ls.forEach((l, i) => g.fillText(l, 110, 160 + i * 56));
    return { png: c.toDataURL('image/png'), jpg: c.toDataURL('image/jpeg', 0.85) };
  }, [lines, angle, w, h]);
  return { png: Buffer.from(r.png.split(',')[1], 'base64'), jpg: Buffer.from(r.jpg.split(',')[1], 'base64') };
};

export async function makeFixtures(dir, page) {
  fs.mkdirSync(path.join(dir, 'Haus', 'Strom'), { recursive: true });
  const put = (n, b) => fs.writeFileSync(path.join(dir, n), b);
  put('Haus/Strom/stromrechnung.pdf', await pdf(invoice, 3));
  const rent = await scan(page, ['Hausverwaltung Beispiel AG', 'Musterallee 7, 54321 Beispielstadt', '', 'Mietvertrag', '', 'Zwischen dem Vermieter und dem Mieter wird', 'folgender Mietvertrag geschlossen.', `Datum: ${de(day(-400))}`, 'Die Wohnung liegt im dritten Obergeschoss.', 'Die Kaution beträgt drei Monatsmieten.'], { angle: 0.6 });
  put('Haus/mietvertrag-scan.png', rent.png);
  const doc = await PDFDocument.create();
  const letter = await scan(page, ['Muster Versicherung AG', '', 'Kündigung Ihrer Hausratversicherung', '', 'Sehr geehrte Damen und Herren,', 'wir bestätigen die Beendigung des Vertrags.', 'Versicherungsnummer: HV 77 1234 5678', `Musterstadt, ${de(day(-30))}`]);
  const im = await doc.embedJpg(letter.jpg);
  doc.addPage([595, 842]).drawImage(im, { x: 0, y: 0, width: 595, height: 842 });
  put('versicherung-scan.pdf', Buffer.from(await doc.save()));
  put('lebenslauf.docx', docx(['Bewerbung als Projektleitung', 'Sehr geehrte Damen und Herren,', 'anbei erhalten Sie meine Unterlagen &amp; Zeugnisse.']));
  put('haushalt.xlsx', xlsx([['Monat', 'Ausgaben'], ['Januar', '1250'], ['Februar', '1310']]));
  put('notiz.txt', 'Einkaufsliste für Samstag\nBrot, Äpfel, Käse\n');
  put('seite.html', '<html><body><h1>Garantie Waschmaschine</h1><p>Seriennummer 4711</p><script>window.hacked=1;fetch("https://example.com")</script><img src="https://example.com/x.png"></body></html>');
  const plan = (await pdf(['Reiseplan Teneriffa', 'Abflug 08:15 Uhr'])).toString('base64').replace(/(.{76})/g, '$1\r\n');
  put('mail.eml', ['From: "Reisebuero Sonnenschein" <info@example.com>', 'To: someone@example.com', 'Subject: Ihre Buchung Teneriffa', `Date: ${day(-3).toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b1"', '', '--b1', 'Content-Type: text/plain; charset=utf-8', '', 'Vielen Dank fuer Ihre Buchung. Die Reiseunterlagen finden Sie im Anhang.', '--b1', 'Content-Type: application/pdf; name="reiseplan.pdf"', 'Content-Disposition: attachment; filename="reiseplan.pdf"', 'Content-Transfer-Encoding: base64', '', plan, '--b1--', ''].join('\r\n'));
  const W = 800;
  const H = 400;
  const rgba = await page.evaluate(([w, h]) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#000';
    g.font = '40px Arial';
    g.fillText('Fahrzeugschein Kennzeichen', 60, 120);
    return Array.from(g.getImageData(0, 0, w, h).data);
  }, [W, H]);
  put('fahrzeugschein.tif', Buffer.from(UTIF.encodeImage(new Uint8Array(rgba).buffer, W, H)));
  put('kaputt.pdf', Buffer.from('%PDF-1.7\nthis is not really a pdf'));
  put('programm.exe', Buffer.from('MZ not a document'));
}
