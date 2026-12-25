// Вместо src/games/stockfish.js: в телефоне движок отдельным процессом не запустить. Пока играет встроенный перебор
// из ai.js (Stockfish в приложении — шаг 6 плана).
import { Chess } from 'chess.js';
import { chessBotMove } from './ai.js';

/** Уровни: random — как часто ходит наугад, ms — сколько думать. */
export const CHESS_LEVELS = [
  { name: 'Oson', random: 0.5, ms: 200 },
  { name: 'Oʻrtacha', random: 0.15, ms: 600 },
  { name: 'Qiyin', random: 0, ms: 2000 },
];
export const DEFAULT_LEVEL = 1;

/** Ход для стороны, которая ходит: { from, to, promotion? } или null, если ходов нет. */
export async function stockfishMove(fen, levelIndex = DEFAULT_LEVEL) {
  const level = CHESS_LEVELS[levelIndex] ?? CHESS_LEVELS[DEFAULT_LEVEL];
  if (Math.random() >= level.random) return chessBotMove(fen, level.ms);
  const moves = new Chess(fen).moves({ verbose: true });
  const m = moves[Math.floor(Math.random() * moves.length)];
  return m ? { from: m.from, to: m.to, promotion: m.promotion ?? 'q' } : null;
}

const VALUE = { p: 100, n: 300, b: 320, r: 500, q: 900 };
/** Шансы белых, %: без движка — по перевесу в фигурах. */
export async function stockfishEval(fen) {
  let cp = 0;
  for (const ch of fen.split(' ')[0]) {
    const v = VALUE[ch.toLowerCase()];
    if (v) cp += ch === ch.toLowerCase() ? -v : v;
  }
  return 100 / (1 + Math.exp(-0.00368208 * cp));
}

export const stopStockfish = () => {};
