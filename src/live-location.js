// Живая геопозиция владельца в одну группу по расписанию (владелец, 22.12.2026).
// Бот сам не видит, где человек: владелец один раз включает в личке с ботом трансляцию геопозиции
// «пока не отключу», Telegram присылает боту её обновления. Каждый день в заданный час (по Ташкенту)
// бот отправляет в группу свою «живую» точку на заданное число часов и двигает её по этим обновлениям.
// Координаты держатся только в памяти процесса (последняя точка) и уходят только в эту группу и только
// в окне; на диск пишется лишь номер сообщения в группе, чтобы после перезапуска двигать ту же точку.
import fs from 'node:fs/promises';

const HOUR = 3600_000;
const TASHKENT = 5 * HOUR; // UTC+5, летнего времени нет

/** Окно трансляции, в которое попадает момент now: { start, end } в мс, или null. Окно может переходить через полночь. */
export function windowAt(now, hour, hours) {
  const local = now + TASHKENT;
  const day = Math.floor(local / (24 * HOUR)) * 24 * HOUR;
  for (const d of [day, day - 24 * HOUR]) {
    const start = d + hour * HOUR - TASHKENT;
    const end = start + hours * HOUR;
    if (now >= start && now < end) return { start, end };
  }
  return null;
}

export class LiveLocation {
  /**
   * @param api   bot.api (sendLocation, editMessageLiveLocation, sendMessage)
   * @param opts  { chatId, userId, hour, hours, label, file, now, log }
   */
  constructor(api, { chatId, userId, hour = 19, hours = 8, label = null, file = null, now = Date.now, log = console.error }) {
    Object.assign(this, { api, chatId, userId, hour, hours, label, file, now, log });
    this.last = null; // { lat, lon, heading, accuracy, at } — только в памяти
    this.msg = null; // { id, end } — точка в группе, которую двигаем
    this.asked = 0; // начало окна, в котором владельцу уже напомнили включить трансляцию
    this.editedAt = 0;
    this.busy = false;
  }

  async load() {
    if (!this.file) return;
    try {
      const j = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (Number.isInteger(j?.id) && j.end) this.msg = { id: j.id, end: j.end, labelId: j.labelId }; // погасшую точку уберёт tick
    } catch {
      /* файла нет — точки нет */
    }
  }

  async save() {
    if (!this.file) return;
    await fs.writeFile(this.file, JSON.stringify(this.msg ?? {})).catch((e) => this.log('live-location: не записан файл', e.message));
  }

  /** Обновление геопозиции из лички владельца (новое сообщение или правка живой точки). */
  async onLocation(fromId, chatType, loc) {
    if (fromId !== this.userId || chatType !== 'private' || !loc) return;
    this.last = { lat: loc.latitude, lon: loc.longitude, heading: loc.heading, accuracy: loc.horizontal_accuracy, at: this.now() };
    await this.tick();
  }

  /** Раз в полминуты и на каждое обновление: начать точку в окне, подвинуть её, закрыть по окончании окна. */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = this.now();
      const win = windowAt(now, this.hour, this.hours);
      // окно укоротили в настройке, пока точка уже идёт, — та же точка живёт до нового конца (второй не шлём)
      if (this.msg && win && this.msg.end > win.end) {
        this.msg.end = win.end;
        await this.save();
      }
      if (this.msg && (!win || this.msg.end !== win.end)) {
        // окно кончилось: точку и подпись к ней убираем из группы (владелец, 22.12.2026)
        const { id, labelId } = this.msg;
        this.msg = null;
        await this.save();
        for (const mid of [labelId, id]) if (mid) await this.api.deleteMessage(this.chatId, mid).catch((e) => this.log('live-location: не удалено', e.description ?? e.message));
      }
      if (!win) return;
      if (!this.last) {
        // трансляция не включена или бот перезапущен и ждёт первого обновления — напомнить один раз за окно
        if (!this.msg && this.asked !== win.start && now - win.start < 10 * 60_000) {
          this.asked = win.start;
          await this.api
            .sendMessage(this.userId, '📍 Joylashuvingizni guruhga yuborish vaqti keldi, lekin men uni koʻrmayapman. Shu chatda «Joylashuv → Jonli joylashuv → oʻchirmagunimcha» ni yoqing.')
            .catch((e) => this.log('live-location: напоминание не ушло', e.description ?? e.message));
        }
        return;
      }
      const extra = {};
      if (this.last.accuracy) extra.horizontal_accuracy = Math.min(1500, this.last.accuracy);
      if (this.last.heading) extra.heading = this.last.heading;
      if (!this.msg) {
        const left = Math.floor((win.end - now) / 1000);
        if (left < 60) return; // Telegram не принимает live_period короче минуты
        const m = await this.api.sendLocation(this.chatId, this.last.lat, this.last.lon, { ...extra, live_period: Math.min(86400, left) });
        this.msg = { id: m.message_id, end: win.end };
        this.sent = this.last.at;
        await this.save();
        if (this.label) {
          const l = await this.api.sendMessage(this.chatId, this.label, { reply_parameters: { message_id: m.message_id } }).catch(() => null);
          if (l?.message_id) {
            this.msg.labelId = l.message_id;
            await this.save();
          }
        }
        return;
      }
      if (this.sent === this.last.at || now - this.editedAt < 10_000) return; // нового нет или правили только что
      this.editedAt = now;
      this.sent = this.last.at;
      await this.api.editMessageLiveLocation(this.chatId, this.msg.id, this.last.lat, this.last.lon, extra);
    } catch (e) {
      const text = e.description ?? e.message ?? '';
      if (/not modified/i.test(text)) return;
      // точку удалили в группе или она уже погасла — в этом окне начнём новую при следующем обновлении
      if (/message to edit not found|message can't be edited|MESSAGE_ID_INVALID/i.test(text)) {
        this.msg = null;
        await this.save();
      }
      this.log(new Date().toISOString(), 'live-location:', text);
    } finally {
      this.busy = false;
    }
  }

  start() {
    setInterval(() => this.tick(), 30_000).unref();
  }
}
