// Номер телефона из подписи поста — накладывается на видео строкой внизу кадра.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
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

// шрифт с латиницей и кириллицей; не нашли — ffmpeg берёт свой через fontconfig
const FONTS = [
  'C:/Windows/Fonts/arialbd.ttf',
  'C:/Windows/Fonts/arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
];
let fontFile;
async function findFont() {
  if (fontFile !== undefined) return fontFile;
  fontFile = null;
  for (const f of FONTS) if (await fs.access(f).then(() => true, () => false)) return (fontFile = f);
  return fontFile;
}

// значение опции фильтра: «:» и «\» экранируются, всё — в одинарных кавычках
const filterValue = (s) => `'${s.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;

/**
 * Перекодирует видео с номерами внизу кадра, по номеру в строке (не больше двух).
 * Текст берётся из файлов рядом с видео — так в нём не нужно экранировать знаки фильтра.
 * Возвращает путь к новому файлу.
 */
export async function burnPhones(videoPath, phones, { timeoutSec = 300 } = {}) {
  const dir = path.dirname(videoPath);
  const base = path.parse(videoPath).name;
  const outPath = path.join(dir, `${base}.phone.mp4`);
  const font = await findFont();

  // шрифт — по ширине кадра, чтобы «Tel: +998 90 123 45 67» влезал и в вертикальное видео
  const size = 'min(h/20\\,w/15)';
  const lines = phones.slice(0, 2);
  const textFiles = [];
  const filters = [];
  for (const [i, phone] of lines.entries()) {
    const textFile = path.join(dir, `${base}.phone${i}.txt`);
    await fs.writeFile(textFile, `Tel: ${phone}`, 'utf8');
    textFiles.push(textFile);
    const fromBottom = lines.length - 1 - i; // нижняя строка — последний номер
    filters.push('drawtext=' + [
      font && `fontfile=${filterValue(font)}`,
      `textfile=${filterValue(textFile)}`,
      `fontsize=${size}`,
      'fontcolor=white',
      'box=1',
      'boxcolor=black@0.6',
      'boxborderw=10',
      'x=(w-text_w)/2',
      `y=h-h/12-(${fromBottom + 1})*(${size})*1.5`,
    ].filter(Boolean).join(':'));
  }

  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', videoPath,
    '-vf', filters.join(','),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-c:a', 'copy', '-movflags', '+faststart',
    outPath,
  ];
  try {
    await run(ffmpegPath, args, timeoutSec * 1000);
  } finally {
    for (const f of textFiles) await fs.rm(f, { force: true });
  }
  return outPath;
}

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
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
