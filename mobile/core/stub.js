// Вместо модулей Node, которых в телефоне нет. Файлы комнат и историю вопросов приложение не хранит.
const none = () => {
  throw Object.assign(new Error('в приложении недоступно'), { code: 'ENOENT' });
};
const later = async () => none();
export default { readFileSync: none, writeFileSync: none, renameSync: none, readFile: later, writeFile: later, mkdir: later };
