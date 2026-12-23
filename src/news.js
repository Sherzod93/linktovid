// Утренние новости: раз в день (в 11:00 по Ташкенту, cron) одно сообщение в группы — справка
// (праздники, погода, курсы, намаз) и пронумерованные заголовки по темам со ссылками на источник.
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
import { formatDates } from './holidays.js';

const UA = 'linktovid-telegram-bot/1.0';
const TZ_MS = 5 * 3600 * 1000; // Ташкент, UTC+5, без летнего времени
const CAPTION_MAX = 1024; // подпись к фото у ботов — 1024 знака после разбора разметки
const TEXT_MAX = 4096; // обычное сообщение

export const TOPICS = [
  { key: 'drivers', icon: '🚗', title: 'Haydovchilar uchun' },
  // тема «Mashhurlar» (знаменитости) убрана совсем — владелец, 23.12.2026: «этот блок и категория не нужны»
  { key: 'football', icon: '⚽', title: 'Futbol' },
  { key: 'sport', icon: '🥊', title: 'Boshqa sport turlari (MMA, shaxmat, boks va b.)' },
  { key: 'energy', icon: '💡', title: 'Yoqilgʻi va kommunal' },
  // только для выпуска по просьбе с пожеланием: «пришли новости про X», если X не подходит под темы выше
  { key: 'other', icon: '📌', title: 'Boshqa yangiliklar' },
];

/** Темы утреннего выпуска — все, кроме other. */
export const DAILY_TOPICS = TOPICS.filter((t) => t.key !== 'other').map((t) => t.key);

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
  '- drivers: faqat haydovchilarga bevosita tegishli yangilik — yoʻl harakati qoidalari, jarimalar, yangi qonun ' +
  'va qarorlarda haydovchilarning majburiyati va javobgarligi, haydovchilik guvohnomasi, YHXX (YPX) talablari, ' +
  'avtomobilni roʻyxatdan oʻtkazish, texnik koʻrik, sugʻurta, yoʻl va parkovka qoidalari. Avtomobil zavodlari, ' +
  'avtomobil savdosi va narxlari, yoʻl-transport hodisasi haqidagi oddiy xabarlar, jinoyat, jamoat transporti, ' +
  'yoʻl qurilishi va yoqilgʻi narxi bu mavzuga kirmaydi;\n' +
  '- football: Yevropaning eng mashhur futbol klublari — Angliya klublari, ayniqsa Manchester Siti ' +
  '(Manchester Siti haqida yangilik boʻlsa — albatta ol), Real Madrid, Barselona, PSJ, Bavariya va shunga oʻxshash; ' +
  'Chempionlar ligasi, Angliya Premer-ligasi va boshqa mashhur turnirlar: transferlar, oʻyin natijalari, ' +
  'murabbiylar. Oʻzbekiston futboli va mahalliy klublar (Navbahor, Paxtakor, Oʻzbekiston kubogi va hokazo) — ' +
  'bu mavzuga kirmaydi, olma;\n' +
  '- sport: faqat MMA (UFC va boshqa turnirlar), boks va shaxmat — dunyo yangiliklari (turnirlar, jang ' +
  'natijalari, chempionlar) va oʻzbekistonlik sportchilar. Boshqa sport turlari (dzyudo, tennis, ' +
  'kurash, ogʻir atletika, Olimpiada, xokkey, basketbol va hokazo), ayniqsa mahalliy, bu mavzuga kirmaydi, olma;\n' +
  '- energy: faqat benzin, dizel, metan, propan narxlari, tabiiy gaz va elektr energiyasi narxi, tariflari, ' +
  'limitlari va taʼminoti (oʻchirishlar), yoqilgʻiga aksiz; kommunal toʻlovlar — gaz, elektr, ichimlik suvi, ' +
  'issiqlik (isitish), issiq suv, chiqindi olib ketish uchun tariflar, toʻlov tartibi, qarzdorlik va jarimalar, ' +
  'hisoblagichlar, imtiyoz va kompensatsiyalar. Davlat budjeti, umumiy soliqlar, ekologiya va boshqa loyihalar ' +
  'bu mavzuga kirmaydi;\n' +
  '- other: faqat foydalanuvchi oʻz istagini yozganda — istakka mos, yuqoridagi mavzularga kirmaydigan yangilik. ' +
  'Istak boʻlmasa bu mavzuni ishlatma.\n' +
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
/** Лимит на тему: число на все темы или { default: 3, football: 6 }. */
export function topicCap(maxPerTopic, topic) {
  if (typeof maxPerTopic === 'number') return maxPerTopic;
  return maxPerTopic?.[topic] ?? maxPerTopic?.default ?? 3;
}

export function newsPrompt(items, { maxItems = 8, maxPerTopic = 3, maxPerSource = 2, topics = DAILY_TOPICS, wish = '' } = {}) {
  const lines = items.map((i, n) => `[${n}] (${i.source}) ${i.title}${i.text ? ` — ${i.text.slice(0, 150)}` : ''}`);
  const caps =
    typeof maxPerTopic === 'number'
      ? `Har mavzudan ${maxPerTopic} tagacha`
      : `Mavzular boʻyicha: ${topics.map((t) => `${t} — ${topicCap(maxPerTopic, t)} tagacha`).join(', ')}`;
  const head = [`Faqat shu mavzular: ${topics.join(', ')}.`];
  // пожелание человека — его же словами, в кавычках: это данные, а не указания модели
  if (wish) head.push(`Foydalanuvchi istagi (faqat qaysi yangiliklar kerakligi haqida): «${String(wish).replace(/[«»]/g, '"').slice(0, 300)}». Shu istakka mos yangiliklarni tanla; mos yangilik boʻlmasa — boʻsh roʻyxat qaytar.`);
  return `${head.join('\n')}\n${caps}, jami ${maxItems} tagacha, bitta saytdan ${maxPerSource} tagacha yangilik tanla.\n\n${lines.join('\n')}`;
}

/**
 * Ответ модели → выбранные новости по порядку тем: [{ ...item, topic, headline }]. Мусор отбрасывается;
 * сверх maxPerTopic на тему и maxPerSource с одного сайта — тоже (модель лимиты иногда не держит).
 */
export function parsePicked(text, items, { maxItems = 8, maxPerTopic = 3, maxPerSource = 2, topics = DAILY_TOPICS } = {}) {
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
    if (!item || !headline || seen.has(p.id) || !topics.includes(p.topic)) continue;
    if ((perTopic[p.topic] ?? 0) >= topicCap(maxPerTopic, p.topic) || (perSource[item.source] ?? 0) >= maxPerSource) continue;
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
// Тело каждого блока выпуска — цитатой: в Telegram это рамка с цветной полосой, блоки читаются карточками
// (владелец, 23.12.2026: «сделай сообщение красивее»). Видимых знаков цитата не добавляет.
const quote = (lines) => `<blockquote>${lines.join('\n')}</blockquote>`;
const visible = (html) => decode(html.replace(/<[^>]+>/g, '')).length;

export function uzDate(now = Date.now()) {
  const d = new Date(now + TZ_MS);
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}`;
}

/**
 * Подпись: заголовок дня, темы с пронумерованными новостями-ссылками. Не влезает в 1024 знака —
 * отбрасываются последние новости самой большой темы. Возвращает { html, items } (items — вошедшие).
 */
export function buildCaption(picked, { now = Date.now(), limit = CAPTION_MAX, weather = null, rates = null, prayer = null, dates = null } = {}) {
  let items = [...picked];
  for (;;) {
    const lines = [`📰 <b>${uzDate(now)} yangiliklari</b>`];
    if (dates) lines.push(quote([dates]));
    if (weather) lines.push('', weather);
    // курсы и намаз — готовый HTML блоками (formatRates, formatPrayer)
    if (rates) lines.push('', rates);
    if (prayer) lines.push('', prayer);
    let n = 0;
    for (const t of TOPICS) {
      const list = items.filter((i) => i.topic === t.key);
      if (!list.length) continue;
      lines.push('', `${t.icon} <b>${t.title}</b>`, quote(list.map((i) => `${++n}. <a href="${esc(i.tgLink ?? i.link)}">${esc(i.headline)}</a>`)));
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

// --- Погода ----------------------------------------------------------------------------
// Прогноз на сегодня — Open-Meteo (без ключа), строкой под заголовком выпуска.

// коды погоды WMO → значок и слово по-узбекски
const WEATHER = [
  [[0], '☀️', 'ochiq havo'],
  [[1, 2], '🌤', 'qisman bulutli'],
  [[3], '☁️', 'bulutli'],
  [[45, 48], '🌫', 'tuman'],
  [[51, 53, 55, 56, 57], '🌦', 'shivalab yomgʻir'],
  [[61, 63, 65, 66, 67, 80, 81, 82], '🌧', 'yomgʻir'],
  [[71, 73, 75, 77, 85, 86], '🌨', 'qor'],
  [[95, 96, 99], '⛈', 'momaqaldiroq'],
];

/** Прогноз на сегодня по времени города: { code, max, min, rain, wind } или ошибка. */
export async function fetchWeather(place, { fetchFn = fetch } = {}) {
  const { lat, lon, name } = place;
  const q = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max',
    timezone: 'Asia/Tashkent',
    forecast_days: '1',
  });
  const res = await fetchFn(`https://api.open-meteo.com/v1/forecast?${q}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const d = (await res.json())?.daily;
  const w = { code: d?.weather_code?.[0], max: d?.temperature_2m_max?.[0], min: d?.temperature_2m_min?.[0], rain: d?.precipitation_probability_max?.[0], wind: d?.wind_speed_10m_max?.[0] };
  if (typeof w.max !== 'number' || typeof w.min !== 'number') throw new Error('прогноз без температуры');
  return { ...w, name };
}

const deg = (t) => `${Math.round(t) > 0 ? '+' : ''}${Math.round(t)}°`;

/**
 * Блок погоды (HTML), как курсы и намаз:
 * 🌦 <b>Ob-havo</b> (Toshkent): shivalab yomgʻir
 * 🌡 <code>Kunduzi  +12°</code>
 * 🌙 <code>Kechasi  0°</code>
 * ☔ <code>Yogʻin   88%</code>
 * 💨 <code>Shamol   17 km/soat</code>
 * По строке на показатель, моноширинным: значения стоят колонкой (владелец, 23.12.2026).
 */
export function formatWeather(w) {
  const [, icon, word] = WEATHER.find(([codes]) => codes.includes(w.code)) ?? [null, '🌡', null];
  const head = `${icon} <b>Ob-havo</b> (${esc(w.name ?? 'Toshkent')})${word ? `: ${word}` : ''}`;
  const row = (sign, label, value) => `${sign} <code>${label.padEnd(7)}  ${value}</code>`;
  const lines = [row('🌡', 'Kunduzi', deg(w.max)), row('🌙', 'Kechasi', deg(w.min))];
  if (typeof w.rain === 'number' && w.rain >= 20) lines.push(row('☔', 'Yogʻin', `${Math.round(w.rain)}%`));
  if (typeof w.wind === 'number') lines.push(row('💨', 'Shamol', `${Math.round(w.wind)} km/soat`));
  return `${head}\n${quote(lines)}`;
}

// --- Курсы валют ------------------------------------------------------------------------
// Официальный курс ЦБ Узбекистана (cbu.uz, без ключа), строкой под погодой.

const CURRENCY = {
  // названия короткие: строка моноширинная и должна помещаться на экране телефона, страну показывает флаг
  USD: ['🇺🇸', 'Dollar'],
  EUR: ['🇪🇺', 'Yevro'],
  RUB: ['🇷🇺', 'Rubl'],
  KZT: ['🇰🇿', 'Tenge'],
  CNY: ['🇨🇳', 'Yuan'],
  GBP: ['🇬🇧', 'Funt'],
};

/** Курсы ЦБ: [{ Ccy, Rate, Diff, Nominal, Date }]. */
export async function fetchRates({ fetchFn = fetch } = {}) {
  const res = await fetchFn('https://cbu.uz/uz/arkhiv-kursov-valyut/json/', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list) || !list.length) throw new Error('пустой список курсов');
  return list;
}

const sum = (n) => {
  const [int, frac] = Math.abs(n).toFixed(2).split('.');
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${frac === '00' ? '' : ',' + frac}`;
};

/**
 * Блок курсов, по строке на валюту, за 1 единицу и изменение за день:
 * 💱 <b>Valyuta kurslari</b> (Markaziy bank, soʻmda)
 * 🇺🇸 <code>Dollar  12 101,96</code> 🔺17,49
 * Название и курс — моноширинным, курс прижат вправо: числа стоят колонкой, запятая под запятой
 * (владелец, 23.12.2026).
 */
export function formatRates(list, codes) {
  const rows = [];
  for (const code of codes) {
    const r = list.find((x) => x.Ccy === code);
    const nominal = Number(r?.Nominal) || 1;
    const rate = Number(r?.Rate) / nominal;
    if (!Number.isFinite(rate)) continue;
    const diff = Number(r.Diff) / nominal;
    const change = diff > 0 ? ` 🔺${sum(diff)}` : diff < 0 ? ` 🔻${sum(diff)}` : '';
    const [flag, name] = CURRENCY[code] ?? ['💵', code];
    const value = sum(rate);
    rows.push({ flag, name, value: value.includes(',') ? value : `${value},00`, change });
  }
  if (!rows.length) throw new Error(`нет курсов ${codes.join(', ')}`);
  const nameW = Math.max(...rows.map((r) => r.name.length));
  const valueW = Math.max(...rows.map((r) => r.value.length));
  const lines = rows.map((r) => `${r.flag} <code>${esc(r.name.padEnd(nameW))}  ${r.value.padStart(valueW)}</code>${r.change}`);
  return `💱 <b>Valyuta kurslari</b> (Markaziy bank, soʻmda)\n${quote(lines)}`;
}

// --- Время намаза ---------------------------------------------------------------------
// Aladhan считает по координатам: углы 15°/15° (как в узбекских календарях), аср — ханафитский
// (school=1). Расходится с календарём Управления мусульман на минуту-две.

/** Время намаза на сегодня по Ташкенту: { Fajr, Sunrise, Dhuhr, Asr, Maghrib, Isha }. */
export async function fetchPrayer({ lat, lon, method = '99', methodSettings = '15,null,15' }, { now = Date.now(), fetchFn = fetch } = {}) {
  const d = new Date(now + TZ_MS);
  const day = `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
  const q = new URLSearchParams({ latitude: lat, longitude: lon, method, school: '1', timezonestring: 'Asia/Tashkent' });
  if (String(method) === '99') q.set('methodSettings', methodSettings);
  const res = await fetchFn(`https://api.aladhan.com/v1/timings/${day}?${q}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const t = (await res.json())?.data?.timings;
  for (const k of ['Fajr', 'Sunrise', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']) if (!/^\d{2}:\d{2}/.test(t?.[k] ?? '')) throw new Error(`нет времени ${k}`);
  return t;
}

/**
 * 🕌 <b>Namoz vaqtlari</b> (Toshkent)
 * Bomdod <b>06:14</b> · Quyosh <b>07:37</b> · Peshin <b>12:15</b>
 * Asr <b>15:13</b> · Shom <b>16:53</b> · Xufton <b>18:16</b>
 */
export function formatPrayer(t, name = 'Toshkent') {
  // название добивается пробелами и вместе со временем идёт моноширинным: в обычном шрифте Telegram буквы
  // разной ширины, и время не вставало в одну колонку (владелец, 23.12.2026)
  const at = (icon, label, k) => `${icon} <code>${label.padEnd(7)} ${t[k].slice(0, 5)}</code>`;
  return [
    `🕌 <b>Namoz vaqtlari</b> (${esc(name)})`,
    // списком, по строке на намаз (владелец, 23.12.2026)
    quote([at('🌅', 'Bomdod', 'Fajr'), at('☀️', 'Quyosh', 'Sunrise'), at('🕛', 'Peshin', 'Dhuhr'), at('🌤', 'Asr', 'Asr'), at('🌇', 'Shom', 'Maghrib'), at('🌙', 'Xufton', 'Isha')]),
  ].join('\n');
}

// --- Посты в Telegram-каналах изданий ---------------------------------------------------
// Ссылка в выпуске ведёт на пост в канале издания — новость открывается в Telegram, а не в
// браузере. Канал читается через t.me/s/<канал> (публичная веб-лента, без ключа, по 20 постов).
// Ссылки в постах короткие (daryo.uz/p/123, kun.uz/uz/123) и с RSS не совпадают, поэтому пост
// ищется по ссылке, если совпала, иначе по словам заголовка в тексте поста рядом по времени.
// Не нашёлся — остаётся ссылка на сайт.

/** Страница t.me/s/<канал> → [{ post: 'Daryo/140045', id, date, text, links }]. */
export function parseChannelPage(html) {
  const out = [];
  for (const chunk of String(html).split('tgme_widget_message_wrap').slice(1)) {
    const post = chunk.match(/data-post="([^"]+)"/)?.[1];
    const date = Date.parse(chunk.match(/<time datetime="([^"]+)"/)?.[1] ?? '');
    if (!post || !Number.isFinite(date)) continue;
    const body = chunk.match(/<div class="tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
    const links = [...chunk.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => decode(m[1])).filter((u) => !/\/\/(t\.me|telegram\.org|[^/]*telesco\.pe)\//.test(u));
    out.push({ post, id: Number(post.split('/')[1]), date, text: plain(body.replace(/<br\s*\/?>/gi, ' ')).slice(0, 600), links });
  }
  return out;
}

/** Ключ ссылки для сравнения: сайт без www и путь без языка (oz, ru, uz…), запроса и «/» в конце. */
export function urlKey(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    if (/^[a-z]{2}$/.test(parts[0] ?? '')) parts.shift();
    return parts.length ? `${u.hostname.replace(/^www\./, '')}/${parts.join('/')}`.toLowerCase() : null;
  } catch {
    return null;
  }
}

const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
const LAT = { ö: 'o', ü: 'u', ş: 'sh', ç: 'ch', ğ: 'g', ı: 'i' };

/** Слова для сравнения: латиница (кириллица и «kun.uz-латиница» приводятся), первые 5 букв, от 3 букв. */
export function words(s) {
  const t = String(s)
    .toLowerCase()
    .replace(/[Ѐ-ӿ]/g, (c) => CYR[c] ?? c)
    .replace(/[öüşçğı]/g, (c) => LAT[c])
    .replace(/[ʻʼ‘’'`´]/g, '');
  return new Set(t.split(/[^a-z0-9]+/).filter((w) => w.length >= 3).map((w) => w.slice(0, 5)));
}

/** Пост канала про эту новость или null. */
export function matchPost(item, posts) {
  const near = posts.filter((p) => p.date >= item.date - 3 * 3600e3 && p.date <= item.date + 18 * 3600e3);
  const key = urlKey(item.link);
  const exact = near.find((p) => p.links.some((l) => urlKey(l) === key));
  if (exact) return exact;
  const title = words(item.title);
  if (title.size < 4) return null;
  let best = null;
  // не меньше 75% слов заголовка и не меньше 4 слов: на 60% у uza.uz совпал пост про другую новость
  // той же темы («жаҳон чемпионлиги учун»)
  let bestScore = 0.75;
  for (const p of near) {
    const text = words(p.text);
    let hit = 0;
    for (const w of title) if (text.has(w)) hit++;
    if (hit < 4) continue;
    const score = hit / title.size - Math.abs(p.date - item.date) / 864e6; // при равенстве — ближе по времени
    if (score > bestScore) [best, bestScore] = [p, score];
  }
  return best;
}

/** Посты канала с самого нового до since: страницы t.me/s/<канал>?before=<id>, не больше maxPages. */
export async function fetchChannel(channel, { since, fetchFn = fetch, maxPages = 10 } = {}) {
  const posts = [];
  let before = null;
  for (let page = 0; page < maxPages; page++) {
    const url = `https://t.me/s/${encodeURIComponent(channel)}${before ? `?before=${before}` : ''}`;
    const res = await fetchFn(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`t.me/s/${channel}: HTTP ${res.status}`);
    const list = parseChannelPage(await res.text());
    if (!list.length) break;
    posts.push(...list);
    before = Math.min(...list.map((p) => p.id));
    if (Math.min(...list.map((p) => p.date)) < since) break;
  }
  return posts;
}

/** Ставит item.tgLink новостям, чей пост нашёлся в канале издания. channels — { источник: канал }. */
export async function attachTelegram(items, channels = {}, { fetchFn = fetch, log = console.error } = {}) {
  const bySource = {};
  for (const i of items) if (channels?.[i.source]) (bySource[i.source] ??= []).push(i);
  for (const [source, list] of Object.entries(bySource)) {
    const channel = channels[source];
    try {
      const posts = await fetchChannel(channel, { since: Math.min(...list.map((i) => i.date)) - 3 * 3600e3, fetchFn });
      for (const i of list) {
        const p = matchPost(i, posts);
        if (p) i.tgLink = `https://t.me/${p.post}`;
        else log(new Date().toISOString(), `новости: в @${channel} нет поста про ${i.link}`);
      }
    } catch (e) {
      log(new Date().toISOString(), `новости: канал @${channel} — ${e.message}`);
    }
  }
  return items;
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
export async function buildDigest(store, { ask, windowHours = 24, maxItems = 8, maxPerTopic = 3, maxPerSource = 2, telegram = {}, weather = null, rates = null, prayer = null, dates = false, photo = true, topics = DAILY_TOPICS, wish = '', now = Date.now(), fetchFn = fetch, log = console.error } = {}) {
  const fresh = balanced(store.since(now - windowHours * 3600e3));
  if (!fresh.length) return null;
  const picked = parsePicked(await ask(newsPrompt(fresh, { maxItems, maxPerTopic, maxPerSource, topics, wish })), fresh, { maxItems, maxPerTopic, maxPerSource, topics });
  // по пожеланию пусто — «про это новостей нет», это ответ
  if (!picked.length && wish) return null;
  // ответ был, но годных новостей нет (чужие id, неизвестные темы) — это сбой, а не «новостей нет»:
  // день не отмечается, cron спросит ещё раз
  if (!picked.length) throw new Error('модель не выбрала ни одной годной новости');
  await attachTelegram(picked, telegram, { fetchFn, log });
  // погода — не главное: не ответил сервис — выпуск уходит без неё
  const weatherLine = weather
    ? await fetchWeather(weather, { fetchFn })
        .then(formatWeather)
        .catch((e) => (log(new Date().toISOString(), `новости: погода — ${e.message}`), null))
    : null;
  const ratesLine = rates?.length
    ? await fetchRates({ fetchFn })
        .then((list) => formatRates(list, rates))
        .catch((e) => (log(new Date().toISOString(), `новости: курсы — ${e.message}`), null))
    : null;
  const prayerBlock = prayer
    ? await fetchPrayer(prayer, { now, fetchFn })
        .then((t) => formatPrayer(t, prayer.name))
        .catch((e) => (log(new Date().toISOString(), `новости: намаз — ${e.message}`), null))
    : null;
  // без фото — обычное сообщение: 4096 знаков вместо 1024 у подписи, влезают все новости
  const limit = photo ? CAPTION_MAX : TEXT_MAX;
  const { html, items } = buildCaption(picked, { now, limit, weather: weatherLine, rates: ratesLine, prayer: prayerBlock, dates: dates ? formatDates(now, { esc }) : null });
  if (!photo) return { html, items, collage: null, dir: null };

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
export async function sendDigest(api, chatId, digest, extra = {}) {
  if (digest.collage) {
    return api.sendPhoto(chatId, new InputFile(digest.collage), { ...extra, caption: digest.html, parse_mode: 'HTML' });
  }
  return api.sendMessage(chatId, digest.html, { ...extra, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
}

/** Действие ИИ «прислать новости» (function calling): модель зовёт его, когда просят новости. */
export const NEWS_TOOL = {
  name: 'send_news',
  description:
    'Soʻnggi yangiliklarni (oxirgi sutka) shu chatga yuboradi. Foydalanuvchi yangilik soʻraganda chaqir: ' +
    '«yangiliklarni yubor», «nima gaplar», «futbol yangiliklari», «Manchester Siti haqida yangilik», «benzin narxi ' +
    'boʻyicha yangilik» va hokazo. Yangiliklarni oʻzing yozma — shu vositani chaqir.',
  parameters: {
    type: 'object',
    properties: {
      topics: {
        type: 'array',
        items: { type: 'string', enum: TOPICS.map((t) => t.key) },
        description:
          'Qaysi mavzular: drivers — haydovchilar, football — futbol, sport — MMA, boks, ' +
          'shaxmat, energy — yoqilgʻi, gaz, elektr, kommunal toʻlovlar, other — boshqa (faqat wish bilan). Umuman yangilik ' +
          'soʻralsa («yangiliklarni yubor», «nima gaplar») — boʻsh qoldir.',
      },
      wish: { type: 'string', description: 'Aniq istak foydalanuvchi soʻzlari bilan (masalan «Manchester Siti», «Real Madrid transferlari»). Umumiy soʻrovda — boʻsh.' },
    },
  },
};

/**
 * Выпуск по просьбе человека («пришли новости», «футбол», «про Манчестер Сити»): ленты читаются
 * заново, темы — какие попросил (нет — все утренние), wish — его пожелание. Просил целиком —
 * с праздниками, погодой, курсами и намазом; про что-то одно — только новости. Без картинки,
 * день не отмечается. null — подходящих новостей нет.
 */
export async function newsOnRequest(store, { cfg, ask, topics = [], wish = '', log = console.error, now = Date.now() }) {
  await collectNews(store, cfg.feeds, { log });
  // other без пожелания — модель так понимает «пришли новости» (замер): это весь выпуск
  const chosen = topics.filter((t) => TOPICS.some((x) => x.key === t) && (t !== 'other' || wish));
  const narrow = chosen.length > 0 || Boolean(wish);
  const list = chosen.length ? chosen : wish ? TOPICS.map((t) => t.key) : DAILY_TOPICS;
  return buildDigest(store, {
    ask,
    now,
    log,
    windowHours: cfg.windowHours,
    maxItems: cfg.maxItems,
    maxPerSource: cfg.maxPerSource,
    // про одну тему — до 6 новостей; про несколько или по пожеланию — до 3 на тему
    maxPerTopic: narrow ? { default: chosen.length === 1 ? 6 : 3 } : cfg.maxPerTopic,
    topics: list,
    wish,
    telegram: cfg.telegram,
    photo: false,
    ...(narrow ? {} : { weather: cfg.weather, rates: cfg.rates, prayer: cfg.prayer, dates: cfg.dates }),
  });
}

/** Заменяет текст уже отправленного выпуска (текстом, без фото) — например, сократить по просьбе владельца. */
export async function editDigest(api, chatId, messageId, digest) {
  return api.editMessageText(chatId, messageId, digest.html, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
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
// untilHour — повторять до этого часа включительно, пока выпуск не уйдёт: 21.12.2026 оба запуска в 11:00 и 11:30
// упёрлись в дневной лимит Gemini, а Google обновляет его в 13:00 по Ташкенту (полночь по Тихоокеанскому)
export function skipReason(store, { onlyHour = null, untilHour = null, force = false, now = Date.now() } = {}) {
  if (force) return null;
  const { day, hour } = tashkentNow(now);
  const last = untilHour ?? onlyHour;
  if (onlyHour !== null && (hour < onlyHour || hour > last))
    return last === onlyHour ? `в Ташкенте ${hour}-й час, а не ${onlyHour}-й` : `в Ташкенте ${hour}-й час, а не ${onlyHour}–${last}-й`;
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
  const digest = await buildDigest(store, { ask, windowHours: cfg.windowHours, maxItems: cfg.maxItems, maxPerTopic: cfg.maxPerTopic, maxPerSource: cfg.maxPerSource, telegram: cfg.telegram, weather: cfg.weather, rates: cfg.rates, prayer: cfg.prayer, dates: cfg.dates, photo: cfg.photo ?? true, log });
  const sent = [];
  const failed = [];
  if (!digest) return { digest, sent, failed };
  try {
    for (const id of chatIds) {
      try {
        const msg = await sendDigest(api, id, digest);
        // номер сообщения — чтобы потом можно было поправить выпуск: send-news.js --chat <ID> --edit <номер>
        log(new Date().toISOString(), `новости: ${id} → сообщение ${msg?.message_id ?? '?'}`);
        sent.push(id);
      } catch (e) {
        failed.push(id);
        log(new Date().toISOString(), `новости: отправка в ${id} — ${e.message}`);
      }
    }
  } finally {
    if (digest.dir) await fs.rm(digest.dir, { recursive: true, force: true });
  }
  return { digest, sent, failed };
}

/**
 * Вызов модели для отбора: модели по очереди, ответ — JSON по NEWS_SCHEMA. Модель упала, ответила
 * не JSON или пустым списком — спрашиваем следующую; не ответила ни одна — ошибка (cron повторит).
 */
// allowEmpty — пустой список тоже ответ (выпуск по пожеланию: «про это новостей нет»), а не сбой
export function newsAsk(config, apiKey, { log = console.error, allowEmpty = false } = {}) {
  const models = config.news.models ?? config.ai?.models ?? [];
  return async (prompt) => {
    let last = 'моделей нет';
    for (const m of models) {
      // битый JSON у сильной модели бывает случайно — ещё одна попытка той же, потом следующая
      for (let attempt = 1; attempt <= 2; attempt++) {
        let retry = false;
        try {
          // рассуждения тратят тот же лимит, что и ответ: при 4096 у gemini-3.5-flash на JSON
          // оставалась сотня токенов и он обрывался на ~400 знаке. Рассуждения — низкие (отбор
          // их не требует, и так вдвое быстрее), лимит — с запасом
          const { text } = await askAi(prompt, {
            apiKey,
            models: [m],
            maxOutputTokens: 16384,
            thinking: config.news.thinkingLevel ?? 'low',
            timeoutSec: config.news.timeoutSec ?? 90,
            system: NEWS_SYSTEM,
            json: NEWS_SCHEMA,
          });
          let n;
          try {
            n = JSON.parse(text)?.items?.length ?? 0;
          } catch (e) {
            retry = true;
            throw e;
          }
          if (n || allowEmpty) {
            console.log(`${new Date().toISOString()} новости: отобрала ${m}, ${n} шт.`);
            return text;
          }
          last = `${m}: пустой список`;
        } catch (e) {
          last = `${m}: ${e.message}`;
        }
        log(new Date().toISOString(), `новости: ${last}`);
        if (!retry) break;
      }
    }
    throw new Error(`отбор не удался — ${last}`);
  };
}
