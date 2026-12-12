// Комнаты Mini App: шахматы, шашки, бура, мафия. Правила каждой игры — в adapters.js,
// здесь общее: кто в комнате, начало, ходы, сдача, боты и рассылка обновлений.
// Боты ходят с небольшой задержкой, чтобы ход человека (и каждого бота) успел отрисоваться.
// Комната живёт в памяти: перезапуск бота её обрывает.
import { ADAPTERS, BOT_ID, isBot } from './adapters.js';
import { rid, userName } from '../games/util.js';

const IDLE_MS = 24 * 3600 * 1000;
const BOT_DELAY_MS = 400;
const BURA_BOT_DELAY_MS = 1600; // в буре ботов несколько — каждый ход должно быть видно (владелец: 0,9 с — слишком быстро)
const MAFIA_BOT_DELAY_MS = 2500; // в мафии бот «думает», ночь не кончается мгновенно
const botDelay = (game) => ({ bura: BURA_BOT_DELAY_MS, mafia: MAFIA_BOT_DELAY_MS })[game] ?? BOT_DELAY_MS;
const rooms = new Map(); // id → комната

setInterval(() => {
  for (const [id, r] of rooms) if (Date.now() - r.touched > IDLE_MS) rooms.delete(id);
}, 3600 * 1000).unref();

export const GAMES = Object.fromEntries(Object.entries(ADAPTERS).map(([key, a]) => [key, a.title]));
export { BOT_ID };

/** Что показать в меню Mini App: игры, их уровни ботов и сколько игроков. */
export const gameList = () =>
  Object.entries(ADAPTERS).map(([key, a]) => ({ key, title: a.title, levels: a.levels, min: a.min, max: a.max, soloBots: a.soloBots ?? null }));

export function createRoom({ game, chatId }) {
  if (!ADAPTERS[game]) throw new Error(`нет игры ${game}`);
  const room = {
    id: rid() + rid(), game, chatId, msgId: null, creator: null, bots: 0,
    players: [], names: new Map(), colors: null, state: null, over: null, botPending: false, botBusy: false, timer: null, timerAt: 0,
    undo: [], // игра с ботом: позиции в начале моих ходов — для «Qaytarish»
    subs: new Set(), members: new Map(), bosses: new Set(), touched: Date.now(), onChange: null,
  };
  rooms.set(room.id, room);
  return room;
}

export const getRoom = (id) => rooms.get(id);
const rules = (room) => ADAPTERS[room.game];

/** Что видит конкретный игрок или зритель. */
export function view(room, uid) {
  const a = rules(room);
  const base = {
    id: room.id,
    game: room.game,
    title: a.title,
    you: { id: uid, color: a.colorOf?.(room, uid) ?? null, player: room.players.includes(uid), creator: uid === room.creator || room.bosses.has(uid) },
    waiting: room.players.map((id) => room.names.get(id)),
    vsBot: room.players.some(isBot),
    canUndo: canUndo(room, uid),
    levels: a.levels,
    min: a.min,
    max: a.max,
  };
  if (!room.state) return { ...base, phase: 'waiting' };
  const st = room.over ?? a.status(room);
  return { ...base, phase: st.over ? 'over' : 'playing', ...a.view(room, uid, st) };
}

/** Строки для сообщения комнаты в группе: игроки и итог. */
export const summary = (room) => rules(room).summary(room);

function changed(room, event) {
  room.touched = Date.now();
  noteTurn(room);
  for (const sub of room.subs) sub.send(view(room, sub.uid));
  room.onChange?.(room, event);
  const a = rules(room);
  if (!room.over && room.state && !room.botPending && isBot(a.turnId(room))) {
    room.botPending = true;
    setTimeout(() => botStep(room).catch(console.error), botDelay(room.game));
  }
  // фаза по времени (мафия): кончилась — итог фазы и рассылка
  const at = !room.over && room.state && a.deadline ? a.deadline(room) : null;
  if (at !== room.timerAt) {
    clearTimeout(room.timer);
    room.timerAt = at;
    room.timer = at ? setTimeout(() => phaseTimeout(room, at), Math.max(0, at - Date.now())) : null;
    room.timer?.unref?.();
  }
}

function phaseTimeout(room, at) {
  const a = rules(room);
  if (room.over || room.timerAt !== at) return;
  room.timerAt = null;
  a.timeout(room);
  settle(room, 'move');
}

async function botStep(room) {
  room.botPending = false;
  const a = rules(room);
  if (room.over || a.status(room).over || !isBot(a.turnId(room))) return;
  room.botBusy = true; // пока бот думает, отменять ход нельзя: он допишет ход в восстановленную позицию
  try {
    if ((await a.botAct(room)) === false) return;
  } finally {
    room.botBusy = false;
  }
  settle(room, 'move');
}

// ---------- отмена хода в игре с ботами (шахматы, шашки, бура) ----------
// В начале каждого моего хода запоминается позиция. «Qaytarish» возвращает последнюю запомненную,
// отличную от текущей: мой ход и ответ бота отменяются вместе; нажать ещё — на ход раньше.
// только против ботов: человек за столом один, иначе откат отменил бы ходы другого человека
const undoable = (room) => Boolean(rules(room).snapshot) && room.players.some(isBot) && room.players.filter((id) => !isBot(id)).length === 1 && room.state;
const humanTurn = (room) => !isBot(rules(room).turnId(room));

function noteTurn(room) {
  if (!undoable(room) || room.over || !humanTurn(room)) return;
  const a = rules(room);
  const key = a.posKey(room);
  if (room.undo.at(-1)?.key === key) return;
  room.undo.push({ key, snap: a.snapshot(room) });
  if (room.undo.length > 300) room.undo.shift();
}

function canUndo(room, uid) {
  if (!undoable(room) || !room.players.includes(uid) || isBot(uid)) return false;
  const key = rules(room).posKey(room);
  return room.undo.some((u) => u.key !== key);
}

export function undo(room, uid) {
  if (!undoable(room) || !room.players.includes(uid)) return 'Yurishni faqat bot bilan oʻyinda qaytarish mumkin.';
  if (room.botBusy) return 'Bot oʻylayapti — biroz kuting.';
  const a = rules(room);
  const key = a.posKey(room);
  while (room.undo.length && room.undo.at(-1).key === key) room.undo.pop();
  const to = room.undo.at(-1);
  if (!to) return 'Qaytaradigan yurish yoʻq.';
  a.restore(room, to.snap);
  room.over = null; // мат или сдача — тоже отменяются
  settle(room, 'move');
  return null;
}

/** После хода: партия кончилась — запомнить итог; разослать обновление. */
function settle(room, event) {
  const st = room.over ?? rules(room).status(room);
  if (st.over) room.over = st;
  changed(room, st.over ? 'end' : event);
}

function begin(room, level) {
  rules(room).begin(room, level);
  room.over = null;
  room.undo = [];
  changed(room, 'start');
}

/** Войти в комнату: пока есть места и игра не началась — игроком, иначе зрителем. */
export function join(room, user) {
  const a = rules(room);
  room.names.set(user.id, userName(user));
  if (room.state || room.players.includes(user.id) || room.players.length >= a.max) return;
  room.players.push(user.id);
  room.creator ??= user.id;
  if (a.autoStart && room.players.length === a.max) begin(room);
  else changed(room, 'join');
}

/**
 * Добавить бота. Шахматы и шашки: бот — соперник, партия начинается сразу на уровне level.
 * Бура: бот занимает место за столом, начинает игру создатель кнопкой «Boshlash».
 * boss — владелец бота: ему можно то же, что создателю комнаты.
 */
export function addBot(room, uid, level, boss = false) {
  const a = rules(room);
  if (room.state) return 'Oʻyin allaqachon boshlangan.';
  if (!room.players.includes(uid)) return 'Avval xonaga kiring.';
  if (a.levels) {
    if (room.players.length !== 1) return 'Xonada ikkinchi oʻyinchi bor.';
    if (!Number.isInteger(level) || !a.levels[level]) return 'Bot kuchini tanlang.';
    room.names.set(BOT_ID, `🤖 Bot (${a.levels[level]})`);
    room.players.push(BOT_ID);
    begin(room, level);
    return null;
  }
  if (uid !== room.creator && !boss) return 'Botni xonani ochgan odam qoʻshadi.';
  if (room.players.length >= a.max) return `Joy yoʻq: koʻpi bilan ${a.max} kishi.`;
  room.bots++;
  room.names.set(-room.bots, `🤖 Bot ${room.bots}`);
  room.players.push(-room.bots);
  changed(room, 'join');
  return null;
}

/** Начать игру, где игроков набирают (бура). */
export function start(room, uid, boss = false) {
  const a = rules(room);
  if (room.state) return 'Oʻyin allaqachon boshlangan.';
  if (a.autoStart) return 'Oʻyin ikkinchi oʻyinchi kelganda oʻzi boshlanadi.';
  if (uid !== room.creator && !boss) return 'Faqat xonani ochgan odam boshlaydi.';
  if (room.players.length < a.min) return `Kamida ${a.min} oʻyinchi kerak (bot ham qoʻshsa boʻladi).`;
  begin(room);
  return null;
}

/** Ход: body — { from, to } в шахматах, { cell } в шашках, { cards } в буре, { target } в мафии. */
export function act(room, uid, body) {
  const a = rules(room);
  if (!room.state || room.over) return 'Oʻyin ketmayapti.';
  if (a.status(room).over) return 'Oʻyin tugagan.';
  if (!a.simultaneous && a.turnId(room) !== uid) return 'Hozir sizning navbatingiz emas.';
  const error = a.act(room, uid, body ?? {});
  if (error) return error;
  settle(room, 'move');
  return null;
}

/** Прежнее имя для хода в шахматах. */
export const move = (room, uid, from, to) => act(room, uid, { from, to });

export function resign(room, uid) {
  if (!room.state || room.over) return 'Faqat oʻzingiz oʻynayotgan oʻyinda taslim boʻlish mumkin.';
  const error = rules(room).resign(room, uid);
  if (error) return error;
  settle(room, 'move');
  return null;
}
