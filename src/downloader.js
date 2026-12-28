import youtubedl from 'youtube-dl-exec';
import ffmpegPath from 'ffmpeg-static';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { findPhones, burnPhones } from './phone.js';
import { shrink } from './shrink.js';
import { vidkraken } from './vidkraken.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await fs.readFile(path.join(root, 'config.json'), 'utf8'));

// yt-dlp из youtube-dl-exec — zip-архив Python, и каждый запуск сначала его распаковывает:
// замер на сервере — 1,1–1,4 с только на старт. Распакованная копия с готовыми .pyc стартует за
// 0,3 с, это секунда на каждой ссылке. Копия лежит в data/yt-dlp-<размер>-<время файла> и
// пересоздаётся сама, когда npm обновит архив. Нет python3 (Windows) или не вышло — архив как был.
async function unpackedYtDlp() {
  if (process.platform === 'win32') return youtubedl;
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const run = promisify(execFile);
    const zip = path.join(root, 'node_modules', 'youtube-dl-exec', 'bin', 'yt-dlp');
    const st = await fs.stat(zip);
    const dir = path.join(root, 'data', `yt-dlp-${st.size}-${Math.round(st.mtimeMs)}`);
    const runner = path.join(dir, 'run');
    // exists() объявлена ниже и при загрузке модуля ещё недоступна — проверяем напрямую
    if (!(await fs.access(runner).then(() => true, () => false))) {
      const tmp = `${dir}.tmp-${process.pid}`;
      await fs.rm(tmp, { recursive: true, force: true });
      await run('python3', ['-m', 'zipfile', '-e', zip, tmp]);
      await run('python3', ['-m', 'compileall', '-q', tmp]);
      await fs.writeFile(path.join(tmp, 'run'), `#!/bin/sh\nexec python3 "${dir}" "$@"\n`, { mode: 0o755 });
      await fs.rename(tmp, dir);
      // старые копии от прежних версий — не нужны
      for (const name of await fs.readdir(path.join(root, 'data'))) {
        if (name.startsWith('yt-dlp-') && path.join(root, 'data', name) !== dir) await fs.rm(path.join(root, 'data', name), { recursive: true, force: true });
      }
    }
    await run(runner, ['--version']);
    return youtubedl.create(runner);
  } catch (e) {
    console.error(new Date().toISOString(), 'yt-dlp: распакованная копия не вышла, качаю архивом —', e.message);
    return youtubedl;
  }
}
const ytdlp = await unpackedYtDlp();

export { config };

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

const SOURCES = [
  { name: 'youtube', re: /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?|shorts\/|live\/|embed\/)|youtu\.be\/)/i },
  { name: 'instagram', re: /^https?:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv|stories|share)\//i },
];

/** Находит в тексте первую поддерживаемую ссылку. */
export function findLink(text = '') {
  for (const url of text.match(URL_RE) ?? []) {
    const src = SOURCES.find((s) => s.re.test(url));
    if (src) return { url, source: src.name };
  }
  return null;
}

/**
 * Ссылка «Поделиться» Instagram (/share/<код>) — переадресация на настоящий пост;
 * yt-dlp её не знает, поэтому раскрываем заранее. Не вышло — отдаём как есть.
 */
export async function resolveShare(url, fetchFn = fetch) {
  if (!/instagram\.com\/share\//i.test(url)) return url;
  try {
    const res = await fetchFn(url, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'user-agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(10_000),
    });
    const loc = res.headers.get('location');
    if (loc && /instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv|stories)\//i.test(loc)) return loc;
  } catch (e) {
    console.error(new Date().toISOString(), 'instagram share: не раскрылась —', e.message);
  }
  return url;
}

const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv']);
const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Скачивает медиа по ссылке во временную папку.
 * Возвращает { dir, title, phones, files: [{ path, kind: 'video'|'photo', sizeMb }] }.
 * Номер телефона из подписи поста Instagram накладывается на видео (config.phoneSubtitle).
 * Видео больше лимита Telegram сжимается под него; onShrink — сказать человеку, что это займёт время.
 * YouTube — сначала бесплатный yt-dlp, не вышло — платный vidkraken (есть ключ); free — только yt-dlp.
 * Папку dir вызывающий удаляет сам через cleanup().
 */
export async function download({ url, source }, { onShrink, free = false } = {}) {
  if (source === 'instagram') url = await resolveShare(url);
  const dir = path.join(root, config.tempDir, crypto.randomUUID());
  await fs.mkdir(dir, { recursive: true });

  // качаем и то, что больше лимита Telegram, — потом сожмём
  const maxMb = Math.max(config.maxFileMb, config.maxSourceMb ?? 0);
  const h = config.maxHeight;
  const opts = {
    output: path.join(dir, '%(playlist_index|0)s-%(id)s.%(ext)s'),
    // mp4 с ограничением высоты; без ffmpeg-склейки, если есть готовый файл
    format: videoFormat(source, h, config.maxFileMb),
    mergeOutputFormat: 'mp4',
    ffmpegLocation: ffmpegPath,
    maxFilesize: `${maxMb}M`,
    noWarnings: true,
    noProgress: true,
    restrictFilenames: true,
    printJson: true,
  };
  // пост Instagram бывает с фото: у фото нет видеоформатов, и без этого yt-dlp бросает весь пост вместе с видео
  if (source === 'instagram') opts.ignoreNoFormatsError = true;
  if (source === 'youtube') {
    opts.noPlaylist = true;
    // YouTube требует выполнять свой JS; deno не ставим — даём тот же node, что крутит бота
    opts.jsRuntimes = `node:${process.execPath}`;
  }
  const cookiesFile = config.cookiesFiles?.[source];
  // файл cookies необязателен: нет файла — качаем без входа. yt-dlp в конце перезаписывает файл
  // --cookies тем, что вернул сайт (18.12.2026 нашли cookies-youtube.txt «generated by yt-dlp» без
  // cookies входа), поэтому отдаём ему копию во временной папке, а свой файл не трогаем.
  if (cookiesFile && (await exists(path.resolve(root, cookiesFile)))) {
    opts.cookies = path.join(dir, 'cookies.txt');
    await fs.copyFile(path.resolve(root, cookiesFile), opts.cookies);
  }
  // прокси для сайта (config.proxy.youtube и т. п.) — когда сайт не пускает IP сервера
  if (config.proxy?.[source]) opts.proxy = config.proxy[source];

  let title = '';
  let description = '';
  const t0 = Date.now();
  let failed = null;
  let items = [];
  try {
    const out = await ytdlp.exec(url, opts, { timeout: config.downloadTimeoutSec * 1000 }).catch((err) => {
      // на фото yt-dlp завершается с ошибкой, хотя видео из того же поста уже скачаны, — берём то, что есть
      if (source !== 'instagram' || err.killed || !parseItems(err.stdout).length) throw err;
      failed = err;
      return err;
    });
    items = parseItems(out.stdout);
    if (items.length) ({ title = '', description = '' } = items[0]);
  } catch (err) {
    const text = explain(err);
    // yt-dlp не смог (чаще всего истекли cookies) — YouTube берём через платный сервис, если задан ключ
    const paid = source === 'youtube' && !free && process.env.VIDKRAKEN_API_KEY ? await viaVidkraken(url, dir, maxMb) : null;
    if (paid?.title === undefined) {
      await cleanup(dir);
      // дело в самом видео — сервис сказал точнее, чем yt-dlp со своим «нужны cookies»
      throw new Error(paid?.error?.human ?? text);
    }
    title = paid.title;
  }
  if (source === 'instagram') await Promise.all(photosOf(items).map((p) => savePhoto(p, dir)));

  const files = [];
  // порядок карточек поста — по номеру: «10-…» после «2-…»
  for (const name of (await fs.readdir(dir)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const ext = path.extname(name).toLowerCase();
    const kind = VIDEO_EXT.has(ext) ? 'video' : PHOTO_EXT.has(ext) ? 'photo' : null;
    if (!kind) continue;
    const full = path.join(dir, name);
    const { size } = await fs.stat(full);
    files.push({ path: full, kind, sizeMb: size / 1024 / 1024 });
  }
  if (!files.length) {
    await cleanup(dir);
    if (failed) throw new Error(explain(failed));
    throw new Error(`Fayl yuklanmadi: video ${maxMb} MB dan katta yoki mavjud emas boʻlishi mumkin.`);
  }
  const t1 = Date.now();
  const phones = source === 'instagram' && config.phoneSubtitle ? findPhones(description ?? '') : [];
  if (phones.length) await addPhones(files, phones);
  const t2 = Date.now();
  await fitTelegram(files, onShrink);
  // секунды по шагам — в лог бота, чтобы было видно, где медленно
  const timing = { download: (t1 - t0) / 1000, phones: (t2 - t1) / 1000, shrink: (Date.now() - t2) / 1000 };
  return { dir, title, phones, files, timing };
}

/** YouTube через платный сервис: { title } или { error }. */
async function viaVidkraken(url, dir, maxMb) {
  // куски, которые не докачал yt-dlp, не должны уйти человеку вместе с видео
  for (const name of await fs.readdir(dir)) if (name !== 'cookies.txt') await fs.rm(path.join(dir, name), { force: true });
  try {
    const { title, billedMb } = await vidkraken(url, dir, { key: process.env.VIDKRAKEN_API_KEY, maxMb, timeoutSec: config.downloadTimeoutSec });
    console.log(new Date().toISOString(), `vidkraken: скачано, списано ${billedMb} МБ`);
    return { title };
  } catch (error) {
    console.error(new Date().toISOString(), error.message, error.code ?? '');
    return { error };
  }
}

/**
 * Какое качество просить у yt-dlp. YouTube называет размер каждого варианта заранее, поэтому сначала берём лучший
 * из тех, что сами влезают в лимит (от 360p): 10 минут 720p60 — 100 МБ, и сжимать их — минуты работы сервера,
 * а готовые 480p скачиваются за секунды. Нет такого — обычный выбор, большое потом сожмём.
 */
export function videoFormat(source, h, limitMb) {
  const usual = `bv*[height<=${h}][ext=mp4]+ba[ext=m4a]/b[height<=${h}][ext=mp4]/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
  if (source !== 'youtube') return usual;
  // видео и звук вместе — 98 % лимита: остальное займут служебные данные mp4
  const v = Math.floor(limitMb * 0.76);
  const a = Math.floor(limitMb * 0.22);
  return `bv*[height<=${h}][height>=360][ext=mp4][filesize<${v}M]+ba[ext=m4a][filesize<${a}M]/${usual}`;
}

/** Сжимает видео, которые Telegram не примет из-за размера; не вышло — файл остаётся, бот скажет, что он велик. */
async function fitTelegram(files, onShrink) {
  const big = files.filter((f) => f.kind === 'video' && f.sizeMb > config.maxFileMb);
  if (big.length) onShrink?.();
  for (const f of big) {
    try {
      const out = await shrink(f.path, config.maxFileMb, { timeoutSec: config.downloadTimeoutSec * 2 });
      if (!out) continue;
      f.path = out;
      f.sizeMb = (await fs.stat(out)).size / 1024 / 1024;
    } catch (err) {
      console.error(new Date().toISOString(), 'видео не сжалось:', err.message);
    }
  }
}

/** Записи yt-dlp из его вывода: по одной строке JSON на карточку поста. */
export function parseItems(stdout) {
  const items = [];
  for (const line of String(stdout ?? '').split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    try {
      items.push(JSON.parse(line));
    } catch {
      /* оборванная строка — пропускаем */
    }
  }
  return items;
}

/** Фото поста: карточки без видеоформатов, у каждой — самая большая картинка. */
export function photosOf(items) {
  const area = (t) => (t.width ?? 0) * (t.height ?? 0);
  return items
    .filter((d) => !d.formats?.length && d.thumbnails?.length)
    .map((d) => ({ name: `${d.playlist_index ?? 0}-${String(d.id).replace(/[^\w-]/g, '')}.jpg`, url: d.thumbnails.reduce((a, b) => (area(b) > area(a) ? b : a)).url }));
}

/** Скачивает одно фото; не вышло — остальные карточки поста всё равно отправятся. */
async function savePhoto({ name, url }, dir) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await fs.writeFile(path.join(dir, name), Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    console.error(new Date().toISOString(), 'instagram: фото не скачалось —', e.message);
  }
}

/** Накладывает номер на каждое видео; не вышло — остаётся видео как было. */
async function addPhones(files, phones) {
  for (const f of files) {
    if (f.kind !== 'video') continue;
    try {
      f.path = await burnPhones(f.path, phones, { timeoutSec: config.downloadTimeoutSec });
      f.sizeMb = (await fs.stat(f.path)).size / 1024 / 1024;
    } catch (err) {
      console.error(new Date().toISOString(), 'номер на видео не наложен:', err.message);
    }
  }
}

/** Удаляет всё из временной папки — при старте, если прошлый запуск упал посреди загрузки. */
export async function cleanupAll() {
  await cleanup(path.join(root, config.tempDir));
}

const exists = (p) => fs.access(p).then(() => true, () => false);

export async function cleanup(dir) {
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

/** Текст ошибки человеку; полный текст yt-dlp — в лог бота. */
function explain(err) {
  console.error(new Date().toISOString(), 'yt-dlp:', String(err?.stderr || err?.message || err).trim().slice(0, 600));
  return humanError(err);
}

export function humanError(err) {
  const text = `${err?.stderr ?? ''} ${err?.message ?? ''}`;
  if (/timed out|ETIMEDOUT|killed/i.test(text)) return 'Yuklash juda uzoq davom etdi — kutish vaqti tugadi.';
  if (/Sign in to confirm|age-restricted/i.test(text)) return 'YouTube kirishni talab qilyapti (botga tekshiruv yoki yosh cheklovi): YouTube cookies fayli kerak (README ga qarang).';
  // истории Instagram показывает только вошедшим; вход на сервере погас — обычные видео при этом качаются
  if (/\[instagram:story\].*(log in|login|unreachable)/i.test(text)) return 'Instagram hikoyalari (stories) faqat akkauntga kirilganda ochiladi, botning kirishi esa eskirgan. Oddiy video va reels ishlaydi.';
  if (/\[Instagram\].*(login|cookies|rate-limit|private|empty media)/i.test(text)) return 'Instagram videoni bermadi: post yopiq/oʻchirilgan yoki cookies fayli kerak (README ga qarang).';
  if (/unavailable|not available|removed|404/i.test(text)) return 'Video mavjud emas yoki oʻchirilgan.';
  if (/Unsupported URL/i.test(text)) return 'Bu havola qoʻllab-quvvatlanmaydi.';
  if (/No video formats found|no video in this post/i.test(text)) return 'Bu postdan video ham, rasm ham olib boʻlmadi.';
  // сырой английский текст yt-dlp со ссылкой на GitHub в чат не шлём — он есть в логе
  return 'Yuklab boʻlmadi: sayt javob bermadi yoki havola notoʻgʻri. Birozdan keyin qayta urinib koʻring.';
}
