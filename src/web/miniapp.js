// Связка Mini App с ботом: веб-сервер и команда /play в группе.
import { InlineKeyboard } from 'grammy';
import { createWebServer } from './server.js';
import { createRoom, GAMES } from './rooms.js';
import { esc, safe, isGroupChat } from '../games/util.js';

const MEMBER = new Set(['creator', 'administrator', 'member', 'restricted']);

export function startMiniApp(bot, { config, isOwner }) {
  const web = config.web;
  const server = createWebServer({
    botToken: bot.token,
    isOwner,
    checkMember: async (chatId, userId) => MEMBER.has((await bot.api.getChatMember(chatId, userId)).status),
  });
  server.listen(web.port, web.host, () => console.log(`Mini App: http://${web.host}:${web.port} → ${web.url}`));

  // miniAppShortName = null — главное Mini App бота (BotFather → Bot Settings → Configure Mini App),
  // иначе — приложение, заведённое через /newapp с этим коротким именем
  const link = (room) =>
    web.miniAppShortName
      ? `https://t.me/${bot.botInfo.username}/${web.miniAppShortName}?startapp=${room.id}`
      : `https://t.me/${bot.botInfo.username}?startapp=${room.id}`;

  bot.command('play', async (ctx) => {
    if (!isGroupChat(ctx)) return ctx.reply('Комнату игры создают в группе.');
    const kb = new InlineKeyboard();
    for (const [key, title] of Object.entries(GAMES)) kb.text(title, `pl:${key}`);
    await ctx.reply('Во что играем? Игра откроется в Telegram с нормальной доской.', { reply_markup: kb });
  });

  bot.callbackQuery(/^pl:(\w+)$/, async (ctx) => {
    const game = ctx.match[1];
    if (!GAMES[game] || !isGroupChat(ctx)) return ctx.answerCallbackQuery();
    const room = createRoom({ game, chatId: ctx.chat.id });
    room.msgId = ctx.callbackQuery.message.message_id;
    const kb = new InlineKeyboard().url('▶️ Играть', link(room));
    room.onChange = (r, event) => {
      if (event !== 'start' && event !== 'end') return;
      const [w, b] = [r.names.get(r.colors.w), r.names.get(r.colors.b)];
      let text = `<b>${GAMES[r.game]}</b>\n⚪ ${esc(w)} — ⚫ ${esc(b)}\n`;
      if (event === 'start') text += 'Партия идёт — смотреть можно по той же ссылке.';
      else text += `🏁 ${esc(r.over.text)}` + (r.over.winner ? ` Победа: ${esc(r.names.get(r.colors[r.over.winner]))}.` : '');
      safe(ctx.api.editMessageText(r.chatId, r.msgId, text, { parse_mode: 'HTML', reply_markup: kb }));
    };
    await safe(ctx.editMessageText(
      `<b>${GAMES[game]}</b>\nКомната открыта: первые двое, кто нажмёт «Играть», — игроки, остальные смотрят.`,
      { parse_mode: 'HTML', reply_markup: kb },
    ));
    return ctx.answerCallbackQuery();
  });

  return server;
}
