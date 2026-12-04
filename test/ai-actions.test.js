// Действия /ai: разбор просьбы модели, опрос, место на карте — без сети.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_TOOLS, runAiAction, parsePlace, parseGooglePlace, geocodePlace } from '../src/ai-actions.js';
import { parseAiCalls } from '../src/ai.js';

const fakeApi = () => {
  const calls = [];
  return {
    calls,
    sendPoll: async (...a) => (calls.push(['poll', ...a]), { message_id: 5, poll: { question: a[1] } }),
    sendVenue: async (...a) => (calls.push(['venue', ...a]), { message_id: 6 }),
    sendMessage: async (...a) => (calls.push(['message', ...a]), { message_id: 7 }),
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

test('место: найдено — sendVenue; не найдено или поиск упал — кнопки Google и Яндекс Карт', async () => {
  const api = fakeApi();
  const geocode = async (q) => {
    if (q.includes('Avra')) return { lat: 41.3, lon: 69.2, name: 'Avra', address: 'Toshkent' };
    if (q.includes('xato')) throw new Error('503');
    return null;
  };
  await runAiAction(api, -100, { name: 'send_location', args: { place: 'Avra restoran, Toshkent' } }, {}, { geocode });
  assert.deepEqual(api.calls[0].slice(0, 6), ['venue', -100, 41.3, 69.2, 'Avra', 'Toshkent']);

  await runAiAction(api, -100, { name: 'send_location', args: { place: 'Saydillo ota baliqlari' } }, { reply_parameters: { message_id: 3 } }, { geocode });
  const [kind, chat, text, extra] = api.calls[1];
  assert.equal(kind, 'message');
  assert.equal(chat, -100);
  assert.match(text, /Saydillo ota baliqlari/);
  assert.equal(extra.reply_parameters.message_id, 3);
  const [google, yandex] = extra.reply_markup.inline_keyboard[0];
  assert.equal(google.url, 'https://www.google.com/maps/search/?api=1&query=Saydillo%20ota%20baliqlari');
  assert.equal(yandex.url, 'https://yandex.uz/maps/?text=Saydillo%20ota%20baliqlari');

  const err = console.error;
  console.error = () => {};
  try {
    await runAiAction(api, -100, { name: 'send_location', args: { place: 'xato joy' } }, {}, { geocode });
  } finally {
    console.error = err;
  }
  assert.equal(api.calls[2][0], 'message');
  await assert.rejects(runAiAction(api, -100, { name: 'delete_all', args: {} }), /Nomaʼlum/);
});

test('поиск места: ответ Nominatim → координаты, имя и адрес; запрос с User-Agent и страной', async () => {
  assert.deepEqual(parsePlace([{ lat: '41.31', lon: '69.28', name: 'Avra', display_name: 'Avra, Shota Rustaveli, Toshkent, Oʻzbekiston' }]), {
    lat: 41.31, lon: 69.28, name: 'Avra', address: 'Shota Rustaveli, Toshkent, Oʻzbekiston',
  });
  assert.equal(parsePlace([]), null);
  let seen;
  const fetchFn = async (url, init) => ((seen = { url, init }), { ok: true, json: async () => [] });
  assert.equal(await geocodePlace('Avra', { googleKey: '', fetchFn }), null);
  assert.match(seen.url, /countrycodes=uz/);
  assert.match(seen.init.headers['user-agent'], /linktovid/);
});

const googleBody = { places: [{ id: 'ChIJ123', displayName: { text: 'Amudaryo baliqlari' }, formattedAddress: 'Buxoro, Oʻzbekiston', location: { latitude: 39.77, longitude: 64.42 } }] };

test('Google Places: ответ → координаты, имя, адрес и id места; ключ в заголовке, поиск только по Узбекистану', async () => {
  assert.deepEqual(parseGooglePlace(googleBody), { lat: 39.77, lon: 64.42, name: 'Amudaryo baliqlari', address: 'Buxoro, Oʻzbekiston', googlePlaceId: 'ChIJ123' });
  assert.equal(parseGooglePlace({}), null);
  const urls = [];
  let seen;
  const fetchFn = async (url, init) => (urls.push(url), (seen = { url, init }), { ok: true, json: async () => googleBody });
  const found = await geocodePlace('Saydillo ota baliqlari', { googleKey: 'g-1', fetchFn });
  assert.equal(found.googlePlaceId, 'ChIJ123');
  assert.deepEqual(urls, ['https://places.googleapis.com/v1/places:searchText']);
  assert.equal(seen.url.includes('g-1'), false);
  assert.equal(seen.init.headers['x-goog-api-key'], 'g-1');
  assert.match(seen.init.headers['x-goog-fieldmask'], /places\.location/);
  const body = JSON.parse(seen.init.body);
  assert.equal(body.textQuery, 'Saydillo ota baliqlari');
  assert.ok(body.locationRestriction.rectangle);
});

test('Google Places не нашёл или ошибся (ключ, лимит) — ищем в OpenStreetMap', async () => {
  for (const google of [{ ok: true, json: async () => ({}) }, { ok: false, status: 403, json: async () => ({ error: { status: 'PERMISSION_DENIED', message: 'billing' } }) }]) {
    const urls = [];
    const fetchFn = async (url) => (urls.push(url), url.includes('googleapis') ? google : { ok: true, json: async () => [{ lat: '41.3', lon: '69.2', name: 'Avra', display_name: 'Avra, Toshkent' }] });
    const err = console.error;
    console.error = () => {};
    try {
      assert.equal((await geocodePlace('Avra', { googleKey: 'g', fetchFn })).name, 'Avra');
    } finally {
      console.error = err;
    }
    assert.equal(urls.length, 2);
    assert.match(urls[1], /nominatim/);
  }
});

test('место из Google уходит в Telegram с google_place_id', async () => {
  const api = fakeApi();
  const geocode = async () => parseGooglePlace(googleBody);
  await runAiAction(api, -100, { name: 'send_location', args: { place: 'baliq' } }, { reply_parameters: { message_id: 2 } }, { geocode });
  const [kind, , , , title, , extra] = api.calls[0];
  assert.equal(kind, 'venue');
  assert.equal(title, 'Amudaryo baliqlari');
  assert.equal(extra.google_place_id, 'ChIJ123');
  assert.equal(extra.reply_parameters.message_id, 2);
});
