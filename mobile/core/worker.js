// Фоновый поток приложения: игры считаются здесь, чтобы думающий бот не тормозил рисование.
import './polyfill.js';
import { createHost } from './host.js';

const host = createHost((client, msg) => postMessage({ client, msg }));
onmessage = ({ data }) => (data.drop ? host.drop(data.drop) : host.receive(data.client, data.user, data.msg));
postMessage({ ready: true });
