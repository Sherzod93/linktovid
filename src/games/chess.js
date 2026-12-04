// Шахматы: правила — chess.js, здесь только выбор фигуры и отрисовка. Тексты — узбекские.
// Клетка i = r*8 + c, r = 0 — восьмая горизонталь (белые внизу).
import { Chess } from 'chess.js';
import { LIGHT, DARK, TARGET } from './util.js';
import { stockfishMove, CHESS_LEVELS, DEFAULT_LEVEL } from './stockfish.js';

const T = '︎'; // текстовый вид символа, а не эмодзи (особенно ♟)
const GLYPH = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};
const PROMO = { q: 'farzin', r: 'rux', b: 'fil', n: 'ot' };

const sqName = (i) => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8));

function played(s, done) {
  s.last = done.san + (done.promotion ? ` (${PROMO[done.promotion]})` : '');
  s.sel = null;
  s.targets = [];
}

export const chess = {
  title: '♟ Shaxmat',
  icons: { w: '⚪ Oqlar', b: '⚫ Qoralar' },

  /** Уровни силы бота — перед партией с ботом игрок выбирает один. */
  levels: CHESS_LEVELS.map((l) => l.name),

  create: (level = DEFAULT_LEVEL) => ({ c: new Chess(), sel: null, targets: [], last: '', level }),

  turn: (s) => s.c.turn(),

  cell(s, i) {
    const sq = sqName(i);
    const p = s.c.get(sq);
    const g = p ? GLYPH[p.color][p.type] + T : null;
    if (s.sel === sq) return `[${g}]`;
    if (s.targets.some((m) => m.to === sq)) return g ? `×${g}` : TARGET;
    return g ?? ((Math.floor(i / 8) + (i % 8)) % 2 ? DARK : LIGHT);
  },

  tap(s, i) {
    const sq = sqName(i);
    if (s.sel) {
      const mv = s.targets.find((m) => m.to === sq);
      if (mv) {
        played(s, s.c.move({ from: mv.from, to: mv.to, promotion: 'q' })); // piyoda doim farzinga aylanadi
        return {};
      }
    }
    const p = s.c.get(sq);
    if (p && p.color === s.c.turn()) {
      const moves = s.c.moves({ square: sq, verbose: true });
      if (!moves.length) return { alert: 'Bu dona bilan yurib boʻlmaydi.' };
      s.sel = sq;
      s.targets = moves;
      return {};
    }
    if (s.sel) {
      s.sel = null;
      s.targets = [];
      return {};
    }
    return { alert: 'Oʻz donangizni bosing.' };
  },

  /** Ход бота за сторону, которая сейчас ходит (Stockfish на уровне s.level). */
  async botMove(s) {
    const fen = s.c.fen();
    const m = await stockfishMove(fen, s.level);
    if (m && s.c.fen() === fen) played(s, s.c.move(m)); // пока думал, партию могли сдать
  },

  status(s) {
    const c = s.c;
    const other = c.turn() === 'w' ? 'b' : 'w';
    if (c.isCheckmate()) return { over: true, winner: other, text: 'Mot!' };
    if (c.isStalemate()) return { over: true, winner: null, text: 'Pat — durang.' };
    if (c.isInsufficientMaterial()) return { over: true, winner: null, text: 'Durang: mot qilishga dona yetmaydi.' };
    if (c.isThreefoldRepetition()) return { over: true, winner: null, text: 'Durang: pozitsiya uch marta takrorlandi.' };
    if (c.isDraw()) return { over: true, winner: null, text: 'Durang: 50 yurish davomida urish ham, piyoda yurishi ham boʻlmadi.' };
    return { over: false, text: c.inCheck() ? 'Shoh!' : '' };
  },
};
