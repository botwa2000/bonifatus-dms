'use strict';
// Compiles native/hello/BoniDMSHello.cs, the small Windows Hello helper, with the C# compiler that
// is part of every Windows (.NET Framework 4) and the Windows SDK's API description (Windows.winmd).
// Override the locations with BONIDMS_CSC and BONIDMS_WINMD. Part of `npm run setup`.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const source = path.join(root, 'native', 'hello', 'BoniDMSHello.cs');
const out = path.join(root, 'native', 'hello', 'build', require(path.join(root, 'src', 'config', 'app.json')).hello.helper);

if (process.platform !== 'win32') {
  console.log('build-hello: skipped (Windows only)');
  process.exit(0);
}

const windir = process.env.WINDIR || 'C:\\Windows';
const framework = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const csc = process.env.BONIDMS_CSC || path.join(framework, 'csc.exe');

function findWinmd() {
  if (process.env.BONIDMS_WINMD) return process.env.BONIDMS_WINMD;
  const kits = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'UnionMetadata');
  const versions = fs.existsSync(kits) ? fs.readdirSync(kits).filter((d) => /^10\.0\.\d+\.\d+$/.test(d)).sort((a, b) => Number(b.split('.')[2]) - Number(a.split('.')[2])) : [];
  for (const v of versions) {
    const f = path.join(kits, v, 'Windows.winmd');
    if (fs.existsSync(f)) return f;
  }
  throw new Error(`Windows.winmd not found in ${kits}. Install the Windows 10/11 SDK or set BONIDMS_WINMD.`);
}

const newer = (a, b) => fs.existsSync(b) && fs.statSync(b).mtimeMs >= fs.statSync(a).mtimeMs;
if (newer(source, out)) {
  console.log(`build-hello: ${path.relative(root, out)} is up to date`);
  process.exit(0);
}
fs.mkdirSync(path.dirname(out), { recursive: true });
const refs = [findWinmd(), ...['System.Runtime.WindowsRuntime.dll', 'System.Runtime.dll', 'System.Threading.Tasks.dll'].map((f) => path.join(framework, f))];
execFileSync(csc, ['/nologo', '/optimize+', '/platform:x64', '/target:exe', `/out:${out}`, ...refs.map((r) => `/r:${r}`), source], { stdio: 'inherit' });
console.log(`build-hello: built ${path.relative(root, out)} (${fs.statSync(out).size} bytes)`);
