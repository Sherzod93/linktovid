// Учёт расхода Gemini для /limit: сутки Google, лимит из 429, текст (без сети и без файла).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quotaDay, nextReset, quotaFromError, addUsage, formatUsage } from '../src/gemini-usage.js';

const now = Date.parse('2026-12-10T10:00:00Z'); // 02:00 по Тихоокеанскому, 15:00 по Ташкенту
const err429 = { error: { code: 429, details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '20' }] }] } };

test('сутки Google — по Тихоокеанскому времени, сброс в полночь (13:00 по Ташкенту зимой)', () => {
  assert.equal(quotaDay(Date.parse('2026-12-10T07:59:00Z')), '2026-12-09');
  assert.equal(quotaDay(Date.parse('2026-12-10T08:00:00Z')), '2026-12-10');
  assert.equal(new Date(nextReset(now)).toISOString(), '2026-12-11T08:00:00.000Z');
});

test('лимит берётся из 429; токены складываются; новые сутки — счёт с нуля, лимит помнится', () => {
  assert.deepEqual(quotaFromError(err429), { day: 20 });
  let d = addUsage(null, 'm', { status: 200, body: { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 } }, now });
  d = addUsage(d, 'm', { status: 429, body: err429, now });
  assert.deepEqual(d.models.m, { requests: 2, ok: 1, limited: 1, limitedAt: now, dayLimited: true, input: 100, output: 20, thoughts: 5 });
  assert.deepEqual(d.limits.m, { day: 20 });
  const next = addUsage(d, 'm', { status: 200, body: {}, now: now + 86400e3 });
  assert.equal(next.models.m.ok, 1);
  assert.deepEqual(next.limits.m, { day: 20 });
});

test('текст /limit: остаток при известном лимите, «неизвестен» без 429, время сброса', () => {
  let d = addUsage(null, 'a', { status: 200, body: { usageMetadata: { promptTokenCount: 1234, candidatesTokenCount: 5 } }, now });
  d = addUsage(d, 'b', { status: 429, body: err429, now });
  const t = formatUsage(d, ['a', 'b', 'c'], now);
  assert.match(t, /🤖 a\n   soʻrovlar: 1 \(limit nomaʼlum/);
  assert.match(t, /kirish 1 234, javob 5/);
  assert.match(t, /🤖 b ⛔ bugungi limit tugagan\n   soʻrovlar: 0 \/ 20 \(qoldi ~0\), rad etilgan: 1/);
  assert.match(t, /🤖 c\n   soʻrovlar: 0 /);
  assert.match(t, /yangilanadi: 13:00 da/);
});
