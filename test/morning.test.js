import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tashkentDate, msUntil, morningPrompt, fallbackWish, startMorning } from '../src/morning.js';

test('дата и время — по Ташкенту (UTC+5)', () => {
  const d = tashkentDate(new Date('2026-12-04T20:30:00Z')); // в Ташкенте уже 5-е, 01:30
  assert.equal(d.key, '2026-12-05');
  assert.equal(d.minutes, 90);
  assert.equal(d.weekday, 6); // суббота
});

test('до 07:00 по Ташкенту: сегодня, если ещё не наступило, иначе завтра', () => {
  assert.equal(msUntil('07:00', new Date('2026-12-05T01:00:00Z')), 60 * 60_000); // 06:00 → через час
  assert.equal(msUntil('07:00', new Date('2026-12-05T02:00:00Z')), 24 * 60 * 60_000); // ровно 07:00 → завтра
  assert.equal(msUntil('07:00', new Date('2026-12-05T03:00:00Z')), 23 * 60 * 60_000); // 08:00 → завтра
});

test('в пятницу — «Juma muborak», в задании — запрет на ссылки на хадисы', () => {
  const friday = new Date('2026-12-04T03:00:00Z');
  assert.match(morningPrompt(friday), /Juma muborak/);
  assert.match(morningPrompt(friday), /hadis/);
  assert.doesNotMatch(morningPrompt(new Date('2026-12-05T03:00:00Z')), /Juma muborak/);
  assert.match(fallbackWish(friday), /Juma muborak/);
});

async function run({ now, state, write = async () => 'Xayrli tong!' }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'morning-'));
  const stateFile = path.join(dir, 'morning.json');
  if (state) await fs.writeFile(stateFile, JSON.stringify(state));
  const sent = [];
  const realNow = Date.now;
  Date.now = () => now.getTime();
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now.getTime()])); } static now() { return now.getTime(); } };
  let stop;
  try {
    stop = startMorning({ cfg: { time: '07:00', catchUpMinutes: 120 }, getChats: () => [-1, -2], send: async (c, t) => sent.push([c, t]), write, stateFile, log: { log() {}, error() {} } });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    stop?.();
    globalThis.Date = RealDate;
    Date.now = realNow;
  }
  return { sent, state: JSON.parse(await fs.readFile(stateFile, 'utf8').catch(() => '{}')) };
}

test('бот включился в 08:00, сегодня ещё не слал — догоняет во все группы', async () => {
  const { sent, state } = await run({ now: new Date('2026-12-05T03:00:00Z') });
  assert.deepEqual(sent, [[-1, 'Xayrli tong!'], [-2, 'Xayrli tong!']]);
  assert.equal(state.lastSent, '2026-12-05');
});

test('сегодня уже слал — после перезапуска не повторяет', async () => {
  const { sent } = await run({ now: new Date('2026-12-05T03:00:00Z'), state: { lastSent: '2026-12-05' } });
  assert.deepEqual(sent, []);
});

test('окно догонки прошло (12:00) — ждёт завтра', async () => {
  const { sent } = await run({ now: new Date('2026-12-05T07:00:00Z') });
  assert.deepEqual(sent, []);
});

test('ИИ упал — уходит запасной текст', async () => {
  const { sent } = await run({ now: new Date('2026-12-05T03:00:00Z'), write: async () => { throw new Error('503'); } });
  assert.equal(sent.length, 2);
  assert.match(sent[0][1], /Xayrli tong|xayrli tong/i);
});
