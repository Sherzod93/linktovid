// Загрузчик: пост Instagram с фото и видео, понятные тексты ошибок. Данные выдуманные, сети нет.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { humanError, parseItems, photosOf, videoFormat } from '../src/downloader.js';

const photo = { id: 'AAA_1-x', playlist_index: 1, formats: [], thumbnails: [
  { url: 'https://example.test/s.jpg', width: 150, height: 150 },
  { url: 'https://example.test/big.jpg', width: 1080, height: 1350 },
  { url: 'https://example.test/m.jpg', width: 320, height: 320 },
] };
const video = { id: 'BBB', playlist_index: 2, formats: [{ url: 'https://example.test/v.mp4' }], thumbnails: [{ url: 'https://example.test/cover.jpg', width: 720, height: 900 }] };

test('вывод yt-dlp: строка JSON на карточку, мусор и оборванная строка пропускаются', () => {
  const out = `[info] x\n${JSON.stringify(photo)}\n${JSON.stringify(video)}\n{"id":"обрыв`;
  assert.deepEqual(parseItems(out).map((d) => d.id), ['AAA_1-x', 'BBB']);
  assert.deepEqual(parseItems(undefined), []);
});

test('пост с фото и видео: фото берётся самым большим, обложка видео — не фото', () => {
  assert.deepEqual(photosOf([photo, video]), [{ name: '1-AAA_1-x.jpg', url: 'https://example.test/big.jpg' }]);
});

test('одиночное фото: номера карточки нет; без картинок — ничего', () => {
  assert.equal(photosOf([{ ...photo, playlist_index: null }])[0].name, '0-AAA_1-x.jpg');
  assert.deepEqual(photosOf([{ id: 'C', thumbnails: [] }]), []);
});

test('ошибка человеку — без текста yt-dlp и ссылки на GitHub', () => {
  for (const stderr of [
    'ERROR: [Instagram] X: No video formats found!; please report this issue on https://github.com/yt-dlp/yt-dlp/issues',
    'ERROR: [generic] something odd; please report this issue on https://github.com/yt-dlp/yt-dlp/issues',
  ]) assert.doesNotMatch(humanError({ stderr }), /ERROR|github|report/i);
});

test('YouTube: сначала качество, которое само влезает в лимит; Instagram — обычный выбор', () => {
  const yt = videoFormat('youtube', 720, 50);
  const usual = videoFormat('instagram', 720, 50);
  assert.doesNotMatch(usual, /filesize/);
  assert.ok(yt.endsWith(`/${usual}`), 'не нашлось — обычный выбор');
  const [v, a] = [...yt.matchAll(/filesize<(\d+)M/g)].map((m) => Number(m[1]));
  assert.ok(v + a < 50, 'видео и звук вместе меньше лимита');
});

test('история Instagram без входа — сказано, что нужен вход, а не «сайт не ответил»', () => {
  const stderr = 'ERROR: [instagram:story] 123: You need to log in to access this content. Use --cookies-from-browser or --cookies for the authentication.';
  assert.match(humanError({ stderr }), /hikoyalari/);
});
