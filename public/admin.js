// Страница управления доступом: группы и люди. Открывается кнопкой /admin в личке с ботом;
// сервер пускает только владельца (подпись initData Telegram).
const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();
// в Telegram цвета берутся из его темы; запасная тёмная тема — только вне Telegram
if (tg?.initData) document.documentElement.dataset.tg = '';
// тема страницы: auto — как в Telegram (или в системе), light / dark — выбор владельца, помнится
const THEME_KEY = 'admin-theme';
function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === 'auto') delete root.dataset.theme;
  else root.dataset.theme = mode;
  for (const b of document.querySelectorAll('#theme button')) b.setAttribute('aria-pressed', String(b.dataset.theme === mode));
  // шапка и фон окна Telegram — в цвет страницы
  const page = getComputedStyle(root).getPropertyValue('--page').trim();
  if (mode === 'auto') {
    tg?.setHeaderColor?.('secondary_bg_color');
    tg?.setBackgroundColor?.('secondary_bg_color');
  } else if (/^#[0-9a-f]{6}$/i.test(page)) {
    tg?.setHeaderColor?.(page);
    tg?.setBackgroundColor?.(page);
  }
}
let theme = 'auto';
try {
  theme = localStorage.getItem(THEME_KEY) ?? 'auto';
} catch {}
applyTheme(theme);
document.getElementById('theme').onclick = (e) => {
  const mode = e.target.closest('button')?.dataset.theme;
  if (!mode) return;
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {}
  tg?.HapticFeedback?.selectionChanged?.();
  applyTheme(mode);
};
const initData = tg?.initData ?? '';
const $ = (id) => document.getElementById(id);

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2500);
}

const status = (text, alert = false) => {
  $('status').textContent = text;
  $('status').classList.toggle('alert', alert);
};

async function api(body) {
  const res = await fetch('/api/admin', {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `tma ${initData}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({ error: 'Server javob bermadi.' }));
  if (!res.ok) throw new Error(data.error ?? `Xato ${res.status}`);
  return data;
}

const confirmAsk = (text) =>
  new Promise((resolve) => (tg?.showConfirm ? tg.showConfirm(text, resolve) : resolve(window.confirm(text))));

// узбекских месяцев браузеры не знают («M12 12») — свои
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const when = (ms) => (ms ? `${new Date(ms).getDate()}-${MONTHS[new Date(ms).getMonth()]}` : '');

// круглый значок с первой буквой; цвет — по ID, как у аватаров Telegram
const COLORS = ['#ff6b5e', '#ff9f0a', '#a78bfa', '#34c759', '#30b0c7', '#0a84ff', '#ff375f'];
function avatar(title, id) {
  const el = document.createElement('div');
  el.className = 'avatar';
  const letter = [...String(title ?? '').replace(/[^\p{L}\p{N}]/gu, '')][0];
  el.textContent = (letter ?? '#').toUpperCase();
  el.style.background = `linear-gradient(160deg, ${COLORS[Math.abs(Number(id)) % COLORS.length]}, ${COLORS[(Math.abs(Number(id)) + 1) % COLORS.length]})`;
  return el;
}

// строка списка: значок, заголовок, подпись, метка и кнопки [{ text, cls, onClick }]
function row({ title, sub, sub2, tag, id, buttons = [] }) {
  const li = document.createElement('li');
  li.append(avatar(title, id));
  const who = document.createElement('div');
  who.className = 'who';
  const b = document.createElement('b');
  b.textContent = title;
  const small = document.createElement('small');
  small.textContent = sub;
  who.append(b, small);
  if (sub2) {
    const more = document.createElement('small');
    more.textContent = sub2;
    who.append(more);
  }
  li.append(who);
  if (tag) {
    const t = document.createElement('span');
    t.className = 'badge';
    t.textContent = tag;
    li.append(t);
  }
  for (const btn of buttons) {
    const el = document.createElement('button');
    el.textContent = btn.text;
    if (btn.cls) el.className = btn.cls;
    el.onclick = async () => {
      el.disabled = true;
      try {
        await btn.onClick();
      } finally {
        el.disabled = false;
      }
    };
    li.append(el);
  }
  return li;
}

function fill(id, items, empty) {
  const ul = $(id);
  ul.replaceChildren(...items);
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = empty;
    ul.append(li);
  }
}

async function run(body, done) {
  try {
    render(await api(body));
    if (done) toast(done);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

function render({ chats, users, rejected }) {
  status(`${chats.length} ta guruh · ${users.length} ta odam`);
  fill(
    'chats',
    chats.map((c) =>
      row({
        title: c.title ?? 'Nomi nomaʼlum',
        id: c.id,
        sub: `${c.id}${c.at ? ` · ${when(c.at)} dan` : ''}`,
        tag: c.fixed ? 'config.json' : '',
        buttons: c.fixed
          ? []
          : [{
              text: 'Olib tashlash',
              cls: 'danger',
              onClick: async () => {
                if (await confirmAsk(`«${c.title ?? c.id}» dan ruxsat olinadi va bot guruhdan chiqadi. Davom etamizmi?`))
                  await run({ action: 'deny', kind: 'chat', id: c.id }, 'Guruh olib tashlandi');
              },
            }],
      }),
    ),
    'Hali guruh yoʻq.',
  );
  fill(
    'users',
    users.map((u) =>
      row({
        title: u.owner ? 'Bot egasi' : u.name ?? 'Ismi nomaʼlum',
        id: u.id,
        sub: `${u.id}${u.at ? ` · ${when(u.at)} dan` : ''}`,
        tag: u.owner ? 'egasi' : '',
        buttons: u.fixed
          ? []
          : [{
              text: 'Olib tashlash',
              cls: 'danger',
              onClick: async () => {
                if (await confirmAsk(`${u.name ?? u.id} endi bot bilan shaxsiy chatda foydalana olmaydi. Davom etamizmi?`))
                  await run({ action: 'deny', kind: 'user', id: u.id }, 'Olib tashlandi');
              },
            }],
      }),
    ),
    'Faqat bot egasi.',
  );
  fill(
    'rejected',
    rejected.map((r) =>
      row({
        title: r.title ?? String(r.id),
        id: r.id,
        sub: `ID ${r.id}`,
        sub2: `${r.kind === 'chat' ? 'guruh' : 'odam'} · ${when(r.at)}${r.by ? ` · qoʻshgan: ${r.by}` : ''}`,
        buttons: [
          { text: 'Ruxsat', cls: 'pill', onClick: () => run({ action: 'allow', kind: r.kind, id: r.id, name: r.title }, 'Ruxsat berildi') },
          { text: '✕', cls: 'icon', onClick: () => run({ action: 'forget', kind: r.kind, id: r.id }) },
        ],
      }),
    ),
    'Hech kim yoʻq.',
  );
}

$('add-chat').onsubmit = (e) => {
  e.preventDefault();
  const id = e.target.id.value.trim();
  if (!id) return;
  run({ action: 'allow', kind: 'chat', id }, 'Guruh qoʻshildi').then((ok) => ok && (e.target.id.value = ''));
};

$('add-user').onsubmit = (e) => {
  e.preventDefault();
  const id = e.target.id.value.trim();
  if (!id) return;
  run({ action: 'allow', kind: 'user', id, name: e.target.name.value.trim() }, 'Qoʻshildi').then((ok) => ok && e.target.reset());
};

if (!initData) status('Sahifani Telegramda /admin buyrugʻi orqali oching.', true);
else
  api()
    .then(render)
    .catch((e) => status(e.message, true));
