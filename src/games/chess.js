// Шахматы: правила — chess.js, здесь только выбор фигуры и отрисовка. Тексты — узбекские.
// Клетка i = r*8 + c, r = 0 — восьмая горизонталь (белые внизу).
import { Chess } from 'chess.js';
import { LIGHT, DARK } from './util.js';
import { chessBotMove } from './ai.js';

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

  create: () => ({ c: new Chess(), sel: null, targets: [], last: '' }),

  turn: (s) => s.c.turn(),

  cell(s, i) {
    const sq = sqName(i);
    const p = s.c.get(sq);
    const g = p ? GLYPH[p.color][p.type] + T : null;
    if (s.sel === sq) return `[${g}]`;
    if (s.targets.some((m) => m.to === sq)) return g ? `×${g}` : '•';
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

  /** Ход бота за сторону, которая сейчас ходит. */
  botMove(s) {
    const m = chessBotMove(s.c.fen());
    if (m) played(s, s.c.move({ ...m, promotion: 'q' }));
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
