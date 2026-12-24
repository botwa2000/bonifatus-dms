'use strict';
// Virus scanners, the search index and sync programs hold a new file for a moment: try again a few times.
const fs = require('fs');
const cfg = require('./config');

const { busyTries, busyWaitMs } = cfg.folder;
const isBusy = (e) => ['EPERM', 'EBUSY', 'EACCES'].includes(e.code);

async function patiently(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= busyTries || !isBusy(e)) throw e;
      await new Promise((r) => setTimeout(r, busyWaitMs));
    }
  }
}
/** The same for the few small files that must be on disk before the next step. */
function patientlySync(fn) {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (i >= busyTries || !isBusy(e)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, busyWaitMs);
    }
  }
}
const rename = (a, b) => patiently(() => fs.promises.rename(a, b));
const remove = (f) => patiently(() => fs.promises.rm(f, { force: true }));
const renameSync = (a, b) => patientlySync(() => fs.renameSync(a, b));

module.exports = { patiently, patientlySync, rename, remove, renameSync };
