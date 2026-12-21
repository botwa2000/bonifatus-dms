// Build server only: installs the Microsoft Store package the way the Store does and checks that
// BoniDMS runs inside Windows' app-container rules, verifies its own program files, finds a vault
// in the user's folder, and that uninstalling removes only its private AppData, never the vault.
// The package is unsigned (the Store signs it), so a copy is signed with a throw-away certificate
// that this machine is told to trust. That is why it refuses to run anywhere but on the build server.
// Usage: node test/store-test.mjs dist/BoniDMS-Store-X.Y.Z.msix
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { launch, tempDir, sleep } from './harness.mjs';

if (process.platform !== 'win32' || !process.env.GITHUB_ACTIONS) {
  console.log('skip - runs on the build server only');
  process.exit(0);
}
const require = createRequire(import.meta.url);
const pkgJson = require('../package.json');
const app = require('../src/config/app.json');
const ID = pkgJson.build.appx.identityName;
const PUBLISHER = pkgJson.build.appx.publisher;
const msix = path.resolve(process.argv[2]);
const VAULT = path.join(os.homedir(), app.vault.dirName);
const TMP = tempDir('bonidms-store-');

// Windows PowerShell finds its own modules only when it doesn't inherit another PowerShell's path.
const psEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'psmodulepath'));
function ps(script) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `$ErrorActionPreference='Stop'; Import-Module Microsoft.PowerShell.Security; ${script}`], { encoding: 'utf8', env: psEnv });
  if (r.status !== 0) throw new Error(`${script}\n${r.stdout}${r.stderr}`);
  return r.stdout.trim();
}
const fingerprint = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort()
  .map((f) => `${f}:${crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex')}`).join('\n');
const find = (dir, name) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).find((f) => path.basename(f) === name) : null);
async function until(what, fn, ms = 120000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const r = await fn();
    if (r) return r;
  }
  throw new Error(`timed out: ${what}`);
}

let root = null;
try {
  assert.ok(!fs.existsSync(VAULT), `this machine already has a vault in ${VAULT}`);
  // A vault with one document, made by the same code, put where the installed app looks for it.
  const data = path.join(TMP, 'data');
  const docs = path.join(TMP, 'docs');
  fs.mkdirSync(docs);
  fs.writeFileSync(path.join(docs, 'letter.txt'), 'Store test letter');
  const x = await launch(data);
  await x.create();
  await x.call('import:paths', [path.join(docs, 'letter.txt')], {});
  await x.idle();
  await x.app.close();
  fs.cpSync(path.join(data, 'vault'), VAULT, { recursive: true });
  const before = fingerprint(VAULT);

  const signed = path.join(TMP, 'signed.msix');
  fs.copyFileSync(msix, signed);
  const kits = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  const signtool = fs.readdirSync(kits).sort().reverse().map((v) => path.join(kits, v, 'x64', 'signtool.exe')).find((f) => fs.existsSync(f));
  const cer = path.join(TMP, 'test.cer');
  const thumb = ps(`$c = New-SelfSignedCertificate -Type Custom -Subject '${PUBLISHER}' -KeyUsage DigitalSignature -CertStoreLocation Cert:\\CurrentUser\\My -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3','2.5.29.19={text}'); Export-Certificate -Cert $c -FilePath '${cer}' | Out-Null; Import-Certificate -FilePath '${cer}' -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople | Out-Null; $c.Thumbprint`);
  const s = spawnSync(signtool, ['sign', '/fd', 'SHA256', '/sha1', thumb, signed], { encoding: 'utf8' });
  assert.equal(s.status, 0, s.stdout + s.stderr);
  ps(`Add-AppxPackage -Path '${signed}'`);
  const info = JSON.parse(ps(`Get-AppxPackage ${ID} | Select-Object PackageFamilyName,Version | ConvertTo-Json`));
  root = path.join(process.env.LOCALAPPDATA, 'Packages', info.PackageFamilyName);
  console.log(`  ok - installed ${info.PackageFamilyName} ${info.Version}`);

  spawnSync('explorer.exe', [`shell:AppsFolder\\${info.PackageFamilyName}!${pkgJson.build.appx.applicationId}`]);
  const log = await until('the app writes its log', () => find(root, 'docubot.log'));
  const text = await until('the app found the vault', () => {
    const t = fs.readFileSync(log, 'utf8');
    return /Microsoft Store version, vault found/.test(t) && t;
  });
  console.log('  ok - runs as the Store version and finds the vault in the user folder');
  const check = await until('program file check', () => {
    const f = find(root, 'prefs.json');
    return f && JSON.parse(fs.readFileSync(f, 'utf8')).programCheck;
  });
  assert.equal(check.status, 'ok', JSON.stringify(check));
  console.log('  ok - all program files are original');
  assert.ok(!fs.existsSync(path.join(process.env.APPDATA, pkgJson.productName)), 'the Store version must keep its settings in its own AppData');
  assert.ok(!/ERROR/.test(text), text);

  spawnSync('taskkill', ['/IM', `${pkgJson.productName}.exe`, '/T', '/F']);
  await sleep(2000);
  ps(`Get-AppxPackage ${ID} | Remove-AppxPackage`);
  await until('private data removed', () => !find(root, 'prefs.json'), 30000);
  assert.equal(fingerprint(VAULT), before, 'uninstalling changed the vault');
  console.log('  ok - uninstalling removes the settings and keeps every document\n\nStore package checks passed.');
} catch (e) {
  console.error(e);
  const log = root && find(root, 'docubot.log');
  if (log) console.error(fs.readFileSync(log, 'utf8').slice(-4000));
  process.exitCode = 1;
} finally {
  spawnSync('taskkill', ['/IM', `${pkgJson.productName}.exe`, '/T', '/F']);
  fs.rmSync(VAULT, { recursive: true, force: true, maxRetries: 5 });
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
  process.exit();
}
