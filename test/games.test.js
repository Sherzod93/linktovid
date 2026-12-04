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

// ---------- бура ----------

import { bura, beatsAll, points, newDeck } from '../src/games/bura.js';
import { registerBura } from '../src/games/bura-game.js';

const card = (t) => ({ r: t.slice(0, -1), s: t.slice(-1) });
const cards = (str) => str.split(' ').map(card);
/** Колода, где руки при раздаче по кругу будут ровно такими; козырь — trump. */
function rigged(hands, trump) {
  const fixed = [...hands.flat(), trump].map((c) => c.r + c.s);
  const rest = newDeck().filter((c) => !fixed.includes(c.r + c.s));
  const deal = [];
  for (let i = 0; i < 3; i++) for (const h of hands) deal.push(h[i]);
  return [...deal, ...rest, trump];
}
const play = (s, picks) => {
  const hand = s.hands[bura.turn(s)];
  for (const t of picks) bura.tap(s, `s${hand.findIndex((c) => c.r + c.s === t)}`);
  return bura.tap(s, 'p');
};

test('бура: кто чем бьёт', () => {
  assert.equal(beatsAll(cards('Т♠ 6♥'), cards('9♠ К♠'), '♥'), true, 'туз бьёт короля, козырь — девятку');
  assert.equal(beatsAll(cards('6♥ Т♠'), cards('9♠ К♠'), '♥'), true, 'порядок карт ответа не важен');
  assert.equal(beatsAll(cards('10♠ 7♣'), cards('9♠ К♠'), '♥'), false, 'семёрка треф не бьёт пики');
  assert.equal(beatsAll(cards('К♥'), cards('Т♥'), '♥'), false, 'младший козырь не бьёт старший');
  assert.equal(points(cards('Т♠ 10♣ К♥ Д♦ В♠ 9♠')), 30);
});

test('бура: ход разными мастями и ответ не тем числом карт запрещены', () => {
  const s = bura.create(['a', 'b'], rigged([cards('Т♠ 7♣ 8♠'), cards('6♦ 7♦ 8♦')], card('9♥')));
  assert.equal(s.trump, '♥');
  assert.match(play(s, ['Т♠', '7♣']).alert, /одной масти/);
  s.sel = [];
  assert.deepEqual(play(s, ['Т♠', '8♠']), {});
  assert.equal(bura.turn(s), 'b');
  assert.match(play(s, ['6♦']).alert, /столько же карт: 2/);
  s.sel = [];
  play(s, ['6♦', '7♦']); // бубнами пики не побить — взятка ходившего
  assert.equal(s.leader, 'a');
  assert.equal(points(s.taken.a), 11);
  assert.equal(s.hands.a.length, 3);
  assert.equal(s.hands.b.length, 3);
});

test('бура на троих: бьёт тот, кто перебил сильнейшие карты, взятка ему', () => {
  const s = bura.create(['a', 'b', 'c'], rigged([cards('9♠ 6♣ 6♦'), cards('К♠ 7♣ 7♦'), cards('Т♠ 8♣ 8♦')], card('9♥')));
  play(s, ['9♠']);
  assert.equal(bura.turn(s), 'b');
  play(s, ['К♠']); // b бьёт 9♠
  assert.deepEqual(s.table.best.map((c) => c.r), ['К']);
  assert.equal(bura.turn(s), 'c');
  play(s, ['Т♠']); // c бьёт уже короля
  assert.equal(s.table, null);
  assert.equal(s.lastTrick.winner, 'c');
  assert.equal(points(s.taken.c), 15); // Т 11 + К 4
  assert.equal(s.leader, 'c');
});

test('бура на троих: ответ слабее уже побивших — не перебивает', () => {
  const s = bura.create(['a', 'b', 'c'], rigged([cards('9♠ 6♣ 6♦'), cards('Т♠ 7♣ 7♦'), cards('К♠ 8♣ 8♦')], card('9♥')));
  play(s, ['9♠']);
  play(s, ['Т♠']);
  play(s, ['К♠']); // король бьёт девятку, но не туза
  assert.equal(s.lastTrick.winner, 'b');
});

test('бура: три козыря на руке — победа сразу', () => {
  const s = bura.create(['a', 'b'], rigged([cards('6♥ 7♥ 8♥'), cards('6♠ 7♠ 8♠')], card('Т♥')));
  const st = bura.status(s);
  assert.equal(st.over, true);
  assert.deepEqual(st.winners, ['a']);
  assert.match(st.text, /Бура/);
});

test('бура: сдались все, кроме одного — он победил', () => {
  const s = bura.create(['a', 'b', 'c']);
  bura.resign(s, 'b');
  assert.equal(bura.status(s).over, false);
  bura.resign(s, 'a');
  const st = bura.status(s);
  assert.equal(st.over, true);
  assert.deepEqual(st.winners, ['c']);
});

test('бура: по 200 случайных партий на 2–6 игроков — карты не теряются, очков 120', () => {
  const mix = (a) => a.sort(() => Math.random() - 0.5);
  for (let n = 2; n <= 6; n++) {
    const ids = [...'abcdef'].slice(0, n);
    for (let game = 0; game < 200; game++) {
      const s = bura.create(ids);
      let st = bura.status(s);
      let guard = 0;
      while (!st.over && guard++ < 200) {
        const hand = s.hands[bura.turn(s)];
        let idx;
        if (!s.table) {
          const suit = hand[Math.floor(Math.random() * hand.length)].s;
          const same = [...hand.keys()].filter((i) => hand[i].s === suit);
          idx = mix(same).slice(0, 1 + Math.floor(Math.random() * Math.min(same.length, bura.maxLead(s))));
        } else {
          idx = mix([...hand.keys()]).slice(0, s.table.lead.length);
        }
        for (const i of idx) bura.tap(s, `s${i}`);
        assert.deepEqual(bura.tap(s, 'p'), {}, `${n} игроков`);
        st = bura.status(s);
        const onTable = s.table ? s.table.lead.length + s.table.answers.reduce((k, a) => k + a.cards.length, 0) : 0;
        const total = s.deck.length + onTable + ids.reduce((k, id) => k + s.hands[id].length + s.taken[id].length, 0);
        assert.equal(total, 36);
      }
      assert.ok(st.over, `${n} игроков: партия закончилась`);
      if (!/Бура/.test(st.text)) assert.equal(ids.reduce((k, id) => k + points(s.taken[id]), 0), 120);
    }
  }
});

test('бура в группе: набор, карты видит только нажавший, ход по очереди', async () => {
  const f = fakeBot();
  registerBura(f.bot, { isOwner: () => false });
  await f.cmd(1, '/bura');
  const gid = f.lastButtons()[0].callback_data.split(':')[1];
  await f.tap(1, `bu:${gid}:start`);
  assert.match(alertsFor(f.calls).at(-1), /минимум 2/);
  await f.tap(2, `bu:${gid}:join`);
  await f.tap(3, `bu:${gid}:join`);
  await f.tap(2, `bu:${gid}:start`);
  assert.match(alertsFor(f.calls).at(-1), /Начать может/);
  await f.tap(1, `bu:${gid}:start`);
  const text = f.calls.filter((c) => c.method === 'editMessageText').at(-1).payload.text;
  assert.match(text, /козырь/);
  const first = Number(/Ход: <b>U(\d)/.exec(text)[1]);
  await f.tap(first, `bu:${gid}:h`);
  const peek = f.calls.filter((c) => c.method === 'answerCallbackQuery').at(-1).payload;
  assert.equal(peek.show_alert, true);
  assert.match(peek.text, /Ваши карты: 1\) /);
  const firstCard = /1\) (\S+)/.exec(peek.text)[1].replace('✅', '');
  assert.ok(!text.includes(firstCard), 'карт руки нет в общем сообщении');
  const notFirst = [1, 2, 3].find((u) => u !== first);
  await f.tap(notFirst, `bu:${gid}:s0`);
  assert.match(alertsFor(f.calls).at(-1), /Сейчас ходит/);
  await f.tap(4, `bu:${gid}:s0`);
  assert.match(alertsFor(f.calls).at(-1), /не участвуете/);
  await f.tap(first, `bu:${gid}:s0`);
  await f.tap(first, `bu:${gid}:p`);
  assert.match(f.calls.filter((c) => c.method === 'editMessageText').at(-1).payload.text, /На столе — ход U/);
  await f.cmd(1, '/stopbura');
  assert.ok(f.calls.some((c) => c.method === 'sendMessage' && /остановлена/.test(c.payload.text)));
});
