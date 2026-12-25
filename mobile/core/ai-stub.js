// Вместо src/ai.js: без интернета ИИ нет.
export class AiError extends Error {}
export const askAi = async () => {
  throw new AiError('Internet yoʻq.');
};
