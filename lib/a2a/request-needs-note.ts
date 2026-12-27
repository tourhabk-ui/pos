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

import { hasTripTopic } from '@/lib/kuzmich/agent-off-topic';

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
 * - вопрос после отказа, в том же предложении или в следующем: «разве не нужно бронировать?», «мы не бронируем, надо ли заранее?», «не бронирую. Какая погода?»;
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
/**
 * После отказа в сообщении есть вопрос: знак вопроса или «吗».
 *
 * Правило намеренно простое (три ревью безопасности PR #4571). О чём вопрос после отказа — о брони («Мы не бронируем,
 * надо ли заранее?») или о другом («Не бронирую, какая погода?») — по словам не решить, а границу предложения не
 * найти надёжно: точка стоит и в дате («24.12»), и в сокращении («т.е.»). Каждое уточнение теряло приписку на новой
 * форме. Сомнение решается в сторону приписки: отказ снимает её, только когда после него вопроса нет вовсе.
 */
function askedAfter(rest: string): boolean {
  return /[?？吗嗎]/.test(rest);
}

/** Отказ вырезается, если после него в сообщении нет вопроса. */
function stripDenied(text: string, denies: RegExp): string {
  return text.replace(denies, (found: string, offset: number) => (askedAfter(text.slice(offset + found.length)) ? found : ' '));
}

/** Слова о заявке с вырезанными отказами: что осталось — настоящий вопрос. */
function withoutDenied(question: string): string {
  const plain = question.replace(/[\u2018\u2019\u02BC]/g, "'");
  return stripDenied(stripDenied(stripDenied(plain, DENIES_RU), DENIES_EN), DENIES_ZH);
}

/**
 * «Book a call with our team», «submit a request to join our network», «записаться на созвон» — заявка, но не к нам
 * (#4720: приписку об имени, телефоне и согласии получил рекрутёр). Оборот вырезается целиком; остались в сообщении
 * другие слова о брони — вопрос о ней остаётся. Рядом назван тур («book a demo of the tour») — тоже остаётся.
 */
const NOT_OURS = [
  /\b(?:book(?:ing)?|reserv(?:e|ing)|schedul(?:e|ing))\s+(?:(?:a|an|the|your|some|quick|short|free|brief|intro(?:ductory)?|discovery|\d+[- ]?min(?:ute)?s?)\s+){0,4}(?:call|meeting|demo|interview|chat|consultation|slot\s+(?:with|on)\s+(?:our|my)\s+(?:team|calendar))\b(?![^.?!]{0,60}\b(?:tours?|trips?|excursions?)\b)/gi,
  /\b(?:submit|send|make|place|create)\s+(?:a|an|the)\s+request\s+to\s+(?:join|partner|collaborate|list|be\s+listed|become)\b/gi,
  /запи(?:сать|шите|ши)(?:ся|сь)?\s+на\s+(?:созвон|звонок|собеседовани[ея]|встреч[уи]|демо|интервью|консультаци[юи])(?![а-яё])(?![^.?!]{0,60}(?:тур(?:а|у|ы|ов|ам)?(?![а-яё])|экскурс|гид|восхожд|вулкан))/gi,
  /(?:预约|预定|安排)(?:一次|一个|个)?(?:通话|电话|会议|面试|演示)(?![^。？！]{0,30}(?:旅|团|行程|火山))/g,
];

/** Найм и предложения о партнёрстве: со словом о брони рядом это всё ещё не вопрос о туре. */
const OUTREACH_RE = /\brecruit(?:er|ers|ing|ment)?\b|\bhiring\b|\bvacanc(?:y|ies)\b|\bjob\s+(?:offer|opening|opportunit(?:y|ies))|\bjoin\s+our\s+(?:network|platform|team|directory|marketplace|community)\b|\bpartnership\b|рекрут[её]р|ваканси|нанимаем|партн[её]рств|招聘|职位|合作伙伴/i;

/** О чём ещё был разговор: реплики собеседника и позвал ли ход инструменты Ведара. */
export interface RequestTalk { history?: ReadonlyArray<{ role: string; content: string }>; usedTools?: boolean }

/**
 * Сообщение — чужое предложение: слова найма или партнёрства, и ни в нём, ни в прежних репликах собеседника нет поездки,
 * а ход не звал инструменты. Одного «поездки не видно» мало: «Нас четверо, хотим забронировать» приписку сохраняет.
 */
function isOutreach(question: string, talk: RequestTalk): boolean {
  if (!OUTREACH_RE.test(question) || talk.usedTools) return false;
  return ![question, ...(talk.history ?? []).filter((t) => t.role === 'user').map((t) => t.content)].some(hasTripTopic);
}

/** Агент спрашивает, как забронировать или оставить заявку. */
export function asksHowToRequest(question: string): boolean {
  const asked = NOT_OURS.reduce((text, re) => text.replace(re, ' '), withoutDenied(question));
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
export function requestNeedsNote(question: string, answer: string, talk: RequestTalk = {}): string | null {
  if (!asksHowToRequest(question) || namesAllThree(answer) || isOutreach(question, talk)) return null;
  return REQUEST_NEEDS_NOTE[noteLanguage(question)];
}
