const crypto = require('crypto');
const { updateJSON, deleteKey } = require('./storage');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const keyFor = (bucket) => 'limit:' + crypto.createHash('sha256').update(bucket).digest('hex').slice(0, 32);

// Counts one attempt BEFORE it is handled, so many attempts sent at the same instant are all counted.
// Returns { allowed, minutes } where minutes is how long to wait.
async function take(bucket, max, windowMs) {
  const now = Date.now();
  let used = 0;
  let until = now + windowMs;
  try {
    await updateJSON(keyFor(bucket), { used: 0, until: 0 }, (rec) => {
      if (!(rec.until > now)) rec = { used: 0, until: now + windowMs };
      used = rec.used + 1;
      until = rec.until;
      return used > max ? undefined : { used, until };
    }, { strict: true, tries: 6 });
  } catch (err) {
    if (!/busy/.test(err.message)) throw err;
    used = max + 1; // hammered from all sides: refuse
  }
  return { allowed: used <= max, minutes: Math.max(1, Math.ceil((until - now) / MINUTE)) };
}

const forget = (bucket) => deleteKey(keyFor(bucket));

module.exports = { take, forget, MINUTE, HOUR };
