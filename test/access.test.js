// Доступ к боту и страница управления: группы, люди, отказы; API только владельцу (без сети и без файлов).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Access, addedChatIds, mailingOff, MAILINGS } from '../src/access.js';
import { createWebServer } from '../src/web/server.js';
import { signInitData } from '../src/web/auth.js';

test('группы и люди: config.json не снимается, отказ после разрешения исчезает', async () => {
  const a = new Access({ dir: null, configChats: [-100], owners: [1] });
  assert.ok(a.chatAllowed(-100) && a.userAllowed(1));
  assert.ok(!a.chatAllowed(-200) && !a.userAllowed(2));
  await a.reject('chat', -200, { title: 'Futbol', by: 'Ali' });
  await a.reject('user', 2, { title: 'Vali' });
  assert.deepEqual(a.list().rejected.map((r) => `${r.kind}:${r.id}`), ['user:2', 'chat:-200']);
  await a.allowChat(-200, 'Futbol');
  await a.allowUser(2, 'Vali');
  assert.ok(a.chatAllowed(-200) && a.userAllowed(2));
  assert.equal(a.list().rejected.length, 0);
  assert.equal(await a.denyChat(-100), false, 'группа из config.json');
  assert.equal(await a.denyUser(1), false, 'владелец');
  assert.equal(await a.denyChat(-200), true);
  assert.ok(!a.chatAllowed(-200));
  const l = a.list();
  assert.deepEqual(l.chats.map((c) => [c.id, c.fixed]), [[-100, true]]);
  assert.deepEqual(l.users.map((u) => [u.id, u.owner ?? false]), [[1, true], [2, false]]);
});

test('файлы: старый chats.json (числа) читается, новый — с названиями; cron видит оба', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'access-'));
  after(() => fs.rm(dir, { recursive: true, force: true }));
  const url = pathToFileURL(dir + path.sep);
  await fs.writeFile(new URL('chats.json', url), '[-300]');
  assert.deepEqual(await addedChatIds(new URL('chats.json', url)), [-300]);
  const a = new Access({ dir: url });
  await a.load();
  assert.ok(a.chatAllowed(-300));
  await a.allowChat(-400, 'Ish');
  const b = new Access({ dir: url });
  await b.load();
  assert.deepEqual(b.list().chats.map((c) => [c.id, c.title]), [[-300, null], [-400, 'Ish']]);
  assert.deepEqual(await addedChatIds(new URL('chats.json', url)), [-300, -400]);
});

test('API /api/admin: без подписи — 401, не владелец — 403, владелец меняет доступ', async () => {
  const TOKEN = '42:test-token';
  const access = new Access({ dir: null, owners: [99] });
  const admin = {
    list: async () => access.list(),
    act: async ({ action, kind, id }) => (action === 'allow' && kind === 'chat' ? (await access.allowChat(Number(id)), null) : 'nope'),
  };
  const server = createWebServer({ botToken: TOKEN, isOwner: (id) => id === 99, checkMember: async () => false, admin });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/admin`;
  const init = (id) => signInitData({ auth_date: Math.floor(Date.now() / 1000), user: { id, first_name: 'U' } }, TOKEN);
  const call = (id, body) =>
    fetch(base, { method: body ? 'POST' : 'GET', headers: { ...(id ? { Authorization: `tma ${init(id)}` } : {}), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  assert.equal((await call(null)).status, 401);
  assert.equal((await call(5)).status, 403);
  assert.equal((await call(5, { action: 'allow', kind: 'chat', id: -1 })).status, 403);
  assert.ok(!access.chatAllowed(-1), 'не владелец ничего не поменял');
  const ok = await call(99, { action: 'allow', kind: 'chat', id: -1 });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).chats.map((c) => c.id), [-1]);
  assert.equal((await call(99, { action: 'x', kind: 'chat', id: -1 })).status, 409);
});

test('отказ: новый — true (владельцу уведомление), повтор — false', async () => {
  const a = new Access({ dir: null });
  assert.equal(await a.reject('user', 7, { title: 'Ali' }), true);
  assert.equal(await a.reject('user', 7, { title: 'Ali' }), false, 'в ту же минуту');
  a.rejected.get('user:7').at -= 120e3;
  assert.equal(await a.reject('user', 7, { title: 'Ali' }), false, 'уже был в списке');
  await a.forget('user', 7);
  assert.equal(await a.reject('user', 7, { title: 'Ali' }), true, 'после «✕» — снова новый');
});

test('API /api/admin/photo: только владелец; нет фото — 404; есть — картинка', async () => {
  const TOKEN = '42:test-token';
  const admin = { list: async () => ({}), act: async () => null, photo: async (id) => (id === -5 ? Buffer.from('jpg') : null) };
  const server = createWebServer({ botToken: TOKEN, isOwner: (id) => id === 99, checkMember: async () => false, admin });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/admin/photo`;
  const get = (uid, id) => fetch(`${base}?id=${id}`, { headers: uid ? { Authorization: `tma ${signInitData({ auth_date: Math.floor(Date.now() / 1000), user: { id: uid, first_name: 'U' } }, TOKEN)}` } : {} });
  assert.equal((await get(null, -5)).status, 403);
  assert.equal((await get(5, -5)).status, 403);
  assert.equal((await get(99, -6)).status, 404);
  assert.equal((await get(99, 'x')).status, 400);
  const ok = await get(99, -5);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/jpeg');
  assert.equal(await ok.text(), 'jpg');
});

test('рассылки: по умолчанию включены, выключенное помнится в файле и видно cron', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mailing-'));
  after(() => fs.rm(dir, { recursive: true, force: true }));
  const url = pathToFileURL(dir + path.sep);
  const a = new Access({ dir: url, configChats: [-100] });
  await a.allowChat(-200, 'Ish');
  assert.deepEqual(a.list().chats.map((c) => [c.id, c.news, c.morning]), [[-100, true, true], [-200, true, true]]);
  await a.setMailing(-100, 'news', false);
  await a.setMailing(-200, 'morning', false);
  const b = new Access({ dir: url, configChats: [-100] });
  await b.load();
  assert.deepEqual(b.list().chats.map((c) => [c.id, c.news, c.morning]), [[-100, false, true], [-200, true, false]]);
  assert.deepEqual([...(await mailingOff(new URL('mailing.json', url), 'news'))], [-100]);
  assert.deepEqual([...(await mailingOff(new URL('mailing.json', url), 'morning'))], [-200]);
  await b.setMailing(-100, 'news', true);
  assert.deepEqual(JSON.parse(await fs.readFile(new URL('mailing.json', url), 'utf8')), [{ id: -200, morning: false }]);
  assert.deepEqual([...(await mailingOff(new URL('nope.json', url), 'news'))], [], 'нет файла — всё включено');
});

test('каждый переключатель рассылки сохраняется: выключен — и после перезапуска, и в списке для страницы', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mailing-'));
  after(() => fs.rm(dir, { recursive: true, force: true }));
  const url = pathToFileURL(dir + path.sep);
  for (const kind of MAILINGS) {
    const a = new Access({ dir: url, configChats: [-100] });
    await a.load();
    await a.setMailing(-100, kind, false);
    const b = new Access({ dir: url, configChats: [-100] });
    await b.load();
    assert.equal(b.mailingOn(-100, kind), false, kind);
    assert.equal(b.list().chats[0][kind], false, kind);
    await b.setMailing(-100, kind, true);
    assert.equal(b.mailingOn(-100, kind), true, kind);
  }
  // переключатели на странице и в списке — одни и те же
  const page = await fs.readFile(new URL('../public/admin.js', import.meta.url), 'utf8');
  assert.deepEqual([...page.matchAll(/\{ what: '(\w+)'/g)].map((m) => m[1]), MAILINGS);
});
