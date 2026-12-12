// Правка сообщения человека → бот правит свой ответ: что правится, досылается, удаляется (без сети).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Replies, deliverParts } from '../src/replies.js';

function fakeApi({ gone = [] } = {}) {
  let next = 100;
  const log = [];
  return {
    log,
    sendMessage: async (chat, text) => (log.push(['send', text]), { message_id: next++ }),
    editMessageText: async (chat, id, text) => {
      if (gone.includes(id)) throw Object.assign(new Error('x'), { description: 'Bad Request: message to edit not found' });
      if (text === 'same') throw Object.assign(new Error('x'), { description: 'Bad Request: message is not modified' });
      log.push(['edit', id, text]);
    },
    deleteMessage: async (chat, id) => log.push(['delete', id]),
  };
}

test('новый ответ — отправка; правка — замена тех же сообщений', async () => {
  const api = fakeApi();
  const ids = await deliverParts(api, 1, ['a', 'b']);
  assert.deepEqual(ids, [100, 101]);
  const again = await deliverParts(api, 1, ['A', 'B'], ids);
  assert.deepEqual(again, [100, 101]);
  assert.deepEqual(api.log.slice(2), [['edit', 100, 'A'], ['edit', 101, 'B']]);
});

test('ответ стал короче — лишнее удаляется; длиннее — досылается; тот же текст — не ошибка', async () => {
  const api = fakeApi();
  assert.deepEqual(await deliverParts(api, 1, ['x'], [5, 6, 7]), [5]);
  assert.deepEqual(api.log, [['edit', 5, 'x'], ['delete', 6], ['delete', 7]]);
  const api2 = fakeApi();
  assert.deepEqual(await deliverParts(api2, 1, ['same', 'new'], [5]), [5, 100]);
  assert.deepEqual(api2.log, [['send', 'new']]);
});

test('прежний ответ удалили в чате — шлётся новый', async () => {
  const api = fakeApi({ gone: [5] });
  assert.deepEqual(await deliverParts(api, 1, ['x'], [5]), [100]);
});

test('реестр: по чату и сообщению, старые вытесняются', () => {
  const r = new Replies(2);
  r.set(1, 10, { kind: 'ai', ids: [1] });
  r.set(1, 11, { kind: 'translate', ids: [2] });
  r.set(2, 10, { kind: 'ai', ids: [3] });
  assert.equal(r.get(1, 10), undefined);
  assert.equal(r.get(1, 11).kind, 'translate');
  r.delete(1, 11);
  assert.equal(r.get(1, 11), undefined);
});
