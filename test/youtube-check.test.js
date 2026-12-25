// Проверка YouTube по расписанию: сообщение владельцу только при смене «работает» ↔ «cookies истекли».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { youtubeWatch } from '../src/youtube-check.js';

const LOGIN = 'YouTube kirishni talab qilyapti (botga tekshiruv yoki yosh cheklovi): YouTube cookies fayli kerak (README ga qarang).';

test('сообщает один раз, когда cookies истекли, и один раз, когда заработало; перезапуск не повторяет', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytcheck-'));
  const stateFile = path.join(dir, 'state.json');
  const sent = [];
  let fail = null;
  const make = () => youtubeWatch({ stateFile, check: async () => { if (fail) throw new Error(fail); }, notify: async (t) => sent.push(t), log: () => {} });
  let tick = make();
  assert.equal(await tick(), true);
  assert.equal(sent.length, 0, 'работает с самого начала — молчим');
  fail = LOGIN;
  assert.equal(await tick(), false);
  assert.equal(await tick(), false);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /cookies eskirdi/);
  tick = make(); // перезапуск бота
  await tick();
  assert.equal(sent.length, 1, 'после перезапуска не повторяет');
  fail = 'Yuklash juda uzoq davom etdi — kutish vaqti tugadi.';
  assert.equal(await tick(), false, 'сбой сети — состояние прежнее');
  assert.equal(sent.length, 1);
  fail = null;
  assert.equal(await tick(), true);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /yana ishlayapti/);
  await fs.rm(dir, { recursive: true, force: true });
});

test('cookies истекли, но платный сервис качает — молчим; сообщаем, когда кончился и он', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytcheck-'));
  const stateFile = path.join(dir, 'state.json');
  const sent = [];
  const logs = [];
  let fail = null;
  let backup = async () => true;
  const tick = youtubeWatch({ stateFile, check: async () => { if (fail) throw new Error(fail); }, backup: () => backup(), notify: async (t) => sent.push(t), log: (...a) => logs.push(a.join(' ')) });
  await tick();
  fail = LOGIN;
  assert.equal(await tick(), true, 'людям видео качаются');
  await tick();
  assert.equal(sent.length, 0);
  assert.equal(logs.filter((l) => /платный сервис/.test(l)).length, 1, 'в логе один раз, а не каждый час');
  backup = async () => { throw new Error('нет связи'); };
  assert.equal(await tick(), true, 'сервис не ответил — не тревога');
  assert.equal(sent.length, 0);
  backup = async () => false;
  assert.equal(await tick(), false);
  await tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Vid Kraken/);
  backup = async () => true;
  assert.equal(await tick(), true);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /yana ishlayapti/);
  fail = null;
  await tick();
  assert.equal(sent.length, 2, 'cookies ожили — для людей ничего не изменилось');
  await fs.rm(dir, { recursive: true, force: true });
});
