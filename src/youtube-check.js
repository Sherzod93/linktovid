// Проверка YouTube по расписанию: качается ли тестовое видео с cookies сервера. Перестало
// (YouTube требует вход — cookies истекли) — владельцу в личку один раз; заработало снова — тоже.
// Владелец, 21.12.2026: «узнавать раньше, чем кто-то в группе получит ошибку».
// Cookies истекли, но платный сервис работает (25.12.2026) — видео людям качаются, сообщения нет, только запись в логе.
// Состояние — в файле (data/youtube-check.json), чтобы перезапуск бота не повторял сообщение.
import fs from 'node:fs/promises';

// ошибка входа — та, что downloader.humanError пишет на «Sign in to confirm»
export const isLoginError = (msg) => /kirishni talab/i.test(String(msg ?? ''));

/**
 * check() — скачать тестовое видео (бросает ошибку с текстом humanError), notify(text) — владельцам.
 * backup() — может ли скачать платный сервис вместо cookies (true/false; ошибка — неизвестно); нет сервиса — не задан.
 * Возвращает tick(): одна проверка. Другие ошибки (сеть, видео удалено) — только в лог, без сообщения.
 */
export function youtubeWatch({ check, notify, stateFile, backup = null, log = console.error, now = () => new Date() }) {
  const read = async () => JSON.parse(await fs.readFile(stateFile, 'utf8').catch(() => '{}'));
  const write = (s) => fs.writeFile(stateFile, JSON.stringify(s));
  return async function tick() {
    const state = await read();
    let ok;
    let cookies = true;
    try {
      await check();
      ok = true;
    } catch (e) {
      if (!isLoginError(e.message)) {
        log(now().toISOString(), 'проверка YouTube: не ошибка входа, не сообщаю —', e.message);
        return state.ok ?? null;
      }
      cookies = false;
      try {
        ok = backup ? Boolean(await backup()) : false;
      } catch (e2) {
        log(now().toISOString(), 'проверка YouTube: cookies истекли, платный сервис не ответил, не сообщаю —', e2.message);
        return state.ok ?? null;
      }
    }
    if (state.ok === ok && (state.cookies ?? state.ok) === cookies) return ok;
    // первая проверка с исправными cookies — молча, сообщаем только о смене
    if (!ok && state.ok !== false)
      await notify(
        backup
          ? '⚠️ YouTube videolari yuklanmayapti: cookies eskirdi va Vid Kraken hisobidagi yuklashlar tugadi (yoki kalit ishlamayapti).\nKompyuterni yoqing — cookies oʻzi yangilanadi, yoki vidkraken.com hisobini toʻldiring.'
          : '⚠️ YouTube videolari yuklanmayapti: cookies eskirdi (YouTube kirishni talab qilyapti).\nKompyuterni yoqing — cookies oʻzi yangilanadi.',
      );
    else if (ok && state.ok === false) await notify('✅ YouTube yana ishlayapti — videolar yuklanyapti.');
    log(now().toISOString(), `проверка YouTube: ${cookies ? 'работает' : ok ? 'cookies истекли, качает платный сервис' : 'cookies истекли'}`);
    await write({ ok, cookies, at: now().toISOString() });
    return ok;
  };
}
