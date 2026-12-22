'use strict';
// "No protection": BoniDMS opens by itself for this Windows account. Windows (DPAPI, through
// Electron's safeStorage) encrypts the vault key for the signed-in person, so another Windows
// account, another PC or a stolen disk still can't open the vault. The result stays in prefs on
// this PC and never goes into the vault or a backup.
const { safeStorage } = require('electron');
const { VaultError } = require('./vault');

const isAvailable = () => safeStorage.isEncryptionAvailable();

function keep(id, master) {
  if (!isAvailable()) throw new VaultError('account', 'Windows cannot protect the key on this PC. Please choose a password.');
  return { id, key: safeStorage.encryptString(JSON.stringify([id, master.toString('base64')])).toString('base64') };
}
function open(slot, id) {
  try {
    const [forId, key] = JSON.parse(safeStorage.decryptString(Buffer.from(slot.key, 'base64')));
    const master = Buffer.from(key, 'base64');
    if (forId === id && master.length === 32) return master;
  } catch {
    /* another Windows account or PC */
  }
  throw new VaultError('account', 'Windows no longer opens this vault by itself. Use your recovery key.');
}

module.exports = { isAvailable, keep, open };
