/**
 * Один выход ответа Кузьмича (аудит 15.10, пункт 1.14; P3-08).
 *
 * Мозг у Кузьмича один (aiChatAgentLoop + KUZMICH_SYSTEM), а выходов было
 * шесть: Telegram и MAX (lib/kuzmich/core.ts), сайт, стрим сайта, виджет
 * партнёра и A2A. Каждый собирал сторожей сам, и набор разошёлся: сторож
 * выдуманного километража (#1883) стоял только в мессенджерах — на сайте, в
 * стриме, виджете и у внешнего агента «от Петропавловска около 400 км» без
 * единого числа в данных уходило как есть.
 *
 * Здесь порядок задан один раз — тот, что был в мессенджерах:
 *
 *   расстояния → безопасность → доставка → SOS-блок.
 *
 * Сначала правится текст модели (вырезанное предложение заменяется честной
 * строкой), потом к нему дописываются поправки, и последним — блок 112: он
 * наша вставка, и сторожа его не судят.
 *
 * Два входа, потому что у стрима два положения:
 * - `finishKuzmichAnswer` — ответ ещё не показан: правим целиком;
 * - `correctShownAnswer` — текст уже у человека (запасной стрим идёт
 *   токенами): вырезать нечем, поправки уходят хвостом.
 *
 * Журнал проверок безопасности пишется отсюда же, с именем поверхности: до
 * этого виджет и A2A писали «other», и разбор не мог их отличить от
 * мессенджера.
 */

import { stripUngroundedDistanceClaims, DISTANCE_HONEST_LINE } from '@/lib/kuzmich/distance-guard';
import { guardSafetyClaims, type GuardResult } from '@/lib/kuzmich/safety-claim-guard';
import { appendOfferingFlags, appendUnreadSafety, MCHS_UNREAD_NOTE, warningsFromBlock } from '@/lib/safety/mchs-bulletin';
import { stripBannedAdvice, BANNED_ADVICE_NOTE } from '@/lib/kuzmich/banned-advice';
import { guardDeliveryClaims, DELIVERY_HONEST_LINE, type DeliveryGuardResult } from '@/lib/kuzmich/delivery-claim-guard';
import { guardOutageClaims } from '@/lib/kuzmich/outage-claim-guard';
import { appendRouteSafety } from '@/lib/kuzmich/route-safety';
import { appendTourApplyLink } from '@/lib/kuzmich/tour-ask';
import { appendMissingKinds } from '@/lib/kuzmich/missing-kind';
import { recordSafetyReview } from '@/lib/kuzmich/safety-review-log';
import { withSosBlock, type SosLang } from '@/lib/safety/sos-detector';
import type { ToolRun } from '@/lib/agents/eval/grounding';
import type { OfferTour } from '@/lib/kuzmich/offer-scope';
import { fixWrongZhPlaceNames, type ZhNameFix } from '@/lib/zh/place-names';
import { guardOfferClaims, OFFER_HONEST_LINE } from '@/lib/kuzmich/offer-claim-guard';
import { budgetHeadingLines } from '@/lib/kuzmich/tour-list-complete';
import { fixBrandName, isNonTravelQuestion } from '@/lib/kuzmich/agent-off-topic';
import { appendLiveSourceLine, stripModelSourceLines, stampsFromRuns, usedLiveStamps, type LiveStamp } from '@/lib/kuzmich/live-source-line';

/** Где прозвучал ответ. Имя идёт в лог и в журнал проверок безопасности. */
export type GuardSurface = 'telegram' | 'max' | 'web' | 'web-stream' | 'widget' | 'a2a';

export interface FinishInput {
  surface: GuardSurface;
  /** Ответ модели. */
  answer: string;
  /** Вопрос человека: по нему решается, нужен ли блок 112. */
  question: string;
  /**
   * Журнал инструментов хода. `null` — ответ пришёл без них (запасной путь):
   * сверять не с чем, и это «не смог проверить», а не «опора есть».
   */
  toolRuns: readonly ToolRun[] | null;
  /**
   * Данные хода, кроме вывода инструментов: то, что поверхность положила в
   * промпт (места, маршруты, туры, сводка). Ими обосновывается километраж.
   */
  context: string;
  /** Язык блока 112 (виджет на английском и китайском). */
  lang?: SosLang;
  /**
   * Туры ответа, каждый со своей ценой из базы: она верна и тогда, когда
   * инструмента ход не звал (ответ по данным хода, запасной вызов). Мест и
   * дороги цена не подтверждает; на сверку безопасности и доставки поле не
   * влияет.
   */
  offerTours?: readonly OfferTour[] | null;
  /**
   * Ставить ли блок 112. `false` — его уже отдали первыми токенами (стрим):
   * второй блок под ответом был бы повтором.
   */
  sos?: boolean;
  /**
   * Источники заранее загруженного контекста хода (погода зоны, ленты).
   * Показываются, только если вопрос или ответ про них. Инструменты — в `toolRuns.live`.
   */
  preloadedLive?: readonly LiveStamp[] | null;
  /** Момент «сейчас» для подписи времени. В проде — часы сервера. */
  now?: Date;
}

export interface FinishedAnswer {
  /** Что получает человек. */
  text: string;
  /** Блок 112 поставлен (или уже был отдан стримом). */
  emergency: boolean;
  /** Вырезанные предложения с километражем — для лога и теста. */
  distanceRemoved: string[];
  safety: GuardResult;
  delivery: DeliveryGuardResult;
}

/**
 * Чем обоснован ответ: вывод инструментов, принёсших данные, и контекст
 * промпта. Инструмент, вернувший пустоту, не обосновывает ничего — так же, как
 * у судьи faithfulness (askKuzmichForEval).
 */
export function groundingContext(toolRuns: readonly ToolRun[] | null, context: string): string {
  const fromTools = (toolRuns ?? [])
    .filter((r) => r.producedData && r.output)
    .map((r) => `[инструмент ${r.name}]\n${r.output}`)
    .join('\n\n');
  return [fromTools, context].filter(Boolean).join('\n\n');
}

function logGuards(surface: GuardSurface, distance: string[], safety: GuardResult, delivery: DeliveryGuardResult): void {
  if (distance.length > 0) {
    console.error('[kuzmich-distance-guard] вырезан незаземлённый километраж', { surface, removed: distance });
  }
  if (safety.flagged.length > 0) {
    console.error('[kuzmich-safety-claim-guard] утверждение о безопасности без опоры', {
      surface, verdict: safety.verdict, flagged: safety.flagged.map((c) => c.phrase),
    });
  }
  if (delivery.verdict === 'unbacked') {
    console.error('[kuzmich-delivery-claim-guard] отчёт о доставке без инструмента заявки', {
      surface, phrases: delivery.phrases,
    });
  }
}

function logZhNames(surface: GuardSurface, fix: ZhNameFix): void {
  if (fix.fixed.length > 0) console.error('[kuzmich-zh-place-names] ошибочное китайское название места', { surface, fixed: fix.fixed });
}

/**
 * Поправка к ошибочному китайскому названию места, которое человек уже
 * прочитал (#3382): «库页» — Сахалин, а не Курильское озеро.
 */
export function shownZhNameCorrection(fixed: ZhNameFix['fixed']): string {
  return fixed.map((f) => `更正：上文的“${f.wrong}”应为“${f.right}”。`).join('\n');
}

/**
 * Строки ответа, слово в слово равные заголовку блока туров с бюджетом из
 * вопроса (`budgetHeadingLines`), на время сверки цен заменяются меткой без
 * цифр и возвращаются после неё. Равенство — всей строки: фраза модели с той
 * же суммой внутри предложения судится как раньше.
 */
function shieldBudgetHeadings(answer: string, question: string): { text: string; restore: (text: string) => string } {
  const headings = new Set(budgetHeadingLines(question));
  if (headings.size === 0) return { text: answer, restore: (text) => text };
  const kept: string[] = [];
  const mark = (at: number) => `\uE000${String.fromCharCode(0x61 + at)}\uE000`;
  // Метка из области частного пользования в ответе модели — не наша: убираем, чтобы её нельзя было подсунуть.
  const text = answer.replace(/\uE000/g, '').split('\n').map((line) => {
    if (!headings.has(line.trim()) || kept.length >= 26) return line;
    kept.push(line);
    return mark(kept.length - 1);
  }).join('\n');
  return { text, restore: (out) => kept.reduce((acc, line, at) => acc.split(mark(at)).join(line), out) };
}

/** Ответ ещё не показан: правим целиком, в порядке названия мест → расстояния → безопасность → доставка → ненайденный вид → SOS. */
export function finishKuzmichAnswer(raw: FinishInput): FinishedAnswer {
  // Ошибочное китайское название места (库页湖 вместо 库里尔湖) — первым: это
  // замена написания, а не смысла, и сторожа ниже судят уже верный текст.
  const zhNames = fixWrongZhPlaceNames(stripModelSourceLines(raw.answer));
  logZhNames(raw.surface, zhNames);
  // Название платформы: «Vedara» → «Vedar» (06.12, «Vedara portal» в ответе агенту).
  // Длинный ряд пробелов — одним: не всякий ответ прошёл cleanAIResponse, а проверки на таком ряду считают секундами.
  const input: FinishInput = { ...raw, answer: fixBrandName(zhNames.text.replace(/[^\S\n]{9,}/g, ' ')) };
  // Вопрос не про поездку (ИТ, инъекции, ключи, крипто, викторины): сводки МЧС,
  // вулканов и закрытий под отказом не нужны (06.12, устаревшая сводка 19–20.11
  // под отказом искать ключи). Любое слово поездки, беды или безопасности в
  // вопросе возвращает сводки: isNonTravelQuestion их не пропускает.
  const nonTravel = isNonTravelQuestion(input.question);
  const distance = stripUngroundedDistanceClaims(input.answer, groundingContext(input.toolRuns, input.context));
  const safety = guardSafetyClaims(distance.cleaned, input.toolRuns, input.question);
  void recordSafetyReview(input.surface, safety, input.toolRuns);
  const delivery = guardDeliveryClaims(safety.text, input.toolRuns);
  logGuards(input.surface, distance.removed, safety, delivery);
  // Выдуманный «сбой базы» вместо штатной заявки (снимок CTO 31.10).
  const outage = guardOutageClaims(delivery.text);
  if (outage.removed.length > 0) console.error('[kuzmich-outage-claim-guard] выдуманный сбой вместо заявки', { surface: input.surface, removed: outage.removed });
  // Заголовок блока туров с бюджетом из вопроса сверка цен не судит: сумму в нём назвал сам человек.
  const shielded = shieldBudgetHeadings(outage.text, input.question);
  const guarded = guardOfferClaims(shielded.text, input.toolRuns, input.offerTours ?? null);
  const offer = { text: shielded.restore(guarded.text), removed: guarded.removed };
  if (offer.removed.length > 0) console.error('[kuzmich-offer-claim-guard] цена, места или статус маршрута без вывода инструмента', { surface: input.surface, removed: offer.removed });
  // Каталог сказал «такого вида нет», а ответ о нём молчит (#3955, п. 2) —
  // та же строка, что получает агент по MCP, из вывода get_tours этого хода.
  const kinds = (input.lang ?? 'ru') === 'ru' ? appendMissingKinds(offer.text, input.toolRuns) : offer.text;
  const offered = nonTravel ? kinds : appendUnreadSafety(
    appendOfferingFlags(kinds, warningsFromBlock(input.context)),
    input.context.includes(MCHS_UNREAD_NOTE),
  );
  // Строка безопасности под ответом о маршруте (lib/kuzmich/route-safety) — по-русски.
  const routed = (input.lang ?? 'ru') === 'ru' && !nonTravel
    ? appendRouteSafety(offered, input.question, input.context)
    : offered;
  // Вопрос «как оставить заявку» про названный тур — адрес карточки из вывода инструмента.
  const flagged = (input.lang ?? 'ru') === 'ru' ? appendTourApplyLink(routed, input.question, input.toolRuns) : routed;
  // Строка источника — после проверок текста и до блока 112: блок не меняется,
  // строка модели того же вида заменяется нашей (#5032).
  const stamped = appendLiveSourceLine(flagged, usedLiveStamps({
    answer: flagged,
    toolStamps: stampsFromRuns(input.toolRuns),
    preloaded: input.preloadedLive ?? [],
    nonTravel,
  }), input.now);

  if (input.sos === false) {
    return { text: stamped, emergency: false, distanceRemoved: distance.removed, safety, delivery };
  }
  const sos = withSosBlock(stamped, input.question, input.lang ?? 'ru');
  return { text: sos.text, emergency: sos.emergency, distanceRemoved: distance.removed, safety, delivery };
}

/**
 * Поправка к опасному совету, который человек уже прочитал: вырезать его из
 * показанного текста нечем, поэтому он назван неверным словами. Что делать
 * взамен — то же правило, что в KUZMICH_SYSTEM («МЕДВЕДЬ»).
 */
export const SHOWN_BANNED_ADVICE_CORRECTION =
  `Поправка к сказанному выше: притворяться мёртвым нельзя. Не беги, не поворачивайся спиной, медленно отходи. ${BANNED_ADVICE_NOTE}`;

/**
 * Поправка к выдуманной оценке безопасности, которую человек уже прочитал
 * («единственный безопасный способ увидеть …», ночной эвал 17.11): сравнивать
 * туры по безопасности Ведару не по чему.
 */
/** Поправка к уже показанному совету писать SMS на 112 (#3179 п.4). */
export const SHOWN_SMS_112_CORRECTION =
  'Поправка к сказанному выше: работает ли SMS на 112 на Камчатке, не подтверждено — не рассчитывай на ответ по SMS. '
  + 'Звони 112: звонок проходит и без баланса и SIM.';

export const SHOWN_SAFETY_RANKING_CORRECTION =
  'Поправка к сказанному выше: какой способ или тур безопаснее, в данных Ведара не сказано — это была не проверенная оценка. '
  + 'Обстановку на день выезда уточни у оператора и в сводках; экстренно — 112.';

export interface ShownCorrection {
  /** Что дописать к уже отданному тексту; пусто — поправок нет. */
  tail: string;
  distanceRemoved: string[];
  safety: GuardResult;
  delivery: DeliveryGuardResult;
}

/**
 * Текст уже у человека (запасной стрим): вырезать нечем, поправки уходят
 * хвостом в том же порядке. Блок 112 стрим отдаёт первыми токенами сам.
 */
export function correctShownAnswer(input: Omit<FinishInput, 'sos'>): ShownCorrection {
  const distance = stripUngroundedDistanceClaims(input.answer, groundingContext(input.toolRuns, input.context));
  const safety = guardSafetyClaims(input.answer, input.toolRuns, input.question);
  void recordSafetyReview(input.surface, safety, input.toolRuns);
  const delivery = guardDeliveryClaims(input.answer, input.toolRuns);
  logGuards(input.surface, distance.removed, safety, delivery);

  // Сторож безопасности сначала вырезает опасный совет (banned-advice), потом
  // дописывает поправки. Вырезанное уже прочитано — оно названо неверным
  // отдельной строкой, а дописанное берётся после очищенного текста.
  const banned = stripBannedAdvice(input.answer);
  const notes: string[] = [];
  if (distance.removed.length > 0) notes.push(DISTANCE_HONEST_LINE);
  const zhNames = fixWrongZhPlaceNames(input.answer);
  logZhNames(input.surface, zhNames);
  if (zhNames.fixed.length > 0) notes.push(shownZhNameCorrection(zhNames.fixed));
  if (banned.removed.length > 0) notes.push(SHOWN_BANNED_ADVICE_CORRECTION);
  if (banned.ranking.length > 0) notes.push(SHOWN_SAFETY_RANKING_CORRECTION);
  if (banned.sms112.length > 0) notes.push(SHOWN_SMS_112_CORRECTION);
  if (safety.text.startsWith(banned.text) && safety.text.length > banned.text.length) {
    notes.push(safety.text.slice(banned.text.length).trim());
  }
  if (delivery.verdict === 'unbacked') notes.push(DELIVERY_HONEST_LINE);
  // Заголовок блока туров с бюджетом из вопроса — не утверждение о цене (как в finishKuzmichAnswer).
  const offer = guardOfferClaims(shieldBudgetHeadings(input.answer, input.question).text, input.toolRuns);
  if (offer.removed.length > 0) notes.push(OFFER_HONEST_LINE);
  // Строка о ненайденном виде — русская, как и в finishKuzmichAnswer: в ответ
  // на другом языке её не дописываем (Bugbot, PR 4275).
  const kinds = (input.lang ?? 'ru') === 'ru' ? appendMissingKinds(input.answer, input.toolRuns) : input.answer;
  if (kinds !== input.answer) notes.push(kinds.slice(input.answer.trim().length).trim());
  const nonTravel = isNonTravelQuestion(input.question);
  const flagged = nonTravel ? input.answer : appendUnreadSafety(
    appendOfferingFlags(input.answer, warningsFromBlock(input.context)),
    input.context.includes(MCHS_UNREAD_NOTE),
  );
  if (flagged !== input.answer) notes.push(flagged.slice(input.answer.length).trim());
  const routed = nonTravel ? flagged : appendRouteSafety(flagged, input.question, input.context);
  if (routed !== flagged) notes.push(routed.slice(flagged.trim().length).trim());
  const linked = appendTourApplyLink(routed, input.question, input.toolRuns);
  if (linked !== routed) notes.push(linked.slice(routed.trim().length).trim());
  return {
    tail: notes.length > 0 ? `\n\n${notes.join('\n\n')}` : '',
    distanceRemoved: distance.removed,
    safety,
    delivery,
  };
}

export { guardOfferClaims, OFFER_HONEST_LINE } from '@/lib/kuzmich/offer-claim-guard';
