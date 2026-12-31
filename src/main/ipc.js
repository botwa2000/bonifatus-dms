'use strict';
// Every request the window can make. Each handler checks the sender, validates its arguments
// and, unless marked open, works only while the vault is unlocked.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard } = require('electron');
const cfg = require('./config');
const sec = require('./security');
const { Vault, VaultError, passwordProblem } = require('./vault');
const { findBackups, restore, setAside, verifyVault } = require('./backup');
const { checkProgramFiles } = require('./installcheck');
const { ProcessorError } = require('./processor');
const hello = require('./hello');
const account = require('./account');
const i18n = require('./i18n');
const { targetOf } = require('./naming');

const { v } = sec;
const keys = require('./keys');
const plus = require('./plus');
const { t, tn, say } = i18n;

function registerIpc(ctx) {
  const { vault, pipeline, settings, exporter, backup, external, organizer, prefs, send, log } = ctx;

  const handle = (channel, fn, { open = false } = {}) => {
    ipcMain.handle(channel, async (e, ...args) => {
      if (!sec.isTrustedFrame(e.senderFrame, ctx.win?.webContents)) throw new Error('untrusted sender');
      // Expected failures are answers, not exceptions: Electron would print them to the console.
      try {
        if (!open && !vault.unlocked) throw new VaultError('locked', 'BoniDMS is locked.');
        return { ok: true, value: await fn(...args) };
      } catch (err) {
        if (err instanceof VaultError) return { ok: false, code: err.code, message: say(err.message) };
        if (err instanceof sec.ValidationError) return { ok: false, code: 'invalid', message: t('Invalid input: {reason}.', { reason: t(err.message) }) };
        if (err instanceof ProcessorError || err.problem) return { ok: false, code: 'problem', message: say(err.problem || 'This document could not be shown.') };
        log(`${channel}: ${err.stack || err}`);
        return { ok: false, code: 'error', message: say(err.message) };
      }
    });
  };
  const pickFolder = async (title, buttonLabel) => {
    const r = await dialog.showOpenDialog(ctx.win, { title: t(title), buttonLabel: t(buttonLabel), properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  };
  const confirm = async (message, detail, button) => (await dialog.showMessageBox(ctx.win, { type: 'warning', buttons: [t(button), t('Cancel')], defaultId: 1, cancelId: 1, title: 'BoniDMS', message: t(message), detail: t(detail) })).response === 0;
  const changed = (x) => {
    ctx.changed();
    return x;
  };
  const purge = async (ids) => {
    await backup.running?.catch(() => {});
    await organizer.running?.catch(() => {});
    const blobs = vault.store.purge(ids);
    for (const b of blobs) await vault.deleteFile(b);
    return changed(ids.length);
  };

  // ---------- vault ----------
  // ---------- Windows Hello ----------
  const helloSlot = () => {
    const s = prefs.get('hello');
    return s && s.id === vault.headerId() ? s : null;
  };
  const passwordDue = (s) => vault.hasPassword && Date.now() - s.passwordAt > cfg.hello.passwordEveryDays * 864e5;
  const passwordUsed = () => {
    const s = prefs.get('hello');
    if (s) prefs.set('hello', { ...s, passwordAt: Date.now() });
  };
  let helloLogged = false;
  const helloState = async () => {
    const s = helloSlot();
    const available = await hello.isAvailable();
    if (!helloLogged && vault.exists()) log(`protection: ${protection()}, windowsHello: available=${available} on=${!!s}`);
    helloLogged = true;
    // `ask`: the vault only has a password and nobody chose that, as in versions before the choice existed.
    return { available, on: !!s, passwordDue: !!s && passwordDue(s), everyDays: cfg.hello.passwordEveryDays, ask: !s && vault.hasPassword && prefs.get('protectAsked') !== vault.headerId() };
  };
  /** Makes a new key in Windows and lets `wrap(sign)` lock the vault key with it. The old key stays until keepHello. */
  const newHello = async (id, wrap) => {
    if (!(await hello.isAvailable())) throw new VaultError('hello', 'Windows Hello is not set up on this PC. Set up a fingerprint, face or PIN in Windows Settings → Accounts → Sign-in options.');
    const name = hello.keyName(id);
    try {
      await hello.create(name);
      return { ...(await wrap((challenge) => hello.sign(name, challenge))), name, passwordAt: Date.now() };
    } catch (e) {
      await hello.remove(name);
      throw e;
    }
  };
  /** Saves the new key (or null for none) and only then removes the old one from Windows. */
  const keepHello = async (slot) => {
    const old = prefs.get('hello');
    prefs.set('hello', slot);
    if (old && old.name !== slot?.name) await hello.remove(old.name);
  };
  handle('hello:state', helloState, { open: true });
  handle('hello:on', async (pw) => {
    const password = v.password(pw);
    await vault.checkPassword(password);
    await keepHello(await newHello(vault.headerId(), (sign) => vault.helloSlot(password, sign)));
    return helloState();
  });
  handle('hello:off', async () => {
    if (!vault.hasPassword) throw new VaultError('hello', 'Windows Hello is the only protection of this vault. Choose another protection first.');
    const was = prefs.get('hello');
    await keepHello(null);
    prefs.set('protectAsked', vault.headerId()); // turned off on purpose: don't ask after the next unlock
    if (was) vault.store.log('vault.helloOff');
    return helloState();
  });
  handle('hello:unlock', async () => {
    const s = helloSlot();
    if (!s) throw new VaultError('hello', 'Windows Hello is not turned on for this vault.');
    if (passwordDue(s)) throw new VaultError('password', t('Please enter your master password. BoniDMS asks for it every {n} days, so that you keep it in mind.', { n: cfg.hello.passwordEveryDays }));
    try {
      await vault.unlockWithHello(s, (challenge) => hello.sign(s.name, challenge));
    } catch (e) {
      // Windows was reset or its key deleted: the password opens the vault and the choice comes again.
      if (e.code === 'hellogone' && vault.hasPassword) {
        prefs.set('hello', null);
        prefs.set('protectAsked', null);
      }
      throw e;
    }
  }, { open: true });

  // ---------- protection: password, Windows Hello only, or none ----------
  const accountSlot = () => {
    const s = prefs.get('account');
    return s && s.id === vault.headerId() ? s : null;
  };
  /** "password", "hello", "none", or "recovery" when only the recovery key can open the vault on this PC. */
  const protection = () => (vault.hasPassword ? 'password' : accountSlot() ? 'none' : helloSlot() ? 'hello' : 'recovery');
  /** What proves that the person at the PC may change or export everything. */
  const proof = (pw) => {
    if (vault.hasPassword) return { password: v.password(pw) };
    const a = accountSlot();
    if (a) return { account: account.open(a, vault.headerId()) };
    const s = helloSlot();
    if (!s) throw new VaultError('hello', 'Use your recovery key.');
    return { hello: s, sign: (challenge) => hello.sign(s.name, challenge) };
  };
  /** Prepares a protection. `commit` stores what belongs on this PC once the vault has accepted it. */
  const protect = (o, current = null) => {
    const mode = v.oneOf(o?.protect, ['both', 'password', 'hello', 'none']);
    if (mode === 'none' && o.acceptOpen !== true) throw new VaultError('risk', 'Please confirm that you accept the risks.');
    const withHello = mode === 'both' || mode === 'hello';
    // No new password: a vault that has one keeps it.
    const password = mode === 'both' || mode === 'password' ? v.password(o.password || (vault.exists() && vault.hasPassword ? current : o.password)) : null;
    const held = { hello: null, account: null };
    return {
      password,
      note: mode === 'both' ? 'password and Windows Hello' : mode,
      slots: mode === 'password' ? null : async (id, master) => {
        if (withHello) held.hello = await newHello(id, (sign) => Vault.wrapForHello(id, master, sign));
        else held.account = account.keep(id, master);
      },
      commit: async () => {
        prefs.set('account', held.account);
        await keepHello(held.hello);
        prefs.set('protectAsked', vault.headerId());
      },
    };
  };
  handle('protect:set', async (o, current) => {
    const p = protect(o, current);
    await vault.setProtection(proof(current), p.password, { slots: p.slots, note: p.note });
    await p.commit();
    return protection();
  });
  handle('protect:keep', () => prefs.set('protectAsked', vault.headerId()));
  handle('vault:autoUnlock', async () => {
    const a = accountSlot();
    if (!a) throw new VaultError('account', 'Use your recovery key.');
    await vault.unlockWith({ account: account.open(a, vault.headerId()) }, 'without protection');
  }, { open: true });

  // ---------- where documents are kept ----------
  let picked = null; // chosen in the system dialog; the window never sends a path
  const defaultRoot = () => (cfg.dataDir ? path.join(cfg.dataDir, 'documents') : app.getPath('documents'));
  const checkRoot = async (dir) => {
    if (sec.isUncPath(dir)) throw new VaultError('network', 'Please choose a folder on this PC. Network folders can be used for backups.');
    const own = [vault.dir, ...(cfg.dataDir ? [] : [ctx.dataDir]), path.dirname(process.execPath)];
    if (own.some((o) => sec.isInside(dir, o)) || sec.isInside(vault.dir, dir)) throw new VaultError('folder', "This folder contains BoniDMS's own data. Please choose another one.");
    if (vault.store?.watched().some((w) => sec.isInside(dir, w.path) || sec.isInside(w.path, dir))) throw new VaultError('folder', 'This folder is watched for new documents. Please choose another one or stop watching it.');
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      const probe = path.join(dir, `.bonidms-${crypto.randomBytes(4).toString('hex')}`);
      await fs.promises.writeFile(probe, '');
      await fs.promises.rm(probe);
    } catch {
      throw new VaultError('folder', 'BoniDMS cannot write to this folder. Please choose another one.');
    }
    return dir;
  };
  const filing = (o) => v.settingsPatch(Object.fromEntries(['importMode', 'naming', 'namePattern'].filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]])));
  const storagePatch = async (o) => {
    const storage = v.oneOf(o?.storage, ['vault', 'folder']);
    const out = { storage, ...filing(o) };
    if (storage === 'folder') out.folderRoot = await checkRoot(picked || (vault.unlocked && settings().folderRoot) || defaultRoot());
    return out;
  };
  handle('storage:pickRoot', async () => {
    const dir = await pickFolder('In which folder should BoniDMS keep your documents?', 'Use this folder');
    if (dir) picked = await checkRoot(dir);
    return dir;
  }, { open: true });
  handle('storage:get', () => {
    const { storage, folderRoot, importMode, naming, namePattern } = settings();
    return { storage, folderRoot: picked || folderRoot || defaultRoot(), importMode, naming, namePattern, offline: organizer.offline, missing: organizer.missing.size, stuck: organizer.stuck };
  });
  handle('storage:set', async (o) => {
    const patch = await storagePatch(o);
    if (patch.storage === 'folder' && settings().storage !== 'folder' && o.acceptReadable !== true) throw new VaultError('risk', 'Please confirm that you accept the risks.');
    const before = settings();
    if (before.storage !== patch.storage || before.folderRoot !== patch.folderRoot) vault.store.log('settings.storage', null, patch.storage === 'folder' ? patch.folderRoot : 'vault');
    saveSettings(patch);
    picked = null;
    await organizer.running?.catch(() => {});
    const moved = await organizer.sync({ progress: true });
    send('changed');
    return { moved, stuck: organizer.stuck, offline: organizer.offline };
  });
  handle('storage:example', (o) => {
    const s = { ...settings(), ...filing(o) };
    const sample = { name: 'scan_0042.pdf', ext: 'pdf', title: t('Electricity bill'), type: t('Invoice'), code: 'INV', docDate: '2026-03-14', addedAt: '2026-03-20', correspondent: 'Stadtwerke', ref: '4711' };
    const x = targetOf(sample, s);
    return `${x.dir}\\${x.base}.${x.ext}`;
  }, { open: true });
  handle('docs:showInFolder', (id) => {
    const file = vault.store.version(v.id(id))?.path;
    if (!file || !fs.existsSync(file)) throw new VaultError('missing', 'The file is no longer in its folder. It was moved or deleted outside BoniDMS.');
    shell.showItemInFolder(file);
  });

  // ---------- language and introduction ----------
  handle('i18n:get', () => i18n.current(), { open: true });
  handle('i18n:set', (id, inIntro) => {
    if (inIntro === true) ctx.introShown = false; // the slides start again in the new language
    prefs.set('language', i18n.setLanguage(v.oneOf(id, cfg.languages.map((l) => l.id))));
    ctx.reload();
  }, { open: true });
  // Shown at every start of BoniDMS until the person ticks "don't show again".
  handle('intro:get', () => {
    const show = !prefs.get('introHidden') && !ctx.introShown;
    ctx.introShown = true;
    return { show, hidden: !!prefs.get('introHidden') };
  }, { open: true });
  handle('intro:hide', (hidden) => prefs.set('introHidden', v.bool(hidden)), { open: true });

  // ---------- activation key ----------
  handle('key:get', () => keys.check(prefs.get('activationKey')));
  handle('key:set', (text) => {
    const key = v.str(text, 1000, { multiline: true });
    const r = ctx.saveKey(key);
    if (r.status === 'other') throw new VaultError('key', t('This key is for {apps}, not for BoniDMS.', { apps: r.apps.join(', ') }));
    if (r.status !== 'ok') throw new VaultError('key', 'This key is not valid. Copy the whole key from the e-mail: it is one long line.');
    return r;
  });
  handle('key:linked', () => {
    const r = ctx.linkedKey || null;
    ctx.linkedKey = null;
    return r;
  }, { open: true });
  handle('plus:get', () => ctx.plusState());
  handle('plus:site', () => void shell.openExternal(plus.url));

  // Restoring needs a closed vault; the next window then starts with that screen.
  handle('vault:toRestore', () => {
    ctx.gateTo = 'restore';
    vault.lock('restore');
  });
  const gateTo = () => {
    const x = ctx.gateTo || null;
    ctx.gateTo = null;
    return x;
  };
  handle('vault:state', () => ({
    go: gateTo(),
    protection: vault.exists() ? protection() : null, defaultRoot: picked || defaultRoot(), codeLength: cfg.folder.codeLength, defaults: { importMode: cfg.settings.importMode, naming: cfg.settings.naming, namePattern: cfg.settings.namePattern },
    exists: vault.exists(), unlocked: vault.unlocked, dir: vault.dir, version: app.getVersion(), programOk: prefs.get('programCheck')?.status !== 'problems',
    minPassword: cfg.crypto.passwordMinLength, choices: cfg.choices, extensions: Object.keys(cfg.fileTypes), soonDays: cfg.reminders.soonDays, trashDays: cfg.trash.days, supportUrl: cfg.supportUrl,
  }), { open: true });
  handle('vault:suggestPassword', () => {
    const { suggestGroups: n, suggestGroupLength: len, suggestAlphabet: abc } = cfg.crypto;
    return Array.from({ length: n }, () => Array.from({ length: len }, () => abc[crypto.randomInt(abc.length)]).join('')).join('-');
  }, { open: true });
  // A password copied for a password manager is taken off the clipboard again after a short while.
  handle('clipboard:writeSecret', (text) => {
    const secret = v.str(text, cfg.crypto.passwordMaxLength);
    clipboard.writeText(secret);
    setTimeout(() => clipboard.readText() === secret && clipboard.clear(), cfg.crypto.clipboardClearSeconds * 1000).unref();
    return cfg.crypto.clipboardClearSeconds;
  }, { open: true });
  // Right-click menu in text fields: Chromium does the work, so passwords can be pasted but never copied out.
  handle('edit:run', (action) => ctx.win.webContents[v.oneOf(action, ['cut', 'copy', 'paste', 'selectAll'])](), { open: true });
  handle('vault:checkPassword', (pw) => t(passwordProblem(typeof pw === 'string' ? pw.slice(0, 1000) : '') || ''), { open: true });
  handle('vault:chooseDir', async () => {
    if (vault.exists()) throw new VaultError('exists', 'There is already a vault.');
    const dir = await pickFolder('Where should BoniDMS keep your documents?', 'Use this folder');
    if (!dir) return null;
    if (sec.isUncPath(dir)) throw new VaultError('network', 'Please choose a folder on this PC. Network folders can be used for backups.');
    const own = path.join(dir, cfg.vault.dirName);
    vault.dir = own;
    prefs.set('vaultDir', own);
    return { dir: own, exists: vault.exists() };
  }, { open: true });
  /** Reads the person's own language and English, unless the defaults cover both. */
  const ocrLangs = () => {
    const own = cfg.languages.find((l) => l.id === i18n.current().lang).ocr;
    return cfg.settings.ocrLangs.includes(own) ? cfg.settings.ocrLangs : [own, 'eng'];
  };
  handle('vault:create', async (o) => {
    const p = protect(o);
    const storage = await storagePatch(o);
    if (storage.storage === 'folder' && o.acceptReadable !== true) throw new VaultError('risk', 'Please confirm that you accept the risks.');
    // Categories and folders start in the person's language; afterwards they are ordinary, editable names.
    const defaults = { types: cfg.defaults.types.map((x) => ({ ...x, name: t(x.name) })), folders: cfg.defaults.folders.map((x) => t(x)) };
    const key = await vault.create(p.password, { slots: p.slots, defaults, settings: { ...storage, ocrLangs: ocrLangs(), otherName: t(cfg.settings.otherName) } });
    picked = null;
    await p.commit();
    return key;
  }, { open: true });
  handle('vault:unlock', async (pw) => {
    await vault.unlock(v.password(pw));
    passwordUsed();
  }, { open: true });
  handle('vault:reset', async (key, pw) => {
    await vault.resetPassword(v.str(key, 100), v.password(pw));
    prefs.set('account', null);
    prefs.set('protectAsked', null);
    passwordUsed();
  }, { open: true });
  // Password and recovery key lost: a new vault, while the old one is only moved aside.
  handle('vault:startOver', async () => {
    if (vault.unlocked) throw new VaultError('unlocked', 'Lock BoniDMS first.');
    if (!vault.exists()) return null;
    if (!(await confirm('Start with a new, empty vault?', 'Nothing is deleted: the old vault is kept in a separate folder next to the new one. Its documents open only with its password or recovery key.', 'Start with a new vault'))) return null;
    try {
      const aside = await setAside(vault.dir, 'old');
      log('new vault wanted; the old one was moved aside');
      return aside;
    } catch (e) {
      log(`vault:startOver: ${e.message}`);
      throw new VaultError('busy', 'The folder of the vault is in use by another program. Close that program and try again.');
    }
  }, { open: true });
  handle('vault:lock', () => protection() !== 'none' && vault.lock('manual'));
  handle('vault:changePassword', (a, b) => vault.changePassword(v.password(a), v.password(b)));
  handle('vault:renewRecovery', (pw) => vault.renewRecoveryKey(proof(pw)));
  handle('vault:saveRecovery', async (key) => {
    const k = v.str(key, 40);
    const r = await dialog.showSaveDialog(ctx.win, { title: t('Save the recovery key'), defaultPath: `BoniDMS ${t('recovery key')}.txt`, filters: [{ name: t('Text'), extensions: ['txt'] }] });
    if (r.canceled) return false;
    await fs.promises.writeFile(r.filePath, `BoniDMS ${t('recovery key')}\r\n\r\n${k}\r\n\r\n${t('With this key anyone who has your vault or a backup can open it.')}\r\n${t('Keep it away from this PC: print it, or store it in a password manager.')}\r\n`);
    return true;
  }, { open: true });

  // ---------- restore (only while locked) ----------
  let offered = [];
  handle('restore:find', async () => {
    const dir = await pickFolder('Choose the folder or drive with your BoniDMS backup', 'Search here');
    if (!dir) return null;
    offered = findBackups(dir);
    return offered.map((b, i) => ({ i, date: b.date }));
  }, { open: true });
  handle('restore:run', async (i, pw) => {
    if (vault.unlocked) throw new VaultError('unlocked', 'Lock BoniDMS first.');
    const b = offered[v.int(i, 0, Math.max(0, offered.length - 1))];
    if (!b) throw new VaultError('none', 'Choose a backup first.');
    return restore(b, v.password(pw), vault.dir, (p) => send('backup', p)).finally(() => send('backup', null));
  }, { open: true });

  // ---------- documents ----------
  handle('docs:list', (filter) => vault.store.list(v.filter(filter)));
  handle('docs:snippets', (text, ids) => vault.store.snippets(v.str(text, 500), v.ids(ids, 200)));
  handle('docs:get', (id) => {
    const doc = vault.store.doc(v.id(id));
    if (!doc || !organizer.inFolder || doc.deletedAt) return doc;
    // Where the file is, and where it goes once the document is filed.
    const p = vault.store.placement(id);
    const s = settings();
    const x = targetOf({ ...p, inbox: 0 }, s);
    return { ...doc, place: { file: p.path && path.relative(s.folderRoot, p.path), target: `${x.dir}\\${x.base}.${x.ext}` } };
  });
  handle('docs:text', (id) => vault.store.text(v.id(id)));
  handle('docs:similar', (id) => vault.store.similar(v.id(id)));
  handle('docs:activity', (id) => vault.store.activity({ docId: v.id(id), limit: 50 }));
  handle('docs:update', (ids, patch) => changed(vault.store.update(v.ids(ids), v.patch(patch))));
  handle('docs:link', (a, b) => changed(vault.store.link(v.id(a), v.id(b))));
  handle('docs:unlink', (a, b) => changed(vault.store.unlink(v.id(a), v.id(b))));
  handle('docs:trash', (ids) => changed(vault.store.trash(v.ids(ids))));
  handle('docs:restore', (ids) => changed(vault.store.restore(v.ids(ids))));
  handle('docs:purge', async (ids) => {
    const list = v.ids(ids);
    if (!(await confirm(list.length === 1 ? 'Delete this document for good?' : t('Delete {n} for good?', { n: tn(list.length, 'document') }), 'This cannot be undone. Copies in your backups stay until those backups are replaced.', 'Delete for good'))) return 0;
    return purge(list);
  });
  handle('docs:emptyTrash', async () => {
    const list = vault.store.trashIds();
    if (!list.length || !(await confirm(t('Delete {n} for good?', { n: tn(list.length, 'document') }), 'This cannot be undone. Copies in your backups stay until those backups are replaced.', 'Empty trash'))) return 0;
    return purge(list);
  });
  handle('docs:reread', (ids) => {
    vault.store.requeue(v.ids(ids));
    pipeline.failures.clear();
    pipeline.pump();
    changed();
  });
  handle('docs:applyRules', (ids) => changed(pipeline.applyRules(ids === null ? vault.store.list({}).rows.map((r) => r.id) : v.ids(ids))));

  // ---------- viewer ----------
  handle('view:open', (id, n) => ctx.view(v.id(id), v.int(n, 1, 1e6), 'open'));
  handle('view:words', (id, n, page) => ctx.view(v.id(id), v.int(n, 1, 1e6), 'words', { page: v.int(page, 0, cfg.limits.pages) }));
  handle('docs:print', async (id) => {
    const ver = vault.store.version(v.id(id));
    const { pages } = await ctx.view(id, ver.n, 'open');
    const win = new BrowserWindow({ show: false, parent: ctx.win, webPreferences: { session: ctx.ui, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false } });
    try {
      await win.loadURL(`${sec.APP_ORIGIN}/print.html#${id}/${ver.n}/${pages.length}/${pages[0][0] > pages[0][1] ? 'l' : 'p'}`);
      await new Promise((ok, bad) => {
        const t = setTimeout(() => bad(new Error('The pages could not be prepared in time.')), cfg.processor.renderTimeoutMs * 4);
        win.webContents.on('page-title-updated', (_e, title) => {
          if (title === 'ready' || title === 'failed') end(title);
        });
        const end = (title) => {
          clearTimeout(t);
          if (title === 'ready') ok();
          else bad(new Error('Some pages could not be prepared. Nothing was printed.'));
        };
        if (['ready', 'failed'].includes(win.webContents.getTitle())) end(win.webContents.getTitle());
      });
      const done = await new Promise((ok) => win.webContents.print({ silent: false, printBackground: true, landscape: pages[0][0] > pages[0][1] }, ok));
      if (done && vault.unlocked) vault.store.log('doc.printed', id);
      return done;
    } finally {
      win.destroy();
    }
  });
  handle('docs:openExternal', (id, n) => external.openDoc(v.id(id), n === null || n === undefined ? null : v.int(n, 1, 1e6)));
  handle('external:save', (token) => external.saveVersion(v.str(token, 16)));

  // ---------- import ----------
  const importOpts = (o) => ({ folderId: v.optId(o?.folderId), keepFolders: o?.keepFolders === true });
  handle('import:pick', async (what, opts) => {
    const folder = v.oneOf(what, ['files', 'folder']) === 'folder';
    const r = await dialog.showOpenDialog(ctx.win, {
      title: t(folder ? 'Import a folder' : 'Import documents'), buttonLabel: t('Import'),
      properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
      filters: folder ? undefined : [{ name: t('Documents'), extensions: Object.keys(cfg.fileTypes) }],
    });
    return r.canceled ? null : pipeline.importPaths(r.filePaths, importOpts(opts));
  });
  handle('import:paths', (paths, opts) => pipeline.importPaths(v.paths(paths), importOpts(opts)));
  handle('import:clipboard', async () => {
    const img = clipboard.readImage();
    if (!img.isEmpty()) return pipeline.importBytes(`${t('Picture')} ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.png`, img.toPNG(), { source: 'clipboard' });
    const text = clipboard.readText().slice(0, cfg.limits.textChars);
    if (!text.trim()) return null;
    return pipeline.importBytes(`${sec.safeFileName(text.trim().split('\n')[0], 60)}.txt`, Buffer.from(text), { source: 'clipboard' });
  });
  handle('docs:newVersion', async (id) => {
    const doc = v.id(id);
    const r = await dialog.showOpenDialog(ctx.win, { title: t('Choose the new version'), buttonLabel: t('Use as new version'), properties: ['openFile'], filters: [{ name: t('Documents'), extensions: Object.keys(cfg.fileTypes) }] });
    return r.canceled ? null : pipeline.addVersion(doc, path.basename(r.filePaths[0]), r.filePaths[0]);
  });
  handle('docs:useVersion', (id, n) => {
    vault.store.useVersion(v.id(id), v.int(n, 1, 1e6));
    pipeline.pump();
    changed();
  });
  handle('docs:combine', async (ids, title) => {
    const name = v.str(title, 200);
    const files = [];
    let size = 0;
    for (const id of v.ids(ids, 200)) {
      const ver = vault.store.version(id);
      const type = cfg.fileTypes[ver?.ext];
      if (!ver || type.kind === 'file') throw new Error(t('“{name}” cannot be turned into a PDF.', { name: ver?.title }));
      size += ver.size;
      if (size > cfg.limits.previewBytes) throw new Error('These documents are too large to be combined.');
      files.push({ bytes: await vault.readFile(ver.blob), kind: type.kind, ext: ver.ext, mime: type.mime, title: ver.title });
    }
    ctx.viewing = null;
    const { bytes } = await ctx.viewer.run('combine', { files, limits: { ...cfg.limits, textPreviewPages: cfg.processor.textPreviewPages } }, { timeout: cfg.processor.analyzeTimeoutMs });
    return pipeline.importBytes(`${sec.safeFileName(name, 150)}.pdf`, bytes, { source: 'combined' });
  });

  // ---------- names, folders, searches, rules, reports ----------
  handle('names:list', (kind) => vault.store.names(v.kind(kind)));
  handle('names:add', (kind, name) => changed(vault.store.nameId(v.kind(kind), v.str(name, 120))));
  handle('names:rename', (kind, id, name) => changed(vault.store.rename(v.kind(kind), v.id(id), v.str(name, 120))));
  handle('names:remove', (kind, id) => changed(vault.store.removeName(v.kind(kind), v.id(id))));
  handle('types:words', (id, words) => vault.store.setTypeWords(v.id(id), v.list(words, (w) => v.str(w, 80), 100)));
  handle('types:code', (id, code) => changed(vault.store.setTypeCode(v.id(id), v.code(code))));
  handle('folders:list', () => vault.store.folders());
  handle('folders:add', (name, parent) => changed(vault.store.addFolder(v.str(name, 80), v.optId(parent))));
  handle('folders:rename', (id, name) => changed(vault.store.renameFolder(v.id(id), v.str(name, 80))));
  handle('folders:move', (id, parent) => changed(vault.store.moveFolder(v.id(id), v.optId(parent))));
  handle('folders:remove', (id) => changed(vault.store.removeFolder(v.id(id))));
  handle('searches:list', () => vault.store.searches());
  handle('searches:save', (name, filter) => changed(vault.store.saveSearch(v.str(name, 80), v.filter(filter))));
  handle('searches:remove', (id) => changed(vault.store.removeSearch(v.id(id))));
  handle('rules:list', () => vault.store.rules());
  handle('rules:save', (rule) => vault.store.saveRule(v.rule(rule)));
  handle('rules:remove', (id) => vault.store.removeRule(v.id(id)));
  handle('stats', () => ({ ...vault.store.stats(), progress: pipeline.progress, lastBackup: vault.store.getSetting('lastBackup'), lastCheck: vault.store.getSetting('lastCheck') }));
  handle('report', (by, filter) => vault.store.report(v.oneOf(by, ['year', 'correspondent', 'type']), v.filter(filter)));

  // ---------- watched folders ----------
  handle('watch:list', () => vault.store.watched().map((w) => ({ ...w, offline: ctx.watcher.offline.has(w.id) })));
  handle('watch:add', async () => {
    const dir = await pickFolder('Watch a folder for new documents', 'Watch this folder');
    if (!dir) return null;
    if (sec.isInside(ctx.dataDir, dir) || sec.isInside(vault.dir, dir) || sec.isInside(dir, vault.dir) || (organizer.inFolder && (sec.isInside(dir, settings().folderRoot) || sec.isInside(settings().folderRoot, dir)))) throw new Error("This folder contains BoniDMS's own data. Please choose another one.");
    vault.store.addWatched(dir, 'keep');
    vault.store.log('watch.added', null, dir);
    return true;
  });
  handle('watch:after', (id, after) => {
    const w = vault.store.watched().find((x) => x.id === v.id(id));
    if (w) vault.store.addWatched(w.path, v.oneOf(after, ['keep', 'trash']));
  });
  handle('watch:remove', (id) => vault.store.removeWatched(v.id(id)));

  // ---------- export and backup ----------
  handle('export:docs', async (ids) => {
    const list = v.ids(ids);
    const dir = await pickFolder(t('Export {n} (readable, not encrypted)', { n: tn(list.length, 'document') }), 'Export here');
    if (!dir) return null;
    const n = await exporter.files(list, dir);
    shell.openPath(dir);
    return n;
  });
  handle('export:csv', async (filter) => {
    const f = v.filter(filter);
    const r = await dialog.showSaveDialog(ctx.win, { title: t('Save list'), defaultPath: 'BoniDMS.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (r.canceled) return false;
    await fs.promises.writeFile(r.filePath, exporter.list(f));
    vault.store.log('list.exported');
    return true;
  });
  handle('export:all', async (pw) => {
    await vault.checkPassword(proof(pw)); // asked again before everything leaves the vault in readable form
    const dir = await pickFolder('Export everything (readable, not encrypted)', 'Export here');
    if (!dir) return null;
    const r = await exporter.everything(dir, (p) => send('backup', p)).finally(() => send('backup', null));
    shell.openPath(r.dir);
    return r.count;
  });
  handle('backup:chooseDir', async () => {
    const dir = await pickFolder('Where should backups go? (best: another drive)', 'Back up here');
    if (dir) saveSettings({ backupDir: dir });
    return dir;
  });
  handle('backup:run', () => {
    const { backupDir } = settings();
    if (!backupDir) throw new Error('Choose a backup folder first.');
    if (!fs.existsSync(backupDir)) throw new Error('The backup folder is not available. Is the drive connected?');
    return backup.run(backupDir);
  });
  handle('vault:verify', () => verifyVault(vault, (p) => send('backup', p)).finally(() => send('backup', null)));

  // ---------- settings, log, program ----------
  const saveSettings = (patch) => {
    vault.store.setSetting('settings', { ...vault.store.getSetting('settings', {}), ...patch });
    ctx.applySettings();
    return settings();
  };
  handle('settings:get', () => settings());
  handle('settings:set', (patch) => {
    const p = v.settingsPatch(patch);
    const before = settings();
    const weaker = ['autoLockMinutes', 'lockOnScreenLock', 'hideFromCapture'].filter((k) => k in p && p[k] !== before[k]);
    for (const k of weaker) vault.store.log('settings.security', null, `${k}: ${before[k]} → ${p[k]}`);
    const now = saveSettings(p);
    if (['naming', 'namePattern'].some((k) => k in p)) organizer.request();
    return now;
  });
  handle('activity:list', (before) => vault.store.activity({ before: v.optId(before) }));
  handle('activity:verify', () => vault.store.verifyActivity());
  handle('clipboard:write', (text) => clipboard.writeText(v.str(text, cfg.limits.textChars, { multiline: true })));
  const verifyProgram = async () => {
    const r = await checkProgramFiles({ appDir: path.dirname(process.execPath), resourcesDir: process.resourcesPath, version: app.getVersion(), productName: app.getName(), isPackaged: app.isPackaged });
    if (r.status !== 'skipped') prefs.set('programCheck', { version: app.getVersion(), status: r.status });
    if (r.status === 'problems') log(`program files: ${r.status}, ${['changed', 'missing', 'extra'].map((k) => `${k} ${r[k]?.length || 0}`).join(', ')}`);
    return r;
  };
  handle('app:verify', verifyProgram);
  handle('app:openText', async (which) => {
    const name = v.oneOf(which, ['PRIVACY.txt', 'THIRD-PARTY-NOTICES.txt']);
    const file = app.isPackaged ? path.join(process.resourcesPath, name) : path.join(__dirname, '..', '..', name.replace('PRIVACY.txt', 'PRIVACY.md'));
    const err = await shell.openPath(file);
    if (err) throw new Error(t('Windows could not open this file: {reason}', { reason: err }));
  });
  // After an installation or update, and as long as there are problems: check by itself.
  const last = prefs.get('programCheck');
  if (last?.version !== app.getVersion() || last.status !== 'ok') verifyProgram().catch((e) => log(`program check: ${e.message}`));
}

module.exports = { registerIpc };
