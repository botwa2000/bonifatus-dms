'use strict';
// Every tunable value lives in src/config/*.json. Selected values can be overridden with
// DOCUBOT_* environment variables (tests, power users); security minimums cannot be lowered.
const path = require('path');
const app = require('../config/app.json');
const defaults = require('../config/defaults.json');
const extraction = require('../config/extraction.json');

const env = process.env;
const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
};
const envInt = (name, fallback, lo, hi) => {
  const n = Number(env[name]);
  return env[name] && Number.isSafeInteger(n) && n >= lo && n <= hi ? n : fallback;
};

app.watch.pollMs = envInt('DOCUBOT_WATCH_POLL_MS', app.watch.pollMs, 200, 600000);
app.watch.settleMs = envInt('DOCUBOT_WATCH_SETTLE_MS', app.watch.settleMs, 200, 600000);

module.exports = deepFreeze({
  ...app,
  defaults,
  extraction,
  dataDir: env.DOCUBOT_DATA_DIR ? path.resolve(env.DOCUBOT_DATA_DIR) : null,
});
