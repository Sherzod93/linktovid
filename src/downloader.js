import youtubedl from 'youtube-dl-exec';
import ffmpegPath from 'ffmpeg-static';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await fs.readFile(path.join(root, 'config.json'), 'utf8'));

export { config };

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

const SOURCES = [
  { name: 'youtube', re: /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?|shorts\/|live\/|embed\/)|youtu\.be\/)/i },
  { name: 'instagram', re: /^https?:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv|stories)\//i },
];

/** Находит в тексте первую поддерживаемую ссылку. */
export function findLink(text = '') {
  for (const url of text.match(URL_RE) ?? []) {
    const src = SOURCES.find((s) => s.re.test(url));
    if (src) return { url, source: src.name };
  }
  return null;
}

const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv']);
const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Скачивает медиа по ссылке во временную папку.
 * Возвращает { dir, title, files: [{ path, kind: 'video'|'photo', sizeMb }] }.
 * Папку dir вызывающий удаляет сам через cleanup().
 */
export async function download({ url, source }) {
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
  // файл cookies необязателен: нет файла — качаем без входа
  if (cookiesFile && (await exists(path.resolve(root, cookiesFile)))) {
    opts.cookies = path.resolve(root, cookiesFile);
  }

  let title = '';
  try {
    const out = await youtubedl.exec(url, opts, { timeout: config.downloadTimeoutSec * 1000 });
    const firstLine = String(out.stdout || '').split('\n').find((l) => l.trim().startsWith('{'));
    if (firstLine) title = JSON.parse(firstLine).title ?? '';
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
    throw new Error(`Файл не скачался: видео, вероятно, больше ${config.maxFileMb} МБ или недоступно.`);
  }
  return { dir, title, files };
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
  if (/timed out|ETIMEDOUT|killed/i.test(text)) return 'Слишком долго качается — превышено время ожидания.';
  if (/Sign in to confirm|age-restricted/i.test(text)) return 'YouTube требует вход (проверка на бота или возрастное ограничение): нужен файл cookies YouTube (см. README).';
  if (/\[Instagram\].*(login|cookies|rate-limit|private|empty media)/i.test(text)) return 'Instagram не отдал видео: пост закрытый/удалён или нужен файл cookies (см. README).';
  if (/unavailable|not available|removed|404/i.test(text)) return 'Видео недоступно или удалено.';
  if (/Unsupported URL/i.test(text)) return 'Эта ссылка не поддерживается.';
  const line = text.split('\n').find((l) => l.includes('ERROR')) ?? text.trim().slice(0, 300);
  return `Не удалось скачать: ${line}`;
}
