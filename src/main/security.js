'use strict';
// Central security policy for BoniDMS. See SECURITY.md for the threat model.
// Same design as Photobot and pdfBot: everything is refused unless it is listed here.
const path = require('path');
const cfg = require('./config');
const { patternProblem } = require('./naming');
const { SORTS, NAMED } = require('./db');

const APP_ORIGIN = 'app://docubot';
const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const PROCESSOR_PAGE = 'processor.html';

const policy = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join('; ');
const BASE_CSP = {
  'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self' 'unsafe-inline'", 'img-src': "'self' dv:", 'media-src': "'none'", 'font-src': "'self'",
  'connect-src': "'none'", 'object-src': "'none'", 'frame-src': "'none'", 'worker-src': "'none'", 'base-uri': "'none'", 'form-action': "'none'", 'frame-ancestors': "'none'",
};
const CSP = policy(BASE_CSP);
/** The processor may load BoniDMS's own libraries, fonts and workers, but has no dv: access. */
const PROCESSOR_CSP = policy({
  ...BASE_CSP, 'script-src': "'self' 'wasm-unsafe-eval'", 'img-src': "'self' blob: data:", 'font-src': "'self' blob: data:", 'connect-src': "'self' data:", 'worker-src': "'self'",
});

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

/** IPC may only come from the top frame of exactly the expected window. */
function isTrustedFrame(frame, contents) {
  return !!frame && frame.origin === APP_ORIGIN && !frame.parent && !!contents && !contents.isDestroyed() && contents.mainFrame === frame;
}

// ---------- input validation for IPC ----------
class ValidationError extends Error {}
const fail = (msg) => {
  throw new ValidationError(msg);
};
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

const v = {
  id(x) {
    if (!Number.isSafeInteger(x) || x < 1) fail('bad id');
    return x;
  },
  optId: (x) => (x === null || x === undefined ? null : v.id(x)),
  ids(x, max = cfg.limits.bulk) {
    if (!Array.isArray(x) || x.length > max) fail('bad id list');
    return [...new Set(x.map(v.id))];
  },
  int(x, lo, hi) {
    if (!Number.isSafeInteger(x) || x < lo || x > hi) fail('bad number');
    return x;
  },
  bool(x) {
    if (typeof x !== 'boolean') fail('bad boolean');
    return x;
  },
  str(x, max = 200, { allowEmpty = false, multiline = false } = {}) {
    if (typeof x !== 'string') fail('bad text');
    if ((multiline ? /[\0\x01\x02]/ : /[\0-\x1f\x7f]/).test(x)) fail('text contains control characters');
    const s = x.trim();
    if (s.length > max) fail('text is too long');
    if (!s && !allowEmpty) fail('text is empty');
    return s;
  },
  optStr: (x, max = 200) => (x === null || x === undefined || x === '' ? null : v.str(x, max)),
  oneOf(x, values) {
    if (!values.includes(x)) fail('bad value');
    return x;
  },
  date(x) {
    if (x === '' || x === null || x === undefined) return null;
    const t = typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? new Date(`${x}T00:00:00Z`) : null;
    if (!t || Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== x) fail('bad date');
    return x;
  },
  list(a, fn, max = 100) {
    if (a === undefined || a === null) return [];
    if (!Array.isArray(a) || a.length > max) fail('bad list');
    return a.map(fn);
  },
  kind: (x) => v.oneOf(x, NAMED),
  password(x) {
    if (typeof x !== 'string' || !x.length || x.length > cfg.crypto.passwordMaxLength) fail('bad password');
    return x;
  },
  /** A document filter coming from the window. Unknown keys are dropped. */
  filter(f) {
    if (f === undefined || f === null) return {};
    if (!isObj(f)) fail('bad filter');
    return {
      text: f.text ? v.str(f.text, 500) : '',
      types: v.list(f.types, v.id), allTypes: f.allTypes === true, correspondents: v.list(f.correspondents, v.id), tags: v.list(f.tags, v.id),
      folderId: v.optId(f.folderId),
      from: v.date(f.from), to: v.date(f.to),
      is: v.list(f.is, (x) => v.oneOf(x, ['inbox', 'favorite', 'due', 'overdue', 'protected', 'untagged', 'unfiled']), 7),
      trash: f.trash === true,
      sort: f.sort === undefined ? undefined : v.oneOf(f.sort, SORTS),
    };
  },
  patch(p) {
    if (!isObj(p)) fail('bad change');
    const out = {};
    const has = (k) => Object.hasOwn(p, k);
    if (has('title')) out.title = v.str(p.title, 300);
    for (const k of ['type', 'correspondent']) if (has(k)) out[k] = v.optStr(p[k], 120);
    if (has('folderId')) out.folderId = v.optId(p.folderId);
    for (const k of ['docDate', 'dueDate', 'protectedUntil']) if (has(k)) out[k] = v.date(p[k]);
    for (const k of ['dueDone', 'inbox', 'fav']) if (has(k)) out[k] = v.bool(p[k]);
    if (has('amount')) out.amount = p.amount === null ? null : v.int(p.amount, -1e13, 1e13);
    if (has('currency')) out.currency = p.currency === null ? null : v.oneOf(p.currency, cfg.choices.currency);
    if (has('ref')) out.ref = v.optStr(p.ref, 120);
    if (has('iban')) out.iban = v.optStr(p.iban, 42);
    if (has('notes')) out.notes = v.str(p.notes, cfg.limits.textFieldChars, { allowEmpty: true, multiline: true });
    for (const k of ['addTags', 'removeTags']) if (has(k)) out[k] = v.list(p[k], (t) => v.str(t, 60));
    for (const k of ['addTypes', 'removeTypes']) if (has(k)) out[k] = v.list(p[k], (x) => v.str(x, 120), 20);
    if (has('fields')) {
      if (!isObj(p.fields) || Object.keys(p.fields).length > 50) fail('bad fields');
      out.fields = Object.fromEntries(Object.entries(p.fields).map(([k, val]) => [v.str(k, 60), v.optStr(val, 1000)]));
    }
    return out;
  },
  rule(r) {
    if (!isObj(r) || !isObj(r.then)) fail('bad rule');
    const then = { type: v.optStr(r.then.type, 120), types: v.list(r.then.types, (x) => v.str(x, 120), 20), correspondent: v.optStr(r.then.correspondent, 120), folderId: v.optId(r.then.folderId), tags: v.list(r.then.tags, (t) => v.str(t, 60), 20), file: r.then.file === true };
    const when = v.list(r.when, (c) => {
      if (!isObj(c)) fail('bad condition');
      return { field: v.oneOf(c.field, ['text', 'title', 'correspondent', 'type']), op: v.oneOf(c.op, ['contains', 'not']), value: v.str(c.value, 200) };
    }, 20);
    if (!when.length) fail('a rule needs a condition');
    return { id: v.optId(r.id), name: v.str(r.name, 80), enabled: v.bool(r.enabled), all: v.bool(r.all), when, then };
  },
  /**
   * File and folder paths from drag & drop. Must be absolute local paths. Network paths
   * (\\server\share) are refused: a crafted one could make Windows send the user's NTLM
   * credentials to another machine. Mapped drive letters and the system picker still work.
   */
  paths(x) {
    if (!Array.isArray(x) || !x.length || x.length > 1000) fail('bad paths');
    return x.map((p) => {
      if (typeof p !== 'string' || !p || p.length > 2048 || p.includes('\0')) fail('bad path');
      if (isUncPath(p)) fail('network paths must be chosen with the file picker');
      if (!path.isAbsolute(p)) fail('path must be absolute');
      return path.resolve(p);
    });
  },
  namePattern(x) {
    const s = v.str(x, 120);
    const problem = patternProblem(s);
    return problem ? fail(problem.replace(/\.$/, '')) : s;
  },
  code: (x) => (typeof x === 'string' && new RegExp(`^[A-Z0-9]{${cfg.folder.codeLength}}$`).test(x.trim().toUpperCase()) ? x.trim().toUpperCase() : fail('a code has exactly 3 letters or digits')),
  settingsPatch(p) {
    if (!isObj(p)) fail('bad settings');
    const { choices } = cfg;
    const rules = {
      theme: (x) => v.oneOf(x, ['system', 'light', 'dark']),
      autoLockMinutes: (x) => v.oneOf(x, choices.autoLockMinutes),
      lockOnScreenLock: v.bool, hideFromCapture: v.bool, ocr: v.bool, dayFirst: v.bool, autoFill: v.bool,
      ocrLangs: (x) => {
        const l = v.list(x, (i) => v.oneOf(i, choices.ocrLangs.map((c) => c.id)), 4);
        return l.length ? l : fail('choose at least one language');
      },
      currency: (x) => v.oneOf(x, choices.currency),
      backupEveryDays: (x) => v.oneOf(x, choices.backupEveryDays),
      backupKeep: (x) => v.oneOf(x, choices.backupKeep),
      exportPattern: (x) => v.str(x, 120),
      importMode: (x) => v.oneOf(x, ['copy', 'move']),
      naming: (x) => v.oneOf(x, ['original', 'pattern']),
      namePattern: v.namePattern,
      layout: (x) => v.oneOf(x, ['list', 'small', 'medium']),
      sort: (x) => v.oneOf(x, SORTS),
    };
    const out = {};
    for (const [k, fn] of Object.entries(rules)) if (Object.hasOwn(p, k)) out[k] = fn(p[k]);
    return out;
  },
};

/** Is `child` the folder `parent` itself or somewhere below it? */
function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return !rel || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
const isUncPath = (p) => /^[\\/]{2}/.test(p);

/** A file name that is safe on Windows: no path parts, reserved names or trailing dots. */
function safeFileName(name, max = 120) {
  let s = String(name).normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.slice(0, max).replace(/[. ]+$/, '').replace(/^[. ]+/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) s = `_${s}`;
  return s || 'Document';
}

/** Like safeFileName, but the result always ends in exactly this extension, however long the name is. */
function safeDocName(name, ext, max = 200) {
  const base = path.basename(String(name).replace(/[\\/]/g, ' '));
  const stem = base.toLowerCase().endsWith(`.${ext}`) ? base.slice(0, -ext.length - 1) : base;
  return `${safeFileName(stem, max - ext.length - 1)}.${ext}`;
}

/** For the unencrypted log file: error texts quote paths and titles, which must not end up there. */
const redact = (m) => String(m).replace(/'[^'\n]*'|"[^"\n]*"|“[^”\n]*”/g, "'…'");

/** Lower-case extension if BoniDMS stores this kind of file (no programs or scripts), else null. */
function allowedExt(name) {
  const ext = path.extname(String(name)).slice(1).toLowerCase();
  return Object.hasOwn(cfg.fileTypes, ext) ? ext : null;
}

/** Blocks navigation, pop-ups, webviews, for every window the app ever creates. */
function hardenApp(app) {
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (e) => e.preventDefault());
    contents.on('will-frame-navigate', (e) => e.preventDefault());
    contents.on('will-redirect', (e) => e.preventDefault());
    contents.on('will-attach-webview', (e) => e.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

/** Locks a session: no permissions, no downloads, and only the given URL schemes. Nothing can reach a network. */
function hardenSession(ses, schemes) {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler?.((_req, callback) => callback({}));
  ses.on('will-download', (e) => e.preventDefault());
  ses.setSpellCheckerEnabled?.(false); // would download dictionaries
  const ok = new Set(schemes);
  ses.webRequest.onBeforeRequest((details, callback) => {
    let scheme = '';
    try {
      scheme = new URL(details.url).protocol;
    } catch {
      /* invalid */
    }
    callback({ cancel: !ok.has(scheme) });
  });
  // Second line of defence: even an unfiltered request would go to a proxy that does not exist.
  ses.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' }).catch(() => {});
}

/** Resolves an app://docubot/… URL to a file inside the renderer folder, or null. */
function resolveAppFile(urlStr) {
  let u;
  let rel;
  try {
    u = new URL(urlStr);
    rel = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (u.host !== 'docubot') return null;
  if (rel.includes('\0') || rel.includes('\\') || rel.includes(':') || rel.split('/').includes('..')) return null;
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.resolve(RENDERER_DIR, `.${rel}`);
  return full !== RENDERER_DIR && isInside(full, RENDERER_DIR) ? full : null;
}

module.exports = {
  APP_ORIGIN, RENDERER_DIR, PROCESSOR_PAGE, CSP, PROCESSOR_CSP, SECURITY_HEADERS, isTrustedFrame, v, ValidationError, isUncPath, isInside,
  safeFileName, safeDocName, redact, allowedExt, hardenApp, hardenSession, resolveAppFile,
};
