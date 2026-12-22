// Attacks on the running app: npm run test:security [-- --exe path/to/test build]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { check, finish, launch, PASSWORD, sleep, tempDir, until } from './harness.mjs';
import { docx, pdf, zip } from './fixtures.mjs';

const at = process.argv.indexOf('--exe');
const exe = at > 0 ? path.resolve(process.argv[at + 1]) : null;
const tmp = tempDir('docubot-sec-');
const data = path.join(tmp, 'data');
const docs = path.join(tmp, 'docs');
fs.mkdirSync(docs);
const put = (n, b) => fs.writeFileSync(path.join(docs, n), b);

// A server that must never be reached.
let hits = 0;
const server = http.createServer((_q, r) => (hits++, r.end('x'))).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const evil = `http://127.0.0.1:${server.address().port}`;

const x = await launch(data, { exe });
const { app, page, call, raw } = x;
try {
  // ---------- before unlocking ----------
  await x.setup();
  await page.waitForSelector('#pw2');
  for (const c of ['docs:list', 'stats', 'settings:get', 'export:all', 'backup:run', 'clipboard:write', 'rules:list']) {
    const r = await raw(c, {});
    if (r.ok || r.code !== 'locked') await check(`locked: ${c}`, false, r);
  }
  await check('locked: no channel answers', true);
  const key = await x.create();

  // ---------- hostile documents ----------
  const xss = '<img src=x onerror="window.pwned=1">';
  put(`${xss.replace(/[<>":]/g, '')}.txt`, `${xss}<script>window.pwned=1</script> harmlos`);
  put('script.html', `<html><body onload="parent.pwned=1"><h1>Hostile page</h1><script>window.pwned=1;fetch('${evil}/a')</script><img src="${evil}/b"><iframe src="${evil}/c"></iframe><link rel=stylesheet href="${evil}/d"><meta http-equiv=refresh content="0;url=${evil}/e"></body></html>`);
  put('mail.eml', [`From: "${xss}" <a@b.c>`, `Subject: ${xss}`, 'MIME-Version: 1.0', 'Content-Type: text/html', '', `<p>Hostile mail</p><img src="${evil}/mail"><script>window.pwned=1</script>`].join('\r\n'));
  put('xxe.docx', zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': `<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x SYSTEM "file:///c:/windows/win.ini"><!ENTITY y SYSTEM "${evil}/xxe">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hostile word &x;&y;</w:t></w:r></w:p></w:body></w:document>` }));
  put('bomb.docx', zip({ 'word/document.xml': Buffer.alloc(400 * 1024 * 1024, 32) }));
  put('lol.docx', zip({ 'word/document.xml': `<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "${'ha'.repeat(50)}">${Array.from('bcdefghij', (c, i) => `<!ENTITY ${c} "${`&${'abcdefghi'[i]};`.repeat(10)}">`).join('')}]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&j;</w:t></w:r></w:p></w:body></w:document>` }));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const big = Buffer.from(png);
  big.writeUInt32BE(60000, 16);
  big.writeUInt32BE(60000, 20);
  put('pixelbomb.png', big);
  for (const e of ['pdf', 'png', 'jpg', 'tif', 'docx', 'xlsx', 'eml', 'rtf', 'webp']) {
    const b = Buffer.alloc(60000);
    for (let i = 0; i < b.length; i++) b[i] = (i * 7919 + e.charCodeAt(0) * 31 + ((i * i) >> 3)) & 255;
    put(`noise.${e}`, b);
  }
  const jsPdf = (await pdf(['Hostile pdf'])).toString('latin1').replace('/Type /Catalog', `/Type /Catalog /OpenAction << /S /JavaScript /JS (app.launchURL\\("${evil}/pdf"\\)) >>`);
  put('javascript.pdf', Buffer.from(jsPdf, 'latin1'));
  put('programm.pdf', Buffer.from('MZ\x90\x00this is a program'));
  put('script.bat', 'echo hacked');
  put('normal.docx', docx(['Nach den Angriffen geht es normal weiter']));
  fs.mkdirSync(path.join(tmp, 'outside'));
  fs.writeFileSync(path.join(tmp, 'outside', 'secret.txt'), 'outside');
  fs.symlinkSync(path.join(tmp, 'outside'), path.join(docs, 'junction'), 'junction');

  const imp = await call('import:paths', [docs], { folderId: null, keepFolders: true });
  const why = Object.fromEntries(imp.skipped.map((s) => [s.name, s.reason]));
  await check('programs, scripts and links are refused', /program/.test(why['programm.pdf']) && /not supported/.test(why['script.bat']) && /links/.test(why.junction), imp.skipped);
  const rows = await x.idle(300000);
  const find = async (t) => (await call('docs:list', { text: t })).rows;
  await check('the app survives all of them and keeps working', async () => (await find('Angriffen normal')).length === 1);
  await check('links out of the folder are not followed', async () => (await find('outside')).length === 0);
  await check('broken files are stored and marked', rows.filter((r) => r.state === 'problem').length >= 5, rows.map((r) => `${r.title}.${r.ext} ${r.state}`));
  const texts = Object.fromEntries(await Promise.all(rows.map(async (r) => [`${r.title}.${r.ext}`, await call('docs:text', r.id)])));
  await check('XML entities cannot read files', !/\[fonts\]|for 16-bit|extensions\]/i.test(texts['xxe.docx']), texts['xxe.docx']);
  await check('entity bombs do not inflate', (texts['lol.docx'] || '').length < 1e6, texts['lol.docx']?.length);
  for (const r of rows) {
    const o = await raw('view:open', r.id, 1);
    if (o.ok) await raw('view:words', r.id, 1, 0);
  }
  await page.click('.sidebar [data-route=all]');
  await page.waitForSelector('.lrow');
  await page.fill('#search-input', 'onerror');
  await sleep(800);
  for (const r of rows.filter((d) => /onerror|html|eml/.test(d.title + d.ext))) {
    await page.evaluate(() => document.querySelector('[data-a=back]')?.click());
    await page.fill('#search-input', r.title.slice(0, 6));
    await sleep(500);
    await page.locator('.lrow .name').first().click();
    await sleep(700);
  }
  for (const r of ['home', 'correspondents', 'types', 'tags']) {
    await page.click(`.sidebar [data-route=${r}]`);
    await sleep(250);
  }
  // Names typed or imported with markup.
  await call('docs:update', [rows[0].id], { title: xss, correspondent: xss, type: xss, addTags: [xss], notes: `</textarea>${xss}`, fields: { [xss.slice(0, 50)]: xss } });
  await call('folders:add', xss, null);
  await call('searches:save', xss, {});
  for (const r of ['home', 'all', 'correspondents', 'types', 'tags', 'reports']) {
    await page.click(`.sidebar [data-route=${r}]`);
    await sleep(250);
  }
  await page.click('.sidebar [data-route=all]');
  await page.locator('.lrow .name', { hasText: 'onerror' }).first().click();
  await sleep(500);
  await page.click('[data-tab=history]');
  await sleep(300);
  await page.click('[data-a=back]');
  const pwned = await Promise.all(app.windows().map((w) => w.evaluate(() => window.pwned === 1).catch(() => false)));
  await check('no script from a document or name ever ran', !pwned.includes(true));
  await check('no document image or element got into the window', await page.evaluate(() => !document.querySelector('img[src=x], iframe, object, embed, [onerror]')));

  // ---------- the window itself ----------
  await check('no Node.js in the window', await page.evaluate(() => typeof require === 'undefined' && typeof process === 'undefined' && typeof module === 'undefined'));
  await check('only the narrow bridge is exposed', await page.evaluate(() => Object.keys(window.docubot).sort().join() === 'call,on,pathForFile'));
  await check('unknown channels are refused', await page.evaluate(async () => {
    try {
      return !(await window.docubot.call('shell:run', 'calc')).ok;
    } catch {
      return true;
    }
  }));
  await check('inline script and eval are blocked', await page.evaluate(() => new Promise((done) => {
    const s = document.createElement('script');
    s.textContent = 'window.inline=1';
    document.body.append(s);
    // Later, because code run directly by the test tool is exempt from the policy.
    setTimeout(() => {
      try {
        (0, eval)('window.inline=1');
      } catch {
        /* blocked */
      }
      done(!window.inline);
    });
  })));
  const net = await page.evaluate(async (u) => {
    const out = [];
    const t = (p) => Promise.race([p.then(() => 'reached', () => 'blocked'), new Promise((r) => setTimeout(r, 1500, 'blocked'))]);
    out.push(await t(fetch(u)));
    out.push(await t(new Promise((ok, bad) => Object.assign(new Image(), { onload: ok, onerror: bad, src: `${u}/img` }))));
    out.push(await t(new Promise((ok, bad) => {
      const w = new WebSocket(u.replace('http', 'ws'));
      w.onopen = ok;
      w.onerror = bad;
    })));
    navigator.sendBeacon?.(u, 'x');
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = `${u}/css`;
    document.head.append(l);
    return out;
  }, evil).catch(() => ['blocked']);
  await check('window cannot reach the network', !net.includes('reached'), net);
  await page.evaluate((u) => {
    window.open(u);
    location.href = u;
  }, evil).catch(() => {});
  await sleep(700);
  await check('navigation and pop-ups are blocked', page.url() === 'app://docubot/index.html' && app.windows().every((w) => !w.url().startsWith('http')), app.windows().map((w) => w.url()));
  await check('permissions are refused', await page.evaluate(async () => {
    const q = async (n) => (await navigator.permissions.query({ name: n }).catch(() => ({ state: 'denied' }))).state;
    const cam = await navigator.mediaDevices?.getUserMedia({ video: true }).then(() => true, () => false);
    return !cam && (await q('geolocation')) !== 'granted' && (await q('notifications')) !== 'granted' && (await q('clipboard-read')) !== 'granted';
  }));
  const proc = app.windows().find((w) => w.url().includes('processor.html'));
  if (proc) {
    const p = await proc.evaluate(async (u) => ({
      node: typeof require !== 'undefined' || typeof process !== 'undefined', api: typeof window.docubot !== 'undefined',
      net: await fetch(u).then(() => true, () => false), dv: await new Promise((r) => Object.assign(new Image(), { onload: () => r(true), onerror: () => r(false), src: 'dv://thumb/1' })),
    }), evil).catch((e) => ({ error: e.message }));
    await check('the document processor has no Node.js, no app functions, no network, no access to other documents', p.node === false && !p.api && !p.net && !p.dv, p);
  }

  // ---------- addresses ----------
  const load = (u) => page.evaluate((src) => new Promise((r) => Object.assign(new Image(), { onload: () => r(true), onerror: () => r(false), src })), u);
  const good = rows.find((r) => r.title === 'normal').id;
  await check('picture addresses work only for real ids', (await load(`dv://thumb/${good}`)) && !(await load('dv://thumb/999999')) && !(await load('dv://thumb/..%2F..%2Fvault.json')) && !(await load(`dv://page/${good}/1/99999`)) && !(await load('dv://file/c:/windows/win.ini')));
  const sources = await app.evaluate(async ({ session }) => {
    const s = session.fromPartition('docubot-ui', { cache: false });
    const get = async (u) => (await s.fetch(u).catch(() => ({ status: 0 }))).status;
    return Promise.all(['app://docubot/index.html', 'app://docubot/../main/main.js', 'app://docubot/%2e%2e/main/main.js', 'app://docubot/..%5cmain%5cmain.js', 'app://docubot/processor.html', 'app://other/index.html', 'app://docubot/c:/windows/win.ini', 'file:///c:/windows/win.ini'].map(get));
  });
  await check('app pages cannot be used to read other files', sources[0] === 200 && sources.slice(1).every((s) => s !== 200), sources);

  // ---------- malicious requests ----------
  const bad = [
    ['docs:list', { text: "' OR 1=1 --" }], ['docs:get', '1 OR 1=1'], ['docs:get', -1], ['docs:get', { toString: 1 }], ['docs:update', [good], { title: 'a\u0000b' }], ['docs:update', [good], { amount: '5' }],
    ['docs:update', Array(60000).fill(1), {}], ['docs:list', { sort: 'id; DROP TABLE docs' }], ['names:list', 'sqlite_master'], ['names:add', '__proto__', 'x'], ['import:paths', ['\\\\attacker\\share\\a.pdf'], {}],
    ['import:paths', ['//attacker/share/a.pdf'], {}], ['import:paths', ['..\\..\\a.pdf'], {}], ['import:paths', [], {}], ['settings:set', { autoLockMinutes: 999999 }], ['settings:set', { ocrLangs: ['../../x'] }],
    ['external:save', '../../../x'], ['view:open', good, 1.5], ['view:words', good, 1, -1], ['rules:save', { name: 'x', then: {} }], ['vault:unlock', {}], ['docs:text', null],
  ];
  const answers = await Promise.all(bad.map(([c, ...a]) => raw(c, ...a)));
  const wrong = bad.filter((_b, i) => i > 0 && answers[i].ok).map((b) => b[0]);
  await check('malformed requests are refused', !wrong.length, wrong);
  await check('SQL in a search is just text', answers[0].ok && answers[0].value.rows.length < rows.length, answers[0]);
  await call('settings:set', { backupDir: 'C:\\evil', __proto__: { x: 1 }, vaultDir: 'C:\\evil' });
  await check('folders cannot be set from the window', async () => (await call('settings:get')).backupDir === null);

  // ---------- files handed to other programs ----------
  await app.evaluate(({ shell }) => {
    shell.openPath = async (p) => ((globalThis.opened = p), '');
  });
  const long = path.join(tmp, `${'a'.repeat(191)}.bat.txt`);
  try {
    fs.writeFileSync(long, 'echo hacked by a long name');
  } catch {
    /* path too long for this machine: covered by the unit test */
  }
  if (fs.existsSync(long)) {
    const r = await call('import:paths', [long], {});
    await x.idle();
    await call('docs:openExternal', r.added[0], null);
    const p = await app.evaluate(() => globalThis.opened);
    await check('a cut-off name never ends in a program ending', p.endsWith('.txt') && !p.endsWith('.bat'), p);
    await check('the copy is marked as coming from outside', () => /ZoneId=3/.test(fs.readFileSync(`${p}:Zone.Identifier`, 'utf8')));
  }

  // ---------- what is on the disk ----------
  const secret = 'Streng geheimes Wort Quittenbaum';
  put('geheim.txt', secret);
  await call('import:paths', [path.join(docs, 'geheim.txt')], {});
  await x.idle();
  await call('docs:update', [good], { title: 'Titel Quittenbaum', notes: 'Notiz Quittenbaum' });
  const grep = (words) => {
    const found = [];
    for (const f of fs.readdirSync(data, { recursive: true })) {
      const own = f.startsWith('vault'); // Chromium keeps a few empty databases of its own elsewhere
      const p = path.join(data, f);
      if (f.startsWith(path.join('vault', 'open')) || !fs.statSync(p).isFile()) continue;
      let b;
      try {
        b = fs.readFileSync(p);
      } catch {
        continue;
      }
      for (const w of words) if ((own || !w.startsWith('SQLite')) && (b.includes(Buffer.from(w)) || b.includes(Buffer.from(w, 'utf16le')))) found.push(`${f}: ${w}`);
    }
    return found;
  };
  const words = ['Quittenbaum', 'geheim', PASSWORD, key, 'SQLite format 3', 'harmlos'];
  await check('nothing readable on the disk while open', grep(words).length === 0, grep(words));
  await app.evaluate(() => {
    globalThis.idleSeconds = 100000;
  });
  await check('locks by itself when nobody is there', () => until(async () => (await raw('stats').catch(() => ({}))).code === 'locked', 15000));
  await app.evaluate(() => {
    globalThis.idleSeconds = 0;
  });
  await check('nothing readable on the disk when locked', grep(words).length === 0, grep(words));
  await check('readable copies are deleted when locking', () => until(() => !fs.existsSync(path.join(data, 'vault', 'open')), 5000));
  await page.waitForSelector('#pw');
  await check('the window forgot everything', await page.evaluate(() => !document.documentElement.innerHTML.includes('Quittenbaum')));
  for (let i = 0; i < 4; i++) await raw('vault:unlock', `wrong password ${i}`);
  await check('guessing is slowed down', async () => (await raw('vault:unlock', PASSWORD)).code === 'wait');

  const log = fs.readFileSync(path.join(data, 'docubot.log'), 'utf8');
  await check('the log names no documents', !/Quittenbaum|geheim|onerror|noise/.test(log), log.slice(-800));
  await check('no request left the PC', hits === 0, hits);
} catch (e) {
  await check('run completed', false, e.stack);
  console.log(fs.existsSync(path.join(data, 'docubot.log')) ? fs.readFileSync(path.join(data, 'docubot.log'), 'utf8').slice(-3000) : '');
}
await app.close().catch(() => {});
server.close();
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
finish();
