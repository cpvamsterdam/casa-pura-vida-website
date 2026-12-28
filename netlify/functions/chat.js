// The live chat. A guest reaches a chat with its secret id; the owner replies from the link in the
// email, which also carries a secret token, or closes it from the admin panel.
const crypto = require('crypto');
const { getJSON, setJSON, updateJSON } = require('./utils/storage');
const { requireSession } = require('./utils/auth-guard');
const { take, HOUR, MINUTE } = require('./utils/ratelimit');
const { send, adminEmail } = require('./utils/email');
const { reply, readBody, clientIp, fromAnotherSite, safely, escapeHtml } = require('./utils/http');

const KEY = 'chats-data';
const EMPTY = { chats: [] };
const MAX_MESSAGES = 500;
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isId = (v) => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v);
const findChat = async (id) => (isId(id) ? (await getJSON(KEY, EMPTY)).chats.find((c) => c.id === id) : undefined);

function isOwnersToken(chat, token) {
  const a = Buffer.from(String(token || ''));
  const b = Buffer.from(chat.adminToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const changeChat = (id, change) => updateJSON(KEY, EMPTY, (data) => {
  const chat = data.chats.find((c) => c.id === id);
  if (!chat) return undefined;
  change(chat);
  return data;
});

function tellOwner(chat, message) {
  const link = `${process.env.URL || 'https://casapuravidanl.com'}/chat-reply.html?chatId=${chat.id}&token=${chat.adminToken}`;
  return send({
    to: adminEmail(),
    subject: `New live chat from ${chat.customerName}`,
    html: `
    <div style="font-family:sans-serif; max-width:520px; margin:0 auto;">
      <h2 style="color:#254350;">New live chat - Casa Pura Vida</h2>
      <p><strong>${escapeHtml(chat.customerName)}</strong> started a chat.<br>${chat.contactMethod === 'phone' ? 'Phone' : 'Email'}: ${escapeHtml(chat.contactValue)}</p>
      <p style="background:#F4F2EC; border-radius:10px; padding:14px; font-style:italic;">"${escapeHtml(message)}"</p>
      <a href="${link}" style="display:inline-block; background:#254350; color:#fff; text-decoration:none; padding:12px 24px; border-radius:100px; font-weight:bold;">Open chat &amp; reply</a>
    </div>`,
  });
}

async function showChat(query) {
  const chat = await findChat(query.chatId);
  if (!chat) return reply(404, { error: 'Chat not found.' });
  // With a token this is the owner, and the token must be right; without one it is the guest.
  if (query.token && !isOwnersToken(chat, query.token)) return reply(403, { error: 'Invalid token.' });
  const field = query.token ? 'lastReadByAdmin' : 'lastReadByCustomer';
  // Written only when there is something new to mark as read, not on every look.
  if (query.markRead !== '0' && !(chat[field] >= chat.lastMessageAt)) {
    chat[field] = new Date().toISOString();
    await changeChat(chat.id, (c) => { c[field] = chat[field]; });
  }
  return reply(200, {
    chat: { customerName: chat.customerName, status: chat.status, lastReadByAdmin: chat.lastReadByAdmin || null, lastReadByCustomer: chat.lastReadByCustomer || null },
    messages: await getJSON(`chat-messages:${chat.id}`, []),
  });
}

async function startChat(body, ip) {
  const chat = {
    id: crypto.randomUUID(), customerName: text(body.customerName, 100), contactMethod: body.contactMethod, contactValue: text(body.contactValue, 150),
    adminToken: crypto.randomBytes(16).toString('hex'), status: 'open', createdAt: new Date().toISOString(),
  };
  chat.lastMessageAt = chat.createdAt;
  const message = text(body.message, 2000);
  if (!chat.customerName || !chat.contactValue || !message) return reply(400, { error: 'Missing required fields.' });
  if (!['phone', 'email'].includes(chat.contactMethod)) return reply(400, { error: 'Invalid contact method.' });
  if (ip && !(await take(`chat:${ip}`, 5, HOUR)).allowed) return reply(429, { error: 'Too many chats. Please write to us on WhatsApp.' });

  await setJSON(`chat-messages:${chat.id}`, [{ sender: 'customer', text: message, timestamp: chat.createdAt }]);
  await updateJSON(KEY, EMPTY, (data) => { data.chats.push(chat); return data; });
  // At most 30 chat emails a day, so a flood of chats can never use up the emails that bookings and
  // login codes need. Every chat is still in the admin panel.
  if ((await take('chat:emails', 30, 24 * HOUR)).allowed) await tellOwner(chat, message).catch((err) => console.error(err));
  return reply(200, { chatId: chat.id });
}

async function addMessage(body, ip) {
  const message = text(body.text, 2000);
  if (!message) return reply(400, { error: 'Missing required fields.' });
  if (!['customer', 'admin'].includes(body.sender)) return reply(400, { error: 'Invalid sender.' });
  const chat = await findChat(body.chatId);
  if (!chat) return reply(404, { error: 'Chat not found.' });
  if (body.sender === 'admin' && !isOwnersToken(chat, body.token)) return reply(403, { error: 'Invalid token.' });
  if (body.sender === 'customer' && !(await take(`chat:send:${ip || chat.id}`, 40, 10 * MINUTE)).allowed) return reply(429, { error: 'Too many messages. Please wait a few minutes.' });

  const now = new Date().toISOString();
  let full = false;
  await updateJSON(`chat-messages:${chat.id}`, [], (list) => {
    full = list.length >= MAX_MESSAGES;
    return full ? undefined : [...list, { sender: body.sender, text: message, timestamp: now }];
  });
  if (full) return reply(409, { error: 'This chat is full.' });
  await changeChat(chat.id, (c) => { c.lastMessageAt = now; });
  return reply(200, { message: 'ok' });
}

async function closeChat(body, session) {
  const chat = await findChat(body.chatId);
  if (!session && !(chat && isOwnersToken(chat, body.token))) return reply(401, { error: 'Not authenticated.' });
  if (!chat) return reply(404, { error: 'Chat not found.' });
  await changeChat(chat.id, (c) => { c.status = 'closed'; });
  return reply(200, { message: 'ok' });
}

exports.handler = safely(async (event) => {
  const session = requireSession(event);

  if (event.httpMethod === 'GET') {
    const query = event.queryStringParameters || {};
    if (query.action !== 'list') return showChat(query);
    if (!session) return reply(401, { error: 'Not authenticated.' });
    const { chats } = await getJSON(KEY, EMPTY);
    return reply(200, { chats: chats.map(({ id, customerName, contactMethod, contactValue, status, createdAt, lastMessageAt }) => ({ id, customerName, contactMethod, contactValue, status, createdAt, lastMessageAt })) });
  }

  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (fromAnotherSite(event)) return reply(403, { error: 'Not allowed.' });
  const body = readBody(event);
  if (!body) return reply(400, { error: 'Invalid request body.' });
  if (body.action === 'start') return startChat(body, clientIp(event));
  if (body.action === 'send') return addMessage(body, clientIp(event));
  if (body.action === 'close') return closeChat(body, session);
  return reply(400, { error: 'Unknown action.' });
});
