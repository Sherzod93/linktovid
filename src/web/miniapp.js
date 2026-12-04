// Связка Mini App с ботом: веб-сервер и команды игр. Шахматы, шашки и бура идут только в
// Mini App: /chess, /checkers, /bura и /play в чате их не начинают, а открывают Mini App —
// в личке кнопкой web_app (партия с ботом), в группе — комнатой со ссылкой «Oʻynash».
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

  // в чате с ботом — кнопка web_app (работает только в личке): game — сразу эта игра, иначе меню
  const soloButton = (ctx, game) => {
    const url = game ? `${web.url}${web.url.includes('?') ? '&' : '?'}game=${game}` : web.url;
    const kb = new InlineKeyboard().webApp(game ? `${GAMES[game]} — bot bilan` : '🎮 Oʻyinlar — bot bilan', url);
    return ctx.reply(
      game ? `${GAMES[game]} Telegram oynasida ochiladi:` : 'Shaxmat, shashka va burani Telegram oynasida bot bilan oʻynang:',
      { reply_markup: kb },
    );
  };

  bot.command('play', async (ctx) => {
    if (!isGroupChat(ctx)) return soloButton(ctx);
    const kb = new InlineKeyboard();
    for (const [key, title] of Object.entries(GAMES)) kb.text(title, `pl:${key}`);
    await ctx.reply('Nima oʻynaymiz? Oʻyin Telegram ichida toʻliq taxta bilan ochiladi.', { reply_markup: kb });
  });

  // /chess, /checkers, /bura — в личке кнопка Mini App, в группе сразу комната этой игры.
  // /mafia в группе перехватывает мафия кнопками (mafia.js), сюда доходит только из лички
  for (const game of Object.keys(GAMES)) {
    bot.command(game, async (ctx) => {
      if (!isGroupChat(ctx)) return soloButton(ctx, game);
      const m = await ctx.reply('⏳');
      await openRoom(ctx, game, m.message_id);
    });
  }

  bot.callbackQuery(/^pl:(\w+)$/, async (ctx) => {
    const game = ctx.match[1];
    if (!GAMES[game] || !isGroupChat(ctx)) return ctx.answerCallbackQuery();
    await openRoom(ctx, game, ctx.callbackQuery.message.message_id);
    return ctx.answerCallbackQuery();
  });

  // комната игры в группе: сообщение msgId становится её карточкой со ссылкой «Oʻynash»
  async function openRoom(ctx, game, msgId) {
    const room = createRoom({ game, chatId: ctx.chat.id });
    room.msgId = msgId;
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
      : game === 'mafia'
      ? 'Xona ochiq: «Oʻynash»ni bosganlar (4–20 kishi) oʻyinga qoʻshiladi, xonani ochgan odam oʻyinni boshlaydi (kam boʻlsa — botlar bilan). Rolingizni faqat oʻzingiz koʻrasiz.'
      : 'Xona ochiq: «Oʻynash»ni birinchi bosgan ikki kishi oʻynaydi, qolganlar tomosha qiladi. Bitta oʻyinchi bot bilan ham oʻynashi mumkin.';
    await safe(ctx.api.editMessageText(room.chatId, room.msgId, `<b>${GAMES[game]}</b>\n${how}`, { parse_mode: 'HTML', reply_markup: kb }));
  }

  return server;
}
