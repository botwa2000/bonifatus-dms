// Renders build/icon.png (512×512), in the same style as Photobot and pdfBot. Run: npm run icon
const { _electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3B82F6"/><stop offset="1" stop-color="#1D4ED8"/></linearGradient></defs>
  <rect x="16" y="16" width="480" height="480" rx="108" fill="url(#g)"/>
  <path d="M146 100h146l82 82v230H146z" fill="none" stroke="#fff" stroke-width="30" stroke-linejoin="round"/>
  <path d="M290 102v82h82" fill="none" stroke="#fff" stroke-width="30" stroke-linejoin="round"/>
  <circle cx="260" cy="274" r="30" fill="#fff"/><path d="M260 290v62" stroke="#fff" stroke-width="28" stroke-linecap="round"/>
</svg>`;
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icon-'));
  fs.writeFileSync(path.join(dir, 'main.js'), "const{app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:700,height:700,frame:false,transparent:true}).loadURL('about:blank'))");
  const app = await _electron.launch({ args: [path.join(dir, 'main.js')] });
  const page = await app.firstWindow();
  await page.setContent(`<body style="margin:0;background:transparent">${svg}</body>`);
  const url = await page.evaluate(async (s) => {
    const img = new Image();
    img.src = `data:image/svg+xml,${encodeURIComponent(s)}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    c.getContext('2d').drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  }, svg);
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.png'), Buffer.from(url.split(',')[1], 'base64'));
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
})();
