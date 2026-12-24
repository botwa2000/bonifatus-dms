'use strict';
// Windows Hello (fingerprint, face or PIN) through a small helper program, native/hello/BoniDMSHello.cs.
// The helper asks Windows to sign a challenge with a key that lives in this PC's TPM. Windows signs
// only after it has checked the person, and the same challenge always gives the same signature, so
// the signature can unwrap the vault key (see Vault#unlockWithHello).
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { app } = require('electron');
const cfg = require('./config');
const { VaultError } = require('./vault');

const helperPath = () => (app.isPackaged ? path.join(process.resourcesPath, cfg.hello.helper) : path.join(__dirname, '..', '..', 'native', 'hello', 'build', cfg.hello.helper));

// The tests have no fingerprint reader. DOCUBOT_TEST_HELLO answers like Windows Hello would, in
// development only: "1" = the person confirms, "cancel" = they cancel, "gone" = Windows lost the key,
// "off" = no Windows Hello.
const testMode = () => (!app.isPackaged && process.env.DOCUBOT_TEST_HELLO) || null;
function testAnswer(args, input) {
  const mode = testMode();
  if (args[0] === 'status') return mode === 'off' ? 'unavailable test' : 'available';
  if (mode === 'cancel' && args[0] !== 'delete') return 'cancelled';
  if (mode === 'gone' && args[0] === 'sign') return 'missing';
  if (args[0] === 'sign') return `ok ${crypto.createHmac('sha512', 'docubot-test-hello').update(`${args[1]}|${input}`).digest('base64')}`;
  return 'ok';
}

function run(args, input) {
  if (testMode()) return Promise.resolve(testAnswer(args, input));
  return new Promise((ok, fail) => {
    const child = execFile(helperPath(), args, { timeout: args[0] === 'status' ? cfg.hello.statusTimeoutMs : cfg.hello.timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 }, (err, out) => {
      const line = String(out || '').trim();
      if (line) ok(line);
      else fail(new VaultError('hello', `Windows Hello did not answer (${err?.code || err?.message || 'no reply'}).`));
    });
    child.stdin.end(input === undefined ? '' : `${input}\n`);
  });
}

function check(answer) {
  if (answer === 'ok' || answer.startsWith('ok ')) return answer.slice(3);
  if (answer === 'cancelled') throw new VaultError('cancelled', 'Windows Hello was cancelled.');
  if (answer === 'missing') throw new VaultError('hellogone', 'Windows no longer has the fingerprint key of BoniDMS.');
  throw new VaultError('hello', `Windows Hello did not work (${answer.replace(/^error /, '')}).`);
}

let available = false;
/** True when this PC has Windows Hello set up. Asked again until it is: it may be set up while BoniDMS runs. */
async function isAvailable() {
  if (process.platform !== 'win32') return false;
  if (!available) available = await run(['status']).then((a) => a === 'available', () => false);
  return available;
}

/** A new name each time: the old key keeps working until the new one is confirmed and saved. */
const keyName = (vaultId) => `${cfg.hello.keyPrefix}${vaultId}-${crypto.randomBytes(4).toString('hex')}`;

module.exports = {
  isAvailable,
  keyName,
  /** Creates the TPM key; Windows asks for fingerprint, face or PIN. */
  create: async (name) => void check(await run(['create', name])),
  /** Signs `challenge` (a Buffer); Windows asks for fingerprint, face or PIN. */
  sign: async (name, challenge) => Buffer.from(check(await run(['sign', name], challenge.toString('base64'))), 'base64'),
  remove: (name) => run(['delete', name]).catch(() => {}),
};
