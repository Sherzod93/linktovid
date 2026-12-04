// Шахматный бот на Stockfish (пакет stockfish, вариант lite-single: WASM, ~1,7 МБ).
// Движок работает отдельным процессом — пока он думает, бот отвечает остальным чатам.
// Один процесс на всего бота, запросы — по очереди; упал или завис — перезапускается,
// а ход на этот раз делает встроенный перебор из ai.js.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { chessBotMove } from './ai.js';

const require = createRequire(import.meta.url);

/** Уровни силы: skill — Skill Level Stockfish (0–20), limit — сколько думать. */
export const CHESS_LEVELS = [
  { name: 'Oson', skill: 0, limit: 'depth 1' },
  { name: 'Oʻrtacha', skill: 5, limit: 'depth 5' },
  { name: 'Qiyin', skill: 10, limit: 'movetime 300' },
  { name: 'Juda qiyin', skill: 15, limit: 'movetime 700' },
  { name: 'Usta', skill: 20, limit: 'movetime 1500' },
];
export const DEFAULT_LEVEL = 2;

const TIMEOUT_MS = 10_000;

let engine = null; // { proc, onLine }
let queue = Promise.resolve();

function start() {
  const path = require('stockfish').findEngine('lite-single');
  const proc = spawn(process.execPath, [path], { stdio: 'pipe' });
  const e = { proc, onLine: null };
  let buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (d) => {
    buf += d;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const l of lines) e.onLine?.(l.trim());
  });
  proc.stderr.on('data', () => {});
  proc.on('exit', () => {
    if (engine === e) engine = null;
  });
  proc.stdin.on('error', () => {});
  // процесс движка не держит бота живым: ждём ответа — держит таймер запроса
  proc.unref();
  for (const s of [proc.stdin, proc.stdout, proc.stderr]) s.unref?.();
  proc.stdin.write('uci\n');
  engine = e;
  return e;
}

function ask(fen, level) {
  return new Promise((resolve, reject) => {
    const e = engine ?? start();
    const timer = setTimeout(() => {
      e.onLine = null;
      e.proc.kill(); // завис — следующий запрос поднимет новый процесс
      reject(new Error('stockfish: нет ответа'));
    }, TIMEOUT_MS);
    e.onLine = (line) => {
      const m = /^bestmove (\S+)/.exec(line);
      if (!m) return;
      clearTimeout(timer);
      e.onLine = null;
      resolve(m[1]);
    };
    e.proc.stdin.write(`setoption name Skill Level value ${level.skill}\nposition fen ${fen}\ngo ${level.limit}\n`);
  });
}

/** Ход для стороны, которая ходит: { from, to, promotion? } или null, если ходов нет. */
export function stockfishMove(fen, levelIndex = DEFAULT_LEVEL) {
  const level = CHESS_LEVELS[levelIndex] ?? CHESS_LEVELS[DEFAULT_LEVEL];
  const job = queue.then(async () => {
    try {
      const uci = await ask(fen, level);
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null; // «(none)» — ходов нет
      return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' };
    } catch (err) {
      console.error(err.message, '— ходит встроенный перебор');
      return chessBotMove(fen);
    }
  });
  queue = job.catch(() => {});
  return job;
}

/** Остановить движок (тесты, выход). */
export function stopStockfish() {
  engine?.proc.kill();
  engine = null;
}
