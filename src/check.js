// Проверка загрузчика без Telegram: npm run check -- <ссылка>
import 'dotenv/config';
import { findLink, download, cleanup } from './downloader.js';

const link = findLink(process.argv[2] ?? '');
if (!link) {
  console.error('Использование: npm run check -- <ссылка YouTube или Instagram>');
  process.exit(1);
}
console.log('Источник:', link.source);
const res = await download(link);
console.log('Название:', res.title);
if (res.phones.length) console.log('Номер на видео:', res.phones.join(', '));
for (const f of res.files) console.log(`${f.kind}\t${f.sizeMb.toFixed(1)} МБ\t${f.path}`);
await cleanup(res.dir);
