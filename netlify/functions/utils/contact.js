// Is this a real person's name, email address and phone number? The website checks the same things
// while the guest types; the server checks again, and also asks the internet whether the email
// domain exists and accepts mail.
const dns = require('dns').promises;

const TEMPORARY = new Set(['mailinator.com', 'guerrillamail.com', 'guerrillamail.info', 'sharklasers.com', '10minutemail.com', '10minutemail.net', 'temp-mail.org', 'tempmail.com', 'tempmail.dev', 'tempmailo.com', 'yopmail.com', 'yopmail.fr', 'throwawaymail.com', 'getnada.com', 'nada.email', 'trashmail.com', 'trashmail.de', 'maildrop.cc', 'mailnesia.com', 'dispostable.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com', 'moakt.com', 'spamgourmet.com', 'mytemp.email', 'burnermail.io', 'inboxkitten.com', 'mail-temp.com', 'minuteinbox.com', 'tmpmail.org', 'tmpmail.net', 'discard.email', 'mailcatch.com', 'grr.la']);
const PHONE_LENGTH = { '+972': [8, 9], '+31': [9, 9], '+1': [10, 10], '+44': [9, 10], '+49': [6, 12], '+33': [9, 9], '+34': [9, 9], '+39': [8, 11], '+351': [9, 9], '+41': [9, 9], '+43': [7, 13], '+32': [8, 9], '+45': [8, 8], '+46': [7, 10], '+47': [8, 8], '+48': [9, 9], '+353': [7, 9], '+61': [9, 9], '+7': [10, 10] };

const hasLink = (s) => /https?:|www\.|\b[a-z0-9-]+\.(?:com|net|org|info|biz|io|co|ru|cn|xyz|top|site|online|shop|link|club|live|app|me|ly|nl|es|il)\b/i.test(s);

function nameOk(v) {
  if (typeof v !== 'string' || v.length > 100 || /[\d@<>{}\/\\]/.test(v) || hasLink(v)) return false;
  const words = v.trim().split(/\s+/);
  return words.length >= 2 && words.length <= 8 && words.some((w) => /\p{L}{2,}/u.test(w)) && words.every((w) => /\p{L}/u.test(w));
}

const emailOk = (v) => typeof v === 'string' && v.length <= 150
  && /^[A-Za-z0-9._%+'-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/.test(v) && !/\.\.|^\.|\.@/.test(v);

function phoneOk(v) {
  if (typeof v !== 'string' || v.length > 30) return false;
  const m = v.trim().match(/^(\+\d{1,3})[ -]?([\d -]+)$/);
  if (!m) return false;
  const digits = m[2].replace(/\D/g, '');
  const n = m[1] === '+39' ? digits : digits.replace(/^0+/, '');
  const [min, max] = PHONE_LENGTH[m[1]] || [6, 12];
  return n.length >= min && n.length <= max && !/^(\d)\1+$/.test(n) && !'01234567890123456789'.includes(n) && !'98765432109876543210'.includes(n);
}

const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

// 'temporary', 'missing' or 'ok'. Only says 'missing' when two different sources agree, and never
// blocks a guest because a lookup failed.
async function mailDomain(email) {
  const domain = email.split('@')[1].toLowerCase();
  if (TEMPORARY.has(domain) || [...TEMPORARY].some((t) => domain.endsWith('.' + t))) return 'temporary';
  try {
    const mx = await within(dns.resolveMx(domain), 2500);
    if (mx.some((r) => r.exchange && r.exchange !== '.')) return 'ok';
  } catch (e) { /* ask the second source */ }
  const ask = async (type) => {
    const res = await within(fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=${type}`), 2500);
    return res.json();
  };
  try {
    const mx = await ask('MX');
    if (mx.Status === 3) return 'missing';
    if (mx.Status !== 0) return 'ok';
    const hosts = (mx.Answer || []).filter((a) => a.type === 15).map((a) => String(a.data).split(/\s+/)[1]);
    if (hosts.length) return hosts.some((h) => h && h !== '.') ? 'ok' : 'missing';
    const a = await ask('A'); // without a mail record, mail goes to the domain's own address
    return a.Status === 0 && !(a.Answer || []).length ? 'missing' : 'ok';
  } catch (e) {
    return 'ok';
  }
}

module.exports = { nameOk, emailOk, phoneOk, mailDomain, hasLink };
