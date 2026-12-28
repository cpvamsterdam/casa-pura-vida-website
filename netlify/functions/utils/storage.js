const { getStore } = require('@netlify/blobs');

// Netlify normally connects Functions to Blobs by itself. If that fails with
// "MissingBlobsEnvironmentError", set BLOBS_SITE_ID and BLOBS_TOKEN and they are used instead.
function store() {
  const siteID = process.env.BLOBS_SITE_ID;
  const token = process.env.BLOBS_TOKEN;
  if (siteID && token) return getStore({ name: 'casa-pura-vida-admin', siteID, token });
  return getStore('casa-pura-vida-admin');
}

// Keys become part of a web address, so "../" in one could point at other data.
function safeKey(key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9:_-]{1,200}$/.test(key)) throw new Error('Unsafe storage key');
  return key;
}

// Reads the newest version. A normal read may be up to a minute old, which is too old for login limits and bookings.
async function read(key) {
  safeKey(key);
  const s = store();
  try {
    return await s.getWithMetadata(key, { type: 'json', consistency: 'strong' });
  } catch (err) {
    if (err.name !== 'BlobsConsistencyError') throw err;
    return s.getWithMetadata(key, { type: 'json' });
  }
}

async function getJSON(key, fallback = null) {
  const found = await read(key);
  return found ? found.data : fallback;
}

async function setJSON(key, value) {
  await store().setJSON(safeKey(key), value);
}

async function deleteKey(key) {
  await store().delete(safeKey(key));
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Read, change, save, without losing what someone else saved in between: if the data changed
// meanwhile, the change is applied again to the new data. `change` gets a copy and returns the new
// value, or undefined to leave everything as it is. Returns the value that is now stored.
// strict: give up with an error instead of overwriting when the data is too busy.
async function updateJSON(key, fallback, change, { strict = false, tries = 14 } = {}) {
  const s = store();
  let refused; // the version our last save was refused for
  for (let i = 0; i < tries; i++) {
    const found = await read(key);
    const now = found ? found.data : structuredClone(fallback);
    const next = await change(structuredClone(now));
    if (next === undefined) return now;
    const version = found ? found.etag || '' : 'new';
    // Refused twice for the same version means nobody else saved anything: this store cannot do
    // conditional saves (or its answer was old), so save the plain way.
    if (!version || refused === version) {
      await s.setJSON(key, next);
      return next;
    }
    const saved = await s.setJSON(key, next, found ? { onlyIfMatch: version } : { onlyIfNew: true });
    if (saved.modified && saved.etag) return next;
    if (saved.modified) {
      // The store did not say what it did: look for ourselves.
      const after = await read(key);
      if (after && JSON.stringify(after.data) === JSON.stringify(next)) return next;
    }
    refused = version;
    await pause(15 + Math.random() * 40 * (i + 1));
  }
  if (strict) throw new Error('Storage is busy: ' + key);
  const next = await change(await getJSON(key, structuredClone(fallback)));
  if (next !== undefined) await setJSON(key, next);
  return next;
}

module.exports = { getJSON, setJSON, deleteKey, updateJSON };
