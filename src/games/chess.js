// Шахматы: правила — chess.js, здесь только выбор фигуры и отрисовка.
// Клетка i = r*8 + c, r = 0 — восьмая горизонталь (белые внизу).
import { Chess } from 'chess.js';
import { LIGHT, DARK } from './util.js';

const T = '︎'; // текстовый вид символа, а не эмодзи (особенно ♟)
const GLYPH = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};
const PROMO = { q: 'ферзь', r: 'ладья', b: 'слон', n: 'конь' };

const sqName = (i) => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8));

export const chess = {
  title: '♟ Шахматы',
  icons: { w: '⚪ Белые', b: '⚫ Чёрные' },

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
        const done = s.c.move({ from: mv.from, to: mv.to, promotion: 'q' }); // превращение — всегда в ферзя
        s.last = done.san + (done.promotion ? ` (${PROMO[done.promotion]})` : '');
        s.sel = null;
        s.targets = [];
        return {};
      }
    }
    const p = s.c.get(sq);
    if (p && p.color === s.c.turn()) {
      const moves = s.c.moves({ square: sq, verbose: true });
      if (!moves.length) return { alert: 'Этой фигурой ходить некуда.' };
      s.sel = sq;
      s.targets = moves;
      return {};
    }
    if (s.sel) {
      s.sel = null;
      s.targets = [];
      return {};
    }
    return { alert: 'Нажмите на свою фигуру.' };
  },

  status(s) {
    const c = s.c;
    const other = c.turn() === 'w' ? 'b' : 'w';
    if (c.isCheckmate()) return { over: true, winner: other, text: 'Мат!' };
    if (c.isStalemate()) return { over: true, winner: null, text: 'Пат — ничья.' };
    if (c.isInsufficientMaterial()) return { over: true, winner: null, text: 'Ничья: нечем поставить мат.' };
    if (c.isThreefoldRepetition()) return { over: true, winner: null, text: 'Ничья: позиция повторилась трижды.' };
    if (c.isDraw()) return { over: true, winner: null, text: 'Ничья: 50 ходов без взятий и ходов пешкой.' };
    return { over: false, text: c.inCheck() ? 'Шах!' : '' };
  },
};
