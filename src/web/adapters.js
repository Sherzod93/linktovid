// Правила игр для комнат Mini App: как начать, что показать игроку, как ходить, ход бота.
// Сами правила — движки из src/games/*, здесь только обвязка.
//
// Общий вид адаптера:
//   title, min, max — название и сколько игроков; autoStart — начинать, как только набрались;
//   levels — уровни бота (null — уровней нет);
//   begin(room, level, colors?) — раздать/расставить; turnId(room) — чей ход (id игрока);
//   status(room) → { over, … }; view(room, uid, st) — что видит этот человек;
//   act(room, uid, body) → текст отказа или null; botAct(room) — ход бота (false — ход отменён);
//   resign(room, uid) → текст отказа или null; summary(room) — строки HTML для карточки в группе
//   (до конца — кто играет, после — итог).
//   Необязательные: soloBots [от, до] — сколько ботов предложить в чате с ботом;
//   autoAct(room, level), legalCount(room), opening(room) — автопилот владельца (шахматы, шашки);
//   suggest(room) → { from, to: [клетки] } — лучший ход для подсказки владельцу, позиция не меняется;
//   evaluate(room) → шансы белых, % (или null) — полоска шансов в шахматах и шашках (rooms.evaluateSoon);
//   simultaneous — ходят все сразу, а не по очереди (мафия); deadline(room) → время (мс),
//   когда фаза кончится сама, и timeout(room) — что тогда сделать;
//   prepare(room) → Promise — дописать состояние после begin, пока room.state.loading (вопросы викторины);
//   again — «ещё раз» в той же комнате (rooms.rematch) без цветов; againAny — начинает любой, не все;
//   noBots — ботов в комнату не берут (викторина); stateOk(state) — false: сохранённую комнату не поднимать.
import { Chess } from 'chess.js';
import { chess } from '../games/chess.js';
import { checkers, captures, quietMoves, mustCapture } from '../games/checkers.js';
import { bura, points, MIN_PLAYERS, MAX_PLAYERS } from '../games/bura.js';
import { mafia, top, ROLE, EXTEND_SEC, NIGHT_SEC, DAY_SEC, huntersCount, MIN_PLAYERS as MAFIA_MIN, MAX_PLAYERS as MAFIA_MAX } from '../games/mafia-core.js';
import * as quiz from '../games/quiz.js';
import { CATEGORIES } from '../games/quiz-ai.js';
import * as bowling from '../games/bowling.js';
import * as billiards from '../games/billiards.js';
import { TIME_CONTROLS, createClock, clockMoved, clockReset, clockDeadline, clockView, canMate } from '../games/chess-clock.js';
import { shuffle, esc } from '../games/util.js';
import { checkersBotMoves, checkersWinPct, CHECKERS_LEVELS } from '../games/ai.js';
import { stockfishEval } from '../games/stockfish.js';


export const BOT_ID = 0; // бот в шахматах и шашках; боты буры и мафии — отрицательные id
export const isBot = (id) => typeof id === 'number' && id <= 0; // id людей в Telegram — положительные

// ---------- партии на двоих ----------

function duel(engine) {
  const colorOf = (room, uid) => (!room.colors ? null : room.colors.w === uid ? 'w' : room.colors.b === uid ? 'b' : null);
  const players = (room) => ({
    w: { id: room.colors.w, name: room.names.get(room.colors.w) },
    b: { id: room.colors.b, name: room.names.get(room.colors.b) },
  });
  const statusView = (st) => ({ over: st.over, winner: st.winner ?? null, text: st.text });
  return {
    title: engine.title,
    min: 2,
    max: 2,
    autoStart: true,
    levels: engine.levels ?? null,
    colorOf,
    players,
    statusView,
    begin(room, level, colors) {
      const [a, b] = Math.random() < 0.5 ? room.players : [...room.players].reverse();
      room.colors = colors ?? { w: a, b }; // реванш — цвета заданы (поменяны местами)
      room.state = engine.create(level);
    },
    turnId: (room) => room.colors[engine.turn(room.state)],
    status: (room) => engine.status(room.state),
    resign(room, uid) {
      const me = colorOf(room, uid);
      if (!me) return 'Faqat oʻzingiz oʻynayotgan oʻyinda taslim boʻlish mumkin.';
      room.over = { over: true, winner: me === 'w' ? 'b' : 'w', text: `${room.names.get(uid)} taslim boʻldi.` };
      return null;
    },
    summary(room) {
      const p = players(room);
      const st = room.over;
      if (!st) return [`⚪ Oq: <b>${esc(p.w.name)}</b>`, `⚫ Qora: <b>${esc(p.b.name)}</b>`];
      const side = { w: '⚪ oq', b: '⚫ qora' };
      const why = st.text;
      if (!st.winner) return ['🤝 <b>Durang!</b>', `⚪ ${esc(p.w.name)}  ·  ⚫ ${esc(p.b.name)}`, '', `📋 ${esc(why)}`];
      const lose = st.winner === 'w' ? 'b' : 'w';
      return [
        `🏆 Gʻolib: <b>${esc(p[st.winner].name)}</b> (${side[st.winner]})`,
        `😔 Yutqazdi: ${esc(p[lose].name)} (${side[lose]})`,
        '',
        `📋 ${esc(why)}`,
      ];
    },
  };
}

// часы (src/games/chess-clock.js): режим room.tc выбирают до начала, часы — room.clock, новые в каждой партии
const syncClock = (room) => clockMoved(room.clock, room.state.c.turn(), room.state.c.history().length);
const chessDuel = duel(chess);

const chessRoom = {
  ...chessDuel,
  timeControls: Object.entries(TIME_CONTROLS).map(([key, t]) => ({ key, label: t.label })),
  begin(room, level, colors) {
    chessDuel.begin(room, level, colors);
    room.clock = createClock(room.tc);
  },
  deadline: (room) => clockDeadline(room.clock),
  // флаг упал: проигрыш, но если у соперника не хватает фигур на мат — ничья (как в правилах FIDE)
  timeout(room) {
    const c = room.clock;
    if (!c) return;
    const now = Date.now();
    if (c.since + c[c.turn] > now + 50) return; // часы сдвинулись (ход успел раньше)
    c[c.turn] = 0;
    const loser = c.turn;
    const winner = loser === 'w' ? 'b' : 'w';
    const name = room.names.get(room.colors[loser]);
    room.over = canMate(room.state.c.fen(), winner)
      ? { over: true, winner, text: `${name} vaqti tugadi.` }
      : { over: true, winner: null, text: `${name} vaqti tugadi, lekin raqibda mot qilishga kuch yoʻq.` };
  },
  view(room, uid, st) {
    const s = room.state;
    const me = this.colorOf(room, uid);
    const turn = s.c.turn();
    const myTurn = !st.over && me === turn;
    return {
      players: this.players(room),
      fen: s.c.fen(),
      turn,
      check: s.c.inCheck(),
      last: s.lastMove ?? null,
      history: s.c.history(),
      legal: myTurn ? s.c.moves({ verbose: true }).map((m) => ({ from: m.from, to: m.to })) : [],
      clock: clockView(room.clock),
      status: this.statusView(st),
    };
  },
  act(room, uid, { from, to }) {
    const s = room.state;
    if (typeof from !== 'string' || typeof to !== 'string') return 'Notoʻgʻri yurish.';
    if (!s.c.moves({ verbose: true }).some((m) => m.from === from && m.to === to)) return 'Bunday yurib boʻlmaydi.';
    const done = s.c.move({ from, to, promotion: 'q' }); // превращение — всегда в ферзя
    s.lastMove = { from, to, san: done.san };
    syncClock(room);
    return null;
  },
  // отмена хода в игре с ботом (rooms.undo): снимок позиции с историей ходов
  posKey: (room) => room.state.c.fen(),
  snapshot: (room) => ({ pgn: room.state.c.pgn(), lastMove: room.state.lastMove ?? null }),
  restore(room, snap) {
    const c = new Chess();
    c.loadPgn(snap.pgn);
    room.state.c = c;
    room.state.lastMove = snap.lastMove;
    clockReset(room.clock, c.turn(), c.history().length);
  },
  async botAct(room) {
    const s = room.state;
    const before = s.c.history().length;
    await chess.botMove(s);
    if (room.over || s.c.history().length === before) return false; // пока думал, партию сдали
    const m = s.c.history({ verbose: true }).at(-1);
    s.lastMove = { from: m.from, to: m.to, san: m.san };
    syncClock(room);
    return true;
  },
  // автопилот владельца: ход выбранного уровня (по умолчанию сильнейшего) за того, чей ход
  async autoAct(room, lv = chess.levels.length - 1) {
    const s = room.state;
    const level = s.level;
    s.level = lv;
    try {
      return await this.botAct(room);
    } finally {
      s.level = level;
    }
  },
  legalCount: (room) => room.state.c.moves().length,
  opening: (room) => room.state.c.history().length < 10,
  evaluate: (room) => stockfishEval(room.state.c.fen()),
  // подсказка: сильнейший уровень считает ход на копии партии
  async suggest(room) {
    const c = new Chess();
    c.loadPgn(room.state.c.pgn());
    const copy = { c, level: chess.levels.length - 1 };
    await chess.botMove(copy);
    const m = c.history({ verbose: true }).at(-1);
    return m && c.history().length > room.state.c.history().length ? { from: m.from, to: [m.to] } : null;
  },
};

const checkersRoom = {
  ...duel(checkers),
  view(room, uid, st) {
    const s = room.state;
    const me = this.colorOf(room, uid);
    const myTurn = !st.over && me === s.turn;
    // какими шашками можно ходить — подсказка на доске
    let movable = [];
    if (myTurn && s.chain === null) {
      const own = s.b.map((p, i) => (p?.c === s.turn ? i : -1)).filter((i) => i >= 0);
      movable = mustCapture(s.b, s.turn)
        ? own.filter((i) => captures(s.b, i, new Set()).length)
        : own.filter((i) => quietMoves(s.b, i).length);
    }
    return {
      players: this.players(room),
      turn: s.turn,
      board: s.b,
      captured: [...s.captured],
      sel: myTurn ? s.sel : null,
      targets: myTurn ? s.targets.map((t) => t.to) : [],
      movable,
      chain: s.chain !== null,
      last: s.last,
      status: this.statusView(st),
    };
  },
  act(room, uid, { cell }) {
    if (!Number.isInteger(cell) || cell < 0 || cell > 63) return 'Notoʻgʻri yurish.';
    return checkers.tap(room.state, cell).alert ?? null;
  },
  botAct(room) {
    checkers.botMove(room.state);
    return true;
  },
  autoAct(room, lv = checkers.levels.length - 1) {
    const s = room.state;
    const level = s.level;
    s.level = lv;
    try {
      checkers.botMove(s);
    } finally {
      s.level = level;
    }
    return true;
  },
  legalCount(room) {
    const s = room.state;
    if (s.chain !== null) return captures(s.b, s.chain, s.captured).length;
    const own = s.b.map((p, i) => (p?.c === s.turn ? i : -1)).filter((i) => i >= 0);
    const each = mustCapture(s.b, s.turn) ? (i) => captures(s.b, i, new Set()).length : (i) => quietMoves(s.b, i).length;
    return own.reduce((n, i) => n + each(i), 0);
  },
  opening: (room) => room.state.b.filter(Boolean).length === 24, // пока никого не взяли
  // посреди серии взятий позицию не оцениваем — ход не закончен, шансы прежние
  evaluate: (room) => (room.state.chain === null ? checkersWinPct(checkers, structuredClone(room.state)) : null),
  // подсказка: ход сильнейшего уровня на копии — откуда и куда (при серии взятий — все клетки по очереди)
  suggest(room) {
    const s = room.state;
    const lv = checkers.levels.length - 1;
    const copy = { ...structuredClone(s), level: lv };
    // посреди серии взятий перебор не нужен: бить дальше можно только этой шашкой
    if (s.chain !== null) return s.targets.length ? { from: s.chain, to: [s.targets[0].to] } : null;
    const seq = checkersBotMoves(checkers, copy, CHECKERS_LEVELS[lv].depth, CHECKERS_LEVELS[lv]);
    if (!seq || seq.length < 2) return null;
    const [from, ...to] = seq;
    return { from, to };
  },
  // отмена хода: снимок — копия всего состояния (Set копируется как есть)
  posKey: (room) => JSON.stringify([room.state.b, room.state.turn, room.state.chain]),
  snapshot: (room) => structuredClone(room.state),
  restore(room, snap) {
    room.state = structuredClone(snap);
  },
};

// ---------- бура: 2–6 игроков, свои карты видит только хозяин ----------

const card = (c) => ({ r: c.r, s: c.s });
const humansLeft = (s) => s.order.some((id) => !isBot(id) && !s.out.has(id));

const buraRoom = {
  title: '🃏 Bura',
  min: MIN_PLAYERS,
  max: MAX_PLAYERS,
  autoStart: false,
  levels: null,
  soloBots: [1, 5],
  begin(room) {
    room.state = bura.create(shuffle([...room.players])); // порядок за столом — случайный
  },
  turnId: (room) => bura.turn(room.state),
  status: (room) => bura.status(room.state),
  view(room, uid, st) {
    const s = room.state;
    const name = (id) => room.names.get(id);
    const t = s.table;
    const lt = s.lastTrick;
    return {
      trump: card(s.trumpCard),
      deck: s.deck.length,
      turn: st.over ? null : bura.turn(s),
      seats: s.order.map((id) => ({ id, name: name(id), cards: s.hands[id].length, out: s.out.has(id) })),
      hand: s.order.includes(uid) ? s.hands[uid].map(card) : [], // чужие руки не уходят с сервера
      points: s.order.includes(uid) ? points(s.taken[uid]) : null,
      maxLead: !t && !st.over ? bura.maxLead(s) : null,
      table: t && {
        by: name(t.by),
        lead: t.lead.map(card),
        best: t.best.map(card),
        need: t.lead.length,
        answers: t.answers.map((a) => ({ name: name(a.by), beat: a.beat, cards: a.beat ? a.cards.map(card) : null, count: a.cards.length })),
      },
      lastTrick: lt && { winner: name(lt.winner), beaten: lt.beaten, cards: (lt.beaten ? lt.best : lt.lead).map(card) },
      status: {
        over: st.over,
        text: st.text ?? '',
        winners: (st.winners ?? []).map(name),
        scores: st.over ? [...st.scores].sort((a, b) => b.pts - a.pts).map((x) => ({ name: name(x.id), pts: x.pts, out: x.out, win: st.winners.includes(x.id) })) : null,
      },
    };
  },
  act(room, uid, { cards }) {
    const s = room.state;
    const hand = s.hands[uid];
    const ok = Array.isArray(cards) && cards.length >= 1 && cards.length <= 3 && new Set(cards).size === cards.length
      && cards.every((i) => Number.isInteger(i) && i >= 0 && i < hand.length);
    if (!ok) return 'Kartalarni tanlang.';
    s.sel = [...cards];
    const res = bura.tap(s, 'p');
    if (res.alert) {
      s.sel = [];
      return res.alert;
    }
    return null;
  },
  botAct(room) {
    bura.botPlay(room.state);
    return true;
  },
  // отмена хода (rooms.undo, только когда человек за столом один): копия всего стола и колоды
  posKey: (room) => JSON.stringify(room.state, (_, x) => (x instanceof Set ? [...x] : x)),
  snapshot: (room) => structuredClone(room.state),
  restore(room, snap) {
    room.state = structuredClone(snap);
  },
  resign(room, uid) {
    const s = room.state;
    if (!s.order.includes(uid) || s.out.has(uid)) return 'Siz bu oʻyinda qatnashmaysiz.';
    bura.resign(s, uid);
    // остались одни боты — доигрывают сразу, итог виден
    if (!humansLeft(s)) while (!bura.status(s).over) bura.botPlay(s);
    return null;
  },
  summary(room) {
    const name = (id) => esc(room.names.get(id));
    const st = room.over;
    if (!st) return [`👥 Oʻyinchilar: ${room.players.map(name).join(', ')}`];
    const medal = ['🥇', '🥈', '🥉'];
    const score = [...st.scores].sort((a, b) => b.pts - a.pts).map((x, i) => `${medal[i] ?? `${i + 1}.`} ${name(x.id)} — ${x.pts} ochko`);
    return [
      `🏆 Gʻolib: <b>${st.winners.map(name).join(', ')}</b>`,
      `📋 ${esc(st.text)}`,
      '',
      '📊 <b>Ochkolar:</b>',
      ...score,
    ];
  },
};

// ---------- мафия: голосуют все сразу, фазы по времени ----------

const pick = (a) => a[Math.floor(Math.random() * a.length)];

const mafiaRoom = {
  title: '🎭 Mafiya',
  min: MAFIA_MIN,
  max: MAFIA_MAX,
  autoStart: false,
  levels: null,
  soloBots: [3, 7],
  simultaneous: true, // ходит не один по очереди: голосуют все, кому положено
  begin(room) {
    room.state = mafia.create(room.players);
  },
  // чей «ход» — для ботов: первый бот, который ещё не проголосовал в этой фазе
  turnId: (room) => mafia.voters(room.state).find((id) => isBot(id) && !room.state.votes.has(id)) ?? null,
  // «Qaytarish» с ботами (rooms.undo): снимок в начале каждой фазы, где человек голосует;
  // откат — к началу прошлой такой фазы, с новым таймером
  undoWho: (room) => mafia.voters(room.state).find((id) => !isBot(id)) ?? null,
  posKey: (room) => `${room.state.phase}|${room.state.round}`,
  snapshot: (room) => structuredClone(room.state),
  restore(room, snap) {
    const s = structuredClone(snap);
    s.deadline = Date.now() + (s.phase === 'night' ? NIGHT_SEC : DAY_SEC) * 1000;
    s.log.push('↩ Oʻyin oxirgi bosqich boshiga qaytarildi.');
    room.state = s;
  },
  status: (room) => mafia.status(room.state),
  deadline: (room) => room.state.deadline || null,
  timeout(room) {
    mafia.resolve(room.state, (id) => room.names.get(id));
  },
  view(room, uid, st) {
    const s = room.state;
    const name = (id) => room.names.get(id);
    const myRole = s.roles[uid] ?? null;
    const iAmHunter = myRole === 'hunter';
    const night = s.phase === 'night';
    // чьи голоса видны: днём — всем, ночью — охотникам и выбывшим игрокам (им уже не на что влиять), после игры — всем
    const dead = s.ids.includes(uid) && !s.alive.has(uid);
    const showVotes = st.over || !night || iAmHunter || dead;
    const tally = {};
    const by = {}; // за кого → кто голосовал (имена)
    if (showVotes) for (const [from, t] of s.votes) {
      tally[t] = (tally[t] ?? 0) + 1;
      (by[t] ??= []).push(name(from));
    }
    return {
      stage: s.phase,
      round: s.round,
      left: s.deadline ? Math.max(0, Math.round((s.deadline - Date.now()) / 1000)) : null,
      me: myRole && {
        role: myRole,
        roleName: ROLE[myRole],
        alive: s.alive.has(uid),
        mates: iAmHunter ? s.ids.filter((id) => id !== uid && s.roles[id] === 'hunter').map(name) : [],
        vote: s.votes.has(uid) ? s.votes.get(uid) : null,
      },
      canVote: mafia.voters(s).includes(uid),
      canExtend: !st.over && mafia.canExtend(s, uid),
      extendSec: EXTEND_SEC,
      targets: mafia.targets(s, uid),
      seats: s.ids.map((id) => ({
        id,
        name: name(id),
        alive: s.alive.has(id),
        // роль видна у выбывших, у своих охотников, всем выбывшим игрокам и всем после игры
        role: st.over || dead || !s.alive.has(id) || (iAmHunter && s.roles[id] === 'hunter') ? ROLE[s.roles[id]] : null,
        votes: tally[id] ?? 0,
        by: by[id] ?? [],
      })),
      noneVotes: showVotes && !night ? tally[0] ?? 0 : 0,
      noneBy: showVotes && !night ? by[0] ?? [] : [],
      votes: showVotes ? [...s.votes].map(([from, to]) => ({ from: name(from), to: to ? name(to) : 'hech kim' })) : [],
      waitingFor: mafia.voters(s).filter((id) => !s.votes.has(id)).length,
      hunters: huntersCount(s.ids.length), // сколько охотников в игре — по правилу и так известно всем
      log: s.log.slice(-8),
      status: { over: st.over, text: st.text ?? '', winner: st.winner ?? null },
    };
  },
  act(room, uid, { target, extend, unvote }) {
    if (extend) return mafia.extend(room.state, uid, (id) => room.names.get(id));
    if (unvote) return mafia.unvote(room.state, uid);
    if (!Number.isInteger(target)) return 'Oʻyinchini tanlang.';
    return mafia.vote(room.state, uid, target, (id) => room.names.get(id));
  },
  botAct(room) {
    const s = room.state;
    const bot = mafiaRoom.turnId(room);
    if (bot === null) return false;
    const options = mafia.targets(s, bot).filter((id) => id !== 0);
    let choice;
    if (s.phase === 'day' && s.roles[bot] === 'hunter') {
      choice = pick(options.filter((id) => s.roles[id] !== 'hunter').length ? options.filter((id) => s.roles[id] !== 'hunter') : options);
    } else if (s.phase === 'day' && s.votes.size && Math.random() < 0.5) {
      const lead = top(new Map([...s.votes].filter(([, t]) => t !== bot && t !== 0)), true); // бот поддерживает лидера
      choice = lead && options.includes(lead) ? lead : pick(options);
    } else choice = pick(options);
    mafia.vote(s, bot, choice, (id) => room.names.get(id));
    return true;
  },
  resign(room, uid) {
    const s = room.state;
    if (!s.ids.includes(uid)) return 'Siz bu oʻyinda qatnashmaysiz.';
    const error = mafia.leave(s, uid, (id) => room.names.get(id));
    if (error) return error;
    // людей не осталось — боты доигрывают сразу
    if (!s.ids.some((id) => !isBot(id) && s.alive.has(id))) {
      for (let i = 0; i < 1000 && !s.winner; i++) if (!mafiaRoom.botAct(room)) mafia.resolve(s, (id) => room.names.get(id));
    }
    return null;
  },
  summary(room) {
    const name = (id) => esc(room.names.get(id));
    const st = room.over;
    if (!st) return [`👥 Oʻyinchilar (${room.players.length}): ${room.players.map(name).join(', ')}`];
    const s = room.state;
    // сначала охотники, потом жители; ☠️ — кто выбыл
    const order = [...s.ids].sort((a, b) => (s.roles[a] === 'hunter' ? 0 : 1) - (s.roles[b] === 'hunter' ? 0 : 1));
    return [
      `🏆 <b>${esc(st.text)}</b>`,
      '',
      '🎭 <b>Kim kim edi:</b>',
      ...order.map((id) => `${ROLE[s.roles[id]]} — ${name(id)}${s.alive.has(id) ? '' : ' ☠️'}`),
    ];
  },
};

// ---------- викторина «Millioner»: один игрок, вопросы пишет ИИ ----------

// Источник вопросов: (игроки) → Promise<вопросы>. Ставит miniapp.js (Gemini), в тестах — подделка.
let quizSource = async () => {
  throw new Error('Savollar manbasi sozlanmagan.');
};
export const setQuizSource = (fn) => (quizSource = fn);

const quizRoom = {
  title: '💰 Millioner',
  min: 1,
  max: quiz.MAX_PLAYERS,
  autoStart: false, // в группе набираются игроки, начинает открывший комнату
  levels: null,
  noBots: true,
  categories: CATEGORIES.map(({ key, label }) => ({ key, label })), // категория вопросов — room.cat, выбирают до начала
  simultaneous: true, // вопрос общий, отвечают все сразу
  again: true,
  againAny: true, // «Yana oʻynash» — сразу новая игра тем же составом, согласия всех не ждём
  stateOk: (s) => Array.isArray(s.order), // игры на одного до 14.12.2026 — без списка игроков
  begin(room) {
    room.state = quiz.create(room.players);
  },
  async prepare(room) {
    const s = room.state;
    try {
      const qs = await quizSource(room.players, room.cat ?? 'mix');
      if (!s.done) quiz.ready(s, qs);
      else s.loading = false; // игру бросили, пока писались вопросы — не просить их снова
    } catch (e) {
      s.loading = false;
      s.error = e.message;
    }
  },
  turnId: () => null,
  deadline: (room) => room.state.deadline || null,
  timeout: (room) => quiz.timeout(room.state),
  status(room) {
    const st = quiz.status(room.state);
    if (st.kind !== 'multi') return st;
    const [top] = quiz.ranking(room.state);
    const best = room.state.ps[top].prize;
    const winners = room.state.order.filter((id) => room.state.ps[id].prize === best && best > 0);
    const names = winners.map((id) => room.names.get(Number(id))).join(', ');
    return { ...st, winners: winners.map(Number), text: best ? `🏆 ${names} — ${quiz.money(best)}` : 'Hech kim yutmadi.' };
  },
  view(room, uid, st) {
    const s = room.state;
    const q = quiz.current(s);
    const me = quiz.player(s, uid);
    const shown = s.phase === 'reveal' || st.over; // верный ответ уходит с сервера только после разбора
    // выбывший раньше смотрит уже чужие вопросы: его старый ответ и подсказки к ним не относятся
    const blank = { chosen: null, hidden: [], used: { fifty: true, hall: true, friend: true }, hall: null, friend: null };
    const mine = me && (!me.out || me.at === s.idx) ? me : blank;
    return {
      multi: quiz.multi(s),
      loading: s.loading,
      error: s.error,
      idx: s.idx,
      count: quiz.COUNT,
      prizes: quiz.PRIZES,
      safe: [...quiz.SAFE],
      stage: s.phase,
      left: s.deadline ? Math.max(0, Math.round((s.deadline - Date.now()) / 1000)) : null,
      question: q && { text: q.q, options: q.options, correct: shown ? q.correct : null, note: shown ? q.note : null },
      alive: Boolean(me && !me.out),
      out: me?.out ?? null,
      outcome: me?.out ? quiz.outcome(me) : null,
      chosen: mine.chosen,
      hidden: mine.hidden,
      used: mine.used,
      hall: mine.hall,
      friend: mine.friend,
      won: me?.prize ?? 0,
      reached: me ? quiz.PRIZES.indexOf(me.prize) + 1 : s.idx, // сколько ступенек лесенки пройдено
      // кто как ответил — чужой выбор виден только в разборе, до него — лишь «ответил»
      players: quiz.ranking(s).map((id) => {
        const p = s.ps[id];
        const hereNow = !p.out || p.at === s.idx;
        return {
          id: Number(id),
          name: room.names.get(Number(id)),
          prize: p.prize,
          out: p.out,
          answered: s.phase === 'ask' && !p.out && p.chosen !== null,
          chosen: shown && hereNow && s.phase === 'reveal' ? p.chosen : null,
        };
      }),
      status: { over: st.over, text: st.text ?? '', kind: st.kind ?? null },
    };
  },
  act(room, uid, { answer, help, next, retry }) {
    const s = room.state;
    if (!quiz.player(s, uid)) return 'Siz bu oʻyinda qatnashmaysiz.';
    if (retry) {
      if (!s.error) return 'Savollar allaqachon bor.';
      s.error = null;
      s.loading = true;
      return null;
    }
    if (next) {
      // вдвоём и больше дальше переходит любой, кто ещё в игре (или само по времени)
      if (quiz.multi(s) && quiz.player(s, uid).out) return 'Siz oʻyindan chiqdingiz.';
      return quiz.next(s);
    }
    if (help) return quiz.help(s, uid, help);
    return quiz.answer(s, uid, answer);
  },
  resign: (room, uid) => quiz.walk(room.state, uid),
  summary(room) {
    const s = room.state;
    const name = (id) => esc(room.names.get(Number(id)));
    if (!room.over) {
      const who = room.players.map((id) => esc(room.names.get(id))).join(', ');
      return [`🎯 ${room.players.length > 1 ? 'Oʻyinchilar' : 'Oʻyinchi'}: <b>${who}</b>`, `❓ ${quiz.COUNT} ta savol, yutuq — ${quiz.money(quiz.PRIZES.at(-1))} gacha`];
    }
    if (quiz.multi(s)) {
      const medal = ['🥇', '🥈', '🥉'];
      return [
        '🏁 <b>Oʻyin tugadi</b>',
        ...quiz.ranking(s).map((id, k) => `${medal[k] ?? `${k + 1}.`} <b>${name(id)}</b> — ${esc(quiz.outcome(s.ps[id]))}`),
      ];
    }
    const id = s.order[0];
    const p = s.ps[id];
    if (p.out === 'win') return [`🏆 <b>${name(id)}</b> barcha ${quiz.COUNT} savolga toʻgʻri javob berdi!`, `💰 Yutuq: <b>${quiz.money(p.prize)}</b>`];
    if (p.out === 'walk') {
      return [`💼 <b>${name(id)}</b> pulni olib ketdi: <b>${quiz.money(p.prize)}</b>`, s.questions.length ? `📋 ${p.at + (s.phase === 'reveal' ? 1 : 0)} ta savolga toʻgʻri javob berdi.` : ''].filter(Boolean);
    }
    const q = quiz.current(s);
    return [
      `❌ <b>${name(id)}</b> ${p.at + 1}-savolda xato qildi.`,
      `💰 Yutuq: <b>${quiz.money(p.prize)}</b>`,
      '',
      `❓ ${esc(q.q)}`,
      `✅ Toʻgʻri javob: ${quiz.LETTERS[q.correct]}) ${esc(q.options[q.correct])}`,
    ];
  },
};

// ---------- боулинг: 1–6 игроков по очереди, бросок считает сервер (src/games/bowling.js) ----------

const bowlingRoom = {
  title: '🎳 Bouling',
  min: 1,
  max: bowling.MAX_PLAYERS,
  autoStart: false, // в группе набираются игроки, начинает открывший комнату
  levels: null,
  botLevels: bowling.BOT_LEVELS, // бот садится за дорожку как игрок; силу выбирают при добавлении
  soloBots: [0, 5], // в чате с ботом: 0 — играть одному
  again: true,
  againAny: true,
  stateOk: (s) => Array.isArray(s?.order) && Array.isArray(s?.rack),
  async botAct(room) {
    const s = room.state;
    const id = bowling.current(s);
    return bowling.roll(s, id, bowling.botThrow(s.rack, room.botLevel?.[id] ?? 1)) === null;
  },
  begin(room) {
    room.state = bowling.create(room.players);
  },
  turnId: (room) => bowling.current(room.state),
  deadline: (room) => room.state.deadline || null,
  timeout: (room) => bowling.autoRoll(room.state),
  status(room) {
    const s = room.state;
    if (!s.done) return { over: false };
    const [best] = bowling.ranking(s);
    const first = bowling.ranking(s).filter((r) => !r.out && r.total === best.total);
    const top = first.map((r) => room.names.get(Number(r.id)));
    return { over: true, kind: 'bowling', winners: s.order.length > 1 ? first.map((r) => Number(r.id)) : undefined, text: s.order.length > 1 ? `🏆 ${top.join(', ')} — ${best.total} ochko` : `Natija: ${best.total} ochko` };
  },
  view(room, uid, st) {
    const s = room.state;
    const me = s.order.includes(uid) && !s.out.includes(uid);
    return {
      players: s.order.map((id) => ({ id, name: room.names.get(id), out: s.out.includes(id), ...bowling.score(s.rolls[id]) })),
      turn: bowling.current(s),
      frame: s.frame,
      ball: bowling.ballNo(s),
      rack: s.rack,
      last: s.last,
      myTurn: !st.over && me && bowling.current(s) === uid,
      left: s.deadline ? Math.max(0, Math.round((s.deadline - Date.now()) / 1000)) : null,
      status: { over: st.over, text: st.text ?? '' },
    };
  },
  act(room, uid, body) {
    return bowling.roll(room.state, uid, body?.throw, Date.now(), body?.steer);
  },
  resign: (room, uid) => bowling.leave(room.state, uid),
  posKey: (room) => `${room.state.n}|${room.state.cur}|${room.state.out.length}`,
  summary(room) {
    const s = room.state;
    const name = (id) => esc(room.names.get(Number(id)));
    if (!room.over) {
      const who = room.players.map((id) => esc(room.names.get(id))).join(', ');
      return [`🎯 ${room.players.length > 1 ? 'Oʻyinchilar' : 'Oʻyinchi'}: <b>${who}</b>`, '🎳 10 freym, navbat bilan'];
    }
    const medal = ['🥇', '🥈', '🥉'];
    return ['🏁 <b>Oʻyin tugadi</b>', ...bowling.ranking(s).map((r, k) => `${r.out ? '🚪' : medal[k] ?? `${k + 1}.`} <b>${name(r.id)}</b> — ${r.total} ochko${r.out ? ' (chiqib ketdi)' : ''}`)];
  },
};

// бильярд, свободная игра (кто забил больше): двое; первый в комнате — 'w' (разбивает), второй — 'b'. Удар считает сервер, клиент проигрывает кадры
const billiardsRoom = {
  title: '🎱 Bilyard',
  min: 2,
  max: 2,
  autoStart: false, // в группе: второй игрок или бот, потом «Boshlash»
  levels: null,
  botLevels: billiards.BOT_LEVELS,
  soloBots: [1, 1],
  again: true,
  againAny: true,
  stateOk: (s) => Array.isArray(s?.balls) && s.balls.length === 16 && Boolean(s.pocketed), // старые партии «восьмёрки» не поднимаем
  side: (room, uid) => (room.players[0] === uid ? 'w' : room.players[1] === uid ? 'b' : null),
  idOf: (room, c) => room.players[c === 'w' ? 0 : 1],
  begin(room) {
    room.state = billiards.create();
  },
  turnId(room) {
    return this.idOf(room, room.state.turn);
  },
  async botAct(room) {
    const s = room.state;
    const id = this.idOf(room, s.turn);
    return billiards.shoot(s, s.turn, billiards.botShot(s, s.turn, room.botLevel?.[id] ?? 1)) === null;
  },
  deadline: (room) => room.state.deadline || null,
  timeout(room) {
    // время вышло — ход переходит
    const s = room.state;
    s.turn = s.turn === 'w' ? 'b' : 'w';
    s.text = 'Vaqt tugadi — navbat raqibga.';
    s.deadline = Date.now() + billiards.TURN_SEC * 1000;
  },
  status(room) {
    const s = room.state;
    if (!s.done) return { over: false };
    if (!s.winner) return { over: true, kind: 'billiards', winner: null, text: `🤝 ${s.text}` };
    return { over: true, kind: 'billiards', winner: this.idOf(room, s.winner), text: `🏆 ${room.names.get(this.idOf(room, s.winner))} — ${s.text}` };
  },
  view(room, uid, st) {
    const s = room.state;
    const me = this.side(room, uid);
    const myTurn = !st.over && me === s.turn;
    return {
      players: ['w', 'b'].map((c) => ({ id: this.idOf(room, c), name: room.names.get(this.idOf(room, c)), side: c, pocketed: s.pocketed[c] })),
      me,
      turn: s.turn,
      turnId: this.idOf(room, s.turn),
      balls: s.balls,
      targets: billiards.targets(s),
      inHand: s.inHand,
      breakShot: s.breakShot,
      last: s.last,
      text: s.text,
      myTurn,
      left: s.deadline && !st.over ? Math.max(0, Math.round((s.deadline - Date.now()) / 1000)) : null,
      status: { over: st.over, text: st.text ?? '' },
    };
  },
  act(room, uid, body) {
    const c = this.side(room, uid);
    if (!c) return 'Siz bu oʻyinda emassiz.';
    return billiards.shoot(room.state, c, body);
  },
  resign(room, uid) {
    const c = this.side(room, uid);
    if (!c) return 'Siz bu oʻyinda emassiz.';
    const s = room.state;
    s.done = true;
    s.winner = c === 'w' ? 'b' : 'w';
    s.text = 'raqib taslim boʻldi.';
    s.deadline = null;
    return null;
  },
  posKey: (room) => `${room.state.n}|${room.state.turn}|${room.state.done}`,
  summary(room) {
    const s = room.state;
    const name = (c) => esc(room.names.get(this.idOf(room, c)));
    if (!room.over) return [`🎱 <b>${name('w')}</b> va <b>${name('b')}</b>`, 'Kim koʻp shar tushirsa — oʻsha yutadi'];
    const score = `${name('w')} ${s.pocketed.w.length} – ${s.pocketed.b.length} ${name('b')}`;
    return ['🏁 <b>Oʻyin tugadi</b>', s.winner ? `🏆 <b>${name(s.winner)}</b> yutdi` : '🤝 Durang', `🎱 ${score}`];
  },
};

export const ADAPTERS = { chess: chessRoom, checkers: checkersRoom, bura: buraRoom, mafia: mafiaRoom, millioner: quizRoom, bowling: bowlingRoom, billiards: billiardsRoom };
