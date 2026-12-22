// The document processor. Every stored file is opened here and only here: a hidden window in
// Chromium's sandbox, without Node.js, network, vault access or any way to reach the interface.
// It receives the bytes of one document and returns plain results, which the main process
// validates (src/main/processor.js).
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { officeText, decodeText, htmlText, rtfText } from './formats.js';
import { extract } from './extract.js';

const V = (p) => new URL(`../vendor/${p}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = V('pdfjs/pdf.worker.min.mjs');

class Problem extends Error {} // message may be shown to the person

const newCanvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};
async function jpeg(canvas, quality) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
  canvas.width = 0;
  if (!blob) throw new Problem('This page could not be drawn.');
  return new Uint8Array(await blob.arrayBuffer());
}
const white = (c) => {
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  return x;
};
/** Canvas size for a page at a given width, within the pixel limit. */
const fit = (w, h, width, limit) => {
  let s = width / w;
  if (w * h * s * s > limit) s = Math.sqrt(limit / (w * h));
  return s;
};

// ---------- one interface for all formats: { count, size(i), draw(i, width), text(i), words(i) } ----------
async function openPdf(bytes, lim) {
  const task = pdfjs.getDocument({
    data: bytes, isEvalSupported: false, enableXfa: false, verbosity: 0, stopAtErrors: false,
    cMapUrl: V('pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: V('pdfjs/standard_fonts/'), wasmUrl: V('pdfjs/wasm/'), iccUrl: V('pdfjs/iccs/'),
    maxImageSize: lim.imagePixels,
  });
  let pdf;
  try {
    pdf = await task.promise;
  } catch (e) {
    task.destroy();
    if (e?.name === 'PasswordException') throw new Problem('This PDF is protected with a password, so it has no preview and its text cannot be searched.');
    throw new Problem('This PDF is damaged and cannot be shown.');
  }
  const page = (i) => pdf.getPage(i + 1);
  return {
    count: Math.min(pdf.numPages, lim.pages),
    async size(i) {
      const v = (await page(i)).getViewport({ scale: 1 });
      return { w: v.width, h: v.height };
    },
    async draw(i, width) {
      const p = await page(i);
      const base = p.getViewport({ scale: 1 });
      const viewport = p.getViewport({ scale: fit(base.width, base.height, width, lim.pagePixels) });
      const canvas = newCanvas(viewport.width, viewport.height);
      await p.render({ canvas, viewport, background: '#fff', annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
      p.cleanup();
      return canvas;
    },
    async text(i) {
      const { items } = await (await page(i)).getTextContent();
      let out = '';
      let y = null;
      for (const it of items) {
        const ny = it.transform?.[5];
        if (y !== null && Math.abs(ny - y) > 2 && !out.endsWith('\n')) out += '\n';
        out += it.str + (it.hasEOL ? '\n' : '');
        if (it.str) y = it.hasEOL ? null : ny;
      }
      return out;
    },
    async words(i) {
      const p = await page(i);
      const vp = p.getViewport({ scale: 1 });
      const { items } = await p.getTextContent();
      const out = [];
      for (const it of items) {
        if (!it.str?.trim() || out.length >= 5000) continue;
        const t = pdfjs.Util.transform(vp.transform, it.transform);
        const size = Math.hypot(t[2], t[3]);
        if (Math.abs(t[1]) > 0.01 || !size) continue; // rotated text is not selectable
        out.push({ s: it.str.slice(0, 1000), x: t[4] / vp.width, y: (t[5] - size * 0.85) / vp.height, w: it.width / vp.width, h: size / vp.height });
      }
      return out;
    },
    close: () => task.destroy(),
  };
}

async function openImage(bytes, mime, lim) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const img = new Image();
  try {
    await new Promise((ok, bad) => {
      img.onload = ok;
      img.onerror = () => bad(new Problem('This picture is damaged and cannot be shown.'));
      img.src = url;
    });
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  const [w, h] = [img.naturalWidth, img.naturalHeight];
  if (!w || !h || w * h > lim.imagePixels) {
    URL.revokeObjectURL(url);
    throw new Problem('This picture is too large to be shown.');
  }
  return {
    count: 1,
    size: async () => ({ w, h }),
    async draw(_i, width) {
      const s = fit(w, h, width, lim.pagePixels);
      const c = newCanvas(w * s, h * s);
      const x = white(c);
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, 0, 0, c.width, c.height);
      return c;
    },
    text: async () => '',
    words: async () => [],
    scan: true,
    close: () => URL.revokeObjectURL(url),
  };
}

const script = (src) => new Promise((ok, bad) => {
  const s = document.createElement('script');
  s.src = src;
  s.onload = ok;
  s.onerror = () => bad(new Error(`could not load ${src}`));
  document.head.append(s);
});

async function openTiff(bytes, lim) {
  if (!window.UTIF) {
    await script(V('utif/pako.min.js'));
    await script(V('utif/UTIF.js'));
  }
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let ifds;
  try {
    ifds = window.UTIF.decode(buf).filter((d) => d.t256 && d.t257).slice(0, lim.pages);
  } catch {
    ifds = [];
  }
  if (!ifds.length) throw new Problem('This TIFF is damaged and cannot be shown.');
  const dims = ifds.map((d) => ({ w: d.t256[0], h: d.t257[0] }));
  if (dims.some((d) => !(d.w > 0 && d.h > 0 && d.w * d.h <= lim.imagePixels))) throw new Problem('This picture is too large to be shown.');
  return {
    count: ifds.length,
    size: async (i) => dims[i],
    async draw(i, width) {
      const { w, h } = dims[i];
      window.UTIF.decodeImage(buf, ifds[i]);
      const rgba = window.UTIF.toRGBA8(ifds[i]);
      delete ifds[i].data;
      const full = newCanvas(w, h);
      full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h), 0, 0);
      const s = fit(w, h, width, lim.pagePixels);
      const c = newCanvas(w * s, h * s);
      white(c).drawImage(full, 0, 0, c.width, c.height);
      full.width = 0;
      return c;
    },
    text: async () => '',
    words: async () => [],
    scan: true,
    close() {},
  };
}

/** Text formats are shown as plain pages: layout of the original program is not imitated. */
function openText(full, lim) {
  const [W, H, M, SIZE, LINE] = [794, 1123, 64, 14, 20];
  const FONT = `${SIZE}px "Segoe UI", Arial, sans-serif`;
  const perPage = Math.floor((H - 2 * M) / LINE);
  const x = newCanvas(1, 1).getContext('2d');
  x.font = FONT;
  const lines = [];
  const max = lim.textPreviewPages * perPage;
  outer: for (const sheet of full.split('\f')) {
    while (lines.length % perPage) lines.push('');
    for (const raw of sheet.replace(/\r\n?/g, '\n').split('\n')) {
      let rest = raw.replace(/\t/g, '    ').slice(0, 20000);
      do {
        if (lines.length >= max) break outer;
        let cut = rest.length;
        if (x.measureText(rest.slice(0, 400)).width > W - 2 * M || rest.length > 400) {
          let lo = 1;
          let hi = Math.min(rest.length, 400);
          while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (x.measureText(rest.slice(0, mid)).width <= W - 2 * M) lo = mid;
            else hi = mid - 1;
          }
          const sp = rest.lastIndexOf(' ', lo);
          cut = sp > 0 ? sp + 1 : lo;
        }
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      } while (rest);
    }
  }
  const pageLines = (i) => lines.slice(i * perPage, (i + 1) * perPage);
  return {
    count: Math.max(1, Math.ceil(lines.length / perPage)),
    size: async () => ({ w: W, h: H }),
    async draw(i, width) {
      const s = fit(W, H, width, lim.pagePixels);
      const c = newCanvas(W * s, H * s);
      const g = white(c);
      g.scale(s, s);
      g.fillStyle = '#1B1F24';
      g.font = FONT;
      pageLines(i).forEach((l, n) => g.fillText(l, M, M + (n + 0.8) * LINE));
      return c;
    },
    text: async (i) => (i === 0 ? full : ''), // complete, also beyond the previewed pages
    async words(i) {
      x.font = FONT;
      return pageLines(i).map((s, n) => ({ s, x: M / W, y: (M + n * LINE) / H, w: x.measureText(s).width / W, h: LINE / H })).filter((l) => l.s.trim());
    },
    close() {},
  };
}

async function openMail(bytes, lim) {
  const { default: PostalMime } = await import('../vendor/postal-mime/postal-mime.js');
  let mail;
  try {
    mail = await PostalMime.parse(bytes, { maxNestingDepth: 32 });
  } catch {
    throw new Problem('This e-mail is damaged and cannot be shown.');
  }
  const who = (a) => (a ? [a.name, a.address && `<${a.address}>`].filter(Boolean).join(' ') : '');
  const body = mail.text || (mail.html ? htmlText(mail.html) : '');
  const date = mail.date && !Number.isNaN(Date.parse(mail.date)) ? new Date(mail.date) : null;
  const files = (mail.attachments || []).filter((a) => a.filename && a.content && !a.related);
  const head = [['From', who(mail.from)], ['To', (mail.to || []).map(who).join(', ')], ['Date', date ? date.toLocaleString() : ''], ['Subject', mail.subject || ''], ['Attachments', files.map((f) => f.filename).join(', ')]];
  const doc = openText(`${head.filter((h) => h[1]).map((h) => `${h[0]}: ${h[1]}`).join('\n')}\n\n${body}`, lim);
  doc.mail = {
    subject: mail.subject || '',
    sender: mail.from?.name || mail.from?.address || '',
    date: date ? date.toISOString().slice(0, 10) : null,
    attachments: files.slice(0, lim.attachments).map((a) => ({ name: a.filename, bytes: typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content) })),
  };
  return doc;
}

async function openDoc({ bytes, kind, ext, mime, limits: lim }) {
  if (kind === 'pdf') return openPdf(bytes, lim);
  if (kind === 'image') return openImage(bytes, mime, lim);
  if (kind === 'tiff') return openTiff(bytes, lim);
  if (kind === 'mail') return openMail(bytes, lim);
  if (kind === 'office') {
    try {
      return openText(await officeText(bytes, ext, { maxEntries: lim.zipEntries, maxBytes: lim.zipInflatedBytes }), lim);
    } catch (e) {
      throw new Problem('This document could not be read.', { cause: e });
    }
  }
  if (kind === 'rtf') return openText(rtfText(decodeText(bytes)), lim);
  if (kind === 'html') return openText(htmlText(decodeText(bytes)), lim);
  if (kind === 'text') return openText(decodeText(bytes), lim);
  throw new Problem('There is no preview for this kind of file.');
}

// ---------- text recognition ----------
let ocr = null; // { langs, worker }
async function recognize(canvas, langs) {
  const key = langs.join('+');
  if (ocr?.key !== key) {
    await ocr?.worker.terminate();
    const T = (await import('../vendor/tesseract/tesseract.esm.min.js')).default;
    ocr = { key, worker: await T.createWorker(key, 1, { workerPath: V('tesseract/worker.min.js'), corePath: V('tesseract/core/'), langPath: V('tesseract/lang'), workerBlobURL: false, cacheMethod: 'none', gzip: true }) };
  }
  const { data } = await ocr.worker.recognize(canvas);
  return data.text || '';
}

async function analyze(job, progress) {
  const doc = await openDoc(job);
  const { opts, limits: lim } = job;
  try {
    let text = '';
    let read = 0;
    for (let i = 0; i < doc.count && text.length < lim.textChars; i++) {
      let t = await doc.text(i).catch(() => '');
      const bare = t.replace(/\s/g, '').length;
      if (opts.ocr && (doc.scan || job.kind === 'pdf') && bare < opts.ocrMinTextChars && read < opts.ocrMaxPages) {
        const { w, h } = await doc.size(i);
        // PDF pages have a real size (points); pictures are used as they are, small ones enlarged.
        const width = doc.scan ? Math.max(w, Math.min(1800, w * 2)) : (w / 72) * opts.ocrDpi;
        const canvas = await doc.draw(i, width).catch(() => null);
        if (canvas && h) {
          const seen = await recognize(canvas, opts.ocrLangs);
          canvas.width = 0;
          if (seen.trim().length > t.trim().length) t = seen;
          read++;
        }
      }
      text += `${t}\n`;
      progress({ page: i + 1, pages: doc.count });
    }
    text = text.slice(0, lim.textChars);
    const thumb = await jpeg(await doc.draw(0, opts.thumbWidth), 0.82);
    return { pages: doc.count, text, ocr: read > 0, thumb, found: extract(text, opts.extraction, opts), mail: doc.mail || null };
  } finally {
    await doc.close();
  }
}

/** Puts PDFs and pictures together into one new PDF. */
async function combine({ files, limits: lim }) {
  const { PDFDocument } = await import('../vendor/pdf-lib/pdf-lib.esm.min.js');
  const out = await PDFDocument.create();
  for (const f of files) {
    if (f.kind === 'pdf') {
      let src;
      try {
        src = await PDFDocument.load(f.bytes);
      } catch {
        throw new Problem(`“${f.title}” is protected or damaged and cannot be combined.`);
      }
      for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
      continue;
    }
    const doc = await openDoc({ ...f, limits: lim });
    try {
      for (let i = 0; i < doc.count; i++) {
        const { w, h } = await doc.size(i);
        const canvas = await doc.draw(i, Math.min(doc.scan ? w : 1654, 3000));
        const img = await out.embedJpg(await jpeg(canvas, 0.88));
        const [pw, ph] = w > h ? [841.89, 595.28] : [595.28, 841.89]; // A4
        const s = Math.min(pw / w, ph / h);
        out.addPage([pw, ph]).drawImage(img, { x: (pw - w * s) / 2, y: (ph - h * s) / 2, width: w * s, height: h * s });
      }
    } finally {
      await doc.close();
    }
  }
  return { pages: out.getPageCount(), bytes: await out.save() };
}

// ---------- viewer: one open document at a time ----------
let current = null;
const jobs = {
  analyze,
  combine,
  async open(job) {
    await current?.close();
    current = null;
    current = await openDoc(job);
    current.limits = job.limits;
    const sizes = [];
    const first = await current.size(0);
    // Sizes of very long documents are estimated from the first page; pages correct themselves when drawn.
    for (let i = 0; i < current.count; i++) sizes.push(i < 300 ? await current.size(i) : first);
    return { pages: sizes.map(({ w, h }) => [w, h]) };
  },
  async render({ page, width }) {
    if (!current || page >= current.count) throw new Error('no such page');
    return { jpeg: await jpeg(await current.draw(page, width), 0.9) };
  },
  async words({ page }) {
    if (!current || page >= current.count) throw new Error('no such page');
    return { words: await current.words(page) };
  },
  async close() {
    await current?.close();
    current = null;
    return {};
  },
};

window.processor.onJob(async ({ id, name, data }) => {
  try {
    const result = await jobs[name](data, (p) => window.processor.progress(id, p));
    window.processor.done(id, result);
  } catch (e) {
    window.processor.failed(id, { problem: e instanceof Problem ? e.message : null, message: String(e?.cause?.message || e?.message || e).slice(0, 500) });
  }
});
window.processor.ready();
