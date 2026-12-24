'use strict';
// All cryptography in one place. Only well-known primitives from Node's crypto module:
//   scrypt        master password → key-encryption key (memory-hard, slows down guessing)
//   HKDF-SHA256   one master key → independent keys per purpose
//   AES-256-GCM   authenticated encryption of keys and files
//
// File format (.dbx), all integers big-endian:
//   header  magic "DBX1" | chunkBytes u32 | fileId 16 | keyNonce 12 | wrappedKey 32 | keyTag 16
//   chunks  ciphertext (≤ chunkBytes) | tag 16   … repeated
// Each file has its own random key, so the counter nonce (index u64 | 000 | last-flag u8) never
// repeats under one key. Every chunk authenticates the header, its position and whether it is
// the last one: reordering, truncating, extending or swapping files is detected.
const crypto = require('crypto');
const fs = require('fs');
const { rename } = require('./patient');
const cfg = require('./config');

const MAGIC = Buffer.from('DBX1');
const HEADER = 4 + 4 + 16 + 12 + 32 + 16;
const TAG = 16;
const MAX_CHUNK = 16 * 1024 * 1024;

class CryptoError extends Error {}

const randomKey = () => crypto.randomBytes(32);
const wipe = (...bufs) => bufs.forEach((b) => Buffer.isBuffer(b) && b.fill(0));

function seal(key, plain, aad) {
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG });
  c.setAAD(Buffer.from(aad));
  return Buffer.concat([nonce, c.update(plain), c.final(), c.getAuthTag()]);
}

function open(key, box, aad) {
  if (!Buffer.isBuffer(box) || box.length < 12 + TAG) throw new CryptoError('damaged data');
  const d = crypto.createDecipheriv('aes-256-gcm', key, box.subarray(0, 12), { authTagLength: TAG });
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(box.subarray(box.length - TAG));
  try {
    return Buffer.concat([d.update(box.subarray(12, box.length - TAG)), d.final()]);
  } catch {
    throw new CryptoError('wrong key or damaged data');
  }
}

const subkey = (master, salt, purpose) => Buffer.from(crypto.hkdfSync('sha256', master, salt, `docubot/v1/${purpose}`, 32));

/** The KDF cost stored in the vault header is bounded: too low would be weak, too high would hang the PC. */
function checkKdf(k) {
  const { scryptMin: lo, scryptMax: hi } = cfg.crypto;
  for (const f of ['N', 'r', 'p']) if (!Number.isSafeInteger(k?.[f]) || k[f] < lo[f] || k[f] > hi[f]) throw new CryptoError('vault header: bad key-derivation settings');
  if ((k.N & (k.N - 1)) !== 0) throw new CryptoError('vault header: bad key-derivation settings');
  return { N: k.N, r: k.r, p: k.p };
}

function passwordKey(password, salt, kdf) {
  const { N, r, p } = checkKdf(kdf);
  return new Promise((resolve, reject) => {
    crypto.scrypt(Buffer.from(password.normalize('NFKC')), salt, 32, { N, r, p, maxmem: 128 * N * r * p + 64 * 1024 * 1024 }, (e, k) => (e ? reject(e) : resolve(k)));
  });
}

// ---------- recovery key: 30 characters = 150 random bits, written without 0/O/1/I ----------
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newRecoveryKey() {
  const s = [...crypto.randomBytes(30)].map((b) => ALPHABET[b & 31]).join('');
  return s.match(/.{5}/g).join('-');
}
function normalizeRecoveryKey(s) {
  const t = String(s).toUpperCase().replace(/[\s-]/g, '');
  return t.length === 30 && [...t].every((c) => ALPHABET.includes(c)) ? t : null;
}

// ---------- files ----------
function chunkNonce(index, last) {
  const n = Buffer.alloc(12);
  n.writeBigUInt64BE(BigInt(index), 0);
  n[11] = last ? 1 : 0;
  return n;
}

function encryptChunk(key, header, index, last, plain) {
  const c = crypto.createCipheriv('aes-256-gcm', key, chunkNonce(index, last), { authTagLength: TAG });
  c.setAAD(header);
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}

function newHeader(filesKey) {
  const fileId = crypto.randomBytes(16);
  const key = randomKey();
  const head = Buffer.alloc(8);
  MAGIC.copy(head);
  head.writeUInt32BE(cfg.crypto.chunkBytes, 4);
  return { key, fileId: fileId.toString('hex'), header: Buffer.concat([head, fileId, seal(filesKey, key, Buffer.concat([head, fileId]))]) };
}

async function readFull(fh, buf) {
  let n = 0;
  while (n < buf.length) {
    const { bytesRead } = await fh.read(buf, n, buf.length - n, null);
    if (!bytesRead) break;
    n += bytesRead;
  }
  return n;
}

/**
 * Encrypts a file (path) or bytes (Buffer) into `dest`. Plaintext never touches the disk.
 * The result appears under its final name only when complete and flushed.
 */
async function encryptTo(filesKey, source, dest, { maxBytes = Infinity } = {}) {
  const { key, fileId, header } = newHeader(filesKey);
  const hash = crypto.createHash('sha256');
  const tmp = `${dest}.part`;
  const size = cfg.crypto.chunkBytes;
  let input = null;
  const out = await fs.promises.open(tmp, 'wx', 0o600);
  let total = 0;
  try {
    let next;
    if (Buffer.isBuffer(source)) {
      let pos = 0;
      next = async () => source.subarray(pos, (pos += size));
    } else {
      input = await fs.promises.open(source, 'r');
      next = async () => {
        const b = Buffer.allocUnsafe(size);
        return b.subarray(0, await readFull(input, b));
      };
    }
    await out.write(header);
    let cur = await next();
    for (let i = 0; ; i++) {
      const after = cur.length === size ? await next() : Buffer.alloc(0);
      const last = after.length === 0;
      total += cur.length;
      if (total > maxBytes) throw new CryptoError('file is too large');
      hash.update(cur);
      await out.write(encryptChunk(key, header, i, last, cur));
      if (last) break;
      cur = after;
    }
    await out.sync();
    await out.close();
    await rename(tmp, dest);
  } catch (e) {
    await out.close().catch(() => {});
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw e;
  } finally {
    await input?.close().catch(() => {});
    wipe(key);
  }
  return { fileId, size: total, sha256: hash.digest('hex') };
}

/** Yields the decrypted chunks of a file. Throws if anything was modified, cut off or added. */
async function* decryptChunks(filesKey, file) {
  const fh = await fs.promises.open(file, 'r');
  let key = null;
  try {
    const header = Buffer.alloc(HEADER);
    if ((await readFull(fh, header)) !== HEADER || !header.subarray(0, 4).equals(MAGIC)) throw new CryptoError('not a BoniDMS file');
    const size = header.readUInt32BE(4);
    if (size < 4096 || size > MAX_CHUNK) throw new CryptoError('damaged file header');
    key = open(filesKey, header.subarray(24), header.subarray(0, 24));
    let left = (await fh.stat()).size - HEADER;
    if (left < TAG) throw new CryptoError('file is cut off');
    for (let i = 0; left > 0; i++) {
      const want = Math.min(left, size + TAG);
      const box = Buffer.allocUnsafe(want);
      if ((await readFull(fh, box)) !== want || want < TAG) throw new CryptoError('file is cut off');
      left -= want;
      const d = crypto.createDecipheriv('aes-256-gcm', key, chunkNonce(i, left === 0), { authTagLength: TAG });
      d.setAAD(header);
      d.setAuthTag(box.subarray(want - TAG));
      let plain;
      try {
        plain = Buffer.concat([d.update(box.subarray(0, want - TAG)), d.final()]);
      } catch {
        throw new CryptoError('file was modified or is damaged');
      }
      yield plain;
    }
  } finally {
    wipe(key);
    await fh.close();
  }
}

async function decryptToBuffer(filesKey, file) {
  const parts = [];
  for await (const c of decryptChunks(filesKey, file)) parts.push(c);
  return Buffer.concat(parts);
}

async function decryptToFile(filesKey, file, dest) {
  const out = await fs.promises.open(dest, 'wx', 0o600);
  try {
    for await (const c of decryptChunks(filesKey, file)) await out.write(c);
    await out.close();
  } catch (e) {
    await out.close().catch(() => {});
    await fs.promises.rm(dest, { force: true });
    throw e;
  }
}

async function hashDecrypted(filesKey, file) {
  const h = crypto.createHash('sha256');
  for await (const c of decryptChunks(filesKey, file)) h.update(c);
  return h.digest('hex');
}

/** Destroys a stored file: its wrapped key is overwritten first, then the file is deleted. */
async function shred(file) {
  try {
    const fh = await fs.promises.open(file, 'r+');
    try {
      await fh.write(crypto.randomBytes(HEADER), 0, HEADER, 0);
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch (e) {
    if (e.code === 'ENOENT') return;
  }
  await fs.promises.rm(file, { force: true });
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');

module.exports = {
  CryptoError, randomKey, wipe, seal, open, subkey, checkKdf, passwordKey, newRecoveryKey, normalizeRecoveryKey,
  encryptTo, decryptChunks, decryptToBuffer, decryptToFile, hashDecrypted, shred, hmac, HEADER, TAG,
};
