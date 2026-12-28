// Guest reviews.
//   GET                 -> everyone: approved reviews. Admin: all reviews and links.
//   GET ?photo=id&n=0   -> one photo, as a picture the browser can keep
//   POST                -> admin: make a review link, approve, reject, delete
const crypto = require('crypto');
const { getJSON, updateJSON, deleteKey } = require('./utils/storage');
const { requireSession } = require('./utils/auth-guard');
const { reply, readBody, safely } = require('./utils/http');
const { parsePhoto } = require('./utils/photo');

const KEY = 'reviews-data';
const EMPTY = { tokens: [], reviews: [] };
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9-]{1,60}$/.test(v);
const photoLinks = (r) => Array.from({ length: isId(r.id) ? Math.min(Number(r.photoCount) || 0, 4) : 0 }, (_, n) => `/.netlify/functions/reviews?photo=${r.id}&n=${n}`);

async function photo(data, id, n, session) {
  const review = isId(id) && data.reviews.find((r) => r.id === id);
  if (!review || (review.status !== 'approved' && !session)) return reply(404, { error: 'Not found.' });
  const image = parsePhoto((await getJSON(`review-photos:${id}`, []))[Number(n)]);
  if (!image) return reply(404, { error: 'Not found.' });
  return {
    statusCode: 200,
    headers: { 'Content-Type': image.type, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cache-Control': review.status === 'approved' ? 'public, max-age=86400' : 'no-store' },
    body: image.base64,
    isBase64Encoded: true,
  };
}

exports.handler = safely(async (event) => {
  const session = requireSession(event);

  if (event.httpMethod === 'GET') {
    const data = { ...EMPTY, ...(await getJSON(KEY, EMPTY)) };
    const query = event.queryStringParameters || {};
    if (query.photo) return photo(data, query.photo, query.n, session);
    if (session) return reply(200, { tokens: data.tokens, reviews: data.reviews.map((r) => ({ ...r, photos: photoLinks(r) })) });
    // The public never sees the secret link a review was written with.
    const approved = data.reviews.filter((r) => r.status === 'approved').map(({ token, photoCount, status, ...r }) => ({ ...r, photos: photoLinks({ id: r.id, photoCount }) }));
    return reply(200, { reviews: approved });
  }

  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (!session) return reply(401, { error: 'Not authenticated.' });
  const body = readBody(event);
  if (!body) return reply(400, { error: 'Invalid request body.' });

  if (body.action === 'generateToken') {
    const token = crypto.randomBytes(16).toString('hex');
    await updateJSON(KEY, EMPTY, (data) => { data.tokens.push({ token, createdAt: new Date().toISOString(), used: false }); return data; });
    return reply(200, { token });
  }

  if (body.action === 'moderate') {
    if (!['approved', 'rejected'].includes(body.status)) return reply(400, { error: 'Invalid status.' });
    let found = false;
    await updateJSON(KEY, EMPTY, (data) => {
      const review = data.reviews.find((r) => r.id === body.reviewId);
      found = !!review;
      if (!review) return undefined;
      review.status = body.status;
      return data;
    });
    return found ? reply(200, { message: 'ok' }) : reply(404, { error: 'Review not found.' });
  }

  if (body.action === 'delete') {
    if (!isId(body.reviewId)) return reply(400, { error: 'Invalid review.' });
    await updateJSON(KEY, EMPTY, (data) => ({ ...data, reviews: data.reviews.filter((r) => r.id !== body.reviewId) }));
    await deleteKey(`review-photos:${body.reviewId}`);
    return reply(200, { message: 'ok' });
  }

  return reply(400, { error: 'Unknown action.' });
});
