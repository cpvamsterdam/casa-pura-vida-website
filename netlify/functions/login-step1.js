// Login, step 1: the password. When it is right, a 6-digit code goes to the admin's email.
const crypto = require('crypto');
const { generateOtp, hashOtp } = require('./utils/otp');
const { setJSON } = require('./utils/storage');
const { take, MINUTE, HOUR } = require('./utils/ratelimit');
const { sendOtpEmail } = require('./utils/email');
const { verifySessionToken, getCookie } = require('./utils/session');
const { reply, readBody, clientIp, fromAnotherSite, safely } = require('./utils/http');

const OTP_TTL_MS = 5 * MINUTE;

exports.handler = safely(async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (fromAnotherSite(event)) return reply(403, { error: 'Not allowed.' });
  const body = readBody(event);
  if (!body) return reply(400, { error: 'Invalid request body.' });
  if (!process.env.ADMIN_PASSWORD_HASH) return reply(500, { error: 'Server not configured (ADMIN_PASSWORD_HASH missing).' });

  // 5 tries per address, and 50 an hour for everyone together, so guessing from many addresses is
  // slow too. A browser that has logged in before has its own count: nobody can lock the owner out.
  const known = verifySessionToken(getCookie(event.headers.cookie, 'cpv_known_device'));
  const bucket = known && known.device ? `login:device:${known.device}` : `login:ip:${clientIp(event)}`;
  let limit = await take(bucket, 5, 15 * MINUTE);
  if (limit.allowed && !(known && known.device)) limit = await take('login:everyone', 50, HOUR);
  if (!limit.allowed) return reply(429, { error: `Too many attempts. Try again in ${limit.minutes} minute(s).` });

  const { password } = body;
  if (typeof password !== 'string' || !password || password.length > 500) return reply(400, { error: 'Password required.' });

  const supplied = crypto.createHash('sha256').update(password).digest();
  const expected = Buffer.from(process.env.ADMIN_PASSWORD_HASH.trim(), 'hex');
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return reply(401, { error: 'Incorrect password.' });

  // The code itself is never stored, only a signed fingerprint of it.
  const otpSessionId = crypto.randomUUID();
  const otp = generateOtp();
  await setJSON(`otp:${otpSessionId}`, { otpHash: hashOtp(otp, otpSessionId), expiresAt: Date.now() + OTP_TTL_MS, attempts: 0 });
  try {
    await sendOtpEmail(otp);
  } catch (err) {
    console.error(err);
    return reply(502, { error: 'The code email could not be sent. Check the email settings in Netlify, then try again.' });
  }
  return reply(200, { otpSessionId, message: 'Code sent to admin email.' });
});
