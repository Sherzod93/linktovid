// Загрузка с YouTube через платный сервис Vid Kraken (vidkraken.com/docs) — владелец, 24.12.2026: с адреса сервера
// YouTube требует вход, и cookies быстро истекают. Платится за объём: не меньше 20 МБ за видео, запрос длины — 1 МБ,
// неудачи и опрос готовности бесплатны. Ключ — VIDKRAKEN_API_KEY в .env. Запасной путь: только когда не смог yt-dlp.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const API = 'https://vidkraken.com/api/v2';

/** Что сказать человеку, когда дело в самом видео, а не в сервисе. */
const VIDEO_ERRORS = {
  AGE_RESTRICTED: 'Bu videoda yosh cheklovi bor — yuklab boʻlmaydi.',
  MEMBERS_ONLY: 'Bu video faqat kanal aʼzolari uchun.',
  PAYMENT_REQUIRED: 'Bu video pullik — yuklab boʻlmaydi.',
  PRIVATE_VIDEO: 'Bu video yopiq (shaxsiy).',
  VIDEO_PREMIERE: 'Bu video hali chiqmagan — premyeradan keyin yuboring.',
  VIDEO_PROCESSING: 'YouTube bu videoni hali qayta ishlayapti — keyinroq yuboring.',
  VIDEO_NOT_FOUND: 'Bunday video topilmadi yoki oʻchirilgan.',
  VIDEO_UNAVAILABLE: 'Bu video mavjud emas.',
  LIVE_STREAM_IN_PROGRESS: 'Jonli efir hali tugamagan — tugagach yuboring.',
};

/** Код видео из ссылки YouTube: watch, youtu.be, shorts, live, embed. */
export function videoId(url) {
  const m = /(?:[?&]v=|youtu\.be\/|\/(?:shorts|live|embed)\/)([\w-]{11})(?![\w-])/.exec(url);
  return m ? m[1] : null;
}

/** Качество по длине: длинное 720p вышло бы за лимит Telegram, а платим за каждый мегабайт. null — не влезет и после сжатия. */
export function formatFor(sec) {
  if (sec <= 300) return '720';
  if (sec <= 1320) return '480';
  return null;
}

const fail = (message, code) => Object.assign(new Error(`vidkraken: ${message}`), { code, human: VIDEO_ERRORS[code] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Остаток на счёте (запрос бесплатный): { mb, downloads } — счёт ограничен и объёмом, и числом загрузок.
 * Ключ не принят — нули; сервис не ответил — ошибка.
 */
export async function balance(key, { api = API, timeoutSec = 30 } = {}) {
  const res = await fetch(`${api}/me`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeoutSec * 1000) });
  if (res.status === 401 || res.status === 403) return { mb: 0, downloads: 0 };
  const b = res.ok ? (await res.json()).balances : null;
  if (!b?.bandwidth_mb) throw fail(`остаток не получен: ${res.status}`);
  const left = (x) => (!x || x.unlimited ? Infinity : Number(x.remaining) || 0);
  return { mb: left(b.bandwidth_mb), downloads: left(b.download_count) };
}

/** Хватит ли остатка хотя бы на одно видео: меньше 21 МБ за раз не списывают. */
export const enough = ({ mb, downloads }) => mb >= 21 && downloads >= 1;

/**
 * Скачивает видео в папку dir; возвращает { title, billedMb }. Ошибка: human — текст человеку, если дело в видео.
 * maxMb — больше не качаем; timeoutSec — на всё вместе.
 */
export async function vidkraken(url, dir, { key, maxMb, timeoutSec = 300, api = API, pollMs = 2000 }) {
  const id = videoId(url);
  if (!id) throw fail('не ссылка на видео');
  const signal = AbortSignal.timeout(timeoutSec * 1000);
  const call = async (route, body) => {
    const res = await fetch(api + route, {
      method: body ? 'POST' : 'GET',
      // ключ повтора: оборвалась связь — повтор не заведёт (и не оплатит) вторую загрузку
      headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }) },
      body: body && JSON.stringify(body),
      signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw fail(`${res.status} ${data.error ?? ''}`, data.code);
    return data;
  };
  const wait = async (route, done, failed) => {
    for (;;) {
      const job = await call(route);
      if (job.status === done) return job;
      if (job.status === failed) throw fail(job.error ?? 'не скачалось', job.errorCode);
      await sleep(pollMs);
      signal.throwIfAborted();
    }
  };

  const watch = `https://www.youtube.com/watch?v=${id}`; // ссылок /shorts/ в списке сервиса нет
  const info = await call('/info', { url: watch });
  const { result } = await wait(`/info/${encodeURIComponent(info.jobId)}`, 'success', 'failed');
  const format = formatFor(result.duration);
  if (!format) throw fail(`видео ${result.duration} с — слишком длинное`);

  const { jobId } = await call('/download', { url: watch, format });
  const job = await wait(`/download/${encodeURIComponent(jobId)}`, 'COMPLETED', 'FAILED');
  if (job.fileSize > maxMb * 1024 * 1024) throw fail(`файл ${job.fileSize} байт — больше лимита`);
  // ключ с файлом не отправляем: он нужен только самому API
  const file = await fetch(job.downloadUrl, { signal });
  if (!file.ok || !file.body) throw fail(`файл не отдан: ${file.status}`);
  let size = 0;
  const limit = new Transform({
    transform(chunk, _, next) {
      size += chunk.length;
      next(size > maxMb * 1024 * 1024 ? fail('файл больше лимита') : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(file.body), limit, fs.createWriteStream(path.join(dir, `0-${id}.mp4`)), { signal });
  return { title: job.title ?? '', billedMb: job.billedBandwidthMb ?? null };
}
