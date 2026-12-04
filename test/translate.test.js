// Перевод русских сообщений в группах: что считается русским и разбор ответа Google (без сети).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRussian, parseGoogleReply } from '../src/translate.js';

test('русский текст — переводим', () => {
  assert.equal(isRussian('Привет, как дела?'), true);
  assert.equal(isRussian('Смотрите https://youtu.be/xyz какое видео'), true);
  assert.equal(isRussian('Ok, давайте завтра'), true);
});

test('узбекский, латиница, короткое — не трогаем', () => {
  assert.equal(isRussian('Салом, қалайсиз?'), false); // узбекская кириллица
  assert.equal(isRussian('Salom, qalaysiz?'), false);
  assert.equal(isRussian('да'), false);
  assert.equal(isRussian('Meeting tomorrow at the office, ок'), false);
  assert.equal(isRussian(''), false);
});

test('ответ Google: куски склеиваются, пустой — null', () => {
  assert.equal(parseGoogleReply([[['Salom! ', 'Привет! '], ['Qalaysiz?', 'Как дела?']], null, 'ru']), 'Salom! Qalaysiz?');
  assert.equal(parseGoogleReply([[]]), null);
  assert.equal(parseGoogleReply(null), null);
});
