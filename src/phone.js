// Номер телефона из подписи поста — накладывается на видео строкой внизу кадра.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

// кусок из цифр с пробелами, дефисами, точками и скобками между ними; переносы строк не склеиваем
const CANDIDATE_RE = /(?<![\d+])\+?\(?\d[\d \t\-().]{7,20}\d(?!\d)/g;
// «1 200 000», «12.500.000» — похоже на цену, не на номер
const PRICE_RE = /^\d{1,3}(?:[ .,]\d{3})+$/;

/** Находит в тексте номера телефонов. Возвращает список строк для показа, без повторов. */
export function findPhones(text = '') {
  const out = [];
  for (const raw of text.match(CANDIDATE_RE) ?? []) {
    const s = raw.trim();
    const digits = s.replace(/\D/g, '');
    let shown = null;
    if (digits.length === 12 && digits.startsWith('998')) shown = uz(digits.slice(3));
    else if (digits.length === 9 && !PRICE_RE.test(s.replace(/^\+/, ''))) shown = uz(digits);
    else if (s.startsWith('+') && digits.length >= 10 && digits.length <= 13) shown = s.replace(/[ \t]+/g, ' ');
    if (shown && !out.includes(shown)) out.push(shown);
  }
  return out;
}

const uz = (d) => `+998 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 7)} ${d.slice(7)}`;

// Шрифт с латиницей и кириллицей — по имени семейства, libass ищет его сам (fontconfig / Windows).
const FONT = process.platform === 'win32' ? 'Arial' : 'DejaVu Sans';

/** Текст субтитров ASS: номера внизу по центру, белым на полупрозрачной чёрной плашке. */
export function phonesAss(phones, width, height) {
  // шрифт — по ширине кадра, чтобы «Tel: +998 90 123 45 67» влезал и в вертикальное видео
  const size = Math.round(Math.min(height / 20, width / 15));
  const text = phones.slice(0, 2).map((p) => `Tel: ${p}`).join('\\N');
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // BorderStyle 3 — плашка цвета OutlineColour; &H66 — 60% непрозрачности
    `Style: Phone,${FONT},${size},&H00FFFFFF,&H00FFFFFF,&H66000000,&H66000000,-1,0,0,0,100,100,0,0,3,${Math.max(4, Math.round(size / 4))},0,2,10,10,${Math.round(height / 12)},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,9:59:59.00,Phone,,0,0,0,,${text}`,
    '',
  ].join('\n');
}

/**
 * Перекодирует видео с номерами внизу кадра, по номеру в строке (не больше двух).
 * Номера рисуются фильтром ass (libass): фильтра drawtext нет в статической сборке ffmpeg 7
 * под Linux, а ass есть и там, и под Windows. ffmpeg запускается в папке видео и получает
 * имя файла субтитров без пути — так не нужно экранировать «C:» и «\» в описании фильтра.
 * Возвращает путь к новому файлу.
 */
export async function burnPhones(videoPath, phones, { timeoutSec = 300 } = {}) {
  const dir = path.dirname(videoPath);
  const base = path.parse(videoPath).name;
  const outPath = path.join(dir, `${base}.phone.mp4`);
  const assName = `${crypto.randomUUID()}.ass`;
  const { width, height } = await videoSize(videoPath);
  await fs.writeFile(path.join(dir, assName), phonesAss(phones, width, height), 'utf8');

  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', videoPath,
    '-vf', `ass=${assName}`,
    // superfast + crf 26: замер на сервере (ролик 78 с, 720×1280) — veryfast/23 19 с, superfast/26
    // 10–15 с при размере не больше оригинала; ultrafast быстрее, но файл в 1,5–3 раза больше
    '-c:v', 'libx264', '-preset', 'superfast', '-crf', '26', '-pix_fmt', 'yuv420p',
    '-c:a', 'copy', '-movflags', '+faststart',
    outPath,
  ];
  try {
    await run(ffmpegPath, args, timeoutSec * 1000, dir);
  } finally {
    await fs.rm(path.join(dir, assName), { force: true });
  }
  return outPath;
}

/** Размер кадра из строки потока, которую ffmpeg печатает для входного файла. */
async function videoSize(videoPath) {
  const err = await new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-hide_banner', '-i', videoPath], { stdio: ['ignore', 'ignore', 'pipe'] });
    let out = '';
    p.stderr.on('data', (d) => (out += d));
    p.on('error', reject);
    p.on('close', () => resolve(out)); // без выходного файла ffmpeg всегда завершается с ошибкой — это нормально
  });
  const m = err.match(/Video:.*?\b(\d{2,5})x(\d{2,5})\b/);
  if (!m) throw new Error('ffmpeg: не удалось узнать размер кадра');
  let [width, height] = [Number(m[1]), Number(m[2])];
  // повёрнутое видео с телефона: в потоке 1920x1080, а показывается 1080x1920
  if (/rotation of -?90|rotate\s*:\s*-?(90|270)/.test(err)) [width, height] = [height, width];
  return { width, height };
}

/** Запуск программы с ограничением по времени; nice — уступать процессор остальным (0…19). */
export function run(cmd, args, timeoutMs, cwd, nice = 0) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    if (nice && p.pid) {
      try {
        os.setPriority(p.pid, nice);
      } catch {
        /* не дали — работает с обычным приоритетом */
      }
    }
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', reject);
    p.on('close', (code) => {
      clearTimeout(t);
      code === 0 ? resolve() : reject(new Error(`ffmpeg: ${err.trim().slice(0, 300) || `код ${code}`}`));
    });
  });
}
