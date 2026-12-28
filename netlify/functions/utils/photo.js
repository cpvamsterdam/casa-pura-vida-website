// A guest photo must really be a JPEG, PNG or WebP. The first bytes are checked too, not only the label.
const KINDS = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};

// 'data:image/jpeg;base64,...' -> { type, base64 }, or null when it is anything else.
function parsePhoto(value) {
  if (typeof value !== 'string') return null;
  const comma = value.indexOf(',');
  const type = (value.slice(0, comma).match(/^data:(image\/(?:jpeg|png|webp));base64$/) || [])[1];
  const base64 = value.slice(comma + 1);
  if (!type || base64.length < 40 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  return KINDS[type](Buffer.from(base64.slice(0, 32), 'base64')) ? { type, base64 } : null;
}

module.exports = { parsePhoto };
