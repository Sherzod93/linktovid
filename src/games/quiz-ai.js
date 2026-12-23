// Вопросы викторины «Millioner» пишет ИИ (Gemini, как /ai): 15 штук за один запрос, на узбекском
// (латиница), от простого к сложному. Ответ проверяется; варианты перемешиваются здесь — модели
// любят ставить верный ответ первым. Модели передаются вопросы, которые игроки уже видели (история по
// каждому игроку — quiz-history.js), и недавние вопросы всех игр — чтобы не повторялась.
import { askAi, AiError } from '../ai.js';
import { QuizHistory } from './quiz-history.js';
import { COUNT } from './quiz.js';
import { shuffle } from './util.js';

const TOPICS = [
  'Oʻzbekiston tarixi', 'jahon tarixi', 'geografiya', 'Oʻzbekiston geografiyasi', 'oʻzbek adabiyoti', 'jahon adabiyoti',
  'fizika', 'kimyo', 'biologiya', 'astronomiya', 'matematika', 'sport', 'futbol', 'kino', 'musiqa', 'tabiat va hayvonlar',
  'texnika va ixtirolar', 'kompyuter va internet', 'oʻzbek tili va maqollar', 'oshxona va taomlar', 'inson tanasi va sogʻliq',
  'sanʼat va rassomlar', 'davlatlar va poytaxtlar', 'mashhur shaxslar', 'umumiy bilim',
];

// Категории вопросов (владелец, 23.12.2026): игрок выбирает до начала игры; «Aralash» — всё вперемешку, как раньше.
// topics — подтемы, которые называются модели, чтобы 15 вопросов одной категории не были однообразными.
export const CATEGORIES = [
  { key: 'mix', label: '🎲 Aralash' },
  { key: 'uz', label: '🇺🇿 Oʻzbekiston', topics: ['Oʻzbekiston tarixi', 'Oʻzbekiston geografiyasi', 'oʻzbek adabiyoti', 'oʻzbek tili va maqollar', 'milliy taomlar va urf-odatlar', 'Oʻzbekistonning mashhur shaxslari', 'shaharlar va obidalar'] },
  { key: 'history', label: '📜 Tarix', topics: ['qadimgi dunyo tarixi', 'oʻrta asrlar', 'yangi davr tarixi', 'XX asr tarixi', 'Oʻzbekiston va Markaziy Osiyo tarixi', 'buyuk kashfiyotlar va sayohatlar', 'tarixiy shaxslar'] },
  { key: 'geo', label: '🌍 Geografiya', topics: ['davlatlar va poytaxtlar', 'daryolar, koʻllar va dengizlar', 'togʻlar va choʻllar', 'qitʼalar va orollar', 'Oʻzbekiston geografiyasi', 'shaharlar va diqqatga sazovor joylar', 'bayroqlar va xaritalar'] },
  { key: 'science', label: '🔬 Fan', topics: ['fizika', 'kimyo', 'biologiya', 'astronomiya', 'matematika', 'inson tanasi va sogʻliq', 'olimlar va kashfiyotlar'] },
  { key: 'tech', label: '💻 Texnika', topics: ['kompyuter va internet', 'ixtirolar tarixi', 'avtomobillar va transport', 'kosmonavtika', 'telefonlar va gadjetlar', 'dasturlash va sunʼiy intellekt'] },
  { key: 'sport', label: '⚽ Sport', topics: ['futbol', 'Olimpiya oʻyinlari', 'boks va kurash', 'tennis va basketbol', 'shaxmat', 'Oʻzbekiston sportchilari', 'sport qoidalari va rekordlar tarixi'] },
  { key: 'culture', label: '🎬 Madaniyat', topics: ['kino', 'musiqa', 'jahon adabiyoti', 'oʻzbek adabiyoti', 'sanʼat va rassomlar', 'teatr va meʼmorchilik', 'mashhur asarlar va qahramonlar'] },
  { key: 'nature', label: '🦁 Tabiat', topics: ['hayvonlar', 'qushlar va baliqlar', 'oʻsimliklar', 'okean va dengiz hayoti', 'ob-havo va iqlim', 'ekologiya', 'hasharotlar va dinozavrlar'] },
];
export const categoryOf = (key) => CATEGORIES.find((c) => c.key === key) ?? CATEGORIES[0];

const SYSTEM =
  'Sen televizion bilimdonlar viktorinasi uchun savollar tuzuvchi muharrirsan. Faqat oʻzbek tilida, lotin ' +
  'yozuvida yozasan (oʻ, gʻ va tutuq belgisi ʼ bilan), imlo xatosiz.\n' +
  'Qoidalar:\n' +
  `- Aniq ${COUNT} ta savol, qiyinlik 1-savoldan ${COUNT}-savolgacha bir tekis oshib boradi: 1–5 — hamma biladigan ` +
  'oson savollar (koʻpincha hazilomuz), 6–10 — oʻrtacha bilim, 11–15 — haqiqatan qiyin: koʻpchilik bilmaydigan, ' +
  'bilimdonlar ham oʻylab qoladigan savollar (maktab darsligidagi oddiy faktlar emas).\n' +
  '- Har savolda 4 ta variant, faqat bittasi toʻgʻri; notoʻgʻrilari ham ishonarli boʻlsin. Variantlar qisqa ' +
  '(1–5 soʻz), «Hammasi toʻgʻri», «Hech biri» kabi variantlar yoʻq.\n' +
  '- Faqat aniq, tekshirsa boʻladigan, bahsli boʻlmagan faktlar. Ishonching komil boʻlmasa — boshqa savol ol. ' +
  'Tez eskiradigan faktlar (hozirgi rekordlar, joriy amaldorlar, «eng yangi») — yoʻq. «Eng katta», «eng baland», ' +
  '«eng qadimiy» kabi savollar — faqat manbalar bir xil javob beradigan boʻlsa.\n' +
  '- Siyosat, din va millatlararo nozik mavzular — yoʻq.\n' +
  '- Savol matni qisqa: bir-ikki gap. note — toʻgʻri javob haqida 1 gaplik qiziqarli izoh.\n' +
  '- correct — toʻgʻri variantning tartib raqami (0 dan 3 gacha).';

export const QUIZ_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          q: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          correct: { type: 'integer' },
          note: { type: 'string' },
        },
        required: ['q', 'options', 'correct', 'note'],
      },
    },
  },
  required: ['questions'],
};

const recent = []; // недавние вопросы (текст) — модели «не повторяй»
const RECENT_MAX = 120;

/** Проверить ответ модели и привести к виду игры: варианты перемешаны, correct — новый номер. */
export function parseQuestions(text) {
  const list = JSON.parse(text)?.questions;
  if (!Array.isArray(list)) throw new Error('savollar roʻyxati yoʻq');
  const good = list.filter(
    (x) => typeof x?.q === 'string' && x.q.trim() && Array.isArray(x.options) && x.options.length === 4
      && x.options.every((o) => typeof o === 'string' && o.trim()) && new Set(x.options.map((o) => o.trim().toLowerCase())).size === 4
      && Number.isInteger(x.correct) && x.correct >= 0 && x.correct <= 3,
  );
  if (good.length < COUNT) throw new Error(`yaroqli savollar ${good.length} ta, ${COUNT} ta kerak`);
  return good.slice(0, COUNT).map((x) => {
    const order = shuffle([0, 1, 2, 3]);
    return {
      q: x.q.trim(),
      options: order.map((i) => x.options[i].trim()),
      correct: order.indexOf(x.correct),
      note: typeof x.note === 'string' ? x.note.trim() : '',
    };
  });
}

/**
 * Источник вопросов для комнат: (игроки) → Promise<вопросы>. ask(prompt, opts) — askAi (подменяется в тестах).
 * Модели — config.quiz.models или модели /ai; битый ответ — ещё одна попытка.
 * history — какие вопросы каждый игрок уже видел; полученные вопросы записываются всем игрокам.
 */
export function quizSource(config, apiKey, ask = askAi, history = new QuizHistory()) {
  const models = config.quiz?.models ?? config.ai?.models ?? [];
  return async (players = [], category = 'mix') => {
    if (!apiKey || !models.length) throw new Error('Savollar uchun sunʼiy intellekt sozlanmagan — bot egasiga ayting.');
    const topics = shuffle([...TOPICS]).slice(0, 8);
    // сначала то, что видели сами игроки, потом недавние вопросы всех игр
    const avoid = [...new Set([...(await history.seen(players)), ...[...recent].reverse()])].slice(0, 200);
    const cat = categoryOf(category);
    const prompt =
      (cat.topics
        ? `${COUNT} ta savol tuz. Barcha savollar faqat «${cat.label.replace(/^\S+\s/, '')}» mavzusida boʻlsin. Shu mavzu ichida ` +
          `yoʻnalishlar xilma-xil boʻlsin: ${shuffle([...cat.topics]).join(', ')}. Bir yoʻnalishdan ketma-ket ikki savol boʻlmasin.`
        : `${COUNT} ta savol tuz. Mavzular aralash boʻlsin, ayniqsa: ${topics.join(', ')}. Bir mavzudan ketma-ket ` + 'ikki savol boʻlmasin.') +
      (avoid.length ? `\nQuyidagi savollar oʻyinchilarga avval berilgan — ularni va ularga oʻxshashlarini takrorlama:\n- ${avoid.join('\n- ')}` : '');
    let last;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const { text } = await ask(prompt, {
          apiKey,
          models,
          system: SYSTEM,
          json: QUIZ_SCHEMA,
          thinking: config.quiz?.thinking ?? 'low',
          maxOutputTokens: 16384,
          timeoutSec: config.quiz?.timeoutSec ?? 90,
        });
        const questions = parseQuestions(text);
        recent.push(...questions.map((x) => x.q));
        recent.splice(0, Math.max(0, recent.length - RECENT_MAX));
        await history.add(players, questions.map((x) => x.q));
        return questions;
      } catch (e) {
        last = e;
        console.error(new Date().toISOString(), `millioner: savollar olinmadi (${attempt}) — ${e.message}`);
        if (e instanceof AiError && !e.retry) break; // ключ, доступ — повтор не поможет
      }
    }
    throw new Error(last instanceof AiError ? last.message : 'Savollar tuzilmadi — qaytadan urinib koʻring.');
  };
}
