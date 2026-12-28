// Выгрузка cookies YouTube: формат файла, отбор сайта, проверка входа. Значения выдуманные.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instagramLogin, isFresh, loggedIn, onlyInstagram, onlyYoutube, toNetscape } from '../scripts/youtube-cookies.mjs';

const c = (o) => ({ domain: '.youtube.com', path: '/', secure: true, httpOnly: false, expires: -1, value: 'x', ...o });

test('формат Netscape: httpOnly, срок, сеансовые', () => {
  const text = toNetscape([c({ name: 'LOGIN_INFO', httpOnly: true, expires: 1800000000.7 }), c({ name: 'YSC', domain: 'www.youtube.com' })]);
  assert.equal(text, '# Netscape HTTP Cookie File\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1800000000\tLOGIN_INFO\tx\nwww.youtube.com\tFALSE\t/\tTRUE\t0\tYSC\tx\n');
});

test('на сервер — только youtube.com', () => {
  const all = [c({ name: 'a' }), c({ name: 'b', domain: '.google.com' }), c({ name: 'd', domain: 'www.youtube.com' }), c({ name: 'e', domain: '.notyoutube.com' })];
  assert.deepEqual(onlyYoutube(all).map((x) => x.name), ['a', 'd']);
});

test('без входа в аккаунт cookies не годятся', () => {
  assert.equal(loggedIn([c({ name: 'YSC' }), c({ name: 'LOGIN_INFO' })]), false);
  assert.equal(loggedIn([c({ name: '__Secure-3PSID' }), c({ name: 'LOGIN_INFO' })]), true);
});

test('не чаще раза в полчаса, но каждый час — да', () => {
  const now = new Date(2026, 11, 24, 9);
  assert.equal(isFresh({ okAt: new Date(2026, 11, 24, 8, 40).toISOString() }, now), true);
  assert.equal(isFresh({ okAt: new Date(2026, 11, 24, 8, 1).toISOString() }, now), false);
  assert.equal(isFresh({}, now), false);
});

test('Instagram: только его cookies, без входа — null, новый вход — другой отпечаток, сам вход не виден', () => {
  const s = (value, domain = '.instagram.com') => c({ name: 'sessionid', value, domain });
  assert.deepEqual(onlyInstagram([s('a'), s('b', '.notinstagram.com'), c({ name: 'z' })]).map((x) => x.value), ['a']);
  assert.equal(instagramLogin([c({ name: 'mid' })]), null);
  assert.notEqual(instagramLogin([s('vhod-1')]), instagramLogin([s('vhod-2')]));
  assert.doesNotMatch(instagramLogin([s('vhod-1')]), /vhod/);
});
