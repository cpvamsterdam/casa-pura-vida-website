// The booking form. Checks the guest's details and the stay, works out the price again, saves the
// request for the admin panel, and emails the owner and the guest ("we received your request").
const crypto = require('crypto');
const { getJSON, updateJSON } = require('./utils/storage');
const { take, HOUR } = require('./utils/ratelimit');
const { nameOk, emailOk, phoneOk, mailDomain, hasLink } = require('./utils/contact');
const { withDefaults, quote, stayProblem } = require('./utils/stay');
const { send, adminEmail } = require('./utils/email');
const { reply, readBody, clientIp, fromAnotherSite, safely, escapeHtml } = require('./utils/http');

const LOGO_URL = 'https://casapuravidanl.com/assets/email/email-logo.png';
const WHATSAPP_URL = 'https://wa.me/message/QZBXKQJ6BSIRN1';
const SITE_URL = 'https://casapuravidanl.com';

async function isHuman(token, ip) {
  if (!process.env.RECAPTCHA_SECRET_KEY) throw new Error('RECAPTCHA_SECRET_KEY is not set.');
  const params = new URLSearchParams({ secret: process.env.RECAPTCHA_SECRET_KEY, response: token });
  if (ip) params.append('remoteip', ip);
  const res = await fetch('https://www.google.com/recaptcha/api/siteverify', { method: 'POST', body: params });
  return (await res.json()).success === true;
}

const GUEST_EMAIL_TEXT = {
  en: {
    subject: (checkin, checkout) => `We received your booking request: ${checkin} to ${checkout}`,
    preheader: 'This is a confirmation of receipt, not a booking confirmation.',
    greeting: (name) => `Dear ${name},`,
    intro: 'Thank you for your booking request for Casa Pura Vida Amsterdam. Here are the details you submitted:',
    notConfirmationTitle: 'Important - this is not a booking confirmation',
    notConfirmationBody: 'Your reservation is not yet confirmed. We will review your request and confirm availability within 1 business day.',
    checkin: 'Check-in', checkout: 'Check-out', guests: 'Guests over age 2', total: 'Estimated total (incl. VAT)', message: 'Your message',
    depositTitle: 'Security deposit',
    depositBody: 'A separate security deposit of €900 is required once your booking is confirmed. This deposit is not part of the booking total shown above - it is charged separately, and is fully refunded within 5 business days after checkout, provided no damage occurred and house rules were respected.',
    cancelTitle: 'Cancellation policy',
    cancelBody: 'By submitting this request you have confirmed you read and agree to our cancellation policy.',
    cancelLink: 'View the full cancellation policy',
    contactTitle: 'Questions? Contact us on WhatsApp',
    contactBody: 'You can call us or send a message directly on WhatsApp:',
    contactBtn: 'Open WhatsApp',
    footer: 'Casa Pura Vida Amsterdam - Sloten, Amsterdam, The Netherlands',
  },
  es: {
    subject: (checkin, checkout) => `Hemos recibido tu solicitud de reserva: ${checkin} a ${checkout}`,
    preheader: 'Esto es una confirmación de recepción, no una confirmación de reserva.',
    greeting: (name) => `Hola ${name},`,
    intro: 'Gracias por tu solicitud de reserva para Casa Pura Vida Amsterdam. Estos son los datos que enviaste:',
    notConfirmationTitle: 'Importante - esto no es una confirmación de reserva',
    notConfirmationBody: 'Tu reserva aún no está confirmada. Revisaremos tu solicitud y confirmaremos la disponibilidad dentro de 1 día hábil.',
    checkin: 'Entrada', checkout: 'Salida', guests: 'Huéspedes mayores de 2 años', total: 'Total estimado (IVA incl.)', message: 'Tu mensaje',
    depositTitle: 'Depósito de seguridad',
    depositBody: 'Se requiere un depósito de seguridad separado de 900€ una vez confirmada tu reserva. Este depósito no forma parte del total mostrado arriba - se cobra por separado, y se reembolsa en su totalidad dentro de los 5 días hábiles posteriores a la salida, siempre que no haya daños y se respeten las normas de la casa.',
    cancelTitle: 'Política de cancelación',
    cancelBody: 'Al enviar esta solicitud has confirmado que leíste y aceptas nuestra política de cancelación.',
    cancelLink: 'Ver la política de cancelación completa',
    contactTitle: '¿Preguntas? Contáctanos por WhatsApp',
    contactBody: 'Puedes llamarnos o enviarnos un mensaje directamente por WhatsApp:',
    contactBtn: 'Abrir WhatsApp',
    footer: 'Casa Pura Vida Amsterdam - Sloten, Ámsterdam, Países Bajos',
  },
  he: {
    subject: (checkin, checkout) => `קיבלנו את בקשת ההזמנה שלך: ${checkin} עד ${checkout}`,
    preheader: 'זהו אישור קבלה בלבד, לא אישור הזמנה.',
    greeting: (name) => `שלום ${name},`,
    intro: 'תודה על בקשת ההזמנה שלך ל-Casa Pura Vida Amsterdam. הנה הפרטים ששלחת:',
    notConfirmationTitle: 'חשוב - זהו לא אישור הזמנה',
    notConfirmationBody: 'ההזמנה שלך עדיין לא מאושרת. נבדוק את הבקשה ונאשר זמינות תוך יום עסקים אחד.',
    checkin: 'הגעה', checkout: 'עזיבה', guests: 'אורחים מעל גיל שנתיים', total: 'סה"כ משוער (כולל מע"מ)', message: 'ההודעה שלך',
    depositTitle: 'פיקדון ביטחון',
    depositBody: 'נדרש פיקדון ביטחון נפרד בסך 900€ לאחר אישור ההזמנה. פיקדון זה אינו חלק מהסכום הכולל שמוצג למעלה - הוא נגבה בנפרד, ומוחזר במלואו עד 5 ימי עסקים לאחר תום השהייה, בכפוף לכך שלא נגרם נזק וכללי הבית כובדו.',
    cancelTitle: 'מדיניות ביטולים',
    cancelBody: 'בשליחת הבקשה אישרת שקראת והסכמת למדיניות הביטולים שלנו.',
    cancelLink: 'צפייה במדיניות הביטולים המלאה',
    contactTitle: 'שאלות? צרו קשר בוואטסאפ',
    contactBody: 'ניתן להתקשר אלינו או לשלוח הודעה ישירות בוואטסאפ:',
    contactBtn: 'פתיחת וואטסאפ',
    footer: 'Casa Pura Vida Amsterdam - סלוטן, אמסטרדם, הולנד',
  },
};

function buildGuestEmailHtml(data, lang) {
  const t = GUEST_EMAIL_TEXT[lang] || GUEST_EMAIL_TEXT.en;
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const align = lang === 'he' ? 'right' : 'left';
  return `
  <div dir="${dir}" style="font-family:Arial,Helvetica,sans-serif; max-width:560px; margin:0 auto; background:#FAFAF9; padding:0;">
    <div style="background:#ffffff; padding:28px 24px 20px; text-align:center; border-bottom:1px solid #E7E5E1;">
      <img src="${LOGO_URL}" alt="Casa Pura Vida" width="220" style="max-width:220px; height:auto;">
    </div>
    <div style="padding:28px 24px; text-align:${align};">
      <p style="font-size:15px; color:#1A1D1F; margin:0 0 12px;">${t.greeting(escapeHtml(data.name))}</p>
      <p style="font-size:14px; color:#54595E; line-height:1.6; margin:0 0 20px;">${t.intro}</p>

      <div style="background:#FBEFE0; border-radius:12px; padding:16px 18px; margin-bottom:20px;">
        <p style="margin:0 0 4px; font-weight:bold; color:#8A5A2B; font-size:14px;">⚠ ${t.notConfirmationTitle}</p>
        <p style="margin:0; font-size:13.5px; color:#6B4A26; line-height:1.5;">${t.notConfirmationBody}</p>
      </div>

      <table style="width:100%; border-collapse:collapse; font-size:14px; margin-bottom:20px;">
        <tr><td style="padding:8px 0; border-bottom:1px solid #E7E5E1; font-weight:bold; color:#1A1D1F;">${t.checkin}</td><td style="padding:8px 0; border-bottom:1px solid #E7E5E1; text-align:${lang==='he'?'left':'right'};">${escapeHtml(data.checkin)}</td></tr>
        <tr><td style="padding:8px 0; border-bottom:1px solid #E7E5E1; font-weight:bold; color:#1A1D1F;">${t.checkout}</td><td style="padding:8px 0; border-bottom:1px solid #E7E5E1; text-align:${lang==='he'?'left':'right'};">${escapeHtml(data.checkout)}</td></tr>
        <tr><td style="padding:8px 0; border-bottom:1px solid #E7E5E1; font-weight:bold; color:#1A1D1F;">${t.guests}</td><td style="padding:8px 0; border-bottom:1px solid #E7E5E1; text-align:${lang==='he'?'left':'right'};">${escapeHtml(data.guests)}</td></tr>
        <tr><td style="padding:8px 0; border-bottom:1px solid #E7E5E1; font-weight:bold; color:#1A1D1F;">${t.total}</td><td style="padding:8px 0; border-bottom:1px solid #E7E5E1; text-align:${lang==='he'?'left':'right'};">${escapeHtml(data.estimatedTotal || 'n/a')}</td></tr>
        ${data.message && !hasLink(data.message) ? `<tr><td style="padding:8px 0; font-weight:bold; color:#1A1D1F; vertical-align:top;">${t.message}</td><td style="padding:8px 0; text-align:${lang==='he'?'left':'right'};">${escapeHtml(data.message)}</td></tr>` : ''}
      </table>

      <div style="background:#EAF3F2; border-radius:12px; padding:16px 18px; margin-bottom:20px;">
        <p style="margin:0 0 4px; font-weight:bold; color:#1E4A50; font-size:14px;">${t.depositTitle}</p>
        <p style="margin:0; font-size:13.5px; color:#2F6B73; line-height:1.5;">${t.depositBody}</p>
      </div>

      <div style="margin-bottom:24px;">
        <p style="margin:0 0 4px; font-weight:bold; color:#1A1D1F; font-size:14px;">${t.cancelTitle}</p>
        <p style="margin:0 0 6px; font-size:13.5px; color:#54595E; line-height:1.5;">${t.cancelBody}</p>
        <a href="${SITE_URL}/#booking" style="font-size:13.5px; color:#2F6B73;">${t.cancelLink} →</a>
      </div>

      <div style="text-align:center; padding:20px; background:#ffffff; border:1px solid #E7E5E1; border-radius:12px;">
        <p style="margin:0 0 4px; font-weight:bold; color:#1A1D1F; font-size:14px;">${t.contactTitle}</p>
        <p style="margin:0 0 14px; font-size:13.5px; color:#54595E;">${t.contactBody}</p>
        <a href="${WHATSAPP_URL}" style="display:inline-block; background:#25D366; color:#ffffff; text-decoration:none; padding:10px 22px; border-radius:100px; font-size:14px; font-weight:bold;">${t.contactBtn}</a>
      </div>
    </div>
    <div style="padding:16px 24px; text-align:center; font-size:11.5px; color:#8A9291;">
      ${t.footer}
    </div>
  </div>
  `;
}

const adminEmailHtml = (b, sawTotal) => `
    <div style="font-family:sans-serif; max-width:520px; margin:0 auto;">
      <h2 style="color:#254350;">New booking request - Casa Pura Vida</h2>
      <table style="width:100%; border-collapse:collapse; font-size:14px;">
        ${[['Name', b.name], ['Email', b.email], ['Phone', b.phone], ['Check-in', b.checkin], ['Check-out', b.checkout], ['Guests over age 2', b.guests], ['Total (incl. VAT)', b.estimatedTotal], ['Message', b.message || '-']]
    .map(([k, v]) => `<tr><td style="padding:6px 0; font-weight:bold; vertical-align:top;">${k}</td><td style="padding:6px 0;">${escapeHtml(v)}</td></tr>`).join('')}
      </table>
      ${sawTotal ? `<p style="background:#FBEFE0; border-radius:10px; padding:12px 14px; font-size:14px;">The guest's screen showed a different total: <b>${escapeHtml(sawTotal)}</b>. The total above is the right one, by the prices in your admin panel.</p>` : ''}
      <p style="margin-top:20px;"><a href="${SITE_URL}/admin" style="display:inline-block; background:#254350; color:#ffffff; text-decoration:none; padding:10px 22px; border-radius:100px; font-size:14px; font-weight:bold;">Open admin to confirm or decline</a></p>
    </div>`;

// The website shows its own message for each code, next to the field that is wrong.
const no = (status, code, error) => reply(status, { code, error });

exports.handler = safely(async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (fromAnotherSite(event)) return reply(403, { error: 'Not allowed.' });
  const data = readBody(event);
  if (!data) return reply(400, { error: 'Invalid request body.' });

  const ip = clientIp(event);
  if (ip && !(await take(`inquiry:${ip}`, 12, HOUR)).allowed) return no(429, 'many', 'Too many requests. Please try again later.');

  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const email = text(data.email, 151);
  if (!nameOk(data.name)) return no(422, 'name', 'Please enter your full name.');
  if (!emailOk(email)) return no(422, 'email', 'Please enter a valid email address.');
  if (!phoneOk(data.phone)) return no(422, 'phone', 'Please enter a valid phone number.');

  const prices = withDefaults(await getJSON('booking-data', {}));
  const guests = Number(data.guests);
  const problem = stayProblem(prices, data.checkin, data.checkout, guests);
  if (problem) return no(409, problem, 'This stay cannot be booked.');

  const domain = await mailDomain(email);
  if (domain === 'temporary') return no(422, 'email_temp', 'Please use a permanent email address.');
  if (domain === 'missing') return no(422, 'email_domain', 'This email address cannot receive mail.');

  // Last, so that a small mistake above does not use up the "I am not a robot" check.
  if (typeof data.recaptchaToken !== 'string' || !data.recaptchaToken) return no(400, 'robot', 'Missing reCAPTCHA verification.');
  if (!(await isHuman(data.recaptchaToken, ip))) return no(403, 'robot', 'reCAPTCHA verification failed.');

  const { nights, total } = quote(prices, data.checkin, data.checkout, guests);
  const lang = ['en', 'es', 'he'].includes(data.lang) ? data.lang : 'en';
  const booking = {
    id: crypto.randomBytes(8).toString('hex'), status: 'pending', createdAt: new Date().toISOString(),
    name: data.name.trim(), email, phone: data.phone.trim(),
    checkin: data.checkin, checkout: data.checkout, nights, guests: String(guests),
    estimatedTotal: `€${total.toFixed(2)} (incl. VAT, ${nights} nights, ${guests} guests)`,
    message: text(data.message, 2000), lang, history: [],
  };
  const saw = text(data.estimatedTotal, 60);
  const sawTotal = saw && !saw.startsWith(`€${total.toFixed(2)}`) ? saw : '';

  let saved = false;
  try {
    await updateJSON('bookings-data', { bookings: [] }, (d) => ({ ...d, bookings: [...(Array.isArray(d.bookings) ? d.bookings : []), booking] }));
    saved = true;
  } catch (err) {
    console.error(err); // the email below still reaches the owner
  }

  let told = false;
  try {
    await send({ to: adminEmail(), replyTo: email, subject: `New booking request: ${booking.checkin} to ${booking.checkout}`, html: adminEmailHtml(booking, sawTotal) });
    told = true;
  } catch (err) {
    console.error(err);
  }
  if (!saved && !told) return reply(502, { error: 'The request could not be sent.' });

  let guestEmailSent = false;
  try {
    const t = GUEST_EMAIL_TEXT[lang];
    await send({ to: email, replyTo: process.env.ADMIN_EMAIL, subject: t.subject(booking.checkin, booking.checkout), html: buildGuestEmailHtml(booking, lang) });
    guestEmailSent = true;
  } catch (err) {
    console.error(err);
  }
  return reply(200, { message: 'Sent.', guestEmailSent, saved });
});
