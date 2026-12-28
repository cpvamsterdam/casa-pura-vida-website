// Shared by every function: replies, reading the request, and who is asking.
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

const reply = (statusCode, data, headers = {}) => ({ statusCode, headers: { ...HEADERS, ...headers }, body: JSON.stringify(data) });

// The request body as an object, or null when it is missing, broken, too big or not an object.
function readBody(event, maxChars = 50_000) {
  let raw = event.body || '{}';
  if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
  if (raw.length > maxChars) return null;
  try {
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch (e) {
    return null;
  }
}

// Netlify sets this address itself, so a visitor cannot fake it.
const clientIp = (event) => (event.headers || {})['x-nf-client-connection-ip'] || '';

// True when a different website made the visitor's browser send this request.
function fromAnotherSite(event) {
  const h = event.headers || {};
  if (h['sec-fetch-site']) return h['sec-fetch-site'] === 'cross-site';
  if (!h.origin) return false;
  const own = [h.host, h['x-forwarded-host'], ...[process.env.URL, process.env.DEPLOY_PRIME_URL].map((u) => (u || '').replace(/^https?:\/\//, ''))];
  return !own.includes(h.origin.replace(/^https?:\/\//, ''));
}

// Runs a function safely: an unexpected error is written to the Netlify log and never shown to the visitor.
const safely = (handler) => async (event, context) => {
  try {
    return await handler(event, context);
  } catch (err) {
    console.error(err);
    return reply(500, { error: 'Something went wrong. Please try again.' });
  }
};

const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

module.exports = { reply, readBody, clientIp, fromAnotherSite, safely, escapeHtml };
