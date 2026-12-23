// Утренние новости: RSS, хранилище, отбор, подпись, расписание — без сети.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRss, NewsStore, parsePicked, buildCaption, skipReason, gridColumns, numbersAss, balanced, newsAsk, buildDigest, parseChannelPage, fetchWeather, formatWeather, formatRates, fetchPrayer, formatPrayer, editDigest, urlKey, words, matchPost, attachTelegram, uzDate, newsPrompt, fetchFeeds } from '../src/news.js';

const RSS = `<?xml version="1.0"?><rss><channel><title>Sayt</title>
<item><title><![CDATA[Benzin narxi &laquo;oshdi&raquo;]]></title><link>https://example.uz/1</link>
<pubDate>Tue, 08 Dec 2026 19:30:00 +0500</pubDate><description><![CDATA[<p>AI-92 endi <b>9 500</b> soʻm</p>]]></description>
<enclosure url="https://cdn.example.uz/1.webp" type="image/webp"/></item>
<item><title>Rasmsiz</title><link>https://example.uz/2</link><pubDate>Wed, 09 Dec 2026 06:00:00 GMT</pubDate>
<description>&lt;img src="https://cdn.example.uz/2.jpg"&gt; matn</description></item>
<item><title>Sanasiz</title><link>https://example.uz/3</link></item>
</channel></rss>`;

test('RSS: заголовок, ссылка, время, картинка из enclosure или <img>; без даты — пропуск', () => {
  const items = parseRss(RSS, 'example');
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    source: 'example',
    title: 'Benzin narxi «oshdi»',
    link: 'https://example.uz/1',
    date: Date.parse('2026-12-08T14:30:00Z'),
    image: 'https://cdn.example.uz/1.webp',
    text: 'AI-92 endi 9 500 soʻm',
  });
  assert.equal(items[1].image, 'https://cdn.example.uz/2.jpg');
});

test('хранилище: повторы по ссылке не добавляются, старше keepHours — удаляются', () => {
  const now = Date.parse('2026-12-09T04:00:00Z');
  const s = new NewsStore({ keepHours: 48 });
  const a = { link: 'a', date: now - 3600e3 };
  const old = { link: 'old', date: now - 50 * 3600e3 };
  assert.equal(s.add([a, a, old], now), 2);
  assert.deepEqual(s.items.map((i) => i.link), ['a']);
  assert.equal(s.add([a], now), 0);
  assert.equal(s.since(now - 1800e3).length, 0);
});

test('ленты: упавшая не мешает остальным', async () => {
  const fetchFn = async (url) => (url.includes('bad') ? { ok: false, status: 503 } : { ok: true, text: async () => RSS });
  const items = await fetchFeeds([{ name: 'ok', url: 'https://ok' }, { name: 'bad', url: 'https://bad' }], { fetchFn, log: () => {} });
  assert.equal(items.length, 2);
});

const items = [0, 1, 2, 3, 4, 5].map((n) => ({ source: 's', title: `t${n}`, link: `https://x.uz/${n}`, date: 0, image: null, text: '' }));

test('отбор: чужие id, неизвестные темы и повторы отбрасываются; лимит на тему; порядок — по темам', () => {
  const answer = JSON.stringify({
    items: [
      { id: 4, topic: 'energy', headline: 'Benzin 9 500 soʻm.' },
      { id: 0, topic: 'drivers', headline: 'Yangi jarima' },
      { id: 1, topic: 'drivers', headline: 'Yana' },
      { id: 2, topic: 'drivers', headline: 'Ortiqcha' },
      { id: 0, topic: 'sport', headline: 'Takror' },
      { id: 99, topic: 'sport', headline: 'Yoʻq' },
      { id: 3, topic: 'weather', headline: 'Ob-havo' },
    ],
  });
  const picked = parsePicked(answer, items, { maxPerTopic: 2, maxPerSource: 9 });
  assert.deepEqual(picked.map((p) => [p.link, p.topic, p.headline]), [
    ['https://x.uz/0', 'drivers', 'Yangi jarima'],
    ['https://x.uz/1', 'drivers', 'Yana'],
    ['https://x.uz/4', 'energy', 'Benzin 9 500 soʻm'],
  ]);
  assert.deepEqual(parsePicked('не JSON', items), []);
  assert.match(newsPrompt(items.slice(0, 2)), /\[1\] \(s\) t1/);
});

test('подпись: темы с номерами и ссылками, HTML экранирован; длиннее 1024 знаков — лишние новости уходят', () => {
  const now = Date.parse('2026-12-09T04:00:00Z');
  const picked = [
    { link: 'https://x.uz/a?b=1&c=2', topic: 'drivers', headline: 'Jarima <yangi>' },
    { link: 'https://x.uz/e', topic: 'energy', headline: 'Gaz narxi' },
  ];
  const { html, items: kept } = buildCaption(picked, { now });
  assert.equal(kept.length, 2);
  assert.match(html, /^📰 <b>9-dekabr yangiliklari<\/b>/);
  assert.match(html, /🚗 <b>Haydovchilar uchun<\/b>\n<blockquote>1\. <a href="https:\/\/x\.uz\/a\?b=1&amp;c=2">Jarima &lt;yangi&gt;<\/a>/);
  assert.match(html, /💡 <b>Yoqilgʻi va kommunal<\/b>\n<blockquote>2\. /);

  const many = Array.from({ length: 12 }, (_, k) => ({ link: `https://x.uz/${k}`, topic: k < 9 ? 'sport' : 'energy', headline: 'h'.repeat(120) }));
  const cut = buildCaption(many, { now });
  assert.ok(cut.items.length < 12);
  assert.ok(cut.html.replace(/<[^>]+>/g, '').length <= 1024);
  assert.ok(cut.items.some((i) => i.topic === 'energy'), 'режется самая большая тема');
});

test('расписание: только в заданный час по Ташкенту и один раз в день; --force — всегда', () => {
  const at = (utc) => Date.parse(utc);
  const s = { sentDate: null };
  assert.match(skipReason(s, { onlyHour: 9, now: at('2026-12-09T03:59:00Z') }), /8-й час/); // 8:59
  assert.equal(skipReason(s, { onlyHour: 9, now: at('2026-12-09T04:00:00Z') }), null); // 9:00
  // окно повторов: 11:00–15:59 по Ташкенту
  assert.equal(skipReason(s, { onlyHour: 11, untilHour: 15, now: at('2026-12-09T08:30:00Z') }), null); // 13:30
  assert.equal(skipReason(s, { onlyHour: 11, untilHour: 15, now: at('2026-12-09T10:59:00Z') }), null); // 15:59
  assert.match(skipReason(s, { onlyHour: 11, untilHour: 15, now: at('2026-12-09T11:00:00Z') }), /16-й час, а не 11–15-й/);
  assert.match(skipReason(s, { onlyHour: 11, untilHour: 15, now: at('2026-12-09T05:59:00Z') }), /10-й час/);
  assert.equal(skipReason(s, { onlyHour: 9, now: at('2026-12-09T04:59:00Z') }), null); // 9:59
  assert.match(skipReason({ sentDate: '2026-12-09' }, { now: at('2026-12-09T04:05:00Z') }), /уже/);
  assert.equal(skipReason({ sentDate: '2026-12-09' }, { force: true }), null);
  assert.equal(skipReason({ sentDate: '2026-12-08' }, { onlyHour: 9, now: at('2026-12-09T04:30:00Z') }), null);
  assert.equal(uzDate(at('2026-12-31T20:00:00Z')), '1-yanvar'); // по Ташкенту уже 1 января
});

test('коллаж: колонок 1–3, четыре картинки — квадратом', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 8].map(gridColumns), [1, 2, 3, 2, 3, 3, 3]);
});

test('номера на коллаже: по плитке в левом верхнем углу, размер кадра — как у коллажа', () => {
  const ass = numbersAss([{ number: 1 }, { number: 2 }, { number: 5 }, { number: 7 }], { cols: 3, tileW: 320, tileH: 200 });
  assert.match(ass, /PlayResX: 960\nPlayResY: 400/);
  assert.deepEqual([...ass.matchAll(/\\pos\((\d+),(\d+)\)\}(\d+)/g)].map((m) => m.slice(1).map(Number)), [[18, 14, 1], [338, 14, 2], [658, 14, 5], [18, 214, 7]]);
});

test('с одного сайта не больше maxPerSource; в подсказку — не больше perSource с сайта', () => {
  const list = [0, 1, 2, 3].map((n) => ({ source: n < 3 ? 'daryo.uz' : 'kun.uz', title: `t${n}`, link: `https://x.uz/${n}`, date: 0, image: null, text: '' }));
  const answer = JSON.stringify({ items: [0, 1, 2, 3].map((id) => ({ id, topic: 'sport', headline: `h${id}` })) });
  assert.deepEqual(parsePicked(answer, list, { maxPerTopic: 5, maxPerSource: 2 }).map((p) => p.headline), ['h0', 'h1', 'h3']);
  const many = [...Array.from({ length: 5 }, () => ({ source: 'bbc' })), { source: 'kun.uz' }];
  assert.deepEqual(balanced(many, { perSource: 2 }).map((i) => i.source), ['bbc', 'bbc', 'kun.uz']);
});

test('отбор: модель ответила пустым списком или ошибкой — спрашиваем следующую; никто — ошибка', async () => {
  const real = globalThis.fetch;
  const asked = [];
  const reply = (text) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });
  globalThis.fetch = async (url) => {
    const m = url.match(/models\/([^:]+):/)[1];
    asked.push(m);
    if (m === 'a') return reply('{"items":[]}');
    if (m === 'b') return { ok: false, status: 503, json: async () => ({}) };
    return reply('{"items":[{"id":0,"topic":"sport","headline":"h"}]}');
  };
  const log = () => {};
  const out = console.log;
  console.log = () => {};
  try {
    const ask = newsAsk({ news: { models: ['a', 'b', 'c'] } }, 'k', { log });
    assert.match(await ask('?'), /"headline":"h"/);
    assert.deepEqual(asked, ['a', 'b', 'c']);
    await assert.rejects(newsAsk({ news: { models: ['a'] } }, 'k', { log })('?'), /пустой список/);
  } finally {
    globalThis.fetch = real;
    console.log = out;
  }
});

test('выпуск: годных новостей в ответе нет — ошибка (день не отмечается), а не пустой выпуск', async () => {
  const store = new NewsStore();
  store.add([{ source: 's', title: 't', link: 'https://x.uz/1', date: Date.now() - 3600e3, image: null, text: '' }]);
  await assert.rejects(buildDigest(store, { ask: async () => '{"items":[{"id":7,"topic":"sport","headline":"h"}]}' }), /ни одной/);
  assert.equal(await buildDigest(new NewsStore(), { ask: async () => assert.fail('без новостей модель не спрашиваем') }), null);
});

test('выпуск без фото: текст до 4096 знаков — влезают все новости, картинки не качаются', async () => {
  const store = new NewsStore();
  const now = Date.now();
  const long = 'Juda uzun sarlavha '.repeat(9).trim(); // ~170 знаков
  store.add(Array.from({ length: 8 }, (_, k) => ({ source: `s${k}`, title: `t${k}`, link: `https://x${k}.uz/1`, date: now - 3600e3, image: 'https://x.uz/i.jpg', text: '' })));
  const answer = JSON.stringify({ items: Array.from({ length: 8 }, (_, k) => ({ id: k, topic: ['football', 'sport'][k % 2], headline: long })) });
  const fetchFn = async () => assert.fail('без фото ничего не качаем');
  const opts = { ask: async () => answer, maxItems: 8, maxPerTopic: 4, maxPerSource: 2, now, fetchFn, log: () => {} };
  const text = await buildDigest(store, { ...opts, photo: false });
  assert.equal(text.items.length, 8);
  assert.equal(text.collage, null);
  assert.equal(text.dir, null);
  // с фото те же 8 новостей в подпись 1024 знака не влезают
  assert.ok(buildCaption(text.items, { now }).items.length < 8);
});

const CHANNEL = `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="Daryo/140045">
<a class="tgme_widget_message_photo_wrap" href="https://t.me/Daryo/140045"></a>
<div class="tgme_widget_message_text js-message_text" dir="auto"><b>Toshkentda Teslani katta tezlikda boshqargan shaxs 1 yilga pravadan mahrum etildi</b><br/><br/>Batafsil: <a href="https://daryo.uz/p/728110/">daryo.uz</a></div>
<a class="tgme_widget_message_date" href="https://t.me/Daryo/140045"><time datetime="2026-12-09T06:10:00+00:00" class="time">11:10</time></a></div></div>
<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="spotuz/41536">
<div class="tgme_widget_message_text js-message_text" dir="auto">Акциз на топливо <a href="https://www.spot.uz/ru/2026/12/09/excise-tax/?utm_source=tg">spot.uz</a></div>
<time datetime="2026-12-09T05:00:00+00:00"></time></div></div>`;

test('канал: посты с номером, временем, текстом и ссылками (без t.me и картинок)', () => {
  const posts = parseChannelPage(CHANNEL);
  assert.deepEqual(posts.map((p) => [p.post, p.id, p.date]), [['Daryo/140045', 140045, Date.parse('2026-12-09T06:10:00Z')], ['spotuz/41536', 41536, Date.parse('2026-12-09T05:00:00Z')]]);
  assert.match(posts[0].text, /^Toshkentda Teslani .* Batafsil: daryo\.uz$/);
  assert.deepEqual(posts[0].links, ['https://daryo.uz/p/728110/']);
});

test('поиск поста: по ссылке (язык и запрос не важны), иначе по словам заголовка рядом по времени', () => {
  const posts = parseChannelPage(CHANNEL);
  const at = Date.parse('2026-12-09T06:00:00Z');
  assert.equal(urlKey('https://www.spot.uz/oz/2026/12/09/excise-tax/'), 'spot.uz/2026/12/09/excise-tax');
  assert.equal(matchPost({ link: 'https://www.spot.uz/oz/2026/12/09/excise-tax/', title: 'Aksiz', date: at }, posts).post, 'spotuz/41536');
  const tesla = { link: 'https://daryo.uz/2026/12/09/toshkentda-teslani/', title: 'Toshkentda Teslani katta tezlikda boshqargan shaxs 1 yilga pravadan mahrum etildi', date: at };
  assert.equal(matchPost(tesla, posts).post, 'Daryo/140045');
  assert.equal(matchPost({ ...tesla, date: at + 2 * 864e5 }, posts), null, 'далеко по времени');
  assert.equal(matchPost({ ...tesla, title: 'Samarqandda yangi metro bekati ochildi' }, posts), null);
  // kun.uz пишет «ö», «ş»; кириллица приводится к латинице
  assert.deepEqual([...words('Jidda minorasining böyi oşdi')], [...words('Jidda minorasining boyi oshdi')]);
  assert.deepEqual([...words('Тошкентда метро')], ['toshk', 'metro']);
});

test('ссылки выпуска: найденный пост — t.me, канала нет или пост не найден — сайт', async () => {
  const fetchFn = async (url) => ({ ok: true, text: async () => (url.includes('before') ? '' : CHANNEL) });
  const at = Date.parse('2026-12-09T06:00:00Z');
  const items = [
    { source: 'daryo.uz', link: 'https://daryo.uz/x', title: 'Toshkentda Teslani katta tezlikda boshqargan shaxs 1 yilga pravadan mahrum etildi', date: at },
    { source: 'daryo.uz', link: 'https://daryo.uz/y', title: 'Boshqa yangilik haqida uzun sarlavha matni', date: at },
    { source: 'bbc.co.uk', link: 'https://bbc.co.uk/z', title: 'Man City', date: at },
  ];
  await attachTelegram(items, { 'daryo.uz': 'daryo' }, { fetchFn, log: () => {} });
  assert.deepEqual(items.map((i) => i.tgLink), ['https://t.me/Daryo/140045', undefined, undefined]);
  const { html } = buildCaption(items.map((i) => ({ ...i, topic: 'sport', headline: 'h' })));
  assert.match(html, /href="https:\/\/t\.me\/Daryo\/140045"/);
  assert.match(html, /href="https:\/\/daryo\.uz\/y"/);
});

test('отбор: битый JSON — ещё одна попытка той же модели, потом следующая', async () => {
  const real = globalThis.fetch;
  const asked = [];
  let n = 0;
  globalThis.fetch = async (url) => {
    asked.push(url.match(/models\/([^:]+):/)[1]);
    const text = ++n === 1 ? '{"items":[{"id":0,' : '{"items":[{"id":0,"topic":"sport","headline":"h"}]}';
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
  };
  const out = console.log;
  console.log = () => {};
  try {
    await newsAsk({ news: { models: ['strong', 'lite'] } }, 'k', { log: () => {} })('?');
    assert.deepEqual(asked, ['strong', 'strong']);
  } finally {
    globalThis.fetch = real;
    console.log = out;
  }
});

test('погода: прогноз Open-Meteo → строка под заголовком выпуска; ошибка сервиса — без погоды', async () => {
  let seen;
  const body = { daily: { weather_code: [55], temperature_2m_max: [11.9], temperature_2m_min: [-0.3], precipitation_probability_max: [88], wind_speed_10m_max: [17.4] } };
  const w = await fetchWeather({ name: 'Toshkent', lat: 41.31, lon: 69.28 }, { fetchFn: async (url) => ((seen = url), { ok: true, json: async () => body }) });
  assert.match(seen, /latitude=41.31&longitude=69.28.*timezone=Asia%2FTashkent/);
  assert.equal(
    formatWeather(w),
    '🌦 <b>Ob-havo</b> (Toshkent): shivalab yomgʻir\n<blockquote>🌡 <code>Kunduzi  +12°</code>\n🌙 <code>Kechasi  0°</code>\n☔ <code>Yogʻin   88%</code>\n💨 <code>Shamol   17 km/soat</code></blockquote>',
  );
  assert.equal(
    formatWeather({ code: 0, max: 20, min: 8, rain: 0, wind: 5 }),
    '☀️ <b>Ob-havo</b> (Toshkent): ochiq havo\n<blockquote>🌡 <code>Kunduzi  +20°</code>\n🌙 <code>Kechasi  +8°</code>\n💨 <code>Shamol   5 km/soat</code></blockquote>',
  );
  const { html } = buildCaption([{ link: 'https://x.uz/1', topic: 'sport', headline: 'h' }], { weather: formatWeather(w) });
  assert.match(html, /^📰 <b>.*<\/b>\n\n🌦 <b>Ob-havo<\/b>/);
  await assert.rejects(fetchWeather({ lat: 1, lon: 1 }, { fetchFn: async () => ({ ok: true, json: async () => ({}) }) }), /без температуры/);
});

test('курсы: ЦБ → строка $ € ₽ ₸ со стрелками изменения; нет валюты — пропуск', () => {
  const list = [
    { Ccy: 'USD', Nominal: '1', Rate: '12101.96', Diff: '17.49' },
    { Ccy: 'EUR', Nominal: '1', Rate: '13153.62', Diff: '93.93' },
    { Ccy: 'RUB', Nominal: '1', Rate: '145.69', Diff: '0' },
    { Ccy: 'KZT', Nominal: '1', Rate: '26.33', Diff: '-0.03' },
  ];
  assert.equal(
    formatRates(list, ['USD', 'EUR', 'RUB', 'KZT', 'XXX']),
    [
      '💱 <b>Valyuta kurslari</b> (Markaziy bank, soʻmda)',
      '<blockquote>🇺🇸 <code>Dollar  12 101,96</code> 🔺17,49',
      '🇪🇺 <code>Yevro   13 153,62</code> 🔺93,93',
      '🇷🇺 <code>Rubl       145,69</code>',
      '🇰🇿 <code>Tenge       26,33</code> 🔻0,03</blockquote>',
    ].join('\n'),
  );
  assert.match(formatRates([{ Ccy: 'KZT', Nominal: '10', Rate: '263.30', Diff: '0' }], ['KZT']), /<code>Tenge  26,33<\/code><\/blockquote>$/);
  // круглый курс — тоже с копейками, иначе запятые не встанут друг под другом
  assert.match(formatRates([{ Ccy: 'USD', Nominal: '1', Rate: '12100', Diff: '0' }], ['USD']), /Dollar  12 100,00</);
  assert.throws(() => formatRates(list, ['XXX']), /нет курсов/);
});

test('намаз: Aladhan по дате Ташкента → блок из двух строк; погода, курсы, намаз — под заголовком', async () => {
  let seen;
  const timings = { Fajr: '06:14', Sunrise: '07:37', Dhuhr: '12:15', Asr: '15:13', Maghrib: '16:53', Isha: '18:16 (+05)' };
  const fetchFn = async (url) => ((seen = url), { ok: true, json: async () => ({ data: { timings } }) });
  // 20:00 UTC 9 декабря — в Ташкенте уже 10-е
  const t = await fetchPrayer({ lat: 41.31, lon: 69.28 }, { now: Date.parse('2026-12-09T20:00:00Z'), fetchFn });
  assert.match(seen, /timings\/10-12-2026\?latitude=41.31&longitude=69.28&method=99&school=1&.*methodSettings=15%2Cnull%2C15/);
  const block = formatPrayer(t);
  assert.equal(block, '🕌 <b>Namoz vaqtlari</b> (Toshkent)\n<blockquote>🌅 <code>Bomdod  06:14</code>\n☀️ <code>Quyosh  07:37</code>\n🕛 <code>Peshin  12:15</code>\n🌤 <code>Asr     15:13</code>\n🌇 <code>Shom    16:53</code>\n🌙 <code>Xufton  18:16</code></blockquote>');
  await assert.rejects(fetchPrayer({ lat: 1, lon: 1 }, { fetchFn: async () => ({ ok: true, json: async () => ({ data: { timings: {} } }) }) }), /нет времени/);
  const rates = formatRates([{ Ccy: 'USD', Nominal: '1', Rate: '1', Diff: '0' }], ['USD']);
  const { html } = buildCaption([{ link: 'https://x.uz/1', topic: 'sport', headline: 'h' }], { weather: 'W', rates, prayer: block });
  assert.match(html, /<\/b>\n\nW\n\n💱 <b>Valyuta kurslari<\/b>.*\n.*\n\n🕌 <b>Namoz vaqtlari<\/b>.*\n(.*\n){6}\n🥊/);
});

test('лимит на тему: футболу своё число, остальным default; модели это сказано', () => {
  const items = Array.from({ length: 10 }, (_, k) => ({ source: `s${k}`, title: `t${k}`, link: `https://x${k}.uz`, date: 0 }));
  const answer = JSON.stringify({ items: items.map((_, k) => ({ id: k, topic: k < 7 ? 'football' : 'sport', headline: `h${k}` })) });
  const caps = { default: 2, football: 6 };
  const picked = parsePicked(answer, items, { maxItems: 14, maxPerTopic: caps, maxPerSource: 2 });
  assert.deepEqual(picked.map((p) => p.topic), [...Array(6).fill('football'), 'sport', 'sport']);
  assert.match(newsPrompt(items, { maxPerTopic: caps }), /football — 6 tagacha, sport — 2 tagacha/);
  assert.equal(parsePicked(answer, items, { maxItems: 14, maxPerTopic: 3 }).length, 6);
});

test('правка выпуска: editMessageText тем же HTML, без превью ссылок', async () => {
  const calls = [];
  const api = { editMessageText: async (...a) => calls.push(a) };
  await editDigest(api, -100, 7, { html: '<b>x</b>' });
  assert.deepEqual(calls, [[-100, 7, '<b>x</b>', { parse_mode: 'HTML', link_preview_options: { is_disabled: true } }]]);
});
