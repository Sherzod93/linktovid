import youtubedl from 'youtube-dl-exec';
import ffmpegPath from 'ffmpeg-static';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { findPhones, burnPhones } from './phone.js';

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
 * Папку dir вызывающий удаляет сам через cleanup().
 */
export async function download({ url, source }) {
  if (source === 'instagram') url = await resolveShare(url);
  const dir = path.join(root, config.tempDir, crypto.randomUUID());
  await fs.mkdir(dir, { recursive: true });

  const h = config.maxHeight;
  const opts = {
    output: path.join(dir, '%(playlist_index|0)s-%(id)s.%(ext)s'),
    // mp4 с ограничением высоты; без ffmpeg-склейки, если есть готовый файл
    format: `bv*[height<=${h}][ext=mp4]+ba[ext=m4a]/b[height<=${h}][ext=mp4]/bv*[height<=${h}]+ba/b[height<=${h}]/b`,
    mergeOutputFormat: 'mp4',
    ffmpegLocation: ffmpegPath,
    maxFilesize: `${config.maxFileMb}M`,
    noWarnings: true,
    noProgress: true,
    restrictFilenames: true,
    printJson: true,
  };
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
  try {
    const out = await ytdlp.exec(url, opts, { timeout: config.downloadTimeoutSec * 1000 });
    const firstLine = String(out.stdout || '').split('\n').find((l) => l.trim().startsWith('{'));
    if (firstLine) ({ title = '', description = '' } = JSON.parse(firstLine));
  } catch (err) {
    await cleanup(dir);
    throw new Error(humanError(err));
  }

  const files = [];
  for (const name of (await fs.readdir(dir)).sort()) {
    const ext = path.extname(name).toLowerCase();
    const kind = VIDEO_EXT.has(ext) ? 'video' : PHOTO_EXT.has(ext) ? 'photo' : null;
    if (!kind) continue;
    const full = path.join(dir, name);
    const { size } = await fs.stat(full);
    files.push({ path: full, kind, sizeMb: size / 1024 / 1024 });
  }
  if (!files.length) {
    await cleanup(dir);
    throw new Error(`Fayl yuklanmadi: video ${config.maxFileMb} MB dan katta yoki mavjud emas boʻlishi mumkin.`);
  }
  const t1 = Date.now();
  const phones = source === 'instagram' && config.phoneSubtitle ? findPhones(description ?? '') : [];
  if (phones.length) await addPhones(files, phones);
  // секунды по шагам — в лог бота, чтобы было видно, где медленно
  const timing = { download: (t1 - t0) / 1000, phones: (Date.now() - t1) / 1000 };
  return { dir, title, phones, files, timing };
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

function humanError(err) {
  const text = `${err?.stderr ?? ''} ${err?.message ?? ''}`;
  if (/timed out|ETIMEDOUT|killed/i.test(text)) return 'Yuklash juda uzoq davom etdi — kutish vaqti tugadi.';
  if (/Sign in to confirm|age-restricted/i.test(text)) return 'YouTube kirishni talab qilyapti (botga tekshiruv yoki yosh cheklovi): YouTube cookies fayli kerak (README ga qarang).';
  if (/\[Instagram\].*(login|cookies|rate-limit|private|empty media)/i.test(text)) return 'Instagram videoni bermadi: post yopiq/oʻchirilgan yoki cookies fayli kerak (README ga qarang).';
  if (/unavailable|not available|removed|404/i.test(text)) return 'Video mavjud emas yoki oʻchirilgan.';
  if (/Unsupported URL/i.test(text)) return 'Bu havola qoʻllab-quvvatlanmaydi.';
  const line = text.split('\n').find((l) => l.includes('ERROR')) ?? text.trim().slice(0, 300);
  return `Yuklab boʻlmadi: ${line}`;
}
