// Перевод русских сообщений в группах: что считается русским и разбор ответа Google (без сети).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRussian, parseGoogleReply } from '../src/translate.js';

test('русский текст — переводим', () => {
  assert.equal(isRussian('Привет, как дела?'), true);
  assert.equal(isRussian('Смотрите https://youtu.be/xyz какое видео'), true);
  assert.equal(isRussian('Ok, давайте завтра'), true);
  assert.equal(isRussian('ок, понял, буду в шесть'), true);
});

test('узбекский, латиница, короткое — не трогаем', () => {
  assert.equal(isRussian('Салом, қалайсиз?'), false); // узбекская кириллица с ў қ ғ ҳ
  assert.equal(isRussian('Salom, qalaysiz?'), false);
  assert.equal(isRussian('да'), false);
  assert.equal(isRussian('Meeting tomorrow at the office, ок'), false);
  assert.equal(isRussian(''), false);
});

test('узбекский кириллицей с русской клавиатуры — не трогаем', () => {
  for (const s of ['хоп', 'Рахмат ака', 'салом калайсиз', 'Мен уйга кетяпман', 'бугун ишга бормайман', 'кандай ишлар'])
    assert.equal(isRussian(s), false, s);
});

test('ответ Google: куски склеиваются, язык берётся, пустой — null', () => {
  assert.deepEqual(parseGoogleReply([[['Salom! ', 'Привет! '], ['Qalaysiz?', 'Как дела?']], null, 'ru']), { text: 'Salom! Qalaysiz?', lang: 'ru' });
  assert.deepEqual(parseGoogleReply([[['Salom', 'салом']], null, 'ky']), { text: 'Salom', lang: 'ky' });
  assert.equal(parseGoogleReply([[]]), null);
  assert.equal(parseGoogleReply(null), null);
});

test('длинный русский пост из канала: случайное «бор» или «ў» в имени перевод не отменяет', () => {
  const post =
    'Сегодня в Ташкенте прошла конференция, где выступил Ўткир Ҳошимов-младший. ' +
    'Участники обсудили цены на бор и другие материалы, планы на следующий год и новые проекты. ' +
    'Подробности читайте на нашем сайте, подписывайтесь на канал #новости';
  assert.equal(isRussian(post), true);
});
