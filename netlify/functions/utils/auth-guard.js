const { verifySessionToken, getCookie } = require('./session');
const { fromAnotherSite } = require('./http');

// The admin session of this request, or null. Requests that another website triggered never count.
function requireSession(event) {
  if (fromAnotherSite(event)) return null;
  const headers = event.headers || {};
  const session = verifySessionToken(getCookie(headers.cookie || headers.Cookie, 'cpv_admin_session'));
  return session && session.role === 'admin' ? session : null;
}

module.exports = { requireSession };
