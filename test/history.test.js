// Переписка группы за сегодня для /ai: что пишется, как выглядит для модели, итоги опросов (без сети).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatHistory, refreshPolls } from '../src/history.js';

const now = Math.floor(Date.now() / 1000);
const chat = { id: -100123 };
const ali = { id: 1, first_name: 'Ali', last_name: 'Valiyev' };
const vali = { id: 2, first_name: 'Vali' };
const poll = (votes) => ({
  question: 'Kechqurun restoranga boramizmi?',
  options: [{ text: 'Ha', voter_count: votes[0] }, { text: 'Yoʻq', voter_count: votes[1] }],
  total_voter_count: votes[0] + votes[1],
  is_closed: false,
  is_anonymous: false,
});

test('сообщения, ответы, медиа и опрос — строками со временем и автором; команды не пишутся', () => {
  const h = new ChatHistory();
  h.record({ message_id: 1, date: now, chat, from: ali, text: 'Bugun «Afsona» restoraniga boramizmi?' });
  h.record({ message_id: 2, date: now, chat, from: vali, text: 'Men roziman', reply_to_message: { from: ali } });
  h.record({ message_id: 3, date: now, chat, from: vali, text: '/ai salom' });
  h.record({ message_id: 4, date: now, chat, from: ali, photo: [{}], caption: 'menyu' });
  h.record({ message_id: 5, date: now, chat, from: ali, poll: poll([0, 0]) });
  const text = h.recentText(chat.id);
  assert.match(text, /^=== \d{4}-\d\d-\d\d \(bugun\) ===\n\[\d\d:\d\d\] Ali Valiyev: Bugun «Afsona»/);
  assert.match(text, /Vali → Ali Valiyev ga javob: Men roziman/);
  assert.match(text, /\[foto\] menyu/);
  assert.match(text, /SOʻROVNOMA\] «Kechqurun restoranga boramizmi\?»: Ha — 0 ovoz; Yoʻq — 0 ovoz/);
  assert.doesNotMatch(text, /\/ai/);
});

test('длиннее 5 строк (с переносами по ширине телефона) — в анализ не берётся', () => {
  const h = new ChatHistory();
  const post = 'Keshbekni yechib olishga shoshiling: Oʻzbekistonda 1 apreldan boshlab Soliqda xaridlar uchun ' +
    'odatdagi 1% toʻlovni bekor qilish mumkin.\n\nRasmiylar Soliq ilovasida cashback islohotini muhokama qilmoqda.';
  h.record({ message_id: 1, date: now, chat, from: ali, text: post, forward_origin: { type: 'channel', chat: { title: 'Kun.uz' } } });
  h.record({ message_id: 2, date: now, chat, from: ali, text: 'qator 1\nqator 2\nqator 3\nqator 4\nqator 5\nqator 6' });
  h.record({ message_id: 3, date: now, chat, from: vali, text: 'Soat 8 da restoranda uchrashamiz, kim boradi? Javob bering' });
  h.record({ message_id: 4, date: now, chat, from: vali, text: 'a\nb\nc\nd\ne' });
  const text = h.recentText(chat.id);
  assert.doesNotMatch(text, /Keshbek|qator/);
  assert.match(text, /Soat 8 da restoranda/);
  assert.match(text, /Vali: a\nb\nc\nd\ne$/);
  // исправили короткое на длинное — убирается
  h.record({ message_id: 3, date: now, chat, from: vali, text: post });
  assert.doesNotMatch(h.recentText(chat.id), /restoranda/);
});

test('исправленное сообщение заменяет прежнее', () => {
  const h = new ChatHistory();
  h.record({ message_id: 1, date: now, chat, from: ali, text: 'soat 7 da' });
  h.record({ message_id: 1, date: now, chat, from: ali, text: 'soat 8 da' });
  assert.equal(h.recentText(chat.id).split('\n').length, 2); // заголовок дня и одно сообщение
  assert.match(h.recentText(chat.id), /soat 8 da/);
  assert.equal(h.recentText(-1), '');
});

test('хранится 7 дней, по заголовку на день; старше — удаляется', () => {
  const h = new ChatHistory({ days: 7 });
  h.record({ message_id: 1, date: now - 10 * 86400, chat, from: ali, text: 'juda eski gap' });
  h.record({ message_id: 2, date: now - 3 * 86400, chat, from: ali, text: 'seshanba kuni kelishdik' });
  h.record({ message_id: 3, date: now, chat, from: vali, text: 'bugungi gap' });
  const text = h.recentText(chat.id);
  assert.doesNotMatch(text, /juda eski/);
  assert.match(text, /^=== \d{4}-\d\d-\d\d ===\n\[\d\d:\d\d\] Ali Valiyev: seshanba kuni kelishdik\n=== \d{4}-\d\d-\d\d \(bugun\) ===\n.*bugungi gap$/);
});

test('длинная переписка — последние сообщения, начало отрезано с пометкой', () => {
  const h = new ChatHistory({ maxChars: 300 });
  for (let i = 1; i <= 50; i++) h.record({ message_id: i, date: now, chat, from: ali, text: `xabar ${i}` });
  const text = h.recentText(chat.id);
  assert.ok(text.length < 400);
  assert.match(text, /qisqartirildi/);
  assert.match(text, /xabar 50$/);
});

test('итоги опроса берутся у пересланной копии, копия удаляется', async () => {
  const h = new ChatHistory();
  h.record({ message_id: 7, date: now, chat, from: ali, poll: poll([0, 0]) });
  const calls = [];
  const api = {
    forwardMessage: async (to, from, id, opts) => {
      calls.push(['fwd', to, from, id, opts.disable_notification]);
      return { message_id: 99, poll: poll([5, 2]) };
    },
    deleteMessage: async (to, id) => calls.push(['del', to, id]),
  };
  await refreshPolls(api, h, chat.id, 555);
  assert.deepEqual(calls, [['fwd', 555, chat.id, 7, true], ['del', 555, 99]]);
  assert.match(h.recentText(chat.id), /Ha — 5 ovoz; Yoʻq — 2 ovoz; jami 7 kishi/);
});
