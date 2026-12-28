// Prices and blocked dates. Everyone may read them; only the admin may change them.
const { getJSON, updateJSON } = require('./utils/storage');
const { requireSession } = require('./utils/auth-guard');
const { reply, readBody, safely } = require('./utils/http');
const { DEFAULT_DATA, isDay, withDefaults, blockedDays } = require('./utils/stay');

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const isRange = (r) => r && isDay(r.start) && isDay(r.end) && r.start <= r.end;
const isPrice = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

// Smallest and largest value each number may have.
const LIMITS = {
  basePriceEUR: [1, 100000], holidayPriceEUR: [1, 100000], extraGuestPriceEUR: [0, 10000],
  coupleAutumnWinterEUR: [1, 100000], coupleSpringSummerEUR: [1, 100000], coupleHolidayEUR: [1, 100000],
  nightDiscount5to10EUR: [0, 10000], nightDiscount11to30EUR: [0, 10000],
  minNights: [1, 365], maxNights: [1, 365], vatRate: [0, 1],
};

exports.handler = safely(async (event) => {
  const session = requireSession(event);

  if (event.httpMethod === 'GET') {
    const { blockedRanges, ...open } = withDefaults(await getJSON('booking-data', {}));
    const shown = Object.fromEntries(Object.keys(DEFAULT_DATA).filter((k) => k !== 'blockedRanges').map((k) => [k, open[k]]));
    const answer = { blockedDates: blockedDays(blockedRanges), ...shown };
    // Names of ranges can be guests' names: only the admin gets them.
    return reply(200, session ? { ...answer, blockedRanges } : answer);
  }

  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (!session) return reply(401, { error: 'Not authenticated.' });
  const body = readBody(event, 1_000_000);
  if (!body) return reply(400, { error: 'Invalid request body.' });

  const next = await updateJSON('booking-data', {}, (stored) => {
    const data = withDefaults(stored);
    if (Array.isArray(body.holidayDates)) {
      data.holidayDates = body.holidayDates
        .filter((h) => isRange(h) && isPrice(h.priceEUR, 1, 100000))
        .map((h) => ({ start: h.start, end: h.end, priceEUR: h.priceEUR, label: text(h.label, 100) }));
    }
    if (Array.isArray(body.blockedRanges)) {
      data.blockedRanges = body.blockedRanges.filter(isRange).map((r) => ({ start: r.start, end: r.end, name: text(r.name, 200) }));
    }
    for (const [key, [min, max]] of Object.entries(LIMITS)) if (isPrice(body[key], min, max)) data[key] = body[key];
    return data;
  });
  return reply(200, { ...next, blockedDates: blockedDays(next.blockedRanges) });
});
