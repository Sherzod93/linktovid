// Тесты игр: правила шашек и шахмат, и прогон мафии/партий через настоящие обработчики
// grammY с подставным Telegram API (без сети). Запуск: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bot } from 'grammy';
import { checkers, captures, mustCapture, quietMoves } from '../src/games/checkers.js';
import { chess } from '../src/games/chess.js';
import { registerMafia } from '../src/games/mafia.js';
import { registerDuel } from '../src/games/duel.js';

// клетка по имени: a1 = низ слева (белые)
const sq = (n) => (8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0]);
const board = (pieces) => {
  const b = Array(64).fill(null);
  for (const [name, c, k = false] of pieces) b[sq(name)] = { c, k };
  return b;
};
const tos = (moves) => moves.map((m) => m.to).sort((a, b) => a - b);

// ---------- шашки ----------

test('шашки: в начале у белых 7 ходов, бить нечего', () => {
  const s = checkers.create();
  assert.equal(mustCapture(s.b, 'w'), false);
  const n = s.b.reduce((acc, p, i) => acc + (p?.c === 'w' ? quietMoves(s.b, i).length : 0), 0);
  assert.equal(n, 7);
});

test('шашки: бить обязательно — тихий ход другой шашкой запрещён', () => {
  const s = checkers.create(board([['c3', 'w'], ['g3', 'w'], ['d4', 'b'], ['h8', 'b']]));
  assert.match(checkers.tap(s, sq('g3')).alert, /Бить обязательно/);
  checkers.tap(s, sq('c3'));
  assert.deepEqual(tos(s.targets), [sq('e5')]);
});

test('шашки: простая бьёт назад', () => {
  const s = checkers.create(board([['e5', 'w'], ['d4', 'b'], ['h8', 'b']]));
  assert.deepEqual(tos(captures(s.b, sq('e5'), new Set())), [sq('c3')]);
});

test('шашки: серия взятий, сбитые снимаются в конце хода', () => {
  const s = checkers.create(board([['c3', 'w'], ['d4', 'b'], ['f6', 'b'], ['a7', 'b']]));
  checkers.tap(s, sq('c3'));
  checkers.tap(s, sq('e5'));
  assert.equal(s.chain, sq('e5'), 'бой продолжается');
  assert.ok(s.b[sq('d4')], 'сбитая ещё на доске до конца хода');
  assert.match(checkers.tap(s, sq('a1')).alert, /Продолжайте/);
  checkers.tap(s, sq('g7'));
  assert.equal(s.b[sq('d4')], null);
  assert.equal(s.b[sq('f6')], null);
  assert.equal(s.turn, 'b');
  assert.equal(s.last, 'c3:e5:g7');
});

test('шашки: дошла до края в бою — дальше бьёт как дамка', () => {
  // белая d6 бьёт e7 и встаёт на f8 (край) — дальше дамкой бьёт g7 и встаёт на h6
  const s = checkers.create(board([['d6', 'w'], ['e7', 'b'], ['g7', 'b'], ['a1', 'b']]));
  checkers.tap(s, sq('d6'));
  checkers.tap(s, sq('f8'));
  assert.equal(s.b[sq('f8')].k, true);
  assert.deepEqual(tos(s.targets), [sq('h6')]);
});

test('шашки: дамка бьёт издалека и встаёт туда, откуда бой продолжается', () => {
  // дамка a1 бьёт c3, свободны d4–g7; с e5 есть продолжение через f4 на g3, с остальных — нет
  const s = checkers.create(board([['a1', 'w', true], ['c3', 'b'], ['f4', 'b'], ['h8', 'b']]));
  checkers.tap(s, sq('a1'));
  assert.deepEqual(tos(s.targets), [sq('e5')]);
});

test('шашки: одну шашку дважды не перепрыгнуть', () => {
  // дамка на d4 бьёт e5 и встаёт на f6/g7; вернуться через e5 нельзя
  const s = checkers.create(board([['d4', 'w', true], ['e5', 'b'], ['a7', 'b']]));
  checkers.tap(s, sq('d4'));
  checkers.tap(s, sq('f6'));
  assert.equal(s.turn, 'b', 'больше бить нечего — ход перешёл');
});

test('шашки: нет ходов — поражение', () => {
  const s = checkers.create(board([['a1', 'w'], ['b2', 'b'], ['c3', 'b']]));
  const st = checkers.status(s);
  assert.equal(st.over, true);
  assert.equal(st.winner, 'b');
});

// ---------- шахматы ----------

test('шахматы: детский мат через нажатия', () => {
  const s = chess.create();
  const move = (a, b) => {
    assert.deepEqual(chess.tap(s, sq(a)), {});
    assert.deepEqual(chess.tap(s, sq(b)), {});
  };
  move('f2', 'f3');
  move('e7', 'e5');
  move('g2', 'g4');
  move('d8', 'h4');
  const st = chess.status(s);
  assert.equal(st.over, true);
  assert.equal(st.winner, 'b');
  assert.equal(s.last, 'Qh4#');
});

test('шахматы: чужую фигуру не выбрать, подсветка ходов', () => {
  const s = chess.create();
  assert.match(chess.tap(s, sq('e7')).alert, /свою фигуру/);
  chess.tap(s, sq('e2'));
  assert.equal(chess.cell(s, sq('e4')), '•');
  assert.ok(chess.cell(s, sq('e2')).startsWith('['));
});

// ---------- прогон через бота ----------

function fakeBot() {
  const calls = [];
  let msgId = 100;
  const bot = new Bot('1:test', { botInfo: { id: 1, is_bot: true, first_name: 'T', username: 'test_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false } });
  bot.api.config.use(async (prev, method, payload) => {
    calls.push({ method, payload });
    const result = method === 'sendMessage' ? { message_id: ++msgId, date: 0, chat: { id: payload.chat_id, type: 'supergroup' }, text: payload.text } : true;
    return { ok: true, result };
  });
  let upd = 0;
  const chat = { id: -100, type: 'supergroup', title: 'G' };
  const user = (id) => ({ id, is_bot: false, first_name: `U${id}` });
  const cmd = (from, text) =>
    bot.handleUpdate({ update_id: ++upd, message: { message_id: ++upd, date: 0, chat, from: user(from), text, entities: [{ type: 'bot_command', offset: 0, length: text.length }] } });
  const tap = (from, data) =>
    bot.handleUpdate({ update_id: ++upd, callback_query: { id: String(upd), from: user(from), chat_instance: 'x', data, message: { message_id: 5, date: 0, chat, text: 'x' } } });
  const lastButtons = () => {
    const m = [...calls].reverse().find((c) => c.payload?.reply_markup?.inline_keyboard?.length);
    return m.payload.reply_markup.inline_keyboard.flat();
  };
  return { bot, calls, cmd, tap, lastButtons };
}

const alertsFor = (calls) => calls.filter((c) => c.method === 'answerCallbackQuery').map((c) => c.payload.text ?? '');

test('мафия: полная игра — охотник изгнан, мирные победили', async () => {
  const f = fakeBot();
  registerMafia(f.bot, { isOwner: () => false });
  await f.cmd(1, '/mafia');
  const gid = f.lastButtons()[0].callback_data.split(':')[1];
  for (const u of [2, 3, 4]) await f.tap(u, `m:${gid}:join`);
  await f.tap(2, `m:${gid}:start`);
  assert.match(alertsFor(f.calls).at(-1), /Начать может/);
  await f.tap(1, `m:${gid}:start`);

  // узнаём роли через кнопку «Моя роль»
  const roles = {};
  for (const u of [1, 2, 3, 4]) {
    await f.tap(u, `m:${gid}:role`);
    roles[u] = /охотник\./.test(alertsFor(f.calls).at(-1)) ? 'hunter' : 'citizen';
  }
  const hunter = Number(Object.keys(roles).find((u) => roles[u] === 'hunter'));
  const citizens = [1, 2, 3, 4].filter((u) => u !== hunter);
  assert.equal(citizens.length, 3);

  // ночь: мирный не может выбрать, охотник убивает первого мирного
  await f.tap(citizens[0], `m:${gid}:nv:${citizens[1]}`);
  assert.match(alertsFor(f.calls).at(-1), /только охотники/);
  await f.tap(hunter, `m:${gid}:nv:${citizens[0]}`);
  assert.ok(f.calls.some((c) => c.method === 'sendMessage' && /охотники убили: <b>U/.test(c.payload.text)));

  // день: все живые голосуют против охотника
  for (const u of [citizens[1], citizens[2], hunter]) await f.tap(u, `m:${gid}:dv:${u === hunter ? citizens[1] : hunter}`);
  assert.ok(f.calls.some((c) => c.method === 'sendMessage' && /Мирные жители победили/.test(c.payload.text)));
  // игра закончилась — кнопки больше не работают
  await f.tap(1, `m:${gid}:role`);
  assert.match(alertsFor(f.calls).at(-1), /закончилась/);
});

test('мафия: меньше 4 игроков не начать, создатель останавливает', async () => {
  const f = fakeBot();
  registerMafia(f.bot, { isOwner: () => false });
  await f.cmd(1, '/mafia');
  const gid = f.lastButtons()[0].callback_data.split(':')[1];
  await f.tap(2, `m:${gid}:join`);
  await f.tap(1, `m:${gid}:start`);
  assert.match(alertsFor(f.calls).at(-1), /минимум 4/);
  await f.cmd(1, '/stopmafia');
  assert.ok(f.calls.some((c) => c.method === 'sendMessage' && /остановлена/.test(c.payload.text)));
});

test('партия: вызов, принятие, ходы только своего цвета, сдача', async () => {
  const f = fakeBot();
  registerDuel(f.bot, { cmd: 'checkers', prefix: 'ck', engine: checkers, isOwner: () => false });
  await f.cmd(1, '/checkers');
  const gid = f.lastButtons()[0].callback_data.split(':')[1];
  await f.tap(1, `ck:${gid}:a`);
  assert.match(alertsFor(f.calls).at(-1), /самим собой/);
  await f.tap(2, `ck:${gid}:a`);
  const startText = f.calls.at(-2).payload.text;
  const white = /⚪ Белые: U(\d)/.exec(startText)[1] === '1' ? 1 : 2;
  const black = 3 - white;
  await f.tap(black, `ck:${gid}:${sq('c3')}`);
  assert.match(alertsFor(f.calls).at(-1), /ход соперника/);
  await f.tap(3, `ck:${gid}:${sq('c3')}`);
  assert.match(alertsFor(f.calls).at(-1), /не участвуете/);
  await f.tap(white, `ck:${gid}:${sq('c3')}`);
  await f.tap(white, `ck:${gid}:${sq('d4')}`);
  assert.match(f.calls.filter((c) => c.method === 'editMessageText').at(-1).payload.text, /c3–d4/);
  await f.tap(black, `ck:${gid}:r`);
  assert.match(f.calls.filter((c) => c.method === 'editMessageText').at(-1).payload.text, /Победа: ⚪ Белые/);
  const kb = f.calls.at(-2).payload.reply_markup.inline_keyboard;
  assert.equal(kb.length, 8, 'после конца партии кнопки «Сдаться» нет');
  assert.ok(kb.flat().every((b) => b.text.length > 0));
});
