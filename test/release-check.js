// Checks the real, fully fused release build (no debugger can be attached to it):
//  1. it starts and finds all its files original,
//  2. it cannot be used as a Node.js interpreter or with NODE_OPTIONS,
//  3. leftover and modified files are reported,
//  4. a modified app.asar is refused (ASAR integrity).
// Usage: node test/release-check.js --exe dist/win-unpacked/DocuBot.exe
const { spawn, spawnSync } = require('child_process');
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const exe = path.resolve(process.argv[process.argv.indexOf('--exe') + 1]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'docubot-rel-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prefs = (data) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(data, 'prefs.json'), 'utf8'));
  } catch {
    return {};
  }
};

/** Runs an exe with its own data folder until `until(data)` or the time is over. */
async function run(exePath, { env = {}, args = [], ms = 12000, until = () => false } = {}) {
  const data = fs.mkdtempSync(path.join(TMP, 'data-'));
  const p = spawn(exePath, args, { env: { ...process.env, DOCUBOT_DATA_DIR: data, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (out += d));
  for (const end = Date.now() + ms; Date.now() < end && !until(data); ) await sleep(300);
  const res = { out, data, started: fs.existsSync(path.join(data, 'docubot.log')), check: prefs(data).programCheck };
  spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']);
  return res;
}

(async () => {
  try {
    const checked = (d) => !!prefs(d).programCheck;
    const normal = await run(exe, { ms: 120000, until: checked });
    assert.ok(normal.started, 'the release build did not start');
    assert.equal(normal.check?.status, 'ok', JSON.stringify(normal.check));
    console.log('  ok - release build starts and all program files are original');

    const asNode = await run(exe, { env: { ELECTRON_RUN_AS_NODE: '1' }, args: ['-e', "console.log('RAN_AS_NODE')"], ms: 6000 });
    assert.ok(!asNode.out.includes('RAN_AS_NODE'), 'ELECTRON_RUN_AS_NODE was honoured');
    console.log('  ok - cannot be used as a Node.js interpreter');

    const marker = path.join(TMP, 'hook.js');
    fs.writeFileSync(marker, `require('fs').writeFileSync(${JSON.stringify(path.join(TMP, 'hooked'))}, 'x')`);
    const opts = await run(exe, { env: { NODE_OPTIONS: `--require ${marker.replaceAll('\\', '/')}` }, ms: 30000, until: (d) => fs.existsSync(path.join(d, 'docubot.log')) });
    assert.ok(opts.started && !fs.existsSync(path.join(TMP, 'hooked')), 'NODE_OPTIONS was honoured');
    console.log('  ok - NODE_OPTIONS is ignored');

    const debug = await run(exe, { args: ['--inspect=0'], ms: 6000 });
    assert.ok(!/Debugger listening/.test(debug.out), 'a debugger could be attached');
    console.log('  ok - no debugger can be attached');

    const copy = path.join(TMP, 'copy');
    fs.cpSync(path.dirname(exe), copy, { recursive: true });
    const exe2 = path.join(copy, path.basename(exe));
    fs.writeFileSync(path.join(copy, 'leftover.dll'), 'old');
    fs.appendFileSync(path.join(copy, 'LICENSE.electron.txt'), 'x');
    const dirty = await run(exe2, { ms: 120000, until: checked });
    assert.equal(dirty.check?.status, 'problems', JSON.stringify(dirty.check));
    console.log('  ok - leftover and modified files are noticed');

    const asar = path.join(copy, 'resources', 'app.asar');
    const buf = fs.readFileSync(asar);
    const at = buf.indexOf("const cfg = require('./config');");
    assert.ok(at > 0, 'marker not found in app.asar');
    buf.write('X', at);
    fs.writeFileSync(asar, buf);
    const tampered = await run(exe2, { ms: 8000 });
    assert.ok(!tampered.started, 'a tampered app.asar was executed');
    console.log('  ok - a modified app.asar is refused');
    console.log('\nRelease checks passed.');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    await sleep(1500);
    try {
      fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (e) {
      console.warn('  note - temp folder left behind:', e.code);
    }
  }
})();
