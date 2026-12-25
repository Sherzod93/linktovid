// Проба приложения в браузере: node mobile/dev.mjs → http://127.0.0.1:3200/?fake — партнёр в соседней вкладке.
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { build } from './build.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const dir = build();
http
  .createServer(async (req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.resolve(dir, `.${name === '/' ? '/index.html' : name}`);
    const data = file.startsWith(dir + path.sep) ? await fs.readFile(file).catch(() => null) : null;
    res.writeHead(data ? 200 : 404, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(data ?? '');
  })
  .listen(3200, '127.0.0.1', () => console.log('http://127.0.0.1:3200/?fake'));
