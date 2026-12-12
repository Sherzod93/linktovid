// Загрузка прошлых сообщений группы из выгрузки Telegram Desktop (Export chat history → HTML)
// в переписку бота для /ai — Telegram не отдаёт ботам историю, выгрузка — единственный путь.
//
//   npm run import-history -- <папка выгрузки или messages.html> [ID группы]
//
// Бот держит переписку в памяти и перезаписывает data/history.json — остановите его перед
// загрузкой (pm2 stop linktovid) и запустите после. Правила те же, что у живой записи:
// команды и сообщения длиннее historyMaxRows не берутся, старше historyDays — тоже.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from './downloader.js';
import { ChatHistory } from './history.js';
import { addedChatIds } from './access.js';

const MEDIA = {
  media_photo: 'photo',
  media_video: 'video',
  media_voice_message: 'voice',
  media_round_video: 'video_note',
  media_video_file: 'video',
  media_file: 'document',
  media_audio_file: 'document',
  media_location: 'location',
  media_contact: 'contact',
};

const decode = (s) =>
  s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();

const nameIn = (html) => {
  const m = html.match(/<div class="from_name">\s*([\s\S]*?)\s*<\/div>/);
  return m ? decode(m[1].replace(/<span class="date[\s\S]*?<\/span>/, '')) : null;
};

/** Разбирает messages.html выгрузки в сообщения вида Bot API (только то, что нужно переписке). */
export function parseExportHtml(html, chatId, { skipFrom = [] } = {}) {
  const out = [];
  const names = new Map(); // id сообщения → автор, для «кому ответил»
  let lastFrom = null; // «joined» — подряд от того же автора, имени в блоке нет
  for (const block of html.split(/<div class="message /).slice(1)) {
    if (block.startsWith('service')) continue;
    const id = Number(block.match(/^[^>]*id="message(\d+)"/)?.[1]);
    const d = block.match(/title="(\d\d)\.(\d\d)\.(\d{4}) (\d\d):(\d\d):(\d\d) GMT([+-]\d\d):(\d\d)"/);
    if (!id || !d) continue;
    const [, dd, mm, yyyy, hh, mi, ss, tzh, tzm] = d;
    const date = Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}${tzh}:${tzm}`) / 1000;

    const fwdAt = block.indexOf('class="forwarded body"');
    const own = fwdAt >= 0 ? block.slice(0, fwdAt) : block;
    const from = nameIn(own) ?? lastFrom ?? '?';
    lastFrom = from;
    names.set(id, from);
    // сообщения бота (видео, подсказки, старые ответы ИИ) в переписку не берём — сбивают модель
    if (skipFrom.includes(from)) continue;

    const msg = { message_id: id, date, chat: { id: chatId }, from: { first_name: from } };
    if (fwdAt >= 0) {
      const fwd = nameIn(block.slice(fwdAt));
      if (fwd) msg.forward_origin = { type: 'hidden_user', sender_user_name: fwd };
    }
    const reply = block.match(/class="reply_to details">[\s\S]*?GoToMessage\((\d+)\)/);
    // ответ на сообщение вне выгрузки — автора не знаем, «кому ответил» не пишем
    if (reply && names.has(Number(reply[1]))) msg.reply_to_message = { from: { first_name: names.get(Number(reply[1])) } };

    const text = block.match(/<div class="text">\s*([\s\S]*?)\s*<\/div>/);
    if (text) msg.text = decode(text[1]);

    const media = block.match(/class="media clearfix pull_left (media_\w+)"/);
    if (media && MEDIA[media[1]]) msg[MEDIA[media[1]]] = media[1] === 'media_location' ? { latitude: '?', longitude: '?' } : {};
    if (/class="sticker"/.test(block)) msg.sticker = {};

    const poll = block.match(/<div class="media_poll">([\s\S]*?)<div class="total/);
    if (poll) {
      const options = [...poll[1].matchAll(/<div class="answer">\s*-\s*([\s\S]*?)\s*<\/div>/g)].map(([, a]) => ({
        text: decode(a.replace(/<span class="details">[\s\S]*?<\/span>/, '')),
        voter_count: Number(a.match(/(\d+) votes?/)?.[1] ?? 0),
      }));
      msg.poll = {
        question: decode(poll[1].match(/<div class="question bold">([\s\S]*?)<\/div>/)?.[1] ?? ''),
        options,
        total_voter_count: Number(block.match(/<div class="total details[^"]*">\s*(\d+) votes?/)?.[1] ?? 0),
        is_closed: /Final results|closed/i.test(poll[1]),
        is_anonymous: /Anonymous poll/i.test(poll[1]),
      };
    }
    out.push(msg);
  }
  return out;
}

// запуск как команды
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [src, chatArg] = process.argv.slice(2);
  if (!src) {
    console.error('Использование: npm run import-history -- <папка выгрузки или messages.html> [ID группы]');
    process.exit(1);
  }
  // без ID — первая группа бота: из config.json, иначе из data/chats.json
  const chatId = Number(chatArg ?? config.allowedChatIds?.[0] ?? (await addedChatIds(new URL('../data/chats.json', import.meta.url)))[0]);
  const stat = await fs.stat(src);
  const files = stat.isDirectory()
    ? (await fs.readdir(src)).filter((f) => /^messages\d*\.html$/.test(f)).sort((a, b) => a.length - b.length || a.localeCompare(b)).map((f) => path.join(src, f))
    : [src];

  const file = fileURLToPath(new URL('../data/history.json', import.meta.url));
  await fs.mkdir(path.dirname(file), { recursive: true });
  const history = new ChatHistory({
    file,
    days: config.ai?.historyDays,
    maxChars: config.ai?.historyMaxChars,
    maxRows: config.ai?.historyMaxRows,
  });
  await history.load();
  // имя бота в выгрузке — его сообщения пропускаем (токен берётся из .env: --env-file=.env)
  const token = process.env.BOT_TOKEN;
  const me = token ? await fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json(), () => null) : null;
  const skipFrom = me?.result ? [me.result.first_name] : [];
  if (!skipFrom.length) console.warn('BOT_TOKEN не задан — сообщения бота из выгрузки тоже попадут в переписку.');

  const before = history.chats[chatId]?.length ?? 0;
  let read = 0;
  for (const f of files) {
    const msgs = parseExportHtml(await fs.readFile(f, 'utf8'), chatId, { skipFrom });
    read += msgs.length;
    for (const m of msgs) history.record(m);
  }
  history.sort(chatId);
  clearTimeout(history.saveTimer);
  await history.save();
  const after = history.chats[chatId]?.length ?? 0;
  console.log(`Файлов: ${files.length}, сообщений в выгрузке: ${read}, в переписке группы ${chatId}: было ${before}, стало ${after}.`);
  console.log('Не взяты: команды, длиннее historyMaxRows строк, старше historyDays дней, пустые.');
}
