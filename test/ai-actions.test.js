// Действия /ai: разбор просьбы модели, опрос, место на карте — без сети.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_TOOLS, runAiAction, parsePlace, geocodePlace } from '../src/ai-actions.js';
import { parseAiCalls } from '../src/ai.js';

const fakeApi = () => {
  const calls = [];
  return {
    calls,
    sendPoll: async (...a) => (calls.push(['poll', ...a]), { message_id: 5, poll: { question: a[1] } }),
    sendVenue: async (...a) => (calls.push(['venue', ...a]), { message_id: 6 }),
  };
};

test('описания действий: у каждого имя, описание и обязательные поля', () => {
  assert.deepEqual(AI_TOOLS.map((t) => t.name), ['create_poll', 'send_location']);
  for (const t of AI_TOOLS) assert.ok(t.description && t.parameters.required.length);
});

test('ответ модели: действия берутся из functionCall', () => {
  const body = { candidates: [{ content: { parts: [{ text: 'Mana soʻrovnoma' }, { functionCall: { name: 'create_poll', args: { question: 'Q', options: ['a', 'b'] } } }] } }] };
  assert.deepEqual(parseAiCalls(body), [{ name: 'create_poll', args: { question: 'Q', options: ['a', 'b'] } }]);
  assert.deepEqual(parseAiCalls({}), []);
});

test('опрос: повторы и пустые варианты убираются, не больше 10, по умолчанию не анонимный', async () => {
  const api = fakeApi();
  const opts = ['Ha', 'Ha', '', 'Yoʻq', ...Array.from({ length: 12 }, (_, i) => `v${i}`)];
  await runAiAction(api, -100, { name: 'create_poll', args: { question: 'Baluga boramizmi?', options: opts } }, { reply_parameters: { message_id: 1 } });
  const [, chat, question, options, extra] = api.calls[0];
  assert.equal(chat, -100);
  assert.equal(question, 'Baluga boramizmi?');
  assert.equal(options.length, 10);
  assert.deepEqual(options.slice(0, 2), [{ text: 'Ha' }, { text: 'Yoʻq' }]);
  assert.equal(extra.is_anonymous, false);
  assert.equal(extra.reply_parameters.message_id, 1);
  await assert.rejects(runAiAction(api, -100, { name: 'create_poll', args: { question: 'Q', options: ['bitta'] } }), /kamida 2/);
});

test('место: найдено — sendVenue с координатами; не найдено — понятная ошибка', async () => {
  const api = fakeApi();
  const geocode = async (q) => (q.includes('Avra') ? { lat: 41.3, lon: 69.2, name: 'Avra', address: 'Toshkent' } : null);
  await runAiAction(api, -100, { name: 'send_location', args: { place: 'Avra restoran, Toshkent' } }, {}, { geocode });
  assert.deepEqual(api.calls[0].slice(0, 6), ['venue', -100, 41.3, 69.2, 'Avra', 'Toshkent']);
  await assert.rejects(runAiAction(api, -100, { name: 'send_location', args: { place: 'yoʻq joy' } }, {}, { geocode }), /topilmadi/);
  await assert.rejects(runAiAction(api, -100, { name: 'delete_all', args: {} }), /Nomaʼlum/);
});

test('поиск места: ответ Nominatim → координаты, имя и адрес; запрос с User-Agent и страной', async () => {
  assert.deepEqual(parsePlace([{ lat: '41.31', lon: '69.28', name: 'Avra', display_name: 'Avra, Shota Rustaveli, Toshkent, Oʻzbekiston' }]), {
    lat: 41.31, lon: 69.28, name: 'Avra', address: 'Shota Rustaveli, Toshkent, Oʻzbekiston',
  });
  assert.equal(parsePlace([]), null);
  let seen;
  const fetchFn = async (url, init) => ((seen = { url, init }), { ok: true, json: async () => [] });
  assert.equal(await geocodePlace('Avra', { fetchFn }), null);
  assert.match(seen.url, /countrycodes=uz/);
  assert.match(seen.init.headers['user-agent'], /linktovid/);
});
