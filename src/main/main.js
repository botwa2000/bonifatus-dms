'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, dialog, shell, protocol, nativeTheme, Menu, session, powerMonitor, Notification } = require('electron');
const cfg = require('./config');
const sec = require('./security');
const { Vault } = require('./vault');
const { Processor } = require('./processor');
const { Pipeline } = require('./pipeline');
const { Watcher } = require('./watcher');
const { External } = require('./external');
const { Exporter } = require('./exporter');
const { Backup } = require('./backup');
const { Organizer } = require('./organizer');
const i18n = require('./i18n');
const plus = require('./plus');
const keys = require('./keys');
const { Prefs } = require('./prefs');
const { registerIpc } = require('./ipc');

if (cfg.dataDir) app.setPath('userData', cfg.dataDir);
// No crash dumps: they would contain decrypted memory.
app.commandLine.appendSwitch('disable-crash-reporter');
app.commandLine.appendSwitch('disable-breakpad');
app.enableSandbox();

// app://  BoniDMS's own pages (instead of file://).
// dv://   thumbnails and drawn pages of documents, for <img> only. Never the document itself.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'dv', privileges: { standard: true, secure: true } },
]);

/** Everything the parts of the app share. */
const ctx = { win: null, log: () => {} };
module.exports = ctx; // for the end-to-end tests of unpackaged builds

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    if (!ctx.win) return;
    if (ctx.win.isMinimized()) ctx.win.restore();
    ctx.win.focus();
    if (ctx.takeLinkedKey(argv)) ctx.send('key');
  });
  app.whenReady().then(start);
}

/** Technical errors only: no titles, names or contents of documents are ever logged. */
function startLog(dir) {
  const file = path.join(dir, 'docubot.log');
  try {
    if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, `${file}.old`);
  } catch {
    /* no log yet */
  }
  const write = (level, m) => fs.appendFile(file, `${new Date().toISOString()} ${level} ${sec.redact(m)}\n`, { mode: 0o600 }, () => {});
  process.on('uncaughtException', (e) => write('FATAL', e.stack || e));
  process.on('unhandledRejection', (e) => write('ERROR', e?.stack || e));
  ctx.log = (m) => write('INFO', m);
  ctx.log(`BoniDMS ${app.getVersion()} started, Windows ${process.getSystemVersion()}`);
}

function start() {
  sec.hardenApp(app);
  const dataDir = app.getPath('userData');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  startLog(dataDir);
  Menu.setApplicationMenu(null);

  // In-memory sessions (no "persist:"): Chromium writes no cache, storage or cookies to disk.
  const ui = session.fromPartition('docubot-ui', { cache: false });
  const proc = session.fromPartition('docubot-processor', { cache: false });
  sec.hardenSession(session.defaultSession, []);
  sec.hardenSession(ui, ['app:', 'dv:', 'devtools:']);
  sec.hardenSession(proc, ['app:', 'blob:', 'data:']);

  const prefs = new Prefs(path.join(dataDir, 'prefs.json'));
  i18n.setLanguage(prefs.get('language'), ...app.getPreferredSystemLanguages());
  // The vault lives outside AppData: the Microsoft Store version's AppData is private to the
  // package and Windows deletes it on uninstall, which must never take the documents with it.
  // A data folder set for tests or a second profile keeps everything together.
  const defaultVault = cfg.dataDir ? path.join(dataDir, 'vault') : path.join(app.getPath('home'), cfg.vault.dirName);
  const vault = new Vault(prefs.get('vaultDir') || defaultVault);
  ctx.log(`${process.windowsStore ? 'Microsoft Store version, ' : ''}vault ${vault.exists() ? 'found' : 'not created yet'}`);
  const settings = () => ({ ...cfg.settings, ...(vault.store?.getSetting('settings', {}) || {}) });
  const { log } = ctx;
  const worker = new Processor({ name: 'reader', session: proc, log });
  const viewer = new Processor({ name: 'viewer', session: proc, log });
  /** Free or Plus: documents that were there before the limit existed don't count. */
  const plusState = () => {
    const p = plus.state(prefs.get('activationKey'));
    const used = vault.unlocked ? vault.store.addedAfter(vault.store.getSetting('plusAfter', 0)) : 0;
    return { ...p, used, waiting: p.full ? 0 : watcher.waiting };
  };
  const room = () => {
    const p = plus.state(prefs.get('activationKey'));
    return p.full ? Infinity : p.free.documents - vault.store.addedAfter(vault.store.getSetting('plusAfter', 0));
  };
  /** Checks a key and keeps it when it is right; a wrong one leaves the stored one alone. */
  const saveKey = (text) => {
    const r = keys.check(text);
    if (r.status === 'ok') prefs.set('activationKey', keys.clean(text));
    return r;
  };
  /** The button in the e-mail opens BoniDMS with the key. */
  const takeLinkedKey = (argv) => {
    const key = plus.keyInLink(argv);
    if (key) ctx.linkedKey = saveKey(key);
    return !!key;
  };
  const pipeline = new Pipeline({ vault, processor: worker, settings, log, discard: (file) => shell.trashItem(file), room });
  const organizer = new Organizer({ vault, settings, log });
  const external = new External({ dirOf: () => path.join(vault.dir, cfg.externalTools.openDirName), vault, pipeline, log });
  const watcher = new Watcher({ vault, pipeline, log, onFull: (n) => send('full', n) });
  const exporter = new Exporter({ vault, settings });
  const send = (channel, payload) => {
    if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send(channel, payload);
  };
  const backup = new Backup({ vault, settings, log, organizer, onProgress: (p) => send('backup', p) });
  Object.assign(ctx, { dataDir, prefs, vault, settings, worker, viewer, pipeline, external, watcher, exporter, backup, organizer, send, ui, applySettings, plusState, saveKey, takeLinkedKey });
  takeLinkedKey(process.argv);
  organizer.busy = () => !!backup.running;
  /** Announces a change: the window reloads its lists, and files move to where they now belong. */
  ctx.changed = () => {
    send('changed');
    organizer.request();
  };
  // Without protection BoniDMS opens by itself, so locking would only close the vault for a moment.
  const lock = (reason) => prefs.get('account')?.id !== vault.headerId() && vault.lock(reason);
  external.clean(); // readable copies left behind by a crash

  pipeline.on('progress', (p) => send('progress', p));
  pipeline.on('import', (p) => send('import', p));
  pipeline.on('changed', debounce(() => ctx.changed(), 150));
  organizer.on('progress', (p) => send('backup', p));
  organizer.on('moved', () => send('changed'));
  organizer.on('refreshed', () => {
    pipeline.pump();
    ctx.changed();
  });
  external.on('changed', (p) => send('external', p));

  vault.on('unlocked', () => {
    applySettings();
    if (plus.on && vault.store.getSetting('plusAfter') === null) vault.store.setSetting('plusAfter', vault.store.lastDocId());
    pipeline.failures.clear();
    pipeline.pump();
    watcher.start();
    organizer.refresh().then(() => organizer.request()).catch((e) => log(`organizer: ${e.message}`));
    setTimeout(housekeeping, 3000);
  });
  vault.on('locking', () => {
    organizer.stop();
    watcher.stop();
    worker.stop('locked');
    viewer.stop('locked');
    ctx.viewing = null;
  });
  vault.on('locked', () => {
    external.clean();
    applySettings();
    ctx.reload?.(); // a fresh page: nothing of the open vault stays in the window's memory
  });

  registerProtocols(ui, proc);
  registerIpc(ctx);
  createWindow();

  setInterval(() => {
    const idle = settings().autoLockMinutes * 60;
    if (vault.unlocked && !backup.running && powerMonitor.getSystemIdleTime() >= idle) lock('no activity');
  }, 5000);
  powerMonitor.on('lock-screen', () => settings().lockOnScreenLock && lock('Windows was locked'));
  powerMonitor.on('suspend', () => lock('sleep'));
  powerMonitor.on('shutdown', () => vault.lock('shutdown'));
  setInterval(() => backup.auto().catch((e) => log(`automatic backup: ${e.message}`)), cfg.backup.checkEveryMs);
  setInterval(() => organizer.refresh().catch((e) => log(`organizer: ${e.message}`)), cfg.folder.refreshMs);
}

/** Once after unlocking: empty old trash, remind, remove leftovers, back up. */
async function housekeeping() {
  const { vault, backup, send, log } = ctx;
  if (!vault.unlocked) return;
  try {
    const gone = vault.store.purge(vault.store.expiredTrash(cfg.trash.days));
    for (const b of gone) await vault.deleteFile(b);
    if (!vault.unlocked) return;
    await vault.pruneOrphans();
    if (!vault.unlocked) return;
    const { due } = vault.store.stats();
    // Only a number: notifications are visible to others and kept by Windows.
    if (due && Notification.isSupported() && !ctx.win?.isFocused()) new Notification({ title: 'BoniDMS', body: i18n.t('Due soon: {n}', { n: i18n.tn(due, 'document') }) }).show();
    await backup.auto();
  } catch (e) {
    log(`housekeeping: ${e.message}`);
  }
  send('changed');
}

function applySettings() {
  const s = ctx.settings();
  if (ctx.vault.unlocked) ctx.prefs.set('theme', s.theme);
  nativeTheme.themeSource = ctx.prefs.get('theme') || cfg.settings.theme;
  ctx.win?.setContentProtection(s.hideFromCapture);
}

function createWindow() {
  const { prefs, ui, vault } = ctx;
  nativeTheme.themeSource = prefs.get('theme') || cfg.settings.theme;
  const win = new BrowserWindow({
    ...prefs.bounds(),
    minWidth: 900, minHeight: 600, show: false, title: 'BoniDMS',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111418' : '#F6F7F9',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'), session: ui,
      contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInWorker: false, webSecurity: true,
      allowRunningInsecureContent: false, webviewTag: false, navigateOnDragDrop: false, spellcheck: false, devTools: !app.isPackaged,
    },
  });
  ctx.win = win;
  win.setContentProtection(cfg.settings.hideFromCapture);
  if (prefs.get('maximized')) win.maximize();
  win.once('ready-to-show', () => win.show());
  ctx.reload = () => !win.isDestroyed() && win.loadURL(`${sec.APP_ORIGIN}/index.html`).catch(() => {});
  ctx.reload();
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit') setTimeout(() => ctx.reload(), 500);
  });
  const save = debounce(() => {
    if (win.isDestroyed() || win.isMinimized()) return;
    prefs.set('maximized', win.isMaximized());
    if (!win.isMaximized()) prefs.set('window', win.getBounds());
  }, 500);
  win.on('resize', save);
  win.on('move', save);
  win.on('close', (e) => {
    if (!ctx.backup.running) return;
    const choice = dialog.showMessageBoxSync(win, { type: 'question', buttons: [i18n.t('Keep running'), i18n.t('Quit anyway')], defaultId: 0, cancelId: 0, message: i18n.t('A backup is running.'), detail: i18n.t('If you quit now, this backup will not be usable. Earlier ones are not affected.') });
    if (choice === 0) e.preventDefault();
  });
  // Back from another program: a file may have been edited there.
  win.on('focus', debounce(() => ctx.organizer.refresh().catch(() => {}), 500));
  win.on('closed', () => {
    ctx.win = null;
    ctx.reload = null;
    vault.lock('quit');
    app.quit();
  });
}

app.on('will-quit', () => {
  ctx.vault?.lock('quit');
  ctx.external?.cleanSync();
});
app.on('window-all-closed', () => app.quit());

// ---------- protocols ----------
const reply = (body, status, headers) => new Response(body, { status, headers: { ...sec.SECURITY_HEADERS, ...headers } });
const notFound = () => reply('not found', 404, {});

function registerProtocols(ui, proc) {
  // BoniDMS's own pages, scripts and libraries. Each session gets only its own page and policy.
  const serve = (csp, isProcessor) => async (req) => {
    const file = req.method === 'GET' && sec.resolveAppFile(req.url);
    if (!file || (path.extname(file) === '.html' && (path.basename(file) === sec.PROCESSOR_PAGE) !== isProcessor)) return notFound();
    const body = await fs.promises.readFile(file).catch(() => null);
    if (!body) return notFound();
    const type = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.wasm': 'application/wasm', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream';
    return reply(body, 200, { 'Content-Security-Policy': csp, 'Content-Type': type });
  };
  ui.protocol.handle('app', serve(sec.CSP, false));
  proc.protocol.handle('app', serve(sec.PROCESSOR_CSP, true));

  // dv://thumb/<doc>            small picture of the first page
  // dv://page/<doc>/<version>/<page>?w=<px>   one page, drawn by the sandboxed processor
  ui.protocol.handle('dv', async (req) => {
    const { vault } = ctx;
    if (req.method !== 'GET' || !vault.unlocked) return notFound();
    if (req.initiatorOrigin !== undefined && req.initiatorOrigin !== sec.APP_ORIGIN) return notFound();
    const url = new URL(req.url);
    const headers = { 'Content-Type': 'image/jpeg', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'cross-origin' };
    const ids = url.pathname.slice(1).split('/');
    if (!ids.every((x) => /^\d{1,15}$/.test(x))) return notFound();
    const [doc, version, page] = ids.map(Number);
    try {
      if (url.host === 'thumb' && ids.length === 1) {
        const jpeg = vault.store.thumb(doc);
        return jpeg ? reply(jpeg, 200, headers) : notFound();
      }
      if (url.host === 'page' && ids.length === 3) {
        const width = Math.min(6000, Math.max(50, parseInt(url.searchParams.get('w'), 10) || 1000));
        const { jpeg } = await ctx.view(doc, version, 'render', { page, width });
        return reply(jpeg, 200, headers);
      }
    } catch (e) {
      ctx.log(`page: ${e.message}`);
    }
    return notFound();
  });

  // The viewer processor holds one document at a time; requests are answered in order.
  let queue = Promise.resolve();
  ctx.view = (docId, n, job, data) => {
    const run = queue.then(async () => {
      const { vault, viewer } = ctx;
      if (!vault.unlocked) throw new Error('locked');
      const key = `${docId}/${n}`;
      if (ctx.viewing?.key !== key || !viewer.win) {
        const ver = vault.store.version(docId, n);
        if (!ver) throw new Error('no such document');
        const type = cfg.fileTypes[ver.ext];
        if (type.kind === 'file') throw Object.assign(new Error('no preview'), { problem: 'There is no preview for this kind of file. You can open it in its own program.' });
        if (ver.size > cfg.limits.previewBytes) throw Object.assign(new Error('too large'), { problem: 'This file is too large for a preview. You can open it in its own program.' });
        ctx.viewing = null;
        if (viewer.win) viewer.recycle();
        const bytes = await vault.readFile(ver.blob);
        const { pages } = await viewer.run('open', { bytes, kind: type.kind, ext: ver.ext, mime: type.mime, limits: { ...cfg.limits, textPreviewPages: cfg.processor.textPreviewPages } });
        ctx.viewing = { key, pages };
      }
      return job === 'open' ? { pages: ctx.viewing.pages } : viewer.run(job, data);
    });
    queue = run.catch(() => {});
    return run;
  };
}

function debounce(fn, ms) {
  let t = null;
  return () => {
    clearTimeout(t);
    t = setTimeout(fn, ms);
  };
}
