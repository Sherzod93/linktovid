import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datesOn, formatDates } from '../src/holidays.js';

// 9:00 по Ташкенту = 04:00 UTC
const at = (day) => Date.parse(`${day}T04:00:00Z`);

test('даты: сегодня — светская дата, «yaqinda» — что в ближайшую неделю', () => {
  assert.equal(
    formatDates(at('2026-12-10')),
    '📅 <b>Bugun:</b> Xalqaro inson huquqlari kuni\n' +
      '🗓 <b>Yaqinda:</b> 1-yanvar — Yangi yil (dam olish kuni), 22 kundan keyin',
  );
  assert.equal(formatDates(at('2026-12-07')), '🗓 <b>Yaqinda:</b> 8-dekabr — Konstitutsiya kuni (dam olish kuni), ertaga; 10-dekabr — Xalqaro inson huquqlari kuni, 3 kundan keyin');
});

test('даты: исламские — по хиджре, будущие с «taxminan»', () => {
  // 1 рамадана 1448 = 8 февраля 2027 по Умм аль-Кура
  assert.deepEqual(datesOn(at('2027-02-08')).map((x) => x.name), ['Ramazon oyi boshlanishi']);
  assert.deepEqual(datesOn(at('2027-05-16')), [{ name: 'Qurbon hayiti', off: true, hijri: true }]);
  assert.match(formatDates(at('2027-05-14')), /16-may — Qurbon hayiti \(dam olish kuni\) \(taxminan\), 2 kundan keyin/);
});

test('даты: далеко ни одной — ближайший выходной; совсем нет — null', () => {
  assert.equal(formatDates(at('2026-07-20')), '🗓 <b>Yaqinda:</b> 1-sentabr — Mustaqillik kuni (dam olish kuni), 43 kundan keyin');
  assert.equal(formatDates(at('2026-07-20'), { offAheadDays: 10 }), null);
  assert.equal(formatDates(at('2026-12-08'), { esc: (s) => s.replace(/o/g, '0') }).split('\n')[0], '📅 <b>Bugun:</b> K0nstitutsiya kuni (dam 0lish kuni)');
});
