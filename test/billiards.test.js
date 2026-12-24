// Бильярд «восьмёрка»: физика удара, правила (фолы, группы, восьмёрка), бот, комната.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as b from '../src/games/billiards.js';

const seeded = (s = 7) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const table = (list) => [{ n: 0, x: -0.6, z: 0, in: false }, ...list].map((q) => ({ in: false, ...q }));
// партия с заданной раскладкой шаров
// прямой удар в угловую лузу (+x, +z): шар n у лузы, биток на линии «луза — шар» в 0,3 м
function straight(n, extra = []) {
  const ball = { n, x: 1.0, z: 0.4 };
  const px = b.L / 2 + 0.012;
  const pz = b.W / 2 + 0.012;
  const d = Math.hypot(px - ball.x, pz - ball.z);
  const ux = (px - ball.x) / d;
  const uz = (pz - ball.z) / d;
  return { balls: [{ n: 0, x: ball.x - ux * 0.3, z: ball.z - uz * 0.3, in: false }, { ...ball, in: false }, ...extra.map((q) => ({ in: false, ...q }))], shot: { angle: Math.atan2(uz, ux), power: 0.25, spin: 0 } };
}
const game = (list, extra = {}) => ({ ...b.create(seeded(), 0), balls: table(list), breakShot: false, inHand: null, ...extra });

test('пирамида: 15 шаров, 8 в центре, в задних углах — полосатый и сплошной', () => {
  const r = b.rack(seeded());
  assert.equal(r.length, 16);
  const eight = r.find((q) => q.n === 8);
  const apex = r.reduce((m, q) => (q.n && q.x < m.x ? q : m), { x: 9 });
  assert.ok(eight.x > apex.x + 0.09, '8 — в третьем ряду');
  const back = r.filter((q) => q.n && q.x > 0.8).sort((p, q) => p.z - q.z);
  assert.notEqual(b.groupOf(back[0].n), b.groupOf(back[4].n));
});

test('физика: прямой удар в шар — биток останавливается (удар в центр), шар уходит дальше; ничего не вылетает', () => {
  const r = b.simulate(table([{ n: 1, x: -0.2, z: 0 }]).map((q) => (q.n === 0 ? { ...q, x: -0.5 } : q)), { angle: 0, power: 0.15, spin: 0 });
  assert.equal(r.first, 1);
  const cue = r.balls.find((q) => q.n === 0);
  const one = r.balls.find((q) => q.n === 1);
  assert.ok(one.x > -0.05, `шар укатился: ${one.x}`);
  // скольжение к моменту удара почти перешло в качение — биток немного накатывает
  assert.ok(cue.x < one.x - 0.1, `биток отстал: ${cue.x}`);
  for (const q of r.balls) if (!q.in) assert.ok(Math.abs(q.x) < b.L / 2 && Math.abs(q.z) < b.W / 2);
});

test('физика: оттяжка возвращает биток, накат — тянет за шаром', () => {
  const lay = table([{ n: 1, x: 0.1, z: 0 }]).map((q) => (q.n === 0 ? { ...q, x: -0.2 } : q));
  const draw = b.simulate(lay, { angle: 0, power: 0.3, spin: -1 }).balls.find((q) => q.n === 0).x;
  const follow = b.simulate(lay, { angle: 0, power: 0.12, spin: 1 }).balls.find((q) => q.n === 0).x;
  const stun = b.simulate(lay, { angle: 0, power: 0.12, spin: 0 }).balls.find((q) => q.n === 0).x;
  assert.ok(draw < -0.25, `оттяжка: ${draw}`);
  assert.ok(follow > stun + 0.1, `накат: ${follow}, без вращения: ${stun}`);
});

test('физика: шар у лузы забивается, удар детерминирован', () => {
  const { balls, shot } = straight(3);
  const r1 = b.simulate(balls, shot);
  assert.deepEqual(r1.pocketed, [3]);
  assert.deepEqual(b.simulate(balls, shot), r1);
});

test('правила: забил любой шар — он твой и бьёшь ещё; промах — ход сопернику', () => {
  const st = straight(12, [{ n: 3, x: 0, z: -0.4 }]);
  const s = game([]);
  s.balls = st.balls;
  assert.equal(b.shoot(s, 'w', { shot: st.shot }, 0), null);
  assert.deepEqual(s.pocketed.w, [12]);
  assert.equal(s.turn, 'w');
  assert.equal(b.shoot(s, 'b', { shot: st.shot }, 0), 'Hozir sizning navbatingiz emas.');
  // мимо всего — ход сопернику, забитый шар возвращается на стол
  assert.equal(b.shoot(s, 'w', { shot: { angle: Math.PI, power: 0.1 } }, 0), null);
  assert.equal(s.turn, 'b');
  assert.equal(s.inHand, null);
  assert.deepEqual(b.targets(s).sort((x, y) => x - y), [3, 12]);
  assert.deepEqual(s.pocketed.w, []);
  assert.equal(s.last.returned, 12);
  assert.match(s.last.foul, /12-shar stolga qaytdi/);
  // у соперника забитых нет — возвращать нечего, ход просто переходит
  assert.equal(b.shoot(s, 'b', { shot: { angle: Math.PI, power: 0.1 } }, 0), null);
  assert.equal(s.turn, 'w');
  assert.equal(s.last.returned, null);
  assert.equal(b.targets(s).length, 2);
});

test('правила: промах возвращает один, последний шар — на свободное место', () => {
  // точка пирамиды занята шаром 3
  const s = game([{ n: 3, x: b.FOOT_X, z: 0 }, { n: 5, x: 0, z: 0, in: true }, { n: 9, x: 0, z: 0, in: true }], { pocketed: { w: [5, 9], b: [] } });
  assert.equal(b.shoot(s, 'w', { shot: { angle: Math.PI, power: 0.1 } }, 0), null);
  assert.deepEqual(s.pocketed.w, [5]);
  const nine = s.balls.find((q) => q.n === 9);
  assert.equal(nine.in, false);
  assert.ok(Math.hypot(nine.x - b.FOOT_X, nine.z) >= 2 * b.R, 'не поверх другого шара');
  // коснулся, но не забил — забитое остаётся
  s.turn = 'w';
  assert.equal(b.shoot(s, 'w', { shot: { angle: 0, power: 0.4 } }, 0), null);
  assert.notEqual(s.last.first, null);
  assert.equal(s.last.returned, null);
  assert.ok(s.pocketed.w.includes(5));
});

test('правила: белый задел шар и упал в лузу — очко и ещё удар, сам снова на столе', () => {
  // шар 2 у лузы, накат тянет биток следом
  const st = straight(2, [{ n: 3, x: 0, z: -0.4 }]);
  const s = game([]);
  s.balls = st.balls;
  assert.equal(b.shoot(s, 'w', { shot: { ...st.shot, power: 0.4, spin: 0.9 } }, 0), null);
  assert.deepEqual([...s.pocketed.w].sort(), [0, 2]);
  assert.equal(s.turn, 'w');
  assert.equal(s.last.foul, '');
  assert.equal(s.balls.find((q) => q.n === 0).in, false);
  // промах: на стол идёт цветной шар, очко за белый остаётся; следующий промах снимает и его
  const miss = { shot: { angle: Math.PI, power: 0.05 } };
  b.shoot(s, 'w', miss, 0);
  assert.equal(s.last.returned, 2);
  assert.deepEqual(s.pocketed.w, [0]);
  s.turn = 'w';
  b.shoot(s, 'w', miss, 0);
  assert.equal(s.last.returned, 0);
  assert.deepEqual(s.pocketed.w, []);
});

test('правила: белый упал, никого не задев, — промах: возвращается на стол, ход переходит', () => {
  const st = straight(2);
  const s = game([]);
  s.balls = [{ ...st.balls[1], n: 0 }, { n: 2, x: 0, z: -0.4, in: false }];
  assert.equal(b.shoot(s, 'w', { shot: st.shot }, 0), null);
  assert.equal(s.last.foul, 'Oq shar hech bir sharga tegmadi');
  assert.deepEqual(s.pocketed.w, []);
  assert.equal(s.turn, 'b');
  assert.equal(s.balls.find((q) => q.n === 0).in, false);
  assert.equal(b.canPlace(s, 5, 0), false);
  assert.equal(b.canPlace(s, 0, -0.4), false, 'на шар ставить нельзя');
});

test('конец: шары кончились — побеждает тот, кто забил больше; поровну — ничья', () => {
  const st = straight(8);
  const s = game([]);
  s.balls = st.balls;
  s.pocketed = { w: [1, 2], b: [3, 4] };
  b.shoot(s, 'w', { shot: st.shot }, 0);
  assert.equal(s.done, true);
  assert.equal(s.winner, 'w');
  const t = game([]);
  t.balls = straight(8).balls;
  t.pocketed = { w: [1], b: [3, 4] };
  b.shoot(t, 'w', { shot: st.shot }, 0);
  assert.equal(t.winner, null);
  assert.match(t.text, /Durang/);
});

test('бот: сильный обыгрывает слабого, партия доходит до конца', () => {
  const rnd = seeded(11);
  let strong = 0;
  for (let g = 0; g < 3; g++) {
    const s = b.create(rnd, 0);
    for (let k = 0; k < 300 && !s.done; k++) assert.equal(b.shoot(s, s.turn, b.botShot(s, s.turn, s.turn === 'w' ? 3 : 0, rnd), 0), null);
    assert.equal(s.done, true);
    if (s.winner === 'w') strong++;
  }
  assert.ok(strong >= 2, `сильный выиграл ${strong} из 3`);
});

test('комната: бот садится за стол, разбивает человек, бот бьёт сам', async () => {
  const { createRoom, join, addBot, start } = await import('../src/web/rooms.js');
  const { ADAPTERS } = await import('../src/web/adapters.js');
  const room = createRoom({ game: 'billiards', chatId: null });
  join(room, { id: 51, first_name: 'Vali' });
  assert.match(start(room, 51), /Kamida 2/);
  assert.equal(addBot(room, 51, 2), null);
  assert.equal(start(room, 51), null);
  const a = ADAPTERS.billiards;
  assert.equal(a.turnId(room), 51);
  assert.equal(a.view(room, 51, a.status(room)).myTurn, true);
  // слабый разбой, ничего не забито — ход боту
  assert.equal(a.act(room, 51, { shot: { angle: 0, power: 0.9 }, cue: { x: -0.7, z: 0 } }), null);
  if (room.state.turn === 'w') room.state.turn = 'b';
  assert.equal(a.turnId(room), -1);
  assert.equal(await a.botAct(room), true);
  assert.equal(room.state.last.by, 'b');
  clearTimeout(room.timer);
});

test('звуки удара: разбой — стук шаров и борта по кадрам, забитый шар — луза', () => {
  const r = b.simulate(b.rack(seeded()), { angle: 0, power: 0.95, spin: 0 });
  assert.ok(r.sounds.some(([, k]) => k === 0) && r.sounds.some(([, k]) => k === 1));
  assert.ok(r.sounds.every(([fr, k, v]) => fr >= 0 && fr < r.frames.length && [0, 1, 2].includes(k) && v > 0));
  const { balls, shot } = straight(3);
  assert.ok(b.simulate(balls, shot).sounds.some(([, k]) => k === 2));
});

test('бильярд: боковой винт уводит биток вдоль борта, без винта отскок прямой', () => {
  const lay = [{ n: 0, x: 0, z: 0, in: false }];
  const end = (side) => b.simulate(lay, { angle: 0, power: 0.3, spin: 0, side }).balls[0];
  const plain = end(0);
  const right = end(0.8);
  const left = end(-0.8);
  assert.ok(Math.abs(plain.z) < 0.001, `без винта ушёл вбок: ${plain.z}`);
  assert.ok(right.z > 0.1, `правый винт не увёл вправо: ${right.z}`);
  assert.ok(left.z < -0.1, `левый винт не увёл влево: ${left.z}`);
  assert.ok(Math.abs(right.z + left.z) < 0.001, 'винты несимметричны');
});

test('бильярд: точка удара не выходит за край битка', () => {
  const s = b.validShot({ angle: 0, power: 0.5, spin: 1, side: 1 });
  assert.ok(Math.hypot(s.spin, s.side) <= 1.000001);
  assert.equal(b.validShot({ angle: 0, power: 0.5 }).side, 0);
  assert.equal(b.validShot({ angle: 0, power: 0.5, side: 'x' }), null);
});

test('бильярд: касание — прямой удар идёт по линии центров, резка отбрасывает прицельный шар, винт передаётся', () => {
  // прямой удар: прицельный шар уходит ровно вперёд
  const straightHit = b.simulate([{ n: 0, x: -0.5, z: 0, in: false }, { n: 1, x: 0, z: 0, in: false }], { angle: 0, power: 0.2, spin: 0 });
  assert.ok(Math.abs(straightHit.balls[1].z) < 0.002, `прямой удар увёл шар вбок: ${straightHit.balls[1].z}`);
  // боковой винт при прямом ударе уводит прицельный шар в сторону (отброс от винта), левый и правый — зеркально
  const end = (side) => b.simulate([{ n: 0, x: -0.5, z: 0, in: false }, { n: 1, x: 0, z: 0, in: false }], { angle: 0, power: 0.2, spin: 0, side }).balls[1].z;
  const r = end(1);
  const l = end(-1);
  assert.ok(Math.abs(r) > 0.003, `винт не дал отброса: ${r}`);
  assert.ok(Math.abs(r + l) < 0.001, `отброс несимметричен: ${r} и ${l}`);
  // после удара шары не остаются друг в друге
  const cut = b.simulate([{ n: 0, x: -0.5, z: 0.03, in: false }, { n: 1, x: 0, z: 0, in: false }], { angle: 0, power: 0.6, spin: 0 });
  const [c0, c1] = cut.balls;
  assert.ok(Math.hypot(c0.x - c1.x, c0.z - c1.z) >= 2 * 0.028575 - 1e-6);
});

test('бильярд: правый винт отбрасывает прицельный шар влево, как на настоящем столе', () => {
  // удар вдоль +x: «право» бьющего — +z; правый винт (side > 0) уводит прицельный шар в −z
  const z = b.simulate([{ n: 0, x: -0.5, z: 0, in: false }, { n: 1, x: 0, z: 0, in: false }], { angle: 0, power: 0.2, spin: 0, side: 1 }).balls[1].z;
  assert.ok(z < -0.003, `прицельный шар ушёл не влево: ${z}`);
});
