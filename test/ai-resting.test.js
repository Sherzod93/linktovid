// Модель, отказавшая (503), следующие 10 минут спрашивается последней — вопрос не ждёт её отказа.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { askAi } from '../src/ai.js';

const realFetch = globalThis.fetch;
after(() => (globalThis.fetch = realFetch));

test('перегруженная модель уходит в конец очереди, после успеха — обратно', async () => {
  const calls = [];
  let busy = true;
  globalThis.fetch = async (url) => {
    const m = /models\/([^:]+):/.exec(url)[1];
    calls.push(m);
    if (m === 'fast' && busy) return new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: 503 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: `ok ${m}` }] } }] }), { status: 200 });
  };
  const resting = new Map();
  const opts = { apiKey: 'k', models: ['fast', 'lite'], resting };
  assert.equal((await askAi('a', opts)).model, 'lite');
  assert.deepEqual(calls, ['fast', 'lite']);
  calls.length = 0;
  assert.equal((await askAi('b', opts)).model, 'lite');
  assert.deepEqual(calls, ['lite']); // перегруженную не ждём
  // отдых кончился и модель ожила — снова первая
  resting.set('fast', Date.now() - 1);
  busy = false;
  calls.length = 0;
  assert.equal((await askAi('c', opts)).model, 'fast');
  assert.equal(resting.has('fast'), false);
});
