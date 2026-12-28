// Booking requests, for the admin only.
//   GET                      -> all requests, newest first
//   POST {action:'confirm'}  -> confirmed + official confirmation email
//   POST {action:'decline'}  -> declined  + polite decline email
//   POST {action:'cancel'}   -> cancelled + cancellation email
//   POST {action:'delete'}   -> removed from the list, no email
// The status changes only after the email was sent, so a failed email can simply be tried again.
const { getJSON, updateJSON } = require('./utils/storage');
const { requireSession } = require('./utils/auth-guard');
const { sendGuestEmail } = require('./utils/booking-emails');
const { reply, readBody, safely } = require('./utils/http');

const KEY = 'bookings-data';
const list = (data) => (data && Array.isArray(data.bookings) ? data.bookings : []);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// action -> the status it needs, the status it gives
const STEPS = { confirm: ['pending', 'confirmed'], decline: ['pending', 'declined'], cancel: ['confirmed', 'cancelled'] };

exports.handler = safely(async (event) => {
  if (!requireSession(event)) return reply(401, { error: 'Not authenticated.' });

  if (event.httpMethod === 'GET') {
    const bookings = list(await getJSON(KEY)).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return reply(200, { bookings });
  }
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });

  const body = readBody(event);
  if (!body) return reply(400, { error: 'Invalid request body.' });
  const booking = list(await getJSON(KEY)).find((b) => b.id === body.bookingId);
  if (!booking) return reply(404, { error: 'Booking request not found.' });

  if (body.action === 'delete') {
    await updateJSON(KEY, { bookings: [] }, (data) => ({ ...data, bookings: list(data).filter((b) => b.id !== booking.id) }));
    return reply(200, { message: 'ok' });
  }

  const step = Object.hasOwn(STEPS, String(body.action)) ? STEPS[body.action] : null;
  if (!step) return reply(400, { error: 'Unknown action.' });
  const [from, to] = step;
  const already = (b) => reply(409, { error: `This request is already "${b.status}" and cannot be changed this way.` });
  if (booking.status !== from) return already(booking);

  const lang = ['en', 'es', 'he'].includes(body.lang) ? body.lang : booking.lang || 'en';
  const note = text(body.note, 1500);
  const total = text(body.total, 60);
  try {
    await sendGuestEmail({ kind: to, booking, lang, note, total });
  } catch (err) {
    console.error(err);
    return reply(502, { error: 'Email was not sent, so the status was not changed. ' + err.message });
  }

  let saved = null;
  await updateJSON(KEY, { bookings: [] }, (data) => {
    saved = list(data).find((b) => b.id === booking.id);
    if (!saved || saved.status !== from) return undefined;
    saved.status = to;
    if (to === 'confirmed' && total) saved.estimatedTotal = total;
    saved.history = [...(Array.isArray(saved.history) ? saved.history : []), { status: to, at: new Date().toISOString(), note, emailLang: lang }];
    return data;
  });
  return reply(200, { message: 'ok', booking: saved || booking });
});
