// Mini App: шахматы, шашки, бура, мафия. Сервер — источник правды: присылает, что видит этот
// человек (позицию, свои карты, свои возможные ходы); страница только рисует и шлёт ход.
// Открыт по ссылке из группы — комната группы; открыт из чата с ботом (без комнаты) —
// меню игр и партия с ботом.
const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();
// Видимая высота окна: 100vh в Telegram больше видимого, и стол бильярда уводил управление за край экрана —
// до него приходилось листать, а листать поверх стола нельзя. Высота сцен считается от --vh.
const setVh = () => document.documentElement.style.setProperty('--vh', `${tg?.viewportStableHeight || innerHeight}px`);
setVh();
addEventListener('resize', setVh);
tg?.onEvent?.('viewportChanged', (e) => {
  if (e && e.isStateStable === false) return;
  setVh();
  dispatchEvent(new Event('resize')); // сцены пересчитывают размер холста
});

const $ = (id) => document.getElementById(id);
const initData = tg?.initData ?? '';
let roomId = tg?.initDataUnsafe?.start_param ?? '';
const solo = !roomId;
// Фигуры — рисунки SVG (viewBox 100×100, основание внизу): классический стаунтон, как в 3D —
// двухступенчатое основание, точёная ножка, золотой воротник; у короля золотой крест, у ферзя золотые бусины.
// Белые — сталь, чёрные — тёмное железо; градиент поперёк фигуры даёт «точёный» объём (index.html).
const BASE = '<path d="M20 92v-4c0-3 2-5 5-5h50c3 0 5 2 5 5v4z"/><path d="M27 83c0-5 4-8 9-8h28c5 0 9 3 9 8z"/>';
const collar = (y, rx) => `<ellipse cx="50" cy="${y}" rx="${rx}" ry="5"/>`;
const PIECE = {
  p: BASE + '<path d="M39 75c5-9 7-17 7-25h8c0 8 2 16 7 25z"/>' + collar(50, 12) + '<circle cx="50" cy="36" r="12"/>',
  r: BASE + '<path d="M35 75c3-10 4-22 4-32h22c0 10 1 22 4 32z"/><path d="M31 42V22h8v6h7v-6h8v6h7v-6h8v20z"/>' + collar(43, 17),
  b: BASE + '<path d="M38 75c5-10 7-17 7-25h10c0 8 2 15 7 25z"/><path d="M50 18c-13 10-14 24-8 32h16c6-8 5-22-8-32z"/><path d="M54 27l-8 11" fill="none" stroke-width="3"/>' + collar(50, 13) + '<circle class="gold" cx="50" cy="14" r="5.4"/>',
  n: BASE + '<g transform="translate(0 -4)"><path d="M33 80c0-13 9-19 13-27-6 3-12 5-17 1-5-4-2-10 4-15 7-6 10-15 18-20l2-7 5 8c13 4 18 22 14 37-2 8-4 14-4 23z"/><circle cx="47" cy="32" r="2.6" class="eye"/><path d="M63 28c4 8 5 18 3 28" fill="none" stroke-width="2.5" class="mane"/></g>' + collar(76, 18),
  q: BASE + '<path d="M35 75c6-12 8-20 8-27h14c0 7 2 15 8 27z"/><path d="M36 47l-8-24 11 12 4-18 7 16 7-16 4 18 11-12-8 24z"/>' + collar(48, 15) + '<circle class="gold" cx="28" cy="21" r="4.8"/><circle class="gold" cx="43" cy="15" r="4.8"/><circle class="gold" cx="57" cy="15" r="4.8"/><circle class="gold" cx="72" cy="21" r="4.8"/>',
  k: BASE + '<path d="M35 75c6-12 8-19 8-25h14c0 6 2 13 8 25z"/><path d="M36 50c-6-14 3-21 14-19 11-2 20 5 14 19z"/>' + collar(50, 15) + '<path class="gold" d="M46.4 6h7.2v6.4h6.8v7.2h-6.8v11.4h-7.2V19.6h-6.8v-7.2h6.8z"/>',
};
const pieceSvg = (color, type) =>
  `<svg viewBox="14 6 72 88" class="pc ${color}" aria-hidden="true"><g class="body">${PIECE[type]}</g><g class="gloss">${PIECE[type]}</g></svg>`;

// 3D — доска под наклоном, фигуры стоят; выбор помнится в браузере
// шахматы и шашки всегда открываются в 2D (владелец, 17.12.2026); «🧊 3D» — только до закрытия игры, не запоминается
let board3d = false;
localStorage.removeItem('board3d'); // прежний запомненный выбор 3D больше не действует
function apply3d() {
  const real = real3d();
  $('stage').classList.toggle('d3', board3d && view?.game === 'checkers'); // без WebGL — наклон на CSS
  const bowl = view?.game === 'bowling' && !view.menu && view.phase !== 'waiting';
  const pool = view?.game === 'billiards' && !view.menu && view.phase !== 'waiting';
  $('stage').hidden = real || bowl || pool;
  // шахматы и шашки — экран без прокрутки: доска от края до края, 3D-сцена на всю свободную высоту (владелец, 23.12.2026)
  document.body.classList.toggle('bd-full', (view?.game === 'chess' || view?.game === 'checkers') && !view.menu && view.phase !== 'waiting');
  document.body.classList.toggle('chess-stone', ['chess', 'checkers'].includes(view?.game) && !view.menu && view.phase !== 'waiting'); // каменный стол и цветной фон
  $('bowling3d').hidden = !bowl;
  document.body.classList.toggle('bw-full', Boolean(bowl)); // боулинг — дорожка на весь экран, как бильярд
  $('billiards3d').hidden = !pool;
  // бура, мафия, миллионер — тоже экран без прокрутки страницы: заголовок убран, стол игры занимает всю высоту
  document.body.classList.toggle('pg-full', ['bura', 'mafia', 'millioner'].includes(view?.game) && !view.menu && view.phase !== 'waiting');
  document.body.classList.toggle('bl-full', Boolean(pool)); // бильярд — стол на весь экран, остальное поверх него
  $('board3d').hidden = !(real && view.game === 'chess');
  $('checkers3d').hidden = !(real && view.game === 'checkers');
}

// ---------- 3D: шахматы — public/chess3d.js, шашки — public/checkers3d.js, общий каменный стол — public/stone3d.js ----------
// Доску можно вращать пальцем, ход — нажатиями. Нет WebGL — остаётся доска на CSS.
let hasWebgl = null;
function webgl() {
  if (hasWebgl === null) {
    try {
      const c = document.createElement('canvas');
      hasWebgl = Boolean(c.getContext('webgl') || c.getContext('experimental-webgl'));
    } catch {
      hasWebgl = false;
    }
  }
  return hasWebgl;
}
const real3d = () => board3d && ['chess', 'checkers'].includes(view?.game) && webgl();
const chess3d = () => real3d() && view.game === 'chess';
const checkers3d = () => real3d() && view.game === 'checkers';

// фон 3D-сцены: не цвет страницы, а мягкий серо-голубой — на нём видны и белые, и чёрные фигуры;
// в тёмной теме Telegram — тёмный сине-серый
function sceneColor() {
  const m = (getComputedStyle(document.body).backgroundColor.match(/\d+/g) ?? [255, 255, 255]).map(Number);
  const dark = m[0] * 0.3 + m[1] * 0.59 + m[2] * 0.11 < 128;
  return dark ? 0x34414f : 0xd5dee8;
}

// Живые шахматы (public/chess3d.js, three.js r187): персонажи ходят, бьют, падают.
let b3 = null; // { board, sel }
let b3Creating = null;
async function drawChess3d(v) {
  if (!b3) {
    if (!b3Creating) {
      $('board3d').textContent = '3D taxta yuklanmoqda…';
      b3Creating = import('./chess3d.js?v=30' /* ?v= — поднять при правке модуля */)
        .then(async (mod) => {
          const board = mod.createChess3d($('board3d'), { background: sceneColor(), onTap: tap3d });
          await board.ready; // модели фигур (~4 МБ, затем из кеша)
          b3 = { board, sel: null };
        })
        .catch((e) => {
          console.error(e);
          hasWebgl = false; // не загрузилось — играем на обычной доске
          toast('3D taxta yuklanmadi — oddiy taxta.');
        })
        .finally(() => (b3Creating = null));
    }
    await b3Creating;
    if (!b3) return render(view);
  }
  if (b3.sel && !view.legal.some((m) => m.from === b3.sel)) b3.sel = null; // ход ушёл — выбор снят
  b3.board.update(view, selMarks());
}
const selMarks = () => ({ sel: b3.sel, targets: b3.sel ? view.legal.filter((m) => m.from === b3.sel).map((m) => m.to) : [] });

// ---------- шашки в 3D (public/checkers3d.js) ----------
let c3 = null;
let c3Creating = null;
async function drawCheckers3d(v) {
  if (!c3) {
    if (!c3Creating) {
      $('checkers3d').textContent = '3D taxta yuklanmoqda…';
      c3Creating = import('./checkers3d.js?v=15' /* ?v= — поднять при правке модуля: Telegram держит кеш */)
        .then((mod) => {
          c3 = mod.createCheckers3d($('checkers3d'), {
            onTap: (cell) => canMove() && run('move', { cell }).then((ok) => ok && tg?.HapticFeedback?.impactOccurred('light')),
          });
        })
        .catch((e) => {
          console.error(e);
          hasWebgl = false;
          toast('3D taxta yuklanmadi — oddiy taxta.');
        })
        .finally(() => (c3Creating = null));
    }
    await c3Creating;
    if (!c3) return render(view);
  }
  c3.update(view);
}

/** Нажатие (не поворот доски): палец сдвинулся меньше 8 px — onTap(x, y) в CSS-пикселях холста. */
function listenTaps(box, onTap) {
  let down = null;
  box.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }), true);
  box.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return (down = null);
    down = null;
    const canvas = box.querySelector('canvas');
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    onTap(e.clientX - r.left, e.clientY - r.top);
  }, true);
}

/** Шахматы 3D: нажали свою фигуру — выбрана, куда можно — точки и кольца; нажали клетку — ход. */
function tap3d(sq) {
  if (!b3 || !view || view.game !== 'chess' || view.phase !== 'playing' || !view.you.color || view.turn !== view.you.color) return;
  const sel = b3.sel;
  b3.sel = null;
  if (sel && view.legal.some((m) => m.from === sel && m.to === sq)) {
    b3.board.mark(null, []);
    run('move', { from: sel, to: sq }).then((ok) => ok && tg?.HapticFeedback?.impactOccurred('light'));
    return;
  }
  if (sq !== sel && view.legal.some((m) => m.from === sq)) {
    b3.sel = sq; // повторное нажатие на выбранную — снять выбор
    tg?.HapticFeedback?.selectionChanged?.();
  }
  const m = selMarks();
  b3.board.mark(m.sel, m.targets);
}

const toggle3dBtn = () =>
  button(board3d ? '⬛ 2D' : '🧊 3D', () => {
    board3d = !board3d;
    render(view);
  }, 'ghost');
const RED = new Set(['♥', '♦']);

let view = null;
let selected = null; // шахматы: выбранная клетка
let picking = false; // шахматы/шашки: открыт выбор силы бота
let picked = []; // бура: выбранные карты руки (индексы, по порядку нажатия)
let handKey = ''; // бура: рука изменилась — выбор сбрасывается
// меню в чате с ботом: выбранная игра; /chess, /checkers, /bura открывают сразу свою (?game=)
let menuGame = new URLSearchParams(location.search).get('game');
let tick = null; // мафия: обратный отсчёт фазы

// ---------- связь с сервером ----------

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2500);
}

function fail(text) {
  hideLoader();
  $('status').textContent = text;
  $('status').className = 'status alert';
}

async function api(action, body, path = `/api/room/${roomId}/${action}`) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { Authorization: `tma ${initData}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({ error: 'Server javob bermadi.' }));
  if (!res.ok) throw new Error(data.error ?? 'Xato.');
  return data;
}

/** Действие и перерисовка; отказ сервера — всплывающей подсказкой. */
async function run(action, body) {
  try {
    render(await api(action, body));
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

/** Поток обновлений: fetch, чтобы передать заголовок авторизации (EventSource так не умеет). */
// Страница скрыта (Telegram свёрнут) — поток рвём: сервер считает, что игрока нет, и шлёт уведомление в личку.
// Вернулся — подключаемся снова, сервер сразу присылает текущее состояние.
let streamAbort = null;
document.addEventListener('visibilitychange', () => document.hidden && streamAbort?.abort());
const visible = () =>
  new Promise((ok) => {
    if (!document.hidden) return ok();
    const on = () => !document.hidden && (document.removeEventListener('visibilitychange', on), ok());
    document.addEventListener('visibilitychange', on);
  });
async function listen() {
  for (let delay = 1000; ; delay = Math.min(delay * 2, 15000)) {
    try {
      await visible();
      streamAbort = new AbortController();
      const res = await fetch(`/api/room/${roomId}/stream`, { headers: { Authorization: `tma ${initData}` }, signal: streamAbort.signal });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return fail(data.error ?? 'Oʻyin bilan aloqa yoʻq.');
      }
      delay = 1000;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (line) render(JSON.parse(line.slice(6)));
          else if (chunk.startsWith('aim: ')) {
            blAim = JSON.parse(chunk.slice(5)); // соперник целится
            bl?.watch(blAim);
          }
        }
      }
    } catch {
      /* обрыв — переподключаемся */
    }
    if (document.hidden) {
      delay = 1000;
      continue; // скрыта — ждём возврата, без паузы
    }
    await new Promise((r) => setTimeout(r, delay));
  }
}

// ---------- мелочи разметки ----------

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(text, onclick, cls) {
  const b = el('button', cls, text);
  b.onclick = onclick;
  return b;
}

const actions = (...items) => $('actions').replaceChildren(...items.filter(Boolean));

function setStatus(text, kind = '') {
  $('status').className = 'status' + (kind ? ' ' + kind : '');
  $('status').textContent = text;
}

// side — блок в цвет фигур игрока (шахматы, шашки): белые — светлый, чёрные — тёмный
function playerRow(color, name, isMe, active, note, extra, side = false) {
  const row = el('div', 'player' + (active ? ' active' : '') + (side && color ? ` side-${color}` : ''));
  row.append(el('span', 'dot ' + (color ?? '')), el('span', '', name));
  if (extra) row.append(extra);
  if (note) row.append(el('span', 'note', note));
  if (isMe) row.append(el('span', 'you', 'siz'));
  return row;
}

function confirmResign() {
  const go = (ok) => ok && run('resign');
  try {
    tg.showConfirm('Bu oʻyinda taslim boʻlasizmi?', go);
  } catch {
    go(confirm('Bu oʻyinda taslim boʻlasizmi?')); // вне Telegram (проверка в браузере)
  }
}

const resignBtn = () => button('🏳 Taslim boʻlish', confirmResign, 'danger');
const againBtn = () => (solo ? button('🔄 Yana oʻynash', () => location.reload()) : null);

// ---------- общая отрисовка ----------

// ---------- заставка загрузки ----------
// Пока игра создаётся на сервере и грузится её стол, показываем заставку, а не прежнее меню без оформления
// (владелец, 23.12.2026). Заставка видна и при открытии страницы — разметка в index.html.
function showLoader(text) {
  $('loader-text').textContent = text ?? 'Yuklanmoqda…';
  $('loader').hidden = false;
}
const hideLoader = () => ($('loader').hidden = true);
// модули столов — по одному адресу везде: заранее загруженный модуль браузер второй раз не качает
// ?v= — поднять при правке модуля
const MODULES = { bowling: './bowling3d.js?v=8', billiards: './billiards3d.js?v=55' };
const preload = (game) => MODULES[game] && import(MODULES[game]).catch(() => {});

function render(v) {
  const playing = !v.menu && v.phase !== 'waiting';
  if (playing && ((v.game === 'billiards' && !bl) || (v.game === 'bowling' && !bw))) showLoader(v.title); // стол ещё не загружен
  Promise.resolve(draw(v))
    .catch((e) => console.error(e))
    // небольшая пауза — первый кадр стола успевает нарисоваться под заставкой
    .then(() => view === v && setTimeout(() => view && hideLoader(), playing ? 80 : 0));
}

function draw(v) {
  view = v;
  $('title').textContent = v.title;
  $('players').replaceChildren();
  $('players-bottom').replaceChildren();
  $('board').replaceChildren();
  $('board').className = 'board ' + (v.game ?? '');
  apply3d();
  $('table').replaceChildren();
  $('moves').textContent = '';
  clearInterval(tick);
  setWide(false);
  // общий счёт партий комнаты (копится через реванши) — под строкой состояния, в любой игре
  const tl = v.tally;
  $('tally').hidden = !tl;
  if (tl) $('tally').textContent = `📊 ${tl.games} ta oʻyin: ` + [...tl.rows.map((r) => `${r.name} ${r.wins}`), ...(tl.draws ? [`durang ${tl.draws}`] : [])].join(' · ');
  document.body.classList.remove('mafia-night');
  document.body.classList.toggle('royal', Boolean(v.menu) || v.phase === 'waiting'); // меню игр и зал ожидания — королевский зал
  document.body.classList.toggle('mafia-royal', v.game === 'mafia' && !v.menu && v.phase !== 'waiting'); // мафия — королевский двор
  document.body.classList.toggle('qz-show', v.game === 'millioner' && v.phase !== 'waiting'); // тёмная «студия» викторины
  $('moves').classList.remove('feed');
  if (v.menu) return renderMenu(v);
  if (v.phase === 'waiting') return renderWaiting(v);
  if (v.game === 'bura') return renderBura(v);
  if (v.game === 'mafia') return renderMafia(v);
  if (v.game === 'millioner') return renderQuiz(v);
  if (v.game === 'bowling') return renderBowling(v);
  if (v.game === 'billiards') return renderBilliards(v);
  return renderDuel(v);
}

// ---------- меню в чате с ботом ----------

function renderMenu(v) {
  const g = v.games.find((x) => x.key === menuGame);
  if (!g) {
    setStatus('Qaysi oʻyinni bot bilan oʻynaymiz?');
    const list = el('div', 'choices');
    list.append(...v.games.map((x) => button(x.title, () => ((menuGame = x.key), render(v)))));
    return actions(list);
  }
  $('title').textContent = g.title;
  const startSolo = async (body) => {
    showLoader(g.title);
    try {
      const started = await api('solo', { game: g.key, ...body }, '/api/solo');
      roomId = started.id;
      render(started);
      listen();
    } catch (e) {
      hideLoader();
      toast(e.message);
    }
  };
  preload(g.key); // пока выбирают уровень, стол уже грузится
  const back = button('← Orqaga', () => ((menuGame = null), render(v)), 'danger');
  const box = el('div', 'choices');
  if (g.noBots) {
    // викторина: бот не нужен, сразу начинаем
    setStatus(g.key === 'bowling' ? '10 freym. Sharni barmoq bilan tepaga surmab otasiz.' : '15 ta savol — oddiydan qiyiniga. Savollarni sunʼiy intellekt tuzadi.');
    if (g.cats) {
      // викторина: категория вопросов — выбирается до начала
      box.append(el('p', '', 'Savollar mavzusi:'), tcPicker(g.cats, menuCat, (key) => ((menuCat = key), render(v))));
    }
    box.append(button('▶️ Boshlash', () => startSolo(g.cats ? { cat: menuCat } : {})));
  } else if (g.botLevels) {
    // боулинг: одному или против бота выбранной силы; бильярд — только против бота
    const pool = g.key === 'billiards';
    setStatus(pool ? 'Kim koʻp shar tushirsa — oʻsha yutadi. Qaysi bot bilan oʻynaysiz?' : '10 freym. Yolgʻiz oʻynaysizmi yoki bot bilan?');
    if (!pool) box.append(button('🎳 Yolgʻiz oʻynash', () => startSolo({ bots: 0 })));
    g.botLevels.forEach((name, level) => box.append(button(`🤖 ${name} bot bilan`, () => startSolo({ bots: 1, level }))));
  } else if (g.levels) {
    setStatus(g.tcs ? 'Rejim va bot kuchini tanlang:' : 'Bot kuchini tanlang:');
    if (g.tcs) box.append(tcPicker(g.tcs, menuTc, (key) => ((menuTc = key), render(v))));
    g.levels.forEach((name, level) => box.append(button(`${level + 1}. ${name}`, () => startSolo({ level, tc: menuTc }))));
  } else {
    setStatus(g.key === 'mafia' ? 'Siz bilan nechta bot oʻynasin?' : 'Stolga nechta bot oʻtirsin?');
    const [lo, hi] = g.soloBots ?? [1, g.max - 1];
    for (let n = lo; n <= hi; n++) box.append(button(`🤖 ${n} ta bot`, () => startSolo({ bots: n })));
  }
  box.append(back);
  actions(box);
}

// ---------- ожидание игроков ----------

// ---------- шахматные часы ----------
let menuTc = 'none';
let menuCat = 'mix';
function tcPicker(tcs, current, pick) {
  const row = el('div', 'tc-pick');
  for (const t of tcs) {
    const b = button(t.label, () => pick(t.key), t.key === current ? 'go' : 'ghost');
    row.append(b);
  }
  return row;
}
const fmtClock = (ms) => {
  const s = Math.max(0, ms) / 1000;
  if (s < 10) return s.toFixed(1);
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};
// часы в строках игроков; идущие тикают у себя, сервер присылает остаток на момент отправки
function drawClocks(v) {
  const got = Date.now();
  const c = v.clock;
  const boxes = {};
  for (const row of document.querySelectorAll('.player.side-w, .player.side-b')) {
    const side = row.classList.contains('side-w') ? 'w' : 'b';
    const box = el('span', 'clock');
    row.insertBefore(box, row.querySelector('.you'));
    boxes[side] = box;
  }
  let lowFelt = false;
  const draw = () => {
    for (const side of ['w', 'b']) {
      const box = boxes[side];
      if (!box) continue;
      const live = c.running && side === c.turn && !v.status.over;
      const ms = c[side] - (live ? Date.now() - got : 0);
      box.textContent = fmtClock(ms);
      box.classList.toggle('live', live);
      box.classList.toggle('low', ms < 20_000);
      if (live && ms < 10_000 && side === v.you.color && !lowFelt) {
        lowFelt = true;
        tg?.HapticFeedback?.notificationOccurred?.('warning');
      }
    }
  };
  draw();
  clearInterval(tick);
  if (c.running && !v.status.over) tick = setInterval(draw, 100);
}

function renderWaiting(v) {
  preload(v.game);
  for (const name of v.waiting) $('players').append(playerRow(null, name, false, false));
  if (!v.levels) {
    // бура, мафия: набор за стол, начинает создатель комнаты
    const lead = v.noBots
      ? v.you.creator ? 'Hamma yigʻilgach «Boshlash»ni bosing — yolgʻiz ham oʻynasa boʻladi.' : 'Xonani ochgan odam boshlaydi.'
      : v.you.creator ? `Kamida ${v.min} kishi kerak — kam boʻlsa botlarni qoʻshing va «Boshlash»ni bosing.` : 'Xonani ochgan odam boshlaydi.';
    setStatus(`Oʻyinchilar: ${v.waiting.length} / ${v.max}. Shu havolani ochganlar qoʻshiladi. ${lead}`);
    if (v.cats) {
      // викторина: тему вопросов выбирает создатель, остальные видят выбранную
      const cur = v.cats.find((c) => c.key === v.cat);
      if (v.you.creator) $('table').append(el('p', 'tc-now', 'Savollar mavzusi:'), tcPicker(v.cats, v.cat, (key) => run('cat', { cat: key })));
      else $('table').append(el('p', 'tc-now', `Savollar mavzusi: ${cur?.label ?? ''}`));
    }
    if (!v.you.creator) return actions();
    if (v.botLevels && v.waiting.length < v.max) {
      // боулинг: бот нужной силы
      const row = el('div', 'tc-pick');
      v.botLevels.forEach((name, level) => row.append(button(`🤖 + ${name}`, () => run('bot', { level }), 'ghost')));
      $('table').append(row);
    }
    return actions(
      v.waiting.length < v.max && !v.noBots && !v.botLevels ? button('🤖 Bot qoʻshish', () => run('bot')) : null,
      button('▶️ Boshlash', () => run('start')),
    );
  }
  setStatus(v.waiting.length < 2 ? 'Ikkinchi oʻyinchi kutilyapti — u ham shu havolani ochsin. Yoki bot bilan oʻynang.' : 'Boshlayapmiz…');
  if (v.tcs) {
    // шахматы: режим часов — выбирает создатель, остальные видят выбранный
    const cur = v.tcs.find((t) => t.key === v.tc);
    $('table').append(v.you.creator ? tcPicker(v.tcs, v.tc, (key) => run('tc', { tc: key })) : el('p', 'tc-now', `⏱ Rejim: ${cur?.label ?? ''}`));
  }
  if (!v.you.player) return actions();
  if (!picking) return actions(button('🤖 Bot bilan oʻynash', () => ((picking = true), render(view))));
  const box = el('div', 'choices');
  box.append(el('p', '', 'Bot kuchini tanlang:'));
  v.levels.forEach((name, level) =>
    box.append(button(`${level + 1}. ${name}`, () => {
      picking = false;
      run('bot', { level });
    })),
  );
  box.append(button('Bekor qilish', () => ((picking = false), render(view)), 'danger'));
  actions(box);
}

// ---------- шахматы и шашки ----------

// Съеденное у каждого цвета: шахматы — по FEN против начального набора, шашки — 12 минус оставшиеся.
const CH_START = { q: 1, r: 2, b: 2, n: 2, p: 8 };
const CH_VALUE = { q: 9, r: 5, b: 3, n: 3, p: 1 };
const CH_GLYPH = { w: { q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' }, b: { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' } };
// одинаковые съеденные фигуры — одним значком, сколько их — числом над ним
function capItem(icon, n) {
  if (n < 2) return icon;
  const w = el('span', 'cnt');
  w.append(icon, el('sup', '', String(n)));
  return w;
}

function capturedBy(v, c) {
  const foe = c === 'w' ? 'b' : 'w';
  const box = el('span', 'cap');
  if (v.game === 'chess') {
    const count = { w: {}, b: {} };
    let mat = { w: 0, b: 0 };
    for (const ch of v.fen.split(' ')[0]) {
      if (!/[a-z]/i.test(ch)) continue;
      const col = ch === ch.toUpperCase() ? 'w' : 'b';
      const t = ch.toLowerCase();
      count[col][t] = (count[col][t] ?? 0) + 1;
      mat[col] += CH_VALUE[t] ?? 0;
    }
    for (const t of Object.keys(CH_START)) {
      const lost = Math.max(0, CH_START[t] - (count[foe][t] ?? 0));
      if (lost) box.append(capItem(el('span', '', CH_GLYPH[foe][t] + '\uFE0E'), lost)); // FE0E — значком, не цветным эмодзи (♟)
    }
    const adv = mat[c] - mat[foe];
    if (adv > 0) box.append(el('span', 'adv', `+${adv}`));
  } else {
    const left = v.board.filter((p, i) => p && p.c === foe && !v.captured?.includes(i)).length;
    if (12 - left) box.append(capItem(el('span', 'mini ' + foe), 12 - left));
  }
  return box.childElementCount ? box : null;
}

/** Доска 2D: побитые стоят на каменной раме у того, кто их взял, — рисунками, как на доске. */
function drawFallen(v, top) {
  for (const [id, taker] of [['fallen-top', top], ['fallen-bottom', top === 'w' ? 'b' : 'w']]) {
    const foe = taker === 'w' ? 'b' : 'w';
    const items = [];
    if (v.game === 'chess') {
      const left = v.fen.split(' ')[0];
      for (const t of Object.keys(CH_START)) {
        const have = left.split(foe === 'w' ? t.toUpperCase() : t).length - 1;
        for (let i = have; i < CH_START[t]; i++) {
          const item = el('span', 'fp');
          item.innerHTML = pieceSvg(foe, t);
          items.push(item);
        }
      }
    } else {
      const have = v.board.filter((p, i) => p && p.c === foe && !v.captured?.includes(i)).length;
      for (let i = have; i < 12; i++) items.push(el('span', 'disc ' + foe));
    }
    $(id).replaceChildren(...items);
  }
}

function renderDuel(v) {
  const me = v.you.color;
  // сверху соперник, снизу — я (зритель: чёрные сверху); у каждого — что он съел
  const [top, bottom] = me === 'b' ? ['w', 'b'] : ['b', 'w'];
  drawFallen(v, top);
  for (const [c, where] of [[top, 'players'], [bottom, 'players-bottom']]) {
    const p = v.players[c];
    const row = playerRow(c, p.name, p.id === v.you.id, v.phase === 'playing' && v.turn === c, null, capturedBy(v, c), true);
    if (v.winW !== null && v.winW !== undefined) row.insertBefore(el('span', 'pct', `${c === 'w' ? v.winW : 100 - v.winW}%`), row.querySelector('.you')); // перед «siz»
    $(where).append(row);
  }
  // полоска шансов между соперником и доской: слева светлая часть — белые, справа тёмная — чёрные
  if (v.winW !== null && v.winW !== undefined) {
    $('players').append(el('div', 'winbar-label', 'Yutish ehtimoli')); // подпись к шкале (владелец, 23.12.2026)
    const bar = el('div', 'winbar');
    bar.title = 'Gʻalaba ehtimoli';
    const w = el('span', 'w', `${v.winW}%`);
    const b = el('span', 'b', `${100 - v.winW}%`);
    w.style.flexGrow = String(Math.max(v.winW, 0.0001));
    b.style.flexGrow = String(Math.max(100 - v.winW, 0.0001));
    bar.append(w, b);
    $('players').append(bar);
  }
  if (v.clock) drawClocks(v);
  // кто смотрит партию
  if (v.viewers?.length) $('players-bottom').append(el('div', 'viewers', `👁 Tomosha qilyapti (${v.viewers.length}): ${v.viewers.join(', ')}`));
  const check = v.game === 'chess' && v.check;
  if (v.status.over) {
    const who = v.status.winner ? ` Gʻolib: ${v.players[v.status.winner].name}.` : '';
    setStatus(`${v.status.text}${who}`, 'alert');
    if (v.rematch?.by && !v.rematch.mine) setStatus(`🔁 ${v.rematch.by} revansh taklif qilyapti.`, 'turn');
    else if (v.rematch?.mine) setStatus('🔁 Revansh soʻraldi — raqibingiz rozi boʻlsa, yangi oʻyin boshlanadi.', 'wait');
  } else if (me && v.turn === me && v.auto) {
    setStatus('🤖 Avtopilot oʻylayapti…', 'wait');
  } else if (me && v.turn === me) {
    setStatus((check ? 'Shoh! ' : '') + (v.chain ? 'Urishda davom eting!' : chess3d() ? 'Sizning navbatingiz — figurani, keyin katakni bosing.' : 'Sizning navbatingiz.'), 'turn');
  } else {
    setStatus(`${check ? 'Shoh! ' : ''}${v.players[v.turn].name} yuradi.` + (me ? '' : ' Siz oʻyinni tomosha qilyapsiz.'), check ? 'alert' : '');
  }

  // список ходов под доской убран (владелец, 17.12.2026) — последний ход виден подсветкой клеток
  if (v.game === 'chess') {
    if (selected && !v.legal.some((m) => m.from === selected)) selected = null;
    if (chess3d()) drawChess3d(v);
    else drawChess(v);
  } else {
    if (checkers3d()) drawCheckers3d(v);
    else drawCheckers(v);
  }
  // отменить свой ход: с ботом — сразу (вместе с его ответом), с человеком — запрос сопернику
  const undoBtn = v.canUndo ? button(v.vsBot ? '↩ Qaytarish' : '↩ Qaytarishni soʻrash', undoMove, 'ghost') : null;
  const ask = v.undoAsk;
  if (ask?.mine) setStatus('↩ Soʻrov yuborildi — raqibingiz rozi boʻlsa, yurishingiz qaytariladi.', 'wait');
  if (ask && !ask.mine) {
    setStatus(`↩ ${ask.by} oxirgi yurishini qaytarishni soʻrayapti. Rozimisiz?`, 'turn');
    if (!undoAskSeen) tg?.HapticFeedback?.notificationOccurred?.('warning');
    undoAskSeen = true;
    actions(
      button('✅ Ha', () => run('undo', { answer: true }), 'go'),
      button('❌ Yoʻq', () => run('undo', { answer: false }), 'ghost'),
    );
    return;
  }
  undoAskSeen = false;
  if (v.undoNo && !undoNoSeen) toast('Raqibingiz yurishni qaytarishga rozi boʻlmadi.');
  undoNoSeen = Boolean(v.undoNo);
  // автопилот и подсказка — только у владельца (v.auto не null), сопернику не видны
  const owner = v.auto !== null && v.auto !== undefined && v.phase === 'playing';
  const autoBtn = owner ? button(v.auto ? '🤖 Avtopilot: yoqilgan' : '🤖 Avtopilot', () => run('auto', { on: !v.auto }), v.auto ? 'go' : 'ghost') : null;
  // уровень автопилота: нажатие — следующий уровень по кругу
  const levelBtn = owner && v.levels
    ? button(`🎚 ${v.levels[v.autoLevel]}`, () => run('auto', { on: v.auto, level: (v.autoLevel + 1) % v.levels.length }), 'ghost')
    : null;
  const hintBtn = owner && !v.auto && v.turn === me
    ? button(v.hint ? '💡 Maslahat koʻrsatildi' : '💡 Maslahat', () => !v.hint && hintMove(), 'ghost')
    : null;
  if (v.hint && v.turn === me) setStatus(`💡 Maslahat: ${hintText(v)}`, 'turn');
  // реванш: новая партия в этой же комнате, цвета меняются
  const rm = v.rematch;
  const rematchBtn = !me || v.phase !== 'over' || !rm ? null
    : rm.mine ? button('⏳ Revansh soʻraldi', () => {}, 'ghost')
    : button(rm.by ? '✅ Revanshga roziman' : '🔁 Revansh', () => run('rematch'), 'go');
  actions(rematchBtn, autoBtn, levelBtn, hintBtn, undoBtn, toggle3dBtn(), me && v.phase === 'playing' ? resignBtn() : null, v.phase === 'over' && !rematchBtn ? againBtn() : null);
}
let undoAskSeen = false; // соперник: запрос показан — дрожь телефона один раз
let undoNoSeen = false; // просивший: «отказал» — сообщение один раз

function undoMove() {
  selected = null;
  picked = [];
  if (b3) b3.sel = null;
  run('undo').then((ok) => ok && tg?.HapticFeedback?.impactOccurred('light'));
}

function boardFromFen(fen) {
  const cells = {};
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let c = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) c += Number(ch);
      else cells['abcdefgh'[c++] + (8 - r)] = { color: ch === ch.toUpperCase() ? 'w' : 'b', type: ch.toLowerCase() };
    }
  });
  return cells;
}

function coord(kind, text) {
  return el('span', 'coord ' + kind, String(text));
}

// подсказка хода (владельцу): сервер считает ход сильнейшего уровня, доска подсвечивает «откуда» и «куда»
let hinting = false;
async function hintMove() {
  if (hinting) return;
  hinting = true;
  setStatus('💡 Eng yaxshi yurish hisoblanmoqda…', 'wait');
  try {
    await run('hint');
  } finally {
    hinting = false;
  }
}
const cellName = (i) => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8));
function hintText(v) {
  const h = v.hint;
  const name = (x) => (typeof x === 'number' ? cellName(x) : x);
  return [h.from, ...h.to].map(name).join(' → ');
}

function drawChess(v) {
  const cells = boardFromFen(v.fen);
  const flip = v.you.color === 'b';
  const targets = selected ? v.legal.filter((m) => m.from === selected).map((m) => m.to) : [];
  const kingInCheck = v.check ? Object.keys(cells).find((sq) => cells[sq].type === 'k' && cells[sq].color === v.turn) : null;
  const board = $('board');
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const file = 'abcdefgh'[flip ? 7 - c : c];
      const rank = flip ? r + 1 : 8 - r;
      const sq = file + rank;
      const cell = el('div', 'sq ' + ((r + c) % 2 ? 'd' : 'l'));
      if (v.last && (v.last.from === sq || v.last.to === sq)) cell.classList.add('last');
      if (v.last?.to === sq) cell.classList.add('to-last');
      if (sq === selected) cell.classList.add('sel');
      if (sq === kingInCheck) cell.classList.add('check');
      if (v.hint && (v.hint.from === sq || v.hint.to.includes(sq))) cell.classList.add('hint', v.hint.from === sq ? 'from' : 'to');
      if (targets.includes(sq)) cell.classList.add('target', cells[sq] ? 'capture' : 'empty');
      if (c === 0) cell.append(coord('rank', rank));
      if (r === 7) cell.append(coord('file', file));
      const p = cells[sq];
      if (p) {
        const piece = el('span', 'piece ' + p.color);
        piece.innerHTML = pieceSvg(p.color, p.type);
        cell.append(piece);
      }
      cell.onclick = () => tapChess(sq);
      board.append(cell);
    }
  }
}

function canMove() {
  if (!view || view.phase !== 'playing') return false;
  if (!view.you.color) return toast('Siz oʻyinni tomosha qilyapsiz.'), false;
  if (view.turn !== view.you.color) return toast('Hozir raqib yuradi.'), false;
  return true;
}

async function tapChess(sq) {
  if (!canMove()) return;
  if (selected && view.legal.some((m) => m.from === selected && m.to === sq)) {
    const from = selected;
    selected = null;
    if (await run('move', { from, to: sq })) tg?.HapticFeedback?.impactOccurred('light');
    return;
  }
  selected = view.legal.some((m) => m.from === sq) ? sq : null;
  $('board').replaceChildren();
  drawChess(view);
}

// шашки: выбор шашки и ход считает сервер — страница отправляет нажатую клетку
// последний ход шашек приходит записью («c3–d4», серия взятий — «c3:e5:g7»); клетки пути подсвечиваются, как в шахматах
const checkersLast = (v) => (v.last ? v.last.split(/[–:]/).map((n) => (8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0])) : []);

function drawCheckers(v) {
  const flip = v.you.color === 'b';
  const last = checkersLast(v);
  const board = $('board');
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const i = flip ? 63 - (r * 8 + c) : r * 8 + c;
      const dark = (Math.floor(i / 8) + (i % 8)) % 2 === 1;
      const cell = el('div', 'sq ' + (dark ? 'd' : 'l'));
      if (c === 0) cell.append(coord('rank', 8 - Math.floor(i / 8)));
      if (r === 7) cell.append(coord('file', 'abcdefgh'[i % 8]));
      if (dark) {
        if (last.includes(i)) cell.classList.add('last');
        if (i === last.at(-1)) cell.classList.add('to-last');
        if (v.sel === i) cell.classList.add('sel');
        if (v.targets.includes(i)) cell.classList.add('target', 'empty');
        if (v.sel === null && v.movable.includes(i)) cell.classList.add('can');
        if (v.hint && (v.hint.from === i || v.hint.to.includes(i))) cell.classList.add('hint', v.hint.from === i ? 'from' : 'to');
        const p = v.board[i];
        if (p) cell.append(el('span', `disc ${p.c}${p.k ? ' king' : ''}${v.captured.includes(i) ? ' gone' : ''}`));
        cell.onclick = () => canMove() && run('move', { cell: i }).then((ok) => ok && tg?.HapticFeedback?.impactOccurred('light'));
      }
      board.append(cell);
    }
  }
}

// ---------- бура ----------

// карта как настоящая: индекс в углах (сверху слева и снизу справа, перевёрнут), масть в центре
function cardEl(c, cls = '') {
  const e = el('div', `card ${cls}${RED.has(c.s) ? ' red' : ''}`);
  const corner = (k) => {
    const x = el('span', 'cr ' + k);
    x.append(el('b', '', c.r), el('i', '', c.s));
    return x;
  };
  e.append(corner('tl'), el('span', 's', c.s), corner('br'));
  return e;
}
const backEl = (cls = '') => el('div', 'card back ' + cls);
const cardRow = (cards, cls) => {
  const row = el('div', 'cards');
  row.append(...cards.map((c) => cardEl(c, cls)));
  return row;
};

// Бура: всё на зелёном столе — соперники сверху (имя, карты рубашкой, чей ход), в центре —
// текущий ход и ответы, сбоку — козырь и колода; своя рука веером под столом.
// Альбомный стол: в буре больше трёх игроков — соперники рассаживаются слева, сверху и справа.
// Телефон держат вертикально — страница поворачивается на 90°, и его удобно повернуть боком.
// Размер повёрнутой страницы — в пикселях видимой области (100vh в Telegram больше видимого:
// правая часть стола уходила за край).
function setWide(on) {
  const turned = on && innerHeight > innerWidth;
  $('app').classList.toggle('wide', on);
  document.body.classList.toggle('turned', turned);
  const root = document.documentElement.style;
  if (turned) {
    root.setProperty('--turn-w', `${tg?.viewportStableHeight || innerHeight}px`);
    root.setProperty('--turn-h', `${innerWidth}px`);
  }
  // Повёрнутый стол «листают» вертикальным для экрана жестом — Telegram от него сворачивает
  // окно до половины экрана. За альбомным столом сворачивание свайпом выключено, а свёрнутое
  // окно разворачивается обратно.
  // То же в играх, где по сцене водят пальцем (бильярд, боулинг, 3D-доски): движение вниз по столу
  // Telegram принимал за жест «свернуть окно». Страница при этом листается как обычно.
  const drag = ['billiards', 'bowling'].includes(view?.game) || real3d();
  if (turned || drag) {
    tg?.disableVerticalSwipes?.();
    if (tg && tg.isExpanded === false) tg.expand();
  } else tg?.enableVerticalSwipes?.();
}
addEventListener('resize', () => view?.game === 'bura' && render(view));
tg?.onEvent?.('viewportChanged', () => view?.game === 'bura' && render(view));

function oppEl(v, s) {
  const opp = el('div', 'opp' + (!v.status.over && s.id === v.turn ? ' turn' : '') + (s.out ? ' out' : ''));
  const backs = el('div', 'backs');
  for (let i = 0; i < Math.min(s.cards, 6); i++) backs.append(backEl('tiny'));
  opp.append(backs, el('div', 'nm', (s.out ? '🏳 ' : '') + s.name));
  return opp;
}

// Бура: те же правила «бьёт», что на сервере (src/games/bura.js) — только для подсказок и кнопок;
// решает всё равно сервер.
const BURA_RANKS = ['6', '7', '8', '9', 'V', 'D', 'K', '10', 'T'];
const BURA_POINTS = { T: 11, 10: 10, K: 4, D: 3, V: 2 };
const buraPower = (c) => BURA_RANKS.indexOf(c.r);
const buraBeats = (a, b, trump) => (a.s === b.s && buraPower(a) > buraPower(b)) || (a.s === trump && b.s !== trump);
function buraBeatsAll(answer, target, trump) {
  const perm = (arr) => (arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perm([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p])));
  return perm(answer).some((p) => p.every((a, i) => buraBeats(a, target[i], trump)));
}
/** Все наборы по n индексов из руки (на руке не больше трёх карт). */
function combos(len, n, from = 0) {
  if (!n) return [[]];
  const out = [];
  for (let i = from; i < len; i++) for (const rest of combos(len, n - 1, i + 1)) out.push([i, ...rest]);
  return out;
}
/** n самых ненужных карт для сброса: сначала некозырные, без очков, младшие. */
function weakest(hand, n, trump) {
  const cost = (c) => (c.s === trump ? 100 : 0) + (BURA_POINTS[c.r] ?? 0) * 2 + buraPower(c) / 10;
  return hand.map((c, i) => [cost(c), i]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
}

/** Карты в центре стола уменьшаются, пока всё не влезет: стол не прокручивается и не растёт за экран. */
function fitMid(mid) {
  const app = $('app');
  const turned = document.body.classList.contains('turned');
  const wide = app.classList.contains('wide');
  const tooBig = () =>
    mid.scrollWidth > mid.clientWidth + 1 ||
    (turned ? app.scrollHeight > app.clientHeight + 1 : mid.offsetHeight > Math.max(180, innerHeight * (wide ? 0.32 : 0.36)));
  let cw = turned ? 46 : wide ? 52 : 62;
  mid.style.setProperty('--cw', `${cw}px`);
  while (tooBig() && cw > 24) {
    cw -= 3;
    mid.style.setProperty('--cw', `${cw}px`);
  }
}

// ---------- бура: анимации ----------
// Страница перерисовывается целиком на каждое обновление, поэтому движение — «из прошлого места»:
// новая выкладка влетает от места игрока, взятка улетает к взявшему, добранные карты — из колоды,
// выбранная карта плавно поднимается. Web Animations API, без библиотек.
const buraAnim = { key: null, plays: 0, hand: [], ghost: null, toggled: null };
const cardKey = (c) => c.r + c.s;

function animateBura(v) {
  const A = buraAnim;
  const table = $('table');
  const felt = table.querySelector('.felt.bura');
  const mid = felt?.querySelector('.mid');
  const handEl = table.querySelector('.hand');
  const key = v.table ? `${v.table.by}|${v.table.lead.map(cardKey).join()}` : null;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || !felt;

  if (!calm) {
    const turned = document.body.classList.contains('turned');
    const center = (e) => {
      const r = e.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    // сдвиг на экране → сдвиг в координатах элемента (страница может быть повёрнута на 90°)
    const shift = (from, to) => {
      const a = center(from), b = center(to);
      const dx = a.x - b.x, dy = a.y - b.y;
      return turned ? { x: dy, y: -dx } : { x: dx, y: dy };
    };
    const myName = v.seats.find((x) => x.id === v.you.id)?.name;
    const seatOf = (name) => (name === myName ? handEl ?? felt.querySelector('.mine')
      : [...felt.querySelectorAll('.opp')].find((o) => o.querySelector('.nm')?.textContent.replace('🏳 ', '') === name));

    // новые выкладки — влетают от места игрока
    const plays = mid ? [...mid.querySelectorAll('.play')] : [];
    const start = key && key === A.key ? A.plays : 0;
    plays.slice(start).forEach((p, i) => {
      const from = seatOf(p.dataset.by);
      if (!from) return;
      const d = shift(from, p);
      p.animate([{ transform: `translate(${d.x}px, ${d.y}px) scale(.55)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }],
        { duration: 480, delay: i * 110, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'backwards' });
    });

    // круг закончился — прошлые карты стола улетают к взявшему
    if (A.key && !key && A.ghost && v.lastTrick) {
      const g = A.ghost.node;
      Object.assign(g.style, { position: 'absolute', left: `${A.ghost.left}px`, top: `${A.ghost.top}px`, width: `${A.ghost.width}px`, margin: 0, pointerEvents: 'none', zIndex: 5 });
      felt.append(g);
      const to = seatOf(v.lastTrick.winner);
      const d = to ? shift(to, g) : { x: 0, y: 120 };
      g.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${d.x}px, ${d.y}px) scale(.3)`, opacity: 0 }],
        { duration: 650, delay: 250, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' }).finished.then(() => g.remove(), () => g.remove());
      mid?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350, delay: 700, fill: 'backwards' });
    }

    // добранные карты — из колоды
    const deck = felt.querySelector('.pile');
    if (handEl && deck && A.hand.length) {
      const had = new Set(A.hand);
      [...handEl.children].forEach((e, i) => {
        if (had.has(cardKey(v.hand[i]))) return;
        const d = shift(deck, e);
        const end = getComputedStyle(e).transform;
        e.animate([{ transform: `translate(${d.x}px, ${d.y}px) scale(.6) rotate(-90deg)`, opacity: 0.5 }, { transform: end, opacity: 1 }],
          { duration: 520, delay: 200 + i * 120, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'backwards' });
      });
    }

    // выбор карты — плавный подъём и опускание
    if (A.toggled !== null && handEl?.children[A.toggled]) {
      const e = handEl.children[A.toggled];
      const end = getComputedStyle(e).transform;
      e.classList.toggle('picked');
      const begin = getComputedStyle(e).transform;
      e.classList.toggle('picked');
      e.animate([{ transform: begin }, { transform: end }], { duration: 170, easing: 'ease-out' });
    }
  }

  // запомнить, что сейчас на столе: с этим сравнивается следующая отрисовка
  A.key = key;
  A.plays = mid ? mid.querySelectorAll('.play').length : 0;
  A.hand = v.hand.map(cardKey);
  A.toggled = null;
  A.ghost = key && mid ? { node: mid.cloneNode(true), left: mid.offsetLeft, top: mid.offsetTop, width: mid.offsetWidth } : null;
}

function renderBura(v) {
  const wide = v.seats.length > 3;
  setWide(wide);
  const myTurn = v.phase === 'playing' && v.turn === v.you.id;
  const name = (id) => v.seats.find((x) => x.id === id)?.name ?? '';

  if (v.status.over) {
    setStatus(`🏁 ${v.status.text} Gʻolib: ${v.status.winners.join(', ')}.`, 'alert');
  } else if (myTurn) {
    const n = v.table?.need;
    const canBeat = v.table && combos(v.hand.length, n).some((ix) => buraBeatsAll(ix.map((i) => v.hand[i]), v.table.best, v.trump.s));
    setStatus(
      !v.table ? `Sizning yurishingiz: bir xil mastdan 1–${v.maxLead} ta karta.`
        : canBeat ? `Javob bering: ${n} ta karta bilan uring yoki «🂠 Tashlash» bilan yopiq tashlang.`
        : `Ura olmaysiz — ${n} ta kartani yopiq tashlang: «🂠 Tashlash».`,
      'turn',
    );
  } else {
    setStatus(`${name(v.turn)} ${v.table ? 'javob beryapti' : 'yuryapti'}…` + (v.you.player ? '' : ' Siz tomosha qilyapsiz.'));
  }

  const felt = el('div', 'felt bura');

  // соперники: обычно — сверху стола; за альбомным столом — первый слева, последний справа,
  // остальные сверху (по кругу, как сидят)
  const opps = v.seats.filter((s) => s.id !== v.you.id);
  const others = el('div', 'opps');
  const left = el('div', 'side l');
  const right = el('div', 'side r');
  opps.forEach((s, i) => {
    const box = wide && opps.length >= 3 ? (i === 0 ? left : i === opps.length - 1 ? right : others) : others;
    box.append(oppEl(v, s));
  });
  felt.append(others);

  // центр стола
  const mid = el('div', 'mid');
  if (v.status.over) {
    const list = el('div', 'scores');
    for (const x of v.status.scores) list.append(el('div', x.win ? 'win' : '', `${x.win ? '🏆' : x.out ? '🏳' : '▫️'} ${x.name} — ${x.pts}`));
    mid.append(list);
  } else if (v.table) {
    const t = v.table;
    // каждая выкладка — подпись и карты одним блоком: за альбомным столом блоки встают в ряд
    const play = (label, cards, best, by) => {
      const p = el('div', 'play' + (best ? ' best' : ''));
      p.dataset.by = by; // чья выкладка — анимация летит от его места
      p.append(el('div', 'label', label), cards);
      return p;
    };
    // подписи короткие (▶ ходил, ⚔ побил, ✗ не побил) — длинные переносились и раздували стол
    // сильнейшая выкладка (её и надо бить) — в золотой рамке, отдельным блоком не повторяется
    const lastBeat = t.answers.findLastIndex((a) => a.beat);
    mid.append(play(`▶ ${t.by}`, cardRow(t.lead), lastBeat < 0, t.by));
    t.answers.forEach((a, i) => mid.append(play(`${a.name} ${a.beat ? '⚔' : '✗'}`, a.beat ? cardRow(a.cards) : rowOfBacks(a.count), i === lastBeat, a.name))); // не побил — карты закрыты
  } else if (v.lastTrick) {
    const lt = v.lastTrick;
    const prev = el('div', 'prev');
    prev.append(el('div', 'label', `Oldingi: ${lt.winner} — ${lt.beaten ? 'urdi' : 'olib ketdi'}`), cardRow(lt.cards));
    mid.append(prev);
  } else {
    mid.append(el('div', 'label hint', myTurn ? 'Kartani tanlab, yuring' : 'Stol boʻsh'));
  }

  // козырь и колода — справа
  const side = el('div', 'deck');
  const pile = el('div', 'pile');
  pile.append(cardEl(v.trump, 'trump'), ...(v.deck ? [backEl('top')] : []));
  side.append(pile, el('div', 'label', `Kozir · ${v.deck ? `dastada ${v.deck}` : 'dasta tugadi'}`));
  const center = el('div', 'center');
  center.append(mid, side);
  if (wide) {
    const row = el('div', 'row');
    row.append(left, center, right);
    felt.append(row);
  } else felt.append(center);

  if (v.points !== null) felt.append(el('div', 'mine', `Ochkolaringiz: ${v.points}`));
  $('table').append(felt);

  // своя рука: нажать — выбрать, ещё раз — снять
  const key = JSON.stringify([v.hand, v.turn, v.table?.answers.length ?? -1]);
  if (key !== handKey) {
    handKey = key;
    picked = [];
  }
  // отвечаю: карты, которыми можно побить, подсвечены зелёным, остальные приглушены —
  // сразу видно, чем бить (раньше казалось, что «бить нечем»)
  const beaters = myTurn && v.table
    ? new Set(combos(v.hand.length, v.table.need).filter((ix) => buraBeatsAll(ix.map((i) => v.hand[i]), v.table.best, v.trump.s)).flat())
    : null;
  if (v.hand.length) {
    const hand = el('div', 'hand' + (myTurn ? ' active' : ''));
    v.hand.forEach((c, i) => {
      const e = cardEl(c, 'big' + (picked.includes(i) ? ' picked' : '') + (beaters ? (beaters.has(i) ? ' beat' : ' weak') : ''));
      e.style.setProperty('--fan', `${(i - (v.hand.length - 1) / 2) * 7}deg`);
      e.onclick = () => {
        if (!myTurn) return toast('Hozir sizning navbatingiz emas.');
        picked = picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i];
        buraAnim.toggled = i;
        tg?.HapticFeedback?.selectionChanged?.();
        render(view);
      };
      hand.append(e);
    });
    $('table').append(hand);
  }

  const send = async (cards) => {
    if (await run('move', { cards })) tg?.HapticFeedback?.impactOccurred('light');
  };
  let play = null;
  let drop = null;
  if (myTurn && !v.table) {
    play = button(`▶ Yurish${picked.length ? ` (${picked.length})` : ''}`, () => (picked.length ? send(picked) : toast('Avval kartani tanlang.')), picked.length ? 'go' : 'go idle');
  } else if (myTurn) {
    // ответ: «Урish» — выбранными картами; «Ташлаш» — сбросить рубашкой вверх: выбранные, если их
    // ровно сколько нужно и они не бьют, иначе — самые ненужные
    const n = v.table.need;
    const sel = picked.map((i) => v.hand[i]);
    const selBeats = picked.length === n && buraBeatsAll(sel, v.table.best, v.trump.s);
    const canBeat = combos(v.hand.length, n).some((ix) => buraBeatsAll(ix.map((i) => v.hand[i]), v.table.best, v.trump.s));
    if (canBeat) {
      play = button(`⚔ Urish${picked.length ? ` (${picked.length})` : ''}`, () => {
        if (picked.length !== n) return toast(`${n} ta karta tanlang.`);
        if (!selBeats) return toast('Bu kartalar ura olmaydi — yashil belgilangan kartalarni tanlang.');
        send(picked);
      }, selBeats ? 'go' : 'go idle');
    }
    const dropIx = picked.length === n && !selBeats ? picked : weakest(v.hand, n, v.trump.s);
    drop = button(`🂠 Tashlash (${n})`, () => send(dropIx), canBeat ? 'soft' : 'go');
  }
  const mine = v.seats.find((x) => x.id === v.you.id);
  const undoBtn = v.canUndo ? button('↩ Qaytarish', undoMove, 'ghost') : null; // только против ботов
  actions(play, drop, undoBtn, mine && !mine.out && v.phase === 'playing' ? resignBtn() : null, v.phase === 'over' ? againBtn() : null);
  fitMid(mid); // после руки и кнопок — иначе их высота не учтена
  animateBura(v);
}

// ---------- мафия ----------

const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

// Мафия: плашка фазы (что делать сейчас и сколько осталось), своя роль с целью, игроки сеткой
// (нажать — голос), журнал событий списком, правила под спойлером. Ночью страница тёмная.
const AVATAR_COLORS = ['#e57373', '#64b5f6', '#81c784', '#ffb74d', '#ba68c8', '#4db6ac', '#f06292', '#a1887f', '#7986cb', '#dce775'];
const avatarColor = (id) => AVATAR_COLORS[Math.abs(Number(id) || 0) % AVATAR_COLORS.length];

// ---------- мафия: анимации ----------
// Страница перерисовывается целиком, поэтому каждое движение — от прошлого состояния: смена фазы
// (плашка «проезжает», страница плавно темнеет/светлеет), новый голос (значок подпрыгивает, мой
// выбор «отзывается»), выбывший (встряхивается и гаснет), новое событие в журнале (выезжает сверху).
const mafiaAnim = { phase: null, votes: {}, alive: null, last: null, myVote: undefined, room: null };

function animateMafia(v) {
  const A = mafiaAnim;
  const phaseKey = v.status.over ? 'over' : `${v.stage}-${v.round}`;
  const fresh = A.room !== roomId; // другая комната — без анимаций «изменений»
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const grid = $('table').querySelector('.seats.grid');
  const cardOf = (id) => grid?.querySelector(`[data-id="${id}"]`);
  const go = (node, frames, opt) => node && !calm && node.animate(frames, { easing: 'cubic-bezier(.2,.8,.25,1)', ...opt });

  if (fresh || A.phase !== phaseKey) {
    // новая фаза: плашка въезжает, роль и игроки появляются по очереди
    go($('table').querySelector('.phase'), [{ transform: 'translateY(-14px) scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520 });
    go($('table').querySelector('.role'), [{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: 90, fill: 'backwards' });
    [...(grid?.children ?? [])].forEach((c, i) =>
      go(c, [{ transform: 'translateY(12px) scale(.96)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, delay: 140 + i * 45, fill: 'backwards' }));
  } else {
    // голоса: значок подпрыгивает, когда за игрока добавился голос
    for (const s of v.seats) {
      if ((s.votes ?? 0) > (A.votes[s.id] ?? 0)) {
        go(cardOf(s.id)?.querySelector('.vt'), [{ transform: 'scale(.2)' }, { transform: 'scale(1.35)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 420 });
      }
    }
    // мой выбор — карточка «отзывается»
    if (v.me && v.me.vote !== A.myVote && v.me.vote !== null) {
      go(v.me.vote === 0 ? grid?.querySelector('.seat.none') : cardOf(v.me.vote), [{ transform: 'scale(1)' }, { transform: 'scale(1.06)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: 320 });
    }
  }
  // выбывший: встряхивается и гаснет
  if (A.alive && !fresh) {
    for (const s of v.seats) {
      if (A.alive.has(s.id) && !s.alive) {
        go(cardOf(s.id), [
          { transform: 'none', filter: 'none', opacity: 1 },
          { transform: 'translateX(-6px) rotate(-2deg)', offset: 0.15 },
          { transform: 'translateX(6px) rotate(2deg)', offset: 0.3 },
          { transform: 'translateX(-4px)', offset: 0.45 },
          { transform: 'none', filter: 'grayscale(1)', opacity: 0.45 },
        ], { duration: 900, delay: 300, fill: 'backwards' });
      }
    }
  }
  // журнал: новые события выезжают сверху
  // журнал приходит последними 8 событиями — новые ищем до прошлого последнего
  const shown = [...v.log].reverse();
  const seen = shown.indexOf(A.last);
  const newLog = fresh || A.last === null ? 0 : seen < 0 ? shown.length : seen;
  if (newLog > 0) {
    [...$('moves').children].slice(0, newLog).forEach((e, i) =>
      go(e, [{ transform: 'translateY(-10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 400, delay: i * 80, fill: 'backwards' }));
  }

  A.room = roomId;
  A.phase = phaseKey;
  A.votes = Object.fromEntries(v.seats.map((s) => [s.id, s.votes ?? 0]));
  A.alive = new Set(v.seats.filter((s) => s.alive).map((s) => s.id));
  A.last = v.log.at(-1) ?? null;
  A.myVote = v.me?.vote ?? null;
}

function renderMafia(v) {
  const me = v.me;
  const night = v.stage === 'night';
  document.body.classList.toggle('mafia-night', night && !v.status.over);
  const table = $('table');
  const nameOf = (id) => v.seats.find((x) => x.id === id)?.name;

  // что делать сейчас — одной фразой, крупно
  let todo;
  if (v.status.over) todo = v.status.text;
  else if (!me) todo = 'Siz tomosha qilyapsiz.';
  else if (!me.alive) todo = 'Siz oʻyindan chiqdingiz — endi faqat tomosha.';
  else if (night) todo = me.role === 'hunter' ? 'Kimni ovlaysiz? Pastdan oʻyinchini bosing 👇' : 'Shahar uxlaydi. Ovchilar qurbon tanlayapti — kuting…';
  else todo = 'Kim ovchi? Muhokama qiling va haydaladiganni bosing 👇';
  const myVote = me?.vote === undefined || me?.vote === null ? null : me.vote === 0 ? 'Hech kim' : nameOf(me.vote);

  const phase = el('div', 'phase ' + (v.status.over ? 'over' : night ? 'night' : 'day'));
  const top = el('div', 'ph-top');
  top.append(el('div', 'ph-title', v.status.over ? '🏁 Oʻyin tugadi' : night ? `🌙 ${v.round}-kecha` : `☀️ ${v.round}-kun`));
  const timer = el('div', 'ph-timer', '');
  if (!v.status.over && v.left !== null) top.append(timer);
  phase.append(top, el('div', 'ph-todo', todo));
  if (myVote && !v.status.over) phase.append(el('div', 'ph-vote', `✅ Ovozingiz: ${myVote}`));
  else if (v.canVote && !v.status.over) phase.append(el('div', 'ph-vote wait', '⏳ Siz hali ovoz bermadingiz'));
  table.append(phase);

  if (!v.status.over) {
    const until = Date.now() + (v.left ?? 0) * 1000;
    const draw = () => {
      const sec = Math.max(0, Math.round((until - Date.now()) / 1000));
      timer.textContent = mmss(sec);
      timer.classList.toggle('low', sec <= 10);
      setStatus(night ? 'Tun — ovchilar vaqti' : 'Kun — shahar vaqti', v.canVote && me?.vote === null ? 'turn' : '');
    };
    draw();
    if (v.left !== null) tick = setInterval(draw, 1000);
  } else setStatus(v.status.winner === 'hunter' ? '🔫 Ovchilar yutdi' : '🙂 Oddiy oʻyinchilar yutdi', 'alert');

  // своя роль — видна только себе
  if (me) {
    const hunter = me.role === 'hunter';
    const role = el('div', 'role ' + me.role);
    role.append(el('div', 'ic', hunter ? '🔫' : '🙂'));
    const txt = el('div', 'tx');
    txt.append(el('div', 'big', `Siz — ${hunter ? 'OVCHI' : 'ODDIY OʻYINCHI'}`));
    txt.append(el('div', 'hint', !me.alive ? 'Siz oʻyindan chiqdingiz.'
      : hunter ? 'Maqsad: oddiy oʻyinchilarni kamaytirish. Kechasi qurbon tanlaysiz, kunduzi oʻzingizni oshkor qilmang.'
      : 'Maqsad: ovchilarni topib haydash. Kunduzi shubhali oʻyinchiga ovoz bering.'));
    if (hunter && me.alive) txt.append(el('div', 'hint mates', me.mates.length ? `🤝 Sheriklaringiz: ${me.mates.join(', ')}` : '🤝 Siz yagona ovchisiz.'));
    role.append(txt);
    table.append(role);
  }

  // кто ещё в игре
  const alive = v.seats.filter((s) => s.alive).length;
  const deadHunters = v.seats.filter((s) => !s.alive && s.role?.includes('ovchi')).length;
  const counts = el('div', 'counts');
  counts.append(el('span', '', `👥 Tirik: ${alive} / ${v.seats.length}`), el('span', '', `🔫 Ovchilar: ${v.hunters - deadHunters} ta qoldi`));
  if (!v.status.over && v.waitingFor) counts.append(el('span', '', `🗳 Kutilmoqda: ${v.waitingFor}`));
  table.append(counts);

  // игроки сеткой: нажать — голос; видны голоса (днём — всем, ночью — охотникам)
  const grid = el('div', 'seats grid');
  for (const s of v.seats) {
    const can = !v.status.over && v.targets.includes(s.id);
    const cls = 'seat' + (s.alive ? '' : ' dead') + (me?.vote === s.id ? ' voted' : '') + (s.id === v.you.id ? ' me' : '') + (can ? ' can' : '') + (s.role?.includes('ovchi') ? ' hunter' : '');
    const card = el(can ? 'button' : 'div', cls);
    card.dataset.id = s.id;
    // в кружке — первая буква имени; у ботов (имя с 🤖) — робот
    const letter = (s.name ?? '').includes('🤖') ? '🤖' : ((s.name ?? '').match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase();
    const av = el('div', 'av', s.alive ? letter : '💀');
    if (s.alive) av.style.background = avatarColor(s.id);
    card.append(av);
    const info = el('div', 'inf');
    info.append(el('div', 'nm', (s.name ?? '').replace('🤖', '').trim() + (s.id === v.you.id ? ' (siz)' : '')));
    if (s.role) info.append(el('div', 'rl', s.role));
    if (s.by.length) info.append(el('div', 'by', `${night ? '🔫' : '🗳'} ${s.by.join(', ')}`));
    card.append(info);
    if (s.votes) card.append(el('div', 'vt', String(s.votes)));
    if (can) card.onclick = () => vote(s.id);
    grid.append(card);
  }
  if (!v.status.over && v.targets.includes(0)) {
    const none = button(`🤷 Hech kimni haydamaymiz${v.noneVotes ? ` · 🗳 ${v.noneVotes}` : ''}`, () => vote(0), 'seat none' + (me?.vote === 0 ? ' voted' : ''));
    grid.append(none);
  }
  table.append(grid);

  // правила — коротко, под спойлером
  const rules = el('details', 'rules');
  rules.append(el('summary', '', '❓ Qoidalar'));
  for (const line of [
    '🔫 Ovchilar yashirin. Har kecha ular bitta oʻyinchini «ovlaydi» — u oʻyindan chiqadi.',
    '☀️ Kunduzi hamma muhokama qiladi va ovoz beradi: eng koʻp ovoz olgan haydaladi. Teng boʻlsa — hech kim.',
    '🙂 Oddiy oʻyinchilar yutadi — barcha ovchilar haydalsa.',
    '🔫 Ovchilar yutadi — ular oddiy oʻyinchilardan kam boʻlmasa.',
    '⏳ Vaqt yetmasa — «+30 soniya» tugmasi.',
  ]) rules.append(el('div', '', line));
  table.append(rules);

  // журнал: что было ночью и днём — списком, новое сверху
  const moves = $('moves');
  moves.textContent = '';
  moves.classList.add('feed');
  for (const line of [...v.log].reverse()) moves.append(el('div', 'ev', line));

  const more = v.canExtend ? button(`⏳ +${v.extendSec} soniya`, () => run('move', { extend: true })) : null;
  const leave = me?.alive && !v.status.over ? button('🚪 Oʻyindan chiqish', confirmLeave, 'danger') : null;
  // свой голос можно снять, пока фаза идёт; с ботами — ещё и вернуть игру к началу прошлой фазы
  const unvote = me?.vote !== null && me?.vote !== undefined && v.phase === 'playing'
    ? button('✖ Ovozimni bekor qilish', () => run('move', { unvote: true }), 'ghost') : null;
  const back = v.canUndo ? button('↩ Qaytarish', undoMove, 'ghost') : null;
  actions(unvote, back, more, leave, v.phase === 'over' ? againBtn() : null);
  animateMafia(v);
}

async function vote(target) {
  if (await run('move', { target })) tg?.HapticFeedback?.impactOccurred('light');
}

function confirmLeave() {
  const go = (ok) => ok && run('resign');
  try {
    tg.showConfirm('Oʻyindan chiqasizmi? Qaytib boʻlmaydi.', go);
  } catch {
    go(confirm('Oʻyindan chiqasizmi? Qaytib boʻlmaydi.'));
  }
}

// ---------- викторина «Millioner» ----------

const LETTERS = ['A', 'B', 'C', 'D'];
const money = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} soʻm`;
const quizPick = { key: null, i: null }; // выбранный, но ещё не подтверждённый вариант
let quizFelt = null; // вибрация на ответ — один раз
const quizRing = { key: null, total: 1 }; // полный срок вопроса — для кольца таймера
let quizCheered = null; // окно поздравления появляется с анимацией один раз на вопрос

function confirmWalk(v) {
  const text = `${money(v.won)} bilan oʻyindan chiqasizmi?`;
  const go = (ok) => ok && run('resign');
  try {
    tg.showConfirm(text, go);
  } catch {
    go(confirm(text));
  }
}

const QZ_OUT = { lose: '❌', time: '⏱', walk: '💼', win: '🏆' };

function renderQuiz(v) {
  const player = v.you.player;
  const me = v.alive; // ещё в игре: может отвечать
  const table = $('table');
  for (const p of v.players) {
    let note = `💰 ${money(p.prize)}`;
    if (p.out) note = `${QZ_OUT[p.out]} ${note}`;
    else if (p.answered) note = `✅ ${note}`;
    if (p.chosen !== null && p.chosen !== undefined && v.question) note = `${LETTERS[p.chosen]} · ${note}`;
    $('players').append(playerRow(null, p.name, p.id === v.you.id, !p.out && v.phase === 'playing', note));
  }
  if (v.loading) {
    setStatus('🧠 Sunʼiy intellekt savollarni tuzyapti… (10–30 soniya)', 'wait');
    table.append(el('div', 'qz-wait', '⏳'));
    return actions(me ? button('Chiqish', () => run('resign'), 'danger') : null);
  }
  if (v.error && !v.status.over) {
    setStatus(v.error, 'alert');
    return actions(me ? button('🔄 Qayta urinish', () => run('move', { retry: true }), 'go') : null, me ? button('Chiqish', () => run('resign'), 'danger') : null);
  }
  const q = v.question;
  const key = `${v.id}:${v.idx}`;
  if (quizPick.key !== key) Object.assign(quizPick, { key, i: null });
  const asking = v.stage === 'ask' && !v.status.over;
  const revealed = q.correct !== null;
  const waiting = me && asking && v.chosen !== null; // ответил, ждём остальных
  const right = revealed && v.chosen === q.correct;

  const say = () => {
    if (v.status.over) {
      if (v.multi) return [v.status.text, v.status.text.startsWith('🏆') ? 'turn' : 'alert'];
      return [v.status.kind === 'win' ? `🏆 ${v.status.text}` : v.status.text, v.status.kind === 'win' ? 'turn' : 'alert'];
    }
    if (player && !me) return [`${v.outcome} Endi tomosha qilyapsiz.`, 'alert'];
    if (!player) return [asking ? 'Oʻyinchilar oʻylayapti. Siz tomosha qilyapsiz.' : `Toʻgʻri javob — ${LETTERS[q.correct]}.`, ''];
    if (!asking) return [right ? `✅ Toʻgʻri! ${money(v.prizes[v.idx])}` : `Toʻgʻri javob — ${LETTERS[q.correct]}.`, 'turn'];
    if (waiting) return ['Javobingiz qabul qilindi. Boshqalar kutilyapti…', 'wait'];
    return [quizPick.i === null ? 'Javobni tanlang.' : 'Javobingiz shumi? Pastdagi tugmani bosing.', 'turn'];
  };
  setStatus(...say());

  // вибрация: верно — успех, неверно — ошибка (один раз на вопрос)
  if (revealed && quizFelt !== key) {
    quizFelt = key;
    if (v.chosen !== null) tg?.HapticFeedback?.notificationOccurred?.(right ? 'success' : 'error');
  }

  // верх, как в телевикторине: круглый таймер (без таймера — номер вопроса), под ним сумма вопроса
  const top = el('div', 'qz-top');
  const ring = el('div', 'qz-ring');
  const num = el('span', 'qz-ring-n', String(v.idx + 1));
  ring.append(num);
  const safeIdx = v.safe.filter((i) => i < v.idx).at(-1);
  const prize = el('div', 'qz-prize');
  prize.append(
    el('b', '', money(v.prizes[v.idx])),
    el('span', '', `${v.idx + 1} / ${v.count}-savol · 🛡 ${safeIdx === undefined ? '0 soʻm' : money(v.prizes[safeIdx])}`),
  );
  top.append(ring, prize);
  table.append(top, el('div', 'qz-q', q.text));
  const count = el('div', 'qz-modal-count'); // отсчёт в окне поздравления — тем же таймером
  if (v.left !== null && !v.status.over) {
    const until = Date.now() + v.left * 1000;
    const phaseKey = `${key}:${v.stage}`;
    if (quizRing.key !== phaseKey) Object.assign(quizRing, { key: phaseKey, total: Math.max(1, v.left) });
    const draw = () => {
      const sec = Math.max(0, Math.round((until - Date.now()) / 1000));
      num.textContent = String(sec);
      ring.style.setProperty('--p', String(Math.min(1, sec / quizRing.total)));
      ring.classList.toggle('low', asking && sec <= 10);
      ring.classList.toggle('pause', !asking);
      count.textContent = `Keyingi savol ${sec} soniyadan keyin…`;
    };
    draw();
    tick = setInterval(draw, 1000);
  } else ring.classList.add('idle');

  const opts = el('div', 'qz-opts');
  q.options.forEach((text, i) => {
    const b = el('button', 'qz-opt');
    b.append(el('span', 'qz-l', LETTERS[i]), el('span', 'qz-t', text));
    if (v.hall && !v.hidden.includes(i)) {
      const bar = el('span', 'qz-bar');
      bar.style.width = `${v.hall[i]}%`;
      b.append(bar, el('span', 'qz-pct', `${v.hall[i]}%`));
    }
    if (v.hidden.includes(i)) b.classList.add('gone');
    if (revealed && i === q.correct) b.classList.add('right');
    if (revealed && i === v.chosen && i !== q.correct) b.classList.add('wrong');
    if (!revealed && (waiting ? v.chosen : quizPick.i) === i) b.classList.add('pick');
    b.disabled = !me || !asking || waiting || v.hidden.includes(i);
    b.onclick = () => {
      quizPick.i = i;
      render(view);
    };
    opts.append(b);
  });
  table.append(opts);

  if (v.friend && asking) {
    const f = v.friend;
    const said = f.sure ? `Menimcha, javob — ${LETTERS[f.pick]}. Bunga aminman.` : `Aniq bilmayman… Balki ${LETTERS[f.pick]}?`;
    table.append(el('div', 'qz-friend', `📞 Doʻstingiz: «${said}»`));
  }
  if (revealed && q.note) table.append(el('div', 'qz-note', `💡 ${q.note}`));

  // верный ответ — окно поздравления; через REVEAL_SEC сервер сам переходит к следующему вопросу
  if (revealed && right && me && !v.status.over) {
    const box = el('div', 'qz-modal-box');
    box.append(
      el('div', 'qz-modal-emoji', '🎉'),
      el('div', 'qz-modal-title', 'Tabriklaymiz!'),
      el('div', 'qz-modal-text', `Toʻgʻri javob — ${LETTERS[q.correct]}. Yutugʻingiz: ${money(v.prizes[v.idx])}`),
      q.note ? el('div', 'qz-modal-note', `💡 ${q.note}`) : '',
      count,
    );
    const btns = el('div', 'qz-modal-btns');
    btns.append(button('➡️ Keyingi savol', () => run('move', { next: true }), 'go'), button('💼 Pulni olish', () => confirmWalk(v), 'danger'));
    box.append(btns);
    const modal = el('div', quizCheered === key ? 'qz-modal' : 'qz-modal anim');
    quizCheered = key;
    modal.append(box);
    table.append(modal);
  }

  if (me && !v.status.over) {
    const helps = el('div', 'qz-helps');
    for (const [kind, icon, label] of [['fifty', '50:50', ''], ['hall', '👥', 'Zal'], ['friend', '📞', 'Doʻst']]) {
      const b = el('button', 'qz-help');
      b.append(el('span', 'qz-help-i', icon), el('span', 'qz-help-t', label));
      b.onclick = () => run('move', { help: kind });
      b.disabled = !asking || waiting || v.used[kind];
      if (v.used[kind]) b.classList.add('used');
      helps.append(b);
    }
    table.append(helps);
  }

  // зинапоя выигрышей: пройденные, текущий, несгораемые
  const ladder = el('div', 'qz-ladder');
  v.prizes.forEach((p, i) => {
    const c = el('span', 'qz-step', money(p).replace(' soʻm', ''));
    if (i < v.reached) c.classList.add('done');
    if (i === v.idx) c.classList.add('now');
    if (v.safe.includes(i)) c.classList.add('safe');
    ladder.append(c);
  });
  table.append(ladder);

  if (!player) return actions();
  if (v.status.over) return actions(v.rematch ? button('🔄 Yana oʻynash', () => run('rematch'), 'go') : againBtn());
  if (!me) return actions();
  const walk = button('💼 Pulni olish', () => confirmWalk(v), 'danger');
  if (asking) {
    if (waiting) return actions();
    const go = quizPick.i === null ? null : button(`✅ Javobim — ${LETTERS[quizPick.i]}`, () => run('move', { answer: quizPick.i }), 'go');
    return actions(go, walk);
  }
  return actions(button('➡️ Keyingi savol', () => run('move', { next: true }), 'go'), walk);
}

// ---------- боулинг: 3D-дорожка — public/bowling3d.js, бросок считает сервер ----------

let bw = null;
let bwCreating = null;
let bwAnim = false; // идёт бросок: табло показывает счёт до него, чтобы не выдать результат раньше кеглей
let bwPrev = null;
const BW_SAY = { strike: '🎳 STRIKE!', spare: '✨ Spare!', gutter: '😬 Jo‘yakka ketdi' };

async function drawBowling3d() {
  if (bw) return true;
  if (!webgl()) {
    $('bowling3d').textContent = 'Bu qurilmada 3D ishlamaydi.';
    return false;
  }
  if (!bwCreating) {
    $('bowling3d').textContent = 'Yoʻlak yuklanmoqda…';
    bwCreating = import(MODULES.bowling)
      .then((mod) => {
        bw = mod.createBowling3d($('bowling3d'), {
          background: 0x15171f,
          onThrow: async (t, steer) => {
            localStorage.setItem('bowlingThrows', String(Number(localStorage.getItem('bowlingThrows') ?? 0) + 1));
            if (!(await run('move', { throw: t, steer }))) render(view);
          },
        });
      })
      .catch((e) => {
        console.error(e);
        $('bowling3d').textContent = 'Yoʻlak yuklanmadi.';
      })
      .finally(() => (bwCreating = null));
  }
  await bwCreating;
  return Boolean(bw);
}

function bowlingBoard(v) {
  const box = el('div', 'bw-board');
  for (const p of v.players) {
    const row = el('div', 'bw-row' + (p.id === v.turn && !v.status.over ? ' now' : '') + (p.out ? ' out' : ''));
    const name = el('div', 'bw-name', p.name + (p.id === v.you.id ? ' (siz)' : ''));
    row.append(name);
    const grid = el('div', 'bw-frames');
    for (let f = 0; f < 10; f++) {
      const fr = p.frames[f];
      const cell = el('div', 'bw-f' + (f === 9 ? ' last' : '') + (p.id === v.turn && f === v.frame && !v.status.over ? ' cur' : ''));
      const marks = el('div', 'bw-m');
      const n = f === 9 ? 3 : 2;
      for (let k = 0; k < n; k++) {
        let m = fr?.marks[k] ?? '';
        if (f < 9 && m === 'X') m = k === 0 ? '' : 'X'; // страйк — во второй клетке, как на табло
        if (f < 9 && fr?.marks[0] === 'X' && k === 1) m = 'X';
        marks.append(el('span', m === 'X' ? 'x' : m === '/' ? 's' : '', m));
      }
      cell.append(marks, el('div', 'bw-t', fr?.total ?? ''));
      grid.append(cell);
    }
    row.append(grid, el('div', 'bw-sum', String(p.total)));
    box.append(row);
  }
  return box;
}

// Наклон телефона двигает шар влево-вправо перед броском. В Telegram — его датчик (Bot API 8.0, радианы),
// в браузере — deviceorientation (градусы; на iPhone нужно разрешение по нажатию). Выбор помнится на телефоне.
let tiltOn = localStorage.getItem('bowlingTilt') !== '0';
let tiltRunning = false;
const onTgTilt = () => bw?.tilt((tg.DeviceOrientation.gamma ?? 0) * (180 / Math.PI));
const onWebTilt = (e) => bw?.tilt(e.gamma);
const tgTilt = () => Boolean(tg?.DeviceOrientation && tg.isVersionAtLeast?.('8.0'));
async function startTilt(byTap = false) {
  if (tiltRunning) return true;
  if (tgTilt()) {
    tg.onEvent('deviceOrientationChanged', onTgTilt);
    tg.DeviceOrientation.start({ refresh_rate: 50 });
    tiltRunning = true;
    return true;
  }
  if (!('DeviceOrientationEvent' in window)) return false;
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    if (!byTap) return false; // iPhone: спросить можно только по нажатию
    if ((await DeviceOrientationEvent.requestPermission().catch(() => 'denied')) !== 'granted') return false;
  }
  addEventListener('deviceorientation', onWebTilt);
  tiltRunning = true;
  return true;
}
function stopTilt() {
  if (!tiltRunning) return;
  if (tgTilt()) {
    tg.offEvent?.('deviceOrientationChanged', onTgTilt);
    tg.DeviceOrientation.stop?.();
  } else removeEventListener('deviceorientation', onWebTilt);
  tiltRunning = false;
  bw?.tilt(null);
}
async function toggleTilt() {
  tiltOn = !tiltOn;
  localStorage.setItem('bowlingTilt', tiltOn ? '1' : '0');
  if (tiltOn && !(await startTilt(true))) toast('Bu qurilmada egish sezgichi yoʻq.');
  if (!tiltOn) stopTilt();
  render(view);
}

async function renderBowling(v) {
  const ok = await drawBowling3d();
  if (view !== v) return; // пока грузился модуль, пришло новое состояние
  const me = v.players.find((p) => p.id === v.you.id && !p.out);
  if (ok) {
    const started = bw.update({ rack: v.rack, last: v.last, canThrow: v.myTurn && !bwAnim }, (last) => {
      bwAnim = false;
      const turnName = v.players.find((p) => p.id === last.by)?.name ?? '';
      toast(BW_SAY[last.mark] ?? `${turnName}: ${last.count} ta kegli`);
      if (last.mark === 'strike' && last.by === v.you.id) tg?.HapticFeedback?.notificationOccurred?.('success');
      render(view);
    });
    if (started) bwAnim = true;
  }
  const shown = bwAnim && bwPrev ? bwPrev : v;
  if (!bwAnim) bwPrev = v;
  $('table').replaceChildren(bowlingBoard(shown));
  // как бросать — по шагам; новичку (меньше 3 своих бросков) — полностью, дальше — одной строкой
  if (v.myTurn && !bwAnim && !v.status.over) {
    const tips = [
      ['👆', 'Sharni chapga yoki oʻngga suring — joyini tanlang'],
      ['⬆️', 'Barmoqni tepaga tez suring — shar otiladi. Qancha tez boʻlsa, shuncha kuchli'],
      ['↪️', 'Barmoqni yoy qilib yurgizsangiz, shar burilib boradi'],
      tiltOn ? ['📱', 'Shar dumalayotganda telefonni chapga-oʻngga egib, uni boshqaring'] : null,
    ].filter(Boolean);
    const box = el('div', 'bw-tips');
    if (Number(localStorage.getItem('bowlingThrows') ?? 0) < 3) for (const [icon, text] of tips) {
      const row = el('div', 'bw-tip');
      row.append(el('span', 'bw-tip-i', icon), el('span', '', text));
      box.append(row);
    }
    else box.append(el('div', 'bw-tip short', tiltOn ? '👆 joy tanlang · ⬆️ tez suring · 📱 egib boshqaring' : '👆 joy tanlang · ⬆️ tez suring · ↪️ yoy — burilish'));
    $('table').prepend(box);
  }
  const turnName = v.players.find((p) => p.id === v.turn)?.name ?? '';
  const say = () => {
    if (bwAnim) return ['🎳 Shar ketdi…', 'wait'];
    if (v.status.over) return [v.status.text, 'turn'];
    const left = v.left !== null ? ` · ⏱ ${Math.max(0, Math.round((bowlUntil - Date.now()) / 1000))}` : '';
    if (v.myTurn) return [`🎳 Navbat sizda: ${v.frame + 1}-freym, ${v.ball}-otish${left}`, 'turn'];
    return [`Navbat: ${turnName} — ${v.frame + 1}-freym${left}`, ''];
  };
  const bowlUntil = Date.now() + (v.left ?? 0) * 1000;
  setStatus(...say());
  clearInterval(tick);
  if (v.left !== null && !v.status.over) tick = setInterval(() => view === v && setStatus(...say()), 1000);
  // звук: вкл/выкл, выбор помнится на телефоне
  const snd = bw?.sound;
  if (tiltOn && ok && !v.status.over) startTilt();
  if (v.status.over) stopTilt();
  const tiltBtn = ok && !v.status.over ? button(tiltOn ? '📱 Egish: yoqilgan' : '📱 Egish: oʻchiq', toggleTilt, 'ghost') : null;
  const soundBtn = snd ? button(snd.muted ? '🔇 Ovoz' : '🔊 Ovoz', () => (snd.setMuted(!snd.muted), snd.unlock(), render(view)), 'ghost') : null;
  if (v.status.over) return actions(v.rematch ? button('🔄 Yana oʻynash', () => run('rematch'), 'go') : againBtn(), soundBtn);
  return actions(me && !v.status.over ? button('Chiqish', () => run('resign'), 'danger') : null, tiltBtn, soundBtn);
}

// ---------- бильярд: 3D-стол — public/billiards3d.js, удар считает сервер ----------

let bl = null;
let blCreating = null;
let blAnim = false;
let blPrev = null;
let blAim = null; // последний прицел соперника

// Свой прицел — остальным: не чаще 12 раз в секунду и не больше одного запроса разом; на медленной связи
// промежуточные положения пропускаются, уходит последнее
let aimNext = null;
let aimBusy = false;
async function sendAim(a) {
  if (view?.vsBot && !view.viewers?.length) return; // с ботом и без зрителей показывать некому
  aimNext = a;
  if (aimBusy) return;
  aimBusy = true;
  while (aimNext) {
    const body = aimNext;
    aimNext = null;
    await Promise.all([api('aim', body).catch(() => {}), new Promise((r) => setTimeout(r, 80))]);
  }
  aimBusy = false;
}

async function drawBilliards3d() {
  if (bl) return true;
  if (!webgl()) {
    $('billiards3d').textContent = 'Bu qurilmada 3D ishlamaydi.';
    return false;
  }
  if (!blCreating) {
    $('billiards3d').textContent = 'Stol yuklanmoqda…';
    blCreating = import(MODULES.billiards)
      .then((mod) => {
        bl = mod.createBilliards3d($('billiards3d'), {
          background: 0x15171f,
          onAim: sendAim,
          onShot: async (body) => {
            aimNext = null;
            localStorage.setItem('billiardsShots', String(Number(localStorage.getItem('billiardsShots') ?? 0) + 1));
            if (!(await run('move', body))) render(view);
          },
        });
        if (blAim) bl.watch(blAim);
      })
      .catch((e) => {
        console.error(e);
        $('billiards3d').textContent = 'Stol yuklanmadi.';
      })
      .finally(() => (blCreating = null));
  }
  await blCreating;
  return Boolean(bl);
}

function billiardsBoard(v) {
  const box = el('div', 'bl-board');
  for (const p of v.players) {
    const row = el('div', `bl-row${p.side === v.turn && !v.status.over ? ' now' : ''}`);
    row.append(el('span', 'bl-name', `${p.side === 'w' ? '⚪' : '⚫'} ${p.name ?? ''}${p.id === v.you.id ? ' (siz)' : ''}`));
    // только забитые этим игроком шары (владелец: «просто показывай забитые шары»)
    const balls = el('span', 'bl-balls');
    for (const n of p.pocketed ?? []) balls.append(el('span', `bl-dot b${n}`, n ? String(n) : ''));
    if (!p.pocketed?.length) balls.append(el('span', 'bl-open', 'hali yoʻq'));
    row.append(balls, el('span', 'bl-count', String(p.pocketed?.length ?? 0)));
    box.append(row);
  }
  return box;
}

async function renderBilliards(v) {
  const ok = await drawBilliards3d();
  if (view !== v) return;
  const me = v.me;
  if (ok) {
    const started = bl.update({ balls: v.balls, last: v.last, canShoot: v.myTurn && !blAnim, inHand: v.myTurn ? v.inHand : null, targets: v.targets, live: !v.myTurn && !v.status.over }, (last) => {
      blAnim = false;
      if (last.foul) toast(`⚠️ ${last.foul}`);
      else if (last.pocketed.length) toast(`🎱 Tushdi: ${last.pocketed.map((n) => n || 'oq shar').join(', ')}`);
      render(view);
    });
    if (started) blAnim = true;
  }
  const shown = blAnim && blPrev ? blPrev : v;
  if (!blAnim) blPrev = v;
  $('table').replaceChildren(billiardsBoard(shown));
  if (v.myTurn && !blAnim && !v.status.over) {
    const tips = [
      bl?.view === '2d'
        ? ['👆', 'Kiyni barmoq bilan ushlab, oq shar atrofida aylantiring — shar kiyning qarama-qarshi tomoniga ketadi. ◀ ▶ — aniq toʻgʻrilash']
        : ['👆', 'Barmoqni stol ustida chapga-oʻngga suring — kiy buriladi, nigoh kiy ortidan boradi. ◀ ▶ — aniq toʻgʻrilash'],
      ['⬇️', 'Stolning oʻng chetidagi «Kuch» chizigʻini pastga torting va qoʻyib yuboring — zarba'],
      ['🔄', '3D: ikki barmoq bilan stolni aylantiring. Stolni ikki marta bossangiz — kiy ortidagi koʻrinish qaytadi'],
      ['⚪', 'Pastdagi oq doira: tepasini bossangiz — shar oldinga ketadi, pastini — orqaga qaytadi, chap-oʻngini — bortdan oʻsha tomonga buriladi'],
    ].filter(Boolean);
    const box = el('div', 'bw-tips');
    if (Number(localStorage.getItem('billiardsShots') ?? 0) < 4)
      for (const [icon, text] of tips) {
        const row = el('div', 'bw-tip');
        row.append(el('span', 'bw-tip-i', icon), el('span', '', text));
        box.append(row);
      }
    else box.append(el('div', 'bw-tip short', `${v.inHand ? '✋ oq sharni qoʻying · ' : ''}👆 kiyni ushlab buring · ➡️ kuch · ⚪ aylanish · ✌️ stolni aylantirish`));
    $('table').prepend(box);
  }
  const name = (c) => v.players.find((p) => p.side === c)?.name ?? '';
  const say = () => {
    if (blAnim) return ['🎱 Zarba…', 'wait'];
    if (v.status.over) return [v.status.text, 'turn'];
    const left = v.left !== null ? ` · ⏱ ${Math.max(0, Math.round((until - Date.now()) / 1000))}` : '';
    const note = v.text ? `${v.text} ` : '';
    if (v.myTurn) return [`${note}🎱 Navbat sizda${v.breakShot ? ' — razbivka' : ''}${left}`, 'turn'];
    return [`${note}Navbat: ${name(v.turn)}${left}`, ''];
  };
  const until = Date.now() + (v.left ?? 0) * 1000;
  setStatus(...say());
  clearInterval(tick);
  if (v.left !== null && !v.status.over) tick = setInterval(() => view === v && setStatus(...say()), 1000);
  const snd = bl?.sound;
  const soundBtn = snd ? button(snd.muted ? '🔇 Ovoz' : '🔊 Ovoz', () => (snd.setMuted(!snd.muted), snd.unlock(), render(view)), 'ghost') : null;
  // вид стола: 2D (сверху, по умолчанию) или 3D (с наклона); выбор помнится на телефоне
  const viewBtn = bl ? button(bl.view === '2d' ? '🧊 3D' : '🔲 2D', () => (bl.setView(bl.view === '2d' ? '3d' : '2d'), render(view)), 'ghost') : null;
  if (v.status.over) return actions(v.rematch ? button('🔄 Yana oʻynash', () => run('rematch'), 'go') : againBtn(), viewBtn, soundBtn);
  return actions(me ? button('Taslim boʻlish', () => run('resign'), 'danger') : null, viewBtn, soundBtn);
}

function rowOfBacks(n) {
  const row = el('div', 'cards');
  for (let i = 0; i < n; i++) row.append(backEl());
  return row;
}

// ---------- старт ----------

(async () => {
  if (!initData) return fail('Oʻyinni Telegram orqali oching.');
  if (!roomId) {
    // открыт из чата с ботом — меню игр
    const info = await fetch('/api/levels').then((r) => r.json()).catch(() => null);
    if (!info) return fail('Server javob bermadi.');
    return render({ menu: true, title: 'Oʻyinlar', games: info.games });
  }
  try {
    render(await api('join'));
  } catch (e) {
    return fail(e.message);
  }
  listen();
})();
