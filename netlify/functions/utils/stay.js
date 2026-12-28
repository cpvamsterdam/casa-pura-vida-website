// Prices and free dates. The website shows the guest a price; the server works it out again here,
// because anything that arrives from a browser can be changed on the way.
const DEFAULT_DATA = {
  blockedRanges: [],           // { start, end, name } - names are for the admin only
  holidayDates: [],            // { start, end, priceEUR, label } - priceEUR: 3-6 guests, per night
  basePriceEUR: 800,           // 3-6 guests, per night, regular dates
  holidayPriceEUR: 900,        // 3-6 guests, per night, holidays (default when adding a holiday)
  extraGuestPriceEUR: 50,      // each guest beyond 6, per night
  coupleAutumnWinterEUR: 550,  // 1-2 guests, per night, Sep-Feb
  coupleSpringSummerEUR: 600,  // 1-2 guests, per night, Mar-Aug
  coupleHolidayEUR: 750,       // 1-2 guests, per night, holidays
  nightDiscount5to10EUR: 100,  // off every night, stays of 5-10 nights
  nightDiscount11to30EUR: 150, // off every night, stays of 11-30 nights
  minNights: 3,
  maxNights: 30,
  vatRate: 0.21,
};
const MAX_GUESTS = 10;
const DAY = 86400000;

// Dates are plain days: always handled as UTC midnight, so no time zone or clock change can shift them.
const toDay = (s) => Date.parse(s + 'T00:00:00Z');
const toISO = (ms) => new Date(ms).toISOString().slice(0, 10);
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toDay(s)) && toISO(toDay(s)) === s;
const addDays = (s, n) => toISO(toDay(s) + n * DAY);
const nightsBetween = (a, b) => Math.round((toDay(b) - toDay(a)) / DAY);

// Older data was a flat list of days without names.
function withDefaults(stored) {
  const data = { ...DEFAULT_DATA, ...(stored || {}) };
  if (!data.blockedRanges || (!(stored || {}).blockedRanges && Array.isArray(data.blockedDates))) {
    data.blockedRanges = (data.blockedDates || []).filter(isDay).map((d) => ({ start: d, end: d, name: '' }));
  }
  delete data.blockedDates;
  return data;
}

// Every blocked day, without names. The first day of a range stays open so another guest can leave
// on it (unless the range is a single day).
function blockedDays(ranges) {
  const days = new Set();
  for (const r of ranges || []) {
    if (!r || !isDay(r.start) || !isDay(r.end)) continue;
    const end = toDay(r.end);
    for (let d = toDay(r.start) + (r.start < r.end ? DAY : 0), n = 0; d <= end && n < 3660; d += DAY, n++) days.add(toISO(d));
  }
  return [...days].sort();
}

function quote(data, checkin, checkout, guests) {
  const nights = nightsBetween(checkin, checkout);
  let total = 0;
  for (let i = 0; i < nights; i++) {
    const day = addDays(checkin, i);
    const month = Number(day.slice(5, 7));
    const holiday = data.holidayDates.find((h) => day >= h.start && day < h.end);
    if (guests <= 2) total += holiday ? data.coupleHolidayEUR : month >= 9 || month <= 2 ? data.coupleAutumnWinterEUR : data.coupleSpringSummerEUR;
    else total += holiday ? holiday.priceEUR : data.basePriceEUR;
  }
  total += Math.max(0, guests - 6) * data.extraGuestPriceEUR * nights;
  total -= (nights >= 11 ? data.nightDiscount11to30EUR : nights >= 5 ? data.nightDiscount5to10EUR : 0) * nights;
  return { nights, total };
}

// Why this stay cannot be booked, or '' when it can.
function stayProblem(data, checkin, checkout, guests) {
  if (!isDay(checkin) || !isDay(checkout) || checkin >= checkout) return 'dates';
  // One day of slack, because "today" is not the same day everywhere.
  if (checkin < toISO(Date.now() - DAY)) return 'dates';
  const nights = nightsBetween(checkin, checkout);
  if (nights < data.minNights || nights > data.maxNights) return 'nights';
  if (!Number.isInteger(guests) || guests < 1 || guests > MAX_GUESTS) return 'guests';
  const blocked = new Set(blockedDays(data.blockedRanges));
  for (let i = 0; i < nights; i++) if (blocked.has(addDays(checkin, i))) return 'dates';
  return '';
}

module.exports = { DEFAULT_DATA, MAX_GUESTS, isDay, withDefaults, blockedDays, quote, stayProblem };
