// Связь с телефоном партнёра. Два вида с одними и теми же событиями:
//   приложение — Bluetooth через window.NativeBt (Android), события приходят в window.onBt(json);
//   браузер (?fake) — соседняя вкладка, чтобы проверять игру вдвоём без телефонов.
// События: { type: 'state', state: 'off' | 'waiting' | 'connecting' | 'connected', name? }, { type: 'device', id, name },
// { type: 'scan', on }, { type: 'message', text }, { type: 'error', text }.
export function createLink(onEvent) {
  const native = window.NativeBt;
  if (native) {
    window.onBt = onEvent;
    native.close(); // страница открыта заново — прежнее соединение не нужно
    return {
      host: (visible = true) => native.host(visible), // false — ждём прежнего партнёра, искать телефон не нужно
      scan: () => native.scan(),
      connect: (id) => native.connect(id),
      send: (msg) => native.send(JSON.stringify(msg)), // в JSON нет переводов строк — строка и есть сообщение
      close: () => native.close(),
    };
  }
  if (!new URLSearchParams(location.search).has('fake')) return null;
  const bus = new BroadcastChannel('fake-bt');
  let role = null;
  let up = false;
  const state = (s, name) => onEvent({ type: 'state', state: s, name });
  bus.onmessage = ({ data }) => {
    if (data.k === 'find' && role === 'host' && !up) bus.postMessage({ k: 'here' });
    if (data.k === 'here' && role === 'guest') onEvent({ type: 'device', id: 'tab', name: 'Boshqa oyna' });
    if (data.k === 'connect' && role === 'host' && !up) (up = true), bus.postMessage({ k: 'ok' }), state('connected', 'Boshqa oyna');
    if (data.k === 'ok' && role === 'guest') (up = true), state('connected', 'Boshqa oyna');
    if (data.k === 'bye' && up) (up = false), state('off');
    if (data.k === 'msg' && up) onEvent({ type: 'message', text: data.text });
  };
  addEventListener('pagehide', () => up && bus.postMessage({ k: 'bye' }));
  return {
    host: () => ((role = 'host'), state('waiting')),
    scan: () => ((role = 'guest'), bus.postMessage({ k: 'find' })),
    connect: () => bus.postMessage({ k: 'connect' }),
    send: (msg) => bus.postMessage({ k: 'msg', text: JSON.stringify(msg) }),
    close: () => (up && bus.postMessage({ k: 'bye' }), (up = false), (role = null), state('off')),
  };
}
