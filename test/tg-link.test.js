// Разбор ссылки на сообщение Telegram для /del <ссылка>. Запуск: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessageLink } from '../src/tg-link.js';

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
