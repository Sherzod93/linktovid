// Видео больше лимита Telegram (боту — 50 МБ) сжимается под этот лимит. Скачиваем ролики
// до config.maxSourceMb, а отправить файл больше 50 МБ обычный Bot API не даёт.
import { spawn } from 'node:child_process';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { run } from './phone.js';

const AUDIO_KBPS = 96;
const MAX_KBPS = 2500; // выше для 720p незачем
const MIN_KBPS = 200; // ниже — уже каша, честнее отказать
const SMALL_BELOW = 1000; // битрейта мало для 720p — уменьшаем кадр до 480: и чётче, и сжимается быстрее

/** Как сжать видео длиной sec, чтобы файл вышел не больше targetMb: { kbps, small } или null — слишком длинное. */
export function shrinkPlan(sec, targetMb) {
  if (!(sec > 0)) return null;
  // 6 % — запас: кодировщик держит битрейт в среднем, плюс служебные данные mp4
  const kbps = Math.floor((targetMb * 1024 * 1024 * 8 * 0.94) / 1000 / sec - AUDIO_KBPS);
  if (kbps < MIN_KBPS) return null;
  return { kbps: Math.min(kbps, MAX_KBPS), small: kbps < SMALL_BELOW };
}

/** «Duration: 00:02:57.12» из вывода ffmpeg → секунды; нет — 0. */
export function parseDuration(text) {
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

const duration = (file) =>
  new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-hide_banner', '-i', file], { stdio: ['ignore', 'ignore', 'pipe'] });
    let out = '';
    p.stderr.on('data', (d) => (out += d));
    p.on('error', reject);
    p.on('close', () => resolve(parseDuration(out)));
  });

// сжатие занимает все ядра сервера — два ролика разом не жмём, иначе встанут и игры, и ответы бота
let tail = Promise.resolve();

/** Сжимает видео под targetMb; возвращает путь к новому файлу или null, если видео слишком длинное. */
export function shrink(file, targetMb, { timeoutSec = 300 } = {}) {
  const job = tail.then(async () => {
    const plan = shrinkPlan(await duration(file), targetMb);
    if (!plan) return null;
    const out = path.join(path.dirname(file), `${path.parse(file).name}.small.mp4`);
    await run(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', file,
      ...(plan.small ? ['-vf', "scale='if(lt(iw,ih),min(480,iw),-2)':'if(lt(iw,ih),-2,min(480,ih))'"] : []),
      '-fpsmax', '30', // 60 кадров сжимаются вдвое дольше, а при таком битрейте выглядят хуже
      '-c:v', 'libx264', '-preset', 'superfast', '-b:v', `${plan.kbps}k`, '-maxrate', `${Math.round(plan.kbps * 1.3)}k`, '-bufsize', `${plan.kbps * 2}k`,
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`, '-ac', '2', '-movflags', '+faststart', out,
    ], timeoutSec * 1000, path.dirname(file), 10);
    return out;
  });
  tail = job.catch(() => {});
  return job;
}
