// Комнаты Mini App. Сейчас — шахматы; правила — тот же движок, что и в игре кнопками.
// Комната живёт в памяти: перезапуск бота её обрывает.
import { chess } from '../games/chess.js';
import { rid, userName } from '../games/util.js';

const IDLE_MS = 24 * 3600 * 1000;
const rooms = new Map(); // id → комната

setInterval(() => {
  for (const [id, r] of rooms) if (Date.now() - r.touched > IDLE_MS) rooms.delete(id);
}, 3600 * 1000).unref();

export const GAMES = { chess: '♟ Шахматы' };

export function createRoom({ game, chatId }) {
  const room = {
    id: rid() + rid(), game, chatId, msgId: null,
    players: [], names: new Map(), colors: null, state: null, over: null,
    subs: new Set(), members: new Map(), touched: Date.now(), onChange: null,
  };
  rooms.set(room.id, room);
  return room;
}

export const getRoom = (id) => rooms.get(id);

function colorOf(room, uid) {
  if (!room.colors) return null;
  return room.colors.w === uid ? 'w' : room.colors.b === uid ? 'b' : null;
}

/** Что видит конкретный игрок или зритель. */
export function view(room, uid) {
  const s = room.state;
  const me = colorOf(room, uid);
  const base = {
    id: room.id,
    game: room.game,
    title: GAMES[room.game],
    you: { id: uid, color: me, player: room.players.includes(uid) },
    waiting: room.players.map((id) => room.names.get(id)),
  };
  if (!s) return { ...base, phase: 'waiting' };
  const st = room.over ?? chess.status(s);
  const turn = s.c.turn();
  const myTurn = !st.over && me === turn;
  return {
    ...base,
    phase: st.over ? 'over' : 'playing',
    players: { w: { id: room.colors.w, name: room.names.get(room.colors.w) }, b: { id: room.colors.b, name: room.names.get(room.colors.b) } },
    fen: s.c.fen(),
    turn,
    check: s.c.inCheck(),
    last: s.lastMove ?? null,
    history: s.c.history(),
    legal: myTurn ? s.c.moves({ verbose: true }).map((m) => ({ from: m.from, to: m.to })) : [],
    status: { over: st.over, winner: st.winner ?? null, text: st.text },
  };
}

function changed(room, event) {
  room.touched = Date.now();
  for (const sub of room.subs) sub.send(view(room, sub.uid));
  room.onChange?.(room, event);
}

/** Войти в комнату: первые двое — игроки, остальные смотрят. */
export function join(room, user) {
  room.names.set(user.id, userName(user));
  if (room.players.includes(user.id) || room.players.length >= 2) return;
  room.players.push(user.id);
  if (room.players.length === 2) {
    const [a, b] = Math.random() < 0.5 ? room.players : [...room.players].reverse();
    room.colors = { w: a, b };
    room.state = chess.create();
    changed(room, 'start');
  } else {
    changed(room, 'join');
  }
}

export function move(room, uid, from, to) {
  const s = room.state;
  if (!s || room.over) return 'Партия не идёт.';
  const st = chess.status(s);
  if (st.over) return 'Партия окончена.';
  if (colorOf(room, uid) !== s.c.turn()) return 'Сейчас не ваш ход.';
  if (typeof from !== 'string' || typeof to !== 'string') return 'Неверный ход.';
  const legal = s.c.moves({ verbose: true }).find((m) => m.from === from && m.to === to);
  if (!legal) return 'Так ходить нельзя.';
  const done = s.c.move({ from, to, promotion: 'q' }); // превращение — всегда в ферзя
  s.lastMove = { from, to, san: done.san };
  const after = chess.status(s);
  if (after.over) room.over = after;
  changed(room, after.over ? 'end' : 'move');
  return null;
}

export function resign(room, uid) {
  const me = colorOf(room, uid);
  if (!me || !room.state || room.over) return 'Сдаться можно только в своей идущей партии.';
  room.over = { over: true, winner: me === 'w' ? 'b' : 'w', text: `Партию сдал(а) ${room.names.get(uid)}.` };
  changed(room, 'end');
  return null;
}
