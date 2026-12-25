// «Сервер» внутри телефона: те же комнаты и правила, что у бота. Клиентов двое: me — экран этого телефона,
// peer — телефон партнёра. Сообщения одинаковые для обоих:
//   ← { t: 'req', id, path, body }   → { t: 'res', id, code, body }
//   ← { t: 'open', id, path }        → { t: 'data', id, chunk } …   поток обновлений комнаты
//   ← { t: 'close', id }             → { t: 'close', id }
import { getRoom, createRoom, start, view, broadcast, gameList, aim, lastAim, GAMES } from './web/rooms.js';
import { soloGame, roomAction } from './web/api.js';

export const PARTY = 'party'; // chatId комнаты, открытой партнёру
/** Игры вдвоём по Bluetooth. */
export const PARTY_GAMES = ['checkers', 'chess', 'billiards', 'bowling', 'bura'];
/** Игры с ботом без интернета: вопросы викторины пишет ИИ — её здесь нет. */
const offline = (g) => g.key !== 'millioner';

const cleanUser = (u) => {
  if (!Number.isSafeInteger(u?.id) || u.id <= 0) throw new Error('нет игрока');
  return { id: u.id, first_name: String(u.first_name ?? '').trim().slice(0, 24) || 'Oʻyinchi' };
};

/** send(client, message) — отправить клиенту 'me' или 'peer'. */
export function createHost(send) {
  const streams = new Map(); // `${client}:${id}` → закрыть

  const close = (key) => {
    streams.get(key)?.();
    streams.delete(key);
  };

  async function answer(client, user, path, body) {
    if (path === '/api/levels') return { code: 200, body: { games: gameList().filter(offline) } };
    if (client === 'me' && path === '/api/solo') return soloGame(user, body);
    if (client === 'me' && path === '/api/party') {
      if (!PARTY_GAMES.includes(body.game) || !GAMES[body.game]) return { code: 400, body: { error: 'Bunday oʻyin yoʻq.' } };
      return { code: 200, body: { id: createRoom({ game: body.game, chatId: PARTY }).id } };
    }
    const m = /^\/api\/room\/([a-z0-9]+)\/(join|move|aim|resign|undo|rematch|bot|start|tc|cat)$/.exec(path);
    const room = m && getRoom(m[1]);
    // партнёру — только общий стол: партии хозяина с ботом ему не видны
    if (!room || (client === 'peer' && room.chatId !== PARTY)) return { code: 404, body: { error: 'Oʻyin topilmadi yoki tugagan.' } };
    if (m[2] === 'aim') {
      aim(room, user.id, body);
      return { code: 200, body: {} };
    }
    const res = await roomAction(room, user, m[2], body);
    // за общим столом двое — начинаем сразу, кнопка «Boshlash» и боты не нужны
    if (m[2] === 'join' && room.chatId === PARTY && !room.state && room.players.length === 2) {
      start(room, room.creator);
      return { code: 200, body: view(room, user.id) };
    }
    return res;
  }

  function open(client, user, id, path) {
    const room = getRoom(/^\/api\/room\/([a-z0-9]+)\/stream$/.exec(path)?.[1]);
    if (!room || (client === 'peer' && room.chatId !== PARTY)) return send(client, { t: 'res', id, code: 404, body: { error: 'Oʻyin topilmadi yoki tugagan.' } });
    const chunk = (text) => send(client, { t: 'data', id, chunk: text });
    const sub = { uid: user.id, send: (v) => chunk(`data: ${JSON.stringify(v)}\n\n`), aim: (a) => chunk(`aim: ${JSON.stringify(a)}\n\n`) };
    room.subs.add(sub);
    streams.set(`${client}:${id}`, () => {
      room.subs.delete(sub);
      broadcast(room);
    });
    send(client, { t: 'res', id, code: 200 });
    broadcast(room);
    const now = lastAim(room);
    if (now) sub.aim(now);
  }

  return {
    async receive(client, who, m) {
      if (m?.t === 'close') return close(`${client}:${m.id}`);
      if (m?.t !== 'req' && m?.t !== 'open') return;
      try {
        const user = cleanUser(who);
        if (m.t === 'open') return open(client, user, m.id, String(m.path));
        const { code, body } = await answer(client, user, String(m.path), m.body ?? {});
        send(client, { t: 'res', id: m.id, code, body });
      } catch (e) {
        console.error('игра:', e);
        send(client, { t: 'res', id: m.id, code: 500, body: { error: 'Xato.' } });
      }
    },
    /** Партнёр отключился: его потоки закрываем, партия остаётся — вернётся и продолжит. */
    drop(client) {
      for (const key of [...streams.keys()]) if (key.startsWith(`${client}:`)) close(key);
    },
  };
}
