// Уведомления в личку тем, кого нет в комнате: зашёл игрок, игра началась, ваш ход.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, join, start, act, setNotifier, seen, PING_MS } from '../src/web/rooms.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
PING_MS.value = 20;

test('создателя нет в комнате — пишем, что зашёл игрок; вернулся и ушёл — пишем снова', async () => {
  const sent = [];
  setNotifier((room, uid, kind, who) => sent.push(`${uid}:${kind}:${who ?? ''}`));
  const room = createRoom({ game: 'bowling', chatId: -5 });
  join(room, { id: 11, first_name: 'Ali' });
  join(room, { id: 12, first_name: 'Vali' });
  await wait(50);
  assert.deepEqual(sent, ['11:join:12']);
  join(room, { id: 13, first_name: 'Soli' });
  await wait(50);
  assert.equal(sent.length, 1, 'пока не вернулся — одно уведомление');
  seen(room, 11);
  join(room, { id: 14, first_name: 'Gani' });
  await wait(50);
  assert.deepEqual(sent.at(-1), '11:join:14');
  setNotifier(null);
});

test('игрок в комнате (открыт поток) — не пишем; ход перешёл к ушедшему — пишем ему', async () => {
  const sent = [];
  setNotifier((room, uid, kind) => sent.push(`${uid}:${kind}`));
  const room = createRoom({ game: 'bowling', chatId: -5 });
  join(room, { id: 21, first_name: 'Ali' });
  join(room, { id: 22, first_name: 'Vali' });
  room.subs.add({ uid: 21, send() {} });
  room.subs.add({ uid: 22, send() {} });
  assert.equal(start(room, 21), null);
  await wait(50);
  assert.deepEqual(sent, [], 'оба в комнате');
  room.subs = new Set([[...room.subs][0]]); // второй закрыл Telegram
  act(room, 21, { throw: { x: 0.45, angle: 0.06, speed: 8, spin: 0 } });
  act(room, 21, { throw: { x: 0.45, angle: 0.06, speed: 8, spin: 0 } });
  await wait(50);
  assert.deepEqual(sent, ['22:turn']);
  setNotifier(null);
});
