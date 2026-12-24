// Тесты Mini App: проверка initData, API комнат, поток обновлений, заголовки безопасности.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createWebServer } from '../src/web/server.js';
import { createRoom, getRoom, tallyLines, view } from '../src/web/rooms.js';
import { ADAPTERS } from '../src/web/adapters.js';
import { bura } from '../src/games/bura.js';
import { mafia as mafiaCore } from '../src/games/mafia-core.js';
import { quietMoves } from '../src/games/checkers.js';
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
  assert.deepEqual(lv.games.map((g) => g.key), ['chess', 'checkers', 'bura', 'mafia', 'millioner', 'bowling', 'billiards']);
  assert.equal(lv.games[0].levels.length, 5);
  assert.equal(lv.games[2].levels, null, 'в буре вместо уровня — число ботов');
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

// ---------- шашки и бура в Mini App ----------

const waitFor = async (cond, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (cond()) return true;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return false;
};

test('шашки: двое, ход нажатиями клеток, подсказка ходов только тому, чей ход', async () => {
  const room = createRoom({ game: 'checkers', chatId: -5 });
  await call(room.id, 'join', 1);
  const b = await call(room.id, 'join', 2);
  assert.equal(b.body.phase, 'playing');
  const white = room.colors.w;
  const black = room.colors.b;
  const cell = (n) => (8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0]);
  const w0 = (await call(room.id, 'join', white)).body;
  assert.equal(w0.board.length, 64);
  assert.equal(w0.movable.length, 4, 'в начале у белых ходят 4 шашки');
  assert.deepEqual((await call(room.id, 'join', black)).body.movable, [], 'не его ход — подсказок нет');
  assert.equal((await call(room.id, 'move', black, { cell: cell('d6') })).status, 409, 'не его ход');
  assert.equal((await call(room.id, 'move', white, { cell: 99 })).status, 409, 'нет такой клетки');
  const sel = await call(room.id, 'move', white, { cell: cell('c3') });
  assert.equal(sel.body.sel, cell('c3'));
  assert.deepEqual([...sel.body.targets].sort((x, y) => x - y), [cell('d4'), cell('b4')].sort((x, y) => x - y));
  const done = await call(room.id, 'move', white, { cell: cell('d4') });
  assert.equal(done.body.turn, 'b');
  assert.equal(done.body.last, 'c3–d4');
  const r = await call(room.id, 'resign', black);
  assert.equal(r.body.phase, 'over');
  assert.equal(r.body.status.winner, 'w');
});

test('шашки с ботом: уровень, бот отвечает сам', async () => {
  const room = createRoom({ game: 'checkers', chatId: -5 });
  await call(room.id, 'join', 1);
  const r = await call(room.id, 'bot', 1, { level: 1 });
  assert.equal(r.status, 200);
  assert.match(r.body.players.w.name + r.body.players.b.name, /Oʻrtacha/);
  if (room.colors.w === 1) await call(room.id, 'move', 1, { cell: 42 }).then(() => call(room.id, 'move', 1, { cell: 35 }));
  assert.ok(await waitFor(() => room.colors[room.state.turn] === 1 && room.state.last), 'снова ход человека');
});

/** Раздача буры без случайностей: козыри (♦) — в самом низу колоды. Иначе у первого игрока изредка бывает
 *  три козыря, и по правилам партия кончается сразу на старте. */
const fixedBuraDeck = (t) => {
  const ranks = ['6', '7', '8', '9', 'V', 'D', 'K', '10', 'T'];
  const deck = [...ranks.flatMap((r) => ['♠', '♣', '♥'].map((s) => ({ s, r }))), ...ranks.map((r) => ({ s: '♦', r }))];
  const create = bura.create;
  t.mock.method(bura, 'create', (ids) => create.call(bura, ids, structuredClone(deck)));
};

test('бура: три козыря у первого игрока на раздаче — партия сразу окончена', () => {
  const card = (r, s) => ({ r, s });
  const s = bura.create([1, 2], [card('6', '♦'), card('6', '♠'), card('7', '♦'), card('7', '♠'), card('8', '♦'), card('8', '♠'), card('9', '♦')]);
  const end = bura.status(s);
  assert.equal(end.over, true);
  assert.deepEqual(end.winners, [1]);
});

test('бура: набор, ботов и старт — только создатель, чужие карты не уходят с сервера', async (t) => {
  fixedBuraDeck(t);
  const room = createRoom({ game: 'bura', chatId: -5 });
  await call(room.id, 'join', 1);
  await call(room.id, 'join', 2);
  const w = (await call(room.id, 'join', 3)).body;
  assert.equal(w.phase, 'waiting');
  assert.deepEqual(w.waiting, ['U1', 'U2', 'U3']);
  assert.equal(w.you.creator, false);
  assert.equal((await call(room.id, 'bot', 2)).status, 409, 'бота добавляет создатель');
  assert.equal((await call(room.id, 'start', 2)).status, 409, 'начинает создатель');
  assert.equal((await call(room.id, 'bot', 1)).status, 200);
  const s = await call(room.id, 'start', 1);
  assert.equal(s.body.phase, 'playing');
  assert.equal(s.body.seats.length, 4);
  assert.equal(s.body.hand.length, 3);
  const raw = JSON.stringify(s.body);
  for (const id of [2, 3, -1]) {
    for (const c of room.state.hands[id]) {
      const mine = room.state.hands[1].some((x) => x.r === c.r && x.s === c.s);
      const isTrump = c.r === room.state.trumpCard.r && c.s === room.state.trumpCard.s;
      if (!mine && !isTrump) assert.ok(!raw.includes(JSON.stringify({ r: c.r, s: c.s })), 'чужая карта ушла с сервера');
    }
  }
  const spect = (await call(room.id, 'join', 99)).body;
  assert.deepEqual(spect.hand, [], 'зрителю карт не дают');
  assert.equal(spect.points, null);
});

test('бура в чате с ботом: 2 бота, человек ходит, боты отвечают, партия доходит до конца', async () => {
  const solo = (body) =>
    fetch(`${base}/api/solo`, { method: 'POST', headers: { Authorization: `tma ${init(99)}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  assert.equal((await solo({ game: 'bura', bots: 9 })).status, 409, 'ботов 1–5');
  const r = await solo({ game: 'bura', bots: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.body.seats.length, 3);
  const room = getRoom(r.body.id);
  for (let i = 0; i < 60 && !room.over; i++) {
    assert.ok(await waitFor(() => room.over || bura.turn(room.state) === 99, 20000), 'очередь возвращается к человеку'); // до 4 ходов ботов по 2,2 с
    if (room.over) break;
    const need = room.state.table ? room.state.table.lead.length : 1;
    const res = await call(room.id, 'move', 99, { cards: [...Array(need).keys()] });
    assert.equal(res.status, 200, res.body.error);
  }
  assert.ok(await waitFor(() => room.over), 'партия закончилась');
  const end = (await call(room.id, 'join', 99)).body;
  assert.equal(end.phase, 'over');
  assert.equal(end.status.scores.length, 3);
});

// ---------- мафия ----------

test('мафия: набор, роль видит только сам, ночью голосуют только охотники, днём — все', async () => {
  const room = createRoom({ game: 'mafia', chatId: -5 });
  for (const id of [1, 2, 3]) await call(room.id, 'join', id);
  assert.equal((await call(room.id, 'start', 1)).status, 409, 'меньше 4 — не начать');
  assert.equal((await call(room.id, 'start', 2)).status, 409, 'начинает только создатель');
  await call(room.id, 'join', 99);
  const started = await call(room.id, 'start', 1);
  assert.equal(started.body.phase, 'playing');
  assert.equal(started.body.stage, 'night');
  assert.ok(started.body.left > 25 && started.body.left <= 30, 'ночь — 30 секунд');

  const s = getRoom(room.id).state;
  const ids = [1, 2, 3, 99];
  const hunter = ids.find((id) => s.roles[id] === 'hunter');
  const citizens = ids.filter((id) => id !== hunter);
  // чужие роли не уходят с сервера: мирный видит только свою
  const cv = (await call(room.id, 'join', citizens[0])).body;
  assert.equal(cv.me.role, 'citizen');
  assert.ok(cv.seats.every((x) => x.role === null), 'роли живых скрыты');
  assert.deepEqual(cv.targets, [], 'мирный ночью не выбирает');
  assert.equal((await call(room.id, 'move', citizens[0], { target: citizens[1] })).status, 409);

  // охотник выбирает — ночь кончается сразу (охотник один), утро
  assert.equal((await call(room.id, 'move', hunter, { target: hunter })).status, 409, 'себя/охотника нельзя');
  const day = (await call(room.id, 'move', hunter, { target: citizens[0] })).body;
  assert.equal(day.stage, 'day');
  assert.ok(day.log.some((l) => l.includes('Ovchilar oʻldirdi: U' + citizens[0])));
  assert.equal(day.seats.find((x) => x.id === citizens[0]).role, '🙂 oddiy oʻyinchi', 'роль убитого открыта');
  assert.equal((await call(room.id, 'move', citizens[0], { target: hunter })).status, 409, 'мёртвый не голосует');

  // день: живые голосуют против охотника — мирные победили
  await call(room.id, 'move', citizens[1], { target: hunter });
  await call(room.id, 'move', citizens[2], { target: hunter });
  const end = (await call(room.id, 'move', hunter, { target: citizens[1] })).body;
  assert.equal(end.phase, 'over');
  assert.equal(end.status.winner, 'citizen');
  assert.ok(end.seats.every((x) => x.role), 'после игры роли видны всем');
});

test('мафия: время вышло — фаза кончается сама, ночью без выбора никто не погиб', async () => {
  const { mafia } = await import('../src/games/mafia-core.js');
  const t0 = 1_000_000;
  const s = mafia.create([1, 2, 3, 4], t0);
  assert.equal(s.deadline, t0 + 30_000);
  mafia.resolve(s, (id) => `U${id}`, t0 + 30_000);
  assert.equal(s.phase, 'day');
  assert.equal(s.alive.size, 4);
  assert.match(s.log.at(-1), /hech kim halok boʻlmadi/);
  // днём ничья — никто не изгнан, снова ночь
  const [a, b] = [1, 2];
  mafia.vote(s, a, b, String); mafia.vote(s, b, a, String);
  mafia.resolve(s, String, t0 + 200_000);
  assert.equal(s.phase, 'night');
  assert.equal(s.round, 2);
  assert.equal(s.alive.size, 4);
});

test('мафия в чате с ботом: 3 бота, человек вышел — боты доигрывают до конца', async () => {
  const res = await fetch(`${base}/api/solo`, {
    method: 'POST',
    headers: { Authorization: `tma ${init(99)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ game: 'mafia', bots: 3 }),
  });
  const v = await res.json();
  assert.equal(res.status, 200, v.error);
  assert.equal(v.seats.length, 4);
  assert.ok(v.me.role);
  const bad = await fetch(`${base}/api/solo`, {
    method: 'POST',
    headers: { Authorization: `tma ${init(99)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ game: 'mafia', bots: 1 }),
  });
  assert.equal(bad.status, 409, 'ботов меньше 3 — мафию не собрать');
  const end = await call(v.id, 'resign', 99);
  assert.equal(end.body.phase, 'over');
  assert.ok(['citizen', 'hunter'].includes(end.body.status.winner));
});

test('мафия: «+30 soniya» — любой в комнате (и зритель), сколько угодно раз; не из группы — нет', async () => {
  members.add(4);
  const room = createRoom({ game: 'mafia', chatId: -5 });
  for (const id of [1, 2, 3, 99]) await call(room.id, 'join', id);
  await call(room.id, 'start', 1);
  await call(room.id, 'join', 4); // пришёл после начала — зритель
  const s = getRoom(room.id).state;
  const hunter = [1, 2, 3, 99].find((id) => s.roles[id] === 'hunter');
  const citizen = [1, 2, 3, 99].find((id) => id !== hunter);
  const before = s.deadline;

  // ночью продлевает и мирный, и охотник, и не по одному разу
  for (const id of [citizen, citizen, hunter, hunter]) assert.equal((await call(room.id, 'move', id, { extend: true })).status, 200);
  assert.equal(s.deadline, before + 4 * 30_000);
  assert.equal(getRoom(room.id).timerAt, s.deadline, 'таймер фазы переставлен');
  const v = (await call(room.id, 'join', citizen)).body;
  assert.ok(v.left > 140, 'осталось больше двух минут');
  assert.equal(v.canExtend, true, 'кнопка остаётся');
  assert.ok(!s.log.some((l) => l.includes('uzaytirdi')), 'ночью продление не выдаёт, кто не спит');
  assert.equal((await call(room.id, 'move', 4, { extend: true })).status, 200, 'зритель тоже продлевает');
  assert.equal(s.deadline, before + 5 * 30_000);
  assert.equal((await call(room.id, 'move', 7, { extend: true })).status, 403, 'не из группы — в комнату не пускают');

  // днём продлить может и выбывший; продление видно в журнале
  await call(room.id, 'move', hunter, { target: citizen });
  assert.equal(s.phase, 'day');
  assert.equal((await call(room.id, 'move', citizen, { extend: true })).status, 200, 'убитый тоже может');
  assert.ok(s.log.at(-1).includes('uzaytirdi'));
  assert.equal((await call(room.id, 'move', 4, { extend: true })).status, 200);
  assert.match(s.log.at(-1), /^⏳ U4 /, 'днём видно, кто из зрителей продлил');
  assert.equal((await call(room.id, 'join', 4)).body.canExtend, true, 'зрителю показывается кнопка');
  members.delete(4);
});

test('мафия: ночью охотники и выбывшие видят, кто из охотников кого выбрал; живым мирным — нет', async () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 99];
  for (const id of [4, 5, 6, 7]) members.add(id);
  const room = createRoom({ game: 'mafia', chatId: -5 });
  for (const id of ids) await call(room.id, 'join', id);
  await call(room.id, 'start', 1);
  const s = getRoom(room.id).state;
  const [h1, h2] = ids.filter((id) => s.roles[id] === 'hunter');
  const citizens = ids.filter((id) => s.roles[id] === 'citizen');
  assert.ok(h1 && h2 && citizens.length === 6, '8 игроков — 2 охотника');

  await call(room.id, 'move', h1, { target: citizens[0] });
  const hv = (await call(room.id, 'join', h2)).body;
  assert.deepEqual(hv.seats.find((x) => x.id === citizens[0]).by, [`U${h1}`], 'второй охотник видит выбор первого');
  assert.deepEqual(hv.votes, [{ from: `U${h1}`, to: `U${citizens[0]}` }]);
  const cv = (await call(room.id, 'join', citizens[1])).body;
  assert.ok(cv.seats.every((x) => x.by.length === 0 && x.votes === 0), 'мирный ночью не видит голосов');
  assert.deepEqual(cv.votes, []);

  // ночь кончилась — убит citizens[0]; днём никого не изгнали; следующей ночью убитый видит выбор охотников
  await call(room.id, 'move', h2, { target: citizens[0] });
  assert.equal(s.phase, 'day');
  for (const id of ids.filter((x) => s.alive.has(x))) await call(room.id, 'move', id, { target: 0 });
  assert.equal(s.phase, 'night');
  await call(room.id, 'move', h1, { target: citizens[1] });
  const dv = (await call(room.id, 'join', citizens[0])).body;
  assert.deepEqual(dv.seats.find((x) => x.id === citizens[1]).by, [`U${h1}`], 'выбывший видит ночной выбор');
  assert.ok(dv.seats.every((x) => x.role), 'выбывший видит роли всех');
  const lv = (await call(room.id, 'join', citizens[2])).body;
  assert.ok(lv.seats.every((x) => x.by.length === 0), 'живой мирный — по-прежнему нет');
  assert.ok(lv.seats.filter((x) => s.alive.has(x.id)).every((x) => x.role === null), 'живой мирный ролей живых не видит');
  for (const id of [4, 5, 6, 7]) members.delete(id);
});

test('отмена хода в игре с ботом: шахматы — мой ход и ответ бота отменяются вместе', async () => {
  const room = createRoom({ game: 'chess', chatId: -5 });
  await call(room.id, 'join', 1);
  const r = await call(room.id, 'bot', 1, { level: 0 });
  assert.equal(r.body.canUndo, false, 'в начале отменять нечего');
  const mine = () => room.colors[room.state.c.turn()] === 1 && !room.botBusy && !room.botPending;
  assert.ok(await waitFor(mine), 'ход человека');
  const start = room.state.c.fen();
  const plies = room.state.c.history().length; // бот играет белыми — его первый ход уже сделан
  const [m] = room.state.c.moves({ verbose: true });
  await call(room.id, 'move', 1, { from: m.from, to: m.to });
  assert.ok(await waitFor(() => mine() && room.state.c.history().length === plies + 2), 'бот ответил');
  const u = await call(room.id, 'undo', 1);
  assert.equal(u.status, 200);
  assert.equal(room.state.c.fen(), start, 'позиция до моего хода');
  assert.equal(room.state.c.history().length, plies, 'история ходов тоже вернулась');
  assert.equal((await call(room.id, 'undo', 2)).status, 409, 'не игрок — не может');
  if (plies === 0) assert.equal((await call(room.id, 'undo', 1)).status, 409, 'дальше начала некуда');
});

test('отмена хода: шашки с ботом; в партии двух людей отмены нет', async () => {
  const room = createRoom({ game: 'checkers', chatId: -5 });
  await call(room.id, 'join', 1);
  await call(room.id, 'bot', 1, { level: 0 });
  const mine = () => room.colors[room.state.turn] === 1 && !room.botPending;
  assert.ok(await waitFor(mine));
  const before = JSON.stringify(room.state.b);
  const from = room.colors.w === 1 ? 42 : 21;
  const to = room.colors.w === 1 ? 35 : 28;
  await call(room.id, 'move', 1, { cell: from });
  await call(room.id, 'move', 1, { cell: to });
  assert.ok(await waitFor(() => mine() && JSON.stringify(room.state.b) !== before));
  const v = await call(room.id, 'undo', 1);
  assert.equal(v.status, 200);
  assert.equal(JSON.stringify(room.state.b), before);

  const duo = createRoom({ game: 'checkers', chatId: -5 });
  await call(duo.id, 'join', 1);
  const j = await call(duo.id, 'join', 2);
  assert.equal(j.body.canUndo, false);
  assert.equal((await call(duo.id, 'undo', 1)).status, 409);
});

test('отмена хода: бура с ботами — мой ход и ходы ботов отменяются, рука и колода как были', async (t) => {
  fixedBuraDeck(t);
  const solo = (body) =>
    fetch(`${base}/api/solo`, { method: 'POST', headers: { Authorization: `tma ${init(99)}` }, body: JSON.stringify(body) }).then((r) => r.json());
  const room = getRoom((await solo({ game: 'bura', bots: 2 })).id);
  const mine = () => !room.over && bura.turn(room.state) === 99 && !room.botPending;
  assert.ok(await waitFor(mine, 20000), 'мой первый ход');
  const before = JSON.stringify([room.state.hands[99], room.state.deck.length, room.state.table?.lead ?? null]);
  const need = room.state.table ? room.state.table.lead.length : 1;
  assert.equal((await call(room.id, 'move', 99, { cards: [...Array(need).keys()] })).status, 200);
  assert.ok(await waitFor(() => mine() || room.over, 20000), 'боты сходили, снова мой ход'); // до 4 ходов ботов по 2,2 с — больше 8 с
  const u = await call(room.id, 'undo', 99);
  assert.equal(u.status, 200, u.body.error);
  assert.equal(JSON.stringify([room.state.hands[99], room.state.deck.length, room.state.table?.lead ?? null]), before);
  assert.equal(bura.turn(room.state), 99);
});

test('отмена хода с человеком: запрос сопернику, «Yoʻq» — отказ, «Ha» — откат; ход снимает запрос', async () => {
  const room = createRoom({ game: 'chess', chatId: -5 });
  await call(room.id, 'join', 1);
  await call(room.id, 'join', 2);
  const w = room.colors.w;
  const b = room.colors.b;
  const start = room.state.c.fen();
  assert.equal((await call(room.id, 'undo', w)).status, 409, 'ходов ещё нет');
  await call(room.id, 'move', w, { from: 'e2', to: 'e4' });
  const asked = await call(room.id, 'undo', w);
  assert.equal(asked.status, 200);
  assert.deepEqual(asked.body.undoAsk, { by: `U${w}`, mine: true });
  assert.equal(room.state.c.fen() !== start, true, 'без согласия ничего не откатилось');
  assert.equal((await call(room.id, 'undo', w, { answer: true })).status, 409, 'сам себе не отвечает');
  assert.equal((await call(room.id, 'undo', 3, { answer: true })).status, 409, 'зритель не отвечает');
  const no = await call(room.id, 'undo', b, { answer: false });
  assert.equal(no.status, 200);
  assert.equal((await call(room.id, 'join', w)).body.undoNo, true, 'просивший видит отказ');
  await call(room.id, 'undo', w);
  const yes = await call(room.id, 'undo', b, { answer: true });
  assert.equal(yes.status, 200);
  assert.equal(room.state.c.fen(), start, 'ход отменён');
  assert.equal(yes.body.undoAsk, null);

  await call(room.id, 'move', w, { from: 'd2', to: 'd4' });
  await call(room.id, 'undo', w);
  await call(room.id, 'move', b, { from: 'd7', to: 'd5' });
  assert.equal(room.undoAsk, null, 'ход соперника снял запрос');
  // после хода соперника откат белых — это их ход и ответ чёрных
  await call(room.id, 'undo', w);
  assert.equal((await call(room.id, 'undo', b, { answer: true })).status, 200);
  assert.equal(room.state.c.history().length, 0);
});

test('реванш: с человеком — когда согласны оба, цвета меняются; с ботом — сразу', async () => {
  const room = createRoom({ game: 'chess', chatId: -5 });
  await call(room.id, 'join', 1);
  await call(room.id, 'join', 2);
  const { w, b } = room.colors;
  assert.equal((await call(room.id, 'rematch', w)).status, 409, 'партия ещё идёт');
  await call(room.id, 'move', w, { from: 'e2', to: 'e4' });
  await call(room.id, 'resign', b);
  const asked = await call(room.id, 'rematch', w);
  assert.equal(asked.status, 200, asked.body.error);
  assert.deepEqual(asked.body.rematch, { mine: true, by: null });
  assert.equal(asked.body.phase, 'over', 'без второго не начинается');
  assert.deepEqual((await call(room.id, 'join', b)).body.rematch, { mine: false, by: `U${w}` }, 'сопернику — предложение');
  assert.equal((await call(room.id, 'rematch', 3)).status, 409, 'зритель не может');
  const yes = await call(room.id, 'rematch', b);
  assert.equal(yes.body.phase, 'playing');
  assert.deepEqual(room.colors, { w: b, b: w }, 'цвета поменялись');
  assert.equal(room.state.c.history().length, 0);
  assert.equal(yes.body.rematch, null);
  // счёт партий копится через реванш: первую выиграл w (b сдался), вторую — он же после сдачи b
  assert.equal(room.tally.games, 1);
  assert.equal(room.tally.wins.get(w), 1);
  assert.deepEqual(tallyLines(room), [], 'после одной партии общий счёт в итоге не нужен');
  assert.equal(tallyLines(room, 1).length, 3, 'на старте реванша счёт уже виден');
  await call(room.id, 'resign', w);
  const lines = tallyLines(room);
  assert.match(lines[0], /2 ta oʻyin/);
  const seen = (await call(room.id, 'join', w)).body.tally;
  assert.equal(seen.games, 2);
  assert.deepEqual(seen.rows.map((r) => r.wins), [1, 1], 'счёт виден и на странице игры');
  assert.deepEqual(lines.slice(1).sort(), ['U1 — <b>1</b>', 'U2 — <b>1</b>'], 'по победе у каждого; при равном счёте порядок не важен');

  const solo = await fetch(`${base}/api/solo`, { method: 'POST', headers: { Authorization: `tma ${init(99)}` }, body: JSON.stringify({ game: 'checkers', level: 0 }) }).then((r) => r.json());
  const br = getRoom(solo.id);
  const meW = br.colors.w === 99;
  await call(br.id, 'resign', 99);
  const again = await call(br.id, 'rematch', 99);
  assert.equal(again.body.phase, 'playing', 'с ботом — сразу');
  assert.equal(br.colors.w === 99, !meW, 'цвета поменялись');
  assert.equal(br.state.level, 0, 'уровень бота тот же');
});

test('автопилот: только у владельца, сопернику не виден, ходит за владельца не сразу', async () => {
  const room = createRoom({ game: 'checkers', chatId: -5 });
  await call(room.id, 'join', 99);
  const other = await call(room.id, 'join', 1);
  assert.equal(other.body.auto, null, 'у соперника кнопки нет');
  assert.equal((await call(room.id, 'auto', 1, { on: true })).status, 409, 'не владельцу нельзя');
  // если первыми ходят не мои — ход соперника руками
  if (room.colors.w === 1) {
    const from = room.state.b.findIndex((p, i) => p?.c === 'w' && quietMoves(room.state.b, i).length);
    await call(room.id, 'move', 1, { cell: from });
    await call(room.id, 'move', 1, { cell: quietMoves(room.state.b, from)[0].to ?? quietMoves(room.state.b, from)[0] });
  }
  assert.equal(room.colors[room.state.turn], 99);
  const on = await call(room.id, 'auto', 99, { on: true });
  assert.equal(on.status, 200, on.body.error);
  assert.equal(on.body.auto, true);
  assert.equal((await call(room.id, 'join', 1)).body.auto, null, 'соперник об автопилоте не знает');
  const key = JSON.stringify(room.state.b);
  await new Promise((ok) => setTimeout(ok, 1000));
  assert.equal(JSON.stringify(room.state.b), key, 'не ходит мгновенно');
  assert.ok(await waitFor(() => room.colors[room.state.turn] === 1, 6000), 'автопилот сходил');
  assert.equal((await call(room.id, 'auto', 99, { on: false })).body.auto, false);
});

test('уровень автопилота и подсказка хода: только владельцу, подсказка не меняет позицию', async () => {
  const room = createRoom({ game: 'checkers', chatId: -5 });
  await call(room.id, 'join', 99);
  await call(room.id, 'join', 1);
  const owner = await call(room.id, 'join', 99);
  assert.equal(owner.body.autoLevel, 4, 'по умолчанию — сильнейший');
  const lv = await call(room.id, 'auto', 99, { on: false, level: 1 });
  assert.equal(lv.body.autoLevel, 1, 'уровень сменился и при выключенном автопилоте');
  assert.equal(lv.body.auto, false);
  assert.equal((await call(room.id, 'auto', 99, { on: false, level: 9 })).status, 409, 'такого уровня нет');
  assert.equal((await call(room.id, 'hint', 1)).status, 409, 'не владельцу подсказки нет');
  if (room.colors.w === 1) {
    assert.equal((await call(room.id, 'hint', 99)).status, 409, 'в ход соперника подсказки нет');
    const from = room.state.b.findIndex((p, i) => p?.c === 'w' && quietMoves(room.state.b, i).length);
    await call(room.id, 'move', 1, { cell: from });
    await call(room.id, 'move', 1, { cell: quietMoves(room.state.b, from)[0].to ?? quietMoves(room.state.b, from)[0] });
  }
  const key = JSON.stringify(room.state.b);
  const h = await call(room.id, 'hint', 99);
  assert.equal(h.status, 200, h.body.error);
  assert.ok(Number.isInteger(h.body.hint.from) && h.body.hint.to.length >= 1, 'откуда и куда');
  assert.equal(room.state.b[h.body.hint.from]?.c, room.state.turn, 'своя шашка');
  assert.equal(JSON.stringify(room.state.b), key, 'позиция не тронута');
  assert.equal((await call(room.id, 'join', 1)).body.hint, null, 'сопернику не видна');
  // сыграть по подсказке — подсказка пропадает
  await call(room.id, 'move', 99, { cell: h.body.hint.from });
  const after = await call(room.id, 'move', 99, { cell: h.body.hint.to[0] });
  assert.equal(after.body.hint, null);
});

test('мафия: свой голос снимается; с ботами «Qaytarish» — к началу прошлой фазы, где я голосовал', async () => {
  const res = await fetch(`${base}/api/solo`, {
    method: 'POST',
    headers: { Authorization: `tma ${init(99)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ game: 'mafia', bots: 3 }),
  });
  const room = getRoom((await res.json()).id);
  const s = () => room.state;
  // дождаться дня, где я жив (роли случайные: ночью охотник — я сам голосую, могут и убить)
  for (let i = 0; i < 40 && !room.over && s().phase !== 'day'; i++) {
    if (s().phase === 'night' && mafiaCore.voters(s()).includes(99) && !s().votes.has(99)) {
      await call(room.id, 'move', 99, { target: mafiaCore.targets(s(), 99)[0] });
    }
    await new Promise((ok) => setTimeout(ok, 200));
  }
  if (room.over || !s().alive.has(99)) return; // партия кончилась или меня убили — проверять нечего
  const day = `${s().phase}|${s().round}`;
  const t = (await call(room.id, 'join', 99)).body.targets[0];
  assert.equal((await call(room.id, 'move', 99, { unvote: true })).status, 409, 'голоса ещё нет');
  assert.equal((await call(room.id, 'move', 99, { target: t })).status, 200);
  if (`${s().phase}|${s().round}` === day) {
    assert.equal((await call(room.id, 'move', 99, { unvote: true })).status, 200);
    assert.equal(s().votes.has(99), false, 'голос снят');
    await call(room.id, 'move', 99, { target: t });
  }
  // день кончился (все проголосовали) — откат возвращает его начало
  assert.ok(await waitFor(() => `${s().phase}|${s().round}` !== day || room.over, 8000));
  const u = await call(room.id, 'undo', 99);
  assert.equal(u.status, 200, u.body.error);
  assert.equal(`${s().phase}|${s().round}`, day);
  assert.equal(s().votes.has(99), false, 'в начале фазы голосов нет');
  assert.equal(room.over, null);
  assert.ok(s().deadline > Date.now(), 'таймер фазы заново');
});

test('викторина: категорию вопросов выбирает создатель до начала, она уходит источнику вопросов', async () => {
  const { createRoom, join, view, setCategory, start } = await import('../src/web/rooms.js');
  const { setQuizSource } = await import('../src/web/adapters.js');
  let asked = null;
  setQuizSource(async (players, cat) => ((asked = cat), Array.from({ length: 15 }, (_, i) => ({ q: `S${i}?`, options: ['a', 'b', 'c', 'd'], correct: 0, note: '' }))));
  const room = createRoom({ game: 'millioner', chatId: -1 });
  join(room, { id: 1, first_name: 'A' });
  join(room, { id: 2, first_name: 'B' });
  assert.equal(view(room, 1).cat, 'mix');
  assert.ok(view(room, 1).cats.some((c) => c.key === 'sport'));
  assert.match(setCategory(room, 2, 'sport'), /xonani ochgan/);
  assert.match(setCategory(room, 1, 'yoq'), /Bunday mavzu/);
  assert.equal(setCategory(room, 1, 'sport'), null);
  assert.equal(view(room, 2).cat, 'sport');
  assert.equal(start(room, 1), null);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked, 'sport');
  assert.match(setCategory(room, 1, 'geo'), /Oʻyin ketyapti/);
});

test('бильярд: прицел сразу видят остальные, сам игрок — нет; чужой ход и чепуха не проходят', async () => {
  const room = createRoom({ game: 'billiards', chatId: -5 });
  await call(room.id, 'join', 1);
  await call(room.id, 'join', 2);
  await call(room.id, 'start', 1);
  const shooter = [1, 2].find((id) => view(room, id).myTurn);
  const rival = 3 - shooter;
  const got = { [shooter]: [], [rival]: [], 3: [] };
  const abort = new AbortController();
  const open = async (id) => {
    const res = await fetch(`${base}/api/room/${room.id}/stream`, { headers: { Authorization: `tma ${init(id)}` }, signal: abort.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    (async () => {
      for (;;) {
        buf += dec.decode((await reader.read()).value, { stream: true });
        for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) if (buf.startsWith('aim: ')) got[id].push(JSON.parse(buf.slice(5, i)));
      }
    })().catch(() => {});
  };
  const until = async (ok) => {
    for (let k = 0; k < 100 && !ok(); k++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ok());
  };
  await open(shooter);
  await open(rival);
  await call(room.id, 'aim', rival, { angle: 2, power: 0 });
  await call(room.id, 'aim', shooter, { angle: 'x', power: 0 });
  assert.equal((await call(room.id, 'aim', shooter, { angle: 0.5, power: 0 })).status, 200);
  await until(() => got[rival].length);
  assert.deepEqual(got[rival], [{ n: 0, angle: 0.5, power: 0, side: 0 }]);
  assert.equal(room.state.n, 0, 'прицел — не удар');
  await open(3);
  await until(() => got[3].length); // открыл стол посреди прицеливания — кий уже виден
  await call(room.id, 'move', shooter, { shot: { angle: 0.5, power: 0.3 } });
  assert.equal(room.state.last.angle, 0.5);
  assert.deepEqual(got[shooter], []);
  abort.abort();
});

test('Millioner: тему вопросов выбирает создатель комнаты через API', async () => {
  const room = createRoom({ game: 'millioner', chatId: -5 });
  const { cats, cat } = (await call(room.id, 'join', 1)).body;
  const other = cats.find((c) => c.key !== cat).key;
  await call(room.id, 'join', 2);
  assert.equal((await call(room.id, 'cat', 2, { cat: other })).status, 409, 'не создатель');
  assert.equal((await call(room.id, 'cat', 1, { cat: 'nosuch' })).status, 409);
  const ok = await call(room.id, 'cat', 1, { cat: other });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.cat, other);
});

test('бура: три козыря у первого сразу на раздаче — партия кончается, а не зависает', async () => {
  const orig = ADAPTERS.bura.begin;
  ADAPTERS.bura.begin = (room) => {
    const c = (r, s) => ({ r, s });
    // первому — три пики, козырь (последняя карта колоды) — тоже пики
    room.state = bura.create([...room.players], [c('6', '♠'), c('6', '♥'), c('7', '♠'), c('7', '♥'), c('8', '♠'), c('8', '♥'), c('9', '♥'), c('9', '♠')]);
  };
  try {
    const room = createRoom({ game: 'bura', chatId: -5 });
    const events = [];
    room.onChange = (_, e) => events.push(e);
    await call(room.id, 'join', 1);
    await call(room.id, 'join', 2);
    const v = (await call(room.id, 'start', 1)).body;
    assert.equal(v.phase, 'over');
    assert.ok(room.over, 'комната знает, что партия кончилась');
    assert.deepEqual(room.over.winners, [1]);
    assert.equal(events.at(-1), 'end');
  } finally {
    ADAPTERS.bura.begin = orig;
  }
});
