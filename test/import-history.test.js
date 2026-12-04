// Разбор выгрузки Telegram Desktop (HTML) в переписку для /ai — без сети и без файлов.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExportHtml } from '../src/import-history.js';

const msg = (id, time, inner, cls = '') => `
<div class="message default clearfix${cls}" id="message${id}">
 <div class="body">
  <div class="pull_right date details" title="04.12.2026 ${time} GMT+05:00">${time.slice(0, 5)}</div>
  ${inner}
 </div>
</div>`;
const from = (n) => `<div class="from_name">\n${n} \n</div>`;
const text = (t) => `<div class="text">\n${t}\n</div>`;

const html = `<div class="history">
<div class="message service" id="message-1"><div class="body details">4 December 2026</div></div>
${msg(10, '12:00:00', from('Ali Valiyev') + text('Bugun restoranga boramizmi?<br>soat 8 da'))}
${msg(11, '12:01:00', text('men tayyorman'), ' joined')}
${msg(12, '12:02:00', from('Vali') + '<div class="reply_to details">In reply to <a onclick="return GoToMessage(10)">this</a></div>' + text('Ha, boraman &apos;albatta&apos;'))}
${msg(13, '12:03:00', from('Vali') + '<div class="reply_to details">In reply to <a onclick="return GoToMessage(5)">this</a></div>' + text('eski xabarga javob'))}
${msg(14, '12:04:00', from('Bot') + text('Video by @bot'))}
${msg(15, '12:05:00', from('Ali Valiyev') + `<div class="media_wrap clearfix"><div class="media_poll">
 <div class="question bold">\nKechqurun boramizmi?\n</div>
 <div class="details">\nAnonymous poll\n</div>
 <div class="answer">\n- Ha <span class="details">6 votes, chosen vote</span>\n</div>
 <div class="answer">\n- Yoʻq <span class="details">1 vote</span>\n</div>
 <div class="answer">\n- Ertaga\n</div>
 <div class="total details\t">\n7 votes\n</div>
</div></div>`)}
${msg(16, '12:06:00', from('Vali') + '<div class="pull_left forwarded userpic_wrap"></div><div class="forwarded body">' +
  from('Kanal <span class="date details" title="x"> 04.12.2026</span>') +
  '<div class="media clearfix pull_left media_photo"></div>' + text('yangilik'))}
${msg(17, '12:07:00', from('Ali Valiyev') + text('<a onclick="return ShowBotCommand(&quot;ai&quot;)">/ai</a> savol'))}
</div>`;

test('сообщения: автор, время по Ташкенту, «joined» без имени, ответы, сущности HTML', () => {
  const out = parseExportHtml(html, -100, { skipFrom: ['Bot'] });
  const byId = Object.fromEntries(out.map((m) => [m.message_id, m]));
  assert.equal(byId[10].from.first_name, 'Ali Valiyev');
  assert.equal(byId[10].text, 'Bugun restoranga boramizmi?\nsoat 8 da');
  assert.equal(byId[10].date, Date.parse('2026-12-04T07:00:00Z') / 1000);
  assert.equal(byId[11].from.first_name, 'Ali Valiyev'); // joined — тот же автор
  assert.equal(byId[12].reply_to_message.from.first_name, 'Ali Valiyev');
  assert.equal(byId[12].text, "Ha, boraman 'albatta'");
  assert.equal(byId[13].reply_to_message, undefined); // ответ на сообщение вне выгрузки
  assert.equal(byId[14], undefined); // сообщения бота пропущены
  assert.equal(byId[17].text, '/ai savol'); // команду отсеет уже ChatHistory
});

test('опрос с итогами и пересланное фото', () => {
  const out = parseExportHtml(html, -100, { skipFrom: ['Bot'] });
  const poll = out.find((m) => m.poll).poll;
  assert.equal(poll.question, 'Kechqurun boramizmi?');
  assert.deepEqual(poll.options, [{ text: 'Ha', voter_count: 6 }, { text: 'Yoʻq', voter_count: 1 }, { text: 'Ertaga', voter_count: 0 }]);
  assert.equal(poll.total_voter_count, 7);
  assert.equal(poll.is_anonymous, true);
  const fwd = out.find((m) => m.message_id === 16);
  assert.equal(fwd.from.first_name, 'Vali');
  assert.equal(fwd.forward_origin.sender_user_name, 'Kanal');
  assert.ok(fwd.photo);
  assert.equal(fwd.text, 'yangilik');
});
