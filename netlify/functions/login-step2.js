// Login, step 2: the code from the email. When it is right, the admin session starts.
const crypto = require('crypto');
const { verifyOtp } = require('./utils/otp');
const { updateJSON, deleteKey } = require('./utils/storage');
const { take, forget, MINUTE } = require('./utils/ratelimit');
const { createSessionToken, verifySessionToken, getCookie, buildSetCookieHeader } = require('./utils/session');
const { reply, readBody, clientIp, fromAnotherSite, safely } = require('./utils/http');

const SESSION_SECONDS = 60 * 60 * 12;
const DEVICE_SECONDS = 60 * 60 * 24 * 180;
const MAX_TRIES = 5;

exports.handler = safely(async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (fromAnotherSite(event)) return reply(403, { error: 'Not allowed.' });
  const body = readBody(event);
  if (!body) return reply(400, { error: 'Invalid request body.' });

  const bucket = `code:ip:${clientIp(event)}`;
  const limit = await take(bucket, 8, 15 * MINUTE);
  if (!limit.allowed) return reply(429, { error: `Too many attempts. Try again in ${limit.minutes} minute(s).` });

  const id = body.otpSessionId;
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return reply(400, { error: 'Please log in again.' });
  if (!/^\d{6}$/.test(code)) return reply(400, { error: 'The code has 6 digits.' });

  // Counting the try and checking the code happen in one step, so 5 tries really means 5.
  let outcome = 'gone';
  await updateJSON(`otp:${id}`, null, (rec) => {
    outcome = 'gone';
    if (!rec || rec.used || Date.now() > rec.expiresAt || rec.attempts >= MAX_TRIES) return undefined;
    rec.attempts += 1;
    if (verifyOtp(code, id, rec.otpHash)) {
      rec.used = true;
      outcome = 'ok';
    } else outcome = rec.attempts >= MAX_TRIES ? 'last' : 'wrong';
    return rec;
  }, { strict: true });

  if (outcome === 'wrong') return reply(401, { error: 'Incorrect code.' });
  if (outcome === 'last') return reply(401, { error: 'Too many wrong codes. Please log in again from the start.' });
  if (outcome === 'gone') return reply(401, { error: 'Code expired or invalid. Please log in again.' });

  await deleteKey(`otp:${id}`);
  await forget(bucket);
  await forget(`login:ip:${clientIp(event)}`);
  const known = verifySessionToken(getCookie(event.headers.cookie, 'cpv_known_device'));
  if (known && known.device) await forget(`login:device:${known.device}`);
  const session = createSessionToken({ role: 'admin' }, SESSION_SECONDS);
  const device = createSessionToken({ device: crypto.randomUUID() }, DEVICE_SECONDS);
  const answer = reply(200, { message: 'Logged in.' });
  answer.headers['Set-Cookie'] = buildSetCookieHeader('cpv_admin_session', session, SESSION_SECONDS);
  answer.multiValueHeaders = { 'Set-Cookie': [answer.headers['Set-Cookie'], buildSetCookieHeader('cpv_known_device', device, DEVICE_SECONDS)] };
  return answer;
});
