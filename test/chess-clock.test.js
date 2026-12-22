// Шахматные часы: списание и добавка, первые ходы бесплатно, флаг и нехватка фигур на мат.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, clockMoved, clockDeadline, clockView, canMate, clockReset } from '../src/games/chess-clock.js';
import { createRoom, join, act, setTimeControl } from '../src/web/rooms.js';
import { ADAPTERS } from '../src/web/adapters.js';

test('блиц 3+2: первые ходы бесплатно, дальше списание и добавка', () => {
  const c = createClock('blitz3', 0);
  assert.equal(c.w, 180_000);
  assert.equal(clockDeadline(c), null, 'до первых ходов часы стоят');
  clockMoved(c, 'b', 1, 5000);
  clockMoved(c, 'w', 2, 9000);
  assert.equal(c.w, 180_000);
  assert.equal(clockDeadline(c), 9000 + 180_000);
  clockMoved(c, 'b', 3, 19_000); // белые думали 10 с, +2
  assert.equal(c.w, 172_000);
  assert.equal(clockView(c, 29_000).b, 170_000);
  clockReset(c, 'w', 2, 30_000);
  assert.equal(c.turn, 'w');
  assert.equal(createClock('none'), null);
});

test('хватает ли фигур на мат', () => {
  assert.equal(canMate('8/8/8/4k3/8/8/8/4K3 w - - 0 1', 'w'), false);
  assert.equal(canMate('8/8/8/4k3/8/8/8/3NK3 w - - 0 1', 'w'), false);
  assert.equal(canMate('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1', 'w'), true);
  assert.equal(canMate('8/8/8/4k3/8/8/8/2BNK3 w - - 0 1', 'w'), true);
});

test('комната: режим выбирает создатель, партия с часами; флаг падает — проигрыш', () => {
  const room = createRoom({ game: 'chess', chatId: -9 });
  join(room, { id: 31, first_name: 'Ali' });
  assert.equal(setTimeControl(room, 32, 'bullet'), 'Rejimni xonani ochgan odam tanlaydi.');
  assert.equal(setTimeControl(room, 31, 'bullet'), null);
  join(room, { id: 32, first_name: 'Vali' }); // второй — партия началась
  assert.ok(room.clock && room.clock.tc === 'bullet');
  assert.equal(setTimeControl(room, 31, 'rapid'), 'Oʻyin ketyapti — rejim keyingi oʻyindan.');
  const w = room.colors.w;
  const b = room.colors.b;
  assert.equal(act(room, w, { from: 'e2', to: 'e4' }), null);
  assert.equal(act(room, b, { from: 'e7', to: 'e5' }), null);
  assert.ok(clockDeadline(room.clock), 'после двух ходов часы пошли');
  room.clock.since -= 61_000; // белые просрочили; таймер комнаты вызвал бы это сам
  ADAPTERS.chess.timeout(room);
  assert.equal(room.over.winner, 'b');
  assert.match(room.over.text, /vaqti tugadi/);
});
