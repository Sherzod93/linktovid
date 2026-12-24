// Веб-сервер Mini App: страница из public/, API комнат и поток обновлений (SSE).
// Слушает 127.0.0.1 — снаружи его открывает nginx панели по HTTPS.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyInitData } from './auth.js';
import { getRoom, view, broadcast, seen, setTimeControl, setCategory, join, act, resign, undo, rematch, setAuto, suggest, addBot, start, createRoom, GAMES, gameList, aim, lastAim } from './rooms.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8' };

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
    // сторонние библиотеки (vendor/ — 3D-доска, ~1 МБ) не меняются: браузер держит их неделю
    if (rel.startsWith('vendor/')) {
      res.writeHead(200, { ...SECURITY, 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'public, max-age=604800' });
      return res.end(data);
    }
    return send(res, 200, data, TYPES[path.extname(file)] ?? 'application/octet-stream');
  } catch {
    return send(res, 404, 'Topilmadi', 'text/plain; charset=utf-8');
  }
}

/**
 * checkMember(chatId, userId) → Promise<boolean>: состоит ли человек в группе комнаты.
 * admin — управление доступом для страницы admin.html (только владелец): { list(), act(body) }.
 */
export function createWebServer({ botToken, checkMember, isOwner, admin = null }) {
  async function allowed(room, user) {
    if (isOwner(user.id)) {
      room.bosses.add(user.id); // владельцу видны кнопки создателя комнаты (боты, «Boshlash»)
      return true;
    }
    if (room.players.includes(user.id)) return true;
    if (room.chatId === null) return false; // партия из чата с ботом — только её игрок
    if (!room.members.has(user.id)) room.members.set(user.id, await checkMember(room.chatId, user.id).catch(() => false));
    return room.members.get(user.id);
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/health') return send(res, 200, 'ok', 'text/plain; charset=utf-8');

      // Mini App, открытый из чата с ботом (без комнаты): меню игр и новая партия с ботами
      if (url.pathname === '/api/levels') return send(res, 200, { games: gameList() });
      if (url.pathname === '/api/solo') {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST kerak.' });
        const who = verifyInitData(/^tma (.+)$/.exec(req.headers.authorization ?? '')?.[1], botToken);
        if (!who) return send(res, 401, { error: 'Oʻyinni Telegram orqali oching.' });
        if (!isOwner(who.user.id)) return send(res, 403, { error: 'Bu shaxsiy bot.' });
        const body = await readJson(req).catch(() => null);
        if (body === null) return send(res, 400, { error: 'Notoʻgʻri soʻrov.' });
        const game = body.game ?? 'chess';
        if (!GAMES[game]) return send(res, 400, { error: 'Bunday oʻyin yoʻq.' });
        const info = gameList().find((g) => g.key === game);
        const range = info.soloBots; // бура, мафия: сколько ботов за столом
        const bots = range ? body.bots : null;
        if (bots !== null && !(Number.isInteger(bots) && bots >= range[0] && bots <= range[1])) return send(res, 409, { error: `Botlar sonini tanlang: ${range[0]}–${range[1]}.` });
        const room = createRoom({ game, chatId: null });
        join(room, who.user);
        if (info.tcs?.some((t) => t.key === body.tc)) room.tc = body.tc;
        if (info.cats?.some((c) => c.key === body.cat)) room.cat = body.cat;
        let error = null;
        if (info.noBots) error = start(room, who.user.id, true); // викторина: играет один, без ботов
        else if (bots === null) error = addBot(room, who.user.id, body.level, true);
        else {
          for (let i = 0; i < bots; i++) addBot(room, who.user.id, body.level ?? null, true);
          error = start(room, who.user.id, true);
        }
        if (error) return send(res, 409, { error });
        return send(res, 200, view(room, who.user.id));
      }

      // страница управления доступом: группы и люди, которым можно пользоваться ботом
      // фото группы или человека для страницы управления — только владельцу
      if (url.pathname === '/api/admin/photo') {
        const who = verifyInitData(/^tma (.+)$/.exec(req.headers.authorization ?? '')?.[1], botToken);
        if (!who || !isOwner(who.user.id) || !admin?.photo) return send(res, 403, { error: 'Ruxsat yoʻq.' });
        const id = Number(url.searchParams.get('id'));
        if (!Number.isSafeInteger(id) || id === 0) return send(res, 400, { error: 'ID notoʻgʻri.' });
        const data = await admin.photo(id);
        if (!data) return send(res, 404, { error: 'Rasm yoʻq.' });
        res.writeHead(200, { ...SECURITY, 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=21600' });
        return res.end(data);
      }

      if (url.pathname === '/api/admin') {
        const who = verifyInitData(/^tma (.+)$/.exec(req.headers.authorization ?? '')?.[1], botToken);
        if (!who) return send(res, 401, { error: 'Sahifani Telegram orqali oching.' });
        if (!isOwner(who.user.id) || !admin) return send(res, 403, { error: 'Bu sahifa faqat bot egasi uchun.' });
        if (req.method === 'GET') return send(res, 200, await admin.list());
        if (req.method !== 'POST') return send(res, 405, { error: 'GET yoki POST kerak.' });
        const body = await readJson(req).catch(() => null);
        if (body === null) return send(res, 400, { error: 'Notoʻgʻri soʻrov.' });
        const error = await admin.act(body, who.user);
        if (error) return send(res, 409, { error });
        return send(res, 200, await admin.list());
      }

      const m = /^\/api\/room\/([a-z0-9]+)\/(stream|join|move|aim|resign|undo|rematch|auto|hint|bot|start|tc|cat)$/.exec(url.pathname);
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
        // прицел соперника — отдельным коротким сообщением: состояние комнаты с ударом весит до 30 КБ
        const sub = { uid, send: (v) => res.write(`data: ${JSON.stringify(v)}\n\n`), aim: (a) => res.write(`aim: ${JSON.stringify(a)}\n\n`) };
        room.subs.add(sub);
        seen(room, uid); // вернулся — следующее уведомление снова можно
        broadcast(room); // остальные видят нового зрителя
        const now = lastAim(room);
        if (now) sub.aim(now);
        const ping = setInterval(() => res.write(': ping\n\n'), 25_000); // чтобы прокси не рвал соединение
        req.on('close', () => {
          clearInterval(ping);
          room.subs.delete(sub);
          broadcast(room);
        });
        return;
      }

      if (req.method !== 'POST') return send(res, 405, { error: 'POST kerak.' });
      const body = await readJson(req).catch(() => null);
      if (body === null) return send(res, 400, { error: 'Notoʻgʻri soʻrov.' });
      if (action === 'aim') {
        aim(room, uid, body); // устаревший прицел просто не рассылается — игроку об этом знать незачем
        return send(res, 200, {});
      }
      let error = null;
      if (action === 'join') join(room, who.user);
      if (action === 'move') error = act(room, uid, body);
      if (action === 'resign') error = resign(room, uid);
      if (action === 'undo') error = undo(room, uid, body.answer);
      if (action === 'rematch') error = rematch(room, uid);
      if (action === 'auto') error = isOwner(uid) ? setAuto(room, uid, body.on === true, body.level) : 'Ruxsat yoʻq.';
      if (action === 'hint') error = isOwner(uid) ? await suggest(room, uid) : 'Ruxsat yoʻq.'; // подсказка — только владельцу
      if (action === 'bot') error = addBot(room, uid, body.level, isOwner(uid));
      if (action === 'start') error = start(room, uid, isOwner(uid));
      if (action === 'tc') error = setTimeControl(room, uid, body.tc, isOwner(uid));
      if (action === 'cat') error = setCategory(room, uid, body.cat, isOwner(uid));
      if (error) return send(res, 409, { error });
      return send(res, 200, view(room, uid));
    } catch (e) {
      console.error('web:', e);
      if (!res.headersSent) send(res, 500, { error: 'Server xatosi.' });
    }
  });
}
