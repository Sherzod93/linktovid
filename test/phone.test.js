// Номер телефона из подписи поста: что считается номером и как он показывается на видео.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPhones } from '../src/phone.js';

test('узбекские номера в разной записи — к одному виду', () => {
  for (const s of [
    'Murojaat uchun: +998 90 123 45 67',
    'Tel: +998(90)123-45-67',
    '☎️ 998901234567',
    'Звоните 90 123 45 67',
    '📞 (90) 123-45-67',
    'tel 901234567!',
  ])
    assert.deepEqual(findPhones(s), ['+998 90 123 45 67'], s);
});

test('несколько номеров, повтор не дублируется', () => {
  const s = 'Tel: +998 90 123 45 67\nTelegram: 99 888 77 66\nYana: +998901234567';
  assert.deepEqual(findPhones(s), ['+998 90 123 45 67', '+998 99 888 77 66']);
});

test('иностранный номер с плюсом — как написан', () => {
  assert.deepEqual(findPhones('Moscow: +7 495 123-45-67'), ['+7 495 123-45-67']);
});

test('цены, даты, хэштеги и короткие числа — не номер', () => {
  for (const s of [
    'Narxi 120 000 000 soʻm',
    'Narxi: 1.250.000',
    'Sana 04.12.2026',
    '#uy 3 xonali 75 m2',
    'Chegirma 50% faqat 3 kun',
    '',
  ])
    assert.deepEqual(findPhones(s), [], s);
});

test('строки не склеиваются в один номер', () => {
  assert.deepEqual(findPhones('Narxi 45 000\n123 4567'), []);
});
