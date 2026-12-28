const { buildClearCookieHeader } = require('./utils/session');
const { reply, fromAnotherSite, safely } = require('./utils/http');

exports.handler = safely(async (event) => {
  if (fromAnotherSite(event)) return reply(403, { error: 'Not allowed.' });
  return reply(200, { message: 'Logged out.' }, { 'Set-Cookie': buildClearCookieHeader('cpv_admin_session') });
});
