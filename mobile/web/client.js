// Запросы страницы игры (/api/…) — не в интернет, а «серверу» игры: своему фоновому потоку или телефону партнёра.
export function createClient(send) {
  const waiting = new Map(); // id → { ok, no, path, stream? }
  let n = 0;
  const json = (code, body) => new Response(JSON.stringify(body ?? {}), { status: code, headers: { 'content-type': 'application/json' } });

  function request(path, init = {}) {
    const id = ++n;
    const stream = path.endsWith('/stream');
    return new Promise((ok, no) => {
      waiting.set(id, { ok, no, stream: stream ? {} : null });
      init.signal?.addEventListener('abort', () => {
        const w = waiting.get(id);
        if (!w) return;
        waiting.delete(id);
        try {
          send({ t: 'close', id });
        } catch {
          /* связи и так нет */
        }
        const e = new DOMException('aborted', 'AbortError');
        w.stream?.out?.error(e);
        no(e);
      });
      try {
        send(stream ? { t: 'open', id, path } : { t: 'req', id, path, body: init.body ? JSON.parse(init.body) : {} });
      } catch (e) {
        waiting.delete(id); // связи нет
        no(e);
      }
    });
  }

  function receive(m) {
    const w = waiting.get(m.id);
    if (!w) return;
    if (m.t === 'res') {
      if (!w.stream || m.code !== 200) {
        waiting.delete(m.id);
        return w.ok(json(m.code, m.body));
      }
      const enc = new TextEncoder();
      w.push = (text) => w.stream.out.enqueue(enc.encode(text));
      w.ok(new Response(new ReadableStream({ start: (out) => void (w.stream.out = out) })));
    } else if (m.t === 'data') w.push?.(m.chunk);
    else if (m.t === 'close') {
      waiting.delete(m.id);
      w.stream?.out?.close();
    }
  }

  /** Связь пропала: всё, что ждёт ответа, — с ошибкой; страница сама подключится снова. */
  function reset() {
    for (const [id, w] of [...waiting]) {
      waiting.delete(id);
      w.stream?.out?.error(new Error('связь прервана'));
      w.no(new Error('Aloqa uzildi.'));
    }
  }
  return { request, receive, reset };
}
