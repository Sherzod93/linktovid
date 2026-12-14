// Вопросы к ИИ: разбор ответа Gemini, ошибки API и деление длинного ответа (без сети).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { askAi, AiError, parseAiReply, splitMessage } from '../src/ai.js';

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));
const fakeFetch = (status, body, seen = {}) =>
  (globalThis.fetch = async (url, init) => {
    Object.assign(seen, { url, init, body: JSON.parse(init.body) });
    return { ok: status < 300, status, json: async () => body };
  });

test('ответ: куски склеиваются, «мысли» модели пропускаются, пусто — null', () => {
  const body = { candidates: [{ content: { parts: [{ text: 'думаю…', thought: true }, { text: 'Salom! ' }, { text: 'Qalaysiz?' }] } }] };
  assert.equal(parseAiReply(body), 'Salom! Qalaysiz?');
  assert.equal(parseAiReply({ candidates: [{ finishReason: 'SAFETY' }] }), null);
  assert.equal(parseAiReply(null), null);
});

test('запрос: ключ в заголовке, а не в адресе; прошлый разговор идёт перед вопросом', async () => {
  const seen = {};
  fakeFetch(200, { candidates: [{ content: { parts: [{ text: '345 km' }] } }] }, seen);
  const out = await askAi('Necha km?', {
    apiKey: 'k-123',
    model: 'gemini-flash-latest',
    context: [{ role: 'user', text: 'Toshkent' }, { role: 'model', text: 'Poytaxt' }],
  });
  assert.deepEqual(out, { text: '345 km', calls: [], model: 'gemini-flash-latest' });
  assert.match(seen.url, /models\/gemini-flash-latest:generateContent$/);
  assert.equal(seen.url.includes('k-123'), false);
  assert.equal(seen.init.headers['x-goog-api-key'], 'k-123');
  assert.deepEqual(seen.body.contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.equal(seen.body.contents[2].parts[0].text, 'Necha km?');
});

test('лимит, неверный ключ, пустой ответ — понятная ошибка', async () => {
  const opts = { apiKey: 'k', model: 'm' };
  fakeFetch(429, { error: { message: 'Resource exhausted' } });
  await assert.rejects(askAi('?', opts), (e) => e instanceof AiError && /limit/.test(e.message));
  fakeFetch(400, { error: { message: 'API key not valid. Please pass a valid API key.' } });
  await assert.rejects(askAi('?', opts), /kaliti notoʻgʻri/);
  fakeFetch(200, { candidates: [{ finishReason: 'SAFETY' }] });
  await assert.rejects(askAi('?', opts), /boʻsh/);
});

test('перегружена или лимит — спрашиваем следующую модель; неверный ключ — сразу ошибка', async () => {
  const asked = [];
  globalThis.fetch = async (url) => {
    const m = url.match(/models\/([^:]+):/)[1];
    asked.push(m);
    if (m === 'a') return { ok: false, status: 503, json: async () => ({ error: { message: 'high demand' } }) };
    if (m === 'b') return { ok: false, status: 429, json: async () => ({ error: { message: 'quota' } }) };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) };
  };
  const err = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await askAi('?', { apiKey: 'k', models: ['a', 'b', 'c'] }), { text: 'ok', calls: [], model: 'c' });
    assert.deepEqual(asked, ['a', 'b', 'c']);
    await assert.rejects(askAi('?', { apiKey: 'k', models: ['a', 'b'] }), /limit/);
  } finally {
    console.error = err;
  }
  asked.length = 0;
  fakeFetch(400, { error: { message: 'API key not valid' } });
  await assert.rejects(askAi('?', { apiKey: 'k', models: ['x', 'y'] }), /kaliti/);
});

const fakeClaude = (reply, seen = {}) => ({
  messages: { create: async (p) => (Object.assign(seen, p), typeof reply === 'function' ? reply() : reply) },
});
const quiet = async (fn) => {
  const err = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = err;
  }
};
const claude = { model: 'claude-haiku-5-5', maxOutputTokens: 2048 };

test('Gemini отвечает — Claude не спрашивается (за него не платим)', async () => {
  fakeFetch(200, { candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
  const out = await askAi('?', { apiKey: 'k', models: ['a'], claude, claudeClient: fakeClaude(() => assert.fail('Claude не нужен')) });
  assert.equal(out.model, 'a');
});

test('все Gemini перегружены или ответили пусто — вопрос уходит в Claude с той же перепиской и действиями', async () => {
  for (const [status, body] of [[503, { error: { message: 'high demand' } }], [200, { candidates: [{ finishReason: 'SAFETY' }] }]]) {
    fakeFetch(status, body);
    const seen = {};
    const reply = {
      stop_reason: 'tool_use',
      content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Mana' }, { type: 'tool_use', id: 't1', name: 'create_poll', input: { question: 'Q', options: ['a', 'b'] } }],
    };
    const out = await quiet(() =>
      askAi('Kim boradi?', {
        apiKey: 'k',
        models: ['a', 'b'],
        claude,
        claudeClient: fakeClaude(reply, seen),
        context: [{ role: 'user', text: 'Toshkent' }, { role: 'model', text: 'Poytaxt' }],
        chatLog: 'Ali: baluga boramiz',
        tools: [{ name: 'create_poll', description: 'd', parameters: { type: 'object', properties: {} } }],
      }),
    );
    assert.deepEqual(out, { text: 'Mana', calls: [{ name: 'create_poll', args: { question: 'Q', options: ['a', 'b'] } }], model: 'claude-haiku-5-5' });
    assert.equal(seen.model, 'claude-haiku-5-5');
    assert.equal('temperature' in seen, false);
    assert.deepEqual(seen.messages.map((m) => m.role), ['user', 'assistant', 'user']);
    assert.match(seen.system, /Ali: baluga boramiz/);
    assert.deepEqual(seen.tools[0], { name: 'create_poll', description: 'd', input_schema: { type: 'object', properties: {} } });
  }
});

test('Claude: оборванный ответ — действия не выполняются; таймаут и неверный ключ — понятная ошибка', async () => {
  fakeFetch(503, {});
  const cut = { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Mana' }, { type: 'tool_use', id: 't', name: 'create_poll', input: {} }] };
  const out = await quiet(() => askAi('?', { apiKey: 'k', models: ['a'], claude, claudeClient: fakeClaude(cut) }));
  assert.deepEqual(out.calls, []);
  const timeout = fakeClaude(() => Promise.reject(new Anthropic.APIConnectionTimeoutError()));
  await assert.rejects(quiet(() => askAi('?', { apiKey: 'k', models: ['a'], claude, claudeClient: timeout })), (e) => e instanceof AiError && /uzoq/.test(e.message));
  const auth = fakeClaude(() => Promise.reject(new Anthropic.AuthenticationError(401, { error: { message: 'invalid x-api-key' } }, 'invalid x-api-key', new Headers())));
  await assert.rejects(quiet(() => askAi('?', { apiKey: 'k', models: ['a'], claude, claudeClient: auth })), /Claude kaliti/);
});

test('нет ключа Gemini — сразу Claude; нет ни одного ключа — «не настроено»', async () => {
  globalThis.fetch = async () => assert.fail('Gemini без ключа не спрашиваем');
  const out = await askAi('?', { models: ['a'], claude, claudeClient: fakeClaude({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }) });
  assert.equal(out.text, 'ok');
  await assert.rejects(askAi('?', { models: ['a'] }), /sozlanmagan/);
});

test('длинный ответ делится по строкам, ничего не теряется', () => {
  const text = Array.from({ length: 300 }, (_, i) => `${i}. ${'soʻz '.repeat(10)}`).join('\n');
  const parts = splitMessage(text);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 4000));
  const words = (s) => s.split(/\s+/).filter(Boolean);
  assert.deepEqual(words(parts.join('\n')), words(text));
  assert.deepEqual(splitMessage('qisqa'), ['qisqa']);
});

test('рассуждения: уровень уходит в thinkingConfig; модель его не знает — тот же вопрос без него', async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body.generationConfig.thinkingConfig);
    if (body.generationConfig.thinkingConfig) return { ok: false, status: 400, json: async () => ({ error: { message: 'Thinking level is not supported for this model.' } }) };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"items":[]}' }] } }] }) };
  };
  const { text } = await askAi('?', { apiKey: 'k', models: ['m'], thinking: 'low', json: { type: 'object' } });
  assert.equal(text, '{"items":[]}');
  assert.deepEqual(sent, [{ thinkingLevel: 'low' }, undefined]);
});

test('JSON упёрся в maxOutputTokens — ошибка и следующая модель; текст чата отдаётся оборванным', async () => {
  const asked = [];
  const cut = { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"items":[{"id":0,' }] } }], usageMetadata: { thoughtsTokenCount: 3950, candidatesTokenCount: 120 } };
  globalThis.fetch = async (url) => {
    const m = url.match(/models\/([^:]+):/)[1];
    asked.push(m);
    return { ok: true, status: 200, json: async () => (m === 'a' ? cut : { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"items":[]}' }] } }] }) };
  };
  const { text, model } = await askAi('?', { apiKey: 'k', models: ['a', 'b'], json: { type: 'object' } });
  assert.deepEqual([asked, model, text], [['a', 'b'], 'b', '{"items":[]}']);
  await assert.rejects(askAi('?', { apiKey: 'k', models: ['a'], json: { type: 'object' } }), /uzilib qoldi \(MAX_TOKENS: fikrlash 3950, javob 120/);
  assert.equal((await askAi('?', { apiKey: 'k', models: ['a'] })).text, '{"items":[{"id":0,');
  // пожелание (whole): оборванный текст не годится — следующая модель, а у последней — ошибка
  assert.equal((await askAi('?', { apiKey: 'k', models: ['a', 'b'], whole: true })).model, 'b');
  await assert.rejects(askAi('?', { apiKey: 'k', models: ['a'], whole: true }), /MAX_TOKENS/);
});
