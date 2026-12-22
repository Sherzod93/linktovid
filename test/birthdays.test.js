// Дни рождения: разбор даты, «сегодня», поздравление один раз в группе, где человек писал.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Birthdays, parseBirthday, isToday, congratulate, formatBirthday } from '../src/birthdays.js';

test('дата: 15.03, 15/3, 15.03.1990 — да; 31.04 и 32.01 — нет', () => {
  assert.deepEqual(parseBirthday('15.03'), { day: 15, month: 3 });
  assert.deepEqual(parseBirthday('5/3'), { day: 5, month: 3 });
  assert.deepEqual(parseBirthday('15.03.1990'), { day: 15, month: 3 });
  assert.deepEqual(parseBirthday('29.02'), { day: 29, month: 2 });
  assert.equal(parseBirthday('31.04'), null);
  assert.equal(parseBirthday('32.01'), null);
  assert.equal(parseBirthday('salom'), null);
  assert.equal(formatBirthday({ day: 5, month: 3 }), '05.03');
});

test('29 февраля в невисокосный год — 28-го', () => {
  const feb29 = { day: 29, month: 2 };
  assert.equal(isToday(feb29, { y: 2027, day: 28, month: 2 }), true);
  assert.equal(isToday(feb29, { y: 2028, day: 28, month: 2 }), false);
  assert.equal(isToday(feb29, { y: 2028, day: 29, month: 2 }), true);
});

test('поздравляет в группах, где человек писал, один раз в день; выключенная группа — нет', async () => {
  const s = new Birthdays();
  s.seen(-100, 1, 'Ali');
  s.seen(-100, 2, 'Vali');
  s.seen(-200, 1, 'Ali');
  s.seen(-300, 1, 'Ali');
  await s.set(1, 'Ali', { day: 22, month: 12 });
  const sent = [];
  const opts = {
    date: { y: 2026, day: 22, month: 12, key: '2026-12-22' },
    birthdayOf: async (id) => s.get(id) ?? (id === 2 ? { day: 1, month: 1 } : null),
    chatOn: (id) => id !== -300,
    send: async (chat, id, name) => sent.push(`${chat}:${id}:${name}`),
    log: () => {},
  };
  assert.equal(await congratulate(s, opts), 2);
  assert.deepEqual(sent.sort(), ['-100:1:Ali', '-200:1:Ali']);
  assert.equal(await congratulate(s, opts), 0, 'повторный запуск в тот же день — тишина');
  assert.equal(await congratulate(s, { ...opts, date: { y: 2027, day: 22, month: 12, key: '2027-12-22' } }), 2, 'через год — снова');
  clearTimeout(s.timer);
});

test('не отправилось (нет прав) — попробует в следующий раз', async () => {
  const s = new Birthdays();
  s.seen(-100, 1, 'Ali');
  await s.set(1, 'Ali', { day: 22, month: 12 });
  let fail = true;
  const opts = { date: { y: 2026, day: 22, month: 12, key: '2026-12-22' }, birthdayOf: async (id) => s.get(id), chatOn: () => true, log: () => {},
    send: async () => { if (fail) throw new Error('Forbidden'); } };
  assert.equal(await congratulate(s, opts), 0);
  fail = false;
  assert.equal(await congratulate(s, opts), 1);
  clearTimeout(s.timer);
});
