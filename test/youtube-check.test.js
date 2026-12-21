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
