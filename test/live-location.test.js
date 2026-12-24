import test from 'node:test';
import assert from 'node:assert/strict';
import { windowAt, LiveLocation } from '../src/live-location.js';

const T = (iso) => Date.parse(iso); // время в тестах задаётся в UTC; Ташкент = UTC+5

test('окно 19:00–03:00 по Ташкенту: до, внутри, после полуночи, после конца', () => {
  assert.equal(windowAt(T('2026-03-10T13:59:00Z'), 19, 8), null); // 18:59
  const w = windowAt(T('2026-03-10T14:00:00Z'), 19, 8); // 19:00
  assert.equal(w.start, T('2026-03-10T14:00:00Z'));
  assert.equal(w.end, T('2026-03-10T22:00:00Z'));
  assert.equal(windowAt(T('2026-03-10T21:30:00Z'), 19, 8).start, w.start); // 02:30 следующего дня
  assert.equal(windowAt(T('2026-03-10T22:00:00Z'), 19, 8), null); // 03:00
});

function fake() {
  const calls = [];
  const api = {
    sendLocation: async (...a) => (calls.push(['send', ...a]), { message_id: 77 }),
    editMessageLiveLocation: async (...a) => (calls.push(['edit', ...a]), true),
    sendMessage: async (...a) => (calls.push(['msg', ...a]), { message_id: 78 }),
    deleteMessage: async (...a) => (calls.push(['del', ...a]), true),
  };
  return { api, calls };
}

test('геопозиция уходит только в заданную группу, только в окне и только от владельца из лички', async () => {
  const { api, calls } = fake();
  let now = T('2026-03-10T10:00:00Z'); // 15:00 — вне окна
  const live = new LiveLocation(api, { chatId: -100500, userId: 42, label: '📍 Egasi', now: () => now, log: () => {} });
  await live.onLocation(42, 'private', { latitude: 41.3, longitude: 69.2 });
  assert.equal(calls.length, 0, 'вне окна ничего не отправлено');

  now = T('2026-03-10T14:00:30Z'); // 19:00:30
  await live.onLocation(7, 'private', { latitude: 1, longitude: 2 }); // чужой
  await live.onLocation(42, 'supergroup', { latitude: 1, longitude: 2 }); // не личка
  await live.tick();
  assert.deepEqual(calls[0].slice(0, 4), ['send', -100500, 41.3, 69.2]);
  assert.equal(calls[0][4].live_period, 8 * 3600 - 30);
  assert.deepEqual(calls[1].slice(0, 3), ['msg', -100500, '📍 Egasi']);

  now += 60_000;
  await live.onLocation(42, 'private', { latitude: 41.31, longitude: 69.21, heading: 90 });
  assert.deepEqual(calls[2].slice(0, 5), ['edit', -100500, 77, 41.31, 69.21]);
  await live.tick();
  assert.equal(calls.length, 3, 'без новой точки правок нет');

  now = T('2026-03-10T22:00:10Z'); // 03:00:10 — окно кончилось
  await live.onLocation(42, 'private', { latitude: 41.4, longitude: 69.3 });
  assert.deepEqual(calls.slice(3), [['del', -100500, 78], ['del', -100500, 77]], 'по окончании окна подпись и точка удалены из группы');
  assert.equal(live.msg, null);
});

test('без подписи в настройке в группу уходит только сама точка', async () => {
  const { api, calls } = fake();
  const live = new LiveLocation(api, { chatId: -100500, userId: 42, now: () => T('2026-03-10T14:30:00Z'), log: () => {} });
  await live.onLocation(42, 'private', { latitude: 41.3, longitude: 69.2 });
  assert.deepEqual(calls.map((c) => c[0]), ['send']);
});

test('окно укоротили при идущей точке: вторая точка не отправляется, прежняя гаснет в новый конец', async () => {
  const { api, calls } = fake();
  let now = T('2026-03-10T14:30:00Z'); // 19:30
  const live = new LiveLocation(api, { chatId: -100500, userId: 42, hours: 3, now: () => now, log: () => {} });
  live.msg = { id: 77, end: T('2026-03-10T22:00:00Z') }; // точка, отправленная при окне до 03:00
  await live.onLocation(42, 'private', { latitude: 41.3, longitude: 69.2 });
  assert.deepEqual(calls.map((c) => c[0]), ['edit']);
  assert.equal(live.msg.end, T('2026-03-10T17:00:00Z'));
  now = T('2026-03-10T17:00:05Z'); // 22:00:05
  await live.tick();
  assert.deepEqual(calls[1], ['del', -100500, 77]);
});

test('в начале окна без известной геопозиции — одно напоминание владельцу, в группу ничего', async () => {
  const { api, calls } = fake();
  let now = T('2026-03-10T14:01:00Z');
  const live = new LiveLocation(api, { chatId: -100500, userId: 42, now: () => now, log: () => {} });
  await live.tick();
  await live.tick();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['msg', 42]);
});
