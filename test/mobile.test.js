// Приложение без интернета: сборка страниц и «сервер» игры внутри телефона — партия двух клиентов через сообщения.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from '../mobile/build.mjs';

let dir;
let createHost;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'www-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  build(path.join(dir, 'www'));
  ({ createHost } = await import(pathToFileURL(path.join(dir, 'www/core/host.js')).href));
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const ME = { id: 11, first_name: 'Bir' };
const PEER = { id: 22, first_name: 'Ikki' };

/** Два клиента: call(client, path, body) → ответ; views — что пришло в поток. */
function table() {
  const wait = new Map();
  const views = { me: [], peer: [] };
  const aims = { me: [], peer: [] };
  let n = 0;
  const host = createHost((client, m) => {
    m = JSON.parse(JSON.stringify(m)); // как по Bluetooth — только то, что ложится в JSON
    if (m.t === 'res') wait.get(`${client}:${m.id}`)?.(m);
    if (m.t === 'data' && m.chunk.startsWith('data: ')) views[client].push(JSON.parse(m.chunk.slice(6)));
    if (m.t === 'data' && m.chunk.startsWith('aim: ')) aims[client].push(JSON.parse(m.chunk.slice(5)));
  });
  const say = (t) => (client, p, body) =>
    new Promise((ok) => {
      const id = ++n;
      wait.set(`${client}:${id}`, ok);
      host.receive(client, client === 'me' ? ME : PEER, { t, id, path: p, body });
    });
  return { host, call: say('req'), open: say('open'), views, aims };
}

test('в собранных файлах нет ни интернета, ни модулей Node', () => {
  const www = path.join(dir, 'www');
  for (const f of fs.readdirSync(path.join(www, 'core'), { recursive: true }).filter((x) => x.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(www, 'core', f), 'utf8');
    for (const [, spec] of text.matchAll(/^(?:import|export)\b[^;]*?from\s+'([^']+)'/gm)) {
      assert.match(spec, /^\.\.?\//, `${f}: ${spec}`);
      assert.ok(fs.existsSync(path.resolve(www, 'core', path.dirname(f), spec)), `${f}: нет файла ${spec}`);
    }
  }
  const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /https?:\/\//);
  assert.ok(!fs.existsSync(path.join(www, 'admin.html')), 'страницы управления в приложении нет');
});

test('шашки вдвоём: вошли оба — партия идёт, ход виден партнёру, чужой ход не проходит', async () => {
  const t = table();
  const { body } = await t.call('me', '/api/party', { game: 'checkers' });
  const url = `/api/room/${body.id}`;
  assert.equal((await t.call('me', `${url}/join`)).body.phase, 'waiting');
  assert.equal((await t.call('peer', `${url}/join`)).body.phase, 'playing');
  await t.open('me', `${url}/stream`);
  await t.open('peer', `${url}/stream`);
  const side = Object.fromEntries(['me', 'peer'].map((c) => [t.views[c].at(-1).you.color, c]));
  const [first, second] = [side.w, side.b];
  assert.ok(first && second, 'у каждого свой цвет');
  assert.equal((await t.call(second, `${url}/resign`)).code, 200);
  assert.equal(t.views[first].at(-1).phase, 'over', 'сдача партнёра видна');
});

test('бильярд вдвоём: прицел и удар доходят до партнёра', async () => {
  const t = table();
  const { body } = await t.call('me', '/api/party', { game: 'billiards' });
  const url = `/api/room/${body.id}`;
  await t.call('me', `${url}/join`);
  assert.equal((await t.call('peer', `${url}/join`)).body.phase, 'playing', 'сели двое — начали сами');
  await t.open('peer', `${url}/stream`);
  await t.call('me', `${url}/aim`, { angle: 0.1, power: 0.5 });
  assert.equal(t.aims.peer.length, 1);
  assert.equal((await t.call('peer', `${url}/move`, { shot: { angle: 0, power: 1 } })).code, 409, 'не его ход');
  assert.equal((await t.call('me', `${url}/move`, { shot: { angle: 0, power: 1 } })).code, 200);
  assert.ok(t.views.peer.at(-1).last.frames.length > 10);
});

test('партнёру недоступны партии хозяина с ботом и создание столов; обрыв партию не рвёт', async () => {
  const t = table();
  const solo = (await t.call('me', '/api/solo', { game: 'checkers', level: 0 })).body;
  assert.equal((await t.call('peer', `/api/room/${solo.id}/join`)).code, 404);
  assert.equal((await t.open('peer', `/api/room/${solo.id}/stream`)).code, 404);
  assert.equal((await t.call('peer', '/api/party', { game: 'chess' })).code, 404);
  const { body } = await t.call('me', '/api/party', { game: 'chess' });
  const url = `/api/room/${body.id}`;
  await t.call('me', `${url}/join`);
  await t.call('peer', `${url}/join`);
  await t.open('peer', `${url}/stream`);
  t.host.drop('peer');
  const count = t.views.peer.length;
  await t.call('me', `${url}/join`);
  assert.equal(t.views.peer.length, count, 'ушедшему ничего не шлём');
  assert.equal((await t.call('peer', `${url}/join`)).body.phase, 'playing', 'вернулся в ту же партию');
});
