// Шансы сторон в шахматах и шашках: перевод оценки движка в проценты.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { winPctFromInfo, stockfishEval, stopStockfish } from '../src/games/stockfish.js';
import { checkersWinPct } from '../src/games/ai.js';
import { checkers } from '../src/games/checkers.js';

after(() => stopStockfish());

test('Stockfish: сотые пешки и мат → шансы белых с любой стороны хода', () => {
  assert.equal(winPctFromInfo('info depth 10 score cp 0 nodes 1', 'w'), 50);
  const plus = winPctFromInfo('info depth 10 score cp 300 nodes 1', 'w');
  assert.ok(plus > 75 && plus < 85, `+3 пешки у белых ≈ 80%, вышло ${plus}`);
  assert.equal(Math.round(winPctFromInfo('info depth 10 score cp 300 nodes 1', 'b')), Math.round(100 - plus), 'ходят чёрные — их перевес');
  assert.equal(winPctFromInfo('info depth 5 score mate 2', 'w'), 100);
  assert.equal(winPctFromInfo('info depth 5 score mate -2', 'w'), 0);
  assert.equal(winPctFromInfo('info depth 5 score mate 0', 'b'), 100, 'чёрным мат');
  assert.equal(winPctFromInfo('info string NNUE', 'w'), null);
});

test('Stockfish: лишний ферзь у белых — шансы белых больше 90%', async () => {
  const pct = await stockfishEval('4k3/8/8/8/8/8/8/3QK3 w - - 0 1');
  assert.ok(pct > 90, `вышло ${pct}`);
});

test('шашки: начало — поровну, лишние шашки — перевес, конец игры — 0 или 100', () => {
  const s = checkers.create();
  const start = checkersWinPct(checkers, structuredClone(s));
  assert.ok(Math.abs(start - 50) < 10, `в начале ≈ 50%, вышло ${start}`);
  // у чёрных убрали три шашки
  const up = structuredClone(s);
  let removed = 0;
  up.b = up.b.map((p) => (p?.c === 'b' && removed < 3 ? (removed++, null) : p));
  assert.ok(checkersWinPct(checkers, up) > 70);
  const none = structuredClone(s);
  none.b = none.b.map((p) => (p?.c === 'b' ? null : p));
  none.turn = 'b';
  assert.equal(checkersWinPct(checkers, none), 100, 'у чёрных нет шашек — белые выиграли');
});
