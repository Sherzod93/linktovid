// Комнаты Mini App. Сейчас — шахматы; правила — тот же движок, что и в игре кнопками.
// Вторым игроком может быть бот (id 0): его ход считается с небольшой задержкой.
// Комната живёт в памяти: перезапуск бота её обрывает.
import { chess } from '../games/chess.js';
import { rid, userName } from '../games/util.js';

const IDLE_MS = 24 * 3600 * 1000;
const rooms = new Map(); // id → комната

setInterval(() => {
  for (const [id, r] of rooms) if (Date.now() - r.touched > IDLE_MS) rooms.delete(id);
}, 3600 * 1000).unref();

export const GAMES = { chess: '♟ Shaxmat' };
export const BOT_ID = 0;
const BOT_DELAY_MS = 400; // чтобы ход человека успел отрисоваться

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
    vsBot: room.players.includes(BOT_ID),
    levels: chess.levels,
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
  if (!room.over && room.state && room.colors[room.state.c.turn()] === BOT_ID) setTimeout(() => botTurn(room).catch(console.error), BOT_DELAY_MS);
}

async function botTurn(room) {
  const s = room.state;
  if (room.over || room.colors[s.c.turn()] !== BOT_ID || chess.status(s).over) return;
  const before = s.c.history().length;
  await chess.botMove(s);
  if (room.over || s.c.history().length === before) return; // пока думал, партию сдали
  const m = s.c.history({ verbose: true }).at(-1);
  s.lastMove = { from: m.from, to: m.to, san: m.san };
  const after = chess.status(s);
  if (after.over) room.over = after;
  changed(room, after.over ? 'end' : 'move');
}

function begin(room, level) {
  const [a, b] = Math.random() < 0.5 ? room.players : [...room.players].reverse();
  room.colors = { w: a, b };
  room.state = chess.create(level);
  changed(room, 'start');
}

/** Играть с ботом: просит тот, кто ждёт соперника. */
export function addBot(room, uid, level) {
  if (room.state) return 'Oʻyin allaqachon boshlangan.';
  if (!room.players.includes(uid)) return 'Avval xonaga kiring.';
  if (!Number.isInteger(level) || !chess.levels[level]) return 'Bot kuchini tanlang.';
  room.names.set(BOT_ID, `🤖 Bot (${chess.levels[level]})`);
  room.players.push(BOT_ID);
  begin(room, level);
  return null;
}

/** Войти в комнату: первые двое — игроки, остальные смотрят. */
export function join(room, user) {
  room.names.set(user.id, userName(user));
  if (room.players.includes(user.id) || room.players.length >= 2) return;
  room.players.push(user.id);
  if (room.players.length === 2) {
    begin(room);
  } else {
    changed(room, 'join');
  }
}

export function move(room, uid, from, to) {
  const s = room.state;
  if (!s || room.over) return 'Oʻyin ketmayapti.';
  const st = chess.status(s);
  if (st.over) return 'Oʻyin tugagan.';
  if (colorOf(room, uid) !== s.c.turn()) return 'Hozir sizning navbatingiz emas.';
  if (typeof from !== 'string' || typeof to !== 'string') return 'Notoʻgʻri yurish.';
  const legal = s.c.moves({ verbose: true }).find((m) => m.from === from && m.to === to);
  if (!legal) return 'Bunday yurib boʻlmaydi.';
  const done = s.c.move({ from, to, promotion: 'q' }); // превращение — всегда в ферзя
  s.lastMove = { from, to, san: done.san };
  const after = chess.status(s);
  if (after.over) room.over = after;
  changed(room, after.over ? 'end' : 'move');
  return null;
}

export function resign(room, uid) {
  const me = colorOf(room, uid);
  if (!me || !room.state || room.over) return 'Faqat oʻzingiz oʻynayotgan oʻyinda taslim boʻlish mumkin.';
  room.over = { over: true, winner: me === 'w' ? 'b' : 'w', text: `${room.names.get(uid)} taslim boʻldi.` };
  changed(room, 'end');
  return null;
}
