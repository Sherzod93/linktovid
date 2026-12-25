// Начало приложения: стартовый экран, «сервер» игры в фоновом потоке, партнёр по Bluetooth. Сама игра — public/app.js,
// та же, что в Telegram: ей подставлены запросы (client.js) и то немногое, что она берёт у Telegram.
import { createClient } from './client.js';
import { createLink } from './link.js';

const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls ?? '', textContent: text ?? '' });
const button = (text, onclick, cls) => Object.assign(el('button', cls, text), { onclick });
const GAMES = [['checkers', '⚪ Shashka'], ['chess', '♟ Shaxmat'], ['billiards', '🎱 Bilyard'], ['bowling', '🎳 Bouling'], ['bura', '🃏 Bura']];

// вкладки браузера делят localStorage: для пробы вдвоём (?fake) номер игрока — в памяти вкладки
const keep = new URLSearchParams(location.search).has('fake') ? sessionStorage : localStorage;
const newId = () => String(1 + Math.floor(Math.random() * 1e12));
if (!keep.getItem('appId')) keep.setItem('appId', newId());
const id = Number(keep.getItem('appId')); // постоянный: вернулся после обрыва — тот же игрок
const me = () => ({ id, first_name: localStorage.getItem('appName') || 'Oʻyinchi' });

// ---------- игра: кто «сервер» ----------
let role = 'host'; // host — игра считается здесь; guest — у партнёра
let peer = null; // партнёр: { id, first_name }
let party = null; // общий стол: { room, game }
let playing = false;
const worker = gameHost(({ data }) => (data.client === 'me' ? client.receive(data.msg) : link?.send(data.msg)));
const client = createClient((msg) => {
  if (role === 'host') return worker.postMessage({ client: 'me', user: me(), msg });
  if (!peer) throw new Error('Sherik bilan aloqa yoʻq.');
  link.send(msg);
});

/** «Сервер» игры в фоновом потоке; не запустился (старый WebView) — в самой странице. */
function gameHost(onmessage) {
  const early = []; // пришло, пока ждём запуска
  let to = (m) => early.push(m);
  const ready = (fn) => {
    to = fn;
    early.splice(0).forEach(fn);
  };
  const w = new Worker(new URL('./core/worker.js', import.meta.url), { type: 'module' });
  w.onmessage = (e) => (e.data.ready ? ready((m) => w.postMessage(m)) : onmessage(e));
  w.onerror = async (e) => {
    console.error('фоновый поток:', e.message);
    w.onerror = null;
    await import('./core/polyfill.js');
    const { createHost } = await import('./core/host.js');
    const host = createHost((to, msg) => onmessage({ data: { client: to, msg } }));
    ready((m) => (m.drop ? host.drop(m.drop) : host.receive(m.client, m.user, m.msg)));
  };
  return { postMessage: (m) => to(m) };
}

const realFetch = window.fetch.bind(window);
window.fetch = (path, init) => (typeof path === 'string' && path.startsWith('/api/') ? client.request(path, init) : realFetch(path, init));
const ask = async (path, body) => (await window.fetch(path, { body: JSON.stringify(body ?? {}) })).json();

const buzz = (ms) => () => navigator.vibrate?.(ms);
function launch(room) {
  playing = true;
  window.Telegram = {
    WebApp: {
      initData: 'app',
      initDataUnsafe: { user: me(), ...(room && { start_param: room }) },
      ready() {},
      expand() {},
      showConfirm: (text, done) => done(confirm(text)),
      HapticFeedback: { impactOccurred: buzz(15), selectionChanged: buzz(8), notificationOccurred: buzz(40) },
    },
  };
  home.remove();
  const exit = button('✕', () => confirm('Oʻyindan chiqasizmi?') && leave(), 'app-exit');
  exit.setAttribute('aria-label', 'Chiqish');
  document.body.append(exit);
  document.getElementById('loader').hidden = false;
  import('./app.js');
}
function leave() {
  if (peer) link.send({ t: 'bye' }); // ушёл сам — партнёру не ждать
  link?.close();
  setTimeout(() => location.reload(), 300);
}
/** Кнопка «назад» телефона: true — страница разобралась сама. */
window.appBack = () => {
  if (playing) document.querySelector('.app-exit').click();
  else if (home.dataset.at === 'start') return false;
  else if (peer) leave();
  else {
    link?.close();
    start();
  }
  return true;
};

// ---------- стартовый экран ----------
const home = el('div', 'app-home');
document.body.append(home);
const show = (...items) => home.replaceChildren(el('div', 'app-crown', '♛'), ...items.filter(Boolean));

function start() {
  home.dataset.at = 'start';
  const name = Object.assign(el('input', 'app-name'), { value: localStorage.getItem('appName') ?? '', maxLength: 24, placeholder: 'Ismingiz' });
  name.oninput = () => localStorage.setItem('appName', name.value.trim());
  show(
    el('h1', '', 'Oʻyinlar'),
    name,
    button('🤖 Bot bilan', () => launch(), 'go'),
    link && button('🤝 Sherik bilan', partner),
    el('p', 'app-note', 'Internet kerak emas.'),
  );
}

function partner() {
  home.dataset.at = 'partner';
  show(
    el('h1', '', 'Sherik bilan'),
    el('p', 'app-note', 'Bir telefon oʻyin ochadi, ikkinchisi qoʻshiladi. Ikkalasida ham Bluetooth yoqilgan boʻlsin.'),
    button('➕ Oʻyin ochish', () => ((role = 'host'), wait(), link.host()), 'go'),
    button('🔎 Qoʻshilish', () => ((role = 'guest'), search())),
    button('← Orqaga', start, 'ghost'),
  );
}

const cancel = () => button('← Orqaga', () => (link.close(), partner()), 'ghost');
const wait = () => show(el('h1', '', 'Sherik kutilmoqda…'), el('div', 'loader-ring'), el('p', 'app-note', 'Sherigingiz ikkinchi telefonda «Qoʻshilish» ni bossin.'), cancel());

let found = null; // список найденных телефонов
let scanNote = null;
let hostId = null; // к кому подключались — чтобы вернуться после обрыва
let gone = false; // партнёр вышел сам
const comeBack = () => setTimeout(() => !peer && !gone && link.connect(hostId), 3000);
function search() {
  found = el('div', 'app-list');
  scanNote = el('p', 'app-note', 'Telefonlar qidirilmoqda…');
  show(el('h1', '', 'Oʻyin qidirish'), found, scanNote, button('🔄 Qayta qidirish', search), cancel());
  link.scan();
}

function pickGame() {
  show(
    el('h1', '', `🤝 ${peer?.first_name ?? 'Sherik'}`),
    el('p', 'app-note', 'Qaysi oʻyinni oʻynaymiz?'),
    ...GAMES.map(([game, title]) =>
      button(title, async () => {
        const { id: room, error } = await ask('/api/party', { game });
        if (error) return note(error);
        party = { room, game };
        link.send({ t: 'party', ...party });
        launch(room);
      }),
    ),
    button('✕ Uzish', leave, 'danger'),
  );
}

function note(text) {
  const box = document.getElementById('toast');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(note.timer);
  note.timer = setTimeout(() => (box.hidden = true), 3500);
}

// ---------- события связи ----------
const link = createLink((e) => {
  if (e.type === 'device' && found && ![...found.children].some((b) => b.dataset.id === e.id)) {
    const b = button(`📱 ${e.name}`, () => {
      scanNote.textContent = `${e.name} — ulanmoqda…`;
      hostId = e.id;
      link.connect(e.id);
    });
    b.dataset.id = e.id;
    found.append(b);
  }
  if (e.type === 'scan' && !e.on && scanNote && found && !found.children.length) scanNote.textContent = 'Hech narsa topilmadi. Sherigingiz «Oʻyin ochish» ni bosganini tekshiring.';
  if (e.type === 'error') {
    if (playing && role === 'guest') return comeBack(); // хозяин ещё не готов — пробуем снова
    note(e.text);
    if (!playing) partner();
  }
  if (e.type === 'state' && e.state === 'connected') {
    link.send({ t: 'hello', user: me() });
    if (!playing && role === 'guest') show(el('h1', '', '✅ Ulandi'), el('div', 'loader-ring'), el('p', 'app-note', 'Sherigingiz oʻyinni tanlamoqda…'), cancel());
  }
  if (e.type === 'state' && e.state === 'off' && peer) {
    peer = null;
    if (role === 'guest') client.reset();
    else worker.postMessage({ drop: 'peer' });
    note(gone ? 'Sherigingiz oʻyindan chiqdi.' : 'Sherik bilan aloqa uzildi. Qayta ulanmoqda…');
    if (!playing) partner();
    else if (role === 'host') link.host(false); // партия цела — партнёр может вернуться
    else if (gone) setTimeout(() => location.reload(), 2500);
    else comeBack();
  }
  if (e.type === 'message') onMessage(JSON.parse(e.text));
});

function onMessage(m) {
  if (m.t === 'bye') gone = true;
  else if (m.t === 'hello') {
    peer = m.user;
    gone = false;
    if (role === 'guest') return;
    if (party) link.send({ t: 'party', ...party }); // вернулся после обрыва
    else pickGame();
  } else if (m.t === 'party' && role === 'guest') {
    if (!playing) launch(m.room);
    else note('Aloqa tiklandi.');
  } else if (role === 'guest') client.receive(m);
  else if (peer) worker.postMessage({ client: 'peer', user: peer, msg: m });
}

document.getElementById('loader').hidden = true;
start();
