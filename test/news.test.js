// Утренние новости: RSS, хранилище, отбор, подпись, расписание — без сети.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRss, NewsStore, parsePicked, buildCaption, skipReason, gridColumns, numbersAss, balanced, newsAsk, buildDigest, uzDate, newsPrompt, fetchFeeds } from '../src/news.js';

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
  assert.match(html, /🚗 <b>Haydovchilar uchun<\/b>\n1\. <a href="https:\/\/x\.uz\/a\?b=1&amp;c=2">Jarima &lt;yangi&gt;<\/a>/);
  assert.match(html, /⛽ <b>Yoqilgʻi va energiya<\/b>\n2\. /);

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
