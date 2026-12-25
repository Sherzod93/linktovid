// Vid Kraken: порядок запросов, качество по длине, ошибки. Вместо сервиса — свой сервер, данные выдуманные.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { balance, enough, formatFor, videoId, vidkraken } from '../src/vidkraken.js';

const URL_ = 'https://youtube.com/shorts/AAAAAAAAAAA?si=x';

async function fake(t, { duration = 60, failWith = null, status = 200, bytes = 1000 } = {}) {
  const seen = [];
  let polls = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ route: `${req.method} ${req.url}`, auth: req.headers.authorization, body: body && JSON.parse(body), idem: req.headers['idempotency-key'] });
      const json = (o, code = 200) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(o));
      if (status !== 200) return json({ error: 'limit', code: 'LIMIT_REACHED' }, status);
      if (req.url === '/file.mp4') return res.end(Buffer.alloc(bytes));
      if (req.method === 'POST') return json({ jobId: 'j1' });
      if (req.url === '/info/j1') return json({ status: 'success', result: { title: 'T', duration } });
      if (++polls < 3) return json({ status: 'IN_PROGRESS' });
      if (failWith) return json({ status: 'FAILED', errorCode: failWith });
      return json({ status: 'COMPLETED', title: 'Sinov', downloadUrl: `http://127.0.0.1:${server.address().port}/file.mp4`, billedBandwidthMb: 20 });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vk-'));
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { seen, dir, opts: { key: 'k', maxMb: 1, api: `http://127.0.0.1:${server.address().port}`, pollMs: 5, timeoutSec: 10 } };
}

test('код видео из разных ссылок', () => {
  for (const u of ['https://www.youtube.com/watch?app=x&v=AAAAAAAAAAA&t=5', 'https://youtu.be/AAAAAAAAAAA?si=1', URL_, 'https://www.youtube.com/live/AAAAAAAAAAA']) assert.equal(videoId(u), 'AAAAAAAAAAA', u);
  assert.equal(videoId('https://www.youtube.com/@kanal'), null);
});

test('скачивает: длина, загрузка, файл; ключ на сервер файлов не уходит', async (t) => {
  const { seen, dir, opts } = await fake(t);
  assert.deepEqual(await vidkraken(URL_, dir, opts), { title: 'Sinov', billedMb: 20 });
  assert.equal(fs.statSync(path.join(dir, '0-AAAAAAAAAAA.mp4')).size, 1000);
  const post = seen.find((s) => s.route === 'POST /download');
  assert.deepEqual(post.body, { url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', format: '720' });
  assert.ok(post.idem && post.auth === 'Bearer k');
  assert.equal(seen.at(-1).route, 'GET /file.mp4');
  assert.equal(seen.at(-1).auth, undefined);
});

test('слишком длинное видео не заказываем — за него пришлось бы заплатить', async (t) => {
  const { seen, dir, opts } = await fake(t, { duration: 3600 });
  await assert.rejects(vidkraken(URL_, dir, opts), /слишком длинное/);
  assert.ok(!seen.some((s) => s.route === 'POST /download'));
  assert.deepEqual([60, 300, 301, 1320, 1321].map(formatFor), ['720', '720', '480', '480', null]);
});

test('ошибки: видео закрыто — есть текст человеку; лимит кончился — нет', async (t) => {
  const a = await fake(t, { failWith: 'PRIVATE_VIDEO' });
  await assert.rejects(vidkraken(URL_, a.dir, a.opts), (e) => e.code === 'PRIVATE_VIDEO' && /yopiq/.test(e.human));
  const b = await fake(t, { status: 403 });
  await assert.rejects(vidkraken(URL_, b.dir, b.opts), (e) => e.code === 'LIMIT_REACHED' && !e.human);
});

test('файл больше лимита обрывается', async (t) => {
  const { dir, opts } = await fake(t, { bytes: 2 * 1024 * 1024 });
  await assert.rejects(vidkraken(URL_, dir, opts), /больше лимита/);
});

test('остаток на счёте: объём и число загрузок, безлимит, чужой ключ — нули, сбой — ошибка', async (t) => {
  let reply = [200, { balances: { bandwidth_mb: { remaining: 340, unlimited: false }, download_count: { remaining: 3, unlimited: false } } }];
  const server = http.createServer((req, res) => {
    assert.equal(req.url, '/me');
    assert.equal(req.headers.authorization, 'Bearer k');
    res.writeHead(reply[0], { 'content-type': 'application/json' }).end(JSON.stringify(reply[1]));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const ask = () => balance('k', { api: `http://127.0.0.1:${server.address().port}` });
  assert.deepEqual(await ask(), { mb: 340, downloads: 3 });
  reply = [200, { balances: { bandwidth_mb: { unlimited: true } } }];
  assert.deepEqual(await ask(), { mb: Infinity, downloads: Infinity });
  reply = [401, { code: 'UNAUTHORIZED' }];
  assert.deepEqual(await ask(), { mb: 0, downloads: 0 });
  assert.ok(enough({ mb: 340, downloads: 1 }));
  assert.ok(!enough({ mb: 9000, downloads: 0 }), 'объём есть, а загрузки кончились');
  assert.ok(!enough({ mb: 5, downloads: 3 }));
  reply = [500, {}];
  await assert.rejects(ask(), /остаток не получен/);
});
