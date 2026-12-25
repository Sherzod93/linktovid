// Доступ к боту: какие группы и какие люди (в личке) могут им пользоваться.
//   группы  — из config.allowedChatIds (менять только в файле) и data/chats.json (владелец добавил
//             бота сам, /allow или страница управления);
//   люди    — владельцы (config.ownerIds) и data/users.json (разрешены на странице управления);
//   рассылки — data/mailing.json: в каких группах выключены новости, утреннее пожелание и поздравление с днём рождения
//             (переключатели на странице; по умолчанию включено, в файле — только выключенное);
//   отказы  — data/rejected.json: группы, откуда бот вышел, и люди, которым он ответил «shaxsiy bot»;
//             на странице их можно разрешить одним нажатием.
// Файлы читаются при старте и пишутся при каждом изменении.
import fs from 'node:fs/promises';

const MAX_REJECTED = 50;
/** Рассылки с переключателем на странице управления. Новую добавлять сюда — иначе выключение не сохранится. */
export const MAILINGS = ['news', 'morning', 'birthday'];

export class Access {
  constructor({ dir, configChats = [], owners = [] }) {
    this.dir = dir; // URL папки data/ или null — без файлов (тесты)
    this.configChats = new Set(configChats);
    this.owners = new Set(owners);
    this.chats = new Map(); // id → { title, at }
    this.users = new Map(); // id → { name, at }
    this.rejected = new Map(); // `chat:${id}` | `user:${id}` → { kind, id, title, by, at }
    this.mailing = new Map(); // id группы → { news: false, morning: false, birthday: false } — только выключенное
  }

  file(name) {
    return this.dir && new URL(name, this.dir);
  }

  async load() {
    if (!this.dir) return;
    const read = (name) => fs.readFile(this.file(name), 'utf8').then(JSON.parse, () => null);
    const chats = await read('chats.json');
    // старый формат chats.json — просто список ID
    for (const c of Array.isArray(chats) ? chats : []) {
      if (typeof c === 'number') this.chats.set(c, { title: null, at: null });
      else if (Number.isInteger(c?.id)) this.chats.set(c.id, { title: c.title ?? null, at: c.at ?? null });
    }
    for (const u of (await read('users.json')) ?? []) if (Number.isInteger(u?.id)) this.users.set(u.id, { name: u.name ?? null, at: u.at ?? null });
    for (const r of (await read('rejected.json')) ?? []) if (Number.isInteger(r?.id)) this.rejected.set(`${r.kind}:${r.id}`, r);
    for (const m of (await read('mailing.json')) ?? []) if (Number.isInteger(m?.id)) this.mailing.set(m.id, offOnly(m));
  }

  async save() {
    if (!this.dir) return;
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.file('chats.json'), JSON.stringify([...this.chats].map(([id, c]) => ({ id, ...c }))));
    await fs.writeFile(this.file('users.json'), JSON.stringify([...this.users].map(([id, u]) => ({ id, ...u }))));
    await fs.writeFile(this.file('rejected.json'), JSON.stringify([...this.rejected.values()]));
    await fs.writeFile(this.file('mailing.json'), JSON.stringify([...this.mailing].map(([id, m]) => ({ id, ...m }))));
  }

  /** Рассылка kind ('news' | 'morning' | 'birthday') в группу id включена? По умолчанию — да. */
  mailingOn(id, kind) {
    return this.mailing.get(id)?.[kind] !== false;
  }

  async setMailing(id, kind, on) {
    const m = offOnly({ ...this.mailing.get(id), [kind]: on });
    if (Object.keys(m).length) this.mailing.set(id, m);
    else this.mailing.delete(id);
    await this.save();
  }

  chatAllowed(id) {
    return this.configChats.has(id) || this.chats.has(id);
  }

  userAllowed(id) {
    return this.owners.has(id) || this.users.has(id);
  }

  async allowChat(id, title = null) {
    if (!this.chats.has(id) && !this.configChats.has(id)) this.chats.set(id, { title, at: Date.now() });
    else if (title && this.chats.has(id)) this.chats.get(id).title = title;
    this.rejected.delete(`chat:${id}`);
    await this.save();
  }

  /** false — группа из config.json: убрать её можно только там. */
  async denyChat(id) {
    if (this.configChats.has(id)) return false;
    this.chats.delete(id);
    await this.save();
    return true;
  }

  async allowUser(id, name = null) {
    if (!this.owners.has(id)) this.users.set(id, { name, at: Date.now() });
    this.rejected.delete(`user:${id}`);
    await this.save();
  }

  /** false — владелец из config.json: его не убрать. */
  async denyUser(id) {
    if (this.owners.has(id)) return false;
    this.users.delete(id);
    await this.save();
    return true;
  }

  /** Запомнить отказ (последние 50): kind 'chat' | 'user'. true — новый (раньше его в списке не было). */
  async reject(kind, id, { title = null, by = null } = {}) {
    const key = `${kind}:${id}`;
    const prev = this.rejected.get(key);
    // один и тот же человек пишет много раз — файл не переписываем чаще раза в минуту
    if (prev && Date.now() - prev.at < 60e3) return false;
    this.rejected.delete(key);
    this.rejected.set(key, { kind, id, title: title ?? prev?.title ?? null, by, at: Date.now() });
    while (this.rejected.size > MAX_REJECTED) this.rejected.delete(this.rejected.keys().next().value);
    await this.save();
    return !prev;
  }

  async forget(kind, id) {
    this.rejected.delete(`${kind}:${id}`);
    await this.save();
  }

  /** Всё для страницы управления. */
  list() {
    const chats = [
      ...[...this.configChats].map((id) => ({ id, title: this.chats.get(id)?.title ?? null, fixed: true })),
      ...[...this.chats].filter(([id]) => !this.configChats.has(id)).map(([id, c]) => ({ id, title: c.title, at: c.at, fixed: false })),
    ].map((c) => ({ ...c, ...Object.fromEntries(MAILINGS.map((k) => [k, this.mailingOn(c.id, k)])) }));
    const users = [
      ...[...this.owners].map((id) => ({ id, name: null, owner: true, fixed: true })),
      ...[...this.users].filter(([id]) => !this.owners.has(id)).map(([id, u]) => ({ id, name: u.name, at: u.at, fixed: false })),
    ];
    const rejected = [...this.rejected.values()].reverse();
    return { chats, users, rejected };
  }
}

const offOnly = (m) => Object.fromEntries(MAILINGS.filter((k) => m?.[k] === false).map((k) => [k, false]));

/** Группы, куда рассылка kind выключена на странице управления (data/mailing.json) — для cron. */
export async function mailingOff(file, kind) {
  const data = await fs.readFile(file, 'utf8').then(JSON.parse, () => []);
  return new Set((Array.isArray(data) ? data : []).filter((m) => Number.isInteger(m?.id) && m[kind] === false).map((m) => m.id));
}

/** ID групп из data/chats.json — для cron (новости, пожелания): старый формат (числа) и новый. */
export async function addedChatIds(file) {
  const data = await fs.readFile(file, 'utf8').then(JSON.parse, () => []);
  return (Array.isArray(data) ? data : []).map((c) => (typeof c === 'number' ? c : c?.id)).filter(Number.isInteger);
}
