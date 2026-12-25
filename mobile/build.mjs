// Собирает страницы приложения в mobile/build/www: экраны игр из public/, правила из src/ и части приложения.
//   node mobile/build.mjs
// Сборщика нет намеренно: файлы копируются как есть, меняются только пути импортов, которых в телефоне нет.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GAMES = ['ai', 'billiards', 'bowling', 'bura', 'checkers', 'chess', 'chess-clock', 'mafia-core', 'quiz', 'quiz-ai', 'quiz-history', 'util'];

export function build(out = path.join(root, 'mobile', 'build', 'www')) {
  fs.rmSync(out, { recursive: true, force: true });
  const from = (...p) => path.join(root, ...p);
  const to = (...p) => path.join(out, ...p);
  for (const d of ['core/web', 'core/games']) fs.mkdirSync(to(d), { recursive: true });
  fs.cpSync(from('public'), out, { recursive: true, filter: (f) => !/admin\.(html|css|js)$/.test(f) });

  const code = (src, dst) => {
    const up = '../'.repeat(dst.split('/').length - 2) || './'; // от файла до папки core
    const text = fs
      .readFileSync(src, 'utf8')
      .replace(/(from\s+|import\s+)'chess\.js'/g, `$1'${up}chess-lib.js'`)
      .replace(/(from\s+|import\s+)'node:[\w/]+'/g, `$1'${up}stub.js'`);
    fs.writeFileSync(to(dst), text);
  };
  for (const g of GAMES) code(from('src/games', `${g}.js`), `core/games/${g}.js`);
  for (const w of ['rooms', 'adapters', 'api']) code(from('src/web', `${w}.js`), `core/web/${w}.js`);
  code(from('mobile/core/stockfish.js'), 'core/games/stockfish.js');
  code(from('mobile/core/ai-stub.js'), 'core/ai.js');
  for (const f of ['polyfill', 'stub', 'host', 'worker']) code(from('mobile/core', `${f}.js`), `core/${f}.js`);
  fs.copyFileSync(from('node_modules/chess.js/dist/esm/chess.js'), to('core/chess-lib.js'));
  for (const f of ['boot.js', 'client.js', 'link.js', 'app.css']) fs.copyFileSync(from('mobile/web', f), to(f));

  let html = fs.readFileSync(to('index.html'), 'utf8');
  const swap = (re, text) => {
    if (!re.test(html)) throw new Error(`index.html: не найдено ${re}`);
    html = html.replace(re, text);
  };
  swap(/<script src="https:\/\/telegram\.org[^>]*><\/script>/, '<link rel="stylesheet" href="app.css">');
  swap(/<script type="module" src="app\.js[^"]*"><\/script>/, '<script type="module" src="boot.js"></script>');
  fs.writeFileSync(to('index.html'), html);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log('Собрано:', build());
