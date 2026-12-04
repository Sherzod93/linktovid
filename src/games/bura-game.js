// Бура в группе: набор игроков → одна партия на чат, всё в одном сообщении с кнопками.
// Свою руку игрок смотрит кнопкой «Мои карты» — ответ на нажатие видит только он.
import { InlineKeyboard } from 'grammy';
import { esc, userName, rid, safe, shuffle, isGroupChat } from './util.js';
import { bura, label, MIN_PLAYERS, MAX_PLAYERS } from './bura.js';

const games = new Map(); // chatId → партия

const cardsText = (cards) => cards.map(label).join(' ');

function lobbyView(g) {
  const text =
    `🃏 <b>Бура</b> — от ${MIN_PLAYERS} до ${MAX_PLAYERS} игроков.\n\n` +
    `Игроки (${g.names.size}):\n` +
    [...g.names.values()].map((n, i) => `${i + 1}. ${esc(n)}`).join('\n');
  const kb = new InlineKeyboard()
    .text('✋ Играю', `bu:${g.id}:join`)
    .text('🚪 Выйти', `bu:${g.id}:leave`)
    .row()
    .text('▶️ Начать', `bu:${g.id}:start`);
  return { text, opts: { parse_mode: 'HTML', reply_markup: kb } };
}

function gameView(g, st) {
  const s = g.state;
  const name = (id) => esc(g.names.get(id));
  const turn = bura.turn(s);
  let text = `🃏 <b>Бура</b> · козырь ${label(s.trumpCard)} · в колоде ${s.deck.length}\n\n`;
  text += s.order
    .map((id) => {
      const mark = s.out.has(id) ? '🏳' : !st.over && id === turn ? '▶️' : '▫️';
      return `${mark} ${name(id)} — карт ${s.hands[id].length}`;
    })
    .join('\n');

  if (s.lastTrick) {
    const lt = s.lastTrick;
    text += `\n\nПрошлая взятка: ${name(lt.winner)} (${lt.beaten ? `побил(а) ${cardsText(lt.best)}` : `ход ${cardsText(lt.lead)} не побит`})`;
  }
  if (s.table) {
    const t = s.table;
    text += `\n\nНа столе — ход ${name(t.by)}: <b>${cardsText(t.lead)}</b>`;
    for (const a of t.answers) {
      text += `\n${name(a.by)}: ${a.beat ? `побил(а) <b>${cardsText(a.cards)}</b>` : 'не побил(а), карты закрыты'}`;
    }
    text += `\nОтвечать: ${t.lead.length} карт(ы), бить нужно <b>${cardsText(t.best)}</b>`;
  }

  if (st.over) {
    text += `\n\n🏁 <b>${esc(st.text)}</b>\n`;
    text += [...st.scores]
      .sort((a, b) => b.pts - a.pts)
      .map((x) => `${st.winners.includes(x.id) ? '🏆' : x.out ? '🏳' : '▫️'} ${name(x.id)} — ${x.pts}`)
      .join('\n');
    if (st.winners.length > 1) text += '\nНичья между лидерами.';
    return { text, opts: { parse_mode: 'HTML' } };
  }

  text += `\n\nХод: <b>${name(turn)}</b> — ${s.table ? 'ответить' : 'сходить'}`;
  const kb = new InlineKeyboard().text('🃏 Мои карты', `bu:${g.id}:h`).row();
  s.hands[turn].forEach((_, i) => kb.text(`${s.sel.includes(i) ? '✅ ' : ''}Карта ${i + 1}`, `bu:${g.id}:s${i}`));
  kb.row().text(s.table ? '⚔ Ответить' : '▶ Сходить', `bu:${g.id}:p`);
  kb.row().text('🏳 Сдаться', `bu:${g.id}:r`);
  return { text, opts: { parse_mode: 'HTML', reply_markup: kb } };
}

export function registerBura(bot, { isOwner }) {
  bot.command('bura', async (ctx) => {
    if (!isGroupChat(ctx)) return ctx.reply('В буру играют в группе.');
    if (games.has(ctx.chat.id)) return ctx.reply('Партия в буру здесь уже идёт. Остановить: /stopbura');
    const g = { id: rid(), chatId: ctx.chat.id, creator: ctx.from.id, names: new Map([[ctx.from.id, userName(ctx.from)]]) };
    games.set(ctx.chat.id, g);
    const v = lobbyView(g);
    const m = await ctx.reply(v.text, v.opts);
    g.msgId = m.message_id;
  });

  bot.command('stopbura', async (ctx) => {
    const g = games.get(ctx.chat.id);
    if (!g) return ctx.reply('Партии в буру здесь нет.');
    if (ctx.from.id !== g.creator && !isOwner(ctx.from.id)) return ctx.reply('Остановить может тот, кто открыл набор.');
    games.delete(ctx.chat.id);
    await safe(ctx.api.editMessageReplyMarkup(g.chatId, g.msgId, { reply_markup: { inline_keyboard: [] } }));
    await ctx.reply('Партия в буру остановлена.');
  });

  bot.callbackQuery(/^bu:(\w+):(\w+)$/, async (ctx) => {
    const [, gid, action] = ctx.match;
    const g = games.get(ctx.chat?.id);
    if (!g || g.id !== gid) return ctx.answerCallbackQuery({ text: 'Эта партия уже закончилась.' });
    const uid = ctx.from.id;
    const alert = (text) => ctx.answerCallbackQuery({ text, show_alert: true });
    const show = async (v) => safe(ctx.editMessageText(v.text, v.opts));

    if (!g.state) {
      if (action === 'join') {
        if (g.names.has(uid)) return ctx.answerCallbackQuery({ text: 'Вы уже в игре.' });
        if (g.names.size >= MAX_PLAYERS) return alert(`Мест нет: максимум ${MAX_PLAYERS}.`);
        g.names.set(uid, userName(ctx.from));
        await show(lobbyView(g));
        return ctx.answerCallbackQuery({ text: 'Вы в игре!' });
      }
      if (action === 'leave') {
        if (!g.names.delete(uid)) return ctx.answerCallbackQuery({ text: 'Вас нет в списке.' });
        if (!g.names.size) {
          games.delete(g.chatId);
          await safe(ctx.editMessageText('🃏 Набор в буру отменён.'));
        } else {
          await show(lobbyView(g));
        }
        return ctx.answerCallbackQuery({ text: 'Вы вышли.' });
      }
      if (action === 'start') {
        if (uid !== g.creator && !isOwner(uid)) return alert('Начать может тот, кто открыл набор.');
        if (g.names.size < MIN_PLAYERS) return alert(`Нужно минимум ${MIN_PLAYERS} игрока.`);
        g.state = bura.create(shuffle([...g.names.keys()])); // порядок за столом — случайный
        await show(gameView(g, bura.status(g.state)));
        return ctx.answerCallbackQuery({ text: 'Раздаю! Свои карты — кнопкой «Мои карты».' });
      }
      return ctx.answerCallbackQuery({ text: 'Игра ещё не началась.' });
    }

    const s = g.state;
    if (!g.names.has(uid)) return ctx.answerCallbackQuery({ text: 'Вы не участвуете в этой партии.' });
    if (action === 'h') return alert(bura.peek(s, uid));

    if (action === 'r') {
      if (s.out.has(uid)) return ctx.answerCallbackQuery({ text: 'Вы уже сдались.' });
      bura.resign(s, uid);
    } else {
      if (s.out.has(uid)) return ctx.answerCallbackQuery({ text: 'Вы сдались и больше не ходите.' });
      const turn = bura.turn(s);
      if (uid !== turn) return ctx.answerCallbackQuery({ text: `Сейчас ходит ${g.names.get(turn)}.` });
      const res = bura.tap(s, action);
      if (res.alert) return alert(res.alert);
    }
    const st = bura.status(s);
    if (st.over) games.delete(g.chatId);
    await show(gameView(g, st));
    return ctx.answerCallbackQuery();
  });
}
