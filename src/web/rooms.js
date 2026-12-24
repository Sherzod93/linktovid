// Комнаты Mini App: шахматы, шашки, бура, мафия, викторина. Правила каждой игры — в adapters.js,
// здесь общее: кто в комнате, начало, ходы, сдача, боты и рассылка обновлений.
// Боты ходят с небольшой задержкой, чтобы ход человека (и каждого бота) успел отрисоваться.
// Комнаты живут в памяти и, если вызван persistRooms, сохраняются в файл: перезапуск бота
// (выкатка) партии не обрывает — после старта они продолжаются с той же позиции.
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { ADAPTERS, BOT_ID, isBot } from './adapters.js';
import { aimOf } from '../games/billiards.js';
import { rid, userName } from '../games/util.js';

const IDLE_MS = 24 * 3600 * 1000;
const BOT_DELAY_MS = 1500; // шахматы, шашки: бот «думает» 1,5 с (владелец: 0,4 с — слишком быстро)
const BURA_BOT_DELAY_MS = 2200; // в буре ботов несколько — каждый ход должно быть видно (владелец: 1,6 с — всё ещё быстро)
const MAFIA_BOT_DELAY_MS = 2500; // в мафии бот «думает», ночь не кончается мгновенно
// боулинг: бот ждёт, пока у всех доиграет прошлый бросок (кадры по 20 в секунду, 1,3 с посмотреть, что стоит)
const bowlingDelay = (room) => (room.state?.last ? room.state.last.frames.length * 50 + 2800 : 1500);
// бильярд: дождаться, пока у людей доиграет анимация удара (кадры по 40 мс)
const billiardsDelay = (room) => (room.state?.last ? room.state.last.frames.length * 40 + 1800 : 1500);
const botDelay = (room) => (room.game === 'bowling' ? bowlingDelay(room) : room.game === 'billiards' ? billiardsDelay(room) : ({ bura: BURA_BOT_DELAY_MS, mafia: MAFIA_BOT_DELAY_MS })[room.game] ?? BOT_DELAY_MS);
const rooms = new Map(); // id → комната

// Автопилот владельца (шахматы, шашки): в его ход играет бот выбранного уровня (по умолчанию сильнейший),
// с паузой «как человек». Включённый автопилот и уровень помнятся за человеком (data/rooms.json).
// Соперник об этом не узнаёт. Подсказка хода («Maslahat») — тоже только владельцу.
const autoUsers = new Map(); // id → номер уровня или null (сильнейший)
const AUTO_FORCED_MS = [1200, 2500]; // единственный ход — «думает» недолго
const AUTO_OPENING_MS = [1500, 4000]; // начало партии — быстрее
const AUTO_MS = [2500, 8000]; // обычный ход
const AUTO_LONG_MS = [4000, 10000]; // иногда задумывается дольше — добавка
const AUTO_LONG_CHANCE = 0.25;
const between = ([lo, hi]) => lo + Math.random() * (hi - lo);

setInterval(() => {
  for (const [id, r] of rooms) if (Date.now() - r.touched > IDLE_MS) rooms.delete(id);
}, 3600 * 1000).unref();

export const GAMES = Object.fromEntries(Object.entries(ADAPTERS).map(([key, a]) => [key, a.title]));
export { BOT_ID };

/** Что показать в меню Mini App: игры, их уровни ботов и сколько игроков. */
export const gameList = () =>
  Object.entries(ADAPTERS).map(([key, a]) => ({ key, title: a.title, levels: a.levels, botLevels: a.botLevels ?? null, tcs: a.timeControls ?? null, cats: a.categories ?? null, min: a.min, max: a.max, soloBots: a.soloBots ?? null, noBots: Boolean(a.noBots) }));

export function createRoom({ game, chatId }) {
  if (!ADAPTERS[game]) throw new Error(`нет игры ${game}`);
  const room = {
    id: rid() + rid(), game, chatId, msgId: null, creator: null, bots: 0,
    players: [], names: new Map(), colors: null, state: null, over: null, botPending: false, botBusy: false, timer: null, timerAt: 0,
    undo: [], undoAsk: null, undoNo: null, // «Qaytarish»: позиции в начале ходов людей, запрос сопернику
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
    // запрос отката в партии двух людей: кто просит и мой ли это запрос; отказ — только просившему
    undoAsk: room.undoAsk ? { by: room.names.get(room.undoAsk.by), mine: room.undoAsk.by === uid } : null,
    undoNo: room.undoNo?.by === uid,
    rematch: rematchView(room, uid),
    tally: tallyView(room), // общий счёт партий комнаты: null, пока не сыграно ни одной
    auto: canAuto(room, uid) ? autoUsers.has(uid) : null, // null — кнопки автопилота нет
    autoLevel: canAuto(room, uid) ? autoLevelOf(room, uid) : null, // уровень автопилота (номер в levels)
    hint: canAuto(room, uid) && room.hint?.uid === uid && room.hint.key === rules(room).posKey(room) ? room.hint.move : null,
    levels: a.levels,
    botLevels: a.botLevels ?? null,
    tcs: a.timeControls ?? null, // шахматы: режимы часов; tc — выбранный
    tc: room.tc ?? 'none',
    cats: a.categories ?? null, // викторина: категории вопросов; cat — выбранная
    cat: a.categories ? (room.cat ?? a.categories[0].key) : null,
    min: a.min,
    max: a.max,
    noBots: Boolean(a.noBots),
    // зрители: открыли комнату, но не играют (каждый один раз, хоть с двух устройств)
    viewers: [...new Set([...room.subs].map((s) => s.uid))].filter((id) => !room.players.includes(id)).map((id) => room.names.get(id) ?? 'Mehmon'),
  };
  if (!room.state) return { ...base, phase: 'waiting' };
  const st = room.over ?? a.status(room);
  // шансы белых, %: игра кончилась — 100, 0 или 50; не досчитали ещё ни разу — 50
  const winW = a.evaluate ? (st.over ? (st.winner === 'w' ? 100 : st.winner === 'b' ? 0 : 50) : room.eval?.w ?? 50) : null;
  return { ...base, phase: st.over ? 'over' : 'playing', ...a.view(room, uid, st), winW };
}

/** Строки для сообщения комнаты в группе: игроки и итог. */
export const summary = (room) => rules(room).summary(room);

// ---------- уведомления в личку тем, кого нет в комнате (владелец, 22.12.2026) ----------
// «Нет в комнате» — нет открытого потока: Mini App закрыт или свёрнут (app.js рвёт поток, когда страница скрыта).
// Создателю — когда кто-то зашёл в его комнату (пора начинать); игроку — когда игра началась и когда настал его ход.
// Одно уведомление, пока человек не вернётся: room.pinged[uid] снимает seen() при открытии потока.
let notifier = null;
/** fn(room, uid, kind: 'join' | 'start' | 'turn', who) — отправить; ошибки — забота fn. */
export function setNotifier(fn) {
  notifier = fn;
}
const online = (room, uid) => [...room.subs].some((s) => s.uid === uid);
export function seen(room, uid) {
  if (room.pinged) delete room.pinged[uid];
}
// через PING_MS: только что зашедший (или сходивший) игрок успевает открыть поток — ему писать не нужно
export const PING_MS = { value: 4000 };
function ping(room, uid, kind, who) {
  if (!notifier || isBot(uid)) return;
  const t = setTimeout(() => {
    if (online(room, uid) || room.over) return;
    if (kind === 'turn' && rules(room).turnId(room) !== uid) return; // уже сходил
    room.pinged ??= {};
    if (room.pinged[uid]) return;
    room.pinged[uid] = kind;
    saveSoon();
    try {
      notifier(room, uid, kind, who);
    } catch (e) {
      console.error('уведомление:', e.message);
    }
  }, PING_MS.value);
  t.unref?.();
}
function notifyAway(room, event) {
  const a = rules(room);
  if (event === 'join' && !room.state && room.creator) {
    const newcomer = room.players.at(-1);
    if (newcomer !== room.creator) ping(room, room.creator, 'join', newcomer);
    return;
  }
  if (!room.state || room.over || humans(room).length < 2) return;
  if (event === 'start') for (const id of humans(room)) ping(room, id, 'start');
  if (a.simultaneous) return;
  const id = a.turnId(room);
  if (id === null || id === undefined || id === room.turnWas) return;
  room.turnWas = id;
  ping(room, id, 'turn');
}

function changed(room, event) {
  room.touched = Date.now();
  saveSoon();
  noteTurn(room);
  notifyAway(room, event);
  for (const sub of room.subs) sub.send(view(room, sub.uid));
  room.onChange?.(room, event);
  const a = rules(room);
  if (!room.over && room.state && !room.botPending && isBot(a.turnId(room))) {
    room.botPending = true;
    setTimeout(() => botStep(room).catch(console.error), botDelay(room));
  }
  scheduleAuto(room);
  // кончившейся игре готовить нечего: 20.12.2026 игрок вышел из «Millioner», пока писались вопросы, loading так и
  // остался — и комната просила у Gemini новые вопросы по кругу, пока не съела весь дневной лимит (~950 запросов)
  if (a.prepare && room.state?.loading && !room.preparing && !room.over) prepare(room);
  if (a.evaluate && room.state && !room.over) evaluateSoon(room);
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

/** Разослать всем открывшим комнату их вид — без хода и сохранения (шансы посчитались, зритель пришёл или ушёл). */
export function broadcast(room) {
  for (const sub of room.subs) sub.send(view(room, sub.uid));
}

// Шансы сторон (шахматы — Stockfish, шашки — перебор бота): считаются после хода в фоне, по готовности —
// рассылка. Пока считаются — видны прежние. Ход сделали раньше, чем досчитали, — сразу новая оценка.
function evaluateSoon(room) {
  const a = rules(room);
  const key = a.posKey(room);
  if (room.evaluating || room.eval?.key === key) return;
  room.evaluating = true;
  const state = room.state;
  Promise.resolve()
    .then(() => a.evaluate(room))
    .then((w) => {
      if (w === null || w === undefined || room.state !== state || a.posKey(room) !== key) return;
      room.eval = { key, w: Math.round(w) };
      broadcast(room);
    })
    .catch((e) => console.error(new Date().toISOString(), 'оценка позиции:', e.message))
    .finally(() => {
      room.evaluating = false;
      if (!room.over && room.state && a.posKey(room) !== key) evaluateSoon(room);
    });
}

// Состояние, которое пишется долго (вопросы викторины от ИИ): игра уже идёт с loading, по готовности —
// рассылка. Перезапуск бота посреди подготовки — после загрузки она начнётся заново (changed).
function prepare(room) {
  room.preparing = true;
  const state = room.state;
  rules(room)
    .prepare(room)
    .catch(console.error)
    .finally(() => {
      room.preparing = false;
      if (room.state === state) settle(room, 'move');
    });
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

// ---------- сохранение комнат в файл ----------
// Map, Set и партия chess.js в JSON не ложатся — кодируются метками. Подписки на поток, таймеры и
// флаги «бот думает» не сохраняются: после загрузки всё это заводится заново (changed).
const RUNTIME = new Set(['subs', 'onChange', 'timer', 'timerAt', 'botPending', 'botBusy', 'autoFor', 'preparing', 'evaluating']);
const SAVE_DELAY_MS = 1000;
let saveFile = null;
let saveTimer = null;

function encode(room) {
  return JSON.stringify(room, function (k, v) {
    if (this === room && RUNTIME.has(k)) return undefined;
    if (v instanceof Map) return { __map: [...v] };
    if (v instanceof Set) return { __set: [...v] };
    if (v instanceof Chess) return { __chess: v.pgn() };
    return v;
  });
}

function decode(json) {
  return JSON.parse(json, (k, v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    if (v.__map) return new Map(v.__map);
    if (v.__set) return new Set(v.__set);
    if (typeof v.__chess === 'string') {
      const c = new Chess();
      if (v.__chess) c.loadPgn(v.__chess);
      return c;
    }
    return v;
  });
}

function saveNow() {
  if (!saveFile) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const data = `{"auto":${JSON.stringify([...autoUsers])},"rooms":[${[...rooms.values()].map(encode).join(',')}]}`;
  try {
    fs.writeFileSync(saveFile + '.tmp', data);
    fs.renameSync(saveFile + '.tmp', saveFile);
  } catch (e) {
    console.error('комнаты: не сохранились:', e.message);
  }
}

function saveSoon() {
  if (!saveFile || saveTimer) return;
  saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
  saveTimer.unref?.();
}

/**
 * Хранить комнаты в файле file: загрузить сохранённые и дальше сохранять после каждого изменения
 * (и при выходе процесса). attach(room) — вернуть комнате обработчик onChange (карточка в группе).
 */
export function persistRooms(file, attach = () => {}) {
  saveFile = file;
  let saved = null;
  try {
    saved = decode(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('комнаты: файл не прочитан, начинаю с пустого:', e.message);
  }
  // прежний формат — просто id (сильнейший уровень), новый — [id, уровень]
  for (const x of saved?.auto ?? []) Array.isArray(x) ? autoUsers.set(x[0], x[1] ?? null) : autoUsers.set(x, null);
  for (const r of saved?.rooms ?? []) {
    if (Date.now() - r.touched > IDLE_MS || !ADAPTERS[r.game]) continue;
    if (r.state && ADAPTERS[r.game].stateOk?.(r.state) === false) continue; // сохранено прежней версией правил
    const room = { ...r, subs: new Set(), onChange: null, timer: null, timerAt: 0, botPending: false, botBusy: false, autoFor: null, preparing: false, evaluating: false };
    rooms.set(room.id, room);
    attach(room);
    changed(room, 'restore'); // боты, таймер фазы и автопилот — заново
  }
  if (saved?.rooms?.length) console.log(`комнаты: восстановлено ${rooms.size} из ${saved.rooms.length}`);
  process.on('exit', saveNow);
  // процесс с открытым веб-сервером сам может не выйти — pm2 тогда добивает его, и 'exit' не наступит
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, saveNow);
}

// ---------- реванш: шахматы, шашки; «ещё раз» в викторине ----------
// После конца партии «Revansh»: с ботом — сразу, с человеком — когда нажмут оба.
// Новая партия в той же комнате, цвета меняются местами, уровень бота тот же.
const canAgain = (room) => Boolean(room.colors || rules(room).again);

function rematchView(room, uid) {
  if (!canAgain(room) || !room.over || !room.players.includes(uid)) return null;
  const asked = room.rematch ?? [];
  const other = asked.find((id) => id !== uid);
  return { mine: asked.includes(uid), by: other === undefined ? null : room.names.get(other) };
}

export function rematch(room, uid) {
  if (!canAgain(room) || !room.over) return 'Oʻyin hali tugamagan.';
  if (!room.players.includes(uid) || isBot(uid)) return 'Revansh faqat oʻyinchilar uchun.';
  room.rematch ??= [];
  if (!room.rematch.includes(uid)) room.rematch.push(uid);
  if (!rules(room).againAny && !humans(room).every((id) => room.rematch.includes(id))) {
    changed(room, 'rematch');
    return null;
  }
  const { w, b } = room.colors ?? {};
  begin(room, room.state.level, room.colors ? { w: b, b: w } : undefined);
  return null;
}

// ---------- автопилот владельца ----------
const canAuto = (room, uid) => Boolean(rules(room).autoAct && room.colors && room.bosses.has(uid) && room.players.includes(uid));

/** Чей ход сейчас отдан автопилоту: id игрока или null. */
function autoTurn(room) {
  if (room.over || !room.state || room.undoAsk) return null; // соперник просит откат — отвечает сам человек
  const uid = rules(room).turnId(room);
  return autoUsers.has(uid) && canAuto(room, uid) ? uid : null;
}

function scheduleAuto(room) {
  const uid = autoTurn(room);
  if (uid === null) return;
  const a = rules(room);
  const key = a.posKey(room);
  if (room.autoFor === key) return; // на эту позицию ход уже запланирован
  room.autoFor = key;
  const n = a.legalCount(room);
  const ms = n === 1 ? between(AUTO_FORCED_MS)
    : a.opening(room) ? between(AUTO_OPENING_MS)
    : between(AUTO_MS) + (Math.random() < AUTO_LONG_CHANCE ? between(AUTO_LONG_MS) : 0);
  setTimeout(() => autoStep(room, uid, key).catch(console.error), ms);
}

async function autoStep(room, uid, key) {
  const a = rules(room);
  if (room.autoFor === key) room.autoFor = null;
  // пока «думал», могли сходить руками, отменить ход, выключить автопилот или закончить партию
  if (autoTurn(room) !== uid || a.posKey(room) !== key || room.botBusy || a.status(room).over) return;
  room.botBusy = true;
  try {
    if ((await a.autoAct(room, autoLevelOf(room, uid))) === false) return;
  } finally {
    room.botBusy = false;
  }
  room.undoNo = null;
  settle(room, 'move');
}

/** Уровень автопилота человека в этой игре: сохранённый, если такой есть, иначе сильнейший. */
function autoLevelOf(room, uid) {
  const n = rules(room).levels.length;
  const lv = autoUsers.get(uid) ?? lastLevel.get(uid);
  return Number.isInteger(lv) && lv >= 0 && lv < n ? lv : n - 1;
}
const lastLevel = new Map(); // выбранный уровень, пока автопилот выключен

/**
 * Включить или выключить автопилот; level — номер уровня (необязательно, иначе прежний или сильнейший).
 * Что это владелец, проверяет server.js.
 */
export function setAuto(room, uid, on, level) {
  if (!canAuto(room, uid)) return 'Bu oʻyinda avtopilot yoʻq.';
  if (level !== undefined && level !== null) {
    if (!Number.isInteger(level) || !rules(room).levels[level]) return 'Bunday daraja yoʻq.';
    lastLevel.set(uid, level);
  }
  if (on) autoUsers.set(uid, level ?? autoUsers.get(uid) ?? lastLevel.get(uid) ?? null);
  else autoUsers.delete(uid);
  room.autoFor = null; // новый уровень — ход пересчитать
  changed(room, 'auto');
  return null;
}

/** Подсказка лучшего хода владельцу в его ход (сильнейший уровень). Видна только ему, в view.hint. */
export async function suggest(room, uid) {
  const a = rules(room);
  if (!canAuto(room, uid) || !a.suggest) return 'Bu oʻyinda maslahat yoʻq.';
  if (room.over || a.status(room).over) return 'Oʻyin tugagan.';
  if (a.turnId(room) !== uid) return 'Hozir raqib yuradi.';
  const key = a.posKey(room);
  if (room.hint?.uid === uid && room.hint.key === key) return null;
  const move = await a.suggest(room);
  if (!move) return 'Maslahat topilmadi.';
  if (a.posKey(room) !== key) return null; // пока думал, позиция сменилась
  room.hint = { uid, key, move };
  return null;
}

// ---------- отмена хода: шахматы, шашки, бура ----------
// В начале каждого хода человека запоминается позиция и чей это ход. «Qaytarish» возвращает позицию
// перед последним ходом того, кто нажал: его ход и ответы после него отменяются; нажать ещё — на ход раньше.
// С ботами (человек за столом один) — сразу. В партии двух людей (шахматы, шашки) — запрос сопернику:
// откат только после его «Ha»; любой ход снимает запрос.
const humans = (room) => room.players.filter((id) => !isBot(id));
const soloVsBots = (room) => room.players.some(isBot) && humans(room).length === 1;
const duelOfTwo = (room) => Boolean(room.colors) && humans(room).length === 2;
const undoable = (room) => Boolean(rules(room).snapshot) && room.state && (soloVsBots(room) || duelOfTwo(room));

function noteTurn(room) {
  if (!undoable(room) || room.over) return;
  const a = rules(room);
  const who = a.undoWho ? a.undoWho(room) : a.turnId(room); // мафия: кто из людей голосует в этой фазе
  if (who === null || isBot(who)) return;
  const key = a.posKey(room);
  if (room.undo.at(-1)?.key === key) return;
  room.undo.push({ key, who, snap: a.snapshot(room) });
  if (room.undo.length > 300) room.undo.shift();
}

/** Куда откатить ход uid: номер запомненной позиции перед его последним ходом, или -1. */
function undoTarget(room, uid) {
  const key = rules(room).posKey(room);
  for (let i = room.undo.length - 1; i >= 0; i--) {
    const u = room.undo[i];
    if (u.who === uid && u.key !== key) return i;
  }
  return -1;
}

function canUndo(room, uid) {
  if (!undoable(room) || !room.players.includes(uid) || isBot(uid)) return false;
  if (room.undoAsk) return false; // запрос уже ждёт ответа
  return undoTarget(room, uid) >= 0;
}

function rollback(room, uid) {
  const i = undoTarget(room, uid);
  if (i < 0) return 'Qaytaradigan yurish yoʻq.';
  rules(room).restore(room, room.undo[i].snap);
  room.undo.length = i + 1;
  room.undoAsk = null;
  room.over = null; // мат или сдача — тоже отменяются
  if (room.counted !== undefined) {
    count(room, -1); // партия продолжается — из счёта её убираем
    room.counted = undefined;
  }
  settle(room, 'move');
  return null;
}

/**
 * «Qaytarish». С ботами — откат сразу. С человеком: без answer — запрос сопернику; answer: true/false —
 * ответ соперника на запрос (согласие откатывает ход того, кто просил).
 */
export function undo(room, uid, answer) {
  if (!undoable(room) || !room.players.includes(uid)) return 'Bu oʻyinda yurishni qaytarib boʻlmaydi.';
  if (room.botBusy) return 'Bot oʻylayapti — biroz kuting.';
  if (soloVsBots(room)) return rollback(room, uid);
  const ask = room.undoAsk;
  if (typeof answer === 'boolean') {
    if (!ask) return 'Soʻrov yoʻq yoki eskirgan.';
    if (ask.by === uid) return 'Raqibingiz javobini kuting.';
    if (!answer) {
      room.undoAsk = null;
      room.undoNo = { by: ask.by, at: Date.now() }; // просившему — «отказал»
      changed(room, 'move');
      return null;
    }
    return rollback(room, ask.by);
  }
  if (ask) return ask.by === uid ? 'Soʻrov yuborilgan — raqibingiz javobini kuting.' : 'Raqibingiz ham soʻrayapti — javob bering.';
  if (undoTarget(room, uid) < 0) return 'Qaytaradigan yurish yoʻq.';
  room.undoAsk = { by: uid, at: Date.now() };
  room.undoNo = null;
  changed(room, 'move');
  return null;
}

// ---------- счёт партий в комнате ----------
// Реванш начинает новую партию в той же комнате, и карточка в группе показывала только её. Счёт копится
// через все реванши (владелец, 22.12.2026): сколько партий сыграно, кто сколько выиграл, сколько ничьих.
/** Кто выиграл законченную партию: список id; [] — ничья; null — победителя по итогу не определить. */
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
function winnersOf(room) {
  const st = room.over;
  if (Array.isArray(st.winners)) return st.winners.map(Number);
  if (!('winner' in st)) return null;
  if (st.winner === null || st.winner === undefined) return [];
  if (room.colors && (st.winner === 'w' || st.winner === 'b')) return [room.colors[st.winner]];
  return room.players.includes(st.winner) ? [st.winner] : null;
}
function count(room, sign) {
  const t = (room.tally ??= { games: 0, draws: 0, wins: new Map() });
  const won = room.counted;
  t.games += sign;
  if (won && !won.length) t.draws += sign;
  for (const id of won ?? []) t.wins.set(id, (t.wins.get(id) ?? 0) + sign);
}
/** Счёт для страницы игры: партий, ничьих и победы каждого игрока (по убыванию). */
function tallyView(room) {
  const t = room.tally;
  if (!t || t.games < 1) return null;
  const rows = room.players.map((id) => ({ id, name: room.names.get(id) ?? 'Oʻyinchi', wins: t.wins.get(id) ?? 0 })).sort((a, b) => b.wins - a.wins);
  return { games: t.games, draws: t.draws, rows };
}
/** Строки счёта для карточки в группе; пусто, пока сыграно меньше min партий. */
export function tallyLines(room, min = 2) {
  const t = room.tally;
  if (!t || t.games < min) return [];
  const rows = room.players
    .map((id) => ({ name: room.names.get(id) ?? 'Oʻyinchi', n: t.wins.get(id) ?? 0 }))
    .sort((a, b) => b.n - a.n)
    .map((p) => `${esc(p.name)} — <b>${p.n}</b>`);
  if (t.draws) rows.push(`🤝 durang — <b>${t.draws}</b>`);
  return [`📊 <b>Umumiy hisob</b> (${t.games} ta oʻyin):`, ...rows];
}

/** После хода: партия кончилась — запомнить итог; разослать обновление. */
function settle(room, event) {
  const st = room.over ?? rules(room).status(room);
  if (st.over) room.over = st;
  if (st.over && room.counted === undefined) {
    room.counted = winnersOf(room); // один раз за партию
    count(room, 1);
  }
  changed(room, st.over ? 'end' : event);
}

function begin(room, level, colors) {
  rules(room).begin(room, level, colors);
  room.over = null;
  room.counted = undefined;
  room.rematch = [];
  room.undo = [];
  room.undoAsk = null;
  room.undoNo = null;
  room.eval = null; // шансы прошлой партии
  settle(room, 'start'); // не changed: в буре три козыря на раздаче — партия кончается, не начавшись
}

/** Категория вопросов (викторина): выбирает создатель до начала игры или между играми. */
export function setCategory(room, uid, cat, boss = false) {
  const a = rules(room);
  if (!a.categories?.some((c) => c.key === cat)) return 'Bunday mavzu yoʻq.';
  if (uid !== room.creator && !boss) return 'Mavzuni xonani ochgan odam tanlaydi.';
  if (room.state && !room.over) return 'Oʻyin ketyapti — mavzu keyingi oʻyindan.';
  room.cat = cat;
  changed(room, 'cat');
  return null;
}

/** Режим часов (шахматы): выбирает создатель до начала партии или между партиями. */
export function setTimeControl(room, uid, tc, boss = false) {
  const a = rules(room);
  if (!a.timeControls?.some((t) => t.key === tc)) return 'Bunday rejim yoʻq.';
  if (uid !== room.creator && !boss) return 'Rejimni xonani ochgan odam tanlaydi.';
  if (room.state && !room.over) return 'Oʻyin ketyapti — rejim keyingi oʻyindan.';
  room.tc = tc;
  changed(room, 'tc');
  return null;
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
  if (a.noBots) return 'Bu oʻyinda bot yoʻq.';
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
  // боулинг: у каждого бота своя сила (botLevels); по умолчанию — вторая
  if (a.botLevels) {
    const lv = Number.isInteger(level) && a.botLevels[level] ? level : 1;
    room.botLevel = { ...room.botLevel, [-room.bots]: lv };
    room.names.set(-room.bots, `🤖 Bot ${room.bots} (${a.botLevels[lv]})`);
  } else room.names.set(-room.bots, `🤖 Bot ${room.bots}`);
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
  const key = room.undoAsk && a.posKey?.(room);
  const error = a.act(room, uid, body ?? {});
  if (error) return error;
  // запрос отката снимает только настоящий ход (выбор шашки нажатием позицию не меняет)
  if (room.undoAsk && a.posKey?.(room) !== key) room.undoAsk = null;
  room.undoNo = null;
  settle(room, 'move');
  return null;
}

// Прицел бильярда вживую (владелец, 24.12.2026): пока игрок целится, остальные видят его кий. Это не ход:
// не сохраняется, часы и состояние не трогает. Последний прицел помнится — для того, кто открыл стол посреди хода.
const aims = new WeakMap(); // состояние партии → { uid, aim }
export function aim(room, uid, body) {
  if (room.game !== 'billiards' || !room.state || room.over || rules(room).turnId(room) !== uid) return;
  const data = aimOf(room.state, body);
  if (!data) return;
  aims.set(room.state, { uid, aim: data });
  for (const sub of room.subs) if (sub.uid !== uid) sub.aim?.(data);
}
export function lastAim(room) {
  const a = room.state && !room.over ? aims.get(room.state) : null;
  return a && a.aim.n === room.state.n && rules(room).turnId(room) === a.uid ? a.aim : null;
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
