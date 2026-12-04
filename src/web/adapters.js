// Правила игр для комнат Mini App: как начать, что показать игроку, как ходить, ход бота.
// Сами правила — те же движки, что и в игре кнопками (src/games/*), здесь только обвязка.
//
// Общий вид адаптера:
//   title, min, max — название и сколько игроков; autoStart — начинать, как только набрались;
//   levels — уровни бота (null — уровней нет);
//   begin(room, level) — раздать/расставить; turnId(room) — чей ход (id игрока);
//   status(room) → { over, … }; view(room, uid, st) — что видит этот человек;
//   act(room, uid, body) → текст отказа или null; botAct(room) — ход бота (false — ход отменён);
//   resign(room, uid) → текст отказа или null; summary(room) — строки для сообщения в группе.
import { chess } from '../games/chess.js';
import { checkers, captures, quietMoves, mustCapture } from '../games/checkers.js';
import { bura, points, MIN_PLAYERS, MAX_PLAYERS } from '../games/bura.js';
import { shuffle } from '../games/util.js';

export const BOT_ID = 0; // бот в шахматах и шашках; боты буры — отрицательные id
export const isBot = (id) => id <= 0; // id людей в Telegram — положительные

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
    begin(room, level) {
      const [a, b] = Math.random() < 0.5 ? room.players : [...room.players].reverse();
      room.colors = { w: a, b };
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
      return {
        players: `⚪ ${p.w.name} — ⚫ ${p.b.name}`,
        result: st ? st.text + (st.winner ? ` Gʻolib: ${p[st.winner].name}.` : '') : null,
      };
    },
  };
}

const chessRoom = {
  ...duel(chess),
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
      status: this.statusView(st),
    };
  },
  act(room, uid, { from, to }) {
    const s = room.state;
    if (typeof from !== 'string' || typeof to !== 'string') return 'Notoʻgʻri yurish.';
    if (!s.c.moves({ verbose: true }).some((m) => m.from === from && m.to === to)) return 'Bunday yurib boʻlmaydi.';
    const done = s.c.move({ from, to, promotion: 'q' }); // превращение — всегда в ферзя
    s.lastMove = { from, to, san: done.san };
    return null;
  },
  async botAct(room) {
    const s = room.state;
    const before = s.c.history().length;
    await chess.botMove(s);
    if (room.over || s.c.history().length === before) return false; // пока думал, партию сдали
    const m = s.c.history({ verbose: true }).at(-1);
    s.lastMove = { from: m.from, to: m.to, san: m.san };
    return true;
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
  resign(room, uid) {
    const s = room.state;
    if (!s.order.includes(uid) || s.out.has(uid)) return 'Siz bu oʻyinda qatnashmaysiz.';
    bura.resign(s, uid);
    // остались одни боты — доигрывают сразу, итог виден
    if (!humansLeft(s)) while (!bura.status(s).over) bura.botPlay(s);
    return null;
  },
  summary(room) {
    const names = room.players.map((id) => room.names.get(id)).join(', ');
    const st = room.over;
    if (!st) return { players: names, result: null };
    const score = [...st.scores].sort((a, b) => b.pts - a.pts).map((x) => `${room.names.get(x.id)} — ${x.pts}`).join(', ');
    return { players: names, result: `${st.text} Gʻolib: ${st.winners.map((id) => room.names.get(id)).join(', ')}. Ochkolar: ${score}.` };
  },
};

export const ADAPTERS = { chess: chessRoom, checkers: checkersRoom, bura: buraRoom };
