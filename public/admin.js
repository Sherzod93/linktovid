// Страница управления доступом: группы и люди. Открывается кнопкой /admin в личке с ботом;
// сервер пускает только владельца (подпись initData Telegram).
const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();
// в Telegram цвета берутся из его темы; запасная тёмная тема — только вне Telegram
if (tg?.initData) document.documentElement.dataset.tg = '';
// тема страницы: одна кнопка — светлая ⇄ тёмная. Пока её не нажимали — тема Telegram (или системы);
// выбор помнится в браузере
const THEME_KEY = 'admin-theme';
const SUN = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
const systemDark = () => (tg?.colorScheme ? tg.colorScheme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
function applyTheme(mode) {
  const root = document.documentElement;
  if (mode) root.dataset.theme = mode;
  else delete root.dataset.theme;
  const dark = mode ? mode === 'dark' : systemDark();
  // на кнопке — то, во что переключит
  const btn = document.getElementById('theme');
  btn.innerHTML = dark ? SUN : MOON;
  btn.title = dark ? 'Yorugʻ mavzu' : 'Qorongʻi mavzu';
  // шапка и фон окна Telegram — в цвет страницы
  const page = getComputedStyle(root).getPropertyValue('--page').trim();
  if (!mode) {
    tg?.setHeaderColor?.('secondary_bg_color');
    tg?.setBackgroundColor?.('secondary_bg_color');
  } else if (/^#[0-9a-f]{6}$/i.test(page)) {
    tg?.setHeaderColor?.(page);
    tg?.setBackgroundColor?.(page);
  }
  return dark;
}
let saved = null;
try {
  saved = localStorage.getItem(THEME_KEY);
} catch {}
let isDark = applyTheme(saved === 'light' || saved === 'dark' ? saved : null);
document.getElementById('theme').onclick = () => {
  const mode = isDark ? 'light' : 'dark';
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {}
  tg?.HapticFeedback?.selectionChanged?.();
  isDark = applyTheme(mode);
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
  setPhoto(el, id);
  return el;
}

// фото из Telegram поверх буквы: запрос с подписью (картинке в <img> заголовок не передать),
// поэтому — blob; один запрос на ID за время работы страницы, «нет фото» тоже помнится
const photoCache = new Map(); // id → Promise<string | null>
function setPhoto(el, id) {
  if (!initData || !id) return;
  if (!photoCache.has(id))
    photoCache.set(
      id,
      fetch(`/api/admin/photo?id=${encodeURIComponent(id)}`, { headers: { Authorization: `tma ${initData}` } })
        .then((r) => (r.ok ? r.blob() : null))
        .then((b) => (b ? URL.createObjectURL(b) : null))
        .catch(() => null),
    );
  photoCache.get(id).then((url) => {
    if (!url) return;
    const img = new Image();
    img.alt = '';
    img.onload = () => el.replaceChildren(img);
    img.src = url;
  });
}

// значки кнопок (SF Symbols по духу): линии цвета текста кнопки
const ICONS = {
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10 11v5.5M14 11v5.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
  plus: '<path d="M12 6v12M6 12h12"/>',
  lock: '<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/>',
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

// короткая дата для колонки таблицы: 12.12
const day = (ms) => (ms ? `${String(new Date(ms).getDate()).padStart(2, '0')}.${String(new Date(ms).getMonth() + 1).padStart(2, '0')}` : '—');

const cell = (cls, text, title) => {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  if (title) el.title = title;
  return el;
};

// строка таблицы: значок | имя (и подпись) | ID | дата | кнопки-значки [{ icon, label, cls, onClick }]
function row({ title, sub, tag, id, date, buttons = [], withDate = true, extra = null }) {
  const li = document.createElement('li');
  li.append(avatar(title, id));
  const who = document.createElement('div');
  who.className = 'who';
  const b = document.createElement('b');
  b.append(cell('name', title));
  who.append(b);
  if (sub) who.append(cell('sub', sub));
  li.append(who, cell('id', String(id), 'Bosib nusxa oling'));
  if (withDate) li.append(cell('date', date));
  const acts = document.createElement('div');
  acts.className = 'acts';
  // нельзя убрать (config.json, владелец) — замок вместо кнопки, подсказка по нажатию
  if (tag) {
    const lock = document.createElement('span');
    lock.className = 'ic lock';
    lock.innerHTML = icon('lock');
    lock.title = tag;
    lock.onclick = () => toast(tag);
    acts.append(lock);
  }
  for (const btn of buttons) {
    const el = document.createElement('button');
    el.className = `ic ${btn.cls ?? ''}`;
    el.innerHTML = icon(btn.icon);
    el.setAttribute('aria-label', btn.label);
    el.title = btn.label;
    el.onclick = async () => {
      el.disabled = true;
      tg?.HapticFeedback?.impactOccurred?.('light');
      try {
        await btn.onClick();
      } finally {
        el.disabled = false;
      }
    };
    acts.append(el);
  }
  li.append(acts);
  // переключатели — отдельной строкой под именем, на всю ширину справа от значка
  if (extra) li.append(extra);
  return li;
}

// ID по нажатию — в буфер: его пересылают и сверяют
document.addEventListener('click', async (e) => {
  const el = e.target.closest('.list .id');
  if (!el) return;
  try {
    await navigator.clipboard.writeText(el.textContent);
    toast('ID nusxalandi');
  } catch {}
});

function head(cols, withDate = true) {
  const li = document.createElement('li');
  li.className = 'head';
  li.append(cell('', ''), cell('', cols[0]), cell('id', 'ID'));
  if (withDate) li.append(cell('date', 'Sana'));
  li.append(cell('acts', ''));
  return li;
}

function fill(id, items, empty, header) {
  const ul = $(id);
  ul.replaceChildren(...(items.length ? [header, ...items] : []));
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

// переключатели рассылок группы (утренние новости, утреннее пожелание): по умолчанию включены
const MAILINGS = [
  { what: 'news', label: 'Yangiliklar', on: 'Yangiliklar yoqildi', off: 'Yangiliklar oʻchirildi' },
  { what: 'morning', label: 'Ertalabki tilak', on: 'Ertalabki tilak yoqildi', off: 'Ertalabki tilak oʻchirildi' },
  { what: 'birthday', label: 'Tugʻilgan kun', on: 'Tugʻilgan kun tabrigi yoqildi', off: 'Tugʻilgan kun tabrigi oʻchirildi' },
];
function mailSwitches(c) {
  const box = document.createElement('div');
  box.className = 'mail';
  for (const m of MAILINGS) {
    const label = document.createElement('label');
    label.className = 'sw';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = c[m.what] !== false;
    input.setAttribute('role', 'switch');
    input.onchange = async () => {
      const on = input.checked;
      input.disabled = true;
      tg?.HapticFeedback?.selectionChanged?.();
      const ok = await run({ action: 'mailing', kind: 'chat', id: c.id, what: m.what, on }, on ? m.on : m.off);
      if (!ok) {
        input.checked = !on;
        input.disabled = false;
      }
    };
    const knob = document.createElement('i');
    label.append(input, knob, document.createTextNode(m.label));
    box.append(label);
  }
  return box;
}

function render({ chats, users, rejected }) {
  status(`${chats.length} ta guruh · ${users.length} ta odam`);
  fill(
    'chats',
    chats.map((c) =>
      row({
        title: c.title ?? 'Nomi nomaʼlum',
        id: c.id,
        date: day(c.at),
        extra: mailSwitches(c),
        tag: c.fixed ? 'config.json da yozilgan — faqat fayldan olib tashlanadi' : '',
        buttons: c.fixed
          ? []
          : [{
              icon: 'trash',
              label: 'Olib tashlash',
              cls: 'danger',
              onClick: async () => {
                if (await confirmAsk(`«${c.title ?? c.id}» dan ruxsat olinadi va bot guruhdan chiqadi. Davom etamizmi?`))
                  await run({ action: 'deny', kind: 'chat', id: c.id }, 'Guruh olib tashlandi');
              },
            }],
      }),
    ),
    'Hali guruh yoʻq.',
    head(['Guruh']),
  );
  fill(
    'users',
    users.map((u) =>
      row({
        title: u.owner ? 'Bot egasi' : u.name ?? 'Ismi nomaʼlum',
        id: u.id,
        date: day(u.at),
        tag: u.owner ? 'Bot egasi — olib tashlab boʻlmaydi' : '',
        buttons: u.fixed
          ? []
          : [{
              icon: 'trash',
              label: 'Olib tashlash',
              cls: 'danger',
              onClick: async () => {
                if (await confirmAsk(`${u.name ?? u.id} endi bot bilan shaxsiy chatda foydalana olmaydi. Davom etamizmi?`))
                  await run({ action: 'deny', kind: 'user', id: u.id }, 'Olib tashlandi');
              },
            }],
      }),
    ),
    'Faqat bot egasi.',
    head(['Ism']),
  );
  fill(
    'rejected',
    rejected.map((r) =>
      row({
        title: r.title ?? String(r.id),
        id: r.id,
        sub: `${r.kind === 'chat' ? 'guruh' : 'odam'} · ${when(r.at)}${r.by ? ` · ${r.by}` : ''}`,
        withDate: false,
        buttons: [
          { icon: 'check', label: 'Ruxsat berish', cls: 'ok', onClick: () => run({ action: 'allow', kind: r.kind, id: r.id, name: r.title }, 'Ruxsat berildi') },
          { icon: 'close', label: 'Yashirish', cls: 'muted', onClick: () => run({ action: 'forget', kind: r.kind, id: r.id }) },
        ],
      }),
    ),
    'Hech kim yoʻq.',
    head(['Kim'], false),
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
