// Тесты Mini App: проверка initData, API комнат, поток обновлений, заголовки безопасности.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createWebServer } from '../src/web/server.js';
import { createRoom } from '../src/web/rooms.js';
import { signInitData, verifyInitData } from '../src/web/auth.js';

const TOKEN = '42:test-token';
const now = () => Math.floor(Date.now() / 1000);
const init = (id, extra = {}) => signInitData({ auth_date: now(), user: { id, first_name: `U${id}` }, ...extra }, TOKEN);

const members = new Set([1, 2, 3]);
const server = createWebServer({ botToken: TOKEN, isOwner: (id) => id === 99, checkMember: async (_, id) => members.has(id) });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const call = async (roomId, action, id, body, initData = init(id)) => {
  const res = await fetch(`${base}/api/room/${roomId}/${action}`, {
    method: 'POST',
    headers: { Authorization: `tma ${initData}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json() };
};

test('initData: верная подпись принимается, чужая и просроченная — нет', () => {
  assert.equal(verifyInitData(init(1), TOKEN).user.id, 1);
  assert.equal(verifyInitData(init(1), '42:other-token'), null, 'подписано другим токеном');
  const tampered = init(1).replace('U1', 'U2');
  assert.equal(verifyInitData(tampered, TOKEN), null, 'данные изменены после подписи');
  const old = signInitData({ auth_date: now() - 2 * 86400, user: { id: 1 } }, TOKEN);
  assert.equal(verifyInitData(old, TOKEN), null, 'старше суток');
  assert.equal(verifyInitData('', TOKEN), null);
});

test('API: без подписи 401, чужому группе 403, неизвестная комната 404', async () => {
  const room = createRoom({ game: 'chess', chatId: -5 });
  assert.equal((await call(room.id, 'join', 1, {}, 'user=%7B%7D&hash=00')).status, 401);
  assert.equal((await call(room.id, 'join', 7)).status, 403);
  assert.equal((await call('nosuchroom', 'join', 1)).status, 404);
  assert.equal((await call(room.id, 'join', 99)).status, 200, 'владелец входит без проверки группы');
});

test('шахматы: двое игроков, третий смотрит, ходит только тот, чей ход', async () => {
  const room = createRoom({ game: 'chess', chatId: -5 });
  const events = [];
  room.onChange = (_, e) => events.push(e);
  const a = await call(room.id, 'join', 1);
  assert.equal(a.body.phase, 'waiting');
  const b = await call(room.id, 'join', 2);
  assert.equal(b.body.phase, 'playing');
  const c = await call(room.id, 'join', 3);
  assert.equal(c.body.you.color, null, 'третий — зритель');
  assert.deepEqual(c.body.legal, [], 'зрителю ходов не дают');

  const white = room.colors.w;
  const black = room.colors.b;
  assert.equal((await call(room.id, 'move', black, { from: 'e7', to: 'e5' })).status, 409, 'не его ход');
  assert.equal((await call(room.id, 'move', 3, { from: 'e2', to: 'e4' })).status, 409, 'зритель не ходит');
  assert.equal((await call(room.id, 'move', white, { from: 'e2', to: 'e5' })).status, 409, 'незаконный ход');
  const ok = await call(room.id, 'move', white, { from: 'e2', to: 'e4' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.last.san, 'e4');
  assert.deepEqual(ok.body.legal, [], 'после хода свои ходы кончились');

  // детский мат белыми: e4 e5, Bc4 Nc6, Qh5 Nf6, Qxf7#
  await call(room.id, 'move', black, { from: 'e7', to: 'e5' });
  await call(room.id, 'move', white, { from: 'f1', to: 'c4' });
  await call(room.id, 'move', black, { from: 'b8', to: 'c6' });
  await call(room.id, 'move', white, { from: 'd1', to: 'h5' });
  await call(room.id, 'move', black, { from: 'g8', to: 'f6' });
  const mate = await call(room.id, 'move', white, { from: 'h5', to: 'f7' });
  assert.equal(mate.body.phase, 'over');
  assert.equal(mate.body.status.winner, 'w');
  assert.deepEqual(events.filter((e) => e !== 'move' && e !== 'join'), ['start', 'end']);
  assert.equal((await call(room.id, 'resign', white)).status, 409, 'после конца сдаться нельзя');
});

test('поток: зритель получает ходы сразу', async () => {
  const room = createRoom({ game: 'chess', chatId: -5 });
  await call(room.id, 'join', 1);
  await call(room.id, 'join', 2);
  const res = await fetch(`${base}/api/room/${room.id}/stream`, { headers: { Authorization: `tma ${init(3)}` } });
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const next = async () => {
    let buf = '';
    while (!buf.includes('\n\n')) buf += dec.decode((await reader.read()).value);
    return JSON.parse(buf.split('\n').find((l) => l.startsWith('data: ')).slice(6));
  };
  assert.equal((await next()).phase, 'playing');
  await call(room.id, 'move', room.colors.w, { from: 'd2', to: 'd4' });
  assert.equal((await next()).last.san, 'd4');
  await reader.cancel();
});

test('заголовки безопасности на странице, файлах и API; выхода из public нет', async () => {
  for (const p of ['/', '/index.html', '/style.css', '/app.js', '/health']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000', p);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', p);
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'self' https:\/\/web\.telegram\.org/, p);
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin', p);
    assert.equal(res.headers.get('x-frame-options'), null, `${p}: X-Frame-Options запретил бы Telegram встроить страницу`);
  }
  assert.equal((await fetch(`${base}/..%2Fpackage.json`)).status, 404);
  assert.equal((await fetch(`${base}/%2e%2e/.env`)).status, 404);
});

test('Mini App: игра с ботом — бот отвечает сам', async () => {
  const room = createRoom({ game: 'chess', chatId: -5 });
  await call(room.id, 'join', 1);
  assert.equal((await call(room.id, 'bot', 2)).status, 409, 'бота зовёт только тот, кто в комнате');
  assert.equal((await call(room.id, 'bot', 1, { level: 9 })).status, 409, 'такого уровня нет');
  const r = await call(room.id, 'bot', 1, { level: 0 });
  assert.equal(r.body.players.w.name.includes('Oson') || r.body.players.b.name.includes('Oson'), true);
  assert.equal(r.status, 200);
  assert.equal(r.body.vsBot, true);
  if (room.colors.w === 1) await call(room.id, 'move', 1, { from: 'e2', to: 'e4' });
  // ждём ответа бота
  for (let i = 0; i < 50 && room.colors[room.state.c.turn()] !== 1; i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.equal(room.colors[room.state.c.turn()], 1, 'снова ход человека');
  assert.ok(room.state.c.history().length >= 1);
});

test('Mini App из чата с ботом: уровни, партия с ботом только для владельца', async () => {
  const lv = await (await fetch(`${base}/api/levels`)).json();
  assert.equal(lv.levels.length, 5);
  const solo = (id, body) =>
    fetch(`${base}/api/solo`, { method: 'POST', headers: { Authorization: `tma ${init(id)}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  assert.equal((await fetch(`${base}/api/solo`, { method: 'POST', body: '{}' })).status, 401, 'без подписи');
  assert.equal((await solo(1, { level: 0 })).status, 403, 'не владелец');
  assert.equal((await solo(99, { level: 7 })).status, 409, 'нет такого уровня');
  const r = await solo(99, { level: 0 });
  assert.equal(r.status, 200);
  assert.equal(r.body.vsBot, true);
  assert.ok(r.body.id);
  assert.equal((await call(r.body.id, 'join', 99)).status, 200, 'дальше — обычная комната');
  assert.equal((await call(r.body.id, 'join', 1)).status, 403, 'чужому в личную партию нельзя');
});
