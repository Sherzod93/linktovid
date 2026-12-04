// Веб-сервер Mini App: страница из public/, API комнат и поток обновлений (SSE).
// Слушает 127.0.0.1 — снаружи его открывает nginx панели по HTTPS.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyInitData } from './auth.js';
import { getRoom, view, join, move, resign, addBot, createRoom, GAMES } from './rooms.js';
import { chess } from '../games/chess.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// Заголовки безопасности — вариант правила для Telegram Mini App: без X-Frame-Options,
// встраивать страницу разрешено только Telegram.
const SECURITY = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function send(res, code, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, { ...SECURITY, 'Content-Type': type, 'Cache-Control': 'no-cache' });
  res.end(data);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 10_000) throw new Error('too big');
    chunks.push(c);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, 'Topilmadi', 'text/plain; charset=utf-8');
  try {
    const data = await fs.readFile(file);
    return send(res, 200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  } catch {
    return send(res, 404, 'Topilmadi', 'text/plain; charset=utf-8');
  }
}

/**
 * checkMember(chatId, userId) → Promise<boolean>: состоит ли человек в группе комнаты.
 */
export function createWebServer({ botToken, checkMember, isOwner }) {
  async function allowed(room, user) {
    if (isOwner(user.id) || room.players.includes(user.id)) return true;
    if (room.chatId === null) return false; // партия из чата с ботом — только её игрок
    if (!room.members.has(user.id)) room.members.set(user.id, await checkMember(room.chatId, user.id).catch(() => false));
    return room.members.get(user.id);
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/health') return send(res, 200, 'ok', 'text/plain; charset=utf-8');

      // Mini App, открытый из чата с ботом (без комнаты): уровни и новая партия с ботом
      if (url.pathname === '/api/levels') return send(res, 200, { title: GAMES.chess, levels: chess.levels });
      if (url.pathname === '/api/solo') {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST kerak.' });
        const who = verifyInitData(/^tma (.+)$/.exec(req.headers.authorization ?? '')?.[1], botToken);
        if (!who) return send(res, 401, { error: 'Oʻyinni Telegram orqali oching.' });
        if (!isOwner(who.user.id)) return send(res, 403, { error: 'Bu shaxsiy bot.' });
        const body = await readJson(req).catch(() => null);
        if (body === null) return send(res, 400, { error: 'Notoʻgʻri soʻrov.' });
        const room = createRoom({ game: 'chess', chatId: null });
        join(room, who.user);
        const error = addBot(room, who.user.id, body.level);
        if (error) return send(res, 409, { error });
        return send(res, 200, view(room, who.user.id));
      }

      const m = /^\/api\/room\/([a-z0-9]+)\/(stream|join|move|resign|bot)$/.exec(url.pathname);
      if (!m) {
        if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Bunday manzil yoʻq.' });
        if (req.method !== 'GET') return send(res, 405, { error: 'Bu usul qoʻllab-quvvatlanmaydi.' });
        return serveStatic(req, res);
      }

      const auth = /^tma (.+)$/.exec(req.headers.authorization ?? '');
      const who = verifyInitData(auth?.[1], botToken);
      if (!who) return send(res, 401, { error: 'Oʻyinni Telegram orqali oching.' });
      const room = getRoom(m[1]);
      if (!room) return send(res, 404, { error: 'Xona topilmadi yoki oʻyin tugagan.' });
      if (!(await allowed(room, who.user))) return send(res, 403, { error: 'Xona faqat guruh aʼzolari uchun.' });
      const uid = who.user.id;
      const [, , action] = m;

      if (action === 'stream') {
        if (req.method !== 'GET') return send(res, 405, { error: 'GET kerak.' });
        res.writeHead(200, { ...SECURITY, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
        const sub = { uid, send: (v) => res.write(`data: ${JSON.stringify(v)}\n\n`) };
        room.subs.add(sub);
        sub.send(view(room, uid));
        const ping = setInterval(() => res.write(': ping\n\n'), 25_000); // чтобы прокси не рвал соединение
        req.on('close', () => {
          clearInterval(ping);
          room.subs.delete(sub);
        });
        return;
      }

      if (req.method !== 'POST') return send(res, 405, { error: 'POST kerak.' });
      const body = await readJson(req).catch(() => null);
      if (body === null) return send(res, 400, { error: 'Notoʻgʻri soʻrov.' });
      let error = null;
      if (action === 'join') join(room, who.user);
      if (action === 'move') error = move(room, uid, body.from, body.to);
      if (action === 'resign') error = resign(room, uid);
      if (action === 'bot') error = addBot(room, uid, body.level);
      if (error) return send(res, 409, { error });
      return send(res, 200, view(room, uid));
    } catch (e) {
      console.error('web:', e);
      if (!res.headersSent) send(res, 500, { error: 'Server xatosi.' });
    }
  });
}
