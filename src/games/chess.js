// Шахматы: правила — chess.js, здесь партия и ход бота. Доску рисует Mini App (public/app.js).
import { Chess } from 'chess.js';
import { stockfishMove, CHESS_LEVELS, DEFAULT_LEVEL } from './stockfish.js';

export const chess = {
  title: '♟ Shaxmat',

  /** Уровни силы бота — перед партией с ботом игрок выбирает один. */
  levels: CHESS_LEVELS.map((l) => l.name),

  create: (level = DEFAULT_LEVEL) => ({ c: new Chess(), level }),

  turn: (s) => s.c.turn(),

  /** Ход бота за сторону, которая сейчас ходит (Stockfish на уровне s.level). */
  async botMove(s) {
    const fen = s.c.fen();
    const m = await stockfishMove(fen, s.level);
    if (m && s.c.fen() === fen) s.c.move(m); // пока думал, партию могли сдать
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
