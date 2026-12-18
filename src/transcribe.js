// Речь в текст своими силами, без ИИ: программа tools/stt (на tinyasr — модели Zipformer INT4, узбекский
// и русский; язык выбирает tinylid). ffmpeg переводит любой звук или видео в моно 16 кГц f32, stt печатает
// одну строку JSON. Настройка — config.stt (null — выключено); нет программы на диске — тоже выключено.
// Распознаём по одному файлу за раз: сервер небольшой, а бот за это время отвечает на остальное.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import ffmpegPath from 'ffmpeg-static';

// модель пишет узбекскую латиницу по-турецки (ö, ğ, ş, ç) — переводим в принятую: oʻ, gʻ, sh, ch
const LATIN = { ö: 'oʻ', Ö: 'Oʻ', ğ: 'gʻ', Ğ: 'Gʻ', ş: 'sh', Ş: 'Sh', ç: 'ch', Ç: 'Ch' };
export const uzLatin = (text) => text.replace(/[öÖğĞşŞçÇ]/g, (c) => LATIN[c]);

export async function sttReady(cfg) {
  if (!cfg?.bin) return false;
  return fs.access(cfg.bin).then(() => true, () => false);
}

let queue = Promise.resolve();

/** Файл (голосовое, аудио, видео) → { lang, text, duration }. Ошибка — исключение. */
export function transcribe(file, cfg) {
  const job = queue.then(() => run(file, cfg));
  queue = job.catch(() => {});
  return job;
}

function run(file, cfg) {
  return new Promise((resolve, reject) => {
    const maxSec = cfg.maxSec ?? 600;
    const ff = spawn(ffmpegPath, ['-v', 'error', '-t', String(maxSec), '-i', file, '-vn', '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const args = ['--threads', String(cfg.threads ?? 2), '--vad', cfg.vad];
    if (cfg.lid) args.push('--lid', cfg.lid);
    for (const [lang, spec] of Object.entries(cfg.models ?? {})) args.push('--model', `${lang}=${spec}`);
    const stt = spawn(cfg.bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    ff.stdout.pipe(stt.stdin);
    stt.stdin.on('error', () => {}); // stt упал раньше, чем ffmpeg дописал
    let out = '';
    let err = '';
    stt.stdout.on('data', (d) => (out += d));
    stt.stderr.on('data', (d) => (err += d));
    ff.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => {
      ff.kill('SIGKILL');
      stt.kill('SIGKILL');
    }, (cfg.timeoutSec ?? 300) * 1000);
    ff.on('error', reject);
    stt.on('error', reject);
    stt.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`stt: ${err.trim().slice(-300) || `код ${code}`}`));
      try {
        const r = JSON.parse(out.trim().split('\n').pop());
        resolve({ ...r, text: r.lang === 'uz' ? uzLatin(r.text) : r.text });
      } catch {
        reject(new Error(`stt: непонятный ответ ${out.slice(0, 200)}`));
      }
    });
  });
}
