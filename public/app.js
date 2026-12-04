// Mini App: шахматы. Сервер — источник правды: присылает позицию и список ваших ходов,
// страница только рисует доску и отправляет выбранный ход.
// Открыт по ссылке из группы — комната группы; открыт из чата с ботом (без комнаты) —
// меню уровней и партия с ботом.
const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();

const $ = (id) => document.getElementById(id);
const initData = tg?.initData ?? '';
let roomId = tg?.initDataUnsafe?.start_param ?? '';
const solo = !roomId;
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const T = '︎';

let view = null;
let selected = null;

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2500);
}

function fail(text) {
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

/** Поток обновлений: fetch, чтобы передать заголовок авторизации (EventSource так не умеет). */
async function listen() {
  for (let delay = 1000; ; delay = Math.min(delay * 2, 15000)) {
    try {
      const res = await fetch(`/api/room/${roomId}/stream`, { headers: { Authorization: `tma ${initData}` } });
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
        }
      }
    } catch {
      /* обрыв — переподключаемся */
    }
    await new Promise((r) => setTimeout(r, delay));
  }
}

function boardFromFen(fen) {
  const rows = fen.split(' ')[0].split('/');
  const cells = {};
  rows.forEach((row, r) => {
    let c = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) c += Number(ch);
      else {
        cells['abcdefgh'[c] + (8 - r)] = { color: ch === ch.toUpperCase() ? 'w' : 'b', type: ch.toLowerCase() };
        c++;
      }
    }
  });
  return cells;
}

function render(v) {
  view = v;
  $('title').textContent = v.title;
  const status = $('status');
  const players = $('players');
  players.innerHTML = '';

  if (v.phase === 'waiting') {
    status.className = 'status';
    status.textContent = v.menu
      ? 'Bot bilan oʻyin.'
      : v.waiting.length < 2 ? 'Ikkinchi oʻyinchi kutilyapti — u ham shu havolani ochsin. Yoki bot bilan oʻynang.' : 'Boshlayapmiz…';
    for (const name of v.waiting) players.append(playerRow(null, name, false, false));
    $('board').innerHTML = '';
    $('moves').textContent = '';
    $('resign').hidden = true;
    $('vsbot').hidden = !v.you.player || picking;
    drawLevels(v);
    return;
  }
  $('vsbot').hidden = true;
  $('levels').hidden = true;
  $('again').hidden = !(solo && v.phase === 'over');

  const meColor = v.you.color;
  for (const c of meColor === 'b' ? ['w', 'b'] : ['b', 'w']) {
    const p = v.players[c];
    players.append(playerRow(c, p.name, p.id === v.you.id, v.phase === 'playing' && v.turn === c));
  }

  if (v.status.over) {
    const who = v.status.winner ? ` Gʻolib: ${v.players[v.status.winner].name}.` : '';
    status.className = 'status alert';
    status.textContent = `${v.status.text}${who}`;
  } else if (meColor && v.turn === meColor) {
    status.className = 'status turn';
    status.textContent = v.check ? 'Shoh! Sizning navbatingiz.' : 'Sizning navbatingiz.';
  } else {
    status.className = v.check ? 'status alert' : 'status';
    status.textContent = `${v.check ? 'Shoh! ' : ''}${v.players[v.turn].name} yuradi.` + (meColor ? '' : ' Siz oʻyinni tomosha qilyapsiz.');
  }

  if (selected && !v.legal.some((m) => m.from === selected)) selected = null;
  drawBoard(v);
  const h = v.history;
  $('moves').textContent = h.map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(' ');
  $('moves').scrollTop = 1e6;
  $('resign').hidden = !(meColor && v.phase === 'playing');
}

function playerRow(color, name, isMe, active) {
  const el = document.createElement('div');
  el.className = 'player' + (active ? ' active' : '');
  const dot = document.createElement('span');
  dot.className = 'dot ' + (color ?? '');
  const nm = document.createElement('span');
  nm.textContent = name;
  el.append(dot, nm);
  if (isMe) {
    const you = document.createElement('span');
    you.className = 'you';
    you.textContent = 'siz';
    el.append(you);
  }
  return el;
}

function drawBoard(v) {
  const cells = boardFromFen(v.fen);
  const flip = v.you.color === 'b';
  const targets = selected ? v.legal.filter((m) => m.from === selected).map((m) => m.to) : [];
  const kingInCheck = v.check ? Object.keys(cells).find((sq) => cells[sq].type === 'k' && cells[sq].color === v.turn) : null;
  const board = $('board');
  board.innerHTML = '';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const file = 'abcdefgh'[flip ? 7 - c : c];
      const rank = flip ? r + 1 : 8 - r;
      const sq = file + rank;
      const el = document.createElement('div');
      el.className = 'sq ' + ((r + c) % 2 ? 'd' : 'l');
      if (v.last && (v.last.from === sq || v.last.to === sq)) el.classList.add('last');
      if (sq === selected) el.classList.add('sel');
      if (sq === kingInCheck) el.classList.add('check');
      if (targets.includes(sq)) el.classList.add('target', cells[sq] ? 'capture' : 'empty');
      if (c === 0) el.append(coord('rank', rank));
      if (r === 7) el.append(coord('file', file));
      const p = cells[sq];
      if (p) {
        const pc = document.createElement('span');
        pc.className = 'piece ' + p.color;
        pc.textContent = GLYPH[p.type] + T;
        el.append(pc);
      }
      el.onclick = () => tap(sq);
      board.append(el);
    }
  }
}

function coord(kind, text) {
  const el = document.createElement('span');
  el.className = 'coord ' + kind;
  el.textContent = text;
  return el;
}

async function tap(sq) {
  if (!view || view.phase !== 'playing') return;
  if (!view.you.color) return toast('Siz oʻyinni tomosha qilyapsiz.');
  if (view.turn !== view.you.color) return toast('Hozir raqib yuradi.');
  if (selected && view.legal.some((m) => m.from === selected && m.to === sq)) {
    const from = selected;
    selected = null;
    try {
      render(await api('move', { from, to: sq }));
      tg?.HapticFeedback?.impactOccurred('light');
    } catch (e) {
      toast(e.message);
    }
    return;
  }
  selected = view.legal.some((m) => m.from === sq) ? sq : null;
  drawBoard(view);
}

// игра с ботом: сначала выбор силы бота
let picking = false;
$('again').onclick = () => location.reload(); // снова меню уровней

$('vsbot').onclick = () => {
  picking = true;
  render(view);
};

function drawLevels(v) {
  const box = $('levels');
  box.hidden = !picking;
  if (!picking) return;
  box.innerHTML = '';
  const title = document.createElement('p');
  title.textContent = 'Bot kuchini tanlang:';
  box.append(title);
  v.levels.forEach((name, level) => {
    const b = document.createElement('button');
    b.textContent = `${level + 1}. ${name}`;
    b.onclick = async () => {
      try {
        picking = false;
        if (v.menu) {
          // партия с ботом из чата с ботом: комнату заводит сервер
          const started = await api('solo', { level }, '/api/solo');
          roomId = started.id;
          render(started);
          listen();
          return;
        }
        render(await api('bot', { level }));
      } catch (e) {
        toast(e.message);
      }
    };
    box.append(b);
  });
  if (v.menu) return; // в меню отменять нечего
  const cancel = document.createElement('button');
  cancel.className = 'danger';
  cancel.textContent = 'Bekor qilish';
  cancel.onclick = () => {
    picking = false;
    render(view);
  };
  box.append(cancel);
}

$('resign').onclick = () => {
  const go = async (ok) => {
    if (!ok) return;
    try {
      render(await api('resign'));
    } catch (e) {
      toast(e.message);
    }
  };
  try {
    tg.showConfirm('Bu oʻyinda taslim boʻlasizmi?', go);
  } catch {
    go(confirm('Bu oʻyinda taslim boʻlasizmi?')); // вне Telegram (проверка в браузере)
  }
};

(async () => {
  if (!initData) return fail('Oʻyinni Telegram orqali oching.');
  if (!roomId) {
    // открыт из чата с ботом — сначала выбор силы бота
    const info = await fetch('/api/levels').then((r) => r.json()).catch(() => null);
    if (!info) return fail('Server javob bermadi.');
    picking = true;
    return render({ menu: true, phase: 'waiting', title: info.title, waiting: [], you: { player: true }, levels: info.levels });
  }
  try {
    render(await api('join'));
  } catch (e) {
    return fail(e.message);
  }
  listen();
})();
