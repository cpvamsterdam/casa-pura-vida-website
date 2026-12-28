// The page behind a personal review link. Each link works once.
const crypto = require('crypto');
const { getJSON, setJSON, updateJSON, deleteKey } = require('./utils/storage');
const { translateToAllLangs } = require('./utils/translate');
const { take, HOUR } = require('./utils/ratelimit');
const { reply, readBody, clientIp, safely } = require('./utils/http');
const { parsePhoto } = require('./utils/photo');

const KEY = 'reviews-data';
const EMPTY = { tokens: [], reviews: [] };
const CATEGORIES = ['cleanliness', 'location', 'value', 'communication', 'accuracy'];
const MAX_PHOTOS = 4;
const MAX_PHOTO_CHARS = 1_500_000;
const USED = 'This review link has already been used.';
const isToken = (v) => typeof v === 'string' && /^[a-f0-9]{16,64}$/.test(v);

exports.handler = safely(async (event) => {
  const { httpMethod } = event;
  if (httpMethod !== 'GET' && httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  const ip = clientIp(event);
  if (ip && !(await take(`review:${ip}`, 40, HOUR)).allowed) return reply(429, { valid: false, error: 'Too many attempts. Please try again later.' });

  if (httpMethod === 'GET') {
    const { token } = event.queryStringParameters || {};
    if (!token) return reply(400, { valid: false, error: 'Missing token.' });
    const entry = isToken(token) && (await getJSON(KEY, EMPTY)).tokens.find((t) => t.token === token);
    if (!entry) return reply(404, { valid: false, error: 'Invalid link.' });
    return reply(200, entry.used ? { valid: false, error: USED } : { valid: true });
  }

  const body = readBody(event, MAX_PHOTOS * MAX_PHOTO_CHARS + 20_000);
  if (!body) return reply(400, { error: 'Invalid request body.' });
  const { token, ratings, comment } = body;
  const photos = body.photos || [];
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  const country = typeof body.country === 'string' ? body.country.trim().slice(0, 60) : '';

  if (!isToken(token) || !name || !country || !ratings || typeof ratings !== 'object') return reply(400, { error: 'Missing required fields.' });
  // Names look the same in every language of the site, so they are written in Latin letters.
  if (!/^[A-Za-z\s.'-]+$/.test(name)) return reply(400, { error: 'Please enter your name using English letters only.' });
  for (const cat of CATEGORIES) if (!Number.isInteger(ratings[cat]) || ratings[cat] < 1 || ratings[cat] > 5) return reply(400, { error: `Invalid rating for ${cat}.` });
  if (!Array.isArray(photos) || photos.length > MAX_PHOTOS) return reply(400, { error: `Maximum ${MAX_PHOTOS} photos allowed.` });
  if (photos.some((p) => typeof p !== 'string' || p.length > MAX_PHOTO_CHARS || !parsePhoto(p))) return reply(400, { error: 'One or more photos are invalid or too large.' });

  const entry = (await getJSON(KEY, EMPTY)).tokens.find((t) => t.token === token);
  if (!entry) return reply(404, { error: 'Invalid review link.' });
  if (entry.used) return reply(409, { error: USED });

  // Translated once, now, and never again when the page is shown.
  const words = typeof comment === 'string' ? comment.trim().slice(0, 2000) : '';
  const [said, from] = await Promise.all([translateToAllLangs(words), translateToAllLangs(country)]);
  const review = {
    id: crypto.randomUUID(), token, name,
    country, country_en: from.en, country_es: from.es, country_he: from.he,
    ratings: Object.fromEntries(CATEGORIES.map((c) => [c, ratings[c]])),
    comment: words, comment_en: said.en, comment_es: said.es, comment_he: said.he,
    photoCount: photos.length, status: 'pending', submittedAt: new Date().toISOString(),
  };
  if (photos.length) await setJSON(`review-photos:${review.id}`, photos);

  // Using the link and saving the review is one step, so a link can never give two reviews.
  let taken = false;
  await updateJSON(KEY, EMPTY, (data) => {
    const t = data.tokens.find((x) => x.token === token);
    taken = !t || t.used;
    if (taken) return undefined;
    t.used = true;
    data.reviews.push(review);
    return data;
  }, { strict: true });
  if (taken) {
    if (photos.length) await deleteKey(`review-photos:${review.id}`);
    return reply(409, { error: USED });
  }
  return reply(200, { message: 'Submitted for review.' });
});
