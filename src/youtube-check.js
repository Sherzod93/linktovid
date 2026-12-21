// Проверка YouTube по расписанию: качается ли тестовое видео с cookies сервера. Перестало
// (YouTube требует вход — cookies истекли) — владельцу в личку один раз; заработало снова — тоже.
// Владелец, 21.12.2026: «узнавать раньше, чем кто-то в группе получит ошибку».
// Состояние — в файле (data/youtube-check.json), чтобы перезапуск бота не повторял сообщение.
import fs from 'node:fs/promises';

// ошибка входа — та, что downloader.humanError пишет на «Sign in to confirm»
export const isLoginError = (msg) => /kirishni talab/i.test(String(msg ?? ''));

/**
 * check() — скачать тестовое видео (бросает ошибку с текстом humanError), notify(text) — владельцам.
 * Возвращает tick(): одна проверка. Другие ошибки (сеть, видео удалено) — только в лог, без сообщения.
 */
export function youtubeWatch({ check, notify, stateFile, log = console.error, now = () => new Date() }) {
  const read = async () => JSON.parse(await fs.readFile(stateFile, 'utf8').catch(() => '{}'));
  const write = (s) => fs.writeFile(stateFile, JSON.stringify(s));
  return async function tick() {
    const state = await read();
    let ok;
    try {
      await check();
      ok = true;
    } catch (e) {
      if (!isLoginError(e.message)) {
        log(now().toISOString(), 'проверка YouTube: не ошибка входа, не сообщаю —', e.message);
        return state.ok ?? null;
      }
      ok = false;
    }
    if (state.ok === ok) return ok;
    // первая проверка с исправными cookies — молча, сообщаем только о смене
    if (!ok)
      await notify('⚠️ YouTube videolari yuklanmayapti: cookies eskirdi (YouTube kirishni talab qilyapti).\nYangi www.youtube.com_cookies.txt faylini yuboring.');
    else if (state.ok === false) await notify('✅ YouTube yana ishlayapti — videolar yuklanyapti.');
    log(now().toISOString(), `проверка YouTube: ${ok ? 'работает' : 'cookies истекли'}`);
    await write({ ok, at: now().toISOString() });
    return ok;
  };
}
