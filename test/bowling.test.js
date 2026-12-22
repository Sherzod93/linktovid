// Боулинг: счёт по правилам 10 фреймов, физика броска, очередь игроков.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as b from '../src/games/bowling.js';

test('счёт: идеальная игра 300, все спэры 5/5 — 150, все девятки — 90', () => {
  assert.equal(b.score(Array(12).fill(10)).total, 300);
  assert.equal(b.score(Array(21).fill(5)).total, 150);
  assert.equal(b.score(Array(10).fill([9, 0]).flat()).total, 90);
  const f = b.score([10, 7, 3, 9, 0]).frames;
  assert.deepEqual(f.map((x) => x.total), [20, 39, 48]);
  assert.deepEqual(f.map((x) => x.marks.join('')), ['X', '7/', '9-']);
  assert.equal(b.score([10, 7]).frames[0].total, null, 'бонус страйка ещё не известен');
});

test('10-й фрейм: X X X, 9/ и бросок, открытый — без третьего', () => {
  const base = Array(18).fill(0);
  assert.deepEqual(b.score([...base, 10, 10, 10]).frames[9].marks, ['X', 'X', 'X']);
  assert.deepEqual(b.score([...base, 9, 1, 10]).frames[9].marks, ['9', '/', 'X']);
  assert.equal(b.frameDone([...base, 3, 4], 9), true);
  assert.equal(b.frameDone([...base, 3, 7], 9), false);
  assert.equal(b.tenthReset([10]), true);
  assert.equal(b.tenthReset([3, 7]), true);
  assert.equal(b.tenthReset([10, 4]), false);
});

test('физика: в жёлоб — 0 кеглей, в карман — почти все, слабо по центру — меньше', () => {
  assert.equal(b.simulate({ x: 0.4, angle: 0.03, speed: 8, spin: 0 }).knocked.length, 0);
  assert.ok(b.simulate({ x: 0.06, angle: 0, speed: 8, spin: 0 }).knocked.length >= 8);
  const r = b.simulate({ x: 0, angle: 0, speed: 8, spin: 0 });
  assert.equal(r.frames[0].length, 4 + 10 * 4, 'кадр: шар + 10 кеглей');
  assert.equal(r.standing.length + r.knocked.length, 10);
});

test('физика детерминирована: один бросок — один результат у всех', () => {
  const t = { x: 0.1, angle: -0.004, speed: 7.3, spin: 0.3 };
  assert.deepEqual(b.simulate(t), b.simulate(t));
});

test('очередь: двое игроков по фреймам, второй бросок — по оставшимся кеглям', () => {
  const s = b.create([1, 2], 0);
  assert.equal(b.current(s), 1);
  assert.ok(s.deadline, 'вдвоём — время на бросок');
  assert.equal(b.roll(s, 2, { x: 0, angle: 0, speed: 8, spin: 0 }), 'Hozir sizning navbatingiz emas.');
  assert.equal(b.roll(s, 1, { x: 0.45, angle: 0.06, speed: 8, spin: 0 }), null); // жёлоб
  assert.equal(s.rack.length, 10);
  assert.equal(b.ballNo(s), 2);
  b.roll(s, 1, { x: 0.45, angle: 0.06, speed: 8, spin: 0 });
  assert.equal(b.current(s), 2);
  assert.equal(s.frame, 0);
  assert.equal(s.last.mark, 'gutter');
});

test('один игрок доигрывает 10 фреймов, выход второго не ломает очередь', () => {
  const s = b.create([1], 0);
  assert.equal(s.deadline, null, 'один — без таймера');
  let guard = 0;
  while (!s.done && guard++ < 30) b.autoRoll(s);
  assert.equal(s.done, true);
  assert.equal(b.score(s.rolls[1]).frames.length, 10);

  const m = b.create([1, 2], 0);
  assert.equal(b.leave(m, 1), null);
  assert.equal(b.current(m), 2);
  assert.equal(m.deadline, null, 'остался один — без таймера');
  assert.equal(b.ranking(m)[0].id, 2);
});

test('бот: чемпион в среднем сильнее новичка, бросок в пределах правил', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const game = (lv) => {
    const s = b.create([1], 0);
    while (!s.done) b.roll(s, 1, b.botThrow(s.rack, lv, rnd));
    return b.score(s.rolls[1]).total;
  };
  let weak = 0;
  let strong = 0;
  for (let i = 0; i < 8; i++) {
    weak += game(0);
    strong += game(3);
  }
  assert.ok(strong > weak, `чемпион ${strong / 8} > новичок ${weak / 8}`);
  const t = b.botThrow(b.fullRack(), 2, rnd);
  assert.deepEqual(b.validThrow(t), t);
});

test('комната: бот садится за дорожку и бросает сам', async () => {
  const { createRoom, join, addBot, start } = await import('../src/web/rooms.js');
  const { ADAPTERS } = await import('../src/web/adapters.js');
  const room = createRoom({ game: 'bowling', chatId: null });
  join(room, { id: 41, first_name: 'Ali' });
  assert.equal(addBot(room, 41, 3), null);
  assert.match(room.names.get(-1), /Chempion/);
  assert.equal(start(room, 41), null);
  const s = room.state;
  b.roll(s, 41, { x: 0.45, angle: 0.06, speed: 8, spin: 0 });
  b.roll(s, 41, { x: 0.45, angle: 0.06, speed: 8, spin: 0 });
  assert.equal(b.current(s), -1);
  assert.equal(await ADAPTERS.bowling.botAct(room), true);
  assert.equal(s.last.by, -1);
  clearTimeout(room.timer);
});

test('подруливание после броска: наклон вправо уводит шар вправо, вне пределов — обрезается', () => {
  const t = { x: 0, angle: 0, speed: 7, spin: 0 };
  const xAt = (r) => r.frames[30][0]; // 1,5 с после броска — шар ещё на дорожке
  const none = b.simulate(t, b.fullRack(), []);
  const right = b.simulate(t, b.fullRack(), Array(60).fill(1));
  const left = b.simulate(t, b.fullRack(), Array(60).fill(-1));
  assert.ok(xAt(right) > xAt(none) + 0.1 && xAt(left) < xAt(none) - 0.1);
  assert.deepEqual(b.validSteer([5, -9, 'x', 0.333]), [1, -1, 0, 0.33]);
  assert.equal(b.validSteer(Array(500).fill(0)).length, 200);
});
