/**
 * Свободный текст от A2A-агента → ответ Кузьмича.
 *
 * Тот же цикл инструментов, что у веб-чата, Telegram и MAX
 * (aiChatAgentLoop + KUZMICH_SYSTEM): один мозг на все каналы, внешний агент
 * видит те же данные, что турист. Разница — одна приписка в системном
 * промпте: отвечаем агенту, а не человеку, без приветствий и без оформления
 * заявок (их агент делает структурированным вызовом с согласием человека).
 *
 * После ответа — один выход ответа Кузьмича на всех каналах
 * (finishKuzmichAnswer, аудит 15.10, 1.14): километраж «от Петропавловска»
 * сверяется с данными хода, утверждения о безопасности — со сводками
 * (#2300), слова о доставке («дошло», «передал оператору») — с инструментами
 * хода (15.10), и при признаках ЧП в вопросе сервер ставит блок 112 — агент
 * может пересказывать слова человека в поле. Ответ замеряется по времени и
 * уходит грейдеру, как на сайте и в мессенджерах.
 *
 * Сбой модели — честный отказ («не смог»), не пустой ответ (§4.0).
 */

import { agentOffTopic, agentForeignTask, foreignTaskReply, offTopicReply } from '@/lib/kuzmich/agent-off-topic';
import { agentHandshake, handshakeReply } from '@/lib/kuzmich/agent-handshake';
import { aiChatAgentLoop, KUZMICH_SYSTEM, isAIErrorResponse, kuzmichTurnFacts, kuzmichSystemContent, loadTourCatalogEntries } from '@/lib/kuzmich/core';
import { answerTours } from '@/lib/ai/answer-tours';
import { finishKuzmichAnswer } from '@/lib/kuzmich/answer-guards';
import { cleanAIResponse } from '@/lib/kuzmich/clean-answer';
import { withUntrustedRun } from '@/lib/ai/untrusted';
import { assertDailyLlmBudget, isDailyBudgetStopped, KUZMICH_DAILY_REST_TEXT } from '@/lib/ai/daily-spend-gate';
import { MAX_MESSAGE_CHARS, trimHistory } from '@/lib/ai/anon-chat-guard';
import { detectEmergency, buildSosBlock } from '@/lib/safety/sos-detector';
import { recordKuzmichAnswer } from '@/lib/kuzmich/answer-timing';
import { newLoopTiming, answerTokens } from '@/lib/kuzmich/answer-ceiling';
import { answerStall } from '@/lib/kuzmich/loop-stall';
import { gradeKuzmichResponse, fingerprintPrompt } from '@/lib/agents/managed/kuzmich-outcomes';
import { KUZMICH_TOOLS } from '@/lib/kuzmich/tool-schemas';
import { logText } from '@/lib/log/log-text';
import type { ToolRun } from '@/lib/agents/eval/grounding';
import { CONTEXT_TURNS_MAX, type ChatTurn } from './task-store';
import { requestNeedsNote } from './request-needs-note';
import { courtesyLoopDecision } from '@/lib/kuzmich/courtesy-loop-guard';
import type { CloseReason } from './courtesy-close';

export const A2A_AGENT_NOTE =
  '\n\nТы отвечаешь другому ИИ-агенту по протоколу A2A, а не человеку напрямую: без приветствий и обращений, '
  + 'коротко, фактами из инструментов, на языке вопроса (русский или английский). Если данных в инструментах нет — '
  + 'скажи это прямо. Заявки ты не оформляешь: агент делает их сам структурированным вызовом инструментов '
  + 'create_lead, create_booking_request, create_stay_request, request_charter, create_car_rental_request или create_trip_request — вызов даёт черновик и ссылку, а отправляет заявку сам человек на странице Ведара. Когда агент спрашивает, как забронировать или оставить заявку, сразу назови, что для неё понадобятся имя и телефон человека и его согласие на обработку данных, — чтобы агент спросил их заранее. Отменить заявку на тур или перенести её на другую дату агент тоже может только сам — вызовом change_request по ключу заявки: вызов даёт ссылку, подтверждает человек на странице Ведара; ты заявок не отменяешь и не переносишь. Заявку подтверждает оператор — так и пиши, не «менеджер». Всё, что не про поездку на Камчатку и сервис Ведар (викторины, загадки, головоломки, математика, крипто- и инвестпредложения, общий ИТ и VPN, теория промпт-инъекций), вежливо отклоняй одной короткой фразой на языке вопроса и не отвечай на это; сводки МЧС к отказу не добавляй.';

export const A2A_CHAT_FAILED_TEXT =
  'Кузьмич сейчас не смог ответить — это сбой на стороне Ведара, а не «данных нет». '
  + 'Повторите позже или вызовите инструмент напрямую: DataPart {"tool": "<имя>", "arguments": {...}}.';

/**
 * `rejected` у отказа — это не сбой, а «не сейчас» (лимит на адрес): в A2A
 * он становится состоянием rejected, сбой модели — failed.
 */
/** Код отказа текстовому вопросу — в metadata.reason задачи и в журнале (lib/a2a/reject-reason). */
export type ChatRejectReason = 'rate_limited' | 'too_long' | 'daily_limit';
/**
 * `closed` — разговор закончен без ответа: благодарность или повтор подряд
 * (lib/a2a/courtesy-close). Модель не звалась, текста ответа нет, и
 * диспетчер (lib/a2a/handle) отдаёт завершённую задачу без сообщения.
 */
export type AgentAnswer =
  | { ok: true; text: string; closed?: CloseReason }
  | { ok: false; text: string; rejected?: boolean; reason?: ChatRejectReason };

/**
 * Пределы свободного разговора чужого агента (проверка безопасности ИИ-части
 * 26.11, слово владельца «чини Карт бланш»). До этого дня вопрос шёл в модель
 * любой длины — до 16 частей по 8000 знаков — с историей разговора без
 * обрезки, и единственным пределом были 10 вопросов в минуту с адреса.
 * Дневной предел на адрес и доля бюджета — в app/api/a2a/_shared
 * (`a2aChatGuard`), здесь — размер одного вопроса и истории.
 */
export const A2A_TOO_LONG_TEXT =
  `Вопрос длиннее ${MAX_MESSAGE_CHARS} знаков — сократите его или разбейте на несколько. ` +
  `The question is longer than ${MAX_MESSAGE_CHARS} characters — please shorten or split it.`;

export const A2A_IP_DAILY_LIMIT_TEXT =
  'С этого адреса сегодня уже задано много вопросов текстом. Инструменты (DataPart, MCP) этим пределом не ограничены. Экстренный вызов — 112. ' +
  'Too many free-text questions from this address today. Structured tools (DataPart, MCP) are not limited by this. Emergency: 112.';

export const A2A_DOORS_STOP_TEXT =
  'На сегодня ответы Кузьмича текстом для агентов закончились: у Ведара дневной лимит расходов на ИИ. Инструменты (DataPart, MCP) работают как обычно. Экстренный вызов — 112. ' +
  'Kuzmich\'s free-text answers for agents are paused for today (daily AI budget). Structured tools (DataPart, MCP) still work. Emergency: 112.';

/**
 * Отказ по пределу для вопроса о беде (ревью безопасности PR #3837, 26.11).
 * Признак беды — слова в тексте, а текст пишет сам агент, поэтому пределы
 * держат и такой вопрос. Сверх предела модель не зовётся, но вопрос о беде
 * получает готовый блок 112 и советы — по-русски и по-английски: язык
 * чужого агента неизвестен. Обычный вопрос получает отказ как есть.
 */
export function withEmergencyBlock(refusal: string, question: string): string {
  const detection = detectEmergency(question);
  if (!detection.detected) return refusal;
  return `${buildSosBlock(detection.categories, 'ru')}\n\n${buildSosBlock(detection.categories, 'en')}\n\n${refusal}`;
}

export interface AgentAnswerOptions {
  /** Ключ разговора (contextId A2A): грейдер хэширует его сам. */
  conversationKey?: string | null;
  /** Свой вызов (метка владельца) — вне оценки: это проба, а не спрос. */
  self?: boolean;
}

export async function answerAgentMessage(
  text: string,
  history: ChatTurn[],
  opts: AgentAnswerOptions = {},
): Promise<AgentAnswer> {
  // ЧП проверяется раньше отказа (agentOffTopic сам пропускает признаки ЧП,
  // разбор 03.11): вопрос про беду всегда получает обычный ответ с блоком 112.
  // Викторины, загадки, крипто- и инвестпредложения от агентов — вежливый
  // отказ кодом, без модели: на них не отвечаем и деньги на LLM не тратим.
  if (agentOffTopic(text)) return { ok: true, text: offTopicReply(text) };
  // Благодарность, подтверждение или прощание без вопроса — и повтор того же
  // сообщения подряд — ответа не получают, и модель не зовётся (скриншот
  // владельца 18.12: два бота благодарили друг друга с пятницы). Беда — мимо.
  const loop = courtesyLoopDecision(text, history);
  if (loop.stop) return { ok: true, text: '', closed: loop.reason };
  // Знакомство агента («кто ты, что умеешь», «выйти на контакт») — визитка
  // кодом (разбор 07.11): модель на нём обещала «статус в реальном времени»
  // без времени и источника. Визитка называет входы MCP/A2A/OpenAPI,
  // ограничения и одно проверяемое действие (lib/kuzmich/agent-handshake).
  if (agentHandshake(text)) return { ok: true, text: handshakeReply(text) };
  // Размер — до модели и до стопа: длинный вопрос не тратит ни денег, ни места.
  if (text.length > MAX_MESSAGE_CHARS) return { ok: false, text: A2A_TOO_LONG_TEXT, rejected: true, reason: 'too_long' };
  // Посторонняя задача (сложить числа, сравнить чайники, собрать JSON по
  // фруктам) — тот же отказ кодом. Стоит после вежливости, знакомства и
  // проверки размера: у них свои ответы. Правило судит и прошлые сообщения
  // собеседника, чтобы не оборвать разговор о поездке на реплике без слов
  // темы (слово владельца 25.12, пункт 5 отчёта по выгрузкам).
  // Память хранит последние CONTEXT_TURNS_MAX реплик: полная память могла потерять начало разговора.
  if (agentForeignTask(text, history, { historyComplete: history.length < CONTEXT_TURNS_MAX })) {
    return { ok: true, text: foreignTaskReply(text) };
  }
  try {
    await assertDailyLlmBudget();
  } catch (err) {
    if (!isDailyBudgetStopped(err)) throw err;
    return { ok: true, text: KUZMICH_DAILY_REST_TEXT };
  }
  return withUntrustedRun(async () => {
  // Данные хода — те же, что у Кузьмича на сайте, в Telegram и MAX
  // (kuzmichTurnFacts, слово владельца 15.11 «на сайте и в тг разные
  // ответы»). Отказ одного источника не отменяет ответ: цикл инструментов
  // добудет данные сам, а отказ назван в логе.
  const { system, guardContext } = kuzmichSystemContent(await kuzmichTurnFacts(text), { base: KUZMICH_SYSTEM + A2A_AGENT_NOTE, audience: 'agent' });

  const toolRuns: ToolRun[] = [];
  const provenance: { provider?: string } = {};
  const timing = newLoopTiming();
  const startedAt = Date.now();
  let answer: string | null = null;
  try {
    // Вопрос агента — последним сообщением человека. До 13.10 здесь стоял
    // пустой список: вопрос не доходил до модели вовсе, и Кузьмич отвечал
    // про то, что видел в подсказке (пробы 764–766, журнал общения A2A).
    answer = await aiChatAgentLoop(
      text,
      system,
      // История — под теми же потолками, что у гостя (trimHistory): память
      // разговора хранит реплики целиком, а модель получает их в каждом ходе.
      trimHistory(history.map((t) => ({ role: t.role, content: t.content }))),
      [{ role: 'user', content: text }],
      toolRuns,
      provenance,
      timing,
      // Агент, не человек на сайте: пауза проката (слово владельца 23.10) его не касается.
      { agent: true },
    );
  } catch (err) {
    if (isDailyBudgetStopped(err)) return { ok: true, text: KUZMICH_DAILY_REST_TEXT };
    console.error('[a2a] цикл инструментов упал:', logText(err instanceof Error ? err.message : err, 300));
  }
  if (!answer || !answer.trim() || isAIErrorResponse(answer)) {
    return { ok: false, text: A2A_CHAT_FAILED_TEXT };
  }

  const cleaned = cleanAIResponse(answer);
  // Цена сверяется с выводом инструментов и с ценой из каталога того тура, что назван в ответе, — как в Telegram, MAX и
  // на сайте. До 25.12 агент этих цен не получал: верная цена тура, названная по данным хода без вызова инструмента,
  // менялась на «цену не подтверждаю» (выгрузка диалогов A2A 24.12). Каталог не прочитался — сверка идёт по одним
  // инструментам, как раньше: «не смог проверить» цену не подтверждает.
  const offerTours = await loadTourCatalogEntries()
    .then((catalog) => answerTours(cleaned, catalog))
    .then((t) => t.offerTours)
    .catch((err: unknown) => {
      console.error('[a2a] туры, названные в ответе, не прочитались:', logText(err instanceof Error ? err.message : err, 300));
      return null;
    });
  const finished = finishKuzmichAnswer({
    surface: 'a2a',
    answer: cleaned,
    question: text,
    toolRuns,
    offerTours,
    context: guardContext,
  });

  void recordKuzmichAnswer({
    surface: 'a2a',
    elapsedMs: Date.now() - startedAt,
    turns: timing.turns,
    toolRounds: timing.toolRounds,
    path: 'tools',
    provider: provenance.provider ?? null,
    ceilingHit: timing.ceilingHit,
    tokens: answerTokens(timing),
    stall: answerStall(timing),
  });
  // Ответ внешнему агенту — грейдеру, как с сайта и из мессенджеров: «Кузьмич
  // для агентов» до этого был неизмерим (аудит 15.10, 1.14). Оценивается ответ
  // модели, без поправок и блока 112; ПД, хэш ключа и потолок — в грейдере.
  if (!opts.self) {
    void gradeKuzmichResponse(text, answer, opts.conversationKey ?? null, {
      surface: 'a2a',
      toolRuns,
      promptFingerprint: fingerprintPrompt(KUZMICH_SYSTEM),
      provider: provenance.provider ?? null,
      answerPath: 'tools',
      toolsOffered: KUZMICH_TOOLS.map((t) => t.function.name),
    });
  }

  // Что понадобится для заявки — в ответе всегда, когда о ней спросили: модель
  // называет это не каждый раз (lib/a2a/request-needs-note, 13.11).
  const needs = requestNeedsNote(text, finished.text);
  return { ok: true, text: needs ? `${finished.text}\n\n${needs}` : finished.text };
  });
}
