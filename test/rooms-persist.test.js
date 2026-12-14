// Комнаты переживают перезапуск: один процесс играет и выходит, второй загружает файл и играет дальше.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const rooms = new URL('../src/web/rooms.js', import.meta.url).href;
const run = (code, file) =>
  JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import * as R from ${JSON.stringify(rooms)};\n${code}`], { env: { ...process.env, ROOMS_FILE: file }, encoding: 'utf8' }).trim().split('\n').at(-1));

test('комнаты: шахматы, шашки и мафия после перезапуска — та же позиция, ходы и откат работают', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-'));
  const file = path.join(dir, 'rooms.json');
  try {
    const before = run(`
      R.persistRooms(process.env.ROOMS_FILE);
      const ch = R.createRoom({ game: 'chess', chatId: -5 });
      R.join(ch, { id: 1, first_name: 'Bir' }); R.join(ch, { id: 2, first_name: 'Ikki' });
      R.act(ch, ch.colors.w, { from: 'e2', to: 'e4' });
      const ck = R.createRoom({ game: 'checkers', chatId: -5 });
      R.join(ck, { id: 1, first_name: 'Bir' }); R.join(ck, { id: 2, first_name: 'Ikki' });
      const mf = R.createRoom({ game: 'mafia', chatId: -5 });
      for (const id of [1, 2, 3, 4]) R.join(mf, { id, first_name: 'U' + id });
      R.start(mf, 1);
      console.log(JSON.stringify({ ch: ch.id, fen: ch.state.c.fen(), w: ch.colors.w, ck: ck.id, board: ck.state.b, mf: mf.id, alive: [...mf.state.alive], phase: mf.state.phase }));
      process.exit(0);`, file);
    assert.ok(fs.existsSync(file), 'файл записан при выходе');

    const after = run(`
      R.persistRooms(process.env.ROOMS_FILE);
      const ch = R.getRoom(${JSON.stringify(before.ch)});
      const ck = R.getRoom(${JSON.stringify(before.ck)});
      const mf = R.getRoom(${JSON.stringify(before.mf)});
      const fen = ch.state.c.fen();
      const black = ch.colors.b;
      const moved = R.act(ch, black, { from: 'e7', to: 'e5' });
      const undo = R.undo(ch, black);
      const view = R.view(ch, 1);
      console.log(JSON.stringify({ fen, moved, undo, ask: Boolean(ch.undoAsk), names: view.players.w.name + '/' + view.players.b.name,
        board: ck.state.b, captured: ck.state.captured instanceof Set, alive: [...mf.state.alive], phase: mf.state.phase, votes: mf.state.votes instanceof Map }));
      process.exit(0);`, file);
    assert.equal(after.fen, before.fen, 'шахматы: позиция та же');
    assert.equal(after.moved, null, 'шахматы: ход после перезапуска принят');
    assert.equal(after.undo, null);
    assert.equal(after.ask, true, 'запрос отката работает');
    assert.match(after.names, /Bir|Ikki/);
    assert.deepEqual(after.board, before.board, 'шашки: доска та же');
    assert.equal(after.captured, true, 'Set восстановлен');
    assert.deepEqual(after.alive, before.alive, 'мафия: живые те же');
    assert.equal(after.phase, before.phase);
    assert.equal(after.votes, true, 'Map восстановлен');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
