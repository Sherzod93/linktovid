// Выпуск новостей по просьбе: темы, пожелание человека, тема other — только по пожеланию (без сети).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NewsStore, newsPrompt, parsePicked, newsOnRequest, DAILY_TOPICS, NEWS_TOOL, TOPICS } from '../src/news.js';

const items = Array.from({ length: 6 }, (_, k) => ({ source: `s${k}`, title: `t${k}`, link: `https://x${k}.uz/1`, date: Date.now() - 3600e3, image: null, text: '' }));

test('подсказка: утренний выпуск — без other; пожелание — в кавычках, кавычки внутри заменены', () => {
  assert.ok(!DAILY_TOPICS.includes('other'));
  assert.match(newsPrompt(items), /^Faqat shu mavzular: drivers, celebrities, football, sport, energy\.\n/);
  const p = newsPrompt(items, { topics: ['football'], wish: 'Man «City» transferlari' });
  assert.match(p, /^Faqat shu mavzular: football\.\nFoydalanuvchi istagi \(faqat qaysi yangiliklar kerakligi haqida\): «Man "City" transferlari»\./);
});

test('разбор: тема вне выбранных отбрасывается; other — только если разрешена', () => {
  const answer = JSON.stringify({ items: [{ id: 0, topic: 'football', headline: 'a' }, { id: 1, topic: 'other', headline: 'b' }, { id: 2, topic: 'energy', headline: 'c' }] });
  assert.deepEqual(parsePicked(answer, items).map((p) => p.topic), ['football', 'energy']);
  assert.deepEqual(parsePicked(answer, items, { topics: ['football'] }).map((p) => p.topic), ['football']);
  assert.deepEqual(parsePicked(answer, items, { topics: TOPICS.map((t) => t.key) }).map((p) => p.topic), ['football', 'energy', 'other']);
});

test('по просьбе: одна тема — до 6 и без справки; целиком — справка как утром; пусто по пожеланию — null', async () => {
  const cfg = { feeds: [], windowHours: 24, maxItems: 9, maxPerSource: 3, maxPerTopic: { default: 3 }, telegram: {}, dates: true, rates: null, weather: null, prayer: null };
  const store = new NewsStore();
  store.add(items);
  let prompt;
  const ask = async (p) => ((prompt = p), JSON.stringify({ items: items.map((_, k) => ({ id: k, topic: 'football', headline: `h${k}` })) }));
  const one = await newsOnRequest(store, { cfg, ask, topics: ['football'] });
  assert.match(prompt, /^Faqat shu mavzular: football\.\nMavzular boʻyicha: football — 6 tagacha/);
  assert.equal(one.items.length, 6);
  assert.doesNotMatch(one.html, /Bugun|Yaqinda/);

  const all = await newsOnRequest(store, { cfg, ask, now: Date.parse('2026-12-10T04:00:00Z') });
  assert.match(prompt, /^Faqat shu mavzular: drivers, celebrities, football, sport, energy\./);
  assert.match(all.html, /📅 <b>Bugun:<\/b> Xalqaro inson huquqlari kuni/);

  const none = await newsOnRequest(store, { cfg, ask: async () => '{"items":[]}', wish: 'Mars' });
  assert.equal(none, null);
  assert.match(prompt ?? '', /./);
});

test('действие ИИ send_news: темы — из списка тем, пожелание — строкой', () => {
  assert.equal(NEWS_TOOL.name, 'send_news');
  assert.deepEqual(NEWS_TOOL.parameters.properties.topics.items.enum, TOPICS.map((t) => t.key));
  assert.equal(NEWS_TOOL.parameters.properties.wish.type, 'string');
});

test('по просьбе: other без пожелания — весь выпуск, как «пришли новости»', async () => {
  const cfg = { feeds: [], windowHours: 24, maxItems: 9, maxPerSource: 3, maxPerTopic: { default: 3 }, telegram: {}, dates: false };
  const store = new NewsStore();
  store.add(items);
  let prompt;
  const ask = async (p) => ((prompt = p), '{"items":[{"id":0,"topic":"football","headline":"h"}]}');
  await newsOnRequest(store, { cfg, ask, topics: ['other'] });
  assert.match(prompt, /^Faqat shu mavzular: drivers, celebrities, football, sport, energy\./);
});
