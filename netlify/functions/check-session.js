const { requireSession } = require('./utils/auth-guard');
const { reply, safely } = require('./utils/http');

exports.handler = safely(async (event) => reply(200, { loggedIn: !!requireSession(event) }));
