// Соперник-бот для шахмат, шашек и буры. Бот играет честно: видит только то, что видел бы игрок.
import { Chess } from 'chess.js';

// ---------- шахматы: перебор на 3 полухода с отсечением ----------

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const center = (sq) => {
  const f = sq.charCodeAt(0) - 97;
  const r = Number(sq[1]) - 1;
  return 6 - (Math.abs(3.5 - f) + Math.abs(3.5 - r)); // 0 по краям … 6 в центре
};

function evalChess(c) {
  let score = 0;
  for (const row of c.board()) {
    for (const p of row) {
      if (!p) continue;
      let v = VAL[p.type];
      if (p.type === 'n') v += center(p.square) * 6; // конь в центре сильнее
      if (p.type === 'b') v += center(p.square) * 3;
      if (p.type === 'p') v += center(p.square) * 2 + (p.color === 'w' ? Number(p.square[1]) - 2 : 7 - Number(p.square[1])) * 2;
      score += p.color === 'w' ? v : -v;
    }
  }
  return c.turn() === 'w' ? score : -score;
}

// chess.js перечисляет ходы медленно (~1 мс), поэтому на последнем уровне ходы не перечисляем —
// только оценка позиции; мат и пат видны уровнем выше
class Timeout extends Error {}

function negamax(c, depth, alpha, beta, deadline = Infinity) {
  if (depth === 0) return evalChess(c);
  if (Date.now() > deadline) throw new Timeout();
  const moves = c.moves({ verbose: true });
  if (!moves.length) return c.inCheck() ? -100000 - depth : 0;
  moves.sort((a, b) => (b.captured ? VAL[b.captured] : 0) - (a.captured ? VAL[a.captured] : 0));
  let best = -Infinity;
  for (const m of moves) {
    c.move(m);
    let score;
    try {
      score = -negamax(c, depth - 1, -beta, -alpha, deadline);
    } finally {
      c.undo();
    }
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function rootSearch(c, depth, deadline) {
  let best = null;
  let bestScore = -Infinity;
  for (const m of c.moves({ verbose: true })) {
    c.move(m);
    let score;
    try {
      score = -negamax(c, depth - 1, -Infinity, Infinity, deadline) + Math.random() * 8; // немного разнообразия
    } finally {
      c.undo();
    }
    if (score > bestScore) {
      bestScore = score;
      best = { from: m.from, to: m.to };
    }
  }
  return best;
}

/**
 * Лучший ход для стороны, которая ходит: { from, to }.
 * Сначала перебор на 2 полухода (быстро), затем на 3 — если укладывается в budgetMs;
 * пока бот думает, процесс никому не отвечает, поэтому время ограничено.
 */
export function chessBotMove(fen, budgetMs = 1500) {
  const c = new Chess(fen);
  let best = rootSearch(c, 2, Infinity);
  try {
    best = rootSearch(c, 3, Date.now() + budgetMs) ?? best;
  } catch (e) {
    if (!(e instanceof Timeout)) throw e;
  }
  return best;
}

// ---------- шашки: перебор полных ходов с отсечением, глубина — по уровню ----------

/** engine — объект checkers (tap/status), clone — копия состояния. */
// onScore(v) — оценка лучшего хода (для стороны, которая ходит) после каждой законченной глубины
export function checkersBotMoves(engine, s, depth = 6, { noise = 5, fallback = depth, budgetMs = Infinity, onScore = null } = {}) {
  const clone = (x) => ({ ...x, b: x.b.map((p) => p && { ...p }), captured: new Set(x.captured), targets: [...x.targets] });

  // все полные ходы: последовательность нажатий и позиция после хода
  function fullMoves(st) {
    const out = [];
    const expand = (c, seq) => {
      if (c.chain === null) return out.push({ seq, state: c });
      for (const t of c.targets) {
        const d = clone(c);
        engine.tap(d, t.to);
        expand(d, [...seq, t.to]);
      }
    };
    for (let i = 0; i < 64; i++) {
      if (st.b[i]?.c !== st.turn) continue;
      const c = clone(st);
      if (engine.tap(c, i).alert) continue;
      for (const t of c.targets) {
        const d = clone(c);
        engine.tap(d, t.to);
        expand(d, [i, t.to]);
      }
    }
    return out;
  }

  const evaluate = (st) => {
    let v = 0;
    st.b.forEach((p, i) => {
      if (!p) return;
      const r = Math.floor(i / 8);
      const adv = p.c === 'w' ? 7 - r : r;
      const val = p.k ? 300 : 100 + adv * 4;
      v += p.c === st.turn ? val : -val;
    });
    return v;
  };

  function search(st, d, alpha, beta, deadline) {
    const status = engine.status(st);
    if (status.over) return -100000 - d; // ходить некому или нечем — проигрыш стороны, которая ходит
    if (d === 0) return evaluate(st);
    if (Date.now() > deadline) throw new Timeout();
    let best = -Infinity;
    for (const m of fullMoves(st)) {
      const score = -search(m.state, d - 1, -beta, -alpha, deadline);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  const root = fullMoves(s);
  const pick = (d, deadline) => {
    let best = null;
    let bestScore = -Infinity;
    for (const m of root) {
      const score = -search(m.state, d - 1, -Infinity, Infinity, deadline) + Math.random() * noise;
      if (score > bestScore) {
        bestScore = score;
        best = m.seq;
      }
    }
    if (best) onScore?.(bestScore);
    return best;
  };
  // сначала гарантированный ход на fallback, затем — глубже, если успеваем
  let best = pick(Math.min(depth, fallback), Infinity);
  if (depth > fallback) {
    try {
      best = pick(depth, Date.now() + budgetMs) ?? best;
    } catch (e) {
      if (!(e instanceof Timeout)) throw e;
    }
  }
  return best; // нажатия: [откуда, куда, (куда дальше при серии взятий)…]
}

/**
 * Шансы белых в шашках, %: перебор как у бота (fallback-глубина гарантированно, глубже — пока есть время),
 * оценка — материал в сотых шашки, переводится в вероятность. Конец игры — 0 или 100.
 */
export function checkersWinPct(engine, s, { depth = 6, fallback = 4, budgetMs = 300 } = {}) {
  if (engine.status(s).over) return s.turn === 'w' ? 0 : 100;
  let score = null;
  checkersBotMoves(engine, s, depth, { noise: 0, fallback, budgetMs, onScore: (v) => (score = v) });
  if (score === null) return null;
  const mine = score >= 90000 ? 100 : score <= -90000 ? 0 : 100 / (1 + Math.exp(-score / 200)); // +1 шашка ≈ 62%
  return s.turn === 'w' ? mine : 100 - mine;
}

/**
 * Уровни силы бота в шашках: глубина перебора (полных ходов) и «шум» в оценке —
 * чем он больше, тем чаще бот выбирает не лучший ход. Usta думает до 1,5 с.
 */
export const CHECKERS_LEVELS = [
  { name: 'Oson', depth: 1, noise: 150 },
  { name: 'Oʻrtacha', depth: 3, noise: 30 },
  { name: 'Qiyin', depth: 5, noise: 5 },
  { name: 'Juda qiyin', depth: 7, noise: 2 },
  { name: 'Usta', depth: 8, noise: 0, fallback: 7, budgetMs: 1500 },
];

// ---------- бура: простые правила ----------

const RANKS = ['6', '7', '8', '9', 'V', 'D', 'K', '10', 'T'];
const PTS = { T: 11, 10: 10, K: 4, D: 3, V: 2 };
const pts = (c) => PTS[c.r] ?? 0;

function combos(arr, n, start = 0, acc = [], out = []) {
  if (acc.length === n) out.push([...acc]);
  else for (let i = start; i < arr.length; i++) combos(arr, n, i + 1, [...acc, i], out);
  return out;
}

/**
 * Выбор карт бота в буре: индексы карт его руки.
 * Ход — одна самая «дешёвая» карта (без очков, не козырь), при паре мелких одной масти — обе.
 * Ответ — бьёт самой дешёвой подходящей комбинацией, если на столе есть очки или бить нечем дорогим;
 * иначе сбрасывает самые дешёвые карты.
 */
export function buraBotPick(s, who, { beatsAll, maxLead }) {
  const hand = s.hands[who];
  const trump = s.trump;
  const cost = (c) => pts(c) * 3 + RANKS.indexOf(c.r) + (c.s === trump ? 40 : 0);
  const order = [...hand.keys()].sort((a, b) => cost(hand[a]) - cost(hand[b]));

  if (!s.table) {
    const first = order[0];
    const pair = order.find((i) => i !== first && hand[i].s === hand[first].s && hand[i].s !== trump && pts(hand[i]) === 0);
    return pair !== undefined && pts(hand[first]) === 0 && maxLead >= 2 ? [first, pair] : [first];
  }

  const n = s.table.lead.length;
  const onTable = [...s.table.lead, ...s.table.answers.flatMap((a) => a.cards)].reduce((k, c) => k + pts(c), 0);
  const beating = combos(hand, n)
    .filter((idx) => beatsAll(idx.map((i) => hand[i]), s.table.best, trump))
    .sort((a, b) => a.reduce((k, i) => k + cost(hand[i]), 0) - b.reduce((k, i) => k + cost(hand[i]), 0));
  if (beating.length) {
    const cheapest = beating[0];
    const price = cheapest.reduce((k, i) => k + cost(hand[i]), 0);
    if (onTable > 0 || price < 40 * n) return cheapest;
  }
  return order.slice(0, n);
}
