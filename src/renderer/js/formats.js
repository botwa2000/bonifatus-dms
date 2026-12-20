// Text out of non-PDF formats. Runs only inside the sandboxed processor.

/** Reads a ZIP container (docx, xlsx, pptx, odf). Only the wanted entries are unpacked, within limits. */
export async function unzip(bytes, want, { maxEntries, maxBytes }) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a valid document');
  const count = dv.getUint16(eocd + 10, true);
  if (count > maxEntries) throw new Error('too many parts');
  let p = dv.getUint32(eocd + 16, true);
  let budget = maxBytes;
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('damaged document');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const [nl, xl, cl] = [28, 30, 32].map((o) => dv.getUint16(p + o, true));
    const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (!want(name)) continue;
    if (local + 30 > bytes.length) throw new Error('damaged document');
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + csize);
    let data = raw;
    if (method === 8) {
      const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const parts = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        budget -= value.length;
        if (budget < 0) {
          await reader.cancel();
          throw new Error('document unpacks to too much data'); // zip bomb
        }
        parts.push(value);
      }
      data = new Uint8Array(await new Blob(parts).arrayBuffer());
    } else if (method !== 0) continue;
    out.set(name, new TextDecoder().decode(data));
  }
  return out;
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (s) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (_, x, d, n) => {
  if (n) return entities[n.toLowerCase()];
  const c = x ? parseInt(x, 16) : Number(d);
  return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : '';
});
const strip = (xml, breaks) => decodeXml(xml.replace(breaks, '\n').replace(/<(?:w:tab|text:tab)[^>]*>/g, '\t').replace(/<text:s[^>]*>/g, ' ').replace(/<[^>]*>/g, ''));
const byNumber = (a, b) => Number(/(\d+)\.xml$/.exec(a)?.[1]) - Number(/(\d+)\.xml$/.exec(b)?.[1]);

export async function officeText(bytes, ext, limits) {
  if (ext === 'docx') {
    const z = await unzip(bytes, (n) => /^word\/(document|header\d*|footer\d*|footnotes)\.xml$/.test(n), limits);
    const names = [...z.keys()].sort((a, b) => Number(/header/.test(b)) - Number(/header/.test(a)) || Number(/document/.test(b)) - Number(/document/.test(a)));
    return names.map((n) => strip(z.get(n), /<\/w:p>|<w:br[^>]*>/g)).join('\n');
  }
  if (ext === 'pptx') {
    const z = await unzip(bytes, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n), limits);
    return [...z.keys()].sort(byNumber).map((n) => strip(z.get(n), /<\/a:p>/g)).join('\n\f');
  }
  if (ext === 'xlsx') {
    const z = await unzip(bytes, (n) => /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(n), limits);
    const shared = [...(z.get('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => strip(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, ''), /$^/g));
    return [...z.keys()].filter((n) => /sheet\d+\.xml$/.test(n)).sort(byNumber).map((n) => [...z.get(n).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attr, body]) => {
      const val = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      if (/t="s"/.test(attr)) return shared[Number(val)] ?? '';
      return val !== undefined ? decodeXml(val) : strip(body, /$^/g);
    }).join('\t')).join('\n')).join('\n\f');
  }
  const z = await unzip(bytes, (n) => n === 'content.xml', limits);
  return strip(z.get('content.xml') || '', /<\/(?:text:p|text:h|table:table-row)>/g);
}

export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Readable text of an HTML page. DOMParser documents are inert: nothing loads or runs. */
export function htmlText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,template,iframe,object,svg').forEach((e) => e.remove());
  doc.querySelectorAll('br,p,div,tr,li,h1,h2,h3,h4,h5,h6,table,section').forEach((e) => e.after('\n'));
  doc.querySelectorAll('td,th').forEach((e) => e.after('\t'));
  return (doc.body?.textContent || '').replace(/[ \u00a0]+/g, ' ').replace(/[ \t]*\n\s*\n\s*/g, '\n\n').trim();
}

export function rtfText(rtf) {
  let depth = 0;
  let skipFrom = 0;
  let out = '';
  const re = /\\([a-z]{1,32})(-?\d{1,10})? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n]+)/gi;
  const cp = new TextDecoder('windows-1252');
  let unicodeSkip = 0;
  for (const m of rtf.matchAll(re)) {
    const [, word, arg, hex, sym, brace, text] = m;
    if (brace === '{') depth++;
    else if (brace === '}') {
      if (skipFrom === depth) skipFrom = 0;
      depth--;
    } else if (skipFrom) continue;
    else if (word) {
      if (['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'themedata', 'datastore', 'generator'].includes(word)) skipFrom = depth;
      else if (word === 'par' || word === 'line' || word === 'row') out += '\n';
      else if (word === 'tab' || word === 'cell') out += '\t';
      else if (word === 'u') {
        out += String.fromCharCode(Number(arg) & 0xffff);
        unicodeSkip = 1;
      }
    } else if (hex) {
      if (unicodeSkip) unicodeSkip = 0;
      else out += cp.decode(new Uint8Array([parseInt(hex, 16)]));
    } else if (sym === '*') skipFrom = depth;
    else if (sym) out += sym === '~' ? ' ' : '\\{}'.includes(sym) ? sym : '';
    else if (text) {
      out += unicodeSkip ? text.slice(1) : text;
      unicodeSkip = 0;
    }
  }
  return out;
}
