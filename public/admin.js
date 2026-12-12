// Страница управления доступом: группы и люди. Открывается кнопкой /admin в личке с ботом;
// сервер пускает только владельца (подпись initData Telegram).
const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();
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

// строка списка: заголовок, подпись, метка и кнопки [{ text, cls, onClick }]
function row({ title, sub, tag, buttons = [] }) {
  const li = document.createElement('li');
  const who = document.createElement('div');
  who.className = 'who';
  const b = document.createElement('b');
  b.textContent = title;
  const small = document.createElement('small');
  small.textContent = sub;
  who.append(b, small);
  li.append(who);
  if (tag) {
    const t = document.createElement('span');
    t.className = 'tag';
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
  status(`Guruhlar: ${chats.length}, odamlar: ${users.length}`);
  fill(
    'chats',
    chats.map((c) =>
      row({
        title: c.title ?? 'Nomi nomaʼlum',
        sub: `${c.id}${c.at ? ` · ${when(c.at)} dan` : ''}`,
        tag: c.fixed ? 'config.json' : '',
        buttons: c.fixed
          ? []
          : [{
              text: 'Olib tashlash',
              cls: 'ghost',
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
        sub: `${u.id}${u.at ? ` · ${when(u.at)} dan` : ''}`,
        tag: u.owner ? 'egasi' : '',
        buttons: u.fixed
          ? []
          : [{
              text: 'Olib tashlash',
              cls: 'ghost',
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
        title: `${r.kind === 'chat' ? '👥' : '👤'} ${r.title ?? r.id}`,
        sub: `${r.id} · ${when(r.at)}${r.by ? ` · qoʻshgan: ${r.by}` : ''}`,
        buttons: [
          { text: 'Ruxsat berish', onClick: () => run({ action: 'allow', kind: r.kind, id: r.id, name: r.title }, 'Ruxsat berildi') },
          { text: '✕', cls: 'plain', onClick: () => run({ action: 'forget', kind: r.kind, id: r.id }) },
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
