// Какие вопросы «Millioner» каждый игрок уже видел — чтобы ИИ не задавал ему их снова.
// Хранится в data/quiz-history.json ({ "<id игрока>": ["текст вопроса", …] }), переживает перезапуск бота.
// file = null — только в памяти (тесты, npm run dev:web).
import fs from 'node:fs/promises';

export class QuizHistory {
  constructor({ file = null, perUser = 300 } = {}) {
    this.file = file;
    this.perUser = perUser;
    this.map = new Map(); // id (строка) → вопросы, старые первыми
    this.loaded = false;
    this.saving = Promise.resolve();
  }

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.file) return;
    try {
      const data = JSON.parse(await fs.readFile(this.file, 'utf8'));
      for (const [id, qs] of Object.entries(data)) if (Array.isArray(qs)) this.map.set(id, qs.filter((q) => typeof q === 'string'));
    } catch (e) {
      if (e.code !== 'ENOENT') console.error(new Date().toISOString(), 'millioner: история вопросов не прочитана —', e.message);
    }
  }

  /** Вопросы, которые видел кто-то из игроков: сначала самые новые, без повторов, не больше limit. */
  async seen(ids, limit = 150) {
    await this.load();
    const lists = ids.map((id) => [...(this.map.get(String(id)) ?? [])].reverse());
    const out = new Set();
    for (let i = 0; out.size < limit && lists.some((l) => i < l.length); i++)
      for (const l of lists) if (i < l.length && out.size < limit) out.add(l[i]);
    return [...out];
  }

  /** Записать вопросы игры всем её игрокам и сохранить файл. */
  async add(ids, questions) {
    await this.load();
    for (const id of ids) {
      const key = String(id);
      const list = (this.map.get(key) ?? []).filter((q) => !questions.includes(q));
      list.push(...questions);
      this.map.set(key, list.slice(-this.perUser));
    }
    if (!this.file) return;
    const text = JSON.stringify(Object.fromEntries(this.map));
    this.saving = this.saving.then(async () => {
      try {
        await fs.writeFile(`${this.file}.tmp`, text);
        await fs.rename(`${this.file}.tmp`, this.file);
      } catch (e) {
        console.error(new Date().toISOString(), 'millioner: история вопросов не сохранена —', e.message);
      }
    });
    await this.saving;
  }
}
