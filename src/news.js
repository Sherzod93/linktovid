// Утренние новости: раз в день (в 9:00 по Ташкенту) одно сообщение в группы — коллаж из
// маленьких картинок и пронумерованные заголовки по темам со ссылками на источник.
// Шлёт не бот, а cron (src/send-news.js): каждый час — сбор RSS узбекских сайтов (в лентах по
// 15–30 последних, без накопления вечерние новости к утру бы вытеснялись), утром — выпуск.
// Отбирает новости и пишет заголовки по-узбекски Gemini. Настройки — news в config.json,
// хранилище — data/news.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import { InputFile } from 'grammy';
import { askAi } from './ai.js';

const UA = 'linktovid-telegram-bot/1.0';
const TZ_MS = 5 * 3600 * 1000; // Ташкент, UTC+5, без летнего времени
const CAPTION_MAX = 1024; // подпись к фото у ботов — 1024 знака после разбора разметки

export const TOPICS = [
  { key: 'drivers', icon: '🚗', title: 'Haydovchilar uchun' },
  { key: 'celebrities', icon: '⭐', title: 'Mashhurlar' },
  { key: 'football', icon: '⚽', title: 'Futbol' },
  { key: 'sport', icon: '🥊', title: 'Shaxmat, boks, MMA' },
  { key: 'energy', icon: '⛽', title: 'Yoqilgʻi va energiya' },
];

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

// --- RSS -------------------------------------------------------------------------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…' };
const decode = (s) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m,
  );
const unCdata = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const plain = (s) => decode(unCdata(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
}

function itemImage(xml) {
  for (const re of [
    /<enclosure\b[^>]*\burl=["']([^"']+)["'][^>]*>/i,
    /<media:content\b[^>]*\burl=["']([^"']+)["'][^>]*>/i,
    /<media:thumbnail\b[^>]*\burl=["']([^"']+)["'][^>]*>/i,
  ]) {
    const m = xml.match(re);
    if (m && !/type=["'](?:video|audio)/i.test(m[0])) return decode(m[1]);
  }
  const img = decode(unCdata(xml)).match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  return img ? decode(img[1]) : null;
}

/** Разбирает RSS 2.0: [{ source, title, link, date (мс), image, text }]. Без даты и ссылки — пропуск. */
export function parseRss(xml, source) {
  const out = [];
  for (const [item] of String(xml).matchAll(/<item\b[\s\S]*?<\/item>/gi)) {
    const title = plain(tag(item, 'title'));
    const link = plain(tag(item, 'link')) || plain(tag(item, 'guid'));
    const date = Date.parse(plain(tag(item, 'pubDate')) || plain(tag(item, 'dc:date')));
    if (!title || !/^https?:\/\//.test(link) || !Number.isFinite(date)) continue;
    const text = plain(tag(item, 'description') || tag(item, 'content:encoded')).slice(0, 300);
    out.push({ source, title: title.slice(0, 300), link, date, image: itemImage(item), text });
  }
  return out;
}

// --- Хранилище -------------------------------------------------------------------------

export class NewsStore {
  constructor({ file, keepHours = 48 } = {}) {
    this.file = file;
    this.keepHours = keepHours;
    this.items = [];
    this.sentDate = null; // день по Ташкенту, за который утренняя рассылка уже ушла
  }

  async load() {
    const data = await fs.readFile(this.file, 'utf8').then(JSON.parse, () => null);
    this.items = data?.items ?? [];
    this.sentDate = data?.sentDate ?? null;
  }

  async save() {
    if (!this.file) return;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify({ sentDate: this.sentDate, items: this.items }));
  }

  /** Добавляет новые (по ссылке), убирает старше keepHours. Возвращает, сколько новых. */
  add(items, now = Date.now()) {
    const known = new Set(this.items.map((i) => i.link));
    let added = 0;
    for (const i of items) {
      if (known.has(i.link) || i.date > now + 3600e3) continue;
      known.add(i.link);
      this.items.push(i);
      added++;
    }
    const from = now - this.keepHours * 3600e3;
    this.items = this.items.filter((i) => i.date >= from).sort((a, b) => b.date - a.date);
    return added;
  }

  since(from) {
    return this.items.filter((i) => i.date >= from);
  }
}

/** Скачивает все ленты; упавшая лента не мешает остальным. */
export async function fetchFeeds(feeds, { fetchFn = fetch, log = console.error } = {}) {
  const lists = await Promise.all(
    feeds.map(async ({ name, url }) => {
      try {
        const res = await fetchFn(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return parseRss(await res.text(), name);
      } catch (e) {
        log(new Date().toISOString(), `новости: лента ${name} — ${e.message}`);
        return [];
      }
    }),
  );
  return lists.flat();
}

// --- Отбор через Gemini ----------------------------------------------------------------

export const NEWS_SYSTEM =
  'Sen Oʻzbekiston yangiliklari muharririsan. Senga soʻnggi bir kunlik yangiliklar roʻyxati beriladi ' +
  '(id, sayt, sarlavha, qisqa matn; matn oʻzbek, rus, ingliz tilida yoki kirill yozuvida boʻlishi mumkin). ' +
  'Quyidagi mavzularga aniq mos keladigan eng muhim yangiliklarni tanla:\n' +
  '- drivers: haydovchilar — yoʻl harakati qoidalari, jarimalar, yangi qonun va qarorlarda haydovchilarning ' +
  'majburiyati va javobgarligi, avtomobil, haydovchilik guvohnomasi, YHXX;\n' +
  '- celebrities: faqat oʻzbekistonlik sanʼat va shou-biznes vakillari — xonandalar, aktyorlar, sanʼatkorlar, ' +
  'mashhur blogerlar. Chet elliklar (Ronaldu, Gollivud yulduzlari, boshqa davlatlar rahbarlari, masalan Ramzan ' +
  'Qodirov), siyosatchilar va amaldorlar bu mavzuga kirmaydi;\n' +
  '- football: Yevropaning eng mashhur futbol klublari — Angliya klublari, ayniqsa Manchester Siti ' +
  '(Manchester Siti haqida yangilik boʻlsa — albatta ol), Real Madrid, Barselona, PSJ, Bavariya va shunga oʻxshash; ' +
  'Chempionlar ligasi, Angliya Premer-ligasi va boshqa mashhur turnirlar: transferlar, oʻyin natijalari, ' +
  'murabbiylar. Oʻzbekiston futboli va mahalliy klublar (Navbahor, Paxtakor, Oʻzbekiston kubogi va hokazo) — ' +
  'bu mavzuga kirmaydi, olma;\n' +
  '- sport: shaxmat, boks, MMA va UFC — dunyo yangiliklari (UFC turnirlari, jang natijalari, chempionlar) ' +
  'va oʻzbekistonlik sportchilar;\n' +
  '- energy: faqat benzin, dizel, metan, propan narxlari, tabiiy gaz va elektr energiyasi narxi, tariflari, ' +
  'limitlari va taʼminoti (oʻchirishlar), yoqilgʻiga aksiz. Davlat budjeti, umumiy soliqlar, ekologiya va ' +
  'boshqa loyihalar bu mavzuga kirmaydi.\n' +
  'Mavzuga mos boʻlmagan yangilikni olma, sonni toʻldirish uchun ham. Bir voqea bir necha saytda boʻlsa — bittasini ol. ' +
  'Turli saytlardan tanla: bitta saytdan 2 tadan koʻp olma. ' +
  'Har biriga oʻzbek tilida, lotin yozuvida bitta qisqa gap yoz (headline): asosiy fakt, raqam boʻlsa — raqam bilan ' +
  '(masalan narx), 90 belgigacha, qoʻshtirnoqsiz, oxirida nuqtasiz. Faqat sarlavha va matnda yozilgan faktni ayt: ' +
  'hisob, natija, raqam yoki ism matnda boʻlmasa — oʻzingdan qoʻshma, taxmin qilma.';

export const NEWS_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          topic: { type: 'string', enum: TOPICS.map((t) => t.key) },
          headline: { type: 'string' },
        },
        required: ['id', 'topic', 'headline'],
      },
    },
  },
  required: ['items'],
};

/** Текст для модели: пронумерованные новости. */
export function newsPrompt(items, { maxItems = 8, maxPerTopic = 3, maxPerSource = 2 } = {}) {
  const lines = items.map((i, n) => `[${n}] (${i.source}) ${i.title}${i.text ? ` — ${i.text.slice(0, 150)}` : ''}`);
  return `Har mavzudan ${maxPerTopic} tagacha, jami ${maxItems} tagacha, bitta saytdan ${maxPerSource} tagacha yangilik tanla.\n\n${lines.join('\n')}`;
}

/**
 * Ответ модели → выбранные новости по порядку тем: [{ ...item, topic, headline }]. Мусор отбрасывается;
 * сверх maxPerTopic на тему и maxPerSource с одного сайта — тоже (модель лимиты иногда не держит).
 */
export function parsePicked(text, items, { maxItems = 8, maxPerTopic = 3, maxPerSource = 2 } = {}) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    return [];
  }
  const seen = new Set();
  const perTopic = {};
  const perSource = {};
  const picked = [];
  for (const p of Array.isArray(data?.items) ? data.items : []) {
    const item = items[p?.id];
    const headline = String(p?.headline ?? '').replace(/\s+/g, ' ').trim().replace(/[.。]$/, '').slice(0, 140);
    if (!item || !headline || seen.has(p.id) || !TOPICS.some((t) => t.key === p.topic)) continue;
    if ((perTopic[p.topic] ?? 0) >= maxPerTopic || (perSource[item.source] ?? 0) >= maxPerSource) continue;
    perTopic[p.topic] = (perTopic[p.topic] ?? 0) + 1;
    perSource[item.source] = (perSource[item.source] ?? 0) + 1;
    seen.add(p.id);
    picked.push({ ...item, topic: p.topic, headline });
  }
  const order = TOPICS.map((t) => t.key);
  return picked.sort((a, b) => order.indexOf(a.topic) - order.indexOf(b.topic)).slice(0, maxItems);
}

// --- Сообщение -------------------------------------------------------------------------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const visible = (html) => decode(html.replace(/<[^>]+>/g, '')).length;

export function uzDate(now = Date.now()) {
  const d = new Date(now + TZ_MS);
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}`;
}

/**
 * Подпись: заголовок дня, темы с пронумерованными новостями-ссылками. Не влезает в 1024 знака —
 * отбрасываются последние новости самой большой темы. Возвращает { html, items } (items — вошедшие).
 */
export function buildCaption(picked, { now = Date.now(), limit = CAPTION_MAX } = {}) {
  let items = [...picked];
  for (;;) {
    const lines = [`📰 <b>${uzDate(now)} yangiliklari</b>`];
    let n = 0;
    for (const t of TOPICS) {
      const list = items.filter((i) => i.topic === t.key);
      if (!list.length) continue;
      lines.push('', `${t.icon} <b>${t.title}</b>`);
      for (const i of list) lines.push(`${++n}. <a href="${esc(i.link)}">${esc(i.headline)}</a>`);
    }
    const html = lines.join('\n');
    if (visible(html) <= limit || items.length <= 1) return { html, items };
    const counts = {};
    for (const i of items) counts[i.topic] = (counts[i.topic] ?? 0) + 1;
    const big = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    const last = items.map((i) => i.topic).lastIndexOf(big);
    items = items.filter((_, k) => k !== last);
  }
}

// --- Картинки --------------------------------------------------------------------------

/** Картинка статьи из og:image, если в ленте её не было. */
export async function pageImage(url, { fetchFn = fetch } = {}) {
  const res = await fetchFn(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const html = (await res.text()).slice(0, 300000);
  const m =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  return m ? new URL(decode(m[1]), url).href : null;
}

async function downloadImage(url, file, { fetchFn = fetch } = {}) {
  const res = await fetchFn(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 500 || buf.length > 10e6) throw new Error(`размер ${buf.length}`);
  await fs.writeFile(file, buf);
}

// Номера на плитках рисует фильтр ass (libass), как номера телефонов в phone.js: drawtext нет
// в статической сборке ffmpeg под Linux. Шрифт — по имени семейства, libass ищет его сам.
const FONT = process.platform === 'win32' ? 'Arial' : 'DejaVu Sans';

function run(cmd, args, timeoutMs, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', reject);
    p.on('close', (code) => {
      clearTimeout(t);
      code === 0 ? resolve() : reject(new Error(`ffmpeg: ${err.trim().slice(0, 300) || `код ${code}`}`));
    });
  });
}

export function gridColumns(n) {
  return n <= 3 ? n : n === 4 ? 2 : 3;
}

/** Субтитры ASS с номерами в левом верхнем углу каждой плитки. */
export function numbersAss(tiles, { cols, tileW, tileH }) {
  const rows = Math.ceil(tiles.length / cols);
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${cols * tileW}`,
    `PlayResY: ${rows * tileH}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // BorderStyle 3 — плашка цвета OutlineColour; &H55 — ~65% непрозрачности; Alignment 7 — левый верх
    `Style: Num,${FONT},34,&H00FFFFFF,&H00FFFFFF,&H55000000,&H55000000,-1,0,0,0,100,100,0,0,3,8,0,7,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...tiles.map((t, k) => `Dialogue: 0,0:00:00.00,0:00:10.00,Num,,0,0,0,,{\\pos(${(k % cols) * tileW + 18},${Math.floor(k / cols) * tileH + 14})}${t.number}`),
    '',
  ].join('\n');
}

/**
 * Коллаж: картинки новостей плитками 320×200 с номером новости в углу. tiles — [{ file, number }].
 * ffmpeg запускается в папке коллажа и получает имя файла субтитров без пути — так не нужно
 * экранировать «C:» и «\» в описании фильтра. Возвращает путь к JPEG.
 */
export async function makeCollage(tiles, outFile, { tileW = 320, tileH = 200 } = {}) {
  const cols = gridColumns(tiles.length);
  const dir = path.dirname(outFile);
  const assName = `numbers-${path.parse(outFile).name}.ass`;
  await fs.writeFile(path.join(dir, assName), numbersAss(tiles, { cols, tileW, tileH }), 'utf8');
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  for (const t of tiles) args.push('-i', t.file);
  const parts = tiles.map(
    (t, k) => `[${k}:v]scale=${tileW}:${tileH}:force_original_aspect_ratio=increase,crop=${tileW}:${tileH},setsar=1,format=yuv420p[v${k}]`,
  );
  const stack =
    tiles.length === 1
      ? '[v0]null'
      : `${tiles.map((_, k) => `[v${k}]`).join('')}xstack=inputs=${tiles.length}:layout=${tiles.map((_, k) => `${(k % cols) * tileW}_${Math.floor(k / cols) * tileH}`).join('|')}:fill=white`;
  args.push('-filter_complex', `${parts.join(';')};${stack},ass=${assName}`, '-frames:v', '1', '-q:v', '3', outFile);
  try {
    await run(ffmpegPath, args, 60000, dir);
  } finally {
    await fs.rm(path.join(dir, assName), { force: true });
  }
  return outFile;
}

// --- Сборка и отправка ----------------------------------------------------------------

/**
 * Новости для модели: с каждого сайта не больше perSource свежих — иначе английские ленты по 60
 * новостей в день вытеснили бы узбекские; всего не больше total.
 */
export function balanced(items, { perSource = 60, total = 600 } = {}) {
  const count = {};
  return items.filter((i) => (count[i.source] = (count[i.source] ?? 0) + 1) <= perSource).slice(0, total);
}

/**
 * Собирает утренний выпуск: свежие новости за windowHours → Gemini → подпись и коллаж.
 * ask(prompt) — вызов модели, возвращает текст JSON. Возвращает { html, items, collage|null, dir } или null.
 */
export async function buildDigest(store, { ask, windowHours = 24, maxItems = 8, maxPerTopic = 3, maxPerSource = 2, now = Date.now(), fetchFn = fetch, log = console.error } = {}) {
  const fresh = balanced(store.since(now - windowHours * 3600e3));
  if (!fresh.length) return null;
  const picked = parsePicked(await ask(newsPrompt(fresh, { maxItems, maxPerTopic, maxPerSource })), fresh, { maxItems, maxPerTopic, maxPerSource });
  // ответ был, но годных новостей нет (чужие id, неизвестные темы) — это сбой, а не «новостей нет»:
  // день не отмечается, cron спросит ещё раз
  if (!picked.length) throw new Error('модель не выбрала ни одной годной новости');
  const { html, items } = buildCaption(picked, { now });

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'news-'));
  const tiles = [];
  for (const [k, item] of items.entries()) {
    try {
      const url = item.image ?? (await pageImage(item.link, { fetchFn }));
      if (!url) continue;
      const file = path.join(dir, `img${k}`);
      await downloadImage(url, file, { fetchFn });
      tiles.push({ file, number: k + 1 });
    } catch (e) {
      log(new Date().toISOString(), `новости: картинка ${item.link} — ${e.message}`);
    }
  }
  let collage = null;
  if (tiles.length) {
    const out = path.join(dir, 'collage.jpg');
    collage = await makeCollage(tiles, out).catch(async (e) => {
      // битая картинка роняет весь коллаж — собираем из тех, что ffmpeg читает
      log(new Date().toISOString(), `новости: коллаж — ${e.message}`);
      const ok = await usableTiles(tiles, dir);
      return ok.length ? makeCollage(ok, out).catch(() => null) : null;
    });
  }
  return { html, items, collage, dir };
}

// проверяет каждую картинку по отдельности, оставляет те, что ffmpeg читает
async function usableTiles(tiles, dir) {
  const ok = [];
  for (const t of tiles) {
    try {
      await makeCollage([t], path.join(dir, 'probe.jpg'));
      ok.push(t);
    } catch {}
  }
  return ok;
}

/** Отправляет выпуск: фото-коллаж с подписью; без картинок — текстом. */
export async function sendDigest(api, chatId, digest) {
  if (digest.collage) {
    return api.sendPhoto(chatId, new InputFile(digest.collage), { caption: digest.html, parse_mode: 'HTML' });
  }
  return api.sendMessage(chatId, digest.html, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
}

/** «Сейчас по Ташкенту»: день YYYY-MM-DD и час. */
export function tashkentNow(now = Date.now()) {
  const d = new Date(now + TZ_MS);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
}

/**
 * Почему выпуск сейчас не слать (строка) или null — слать. onlyHour — только в этот час по Ташкенту
 * (cron запускает по времени сервера, а у него переход на летнее время); раз в день — по sentDate.
 */
export function skipReason(store, { onlyHour = null, force = false, now = Date.now() } = {}) {
  if (force) return null;
  const { day, hour } = tashkentNow(now);
  if (onlyHour !== null && hour !== onlyHour) return `в Ташкенте ${hour}-й час, а не ${onlyHour}-й`;
  if (store.sentDate === day) return 'сегодня уже отправлено';
  return null;
}

/** Читает ленты и дописывает новое в хранилище. */
export async function collectNews(store, feeds, { fetchFn = fetch, log = console.error } = {}) {
  const added = store.add(await fetchFeeds(feeds, { fetchFn, log }));
  await store.save();
  return added;
}

/**
 * Собирает выпуск и шлёт в chatIds. Возвращает { digest|null, sent: [id], failed: [id] }.
 * ask(prompt) — вызов модели, текст JSON.
 */
export async function publishNews(store, { api, cfg, chatIds, ask, log = console.error }) {
  await collectNews(store, cfg.feeds, { log });
  const digest = await buildDigest(store, { ask, windowHours: cfg.windowHours, maxItems: cfg.maxItems, maxPerTopic: cfg.maxPerTopic, maxPerSource: cfg.maxPerSource, log });
  const sent = [];
  const failed = [];
  if (!digest) return { digest, sent, failed };
  try {
    for (const id of chatIds) {
      try {
        await sendDigest(api, id, digest);
        sent.push(id);
      } catch (e) {
        failed.push(id);
        log(new Date().toISOString(), `новости: отправка в ${id} — ${e.message}`);
      }
    }
  } finally {
    await fs.rm(digest.dir, { recursive: true, force: true });
  }
  return { digest, sent, failed };
}

/**
 * Вызов модели для отбора: модели по очереди, ответ — JSON по NEWS_SCHEMA. Модель упала, ответила
 * не JSON или пустым списком — спрашиваем следующую; не ответила ни одна — ошибка (cron повторит).
 */
export function newsAsk(config, apiKey, { log = console.error } = {}) {
  const models = config.news.models ?? config.ai?.models ?? [];
  return async (prompt) => {
    let last = 'моделей нет';
    for (const m of models) {
      try {
        const { text } = await askAi(prompt, { apiKey, models: [m], maxOutputTokens: 4096, timeoutSec: config.news.timeoutSec ?? 90, system: NEWS_SYSTEM, json: NEWS_SCHEMA });
        const n = JSON.parse(text)?.items?.length ?? 0;
        if (n) {
          console.log(`${new Date().toISOString()} новости: отобрала ${m}, ${n} шт.`);
          return text;
        }
        last = `${m}: пустой список`;
      } catch (e) {
        last = `${m}: ${e.message}`;
      }
      log(new Date().toISOString(), `новости: ${last}`);
    }
    throw new Error(`отбор не удался — ${last}`);
  };
}
