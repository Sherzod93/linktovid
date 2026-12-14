// Викторина «Millioner»: правила, подсказки, разбор ответа ИИ, комната через API Mini App.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as quiz from '../src/games/quiz.js';
import { parseQuestions, quizSource } from '../src/games/quiz-ai.js';
import { setQuizSource } from '../src/web/adapters.js';
import { createWebServer } from '../src/web/server.js';
import { createRoom, getRoom } from '../src/web/rooms.js';
import { signInitData } from '../src/web/auth.js';

// выдуманные вопросы: верный ответ всегда «to'g'ri N»
const fake = (n = 15) =>
  Array.from({ length: n }, (_, i) => ({ q: `Savol ${i + 1}?`, options: [`toʻgʻri ${i}`, `xato a${i}`, `xato b${i}`, `xato c${i}`], correct: 0, note: `Izoh ${i}` }));

const game = () => {
  const s = quiz.create();
  quiz.ready(s, fake());
  return s;
};

test('millioner: несгораемые суммы и деньги', () => {
  assert.equal(quiz.safePrize(0), 0);
  assert.equal(quiz.safePrize(4), 0, 'на 5-м вопросе несгораемой ещё нет');
  assert.equal(quiz.safePrize(5), 1000);
  assert.equal(quiz.safePrize(14), 32000);
  assert.equal(quiz.money(1000000), '1 000 000 soʻm');
});

test('millioner: верные ответы до конца — миллион', () => {
  const s = game();
  for (let i = 0; i < quiz.COUNT; i++) {
    assert.equal(quiz.answer(s, 0), null);
    if (i < quiz.COUNT - 1) assert.equal(quiz.next(s), null);
  }
  assert.deepEqual(s.result, { kind: 'win', prize: 1000000 });
  assert.equal(quiz.status(s).over, true);
  assert.equal(quiz.answer(s, 0), 'Oʻyin tugagan.');
});

test('millioner: ошибка — несгораемая сумма; уйти — сумма последнего верного', () => {
  const s = game();
  for (let i = 0; i < 7; i++) {
    quiz.answer(s, 0);
    quiz.next(s);
  }
  assert.equal(quiz.answer(s, 2), null);
  assert.deepEqual(s.result, { kind: 'lose', prize: 1000 });
  assert.match(quiz.status(s).text, /8-savolda xato/);

  const w = game();
  assert.equal(quiz.next(w), 'Avval javob bering.');
  quiz.answer(w, 0);
  quiz.next(w);
  quiz.answer(w, 0); // второй верный, ещё не нажал «дальше»
  assert.equal(quiz.walk(w), null);
  assert.deepEqual(w.result, { kind: 'walk', prize: 200 });

  const empty = quiz.create(); // ушёл, пока ИИ писал вопросы
  assert.equal(quiz.walk(empty), null);
  assert.equal(empty.result.prize, 0);
});

test('millioner: подсказки — по разу; 50:50 убирает два неверных, зал — 100 %', () => {
  const s = game();
  assert.equal(quiz.help(s, 'fifty'), null);
  assert.equal(s.hidden.length, 2);
  assert.ok(!s.hidden.includes(0), 'верный не убран');
  assert.equal(quiz.help(s, 'fifty'), 'Bu yordamdan allaqachon foydalangansiz.');
  assert.equal(quiz.answer(s, s.hidden[0]), 'Variantni tanlang.', 'убранный вариант не выбрать');
  assert.equal(quiz.help(s, 'hall'), null);
  assert.equal(s.hall.reduce((a, b) => a + b, 0), 100);
  for (const i of s.hidden) assert.equal(s.hall[i], 0, 'убранным голосов нет');
  assert.equal(quiz.help(s, 'friend', () => 0), null);
  assert.equal(s.friend.pick, 0, 'на первом вопросе друг (rnd=0) прав');
  assert.equal(quiz.help(s, 'magic'), 'Bunday yordam yoʻq.');
});

test('millioner: ответ ИИ разбирается, варианты перемешаны, плохие вопросы отбрасываются', () => {
  const raw = fake(17);
  raw[3].options = ['a', 'b', 'c']; // три варианта
  raw[5].correct = 7;
  const qs = parseQuestions(JSON.stringify({ questions: raw }));
  assert.equal(qs.length, 15);
  for (const q of qs) assert.match(q.options[q.correct], /^toʻgʻri /);
  assert.ok(!qs.some((q) => q.q === 'Savol 4?' || q.q === 'Savol 6?'));
  assert.throws(() => parseQuestions(JSON.stringify({ questions: fake(10) })), /10 ta/);
  assert.throws(() => parseQuestions('{"x":1'));
});

test('millioner: источник вопросов — повтор при битом ответе, недавние — «не повторяй»', async () => {
  const prompts = [];
  let calls = 0;
  const ask = async (prompt, opts) => {
    prompts.push(prompt);
    assert.ok(opts.json && opts.system && opts.apiKey === 'k');
    calls++;
    return { text: calls === 1 ? 'buzilgan' : JSON.stringify({ questions: fake() }) };
  };
  const src = quizSource({ ai: { models: ['m1'] } }, 'k', ask);
  const qs = await src();
  assert.equal(qs.length, 15);
  assert.equal(calls, 2);
  await src();
  assert.match(prompts.at(-1), /Savol 1\?/, 'прошлые вопросы переданы модели');
  await assert.rejects(quizSource({ ai: { models: ['m1'] } }, '', ask)(), /sozlanmagan/);
});

// ---------- комната через API ----------

const TOKEN = '42:test-token';
const init = (id) => signInitData({ auth_date: Math.floor(Date.now() / 1000), user: { id, first_name: `U${id}` } }, TOKEN);
const server = createWebServer({ botToken: TOKEN, isOwner: (id) => id === 99, checkMember: async () => true });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const call = async (roomId, action, id, body) => {
  const res = await fetch(`${base}/api/room/${roomId}/${action}`, {
    method: 'POST',
    headers: { Authorization: `tma ${init(id)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json() };
};
const waitFor = async (fn, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (fn()) return;
  throw new Error('не дождались');
};

test('millioner: комната — первый играет, второй смотрит; верный ответ не уходит до ответа', async () => {
  let fail = true;
  setQuizSource(async () => {
    if (fail) {
      fail = false;
      throw new Error('Gemini band');
    }
    return fake();
  });
  const room = createRoom({ game: 'millioner', chatId: -5 });
  let r = await call(room.id, 'join', 1);
  assert.equal(r.body.phase, 'playing');
  assert.equal(r.body.loading, true);
  await call(room.id, 'join', 2);
  assert.deepEqual(room.players, [1], 'второй — зритель');

  await waitFor(() => room.state.error);
  r = await call(room.id, 'move', 2, { retry: true });
  assert.equal(r.status, 409, 'зритель не управляет');
  r = await call(room.id, 'move', 1, { retry: true });
  assert.equal(r.body.loading, true);
  await waitFor(() => room.state.questions.length);

  r = await call(room.id, 'join', 1);
  assert.equal(r.body.question.correct, null, 'ответа нет у клиента');
  assert.equal(r.body.question.text, 'Savol 1?');
  r = await call(room.id, 'move', 2, { answer: 0 });
  assert.equal(r.status, 409);
  r = await call(room.id, 'move', 1, { answer: 0 });
  assert.equal(r.body.question.correct, 0);
  assert.equal(r.body.question.note, 'Izoh 0');
  assert.equal(r.body.won, 100, 'выигрыш виден сразу после верного ответа');
  r = await call(room.id, 'move', 1, { next: true });
  assert.equal(r.body.idx, 1);
  assert.equal(r.body.won, 100);
  r = await call(room.id, 'move', 1, { help: 'fifty' });
  assert.equal(r.body.hidden.length, 2);

  r = await call(room.id, 'resign', 1); // «Pulni olish»
  assert.equal(r.body.phase, 'over');
  assert.equal(r.body.status.kind, 'walk');
  assert.equal(r.body.won, 100);
  assert.equal(r.body.question.correct, 0, 'после конца ответ виден');

  r = await call(room.id, 'rematch', 1); // «Yana oʻynash» в той же комнате
  assert.equal(r.body.phase, 'playing');
  await waitFor(() => getRoom(room.id).state.questions.length);
  assert.equal(getRoom(room.id).state.idx, 0);
});

test('millioner: из чата с ботом — сразу игра, без ботов', async () => {
  setQuizSource(async () => fake());
  const res = await fetch(`${base}/api/solo`, {
    method: 'POST',
    headers: { Authorization: `tma ${init(99)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ game: 'millioner' }),
  });
  const v = await res.json();
  assert.equal(res.status, 200, v.error);
  assert.equal(v.phase, 'playing');
  assert.deepEqual(getRoom(v.id).players, [99]);
});
