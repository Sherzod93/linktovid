// Речь в текст (src/transcribe.js) и расшифровка в истории переписки — без программы stt и без сети.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uzLatin, sttReady } from '../src/transcribe.js';
import { ChatHistory } from '../src/history.js';

test('узбекская латиница: турецкие буквы модели → oʻ, gʻ, sh, ch', () => {
  assert.equal(uzLatin('Özbekistonda gaz eksporti töxtatildi, şekilli. Çoy içamiz, Ğani?'), 'Oʻzbekistonda gaz eksporti toʻxtatildi, shekilli. Choy ichamiz, Gʻani?');
  assert.equal(uzLatin('Salom'), 'Salom');
});

test('нет программы stt или config.stt — распознавание выключено', async () => {
  assert.equal(await sttReady(null), false);
  assert.equal(await sttReady({ bin: '/nope/stt' }), false);
});

test('расшифровка голосового — в переписке вместо пометки, правка сообщения её не теряет', () => {
  const now = Math.floor(Date.now() / 1000);
  const chat = { id: -100777 };
  const from = { id: 1, first_name: 'Ali' };
  const h = new ChatHistory();
  h.record({ message_id: 1, date: now, chat, from, voice: { file_id: 'x' } });
  h.record({ message_id: 2, date: now, chat, from, audio: { file_id: 'y' } });
  assert.match(h.recentText(chat.id), /Ali: \[ovozli xabar\]/);
  assert.match(h.recentText(chat.id), /Ali: \[audio\]/);
  assert.equal(h.setSaid(chat.id, 1, 'Ertaga soat beshda uchrashamiz'), true);
  assert.equal(h.setSaid(chat.id, 99, 'yoʻq'), false, 'нет такого сообщения');
  assert.match(h.recentText(chat.id), /Ali: \[ovozli xabar, aytilgani:\] «Ertaga soat beshda uchrashamiz»/);
  assert.equal(h.said(chat.id, 1), 'Ertaga soat beshda uchrashamiz');
  h.record({ message_id: 1, date: now, chat, from, voice: { file_id: 'x' }, caption: 'muhim' });
  assert.equal(h.said(chat.id, 1), 'Ertaga soat beshda uchrashamiz');
  h.setSaid(chat.id, 2, 'a'.repeat(5000));
  assert.equal(h.said(chat.id, 2).length, 4000);
});
