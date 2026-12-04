// Русские шашки: бить обязательно (назад тоже), дамка ходит и бьёт на любое расстояние,
// за один ход шашку нельзя перепрыгнуть дважды, сбитые снимаются после хода,
// шашка, дошедшая до последней горизонтали во время боя, продолжает бить уже дамкой.
// Клетка i = r*8 + c, r = 0 — верх доски (там начинают чёрные), белые внизу.
import { LIGHT, DARK, TARGET } from './util.js';
import { checkersBotMoves, CHECKERS_LEVELS } from './ai.js';

const DEFAULT_LEVEL = 2;

const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const PIECE = { w: '⚪', b: '⚫' };
const KING = { w: '🤍', b: '🖤' };
const on = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const dark = (i) => (Math.floor(i / 8) + (i % 8)) % 2 === 1;
const sqName = (i) => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8));
const lastRow = (color) => (color === 'w' ? 0 : 7);

/** Шаги боя для фигуры на клетке i: [{ to, over }]. captured — уже сбитые в этом ходу. */
export function captures(b, i, captured, filter = true) {
  const p = b[i];
  const r0 = Math.floor(i / 8);
  const c0 = i % 8;
  const res = [];
  for (const [dr, dc] of DIRS) {
    if (!p.k) {
      const r1 = r0 + dr, c1 = c0 + dc, r2 = r0 + 2 * dr, c2 = c0 + 2 * dc;
      if (!on(r2, c2)) continue;
      const oi = r1 * 8 + c1;
      const m = b[oi];
      if (m && m.c !== p.c && !captured.has(oi) && !b[r2 * 8 + c2]) res.push({ to: r2 * 8 + c2, over: oi });
      continue;
    }
    let r = r0 + dr, c = c0 + dc;
    while (on(r, c) && !b[r * 8 + c]) { r += dr; c += dc; }
    if (!on(r, c)) continue;
    const oi = r * 8 + c;
    if (b[oi].c === p.c || captured.has(oi)) continue; // свою и уже сбитую не перепрыгнуть
    const lands = [];
    r += dr; c += dc;
    while (on(r, c) && !b[r * 8 + c]) { lands.push(r * 8 + c); r += dr; c += dc; }
    // если с какого-то поля бой продолжается, дамка обязана встать туда
    const cont = filter ? lands.filter((l) => canContinue(b, i, l, oi, captured)) : [];
    for (const l of cont.length ? cont : lands) res.push({ to: l, over: oi });
  }
  return res;
}

function canContinue(b, from, to, over, captured) {
  const p = b[from];
  b[to] = p; b[from] = null; captured.add(over);
  const ok = captures(b, to, captured, false).length > 0;
  b[from] = p; b[to] = null; captured.delete(over);
  return ok;
}

export function quietMoves(b, i) {
  const p = b[i];
  const r0 = Math.floor(i / 8), c0 = i % 8;
  const res = [];
  for (const [dr, dc] of DIRS) {
    if (!p.k && dr !== (p.c === 'w' ? -1 : 1)) continue; // простая шашка ходит только вперёд
    let r = r0 + dr, c = c0 + dc;
    while (on(r, c) && !b[r * 8 + c]) {
      res.push({ to: r * 8 + c, over: null });
      if (!p.k) break;
      r += dr; c += dc;
    }
  }
  return res;
}

const own = (b, color) => b.map((p, i) => (p?.c === color ? i : -1)).filter((i) => i >= 0);
export const mustCapture = (b, color) => own(b, color).some((i) => captures(b, i, new Set()).length);

export function initialBoard() {
  const b = Array(64).fill(null);
  for (let i = 0; i < 64; i++) {
    if (!dark(i)) continue;
    const r = Math.floor(i / 8);
    if (r < 3) b[i] = { c: 'b', k: false };
    if (r > 4) b[i] = { c: 'w', k: false };
  }
  return b;
}

function endTurn(s) {
  for (const i of s.captured) s.b[i] = null;
  s.captured = new Set();
  s.chain = null;
  s.sel = null;
  s.targets = [];
  s.turn = s.turn === 'w' ? 'b' : 'w';
}

function step(s, t) {
  const from = s.sel;
  const p = s.b[from];
  s.b[t.to] = p;
  s.b[from] = null;
  if (!p.k && Math.floor(t.to / 8) === lastRow(p.c)) p.k = true;
  if (t.over === null) {
    s.last = `${sqName(from)}–${sqName(t.to)}`;
    endTurn(s);
    return {};
  }
  s.captured.add(t.over);
  s.last = (s.chain === null ? sqName(from) : s.last) + `:${sqName(t.to)}`;
  const next = captures(s.b, t.to, s.captured);
  if (next.length) {
    s.chain = t.to; // бой продолжается этой же шашкой
    s.sel = t.to;
    s.targets = next;
    return {};
  }
  endTurn(s);
  return {};
}

export const checkers = {
  title: '⚪ Shashka',
  icons: { w: '⚪ Oqlar', b: '⚫ Qoralar' },

  /** Уровни силы бота — перед партией с ботом игрок выбирает один. */
  levels: CHECKERS_LEVELS.map((l) => l.name),

  /** create(уровень) или create(доска) — доску передают тесты. */
  create(level = DEFAULT_LEVEL, b = initialBoard()) {
    if (Array.isArray(level)) [b, level] = [level, DEFAULT_LEVEL];
    return { b, turn: 'w', sel: null, chain: null, captured: new Set(), targets: [], last: '', level };
  },

  turn: (s) => s.turn,

  cell(s, i) {
    if (!dark(i)) return LIGHT;
    const p = s.b[i];
    const g = p ? (s.captured.has(i) ? '❌' : (p.k ? KING : PIECE)[p.c]) : null;
    if (s.sel === i) return `[${g}]`;
    if (s.targets.some((t) => t.to === i)) return TARGET;
    return g ?? DARK;
  },

  tap(s, i) {
    const t = s.targets.find((x) => x.to === i);
    if (s.chain !== null) {
      if (!t) return { alert: 'Shu dona bilan urishda davom eting.' };
      return step(s, t);
    }
    if (s.sel !== null && t) return step(s, t);
    const p = s.b[i];
    if (p && p.c === s.turn) {
      const must = mustCapture(s.b, s.turn);
      const moves = must ? captures(s.b, i, new Set()) : quietMoves(s.b, i);
      if (!moves.length) return { alert: must ? 'Urish majburiy — ura oladigan donani tanlang.' : 'Bu dona bilan yurib boʻlmaydi.' };
      s.sel = i;
      s.targets = moves;
      return {};
    }
    if (s.sel !== null) {
      s.sel = null;
      s.targets = [];
      return {};
    }
    return { alert: 'Oʻz donangizni bosing.' };
  },

  /** Ход бота за сторону, которая сейчас ходит: полный ход, включая серию взятий. */
  botMove(s) {
    const lv = CHECKERS_LEVELS[s.level] ?? CHECKERS_LEVELS[DEFAULT_LEVEL];
    const seq = checkersBotMoves(checkers, s, lv.depth, lv);
    if (!seq) return;
    s.sel = null;
    s.targets = [];
    for (const i of seq) checkers.tap(s, i);
  },

  status(s) {
    const other = s.turn === 'w' ? 'b' : 'w';
    const pieces = own(s.b, s.turn);
    if (!pieces.length) return { over: true, winner: other, text: 'Hamma donalar urib olindi.' };
    const canMove = mustCapture(s.b, s.turn) || pieces.some((i) => quietMoves(s.b, i).length);
    if (!canMove) return { over: true, winner: other, text: 'Yurish uchun joy yoʻq.' };
    return { over: false, text: s.chain !== null ? 'Urishda davom eting!' : '' };
  },
};
