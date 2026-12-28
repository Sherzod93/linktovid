// Свежие cookies YouTube для бота: каждый час открывает Chrome на рабочем компьютере, берёт cookies youtube.com и
// кладёт их на сервер (владелец, 25.12.2026: YouTube гасит выгруженные cookies через час-два).
// Свой профиль Chrome, а не обычный: cookies обычного Chrome зашифрованы для других программ, а в этом профиле вход
// только в отдельный аккаунт для бота.
//   node scripts/youtube-cookies.mjs login   — один раз: открыть этот профиль и войти в YouTube
//   node scripts/youtube-cookies.mjs login instagram — то же для Instagram: без входа он не отдаёт истории
//   node scripts/youtube-cookies.mjs         — обновить сейчас
//   node scripts/youtube-cookies.mjs auto    — то же, но не чаще раза в полчаса (так запускает планировщик)
// Куда класть — data/youtube-cookies.json (в git не едет): { "ssh": "root@…", "user": "…", "dir": "папка бота",
// "bin": "папки node и python3 через двоеточие" }.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROFILE = path.join(os.homedir(), '.linktovid-chrome');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'];
const STATE = path.join(root, 'data', 'youtube-cookies-state.json');
const LOG = path.join(root, 'data', 'youtube-cookies.log');
const HOME = 'https://www.youtube.com/';
const INSTAGRAM = 'https://www.instagram.com/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Только сам youtube.com: cookies остального Google серверу не нужны. */
export const onlyYoutube = (cookies) => cookies.filter((c) => /(^|\.)youtube\.com$/.test(c.domain));

/** Вошли ли в аккаунт: без этих cookies файл бесполезен. */
export const loggedIn = (cookies) => ['LOGIN_INFO', '__Secure-3PSID'].every((n) => cookies.some((c) => c.name === n && c.value));

export const onlyInstagram = (cookies) => cookies.filter((c) => /(^|\.)instagram\.com$/.test(c.domain));
/** Отпечаток входа Instagram (сам вход не хранится) или null — не вошли. Вход живёт месяцами: шлём, только когда сменился. */
export function instagramLogin(cookies) {
  const s = cookies.find((c) => c.name === 'sessionid' && c.value);
  return s ? crypto.createHash('sha256').update(s.value).digest('hex') : null;
}

/** Cookies в формате Netscape — его читает yt-dlp. */
export function toNetscape(cookies) {
  const line = (c) =>
    [`${c.httpOnly ? '#HttpOnly_' : ''}${c.domain}`, c.domain.startsWith('.') ? 'TRUE' : 'FALSE', c.path, c.secure ? 'TRUE' : 'FALSE', c.expires > 0 ? Math.floor(c.expires) : 0, c.name, c.value].join('\t');
  return `# Netscape HTTP Cookie File\n${cookies.map(line).join('\n')}\n`;
}

// планировщик запускает и при входе в Windows, и каждый час: два запуска подряд не нужны
const MIN_MINUTES = 30;
/** Обновляли совсем недавно? */
export const isFresh = (state, now = new Date()) => Boolean(state?.okAt) && now - new Date(state.okAt) < MIN_MINUTES * 60_000;

function log(text) {
  const line = `${new Date().toLocaleString('sv-SE')} ${text}`;
  console.log(line);
  fs.appendFileSync(LOG, `${line}\n`);
}

function chrome(args) {
  const exe = CHROME.find((p) => fs.existsSync(p));
  if (!exe) throw new Error('Chrome не найден');
  return spawn(exe, [`--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', ...args], { stdio: 'ignore', detached: true });
}

/** Открывает YouTube в профиле бота, ждёт загрузки и забирает cookies; Chrome потом закрывает. */
async function readCookies() {
  const portFile = path.join(PROFILE, 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true });
  // порт 0 — случайный свободный, слушает только этот компьютер и живёт, пока открыто окно
  const proc = chrome(['--remote-debugging-port=0', '--start-minimized', HOME]);
  let ws;
  try {
    for (let i = 0; !fs.existsSync(portFile); i++) {
      if (i > 60) throw new Error('Chrome не открылся: закройте окно этого профиля и повторите');
      await sleep(500);
    }
    await sleep(300);
    const [port, route] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
    ws = new WebSocket(`ws://127.0.0.1:${port}${route}`);
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('нет связи с Chrome')))));
    let n = 0;
    const waiting = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      const w = waiting.get(m.id);
      if (w) m.error ? w.no(new Error(m.error.message)) : w.ok(m.result);
    };
    const send = (method) => new Promise((ok, no) => (waiting.set(++n, { ok, no }), ws.send(JSON.stringify({ id: n, method }))));
    await sleep(12_000); // YouTube обновляет cookies уже после открытия страницы
    const { cookies } = await send('Storage.getCookies');
    // закрываем сразу: пока окно открыто, YouTube меняет cookies, и выгруженные перестают действовать
    await send('Browser.close').catch(() => {});
    return cookies;
  } finally {
    ws?.close();
    await sleep(1500);
    if (proc.exitCode === null) proc.kill();
  }
}

/** Команда на сервере; input — в её stdin (cookies не попадают ни в аргументы, ни в лог). */
function ssh(target, command, input = '') {
  return new Promise((resolve, reject) => {
    const p = spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', target, command], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(`ssh: ${(err || out).trim().slice(-300)}`))));
    p.stdin.end(input);
  });
}

function server() {
  const { ssh: target, user, dir, bin } = JSON.parse(fs.readFileSync(path.join(root, 'data', 'youtube-cookies.json'), 'utf8'));
  // значения подставляются в команду сервера — пропускаем только простые
  if (![target, user, dir, bin].every((v) => /^[\w@.:/-]+$/.test(v ?? '')) || target.startsWith('-')) throw new Error('data/youtube-cookies.json: неверные значения');
  return { target, user, dir, bin };
}

async function upload(text) {
  const { target, user, dir, bin } = server();
  // сначала во временный файл: оборвётся связь — прежние cookies останутся целы
  await ssh(target, `su -s /bin/bash ${user} -c 'cd ${dir} && umask 077 && cat > cookies-youtube.txt.new && grep -q LOGIN_INFO cookies-youtube.txt.new && mv cookies-youtube.txt.new cookies-youtube.txt'`, text);
  // проверка тем же загрузчиком, что у бота; free — платный сервис не трогаем
  const js = `import { download, cleanup } from "./src/downloader.js"; const r = await download({ url: "https://www.youtube.com/watch?v=jNQXAC9IVRw", source: "youtube" }, { free: true }); await cleanup(r.dir); console.log("OK"); process.exit(0);`;
  return ssh(target, `su -s /bin/bash ${user} -c 'cd ${dir} && PATH=${bin}:$PATH timeout 120 node --input-type=module'`, js);
}

/** Вход Instagram — на сервер; Instagram отвечает нам как вошедшим — true. */
async function uploadInstagram(text) {
  const { target, user, dir, bin } = server();
  await ssh(target, `su -s /bin/bash ${user} -c 'cd ${dir} && umask 077 && cat > cookies-instagram.txt.new && grep -q sessionid cookies-instagram.txt.new && mv cookies-instagram.txt.new cookies-instagram.txt'`, text);
  const js = `import fs from "node:fs"; const cookie = fs.readFileSync("cookies-instagram.txt", "utf8").split("\\n").map((l) => l.replace(/^#HttpOnly_/, "").split("\\t")).filter((f) => f.length === 7).map((f) => f[5] + "=" + f[6]).join("; "); const r = await fetch("${INSTAGRAM}", { headers: { cookie, "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36" }, signal: AbortSignal.timeout(30000) }); console.log(/"USER_ID":"[1-9]/.test(await r.text()) ? "OK" : "NO"); process.exit(0);`;
  return /OK/.test(await ssh(target, `su -s /bin/bash ${user} -c 'cd ${dir} && PATH=${bin}:$PATH timeout 60 node --input-type=module'`, js));
}

async function main(mode, site) {
  if (mode === 'login') {
    const ig = site === 'instagram';
    chrome([ig ? INSTAGRAM : HOME]).unref();
    console.log(`Открыт Chrome бота. Войдите в ${ig ? 'Instagram' : 'YouTube'} отдельным аккаунтом и закройте окно.`);
    return;
  }
  const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
  if (mode === 'auto' && isFresh(state)) return;
  const all = await readCookies();
  const save = (patch) => fs.writeFileSync(STATE, JSON.stringify(Object.assign(state, patch)));
  const insta = onlyInstagram(all);
  const login = instagramLogin(insta);
  if (login && login !== state.instagram) {
    // не вышло — YouTube всё равно обновляем
    await uploadInstagram(toNetscape(insta)).then(
      (ok) => {
        save({ instagram: login });
        log(ok ? 'вход Instagram обновлён, сервер видит аккаунт' : 'вход Instagram отправлен, но сервер отвечает как гостю');
      },
      (e) => log(`Instagram: ${e.message}`),
    );
  }
  const cookies = onlyYoutube(all);
  if (!loggedIn(cookies)) {
    log('в профиле бота нет входа в YouTube — на сервер ничего не отправлено, открываю окно для входа');
    chrome([HOME]).unref();
    process.exitCode = 2;
    return;
  }
  const answer = await upload(toNetscape(cookies));
  if (!/OK/.test(answer)) throw new Error('cookies на сервере, но пробное видео не скачалось');
  save({ okAt: new Date().toISOString() });
  log(`cookies обновлены (${cookies.length}), пробное видео на сервере скачалось`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2], process.argv[3])
    .catch((e) => {
      log(`ошибка: ${e.message}`);
      process.exitCode = 1;
    })
    .finally(() => setTimeout(() => process.exit(), 200));
}
