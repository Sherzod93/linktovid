import 'dotenv/config';
import { Bot, InputFile, GrammyError } from 'grammy';
import { config, findLink, download, cleanup, cleanupAll } from './downloader.js';

// видео на диске не храним: каждое удаляется сразу после отправки,
// а остатки от аварийного завершения — при старте
await cleanupAll();

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('Нет BOT_TOKEN: скопируйте .env.example в .env и вставьте токен от @BotFather.');
  process.exit(1);
}

const bot = new Bot(token);
const busy = new Set(); // одна загрузка на пользователя одновременно

const isGroup = (ctx) => ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';

bot.use(async (ctx, next) => {
  const allowed = config.allowedUserIds;
  if (allowed.length && !allowed.includes(ctx.from?.id)) {
    // в группе молчим, чтобы не засорять чат
    return isGroup(ctx) ? undefined : ctx.reply('Бот закрытый. Ваш ID: ' + ctx.from?.id);
  }
  return next();
});

const HELP =
  'Пришлите ссылку на видео — верну файл.\n\n' +
  'Поддерживается:\n' +
  '• YouTube — видео, Shorts\n' +
  '• Instagram — Reels, посты (в т.ч. карусели)\n\n' +
  `Лимит Telegram для ботов — ${config.maxFileMb} МБ на файл, качество до ${config.maxHeight}p.`;

bot.command(['start', 'help'], (ctx) => ctx.reply(HELP));

bot.on('message:text', async (ctx) => {
  const link = findLink(ctx.message.text);
  if (!link) {
    // в группе обычная переписка — не наше дело
    return isGroup(ctx) ? undefined : ctx.reply('Не вижу ссылки на YouTube или Instagram. /help');
  }

  console.log(`${new Date().toISOString()} ${ctx.chat.type} ${ctx.chat.id} ${link.source} ${link.url}`);

  // всё отвечаем ответом на сообщение со ссылкой — в группе видно, к чему видео
  const replyTo = { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } };

  const uid = ctx.from.id;
  if (busy.has(uid)) return ctx.reply('Подождите, предыдущее видео ещё качается.', replyTo);
  busy.add(uid);

  const status = await ctx.reply('⏳ Скачиваю…', replyTo);
  await ctx.replyWithChatAction('upload_video').catch(() => {});

  let result;
  try {
    result = await download(link);
    const me = ctx.me.username;
    const caption = `Video by <a href="https://t.me/${me}">@${me}</a>`;
    let sent = 0;
    for (const f of result.files) {
      if (f.sizeMb > config.maxFileMb) continue;
      const file = new InputFile(f.path);
      const extra = sent === 0 ? { ...replyTo, caption, parse_mode: 'HTML' } : { ...replyTo };
      if (f.kind === 'video') {
        await ctx.replyWithVideo(file, { ...extra, supports_streaming: true });
      } else {
        await ctx.replyWithPhoto(file, extra);
      }
      sent++;
    }
    if (!sent) throw new Error(`Файл больше ${config.maxFileMb} МБ — Telegram не даст его отправить.`);
    await ctx.api.deleteMessage(ctx.chat.id, status.message_id).catch(() => {});
  } catch (err) {
    const msg = err instanceof GrammyError ? `Telegram отказал: ${err.description}` : err.message;
    console.error(new Date().toISOString(), link.url, msg);
    await ctx.api.editMessageText(ctx.chat.id, status.message_id, '❌ ' + msg).catch(() => ctx.reply('❌ ' + msg, replyTo));
  } finally {
    busy.delete(uid);
    if (result) await cleanup(result.dir);
  }
});

bot.catch((err) => console.error('Ошибка бота:', err.error));

await bot.api.setMyCommands([{ command: 'help', description: 'Что умеет бот' }]);
console.log('Бот запущен. Ctrl+C — остановить.');
bot.start({ drop_pending_updates: true });

for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => bot.stop());
