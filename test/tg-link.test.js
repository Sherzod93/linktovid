// Разбор ссылки на сообщение Telegram для /del <ссылка>. Запуск: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessageLink, parseChatId } from '../src/tg-link.js';

test('закрытая группа: t.me/c/<id>/<msg>', () => {
  assert.deepEqual(parseMessageLink('https://t.me/c/1234567890/42'), { chatId: -1001234567890, messageId: 42 });
  assert.deepEqual(parseMessageLink('  t.me/c/1234567890/42/  '), { chatId: -1001234567890, messageId: 42 });
});

test('тема форума: берётся номер сообщения, а не темы', () => {
  assert.deepEqual(parseMessageLink('https://t.me/c/1234567890/7/42'), { chatId: -1001234567890, messageId: 42 });
});

test('публичная группа: t.me/<username>/<msg>, с хвостом ?single', () => {
  assert.deepEqual(parseMessageLink('https://t.me/example_group/42?single'), { chatId: '@example_group', messageId: 42 });
});

test('не ссылка на сообщение — null', () => {
  for (const s of ['', 'abc', 'https://t.me/example_group', 'https://t.me/c/123', 'https://example.com/c/1/2', 'https://youtu.be/xyz'])
    assert.equal(parseMessageLink(s), null, s);
});

test('ID группы для /allow: как есть, из ссылки t.me/c — с -100', () => {
  assert.equal(parseChatId('-1001234567890'), -1001234567890);
  assert.equal(parseChatId(' -123456789 '), -123456789);
  assert.equal(parseChatId('1234567890'), -1001234567890);
  for (const s of ['', 'abc', '-12', '12a34567', '@group']) assert.equal(parseChatId(s), null, s);
});
