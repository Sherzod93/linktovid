// Связка Mini App с ботом: веб-сервер и команда /play в группе.
import { InlineKeyboard } from 'grammy';
import { createWebServer } from './server.js';
import { createRoom, GAMES, summary } from './rooms.js';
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
    if (!isGroupChat(ctx)) {
      // в чате с ботом — Mini App сразу с партией против бота (кнопка web_app работает только в личке)
      const kb = new InlineKeyboard().webApp('🎮 Oʻyinlar — bot bilan', web.url);
      return ctx.reply('Shaxmat, shashka va burani Telegram oynasida bot bilan oʻynang:', { reply_markup: kb });
    }
    const kb = new InlineKeyboard();
    for (const [key, title] of Object.entries(GAMES)) kb.text(title, `pl:${key}`);
    await ctx.reply('Nima oʻynaymiz? Oʻyin Telegram ichida toʻliq taxta bilan ochiladi.', { reply_markup: kb });
  });

  bot.callbackQuery(/^pl:(\w+)$/, async (ctx) => {
    const game = ctx.match[1];
    if (!GAMES[game] || !isGroupChat(ctx)) return ctx.answerCallbackQuery();
    const room = createRoom({ game, chatId: ctx.chat.id });
    room.msgId = ctx.callbackQuery.message.message_id;
    const kb = new InlineKeyboard().url('▶️ Oʻynash', link(room));
    room.onChange = (r, event) => {
      if (event !== 'start' && event !== 'end') return;
      const sm = summary(r);
      let text = `<b>${GAMES[r.game]}</b>\n${esc(sm.players)}\n`;
      if (event === 'start') text += 'Oʻyin ketyapti — shu havola orqali tomosha qilish mumkin.';
      else text += `🏁 ${esc(sm.result)}`;
      safe(ctx.api.editMessageText(r.chatId, r.msgId, text, { parse_mode: 'HTML', reply_markup: kb }));
    };
    const how = game === 'bura'
      ? 'Xona ochiq: «Oʻynash»ni bosganlar (2–6 kishi) oʻyinga qoʻshiladi, xonani ochgan odam botlarni qoʻshib, oʻyinni boshlaydi.'
      : 'Xona ochiq: «Oʻynash»ni birinchi bosgan ikki kishi oʻynaydi, qolganlar tomosha qiladi. Bitta oʻyinchi bot bilan ham oʻynashi mumkin.';
    await safe(ctx.editMessageText(
      `<b>${GAMES[game]}</b>\n${how}`,
      { parse_mode: 'HTML', reply_markup: kb },
    ));
    return ctx.answerCallbackQuery();
  });

  return server;
}
