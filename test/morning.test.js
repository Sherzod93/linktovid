import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tashkentDate, morningPrompt, fallbackWish, sendMorning } from '../src/morning.js';

test('дата и время — по Ташкенту (UTC+5)', () => {
  const d = tashkentDate(new Date('2026-12-04T20:30:00Z')); // в Ташкенте уже 5-е, 01:30
  assert.equal(d.key, '2026-12-05');
  assert.equal(d.minutes, 90);
  assert.equal(d.weekday, 6); // суббота
});

test('в пятницу — «Juma muborak», в задании — запрет на ссылки на хадисы', () => {
  const friday = new Date('2026-12-04T03:00:00Z');
  assert.match(morningPrompt(friday), /Juma muborak/);
  assert.match(morningPrompt(friday), /hadis/);
  assert.doesNotMatch(morningPrompt(new Date('2026-12-05T03:00:00Z')), /Juma muborak/);
  assert.match(fallbackWish(friday), /Juma muborak/);
});

const quiet = { log() {}, error() {} };
const SEVEN_AM = new Date('2026-12-05T02:10:00Z'); // 07:10 в Ташкенте

async function setup(state) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'morning-'));
  const stateFile = path.join(dir, 'morning.json');
  if (state) await fs.writeFile(stateFile, JSON.stringify(state));
  const sent = [];
  const base = { chats: [-1, -2], send: async (c, t) => sent.push([c, t]), write: async () => 'Xayrli tong!', stateFile, log: quiet };
  return { sent, stateFile, base };
}

test('первый запуск за день — во все группы, день отмечен', async () => {
  const { sent, stateFile, base } = await setup();
  const r = await sendMorning({ ...base, now: SEVEN_AM });
  assert.deepEqual(sent, [[-1, 'Xayrli tong!'], [-2, 'Xayrli tong!']]);
  assert.deepEqual(r.sent, [-1, -2]);
  assert.equal(JSON.parse(await fs.readFile(stateFile, 'utf8')).lastSent, '2026-12-05');
});

test('второй запуск в тот же день — ничего не шлёт', async () => {
  const { sent, base } = await setup();
  await sendMorning({ ...base, now: SEVEN_AM });
  const r = await sendMorning({ ...base, now: new Date('2026-12-05T03:10:00Z') });
  assert.equal(sent.length, 2);
  assert.match(r.skipped, /уже/);
});

test('--hour 7: в 6 и в 8 по Ташкенту — пропуск, в 7 — отправка (cron в 03:00 и 04:00 по Берлину)', async () => {
  const { sent, base } = await setup();
  assert.ok((await sendMorning({ ...base, onlyHour: 7, now: new Date('2026-12-05T01:10:00Z') })).skipped); // 06:10
  assert.ok((await sendMorning({ ...base, onlyHour: 7, now: new Date('2026-12-05T03:10:00Z') })).skipped); // 08:10
  assert.equal(sent.length, 0);
  await sendMorning({ ...base, onlyHour: 7, now: SEVEN_AM });
  assert.equal(sent.length, 2);
});

test('на следующий день — снова шлёт', async () => {
  const { sent, base } = await setup({ lastSent: '2026-12-04' });
  await sendMorning({ ...base, now: SEVEN_AM });
  assert.equal(sent.length, 2);
});

test('force и без stateFile (проверка в один чат) — день не отмечается', async () => {
  const { sent, stateFile, base } = await setup();
  await sendMorning({ ...base, chats: [123], stateFile: null, force: true, now: SEVEN_AM });
  assert.deepEqual(sent.map(([c]) => c), [123]);
  await assert.rejects(fs.readFile(stateFile, 'utf8')); // файл не создан — настоящая рассылка пройдёт
});

test('ИИ упал — уходит запасной текст', async () => {
  const { sent, base } = await setup();
  await sendMorning({ ...base, write: async () => { throw new Error('503'); }, now: SEVEN_AM });
  assert.equal(sent.length, 2);
  assert.match(sent[0][1], /xayrli tong/i);
});

test('одна группа не принимает сообщение — остальные получают', async () => {
  const { base } = await setup();
  const got = [];
  const r = await sendMorning({ ...base, send: async (c) => { if (c === -1) throw new Error('chat not found'); got.push(c); }, now: SEVEN_AM });
  assert.deepEqual(got, [-2]);
  assert.deepEqual(r.failed, [-1]);
});
