// Викторина «Millioner»: правила, подсказки, разбор ответа ИИ, комната через API Mini App.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as quiz from '../src/games/quiz.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseQuestions, quizSource } from '../src/games/quiz-ai.js';
import { QuizHistory } from '../src/games/quiz-history.js';
import { setQuizSource } from '../src/web/adapters.js';
import { createWebServer } from '../src/web/server.js';
import { createRoom, getRoom } from '../src/web/rooms.js';
import { signInitData } from '../src/web/auth.js';

// выдуманные вопросы: верный ответ всегда «to'g'ri N»
const fake = (n = 15) =>
  Array.from({ length: n }, (_, i) => ({ q: `Savol ${i + 1}?`, options: [`toʻgʻri ${i}`, `xato a${i}`, `xato b${i}`, `xato c${i}`], correct: 0, note: `Izoh ${i}` }));

const game = (ids = [1]) => {
  const s = quiz.create(ids);
  quiz.ready(s, fake(), 0);
  return s;
};

test('millioner: несгораемые суммы и деньги', () => {
  assert.equal(quiz.safePrize(0), 0);
  assert.equal(quiz.safePrize(4), 0, 'на 5-м вопросе несгораемой ещё нет');
  assert.equal(quiz.safePrize(5), 10000);
  assert.equal(quiz.safePrize(14), 100000);
  assert.equal(quiz.money(1000000), '1 000 000 soʻm');
});

test('millioner: верные ответы до конца — миллион', () => {
  const s = game();
  assert.equal(s.deadline, null, 'одному времени не считаем');
  for (let i = 0; i < quiz.COUNT; i++) {
    assert.equal(quiz.answer(s, 1, 0), null);
    if (i < quiz.COUNT - 1) assert.equal(quiz.next(s), null);
  }
  assert.equal(s.ps[1].out, 'win');
  assert.equal(s.ps[1].prize, 1000000);
  assert.equal(quiz.status(s).over, true);
  assert.equal(quiz.status(s).kind, 'win');
  assert.equal(quiz.answer(s, 1, 0), 'Oʻyin tugagan.');
});

test('millioner: ошибка — несгораемая сумма; уйти — сумма последнего верного', () => {
  const s = game();
  for (let i = 0; i < 7; i++) {
    quiz.answer(s, 1, 0);
    quiz.next(s);
  }
  assert.equal(quiz.answer(s, 1, 2), null);
  assert.equal(s.ps[1].prize, 10000);
  assert.match(quiz.status(s).text, /8-savolda xato/);

  const w = game();
  assert.equal(quiz.next(w), 'Avval javob bering.');
  quiz.answer(w, 1, 0);
  quiz.next(w);
  quiz.answer(w, 1, 0); // второй верный, ещё не нажал «дальше»
  assert.equal(quiz.walk(w, 1), null);
  assert.equal(w.ps[1].prize, 2000);
  assert.equal(quiz.status(w).kind, 'walk');

  const empty = quiz.create([1]); // ушёл, пока ИИ писал вопросы
  assert.equal(quiz.walk(empty, 1), null);
  assert.equal(empty.ps[1].prize, 0);
  assert.equal(quiz.status(empty).over, true);
});

test('millioner: подсказки — по разу у каждого; 50:50 убирает два неверных, зал — 100 %', () => {
  const s = game([1, 2]);
  assert.equal(quiz.help(s, 1, 'fifty'), null);
  const p = s.ps[1];
  assert.equal(p.hidden.length, 2);
  assert.ok(!p.hidden.includes(0), 'верный не убран');
  assert.equal(s.ps[2].hidden.length, 0, 'у второго игрока свои подсказки');
  assert.equal(quiz.help(s, 1, 'fifty'), 'Bu yordamdan allaqachon foydalangansiz.');
  assert.equal(quiz.answer(s, 1, p.hidden[0]), 'Variantni tanlang.', 'убранный вариант не выбрать');
  assert.equal(quiz.help(s, 1, 'hall'), null);
  assert.equal(p.hall.reduce((a, b) => a + b, 0), 100);
  for (const i of p.hidden) assert.equal(p.hall[i], 0, 'убранным голосов нет');
  assert.equal(quiz.help(s, 1, 'friend', () => 0), null);
  assert.equal(p.friend.pick, 0, 'на первом вопросе друг (rnd=0) прав');
  assert.equal(quiz.help(s, 1, 'magic'), 'Bunday yordam yoʻq.');
  assert.equal(quiz.help(s, 3, 'fifty'), 'Hozir yordam olib boʻlmaydi.', 'не игрок');
});

test('millioner: несколько игроков — общий вопрос, разбор после всех, выбывшие, время', () => {
  const s = game([1, 2, 3]);
  assert.equal(s.deadline, quiz.askSec(0) * 1000, 'на ответ — время');
  assert.equal(quiz.answer(s, 1, 0, 100), null);
  assert.equal(s.phase, 'ask', 'ждём остальных');
  assert.equal(quiz.answer(s, 1, 1), 'Javob allaqachon berilgan.');
  assert.equal(quiz.answer(s, 2, 3, 200), null);
  assert.equal(quiz.walk(s, 3, 300), null, 'третий забрал (0) — все ответили, разбор');
  assert.equal(s.phase, 'reveal');
  assert.equal(s.ps[1].prize, 1000);
  assert.equal(s.ps[2].out, 'lose');
  assert.equal(s.deadline, 300 + quiz.REVEAL_SEC * 1000, 'разбор виден несколько секунд');
  quiz.timeout(s, 9000); // разбор кончился — следующий вопрос
  assert.equal(s.idx, 1);
  assert.equal(s.phase, 'ask');
  assert.deepEqual(quiz.alive(s), ['1']);
  quiz.timeout(s, 70000); // не ответил — выбыл по времени
  assert.equal(s.ps[1].out, 'time');
  assert.equal(s.done, true);
  assert.deepEqual(quiz.status(s), { over: true, kind: 'multi', text: '' });
  assert.deepEqual(quiz.ranking(s), ['1', '2', '3']);
  assert.match(quiz.outcome(s.ps[1]), /2-savolda vaqt tugadi/);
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

test('millioner: категория вопросов уходит модели; неизвестная — вперемешку', async () => {
  const prompts = [];
  const ask = async (prompt) => (prompts.push(prompt), { text: JSON.stringify({ questions: fake() }) });
  const src = quizSource({ ai: { models: ['m1'] } }, 'k', ask);
  await src([], 'sport');
  assert.match(prompts[0], /faqat «Sport» mavzusida/);
  assert.match(prompts[0], /futbol/);
  await src([], 'yoq-bunday');
  assert.match(prompts[1], /Mavzular aralash/);
});

test('история вопросов по игрокам: сохраняется в файл и передаётся модели', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quiz-history-'));
  const file = path.join(dir, 'quiz-history.json');
  let n = 0;
  const prompts = [];
  const ask = async (prompt) => {
    prompts.push(prompt);
    n++;
    return { text: JSON.stringify({ questions: Array.from({ length: 15 }, (_, i) => ({ q: `Partiya ${n} savol ${i + 1}?`, options: ['a', 'b', 'c', 'd'], correct: 0, note: '' })) }) };
  };
  await quizSource({ ai: { models: ['m1'] } }, 'k', ask, new QuizHistory({ file }))([101, 102]);
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(saved['101'].length, 15);
  assert.deepEqual(saved['101'], saved['102']);

  // после «перезапуска» (новый источник, та же история) игрок 101 — свои вопросы в запросе, игрок 103 — нет
  const fresh = quizSource({ ai: { models: ['m1'] } }, 'k', ask, new QuizHistory({ file }));
  await fresh([101]);
  assert.match(prompts.at(-1), /Partiya 1 savol 15\?/);
  assert.deepEqual(await new QuizHistory({ file }).seen([103]), []);
  const h = new QuizHistory({ file, perUser: 20 });
  assert.equal((await h.seen([101])).length, 30);
  await h.add([101], ['Yangi?']);
  assert.equal(h.map.get('101').length, 20, 'старые вопросы вытесняются');
  await fs.rm(dir, { recursive: true });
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

test('millioner: комната в группе — набор, старт создателем, ответы всех, зритель', async () => {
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
  assert.equal(r.body.phase, 'waiting');
  assert.equal(r.body.noBots, true);
  await call(room.id, 'join', 2);
  r = await call(room.id, 'bot', 1);
  assert.equal(r.status, 409, 'ботов в викторине нет');
  r = await call(room.id, 'start', 2);
  assert.equal(r.status, 409, 'начинает открывший комнату');
  r = await call(room.id, 'start', 1);
  assert.equal(r.body.phase, 'playing');
  assert.equal(r.body.loading, true);
  await call(room.id, 'join', 3);
  assert.deepEqual(room.players, [1, 2], 'опоздавший — зритель');

  await waitFor(() => room.state.error);
  r = await call(room.id, 'move', 3, { retry: true });
  assert.equal(r.status, 409, 'зритель не управляет');
  r = await call(room.id, 'move', 1, { retry: true });
  assert.equal(r.body.loading, true);
  await waitFor(() => room.state.questions.length);

  r = await call(room.id, 'join', 1);
  assert.equal(r.body.multi, true);
  assert.equal(r.body.question.correct, null, 'ответа нет у клиента');
  assert.ok(r.body.left > 30, 'идёт отсчёт');
  r = await call(room.id, 'move', 1, { help: 'fifty' });
  assert.equal(r.body.hidden.length, 2);
  r = await call(room.id, 'join', 2);
  assert.equal(r.body.hidden.length, 0, 'чужая подсказка не видна');
  r = await call(room.id, 'move', 1, { answer: 0 });
  assert.equal(r.body.question.correct, null, 'ждём второго — ответ ещё скрыт');
  assert.equal(r.body.chosen, 0);
  r = await call(room.id, 'join', 2);
  assert.equal(r.body.players.find((p) => p.id === 1).answered, true);
  assert.equal(r.body.players.find((p) => p.id === 1).chosen, null, 'чужой выбор до разбора не виден');
  r = await call(room.id, 'move', 3, { answer: 0 });
  assert.equal(r.status, 409);
  r = await call(room.id, 'move', 2, { answer: 1 });
  assert.equal(r.body.stage, 'reveal');
  assert.equal(r.body.question.correct, 0);
  assert.equal(r.body.out, 'lose');
  assert.equal(r.body.players.find((p) => p.id === 1).chosen, 0, 'в разборе видно, кто что выбрал');
  r = await call(room.id, 'move', 2, { next: true });
  assert.equal(r.status, 409, 'выбывший дальше не листает');
  r = await call(room.id, 'move', 1, { next: true });
  assert.equal(r.body.idx, 1);
  assert.equal(r.body.won, 1000);

  r = await call(room.id, 'resign', 1); // «Pulni olish»
  assert.equal(r.body.phase, 'over');
  assert.match(r.body.status.text, /U1 — 1 000 soʻm/);
  assert.equal(r.body.question.correct, 0, 'после конца ответ виден');

  r = await call(room.id, 'rematch', 2); // «Yana oʻynash» — любой, сразу
  assert.equal(r.body.phase, 'playing');
  await waitFor(() => getRoom(room.id).state.questions.length);
  assert.deepEqual(getRoom(room.id).state.order, ['1', '2']);
});

test('millioner: вышел, пока писались вопросы, — новых запросов к ИИ нет', async () => {
  let calls = 0;
  let release;
  setQuizSource(() => {
    calls++;
    return new Promise((res) => (release = () => res(fake())));
  });
  const room = createRoom({ game: 'millioner', chatId: -7 });
  await call(room.id, 'join', 1);
  await call(room.id, 'start', 1);
  await waitFor(() => release);
  assert.equal((await call(room.id, 'resign', 1)).status, 200);
  release();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls, 1, 'вопросы не запрашиваются по кругу');
  assert.equal(room.state.loading, false);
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
  assert.equal(v.multi, false);
  assert.deepEqual(getRoom(v.id).players, [99]);
});
