/**
 * Что понадобится для заявки — агенту заранее, в разговоре текстом (слово
 * владельца 13.11: «как Кузьмич запрашивает согласие, может, согласие не
 * доходит?»).
 *
 * ── Что было ──────────────────────────────────────────────────────────────
 *
 * Кузьмич в A2A заявок не оформляет: агент создаёт их сам вызовом
 * инструмента. О согласии он говорил, а об имени и телефоне — нет, и говорил
 * не всегда: это решала модель. Агент узнавал, что нужны три вещи, только из
 * отказа, когда человек уже ушёл из разговора.
 *
 * ── Что здесь ─────────────────────────────────────────────────────────────
 *
 * Детерминированная приписка к ответу, а не ещё один абзац промпта (§8
 * CLAUDE.md: критичное — серверным правилом): спросили, как забронировать или
 * оставить заявку, — в ответе названы имя, телефон и согласие. Если модель
 * уже назвала все три, приписки нет. Язык — по письменности вопроса.
 *
 * Чистый модуль. Сторож: tests/unit/a2a-request-needs-note.test.ts.
 */

const ASKS_RU = /заброниров|бронир|брон[ьи]|(остав|оформ|пода|отправ|созда)[а-яё]*\s+заявк|запи(сать|шите|ши)(ся)?\s+на\s/i;
const ASKS_EN = /\b(book|booking|bookings|reserve|reservation|sign\s+(me|us|them)\s+up|(place|make|submit|create|send)\s+(a|an|the)\s+(booking|reservation|request|order))\b/i;
const ASKS_ZH = /预订|预定|订票|下单|报名|预约/;

/**
 * «Я ничего не бронирую», «I am not booking anything», «不预订» — о заявке сказано с отказом. Выгрузка диалогов A2A
 * 24.12: приписка о заявке ушла агенту, который прямо написал, что ничего не бронирует, а спрашивал о погоде.
 *
 * Отказом считается только прямой отказ: «не бронирую», «не буду / не хочу бронировать», «not booking», «don't want to
 * book». Всё остальное остаётся вопросом о заявке, и приписка идёт, как раньше (ревью PR #4571):
 * - помеха и прошедшее: «не могу забронировать», «не забронировалось», «could not book», «didn't book», «haven't a booking»;
 * - вопрос с отрицанием: «разве не нужно бронировать?», «isn't booking required?», «要不要预订？» — часть фразы до «?», через запятую — только с «если», «или», «if», «or» или коротким уточнением («верно?»);
 * - двойное отрицание: «can't not book», «不能不预订» (русское «нельзя не забронировать» под отказ не подходит и так);
 * - «без брони», «without booking», «no booking» — так говорят и о том, что бронь обязательна.
 */
const ASK_WORD_RU = '(?:заброниров|бронир|брон[ьи]|(?:остав|оформ|пода|отправ|созда)[а-яё]*\\s+заявк|заявк|запис)';
const DENIES_RU = new RegExp(
  '(?<![а-яё])не\\s+(?:'
  + `(?:буду|будем|хочу|хотим|собираюсь|собираемся|планирую|планируем|надо|нужно|нужна|нужны)\\s+(?:ничего\\s+)?${ASK_WORD_RU}`
  + '|бронирую|бронируем|(?:оставляю|оставляем|оформляю|оформляем|подаю|пода[её]м|отправляю|отправляем|созда[юё]|созда[её]м)\\s+заявк'
  + ')',
  'gi',
);
const ASK_WORD_EN = '(?:book(?:ing|ings)?|reserv\\w*|sign(?:ing)?\\s+(?:me|us|them)\\s+up|(?:plac|mak|submit|creat|send)\\w*\\s+(?:a|an|the|any)\\s+(?:booking|reservation|request|order))';
const DENIES_EN = new RegExp(
  "(?:(?<!\\b(?:can|could|did|have|has|had|cannot|can't|couldn't)\\s+)\\bnot|(?<!\\b(?:ca|could|did|have|has|had))n't|\\bnever)\\s+"
  + `(?:(?:want(?:ing)?|going|planning|plan|need(?:ing)?|intend(?:ing)?|looking|trying)\\s+(?:to\\s+)?|(?:a|any|to|be|been|being)\\s+)*${ASK_WORD_EN}\\b`,
  'gi',
);
// «要不要预订» — вопрос-выбор, «不能不预订», «不得不预订» — двойное отрицание: перед отрицанием стоит слог того же оборота.
const DENIES_ZH = /(?<![要能得])(?:不|没有?|无需|不用|不要|不想|不打算)(?:预订|预定|订票|下单|报名|预约)/g;

// Тире и дефис в пробелах делят фразу так же, как запятая: «не бронирую — какая погода?».
// «!?» и «?!» — один знак конца: «не бронируем, да!?» — вопрос.
const CLAUSE_END = /[,.;:\n，。；：—–]|[!?！？]+|\s-\s/;
// После запятой та же мысль продолжается союзом условия или выбора: «не нужно бронировать, если иду один?».
// «Когда», «when», «пока» сюда не входят: с них начинается и новый вопрос («не бронирую, когда выезд?»).
const SAME_THOUGHT = /^\s*(?:если|или|or|if|unless|还是|如果)(?![a-zа-яё])/i;

// Короткий хвост-уточнение относится к сказанному, а не начинает новую тему: «не нужно бронировать, верно?»,
// «not booking, right?», «不预订，可以吗» (ревью безопасности PR #4571). Длиннее двух слов или с вопросительного слова
// («какая высота?», «what weather?») — уже новый вопрос.
const TAG_MAX_WORDS = 2;
const TAG_MAX_HAN = 3;
// Вопросительное слово — целым словом и в любом месте хвоста: «погода какая?» — новый вопрос, «чтобы успеть?» — нет.
// Любая форма слова («какова», «скольких», «о чём», «с кем»); неопределённое «как-то», «что-нибудь», «кое-что» —
// не вопрос (ревью PR #4571).
const NEW_QUESTION = /(?<![а-яёa-z]|кое-)(?:как[а-яё]*|скольк[а-яё]*|котор[а-яё]+|ч(?:то|его|ему|ем|ём)|к(?:то|ого|ому|ем|ом)|ч(?:ей|ья|ь[ёеи]|ь[а-яё]{2,3})|где|куда|откуда|когда|почему|отчего|зачем|what|how|where|when|which|who|whom|whose|why)(?![а-яёa-z]|-(?:то|нибудь|либо))|什么|怎么|怎样|如何|哪|多少|几|谁|何时/i;

function isShortTag(clause: string): boolean {
  const text = clause.trim();
  if (NEW_QUESTION.test(text)) return false;
  return /[\u4e00-\u9fff]/.test(text) ? text.length <= TAG_MAX_HAN : text.split(/\s+/).length <= TAG_MAX_WORDS;
}

/** Часть фразы с отказом кончается вопросом: знак вопроса или «吗» до конца этой мысли. */
function endsAsQuestion(rest: string): boolean {
  let tail = rest;
  let first = true;
  for (;;) {
    const end = CLAUSE_END.exec(tail);
    const clause = end ? tail.slice(0, end.index) : tail;
    const asked = /[吗嗎]\s*$/.test(clause) || (end !== null && /[?？]/.test(end[0]));
    if (asked) return first || SAME_THOUGHT.test(tail) || isShortTag(clause);
    if (!end || !/[,，—–-]/.test(end[0])) return false;
    if (!first && !SAME_THOUGHT.test(tail)) return false;
    tail = tail.slice(end.index + end[0].length);
    first = false;
  }
}

/** Отказ вырезается, если часть фразы с ним не кончается вопросом. */
function stripDenied(text: string, denies: RegExp): string {
  return text.replace(denies, (found: string, offset: number) => (endsAsQuestion(text.slice(offset + found.length)) ? found : ' '));
}

/** Слова о заявке с вырезанными отказами: что осталось — настоящий вопрос. */
function withoutDenied(question: string): string {
  const plain = question.replace(/[\u2018\u2019\u02BC]/g, "'");
  return stripDenied(stripDenied(stripDenied(plain, DENIES_RU), DENIES_EN), DENIES_ZH);
}

/** Агент спрашивает, как забронировать или оставить заявку. */
export function asksHowToRequest(question: string): boolean {
  const asked = withoutDenied(question);
  return ASKS_RU.test(asked) || ASKS_EN.test(asked) || ASKS_ZH.test(asked);
}

const HAS_CONSENT = /consent|согласи|同意/i;
const HAS_PHONE = /phone|телефон|电话|手机/i;
// Кириллицу `\b` не видит — границы слова у «имя» заданы соседними буквами.
const HAS_NAME = /\bname\b|(^|[^а-яё])им(я|ени|енем)(?![а-яё])|姓名|名字/i;

/** В ответе уже названы все три вещи: имя, телефон и согласие. */
export function namesAllThree(answer: string): boolean {
  return HAS_CONSENT.test(answer) && HAS_PHONE.test(answer) && HAS_NAME.test(answer);
}

export const REQUEST_NEEDS_NOTE = {
  ru: 'Для заявки заранее спросите у человека три вещи: имя, телефон и согласие на обработку и передачу персональных данных. '
    + 'Вызов инструмента заявку не отправляет: он вернёт черновик и ссылку — дайте ссылку человеку, на странице Ведара он сам отметит согласие и нажмёт «Отправить». Без этого заявки нет.',
  en: 'Before placing a request, ask the person for three things: their name, their phone number and their consent to the processing and transfer of personal data. '
    + 'The tool call does not send the request: it returns a draft and a link — give the link to the person; on the Vedar page they tick consent and press Send themselves. Without that there is no request.',
  zh: '提交申请前，请先向当事人确认三项：姓名、电话，以及是否同意处理和传输其个人数据。'
    + '调用工具不会发送申请：它返回草稿和链接——请把链接交给当事人，由其在 Vedar 页面上勾选同意并点击“发送”。否则申请不会被创建。',
} as const;

type Lang = keyof typeof REQUEST_NEEDS_NOTE;

/** Язык приписки — по письменности вопроса: иероглифы, кириллица, иначе английский. */
export function noteLanguage(question: string): Lang {
  if (/[\u4e00-\u9fff]/.test(question)) return 'zh';
  return /[а-яё]/i.test(question) ? 'ru' : 'en';
}

/** Приписка к ответу; null — вопрос не про заявку либо ответ уже называет всё. */
export function requestNeedsNote(question: string, answer: string): string | null {
  if (!asksHowToRequest(question) || namesAllThree(answer)) return null;
  return REQUEST_NEEDS_NOTE[noteLanguage(question)];
}
