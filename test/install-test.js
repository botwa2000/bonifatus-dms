// Really installs DocuBot with its installer (silent, only for this user), installs again over it
// (the update path), and uninstalls. Documents must survive all of it.
// Usage: node test/install-test.js dist/DocuBot-Setup-X.Y.Z.exe
const { spawn, spawnSync } = require('child_process');
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const setup = path.resolve(process.argv[2]);
const dir = path.join(process.env.LOCALAPPDATA, 'Programs', 'DocuBot');
const exe = path.join(dir, 'DocuBot.exe');
if (fs.existsSync(exe)) {
  console.error('DocuBot is already installed here. This test would replace and remove it, so it stops.');
  process.exit(2);
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'docubot-install-'));
const DATA = path.join(TMP, 'data');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const install = () => assert.equal(spawnSync(setup, ['/S'], { stdio: 'inherit', timeout: 300000 }).status, 0, 'the installer failed');

async function runAndCheck() {
  const file = path.join(DATA, 'prefs.json');
  fs.rmSync(file, { force: true });
  const p = spawn(exe, [], { env: { ...process.env, DOCUBOT_DATA_DIR: DATA }, stdio: 'ignore' });
  let res = null;
  for (let i = 0; i < 240 && !res; i++) {
    await sleep(500);
    try {
      res = JSON.parse(fs.readFileSync(file, 'utf8')).programCheck;
    } catch {
      /* not yet */
    }
  }
  spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']);
  await sleep(1500);
  return res?.status;
}

(async () => {
  try {
    install();
    assert.ok(fs.existsSync(exe), `not installed in ${dir}`);
    assert.equal(await runAndCheck(), 'ok');
    console.log('  ok - installed, all files original');
    fs.mkdirSync(path.join(DATA, 'vault'), { recursive: true });
    fs.writeFileSync(path.join(DATA, 'vault', 'keep.txt'), 'documents');
    fs.writeFileSync(path.join(dir, 'old-version-leftover.dll'), 'stale');
    assert.equal(await runAndCheck(), 'problems');
    console.log('  ok - a leftover file is noticed');
    install();
    assert.ok(!fs.existsSync(path.join(dir, 'old-version-leftover.dll')), 'the update left an old file behind');
    assert.equal(await runAndCheck(), 'ok');
    console.log('  ok - updating over it cleans up');
    assert.equal(spawnSync(path.join(dir, 'Uninstall DocuBot.exe'), ['/S'], { timeout: 300000 }).status, 0);
    for (let i = 0; i < 60 && fs.existsSync(exe); i++) await sleep(500);
    assert.ok(!fs.existsSync(exe), 'uninstalling left the program behind');
    assert.ok(fs.existsSync(path.join(DATA, 'vault', 'keep.txt')), 'uninstalling must keep the documents');
    console.log('  ok - uninstalled, documents kept\n\nInstaller checks passed.');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
  }
})();
