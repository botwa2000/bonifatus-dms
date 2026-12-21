// Screenshots for the Microsoft Store listing, made with invented sample documents.
// Usage: node test/store-shots.mjs [folder]   (default: store/screenshots)
// Every name, address, number and amount below is made up.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { launch, sleep, tempDir } from './harness.mjs';
import { scan } from './fixtures.mjs';

const OUT = path.resolve(process.argv[2] || path.join(import.meta.dirname, '..', 'store', 'screenshots'));
const SIZE = { width: 1600, height: 900 };
const day = (d) => new Date(Date.now() + d * 864e5);
const us = (d) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

const docs = [
  { file: 'Home/Energy/riverside-energy-invoice.pdf', color: [0.1, 0.45, 0.35], from: 'Riverside Energy Ltd', addr: '12 Harbour Road, Springfield', title: 'Invoice', date: -9,
    lines: ['Invoice number: INV-2026-30417', 'Customer number: 884512', '', 'Electricity, November', 'Net amount 105.00 EUR', 'VAT 19 % 19.95 EUR', 'Total amount: 124.95 EUR', '', 'Please pay by {due}.', 'IBAN: DE89 3704 0044 0532 0130 00'], due: 5 },
  { file: 'Insurance/oakwood-home-insurance.pdf', color: [0.15, 0.3, 0.6], from: 'Oakwood Insurance', addr: '48 Market Street, Lakeside', title: 'Your home insurance policy', date: -40,
    lines: ['Policy number: HI 77 1234 5678', '', 'Thank you for renewing your home insurance.', 'Cover: contents and liability', 'Annual premium: 386.40 EUR', 'The premium is collected on {due}.'], due: 20 },
  { file: 'Taxes/tax-assessment-2025.pdf', color: [0.35, 0.35, 0.4], from: 'Springfield Tax Office', addr: 'Civic Centre 1, Springfield', title: 'Tax assessment 2025', date: -21,
    lines: ['Tax number: 12/345/67890', '', 'Income tax assessment for 2025', 'Refund: 1,284.00 EUR', 'The refund will be paid to your account.'] },
  { file: 'Work/payslip-november.pdf', color: [0.45, 0.25, 0.55], from: 'Northfield Engineering', addr: 'Industrial Park 5, Lakeside', title: 'Payslip November', date: -20,
    lines: ['Employee number: 1042', '', 'Gross pay 4,200.00 EUR', 'Deductions 1,512.30 EUR', 'Net pay 2,687.70 EUR'] },
  { file: 'Vehicle/brightway-garage-service.pdf', color: [0.7, 0.3, 0.1], from: 'Brightway Garage', addr: '3 Mill Lane, Springfield', title: 'Invoice', date: -55,
    lines: ['Invoice number: BG-5521', '', 'Annual service and brake check', 'Total amount: 289.00 EUR', 'Paid by card. Thank you!'] },
  { file: 'Health/smile-dental-bill.pdf', color: [0.1, 0.55, 0.7], from: 'Smile Dental Practice', addr: '9 Elm Avenue, Lakeside', title: 'Invoice', date: -6,
    lines: ['Invoice number: SD-2026-118', '', 'Professional tooth cleaning', 'Total amount: 145.00 EUR', 'Please pay by {due}.', 'IBAN: DE02 1203 0000 0000 2020 51'], due: 9 },
  { file: 'Home/skyline-internet.pdf', color: [0.2, 0.2, 0.7], from: 'Skyline Telecom', addr: 'Tower Plaza 2, Springfield', title: 'Your bill for December', date: -2,
    lines: ['Customer number: ST-660012', '', 'Fibre internet 500', 'Total amount: 39.99 EUR', 'Will be collected on {due}.'], due: 12 },
  { file: 'Finance/pension-statement.pdf', color: [0.25, 0.4, 0.3], from: 'National Pension Service', addr: 'Pension House, Capital City', title: 'Annual pension statement', date: -70,
    lines: ['Insurance number: 65 170839 J 003', '', 'Your expected monthly pension: 1,742.15 EUR', 'Contributions this year: 9,632.00 EUR'] },
  { file: 'Home/greenfield-lettings-rent-increase.pdf', color: [0.55, 0.4, 0.2], from: 'Greenfield Lettings', addr: '21 Park Row, Springfield', title: 'Rent adjustment', date: -33,
    lines: ['Tenancy: Flat 3B, 14 Willow Street', '', 'From February the monthly rent is 940.00 EUR.', 'Service charges stay the same.'] },
];
const scans = [
  { file: 'Home/tenancy-agreement-scan.png', lines: ['Greenfield Lettings', '21 Park Row, Springfield', '', 'Tenancy agreement', '', 'between the landlord and the tenant', 'for Flat 3B, 14 Willow Street.', `Date: ${us(day(-400))}`, 'The deposit is three months\' rent.'] },
  { file: 'Health/doctors-letter-scan.png', lines: ['Dr. Maple, General Practice', '', 'Medical certificate', '', 'The patient was unable to work', 'for health reasons this week.', `Springfield, ${us(day(-15))}`] },
];

async function letter({ color, from, addr, title, date, lines, due }) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  const c = rgb(...color);
  page.drawRectangle({ x: 0, y: 772, width: 595, height: 70, color: c });
  page.drawText(from, { x: 50, y: 800, size: 20, font: bold, color: rgb(1, 1, 1) });
  page.drawText(addr, { x: 50, y: 782, size: 10, font, color: rgb(1, 1, 1) });
  page.drawText('Alex Example', { x: 50, y: 720, size: 11, font });
  page.drawText('14 Willow Street, Springfield', { x: 50, y: 705, size: 11, font });
  page.drawText(`Date: ${us(day(date))}`, { x: 400, y: 720, size: 11, font });
  page.drawText(title, { x: 50, y: 650, size: 18, font: bold, color: c });
  lines.forEach((l, i) => page.drawText(l.replace('{due}', due ? us(day(due)) : ''), { x: 50, y: 615 - i * 22, size: 12, font: /total|net pay|refund/i.test(l) ? bold : font }));
  page.drawLine({ start: { x: 50, y: 90 }, end: { x: 545, y: 90 }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
  page.drawText(`${from} · ${addr}`, { x: 50, y: 72, size: 8, font, color: rgb(0.45, 0.45, 0.45) });
  return Buffer.from(await doc.save());
}

const tmp = tempDir('bonidms-shots-');
const src = path.join(tmp, 'Documents');
const x = await launch(path.join(tmp, 'data'));
const { app, page, call } = x;
const user = os.userInfo().username;
const shot = async (name) => {
  await sleep(600);
  const text = await page.evaluate(() => document.body.innerText);
  if (user.length > 2 && text.toLowerCase().includes(user.toLowerCase())) throw new Error(`${name} shows the Windows user name`);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(`  ${name}.png`);
};
try {
  fs.mkdirSync(OUT, { recursive: true });
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows().find((w) => w.isVisible())?.setContentSize(s.width, s.height), SIZE);
  await x.create();
  for (const d of docs) {
    fs.mkdirSync(path.dirname(path.join(src, d.file)), { recursive: true });
    fs.writeFileSync(path.join(src, d.file), await letter(d));
  }
  for (const s of scans) fs.writeFileSync(path.join(src, s.file), (await scan(page, s.lines, { angle: 0.5 })).png);
  await call('import:paths', [src], { folderId: null, keepFolders: true });
  const rows = await x.idle();
  // Titles as a person would give them.
  const titles = { 'riverside-energy-invoice': 'Electricity bill November', 'oakwood-home-insurance': 'Home insurance renewal', 'tax-assessment-2025': 'Tax assessment 2025',
    'payslip-november': 'Payslip November', 'brightway-garage-service': 'Car service and brakes', 'smile-dental-bill': 'Dental cleaning', 'skyline-internet': 'Internet December',
    'pension-statement': 'Pension statement', 'greenfield-lettings-rent-increase': 'Rent from February', 'tenancy-agreement-scan': 'Tenancy agreement', 'doctors-letter-scan': 'Medical certificate' };
  const senders = Object.fromEntries([...docs.map((d) => [path.basename(d.file, '.pdf'), d.from]), ['tenancy-agreement-scan', 'Greenfield Lettings'], ['doctors-letter-scan', 'Dr. Maple']]);
  for (const r of rows) if (titles[r.title]) await call('docs:update', [r.id], { title: titles[r.title], correspondent: senders[r.title] });
  // Some are filed already, the newest wait in the inbox.
  const older = rows.filter((r) => !/dental|internet|riverside/i.test(r.title)).map((r) => r.id);
  if (older.length) await call('docs:update', older, { inbox: false });
  await page.reload();
  await page.waitForSelector('.tiles');
  await shot('1-overview');

  await page.click('.sidebar [data-route=all]');
  await page.waitForSelector('.lrow');
  await page.fill('#search-input', 'total amount');
  await page.waitForFunction(() => document.querySelectorAll('.lrow mark').length > 0);
  await shot('2-search');

  await page.fill('#search-input', 'electricity');
  await page.waitForFunction(() => document.querySelectorAll('.lrow').length === 1);
  await page.click('.lrow .name');
  await page.waitForSelector('.dpage img');
  await page.waitForFunction(() => document.querySelector('.dpage img').naturalWidth > 400);
  await shot('3-document');
  await page.keyboard.press('Escape');

  await page.fill('#search-input', '');
  await page.click('.sidebar [data-route=reports]');
  await page.waitForSelector('.hbar >> visible=true');
  await page.click('[data-by=correspondent]');
  await page.waitForSelector('.hbar >> visible=true');
  await shot('4-amounts');

  await call('settings:set', { theme: 'dark', layout: 'medium' });
  await page.reload();
  await page.waitForSelector('.tiles');
  await page.click('.sidebar [data-route=all]');
  await page.waitForSelector('.dcard, .lrow');
  await page.waitForFunction(() => [...document.querySelectorAll('.dcard img')].filter((i) => i.naturalWidth > 50).length >= 6).catch(() => {});
  await shot('5-dark');
} finally {
  await x.app.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
