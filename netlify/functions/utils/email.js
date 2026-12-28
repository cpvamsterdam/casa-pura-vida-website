// All email goes out through Resend (https://resend.com). Needs RESEND_API_KEY and ADMIN_EMAIL.
const { emailOk } = require('./contact');

async function send({ to, subject, html, replyTo }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_API_KEY is not set.');
  // One address only: a list here would turn a form into a mass mailer.
  if (to !== process.env.ADMIN_EMAIL && !emailOk(to)) throw new Error('Not a single valid email address.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.FROM_EMAIL || 'onboarding@resend.dev',
      to,
      ...(replyTo ? { reply_to: replyTo } : {}),
      subject: String(subject).replace(/\s+/g, ' ').slice(0, 180),
      html,
    }),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

const adminEmail = () => {
  if (!process.env.ADMIN_EMAIL) throw new Error('ADMIN_EMAIL is not set.');
  return process.env.ADMIN_EMAIL;
};

function sendOtpEmail(code) {
  return send({
    to: adminEmail(),
    subject: `Casa Pura Vida admin login code: ${code}`,
    html: `
        <div style="font-family:sans-serif; max-width:400px; margin:0 auto;">
          <h2 style="color:#254350;">Admin login verification</h2>
          <p>Your one-time code is:</p>
          <p style="font-size:32px; font-weight:bold; letter-spacing:6px; color:#1A1D1F;">${code}</p>
          <p style="color:#54595E; font-size:13px;">This code expires in 5 minutes. If you didn't request this, someone else knows your admin password. Change it.</p>
        </div>
      `,
  });
}

module.exports = { send, adminEmail, sendOtpEmail };
