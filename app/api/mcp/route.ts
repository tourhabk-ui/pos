/**
 * MCP Server (Streamable HTTP) — внешний протокольный вход в мозг Кузьмича.
 * Протокол: JSON-RPC 2.0 (MCP spec). URL: https://vedarai.ru/api/mcp
 *
 * Один мозг — два протокола: инструменты НЕ дублируются здесь своим SQL,
 * а делегируются реестру Кузьмича (lib/kuzmich/tool-schemas.ts + executor в
 * core.ts). До этого сервер держал параллельный набор из 4 инструментов
 * со своим SQL по legacy-VIEW и отставал от Кузьмича: внешний агент видел
 * платформу беднее и иначе, чем турист в чате.
 *
 * Подмножество почти read-only и анонимное: наружу НЕ отдаём инструменты,
 * которые жгут внешние квоты (search_kamchatka — платный веб-поиск,
 * search_taaft — внешний каталог с трекингом использования). Ничего, что
 * требует личности пользователя, здесь нет by construction — у Кузьмича
 * такие поверхности живут вне tool-реестра.
 *
 * Заявок шесть (шестая — create_trip_request, поездка целиком теми же
 * исполнителями); у всех — test: true, пробный прогон без записи
 * (lib/mcp/test-run, 08.11). Пять исполнителей: create_lead (заявка на подбор тура), create_booking_request
 * (заявка на бронь тура на дату), request_charter (заявка на вахтовку целой
 * машиной у перевозчика «под заказ») и create_car_rental_request (заявка
 * прокатчику): не бронь и не оплата, идут в общий createLead() со скорингом и
 * дедупом; create_stay_request (заявка хозяину жилья на даты) — тем же путём,
 * что форма на карточке объекта (lib/stay/stay-request-service). У всех
 * — необязательный notify_url: подписка на уведомление об изменении
 * заявки (lib/mcp/request-notify, 29.10). Бронирование анонимному внешнему
 * агенту не отдаём сознательно. Единственное исключение по форме — тур без
 * расписания: вместо ложного «нет мест» уходит запрос мест оператору
 * (lib/seat-requests). Бронь и там заводит не агент, а оператор своим
 * нажатием «Есть места» в мессенджере.
 */

import { isPublicTourOutput, withPublicTourOutput } from '@/lib/mcp/public-tour-output';
import { localizeToolArgs, toolLangNote } from '@/lib/mcp/query-lang';
import { zhPlaceNamesNote } from '@/lib/zh/place-names';
import { wantsYuan, withYuan } from '@/lib/mcp/yuan-hint';
import { loadCnyRate } from '@/lib/currency/cbr-rate';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ONE_LINE, oneLine } from '@/lib/security/one-line';
import { validateToolArgs } from '@/lib/kuzmich/tool-schemas';
import { PUBLIC_MCP_TOOLS, CALLABLE_MCP_TOOL_NAMES, WRITE_TOOL_NAMES, KEY_ARG_TOOL_NAMES, CREATE_LEAD_TOOL, BOOKING_REQUEST_TOOL, REQUEST_CHARTER_TOOL, STAY_REQUEST_TOOL, CAR_RENTAL_REQUEST_TOOL, TRIP_REQUEST_TOOL, MCP_SERVER_INFO, MCP_READ_PER_MINUTE } from '@/lib/mcp/public-tools';
import { SERVER_INSTRUCTIONS } from '@/lib/mcp/server-instructions';
import { requestConfirmNote, operatorReachLine, type OperatorReach } from '@/lib/mcp/request-confirm-note';
import { reachForPartner } from '@/lib/partners/reach';
import { negotiateProtocolVersion, isSupportedProtocolVersion, isModernProtocolVersion, SUPPORTED_PROTOCOL_VERSIONS, LEGACY_PROTOCOL_VERSIONS } from '@/lib/mcp/protocol-version';
import { hasModernMeta, checkModernRequest, META_SERVER_INFO } from '@/lib/mcp/modern-request';
import { SEND_ELICITATION_TOOLS, answerSendRetry, clientTakesUrlElicitation, sendInputRequired } from '@/lib/mcp/send-elicitation';
import { classifyMessage, jsonrpcSuccess, jsonrpcError, McpUserError, MCP_INTERNAL_ERROR_TEXT, type JsonRpcId } from '@/lib/mcp/jsonrpc';
import { MAX_BODY_BYTES, readBodyLimited } from '@/lib/mcp/read-body';
import { executeKuzmichTool } from '@/lib/kuzmich/core';
import { wrapToolOutput } from '@/lib/kuzmich/tool-loop';
import { TOOL_EXECUTION_FAILED } from '@/lib/kuzmich/tool-failure';
import { logText } from '@/lib/log/log-text';
import { createLead, createLeadDetailed, findRecentLeadByCommentPrefix } from '@/lib/leads/create';
import { notifyPartnerNewLeadPersonally } from '@/lib/notifications/lead-notify';
import { recordPartnerDelivery } from '@/lib/leads/delivery-outcome';
import { isVehicleOrder } from '@/lib/leads/vehicle-order';
import { planFromDraft, planSourceFields, planAttachNote, planPeople, planWindowNote, type PlanAttach } from '@/lib/leads/plan-from-draft';
import { computeQuickScore, LOW_QUALITY_SCORE } from '@/lib/leads/scoring';
import { checkMcpWrite, releaseWriteSlot, CLIENT_WINDOW_MINUTES, CLIENT_MAX_PER_WINDOW, NO_CONSENT_MESSAGE } from '@/lib/mcp/write-guard';
import { buildConsentRecord, type ChatConsentFrom, type PdConsentPurpose } from '@/lib/legal/pd-consent';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { isSelfMcpCaller } from '@/lib/analytics/self-visit';
import { primaryArg, classifyExecutionError } from '@/lib/mcp/call-reason';
import { normalizeToolHeadcount } from '@/lib/agent/headcount';
import { runTripRequest, type TripManagerPart } from '@/lib/agent/trip-request';
import { TRIP_MANAGER_LEAD_KIND } from '@/lib/leads/followup-scope';
import { oneLineArgs, readToolArguments, argsRefusal, unreadableArgsNote, type ArgumentsShape, type ReadArguments } from '@/lib/mcp/tool-arguments';
import { legacyRequestKind, resolveToolAliasDetailed, unknownToolResponse, type ToolAliasKind } from '@/lib/mcp/unknown-tool';
import { normalizePhone, implausiblePhone } from '@/lib/mcp/normalize-phone';
import {
  CONSENT_ALSO_NOTE, REQUEST_NOT_CREATED, argsRefusalEn, consentProblem, inputRefusalText, phoneProblem, problemsFromIssues,
  unknownFields, type InputProblem, type PhoneCase, type SchemaIssue,
} from '@/lib/mcp/input-refusal';
import { issueTestKey, testRunText, writeStructured, type IssuedWrite, type WriteError } from '@/lib/mcp/test-run';
import type { TourPlaceEntry } from '@/lib/mcp/place-status-schema';
import { loadTourGroupFacts, groupOverSeats, groupOverSeatsLine, publicGroupOverSeats, publicGroupOverSeatsLine, type GroupOverSeats } from '@/lib/mcp/booking-capacity';
import { SLOTS_ORIGIN_PLATFORM, VEDAR_SEATS_AGENT_NOTE, VEDAR_SEATS_LEAD_NOTE, VEDAR_SEATS_REQUEST_TEXT, VEDAR_SEATS_TAG } from '@/lib/tours/seats-origin';
import { PLATFORM_CLOSED_LEAD_NOTE, otherCompaniesInTime, otherCompaniesNote, platformClosedAccepted, platformClosedTrial } from '@/lib/mcp/booking-closed-date';
import { isClosedByPlatform } from '@/lib/tours/date-closure';
import { tourRequestPrefix } from '@/lib/requests/tour-date-question';
import { loadTourPlaceStatus, tourPlaceRequestNote, TOUR_PLACE_NOT_READ_NOTE } from '@/lib/safety/tour-place-status';
import type { RequestKind, ConsentPurpose } from '@/lib/mcp/request-status-schema';
import { logMcpToolCall, logRateLimited, logMcpClient } from '@/lib/mcp/call-log';
import { rateRefusal, type LimitKind, type RateRefusal } from '@/lib/mcp/rate-refusal';
import { NOTHING_FOUND, type SourceNote } from '@/lib/mcp/source-note';
import { nothingFound } from '@/lib/mcp/nothing-found';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import type { WrongToolErrorCode } from '@/lib/mcp/census-wrong-tool';
import type { PublicToolOutcome } from '@/lib/mcp/tool-outcome';
import { withAnswerText } from '@/lib/mcp/answer-text';
import { CONNECTOR_TOOL_NAMES, runConnectorTool } from '@/lib/mcp/connector-tools';
import { REQUEST_STATUS_TOOL_NAME, runRequestStatusTool, requestStatusPageUrl, HUMAN_CONSENT_SOURCE } from '@/lib/mcp/request-status';
import { CHANGE_REQUEST_TOOL_NAME, runChangeRequestTool } from '@/lib/mcp/change-request';
import { issueKeyWithNotify, type SubscribeOutcome } from '@/lib/mcp/request-notify';
import { notifyUrlField } from '@/lib/mcp/request-notify-schema';
import { randomUUID } from 'node:crypto';
import { issueMcpHandoff } from '@/lib/mcp/handoff';
import { SEAT_REQUEST_FAILURE, kamchatkaToday, isRealDate, seatRequestPaymentNote } from '@/lib/seat-requests/core';
import { createSeatRequest, statusUrl, tourKeepsSchedule } from '@/lib/seat-requests/service';
import { requestWindow, dateInWindow, outOfSeasonText } from '@/lib/tours/request-window';
import { checkBookingPark } from '@/lib/mcp/booking-park-note';
import {
  loadTourRisks, tourRiskNote, TOUR_RISK_UNREAD_NOTE, type RiskGate, type TourRisk,
} from '@/lib/mcp/tour-risk';
import {
  BAD_IDEMPOTENCY_KEY_TEXT, IDEMPOTENCY_ARG, IDEMPOTENCY_KEY_REUSED_TEXT, IDEMPOTENT_REPEAT_NOTE,
  idempotencyMark, idempotentSettledText, readIdempotencyKey, requestIdentity, type RequestIdentity,
} from '@/lib/mcp/idempotency';
import { currentLeadEntry, leadEntryOf, withLeadEntry } from '@/lib/leads/entry-context';
import { leadOrigin } from '@/lib/leads/origin';
import { checkStayDates, submitStayRequest, resolveStayForRequest } from '@/lib/stay/stay-request-service';
import { busyWithin, guestBusyText } from '@/lib/stay/busy-dates';
import { loadCharterCarriers } from '@/lib/transfers/charter';
import { charterAcceptedText, pickCarrier, planCharterRequest } from '@/lib/transfers/charter-request';
import { buildCharterLead, checkCharterDates, saveCharterLeadDetailed } from '@/lib/transfers/charter-request-service';
import { loadRentalCompanies } from '@/lib/rental/rental';
import { rentalPagePath, type RentalCompany, type RentalOffer } from '@/lib/rental/rental-format';
import { rentalDays } from '@/lib/rental/rental-request';
import { askHumanToSend, draftText } from '@/lib/mcp/human-confirmation';
import { SEAT_REQUEST_DUPLICATE_TEXT } from '@/lib/agent/request-outcome';
import { createKeyedPendingRequest, createPendingRequest, confirmPageUrl, draftHash, draftId, readKeyedPending, PENDING_REQUEST_TTL_MIN, type ConsentProof, type NewPendingRequest } from '@/lib/mcp/pending-request';
import { buildRentalLead, checkRentalDates, saveRentalLeadDetailed } from '@/lib/rental/rental-request-service';
import { matchOffers } from '@/lib/kuzmich/car-rental-search';
import { recordSourceEventQuietly } from '@/lib/crm/events';
import { getPublicBaseUrl } from '@/lib/config';
// Handoff-цели инструментов (v2, задача #60) — lib/mcp/handoff-targets.ts:
// пути строит только серверный код по белому списку, сущности резолвятся
// теми же функциями, какими их находят сами инструменты.
import { handoffTargetForTool } from '@/lib/mcp/handoff-targets';
import { handleSkillMethod, serverCapabilities } from '@/lib/mcp/skills/registry';
import { issueLeadContactVerify } from '@/lib/leads/contact-verify-service';
import { contactVerifyForEntry, leadVerifyAgentLine } from '@/lib/leads/contact-verify';

export const dynamic = 'force-dynamic';

// ── Rate-limit по IP (Эволюция 3.0, п.4) ─────────────────────
// Вход анонимный, поэтому лимит — единственный тормоз для абьюза. Чтение
// щедрое (агент в диалоге дёргает несколько инструментов подряд), запись
// жёсткая: заявки создают работу живому менеджеру.
const readLimiter = createRateLimiter({ windowMs: 60_000, max: MCP_READ_PER_MINUTE });
// Запись «кто подключился» (mcp_clients) при рукопожатии — под своим счётчиком
// (#4721). До 27.12 она тратила лимит чтения, и клиент, который здоровается
// перед каждым вызовом, получал отказ на 16-м вызове вместо 31-го. Сверх этого
// предела рукопожатие отвечает как обычно, но в базу не пишет.
const CLIENT_NOTES_PER_MINUTE = 60;
const clientNoteLimiter = createRateLimiter({ windowMs: 60_000, max: CLIENT_NOTES_PER_MINUTE });
// Окно — то же, что у стража в базе (lib/mcp/write-guard, решение владельца
// 01.10: 5 заявок в час); этот счётчик — первый, дешёвый рубеж до базы.
const writeLimiter = createRateLimiter({ windowMs: CLIENT_WINDOW_MINUTES * 60_000, max: CLIENT_MAX_PER_WINDOW });
// Черновик заявки агента (#3399, п. 4) ничего не пишет адресату, но кладёт
// строку с именем и телефоном в отложенные (lib/mcp/pending-request): свой
// лимит в час, щедрее записи — человек может передумать и пересобрать
// заявку, — но не чтения в минуту (ревью безопасности #3418).
const DRAFTS_PER_HOUR = 30;
const draftLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: DRAFTS_PER_HOUR });
/** Отказ по выбранному пределу: сколько ждать, знает сам счётчик (#4722). */
function limitRefusal(kind: LimitKind, ip: string, tool: string): RateRefusal {
  const [limiter, key, limit] = kind === 'read'
    ? [readLimiter, `r:${ip}`, MCP_READ_PER_MINUTE] as const
    : kind === 'draft' ? [draftLimiter, `d:${ip}`, DRAFTS_PER_HOUR] as const : [writeLimiter, `w:${ip}`, CLIENT_MAX_PER_WINDOW] as const;
  return rateRefusal({ kind, limit, resetAt: limiter.getStatus(key, limit).resetAt, tool });
}
// Какие инструменты пишущие, знает аннотация (`readOnlyHint: false`) — один
// источник и для лимита, и для подсказки хосту. Свой список здесь разошёлся бы.
const WRITE_TOOLS = WRITE_TOOL_NAMES;
const CONFIRM_UNAVAILABLE_TEXT = 'Заявку не удалось передать на подтверждение человеку — она не создана. Повторите через несколько минут.';
// Инструменты, где согласие нужно с первого вызова: все шесть заявок. Прокат
// до 17.11 шёл кодом подтверждения, и `consent: false` был у него черновиком.
const CONSENT_UPFRONT_TOOLS = WRITE_TOOL_NAMES;

// IP — из заголовка, который ставит прокси (x-real-ip), а не из первого
// элемента X-Forwarded-For: тот пишет сам клиент. От этого адреса зависят
// лимит записи (5 заявок в час — первый тормоз спама) и запись
// согласия на ПД, где адрес — часть доказательства. Скрипт, меняющий XFF
// с каждым запросом, обходил лимит и подделывал адрес в согласии (сверка
// MCP 29.09; тот же приём, что у запросов мест, lib/rate-limit.ts).
function clientIp(request: NextRequest): string {
  return getTrustedClientIp(request.headers);
}

// Определения инструментов и список наружу — в lib/mcp/public-tools.ts:
// тот же список нужен манифесту /.well-known/mcp.json, а два списка
// разошлись бы в первый же день. Здесь остаётся только исполнение.

/**
 * Что известно о вызывающем на момент записи. Нужен обеим заявочным
 * функциям: решение о допуске считается по адресу и агенту, а согласие
 * записывается вместе с адресом — время без адреса и версии текста не
 * доказательство (см. lib/legal/pd-consent).
 */
interface McpCallContext {
  ip: string;
  userAgent: string;
  /** Метка владельца в адресе коннектора: свой лид, вне счёта спроса (1145). */
  self: boolean;
  /**
   * Согласие дано человеком в чате Кузьмича, а не заявлено агентом (06.11):
   * канал и адрес для записи согласия. `ip` выше остаётся ключом лимита.
   */
  consentFrom?: ChatConsentFrom;
  /** Пробный прогон (`test: true`, 08.11): проверки — как у заявки, запись и доставка не вызываются (lib/mcp/test-run). */
  test?: boolean;
  /** Заявки, выданные вызовом, — structuredContent пишущего инструмента (lib/mcp/test-run). */
  issued?: IssuedWrite[];
  /** Главное место тура и его статус у заявок на тур — поле place_status итога (08.11). */
  places?: TourPlaceEntry[];
  /** structuredContent читающего инструмента (статус мест у get_guardian_context, 08.11). */
  structured?: Record<string, unknown>;
  /** Источник инструмента не ответил — код для журнала (lib/mcp/source-note). */
  sourceNote?: SourceNote;
  /** Заявка на группу сверх мест — запросом оператору (lib/mcp/booking-capacity, 08.11). */
  group?: GroupOverSeats;
  /**
   * Первый шаг заявки внешнего агента (#3399, п. 4, lib/mcp/human-confirmation):
   * проверки — как у заявки, вместо записи — черновик для человека.
   */
  draft?: boolean;
  /** Исполнитель дошёл до записи, то есть черновик есть — заявка откладывается до человека. */
  draftReached?: boolean;
  /**
   * Кому уйдут ПД по черновику — тем же проходом исполнителя, что запишет
   * заявку (ревью #3418): страница показывает ровно те тексты согласия,
   * которые запишутся, а не догадку по аргументам.
   */
  draftPurposes?: PdConsentPurpose[];
  /** Заявку отправил человек на /confirm: согласие — его, с адресом страницы. */
  sentByHuman?: { ip: string | null; proof?: ConsentProof; risk?: RiskGate };
  /** Отказ пишущего инструмента «нужен другой инструмент» (#4292) — для переписи. */
  wrongToolCode?: WrongToolErrorCode;
  /** Почему заявки нет — кодом для агента (structuredContent.error, #4466). */
  notCreated?: WriteError;
  /**
   * Поездка не собрана по входу — не названа ни одна часть или её дата: в
   * журнал это идёт отказом. До 25.12 такой вызов записывался «выполнено»,
   * хотя заявки не было и быть не могло.
   */
  journalRefusal?: string;
  /**
   * В каком виде пришли аргументы (lib/mcp/tool-arguments). Массив, число и
   * строка не с JSON читаются как пустой объект — отказ заявки обязан
   * отличить это от вызова без аргументов и в тексте, и в журнале.
   */
  argsShape?: ArgumentsShape;
  /**
   * Метка idempotency_key у отправки человеком (#4466): заявки с разными
   * ключами — разные, даже с одними данными, поэтому склейка по телефону и
   * тексту к ним не применяется. Повтор по одному ключу до записи не доходит:
   * его останавливает черновик, который забирается один раз.
   */
  requestMark?: string;
  /** Записи этого вызова: допущено, сохранено, точно не сохранено (writtenOutcome). */
  writes?: { admitted: number; saved: number; dropped: number };
}

/** Место записи говорит, чем кончилась: строка есть или её точно нет. */
function noteWrite(ctx: McpCallContext, saved: boolean): void {
  if (!ctx.writes) return;
  if (saved) ctx.writes.saved += 1;
  else ctx.writes.dropped += 1;
}

/**
 * Записана ли заявка — для повтора по idempotency_key. Допуск без исхода —
 * запись начата и оборвалась: «не знаем», а не «не записана» (§4.0). У поездки
 * хватает одной записанной части.
 */
function writtenOutcome(ctx: McpCallContext): boolean | null {
  const w = ctx.writes;
  if (!w) return null;
  if (w.saved > 0) return true;
  return w.admitted > w.dropped ? null : false;
}

/** Заявка не создана: текст — агенту и человеку, код — полем ответа. */
function notCreated(ctx: McpCallContext, code: string, text: string): string {
  ctx.notCreated ??= writeError(code, text);
  return text;
}

const writeError = (code: string, text: string): WriteError => ({ code, message: text.split('\n')[0]!.slice(0, 300) });

/**
 * Статус главного места тура для заявки (ревью MCP 08.11): закрытое, красное
 * или жёлтое место называется строкой ответа, а полем place_status — любое.
 * Заявку статус не останавливает: он на сегодня, а тур — на свою дату.
 * Отказ чтения — словами, не молчанием (§4.0).
 */
async function tourPlaceForRequest(ctx: McpCallContext, tool: string, tourId: number): Promise<string> {
  try {
    const place = await loadTourPlaceStatus(tourId);
    ctx.places?.push({ tool, tour_id: tourId, read: place ? 'ok' : 'no_place', place });
    return tourPlaceRequestNote(place);
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[mcp] статус места тура не прочитан:', typeof code === 'string' ? code : '', logText(err instanceof Error ? err.message : err, 200));
    ctx.places?.push({ tool, tour_id: tourId, read: 'failed', place: null });
    return TOUR_PLACE_NOT_READ_NOTE;
  }
}

/** Что не так с телефоном; null — номер годен. */
function phoneCase(raw: string): PhoneCase | null {
  const phone = normalizePhone(raw);
  if (!phone) return 'bad';
  return implausiblePhone(phone) ? 'implausible' : null;
}

/**
 * Телефон заявки: формат и правдоподобие (ревью MCP 08.11: +70000000000 ушёл
 * менеджеру). Отказ называет всё разом (13.11): если при негодном номере нет
 * ещё и согласия, агент слышит про оба — иначе он исправит номер и получит
 * второй отказ. `consent` — как прислано.
 */
function phoneOrRefuse(raw: string, consent?: unknown): string {
  const kind = phoneCase(raw);
  if (kind) {
    const problems: InputProblem[] = [phoneProblem(kind)];
    if (consent === false) problems.push(consentProblem('refused'));
    const text = inputRefusalText(problems);
    if (kind === 'bad') throw new McpUserError(text, 'bad_phone');
    throw new McpUserError(text, 'implausible_phone');
  }
  return normalizePhone(raw) as string;
}

/**
 * Отказ по входу — все неверные поля разом, с именами, на двух языках (13.11,
 * lib/mcp/input-refusal). До этого дня агент получал первую ошибку схемы без
 * имени поля («Invalid input: expected string, received undefined») и чинил
 * запрос вслепую, по одному полю за вызов.
 *
 * Кроме ошибок схемы сюда входят телефон и согласие, которые схема не судит:
 * негодный номер и `consent: false` видны уже по сырому запросу.
 */
function refuseInput(
  schema: { shape: Record<string, unknown> },
  rawArgs: Record<string, unknown>,
  issues: ReadonlyArray<SchemaIssue>,
  shape?: ArgumentsShape,
): never {
  const problems = problemsFromIssues(issues, rawArgs);
  const has = (field: string) => problems.some((x) => x.field === field);
  if (!has('phone') && typeof rawArgs.phone === 'string') {
    const kind = phoneCase(rawArgs.phone);
    if (kind) problems.push(phoneProblem(kind));
  }
  if (!has('consent') && rawArgs.consent === false) problems.push(consentProblem('refused'));
  // Лишние поля называются рядом с пропавшим обязательным: скорее всего это
  // оно же под другим именем (tour_id вместо tour).
  const missing = issues.some((x) => x.code === 'invalid_type' && rawArgs[String(x.path[0] ?? '')] === undefined);
  const unknown = missing ? unknownFields(rawArgs, Object.keys(schema.shape)) : [];
  // Вызов без единого аргумента — код «пусто», как у читающих инструментов
  // (lib/mcp/tool-arguments). Выгрузка 19–25.12: сканеры каталогов зовут каждую
  // заявку пустой, а журнал писал «invalid_args:name», будто агент забыл имя.
  const blank = Object.keys(rawArgs).length === 0;
  const text = problems.length > 0 ? inputRefusalText(problems, unknown) : 'Некорректные данные заявки';
  // Аргументы пришли не объектом — это не «пусто»: агент что-то передал, и
  // ему надо сказать, что прочитать это нельзя (ревью #4620).
  const unreadable = shape ? unreadableArgsNote(shape) : null;
  if (unreadable) throw new McpUserError(`${unreadable} ${text}`, `invalid_args:${shape}`);
  throw new McpUserError(
    text,
    blank ? 'invalid_args:empty' : `invalid_args:${String(problems[0]?.field ?? '').slice(0, 20)}`,
  );
}

/** Ключ, выданный заявке, — в структурный итог вызова. */
function collectIssued(ctx: McpCallContext, tool: string): (r: { key: string | null; notify: SubscribeOutcome | null }) => void {
  return ({ key, notify }) => {
    ctx.issued?.push({
      tool,
      outcome: 'accepted',
      status_key: key,
      status_page: key ? requestStatusPageUrl(key) : null,
      notify: notify === null ? null
        : notify.ok ? { active: true, ref: notify.ref, signing_secret: notify.signingKey }
          : { active: false, reason: notify.reason },
    });
  };
}

/**
 * Проба останавливается здесь — перед допуском к записи, в каждом из
 * исполнителей (lib/mcp/test-run). Согласие требуется так же, как у
 * настоящей заявки; `would` — что ушло бы, без имени и телефона.
 */
function stopForTest(
  ctx: McpCallContext, tool: string, kind: RequestKind, purpose: ConsentPurpose,
  consent: boolean | undefined, would: string, recipient: string | null,
  // Чей текст согласия запишет допуск к записи этого исполнителя (admitWrite);
  // у заявки на подбор он свой — 'operators', ключ статуса при этом 'operator'.
  pdPurpose: PdConsentPurpose = purpose,
): string | null {
  if (!ctx.test) return null;
  // Черновик первого шага: согласия ещё нет — его даст человек, увидев черновик.
  if (ctx.draft) {
    ctx.draftReached = true;
    if (!ctx.draftPurposes) ctx.draftPurposes = [];
    if (!ctx.draftPurposes.includes(pdPurpose)) ctx.draftPurposes.push(pdPurpose);
    return draftText(would, recipient);
  }
  if (consent !== true) throw new McpUserError(NO_CONSENT_MESSAGE, 'no_consent');
  const key = issueTestKey(kind, purpose);
  ctx.issued?.push({ tool, outcome: 'test', status_key: key, status_page: null, notify: null });
  return testRunText(would, recipient, key);
}

/**
 * Допуск к записи — одна дверь на все заявочные инструменты.
 *
 * Возвращает готовую запись согласия и строку допуска, если пускать можно,
 * и бросает с человеческим объяснением, если нет. Бросок, а не тихий
 * возврат: заявка, не созданная молча, для агента неотличима от созданной.
 *
 * `subject` — предмет заявки (тур и дата, перевозчик и дата, прокатчик и
 * дата): повтор того же предмета не упирается в порог номера, а разные
 * предметы одного плана — разные заявки (аудит планировщика 07.11, M5).
 * Ключ тот же, по которому сохранение узнаёт повтор, — иначе сторож и
 * сохранение разошлись бы в том, что считать повтором.
 *
 * Не сохранилось после допуска — `releaseWriteSlot(admitted.slot)`: сбой
 * не сжигает суточный слот номера (M6).
 */
async function admitWrite(
  ctx: McpCallContext,
  tool: string,
  phone: string,
  consent: boolean | undefined,
  // Кому уходят ПД: оператору тура (по умолчанию) или владельцу жилья —
  // версия текста согласия должна называть настоящего получателя.
  purpose: PdConsentPurpose = 'operator',
  subject: string | null = null,
) {
  // Согласие даёт только человек — в чате Кузьмича или на /confirm. Вызов агента
  // сюда не доходит (черновик и проба останавливаются раньше); дошёл — заявки
  // под его словом нет (#5111).
  const human = ctx.consentFrom ?? (ctx.sentByHuman ? { ip: ctx.sentByHuman.ip, source: HUMAN_CONSENT_SOURCE } : null);
  if (!human) throw new McpUserError(NO_CONSENT_MESSAGE, 'no_consent');
  const verdict = await checkMcpWrite({
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    tool,
    phone,
    consent: consent === true,
    // С ключом агента предмет свой: заявка с новым idempotency_key — не повтор прежней (#4466).
    subject: subject !== null && ctx.requestMark ? `${subject}|k:${ctx.requestMark}` : subject,
    consentProof: ctx.sentByHuman?.proof ?? null,
  });
  // «Не смог проверить» здесь читается как отказ, и это решение вызывающего,
  // а не сторожа: анонимный приём ПД — не то место, где непроверенное
  // пропускают. Потери нет: счёт живёт в той же базе, что и лид.
  if (verdict.decision !== 'allow') {
    // Причина в журнале — своя у согласия (13.11): под общим write_guard отказ
    // «человек не согласился» был неотличим от «лимит заявок с адреса».
    if (verdict.decision === 'deny' && verdict.outcome === 'no_consent') throw new McpUserError(verdict.message, 'no_consent');
    throw new McpUserError(verdict.message, 'write_guard');
  }
  if (ctx.writes) ctx.writes.admitted += 1;
  return { consent: buildConsentRecord(true, human.ip, human.source, purpose), slot: verdict.attemptId };
}

/** Предмет заявки на тур: тур и дата — тот же ключ, что у повтора заявки. */
const bookingSubject = (tourId: number | string, date: string) => `${tourId}|${date}`;

/** Номер плана из make_trip_plan — одна форма у всех шести записей. */
const planIdField = z.string().trim().max(64, 'ID плана длиннее 64 символов').optional();

/**
 * Что сказать агенту о плане заявки (аудит планировщика 07.11, M7): план не
 * приложился; число людей взято из плана или расходится с ним; названные
 * даты выходят за даты плана. Дата, взятая из плана, внутри него по
 * построению — её не сверяют (`from`/`to` — только названные агентом).
 */
function planNotes(a: PlanAttach, peopleNote: string, from: string | null, to: string | null): string {
  const named = from ?? to;
  return planAttachNote(a) + peopleNote + (named ? planWindowNote(a, from ?? named, to) : '');
}

/** Строка о плане в комментарий партнёру: номер, даты и состав плана. */
function planCommentLine(a: PlanAttach): string {
  if (a.kind !== 'attached') return '';
  const f = a.facts;
  return `[План поездки ${a.planId}: ${f.arrivalDate} — ${f.departureDate}, ${f.people} чел.]`;
}

/**
 * Отказ «поля нет» отличается от отказа «согласия нет», и это намеренно.
 * Первый — про то, что клиент прислал запрос по старой схеме и должен
 * перечитать `tools/list`; второй — про то, что человек согласия не давал.
 * Одинаковый текст на два разных случая заставил бы агента чинить не то.
 */
const MISSING_CONSENT_FIELD =
  'В запросе нет поля consent. Схема инструмента требует его: спросите у человека согласие '
  + 'на обработку персональных данных (имя, телефон) и передайте consent: true.';

/**
 * Третий случай рядом с «поля нет» и «согласия нет»: поле есть, но не
 * логическое (строка «true»). До 29.09 он получал текст «поля нет», и агент
 * чинил не то (проверка MCP).
 */
const CONSENT_NOT_BOOLEAN = 'Поле consent должно быть логическим значением true или false, а не строкой.';

const consentField = z.boolean({
  error: (iss) => (iss.input === undefined ? MISSING_CONSENT_FIELD : CONSENT_NOT_BOOLEAN),
});

/**
 * Имя — одной строкой: в уведомлении менеджеру оно стоит прямо над
 * настоящим телефоном, и «Иван\nТел: +7999…» подделывал бы строку номера
 * (проверка MCP 29.09). Правило одно на все двери — lib/security/one-line.
 */
const personName = z.string().trim()
  .min(2, 'Имя короче 2 символов')
  .max(120, 'Имя длиннее 120 символов')
  .regex(ONE_LINE, 'Имя — одной строкой, без переводов строки и управляющих символов');

const createLeadArgsSchema = z.object({
  name: personName,
  phone: z.string().trim().min(5, 'Телефон обязателен — иначе менеджеру не с кем связаться').max(50, 'Телефон длиннее 50 символов'),
  comment: z.string().trim().min(10, 'Опишите запрос хотя бы в 10 символах').max(2000, 'Комментарий длиннее 2000 символов'),
  interest: z.string().trim().max(200, 'Интерес длиннее 200 символов').optional(),
  // Число людей (02.11): пишется в source_data, его видит get_request_status до брони.
  participants: z.coerce.number().int().min(1).max(30).optional().catch(undefined),
  // ID плана из make_trip_plan (#2304, шаг 2): заявка уходит с планом целиком.
  plan_id: z.string().trim().max(64, 'ID плана длиннее 64 символов').optional(),
  // Адрес приёмника уведомлений (29.10): неверный по форме — заявка не
  // создаётся, отказ называет поле (повторить заявку агент не сможет: 1 в
  // сутки на телефон). Проверка формы — до записи, DNS — при каждой отправке.
  notify_url: notifyUrlField,
  // Обязателен и здесь, а не только в JSON Schema инструмента. Два источника
  // правды путают ОСНОВАНИЕ отказа: агент, смотрящий схему, видит поле
  // обязательным, а парсер роута пропускал бы его отсутствие дальше — и
  // отказ «поля нет» становился неотличим от отказа «согласия нет».
  consent: consentField,
});

// ── create_booking_request (Эволюция 3.0, п.4) ───────────────
// Заявка на бронь конкретного тура на дату. НЕ бронь: реальную бронь создаёт
// оператор после звонка (никакого INSERT в operator_bookings отсюда — роут,
// пишущий брони, обязан жить по правилам комиссий §7, и это не наш случай).
// Занятость проверяется движком планера — тем же расчётом, что у гейта брони:
// нет мест → заявка не создаётся, агенту честно отдаются ближайшие даты.
const bookingRequestArgsSchema = z.object({
  tour: z.string().trim().min(1, 'Укажите тур: название или ID').max(200, 'Название тура длиннее 200 символов'),
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате YYYY-MM-DD'),
  // Сообщения по-русски (§4): без них zod отвечал «Too small: expected
  // number to be >=1» и «expected number, received NaN».
  participants: z.coerce.number({ error: 'Число участников — целое число, например 2' })
    .int('Число участников — целое число')
    .min(1, 'Участников не меньше одного')
    .max(30, 'Не больше 30 участников в одной заявке')
    .default(1),
  name: personName,
  phone: z.string().trim().min(5, 'Телефон обязателен — заявку подтверждают по нему').max(50, 'Телефон длиннее 50 символов'),
  comment: z.string().trim().max(2000, 'Комментарий длиннее 2000 символов').optional(),
  plan_id: z.string().trim().max(64, 'ID плана длиннее 64 символов').optional(),
  notify_url: notifyUrlField,
  // См. пояснение у createLeadArgsSchema: обязателен в обоих источниках.
  consent: consentField,
});

/**
 * Тур без расписания: вместо заявки менеджеру — запрос мест оператору в его
 * мессенджер (ответ одним нажатием, срок 2 часа). Согласие на ПД — тот же
 * допуск `admitWrite`, что у обеих заявок. Ответ агенту говорит, что запрос
 * ушёл и что это не бронь: бронь заводится только если оператор ответит
 * «Есть места», и ссылка на страницу статуса — единственное, что нужно
 * передать человеку.
 */
async function requestSeatsFromOperator(a: {
  ctx: McpCallContext; tourId: number; tourTitle: string; date: string; participants: number;
  name: string; phone: string; hasComment: boolean; consent: boolean | undefined; notifyUrl: string | undefined;
  /** Закрытие парка тура на эту дату — строкой (lib/mcp/booking-park-note), пусто — тревог нет. */
  parkNote: string;
}): Promise<string> {
  const trial = stopForTest(a.ctx, BOOKING_REQUEST_TOOL.name, 'seat_request', 'operator', a.consent,
    `запрос мест оператору в мессенджер: тур "${a.tourTitle}", ${a.date}, ${a.participants} чел. (расписания у тура в системе нет — места уточняет оператор).`,
    'оператору тура');
  // Проба говорит о парке и месте тура то же, что настоящий запрос.
  if (trial) return trial + a.parkNote;
  const admitted = await admitWrite(a.ctx, BOOKING_REQUEST_TOOL.name, a.phone, a.consent, 'operator', bookingSubject(a.tourId, a.date));
  const pd_consent = admitted.consent;
  if (!pd_consent) throw new McpUserError('Согласие на обработку персональных данных не получено — запрос не отправлен.', 'no_consent');
  const result = await createSeatRequest({
    tourId: a.tourId,
    date: a.date,
    participants: a.participants,
    touristName: a.name,
    touristPhone: a.phone,
    replyChannel: 'phone',
    pdConsent: pd_consent,
    source: 'mcp',
    isSelf: a.ctx.self,
  });
  noteWrite(a.ctx, result.ok);
  if (!result.ok) {
    // «Запрос уже отправлен» и «у вас уже есть подтверждённая бронь» — одним
    // текстом: второй говорил бы анониму, знающему номер, где его владелец
    // будет в этот день (проверка MCP 29.09).
    const reason = result.reason === 'already_confirmed' ? 'duplicate' : result.reason;
    // Запрос не создан — слот номера не сгорает (M6). Повтор — запрос есть.
    if (reason !== 'duplicate') await releaseWriteSlot(admitted.slot);
    // Сбой проверки или доставки — не деловой исход, а отказ: isError и
    // ok=false в журнале (до 29.09 журнал считал его успехом).
    if (reason === 'check_failed' || reason === 'delivery_failed') {
      const failure = SEAT_REQUEST_FAILURE[reason]!;
      throw new McpUserError(`${failure.error} Запрос мест по туру "${a.tourTitle}" на ${a.date} не отправлен. Можно оставить заявку на подбор через create_trip_request (selection).`, `seats_${reason}`);
    }
    const failure = reason === 'duplicate'
      ? { error: SEAT_REQUEST_DUPLICATE_TEXT }
      : SEAT_REQUEST_FAILURE[reason] ?? SEAT_REQUEST_FAILURE.check_failed!;
    return notCreated(a.ctx, `seats_${reason}`, `${failure.error} Запрос мест по туру "${a.tourTitle}" на ${a.date} не отправлен. Можно оставить заявку на подбор через create_trip_request (selection) — менеджер свяжется с оператором сам.`);
  }
  const deadline = result.deadlineAt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kamchatka' });
  const keyTail = await issueKeyWithNotify({ seatRequestId: result.requestId }, BOOKING_REQUEST_TOOL.name, a.notifyUrl, 'request', { onIssued: collectIssued(a.ctx, BOOKING_REQUEST_TOOL.name) });
  return `У тура "${a.tourTitle}" нет расписания в системе, поэтому места на ${a.date} (${a.participants} чел.) уточняются у оператора: запрос отправлен ему в мессенджер, ответ будет до ${deadline} по Камчатке. `
    + `Места этим запросом НЕ закреплены, и это не оплата: если оператор ответит «Есть места», заявка подтвердится, ${seatRequestPaymentNote()}. `
    + `Передайте человеку эту ссылку (в ней ключ доступа, храните её только у него): ${statusUrl(result.statusToken)} `
    + (a.hasComment ? 'Комментарий оператору не передан — в запросе мест только тур, дата и число человек. ' : '')
    + 'Если оператор не ответит за 2 часа, это не значит, что мест нет — можно оставить заявку на подбор через create_trip_request (selection).'
    + a.parkNote
    + keyTail;
}

/**
 * Новая MCP-заявка на бронь — ЛИЧНО оператору тура, а не только в рабочий
 * чат платформы (тот уходит из createLead). До этого вызова заявка из
 * внешнего ИИ ложилась оператору в кабинет молча: он узнавал о ней, только
 * зайдя сам (аудит партнёрского пути 18.10, блокер пилота). Механика — та же,
 * что у формы на сайте: notifyPartnerNewLeadPersonally + исход доставки в
 * журнал заявки (recordPartnerDelivery), чтобы «дошла ли» отвечалось данными.
 *
 * Ответ агенту уведомления не ждёт (fire-and-forget, как в /api/leads), а
 * отказ не глушится: исход назван функцией доставки, сбой записи — здесь.
 * Повтор за 24 ч и свой заход владельца оператора не будят: заявка уже
 * доставлена первым вызовом, а self-лид — проверка, не спрос.
 */
/**
 * Есть ли у оператора тура свой мессенджер (MAX или Telegram). Нет оператора
 * у тура — заявка ложится менеджеру, «оператор свяжется» не обещается.
 * Адреса не прочитались — третий исход, а не «есть» (§4.0).
 */
async function operatorReachOf(operatorId: string | null): Promise<OperatorReach> {
  if (!operatorId) return 'none';
  const reach = await reachForPartner(operatorId);
  if (reach === null) return 'unknown';
  return reach.maxChatId || reach.telegramChatId ? 'channel' : 'none';
}

function notifyPartnerPersonallyAboutMcpLead(params: {
  operatorId: string;
  leadId: string;
  name: string;
  phone: string;
  comment?: string;
  /** Слова самого клиента без служебной части — для перевода оператору, если они не по-русски. */
  clientText?: string;
  routeTitle?: string;
  /** Тур, дата, люди — для черновика оператору (живые места из базы). */
  draft?: { tourId: number; date: string; participants: number };
}): void {
  void (async () => {
    const { draft, ...rest } = params;
    let predraft: string[] = [];
    if (draft) {
      try {
        const { operatorPredraft } = await import('@/lib/requests/operator-predraft');
        predraft = await operatorPredraft(draft.tourId, draft.date, draft.participants);
      } catch (e) { console.error('[mcp] черновик оператору не собран', e instanceof Error ? e.message : e); }
    }
    // Откуда заявка — по входу вызова (08.11): до этого заявка из чата
    // Кузьмича тоже уходила партнёру как «через ИИ-ассистента (MCP)».
    const entry = currentLeadEntry();
    const outcome = await notifyPartnerNewLeadPersonally({
      ...rest,
      predraft,
      origin: entry
        ? leadOrigin({ source_data: { source: 'mcp', entry: entry.entry, tool: entry.tool } }).label
        : 'заявка через инструменты Ведара (вход не записан)',
    });
    await recordPartnerDelivery(params.leadId, params.operatorId, outcome);
  })().catch((e: unknown) => {
    console.error(`[mcp] личное уведомление оператора о заявке ${params.leadId} не отправлено:`, e instanceof Error ? e.message : e);
  });
}

/**
 * Опасность дня у мест тура (#5111): черновику — строкой, отправке человеком —
 * воротами. Стоит до первой записи: поездка из нескольких частей начинает с
 * тура. У чата Кузьмича свой ответ об обстановке, здесь он не меняется.
 */
async function riskForRequest(ctx: McpCallContext, tourId: number, date: string): Promise<string> {
  const gate = ctx.sentByHuman?.risk;
  if (!ctx.draft && !gate) return '';
  let risks: TourRisk[];
  try {
    risks = await loadTourRisks(tourId, date);
  } catch (err) {
    logSwallowedFailure('mcp', 'опасность дня у мест тура', err);
    if (gate) throw new McpUserError('Опасность у мест тура проверить не удалось — заявка не создана.', 'risk_unread');
    return TOUR_RISK_UNREAD_NOTE;
  }
  if (!gate) return tourRiskNote(risks);
  gate.found = risks;
  if (risks.some((r) => !gate.ack.includes(r.key))) {
    throw new McpUserError('У мест тура действует предупреждение, которое человек ещё не отметил, — заявка не создана.', 'risk_unconfirmed');
  }
  return '';
}

async function executeCreateBookingRequest(rawArgs: Record<string, unknown>, ctx: McpCallContext): Promise<string> {
  const parsed = bookingRequestArgsSchema.safeParse(rawArgs);
  if (!parsed.success) refuseInput(bookingRequestArgsSchema, rawArgs, parsed.error.issues, ctx.argsShape);
  const { tour: tourQuery, date, participants, name, comment } = parsed.data;

  // Аудит 08.08, замечание 2: телефон нормализуется, мусор не проходит —
  // заявка без дозвонного номера бесполезна менеджеру.
  const phone = phoneOrRefuse(parsed.data.phone, parsed.data.consent);

  const { resolveTourChoice, candidateLines, choiceListLines, choiceListReason } = await import('@/lib/kuzmich/tour-availability-tool');
  // Отказ базы — не «тур не найден»: заявка не создаётся, агент знает, что
  // это сбой, а не отсутствие тура (проверка MCP 29.09).
  const choice = await resolveTourChoice(tourQuery).catch(() => {
    throw new McpUserError('Не удалось проверить тур — заявка не создана, повторите позже.', 'tour_lookup_failed');
  });
  if (choice.kind === 'none') {
    ctx.wrongToolCode = 'tour_not_found';
    return notCreated(ctx, 'tour_not_found', `Тур по запросу "${tourQuery}" не найден среди активных — заявка не создана. Уточните тур через get_tours или get_tour_availability.`);
  }
  // Туры нескольких компаний (слово владельца 29.10, «1в 2б 3 да»): пишущий
  // инструмент продавца не выбирает. До 29.10 заявка уходила той компании,
  // чьё название короче, — телефон человека получал продавец, которого он не
  // называл. Теперь заявки нет, пока агент не передаст номер тура.
  if (choice.kind === 'ambiguous') {
    ctx.wrongToolCode = 'tour_ambiguous';
    return notCreated(ctx, 'tour_ambiguous', [
      `По запросу «${tourQuery}» подходят туры разных компаний — заявка не создана. Повторите create_trip_request с номером тура (поле tour):`,
      ...candidateLines(choice.candidates),
      'Порядок списка — правило платформы, а не рекомендация. Спросите человека, какой тур и какая компания ему нужны.',
    ].join('\n'));
  }
  // Имя продавца вместо тура или совпала только часть слов (ловушка MCP
  // 29.10, name-search): заявки нет ни при каком числе компаний. До 29.10
  // имя компании из двух слов находило по одному общему слову туры ДРУГОЙ
  // компании, и будь она одна — заявка с телефоном человека уходила ей.
  if (choice.kind === 'seller' || choice.kind === 'weak') {
    ctx.wrongToolCode = 'tour_ambiguous';
    return notCreated(ctx, 'tour_ambiguous', [
      `По запросу «${tourQuery}» ${choiceListReason(choice)} — заявка не создана. Повторите create_trip_request с номером тура (поле tour).`,
      ...choiceListLines(tourQuery, choice),
      'Спросите человека, какой тур ему нужен; не выбирайте тур и компанию за него.',
    ].join('\n'));
  }
  const tour = choice.tour;

  // Несуществующая дата (2027-02-30) проходила регулярку и падала в базе
  // с 22008 — общим «внутренняя ошибка» вместо внятного отказа (29.09).
  if (!isRealDate(date)) {
    throw new McpUserError(`Даты ${date} нет в календаре — заявка не создана. Проверьте дату.`, 'date_not_in_calendar');
  }

  // Прошедшая дата — по Камчатке: по UTC с 12:00 до 24:00 заявка на уже
  // прошедший там день принималась и уходила менеджеру (проверка MCP 29.09).
  const today = kamchatkaToday();
  if (date < today) {
    return notCreated(ctx, 'date_past', `Дата ${date} уже прошла — заявка не создана. Свободные даты: get_tour_availability.`);
  }
  // Закрыт ли парк тура на эту дату (08.11) — тем же правилом, что день плана;
  // ответ не зависит от телефона. Действующее закрытие заявку останавливает
  // (#4466), и проверяется оно дважды: при черновике и когда человек нажал
  // «Отправить», — за час между ними сводка могла смениться.
  const park = await checkBookingPark(tour.id, date, today);
  if (park.closed) {
    throw new McpUserError(
      `Маршрут тура "${tour.title}" закрыт на ${date} — заявка не создана. ${park.closed} Предложите человеку другую дату (get_tour_availability) или другой тур.`,
      'route_closed',
    );
  }
  const parkNote = park.note;

  const riskNote = await riskForRequest(ctx, Number(tour.id), date);
  const placeNote = riskNote + await tourPlaceForRequest(ctx, BOOKING_REQUEST_TOOL.name, Number(tour.id));

  const { createPlannerCache, fetchAvailabilityForTour } = await import('@/lib/planner');
  const cache = createPlannerCache();
  const slots = await fetchAvailabilityForTour(String(tour.id), date, date, cache);
  const remaining = slots[0]?.remaining ?? 0;
  // Число мест на дате назвал Ведар, а не оператор (1543): гейт считает как
  // прежде, а агенту и оператору — слова без числа (lib/tours/seats-origin).
  const vedarSeats = slots[0]?.vedarSeats === true;
  // Группа больше, чем тур берёт на выезд (слово владельца 08.11), — заявка
  // уходит оператору запросом на всю группу, а не отказом (lib/mcp/booking-capacity).
  let group: GroupOverSeats | null = null;
  /** Вид тура — по нему добивка ищет других операторов после отказа адресата. */
  let groupActivity: string | null = null;
  /** Дату закрыл Ведар по оценке (1421), а не оператор: заявка идёт оператору вопросом (этап 6). */
  let platformClosed = false;
  /** Другие компании к месту тура на эту дату — строками; пусто, если назвать некого. */
  const othersOnDate = async (opts: { vedarNoteGiven?: boolean } = {}): Promise<string> => {
    const { loadOtherOffers } = await import('@/lib/requests/other-offers');
    return otherCompaniesNote(
      await otherCompaniesInTime(() => loadOtherOffers({ tourId: tour.id, date, people: participants })), date, participants, opts,
    );
  };
  if (remaining < participants) {
    // Расписание есть, а мест на дату нет — честный отказ ниже. Расписания
    // нет вовсе (оператор берёт туристов без календаря) — «нет мест» было бы
    // ложью, и вместо отказа уходит запрос оператору.
    const keepsSchedule = await tourKeepsSchedule(Number(tour.id));
    if (keepsSchedule === null) {
      throw new McpUserError('Не удалось проверить расписание тура — заявка не создана, попробуйте позже.', 'schedule_lookup_failed');
    }
    if (!keepsSchedule) {
      // Только по сезону (#2244, #2245): дата вне сезона до оператора не
      // доходит, и агент слышит окно словами, а не общий отказ.
      const window = requestWindow({
        season_start: tour.season_start ?? null, season_end: tour.season_end ?? null,
        duration_type: tour.duration_type ?? null, multi_day_count: tour.multi_day_count ?? null,
        duration_hours: tour.duration_hours ?? null,
      }, today);
      if (window.kind === 'season' && !dateInWindow(window, date)) {
        return notCreated(ctx, 'out_of_season', `${outOfSeasonText(window, date)} Заявка не создана — предложите дату внутри сезона.`);
      }
    }
    const facts = await loadTourGroupFacts(Number(tour.id));
    group = groupOverSeats(facts, { tourId: Number(tour.id), participants, remaining, hasSchedule: keepsSchedule, vedarSeats });
    if (group) {
      ctx.group = group;
      groupActivity = facts?.activityType ?? null;
    } else if (!keepsSchedule) {
      // Строки о парке (#3156) и о главном месте тура (08.11) — до ссылки статуса.
      return requestSeatsFromOperator({ ctx, tourId: Number(tour.id), tourTitle: tour.title, date, participants, name, phone, hasComment: Boolean(comment), consent: parsed.data.consent, notifyUrl: parsed.data.notify_url, parkNote: parkNote + placeNote });
    } else if (remaining === 0 && (await isClosedByPlatform(tour.id, date)) === true) {
      // Мест на дате никто не занимал: её закрыл Ведар по описанию тура, оператора
      // не спрашивали. «Нет мест» было бы неправдой — заявка идёт оператору вопросом.
      platformClosed = true;
    } else {
      // Честный отказ с альтернативами вместо фантомной заявки на несуществующие места.
      const horizon = new Date(Date.parse(date) + 30 * 86400000).toISOString().slice(0, 10);
      const nearest = (await fetchAvailabilityForTour(String(tour.id), today, horizon, cache))
        .filter((s) => s.remaining >= participants)
        .slice(0, 5);
      const nearestWords = nearest.map((s) => `${s.date} (${s.vedarSeats === true ? VEDAR_SEATS_TAG : isPublicTourOutput() ? 'есть места' : `${s.remaining} мест`})`);
      // Пометку дат Ведара объясняем один раз на ответ: здесь, у ближайших дат,
      // а список других компаний ниже её тогда не повторяет.
      const vedarNearest = nearest.some((s) => s.vedarSeats === true);
      // Вместо «предложите другой тур» — компании, чьи туры идут к тому же месту
      // и по календарю могут принять на эту дату (этап 6). Нет таких — прежние слова.
      const others = await othersOnDate({ vedarNoteGiven: vedarNearest });
      const short = remaining === 0 ? 'нет свободных мест'
        // Число мест назвал Ведар (1543): его не называем, а «занято бронями» — только если брони есть.
        : vedarSeats ? `мест на ${participants} чел. не хватает${(slots[0]?.bookedSlots ?? 0) > 0 ? ', часть уже занята бронями' : ''}: число мест на дате назвал Ведар, а не оператор, и оператор его не подтверждал`
        : isPublicTourOutput() ? `мест на ${participants} чел. не хватает`
          : `только ${remaining} мест, а нужно ${participants}`;
      return notCreated(ctx, 'no_seats', `На ${date} у тура "${tour.title}" ${short} — заявка не создана. ` +
        (nearestWords.length > 0 ? `Ближайшие даты с местами: ${nearestWords.join(', ')}.`
          : others ? 'В ближайшие 30 дней подходящих дат у этого тура нет.' : 'В ближайшие 30 дней подходящих дат нет — предложите другой тур.')
        + (vedarNearest ? ` ${VEDAR_SEATS_AGENT_NOTE}` : '')
        + others);
    }
  }

  const leadComment = `${tourRequestPrefix(tour.title, tour.id, date)} участников ${participants}.`
    + (group ? ` Группа больше мест: ${groupOverSeatsLine(group)} Возьмёте ли всю группу (ещё машины, несколько выездов)?` : '')
    + (platformClosed ? PLATFORM_CLOSED_LEAD_NOTE : '')
    + (vedarSeats ? VEDAR_SEATS_LEAD_NOTE : '')
    + (comment ? ` ${comment}` : '');
  // План, частью которого стоит тур (#2304, шаг 2): оператор видит поездку
  // целиком. Не приложился — заявка всё равно идёт, и агент это слышит.
  const planAttach = await planFromDraft(parsed.data.plan_id);
  const leadSource = {
    source: 'mcp', tool: 'create_booking_request', tour_id: tour.id, date, participants, ...planSourceFields(planAttach),
    // Отказ адресата — и заявку видят другие операторы того же вида (followup-scope).
    ...(group ? { group_over_seats: true, seats_on_date: group.seats_on_date, interests: groupActivity ? [groupActivity] : [] } : {}),
    // Число мест на дате назвал Ведар (1543), а не оператор.
    ...(vedarSeats ? { seats_origin: SLOTS_ORIGIN_PLATFORM } : {}),
    // Дату закрыл Ведар, не оператор: заявка — вопрос «ходите ли в этот день».
    ...(platformClosed ? { date_closed_by: 'platform' } : {}),
  };
  refuseSilentLead(name, phone, leadComment, leadSource);

  const trial = stopForTest(ctx, BOOKING_REQUEST_TOOL.name, 'lead', 'operator', parsed.data.consent,
    group
      ? `запрос оператору на всю группу: тур "${tour.title}" (ID${tour.id}), ${date}, участников ${participants} — ${isPublicTourOutput() ? publicGroupOverSeatsLine(group) : groupOverSeatsLine(group)}`
      : platformClosed ? platformClosedTrial({ title: tour.title, id: tour.id, date, participants })
      : `заявка оператору на тур "${tour.title}" (ID${tour.id}), ${date}, участников ${participants}; `
        + (vedarSeats ? `${VEDAR_SEATS_TAG} — дату открыл Ведар.` : isPublicTourOutput() ? 'сейчас на эту дату есть места.' : `сейчас на эту дату свободно ${remaining} мест.`),
    'оператору тура');
  // Проба говорит о парке и месте тура то же, что настоящая заявка.
  if (trial) return trial + parkNote + placeNote + planAttachNote(planAttach);

  const admitted = await admitWrite(ctx, BOOKING_REQUEST_TOOL.name, phone, parsed.data.consent, 'operator', bookingSubject(tour.id, date));
  const pd_consent = admitted.consent;

  // Аудит 08.08, замечание 3 — явная идемпотентность по (телефон, тур, дата):
  // общий дедуп createLead требует ТОЧНОГО совпадения комментария, а агент при
  // ретрае может переформулировать. Ключ — детерминированный префикс комментария;
  // SQL живёт в домене лидов (lib/leads/create), не здесь — у MCP своего движка нет.
  //
  // Проверка стоит ПОСЛЕ согласия и сторожа записи, а ответ не называет номер
  // заявки. Раньше она шла первой: любой, кто знает телефон, без согласия и
  // вне лимита записи узнавал, что его владелец просил бронь такого тура на
  // такую дату, и номер его заявки (152-ФЗ; проверка MCP 29.09).
  //
  // Ответ на дубль СОВПАДАЕТ с ответом на новую заявку, и номера нет ни в
  // одном: любой различимый ответ — оракул «этот телефон уже просил этот тур
  // на эту дату» (проверка MCP 29.09). Для агента правда одна: заявка принята,
  // оператор позвонит. Номер заявки человеку ни для чего не нужен — звонят ему.
  // Состав группы в ответе не повторяется: на дубле он взят бы из НОВОГО
  // вызова, а в заявке остался прежний (скептик проверки 29.09).
  // Дойдёт ли заявка до оператора его мессенджером (разбор промпта 15.11,
  // п. 3): от этого зависит, обещать ли «оператор свяжется». Исход зависит
  // только от тура, не от телефона — ответ повтора и новой заявки одинаков.
  const operatorReach = await operatorReachOf(tour.operator_id ?? null);
  const accepted = (group
    ? `Заявка оператору отправлена запросом на всю группу: "${tour.title}", ${date} — ${isPublicTourOutput() ? publicGroupOverSeatsLine(group) : groupOverSeatsLine(group)} `
      + 'Места не закреплены: оператор скажет, возьмёт ли всю группу (ещё машины, несколько выездов). '
      + `Он перезвонит по телефону ${phone}. Если он откажет, заявку на группу увидят другие операторы того же вида туров. `
      + 'Это заявка, не оплата.'
    : platformClosed ? platformClosedAccepted({ title: tour.title, date, phone })
    : `Заявка оператору принята: "${tour.title}", ${date}. ${vedarSeats ? VEDAR_SEATS_REQUEST_TEXT : isPublicTourOutput() ? 'Сейчас на эту дату есть места.' : `Сейчас на эту дату свободно ${remaining} мест.`} `
      + `Оператор перезвонит по телефону ${phone}, подтвердит заявку и состав группы — если число людей или пожелания изменились, `
      + 'человеку стоит сказать об этом при звонке. Это заявка, не оплата.')
    + parkNote
    + placeNote
    + planAttachNote(planAttach)
    + (operatorReach === 'channel' ? '' : ` ${operatorReachLine(operatorReach)}`)
    + requestConfirmNote(undefined, operatorReach);
  // Префикс один у MCP и у формы сайта (вопрос о дате, закрытой Ведаром): повтор узнаётся между дверями.
  const bookingPrefix = tourRequestPrefix(tour.title, tour.id, date);
  // Заявка с idempotency_key сюда доходит один раз, а новый ключ — новая
  // заявка (#4466): прежнюю по телефону и туру к ней не подставляем.
  const existing = ctx.requestMark ? null : await findRecentLeadByCommentPrefix(phone, bookingPrefix);
  // Повтор (тот же телефон, тур и дата за 24 ч) идёт тем же выходом, что и
  // новая заявка: текст тот же, второго лида нет, а ключ статуса — свой на
  // каждый вызов (случайный, новую от прежней он не отличает). Повтор
  // узнаётся и внутренним дублем createLead (тот же телефон и комментарий за
  // сутки) — когда проверка по префиксу не выполнилась.
  const saved = existing ? { id: existing, created: false } : await createLeadDetailed({
    name,
    phone,
    comment: leadComment,
    route_title: tour.title,
    // Оператор тура известен — заявка ложится ему. Без него лид оставался
    // без оператора: тот его не видел, а подбор по заявке предлагал туры
    // конкурентов (проверка MCP 29.09, W1).
    operator_id: tour.operator_id ?? undefined,
    source_url: 'mcp://vedar/booking',
    source_data: leadSource,
    pd_consent,
    is_self: ctx.self,
    // Контакт назвал агент — неподтверждённый (1551, «да» 14.12): оператору
    // заявка уйдёт после подтверждения человеком в боте MAX/Telegram. Чат
    // Кузьмича в Telegram/MAX — контакт из мессенджера (lib/leads/create).
    contact_verify: 'required',
    distinct: ctx.requestMark !== undefined,
  });
  noteWrite(ctx, Boolean(saved));
  if (!saved) {
    await releaseWriteSlot(admitted.slot);
    throw new McpUserError('Не удалось сохранить заявку — попробуйте позже', 'save_failed');
  }
  const leadId = saved.id;
  // Оператор тура известен, и заявка — ему: лично, как с формы на сайте, —
  // если контакт уже подтверждён мессенджером (чат Кузьмича в Telegram/MAX).
  // Иначе — после подтверждения человеком в боте (1551,
  // lib/leads/contact-verify-service), до того заявку видит менеджер Ведара.
  const verify = await issueLeadContactVerify(leadId);
  const released = contactVerifyForEntry(currentLeadEntry()?.entry) !== 'required';
  if (saved.created && !ctx.self && tour.operator_id && released) {
    notifyPartnerPersonallyAboutMcpLead({
      operatorId: tour.operator_id,
      leadId,
      name,
      phone,
      comment: leadComment,
      clientText: comment,
      routeTitle: tour.title,
      draft: { tourId: Number(tour.id), date, participants },
    });
  }
  // Переписку с оператором (1350) открывает только ключ новой заявки: ключ
  // повтора получил бы любой, кто знает чужой телефон, тур и дату. Текст
  // ответа у повтора тот же (анти-оракул 29.09): что ключ только статусный,
  // видно лишь по самой ссылке.
  const offersChat = !ctx.self && Boolean(tour.operator_id);
  const keyTail = await issueKeyWithNotify({ leadId }, BOOKING_REQUEST_TOOL.name, parsed.data.notify_url, 'request', { opensChat: saved.created && offersChat, offersChat, onIssued: collectIssued(ctx, BOOKING_REQUEST_TOOL.name) });
  // Оператор может и не ходить в закрытую Ведаром дату: другие компании к месту — последним блоком, после ссылки статуса.
  return accepted + leadVerifyAgentLine(verify) + keyTail + (platformClosed ? await othersOnDate() : '');
}

// ── request_charter (решение владельца 10.10) ─────────────────
// Заявка на машину целиком у перевозчика «под заказ». Календаря у него нет,
// направление и дни задаёт заказчик: занятость не проверяется (система её не
// ведёт), «нет машин» не отвечаем. Заявка — лид менеджеру с operator_id
// перевозчика (createLead: скоринг, дедуп, уведомление, клиент в CRM
// перевозчика); бронь и оплата отсюда не заводятся.
const charterRequestArgsSchema = z.object({
  destination: z.string().overwrite(oneLine).trim().min(2, 'Укажите, куда ехать').max(200, 'Направление длиннее 200 символов'),
  date_from: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата выезда в формате YYYY-MM-DD'),
  date_to: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата возвращения в формате YYYY-MM-DD').optional(),
  // Не названо — из плана (plan_id, аудит 07.11, M7); без плана — обязательно.
  passengers: z.coerce.number({ error: 'Число человек — целое число, например 8' })
    .int('Число человек — целое число')
    .min(1, 'Человек не меньше одного')
    .max(60, 'Не больше 60 человек в одной заявке')
    .optional(),
  name: personName,
  phone: z.string().trim().min(5, 'Телефон обязателен — заявку подтверждают по нему').max(50, 'Телефон длиннее 50 символов'),
  carrier: z.string().trim().max(120, 'Название перевозчика длиннее 120 символов').optional(),
  comment: z.string().trim().max(2000, 'Комментарий длиннее 2000 символов').optional(),
  plan_id: planIdField,
  notify_url: notifyUrlField,
  consent: consentField,
});

async function executeRequestCharter(rawArgs: Record<string, unknown>, ctx: McpCallContext): Promise<string> {
  const parsed = charterRequestArgsSchema.safeParse(rawArgs);
  if (!parsed.success) refuseInput(charterRequestArgsSchema, rawArgs, parsed.error.issues, ctx.argsShape);
  const { destination, date_from: dateFrom, name } = parsed.data;
  const dateTo = parsed.data.date_to ?? null;
  // План (аудит 07.11, M7): число людей, которого агент не назвал, — из плана.
  const planAttach = await planFromDraft(parsed.data.plan_id);
  const people = planPeople(planAttach, parsed.data.passengers);
  const passengers = people.value;
  if (passengers === undefined) {
    throw new McpUserError('Число человек — целое число, например 8 (или plan_id плана, из которого его взять) — заявка не создана.', 'invalid_args:passengers');
  }
  const comment = parsed.data.comment || null;

  const phone = phoneOrRefuse(parsed.data.phone, parsed.data.consent);

  // Даты — по Камчатке, как у заявки на бронь: по UTC с 12:00 до 24:00 прошедший
  // там день принимался бы как сегодняшний. Правило — общее с формой на
  // странице перевозчика (charter-request-service); тексты агенту — свои.
  const dates = checkCharterDates(dateFrom, dateTo, kamchatkaToday());
  if (!dates.ok) {
    switch (dates.reason) {
      case 'not_in_calendar':
        throw new McpUserError('Такой даты нет в календаре — заявка не создана. Проверьте даты.', 'date_not_in_calendar');
      case 'past':
        return notCreated(ctx, 'date_past', `Дата выезда ${dateFrom} уже прошла — заявка не создана. Назовите дату не раньше ${dates.today}.`);
      case 'too_far':
        return notCreated(ctx, 'date_too_far', `Дата выезда ${dateFrom} слишком далека: прайс перевозчика годовой — заявка не создана. Назовите дату в пределах ${dates.maxDaysAhead} дней.`);
      case 'bad_return':
        return notCreated(ctx, 'bad_dates', `Дата возвращения ${dateTo} не может быть раньше выезда или позже чем через ${dates.maxTripDays} дн. — заявка не создана. Уточните даты.`);
    }
  }

  // Отказ базы — не «перевозчиков нет»: заявка не создаётся, агент знает, что
  // это сбой нашей стороны (§4.0, как с турами).
  const carriers = await loadCharterCarriers().catch((err: unknown) => {
    console.error('[mcp/request_charter] перевозчики не прочитаны', (err as { code?: string } | null)?.code ?? '', err instanceof Error ? err.message : err);
    throw new McpUserError('Не удалось проверить перевозчиков — заявка не создана, повторите позже.', 'charter_lookup_failed');
  });
  const pick = pickCarrier(carriers, parsed.data.carrier);
  if (pick.kind === 'none') {
    return notCreated(ctx, 'no_carriers', 'Перевозчиков «под заказ» с прайсом сейчас нет в системе — заявка не создана. Можно оставить заявку на подбор через create_trip_request (selection).');
  }
  if (pick.kind === 'ambiguous') {
    return notCreated(ctx, 'carrier_ambiguous', `Перевозчиков несколько (${pick.names.join(', ')}) — укажите, кому адресовать заявку (параметр carrier). Заявка не создана.`);
  }
  if (pick.kind === 'unknown') {
    return notCreated(ctx, 'carrier_not_found', `Перевозчик «${parsed.data.carrier}» не найден среди тех, у кого есть прайс (${pick.names.join(', ')}). Заявка не создана.`);
  }
  const carrier = pick.carrier;

  const plan = planCharterRequest(carrier, destination, passengers);
  if (plan.kind === 'too_many') {
    return notCreated(ctx, 'too_many_people', `В парке «${carrier.name}» всего ${plan.seatsTotal} мест, а нужно ${passengers} — заявка не создана. Разделите группу на несколько поездок или уточните число человек.`);
  }
  if (plan.kind === 'ambiguous') {
    return notCreated(ctx, 'destination_ambiguous', `Под «${destination}» в прайсе «${carrier.name}» подходит несколько направлений: ${plan.options.join('; ')}. Уточните, какое нужно, — заявка не создана.`);
  }
  const facts = { carrier, plan, destination, dateFrom, dateTo, passengers, comment };

  const lead = buildCharterLead(facts, 'mcp');
  Object.assign(lead.sourceData, planSourceFields(planAttach));
  refuseSilentLead(name, phone, lead.comment, lead.sourceData);

  // Телефон уходит перевозчику — согласие записывается текстом, который его и
  // называет (purpose 'carrier', 13.10; до этого — версия «туроператору»).
  // Предмет — перевозчик и дата выезда: по ним сохранение узнаёт повтор (charterDedupPrefix).
  const trial = stopForTest(ctx, REQUEST_CHARTER_TOOL.name, 'lead', 'carrier', parsed.data.consent,
    `заявка на машину целиком перевозчику «${carrier.name}»: ${destination}, выезд ${dateFrom}${dateTo ? `, возвращение ${dateTo}` : ''}, ${passengers} чел.`,
    'перевозчику');
  if (trial) return trial + planNotes(planAttach, people.note, dateFrom, dateTo);

  const admitted = await admitWrite(ctx, REQUEST_CHARTER_TOOL.name, phone, parsed.data.consent, 'carrier', `${carrier.partnerId}|${dateFrom}`);
  const pd_consent = admitted.consent;

  // Ответ на повтор совпадает с ответом на новую заявку (оракул «этот телефон
  // уже просил эту машину»): см. charterAcceptedText и заявку на бронь.
  // Повтор и запись — общим путём с формой на странице перевозчика.
  const accepted = charterAcceptedText(facts, phone, getPublicBaseUrl());
  const saved = await saveCharterLeadDetailed({
    facts, lead, name, phone, consent: pd_consent, isSelf: ctx.self, sourceUrl: 'mcp://vedar/charter',
    distinct: ctx.requestMark !== undefined,
  });
  noteWrite(ctx, Boolean(saved));
  if (!saved) {
    await releaseWriteSlot(admitted.slot);
    throw new McpUserError('Не удалось сохранить заявку — попробуйте позже', 'save_failed');
  }
  // Переписку с перевозчиком (1350) открывает только ключ новой заявки; текст
  // ответа у повтора тот же (анти-оракул), как у заявки на бронь.
  const offersChat = !ctx.self;
  return accepted + planNotes(planAttach, people.note, dateFrom, dateTo)
    + await issueKeyWithNotify({ leadId: saved.id }, REQUEST_CHARTER_TOOL.name, parsed.data.notify_url, 'request', { opensChat: saved.created && offersChat, offersChat, onIssued: collectIssued(ctx, REQUEST_CHARTER_TOOL.name) })
    + requestConfirmNote();
}

// ── create_car_rental_request (владелец 23.10) ─────────────────
// Заявка прокатчику на машину без водителя — тем же путём, что форма на
// странице прокатчика (lib/rental/rental-request-service): даты, лид, повтор,
// личная доставка прокатчику (в Telegram — без ПД, заглушкой). Машина — строка
// прайса этого прокатчика: чужой текст машиной не становится. test: true —
// пробный прогон, как у остальных пяти заявок (lib/mcp/test-run, 08.11):
// заявка не записывается и никому не уходит. Вызов агента — черновик и ссылка
// на /confirm, как у остальных (17.11); до этого был код подтверждения,
// который гасил тот же агент.
const carRentalRequestArgsSchema = z.object({
  company: z.string().trim().max(100, 'Название прокатчика длиннее 100 символов').optional(),
  car: z.string().trim().min(1, 'Укажите машину из прайса search_car_rental').max(120, 'Название машины длиннее 120 символов'),
  // Не названы — из плана (plan_id, аудит 07.11, M7); без плана — обязательны.
  date_from: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата начала аренды в формате YYYY-MM-DD').optional(),
  date_to: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата возврата в формате YYYY-MM-DD').optional(),
  pickup: z.string().trim().max(200, 'Место получения длиннее 200 символов').optional(),
  name: personName,
  phone: z.string().trim().min(5, 'Телефон обязателен — заявку подтверждают по нему').max(50, 'Телефон длиннее 50 символов'),
  comment: z.string().trim().max(1000, 'Комментарий длиннее 1000 символов').optional(),
  plan_id: planIdField,
  // Проверяется уже в черновике: ошибка видна сразу. Подписка — когда человек
  // отправил заявку на /confirm, вместе с ключом.
  notify_url: notifyUrlField,
  consent: consentField,
});

const lc = (v: string) => v.toLowerCase().replace(/ё/g, 'е').trim();

/** Прокатчик по названию или slug; один на платформе — он и есть. */
function pickRentalCompany(companies: RentalCompany[], want: string | undefined):
  | { kind: 'ok'; company: RentalCompany } | { kind: 'none' } | { kind: 'ambiguous' | 'unknown'; names: string[] } {
  if (companies.length === 0) return { kind: 'none' };
  const names = companies.map((c) => c.name);
  if (!want) return companies.length === 1 ? { kind: 'ok', company: companies[0] } : { kind: 'ambiguous', names };
  const w = lc(want);
  const hit = companies.find((c) => lc(c.slug) === w || lc(c.name) === w)
    ?? companies.find((c) => lc(c.name).includes(w) || w.includes(lc(c.name)));
  return hit ? { kind: 'ok', company: hit } : { kind: 'unknown', names };
}

/** Машина прайса: точное название, без регистра, или единственная по словам. */
function pickRentalOffer(offers: RentalOffer[], want: string): RentalOffer | RentalOffer[] {
  const exact = offers.find((o) => o.title === want) ?? offers.find((o) => lc(o.title) === lc(want));
  if (exact) return exact;
  const hits = matchOffers(offers, want);
  return hits.length === 1 ? hits[0] : hits;
}

async function executeCarRentalRequest(rawArgs: Record<string, unknown>, ctx: McpCallContext): Promise<string> {
  const parsed = carRentalRequestArgsSchema.safeParse(rawArgs);
  if (!parsed.success) refuseInput(carRentalRequestArgsSchema, rawArgs, parsed.error.issues, ctx.argsShape);
  const { name } = parsed.data;
  // План (аудит 07.11, M7): даты, которых агент не назвал, — первый и
  // последний день плана. Черновик хранит аргументы без дат, и отправка с
  // /confirm берёт их из плана тем же правилом (план поменялся — отказ,
  // lib/mcp/pending-confirm).
  const planAttach = await planFromDraft(parsed.data.plan_id);
  const planFacts = planAttach.kind === 'attached' ? planAttach.facts : null;
  const dateFrom = parsed.data.date_from ?? planFacts?.arrivalDate;
  const dateTo = parsed.data.date_to ?? planFacts?.departureDate;
  if (!dateFrom) throw new McpUserError('Дата начала аренды в формате YYYY-MM-DD (или plan_id плана, из которого её взять) — заявка не создана.', 'invalid_args:date_from');
  if (!dateTo) throw new McpUserError('Дата возврата в формате YYYY-MM-DD (или plan_id плана, из которого её взять) — заявка не создана.', 'invalid_args:date_to');
  const datesFromPlan = !parsed.data.date_from || !parsed.data.date_to;
  const phone = phoneOrRefuse(parsed.data.phone, parsed.data.consent);

  const dates = checkRentalDates(dateFrom, dateTo, kamchatkaToday());
  if (!dates.ok) {
    switch (dates.reason) {
      case 'not_in_calendar':
        throw new McpUserError('Такой даты нет в календаре — заявка не создана. Проверьте даты.', 'date_not_in_calendar');
      case 'past':
        return notCreated(ctx, 'date_past', `Дата начала аренды ${dateFrom} уже прошла — заявка не создана. Назовите дату не раньше ${dates.today}.`);
      case 'too_far':
        return notCreated(ctx, 'date_too_far', `Дата начала аренды ${dateFrom} слишком далека: прайс прокатчика годовой — заявка не создана. Назовите дату в пределах ${dates.maxDaysAhead} дней.`);
      case 'bad_return':
        return notCreated(ctx, 'bad_dates', `Дата возврата ${dateTo} не может быть раньше начала или позже чем через ${dates.maxDays} дн. — заявка не создана. Уточните даты.`);
    }
  }

  const companies = await loadRentalCompanies().catch((err: unknown) => {
    console.error('[mcp/create_car_rental_request] прокатчики не прочитаны', (err as { code?: string } | null)?.code ?? '', err instanceof Error ? err.message : err);
    throw new McpUserError('Не удалось проверить прокатчиков — заявка не создана, повторите позже.', 'rental_lookup_failed');
  });
  const pick = pickRentalCompany(companies, parsed.data.company);
  if (pick.kind === 'none') return notCreated(ctx, 'no_companies', 'Прокатчиков с прайсом сейчас нет на платформе — заявка не создана. Можно оставить заявку на подбор через create_trip_request (selection).');
  if (pick.kind === 'ambiguous') return notCreated(ctx, 'company_ambiguous', `Прокатчиков несколько (${pick.names.join(', ')}) — укажите, кому адресовать заявку (параметр company). Заявка не создана.`);
  if (pick.kind !== 'ok') return notCreated(ctx, 'company_not_found', `Прокатчик «${parsed.data.company}» не найден среди тех, у кого есть прайс (${pick.names.join(', ')}). Заявка не создана.`);
  const company = pick.company;

  const offer = pickRentalOffer(company.offers, parsed.data.car);
  if (Array.isArray(offer)) {
    const list = (offer.length > 1 ? offer : company.offers).map((o) => o.title).join(', ');
    return notCreated(ctx, 'car_not_found', `Машины «${parsed.data.car}» нет в прайсе «${company.name}» как одной строки — назовите одну из: ${list}. Заявка не создана.`);
  }

  const notes = [
    parsed.data.pickup ? `где забрать: ${parsed.data.pickup}` : '',
    parsed.data.comment ?? '',
  ].filter(Boolean).join('; ');
  const facts = { company, offer, dateFrom, dateTo, days: rentalDays(dateFrom, dateTo), comment: notes || null };
  const lead = buildRentalLead(facts, 'mcp');
  if (parsed.data.pickup) lead.sourceData.pickup = parsed.data.pickup;
  Object.assign(lead.sourceData, planSourceFields(planAttach));
  refuseSilentLead(name, phone, lead.comment, lead.sourceData);

  const price = `${offer.priceIsFrom ? 'от ' : ''}${offer.priceRubPerDay} руб за сутки`;
  const trial = stopForTest(ctx, CAR_RENTAL_REQUEST_TOOL.name, 'lead', 'rental', parsed.data.consent,
    `заявка прокатчику «${company.name}»: ${offer.title}, с ${dateFrom} по ${dateTo} (${facts.days} сут.${datesFromPlan ? ', даты — из плана' : ''})`
      + `${parsed.data.pickup ? `, где забрать: ${parsed.data.pickup}` : ''}, по прайсу ${price}.`,
    'прокатчику');
  if (trial) return trial;

  // Телефон уходит прокатчику — согласие текстом, который его и называет.
  // Предмет — прокатчик и дата начала: по ним сохранение узнаёт повтор (rentalDedupPrefix).
  const admitted = await admitWrite(ctx, CAR_RENTAL_REQUEST_TOOL.name, phone, parsed.data.consent, 'rental', `${company.slug}|${dateFrom}`);
  const pd_consent = admitted.consent;
  const saved = await saveRentalLeadDetailed({
    facts, lead, name, phone, consent: pd_consent,
    isSelf: ctx.self,
    sourceUrl: 'mcp://vedar/car-rental',
    distinct: ctx.requestMark !== undefined,
  });
  noteWrite(ctx, Boolean(saved));
  if (!saved) {
    await releaseWriteSlot(admitted.slot);
    throw new McpUserError('Не удалось сохранить заявку — попробуйте позже', 'save_failed');
  }
  const leadId = saved.id;

  // Журнал CRM прокатчика: без имени и телефона.
  await recordSourceEventQuietly({
    kind: 'change', sourceKind: 'lead', sourceId: leadId, actorKind: 'mcp',
    title: `Заявка на прокат из MCP: ${offer.title}, ${dateFrom} — ${dateTo}`,
    payload: { tool: CAR_RENTAL_REQUEST_TOOL.name, car: offer.title, date_from: dateFrom, date_to: dateTo, days: facts.days },
  });

  const accepted = `Заявка принята: ${offer.title} у «${company.name}», с ${dateFrom} по ${dateTo} (${facts.days} сут.), по прайсу ${price}`
    + `${offer.depositRub !== null ? `, залог ${offer.depositRub} руб` : ''}. Это заявка, не бронь: менеджер Ведара свяжется по телефону ${phone} и подтвердит с прокатчиком; оплаты через платформу нет, расчёт напрямую с прокатчиком. Страница прокатчика: ${getPublicBaseUrl()}${rentalPagePath(company.slug)}`;
  // Переписку с прокатом (1350) открывает только ключ новой заявки (текст
  // ответа у повтора тот же).
  const offersChat = !ctx.self;
  return accepted + planNotes(planAttach, '', parsed.data.date_from ? dateFrom : null, parsed.data.date_to ? dateTo : null)
    + await issueKeyWithNotify({ leadId }, CAR_RENTAL_REQUEST_TOOL.name, parsed.data.notify_url, 'request', { opensChat: saved.created && offersChat, offersChat, onIssued: collectIssued(ctx, CAR_RENTAL_REQUEST_TOOL.name) })
    + requestConfirmNote();
}

async function executeCreateLead(rawArgs: Record<string, unknown>, ctx: McpCallContext, tripPart?: TripManagerPart): Promise<string> {
  const parsed = createLeadArgsSchema.safeParse(rawArgs);
  if (!parsed.success) refuseInput(createLeadArgsSchema, rawArgs, parsed.error.issues, ctx.argsShape);
  const { name, comment, interest } = parsed.data;
  const phone = phoneOrRefuse(parsed.data.phone, parsed.data.consent);
  const leadComment = interest ? `[Интерес: ${interest}] ${comment}` : comment;
  // План по plan_id (#2304, шаг 2): менеджер получает поездку целиком.
  const planAttach = await planFromDraft(parsed.data.plan_id);
  // Часть поездки без адресата (машина без перевозчика, жильё на подбор) —
  // род `trip_manager`: её ведёт менеджер, и крон добивки не отдаёт её
  // постороннему туроператору с именем и телефоном (разбор 06.11, проба на
  // PostgreSQL). Подбор тура к ней не нужен — модель туры к заказу машины не
  // ищет.
  const leadSource = {
    source: 'mcp',
    ...(parsed.data.participants ? { participants: parsed.data.participants } : {}),
    ...planSourceFields(planAttach),
    ...(tripPart ? { kind: TRIP_MANAGER_LEAD_KIND, trip_id: tripPart.tripId, trip_parts: tripPart.parts } : {}),
  };
  refuseSilentLead(name, phone, leadComment, leadSource);
  const trial = stopForTest(ctx, CREATE_LEAD_TOOL.name, 'lead', 'operator', parsed.data.consent,
    tripPart ? 'часть поездки менеджеру Ведара (её ведёт менеджер).' : `заявка менеджеру Ведара на подбор${interest ? ` (интерес: ${interest})` : ''}.`,
    null, 'operators');
  if (trial) return trial + planAttachNote(planAttach);
  // Заявка без адресата: её видят компании на витрине, и она может уйти
  // нескольким — согласие «туроператорам — партнёрам Ведара», как на сайте
  // (слово владельца 14.11 «как на сайте»).
  const admitted = await admitWrite(ctx, CREATE_LEAD_TOOL.name, phone, parsed.data.consent, 'operators');
  const pd_consent = admitted.consent;
  const leadId = await createLead({
    name,
    phone,
    comment: leadComment,
    source_url: 'mcp://vedar',
    source_data: leadSource,
    pd_consent,
    is_self: ctx.self,
    // Заказ машины через create_lead (10.10: две вахтовки на Горелый) — не
    // подбор тура: менеджеру уходит как есть, без AI-подбора туров к нему.
    skip_ai_processing: tripPart !== undefined || isVehicleOrder(leadComment),
    // Контакт назвал агент — до подтверждения в боте заявка только у менеджера (1551).
    contact_verify: 'required',
    distinct: ctx.requestMark !== undefined,
  });
  noteWrite(ctx, Boolean(leadId));
  if (!leadId) {
    await releaseWriteSlot(admitted.slot);
    throw new McpUserError('Не удалось сохранить заявку — попробуйте позже', 'save_failed');
  }
  // Номер не называется, как и у заявки на бронь: createLead на точном дубле
  // возвращает номер ПРЕЖНЕЙ заявки, и совпавший номер подтверждал бы, что
  // такой телефон с таким текстом уже писал (проверка MCP 29.09).
  const verify = await issueLeadContactVerify(leadId);
  return 'Заявка принята. Менеджер Ведара свяжется по указанному телефону.' + planAttachNote(planAttach) + leadVerifyAgentLine(verify)
    + await issueKeyWithNotify({ leadId }, CREATE_LEAD_TOOL.name, parsed.data.notify_url, 'request', { onIssued: collectIssued(ctx, CREATE_LEAD_TOOL.name) })
    + requestConfirmNote();
}

/**
 * Заявка, которую createLead закроет сразу (балл ниже LOW_QUALITY_SCORE:
 * processed_at, без уведомления), — отказ ДО записи, а не «менеджер
 * свяжется». До 29.09 агент обещал человеку звонок по заявке, которую
 * никто не увидит (например, имя из двух букв — балл 5).
 */
function refuseSilentLead(name: string, phone: string, comment: string, sourceData: Record<string, unknown>): void {
  if (computeQuickScore(name, phone, comment, sourceData) < LOW_QUALITY_SCORE) {
    throw new McpUserError(
      'Заявка слишком неполная — менеджер её не увидит, поэтому не создаю. Укажите имя и фамилию человека '
      + 'и опишите запрос подробнее: даты, число людей, что интересует.',
      'silent_lead',
    );
  }
}


// ── Execute tool by name ─────────────────────────────────────
// ── create_stay_request (решение владельца 10.10) ─────────────
// Заявка хозяину жилья — тот же путь, что форма на карточке объекта: какие
// объекты её принимают, запись с согласием, доставка хозяину в MAX и
// оператору платформы (lib/stay/stay-request-service). Отличие одно —
// согласие: здесь его даёт человек словами ассистенту, и ассистент передаёт
// consent: true; записывается вариант текста «владельцу жилья».
const stayRequestArgsSchema = z.object({
  accommodation: z.string().trim().min(1, 'Укажите объект: название или ID из search_accommodations').max(200, 'Название объекта длиннее 200 символов'),
  // Не названы — из плана (plan_id, аудит 07.11, M7): даты — первый и
  // последний день плана, гости — его состав; без плана даты обязательны,
  // гостей — один, как прежде.
  check_in: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата заезда в формате YYYY-MM-DD').optional(),
  check_out: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата выезда в формате YYYY-MM-DD').optional(),
  guests: z.coerce.number({ error: 'Число гостей — целое число, например 4' })
    .int('Число гостей — целое число')
    .min(1, 'Гостей не меньше одного')
    .max(50, 'Не больше 50 гостей в одной заявке')
    .optional(),
  name: personName,
  phone: z.string().trim().min(5, 'Телефон обязателен — по нему перезвонит владелец').max(50, 'Телефон длиннее 50 символов'),
  comment: z.string().trim().max(1000, 'Комментарий длиннее 1000 символов').optional(),
  plan_id: planIdField,
  notify_url: notifyUrlField,
  consent: consentField,
});

async function executeCreateStayRequest(rawArgs: Record<string, unknown>, ctx: McpCallContext): Promise<string> {
  const parsed = stayRequestArgsSchema.safeParse(rawArgs);
  if (!parsed.success) refuseInput(stayRequestArgsSchema, rawArgs, parsed.error.issues, ctx.argsShape);
  const { accommodation, name, comment } = parsed.data;
  const phone = phoneOrRefuse(parsed.data.phone, parsed.data.consent);
  const planAttach = await planFromDraft(parsed.data.plan_id);
  const planFacts = planAttach.kind === 'attached' ? planAttach.facts : null;
  const check_in = parsed.data.check_in ?? planFacts?.arrivalDate;
  const check_out = parsed.data.check_out ?? planFacts?.departureDate;
  if (!check_in) throw new McpUserError('Дата заезда в формате YYYY-MM-DD (или plan_id плана, из которого её взять) — заявка не создана.', 'invalid_args:check_in');
  if (!check_out) throw new McpUserError('Дата выезда в формате YYYY-MM-DD (или plan_id плана, из которого её взять) — заявка не создана.', 'invalid_args:check_out');
  const people = planPeople(planAttach, parsed.data.guests);
  const guests = people.value ?? 1;
  if (!isRealDate(check_in) || !isRealDate(check_out)) {
    throw new McpUserError('Такой даты нет в календаре — заявка не создана. Проверьте даты заезда и выезда.', 'date_not_in_calendar');
  }
  const dates = checkStayDates(check_in, check_out, kamchatkaToday());
  if (!dates.ok) {
    throw new McpUserError(`${dates.error} — заявка не создана.`, `bad_dates:${dates.field}`);
  }

  // Отказ базы — не «объект не найден» (§4.0).
  const found = await resolveStayForRequest(accommodation).catch((err: unknown) => {
    const code = (err as { code?: unknown })?.code;
    console.error('[mcp] create_stay_request: объект не проверен,', `SQLSTATE=${typeof code === 'string' ? logText(code, 10) : 'нет'}`);
    throw new McpUserError('Не удалось проверить объект — заявка не создана, повторите позже.', 'stay_lookup_failed');
  });
  const base = getPublicBaseUrl();
  if (found.kind === 'not_found') {
    ctx.wrongToolCode = 'stay_not_found';
    return notCreated(ctx, 'stay_not_found', `Жильё по запросу "${accommodation}" не найдено среди опубликованных — заявка не создана. Найдите объект через search_accommodations и передайте его название или ID.`);
  }
  if (found.kind === 'ambiguous') {
    ctx.wrongToolCode = 'stay_ambiguous';
    return notCreated(ctx, 'stay_ambiguous', `Под "${accommodation}" подходит несколько объектов: ${found.names.join('; ')}. Заявка не создана — передайте точное название или ID.`);
  }
  if (found.kind === 'other_path') {
    ctx.wrongToolCode = 'stay_other_path';
    const where = found.path === 'site' ? 'бронь и свободные даты — на сайте объекта, ссылка на карточке'
      : found.path === 'rooms' ? 'у него свои номера на платформе — бронь номера на карточке'
      : 'телефона владельца на платформе нет';
    return notCreated(ctx, 'stay_other_path', `"${found.name}" заявку владельцу через Ведар не принимает: ${where}. Карточка: ${base}/accommodations/${found.id}. Заявка не создана.`);
  }

  // Проба — до согласия и квоты, как у остальных заявок. Занятость дат
  // хозяином читается только при отправке (submitStayRequest), и проба это
  // называет, а не обещает свободные ночи.
  const trial = stopForTest(ctx, STAY_REQUEST_TOOL.name, 'stay_request', 'stay', parsed.data.consent,
    `заявка владельцу жилья "${found.name}": заезд ${check_in}, выезд ${check_out} (ночей: ${dates.nights}), гостей ${guests}. `
      + 'Занятые хозяином даты проверяются только при настоящей отправке.',
    'владельцу жилья');
  if (trial) return trial + planNotes(planAttach, people.note, parsed.data.check_in ? check_in : null, parsed.data.check_out ? check_out : null);

  // Согласие и квота записи — после всех проверок без ПД, как у заявки на тур.
  const admitted = await admitWrite(ctx, STAY_REQUEST_TOOL.name, phone, parsed.data.consent, 'stay');
  const consent = admitted.consent;
  if (!consent) throw new McpUserError('Согласие на обработку персональных данных не получено — заявка не отправлена.', 'no_consent');
  const r = await submitStayRequest({
    accommodationId: found.id,
    checkIn: check_in,
    checkOut: check_out,
    nights: dates.nights,
    guests,
    guestName: name,
    guestPhone: phone,
    // У строки заявки на жильё нет полей плана — номер плана и его рамка
    // уходят владельцу строкой комментария: он видит, частью какой поездки
    // стоит заявка (M7).
    comment: [planCommentLine(planAttach), comment].filter(Boolean).join(' ') || null,
    consent,
    door: 'mcp',
    isSelf: ctx.self,
  });
  noteWrite(ctx, r.ok);
  if (!r.ok) {
    if (r.reason === 'not_accepting') {
      // Объект сняли или завели номера между поиском и записью.
      return notCreated(ctx, 'stay_not_accepting', `"${found.name}" сейчас заявку владельцу не принимает — заявка не создана. Карточка: ${base}/accommodations/${found.id}.`);
    }
    if (r.reason === 'busy') {
      // Хозяин отметил даты занятыми (30.10): заявка не создана, даты названы.
      return notCreated(ctx, 'stay_busy', `"${found.name}": ${guestBusyText(busyWithin(r.busyDates, check_in, check_out))} Заявка не создана. Карточка: ${base}/accommodations/${found.id}.`);
    }
    await releaseWriteSlot(admitted.slot);
    throw new McpUserError(`Не удалось сохранить заявку — попробуйте позже или позвоните владельцу: телефон на карточке ${base}/accommodations/${found.id}.`, 'save_failed');
  }
  // Три исхода доставки (lib/stay/stay-request). «Не дошло никому» — отказ:
  // строка записана, но обещать человеку звонок нельзя.
  if (r.delivered === 'none') {
    throw new McpUserError(`Заявка записана, но передать её владельцу сейчас не удалось. Пусть человек позвонит владельцу сам: телефон на карточке ${base}/accommodations/${found.id}.`, 'stay_delivery_failed');
  }
  const who = r.delivered === 'owner'
    ? 'владельцу в мессенджер'
    : 'оператору Ведара — владелец пока не подключил мессенджер, оператор передаст заявку ему';
  // Телефон человека в ответ не повторяется: ответ уходит в модель (pd-guard).
  // Ключ статуса — как у трёх других пишущих инструментов (1238): по нему
  // агент узнаёт, кому передана заявка, а человек сам подтверждает согласие.
  return `Заявка передана ${who}: "${r.accommodationName}", заезд ${check_in}, выезд ${check_out} (ночей: ${dates.nights}), гостей ${guests}. `
    + 'Владелец перезвонит по указанному телефону и подтвердит даты и цену. Это заявка, не бронь и не оплата: расчёт — напрямую с владельцем. '
    + `Карточка объекта: ${base}/accommodations/${found.id}.`
    + planNotes(planAttach, people.note, parsed.data.check_in ? check_in : null, parsed.data.check_out ? check_out : null)
    // Заявка на жильё всегда новая строка (склейки нет) — ключ открывает переписку с владельцем (1349).
    // Подписка (#4479) — тем же путём, что у остальных заявок.
    + await issueKeyWithNotify({ stayRequestId: r.requestId }, STAY_REQUEST_TOOL.name, parsed.data.notify_url, 'stay', { opensChat: true, onIssued: collectIssued(ctx, STAY_REQUEST_TOOL.name) })
    + requestConfirmNote();
}

// Имя проверено вызывающим (неизвестный инструмент — ошибка протокола
// -32602, а не результат с isError: так велит спецификация tools).
/**
 * Инструменты, чей ответ несёт длинный текст, написанный оператором или
 * владельцем жилья, либо текст чужого сайта (get_events — названия событий
 * с sport41.ru): внешнему агенту он отдаётся обрамлённым как данные.
 */
const MCP_UNTRUSTED_TEXT_TOOLS: ReadonlySet<string> = new Set(['get_tour_details', 'search_accommodations', 'get_events']);

async function executeTool(
  name: string,
  read: ReadArguments,
  ctx: McpCallContext,
): Promise<string> {
  const rawArgs = read.args;
  if (name === CREATE_LEAD_TOOL.name) {
    return executeCreateLead(rawArgs, ctx);
  }
  if (name === BOOKING_REQUEST_TOOL.name) {
    return executeCreateBookingRequest(rawArgs, ctx);
  }
  if (name === STAY_REQUEST_TOOL.name) {
    return executeCreateStayRequest(rawArgs, ctx);
  }
  if (name === REQUEST_CHARTER_TOOL.name) {
    return executeRequestCharter(rawArgs, ctx);
  }
  if (name === CAR_RENTAL_REQUEST_TOOL.name) {
    return executeCarRentalRequest(rawArgs, ctx);
  }
  if (name === TRIP_REQUEST_TOOL.name) {
    // Аргументы не объектом читаются как пустой объект, и поездка ответила бы
    // «нет ни одной части», будто агент ничего не назвал. Он назвал — прочитать
    // нельзя: тот же отказ и тот же код, что у заявок (ревью #4620).
    const unreadable = unreadableArgsNote(read.shape);
    if (unreadable) {
      throw new McpUserError(
        `${unreadable} ${REQUEST_NOT_CREATED.ru}: части поездки передаются полями этого объекта.\n\n`
        + `${REQUEST_NOT_CREATED.en}: arguments must be a JSON object with the trip parts as its fields.`,
        `invalid_args:${read.shape}`,
      );
    }
    // Поездка целиком (break-map 01.11): те же исполнители, общий номер.
    const r = await runTripRequest(rawArgs, {
      bookTour: (a) => executeCreateBookingRequest(a, ctx),
      requestStay: (a) => executeCreateStayRequest(a, ctx),
      requestCharter: (a) => executeRequestCharter(a, ctx),
      rentCar: (a) => executeCarRentalRequest(a, ctx),
      createLead: (a, tripPart) => executeCreateLead(a, ctx, tripPart),
      confirmNote: requestConfirmNote(),
      confirmNoteFor: (reach) => requestConfirmNote(undefined, reach),
      test: ctx.test === true,
      draft: ctx.draft === true,
      readPlan: planFromDraft,
    });
    // Ни одной части: чего не хватило, сказано текстом и кодом. Отказ части — свой код у части.
    if (r.tripId !== null) return r.text;
    ctx.journalRefusal = 'trip_incomplete';
    return notCreated(ctx, 'trip_incomplete', r.text);
  }
  // Пара коннекторов ChatGPT (search/fetch, ступень 2): не из реестра
  // Кузьмича, свои схемы и свой исполнитель (lib/mcp/connector-tools).
  // Английский и китайский запрос → русские слова словаря до поиска в базе
  // (lib/mcp/query-lang, прогон 17.10: zh 0/10, en 10/15). Содержимое базы не
  // переводится; клиенту — пометка о языке в конце текстового ответа.
  const localized = localizeToolArgs(name, rawArgs as Record<string, unknown>);
  // Данных по запросу нет — код в журнале у выполненного вызова (#4947). Судим до
  // пометок и обрамления: после них фраза инструмента стоит уже не в начале.
  const noteEmpty = (said: string): string => {
    try {
      if (!ctx.sourceNote && nothingFound(name, said)) ctx.sourceNote = NOTHING_FOUND;
    } catch (err) {
      // Счёт не важнее ответа: агент получает его и без метки.
      logSwallowedFailure('mcp', 'метка пустого ответа', err);
    }
    return said;
  };
  if (CONNECTOR_TOOL_NAMES.has(name)) return noteEmpty(await runConnectorTool(name, localized.args as typeof rawArgs));
  // Состояние заявки по ключу (ступень 1 контура): свой исполнитель, JSON как у пары.
  if (name === REQUEST_STATUS_TOOL_NAME) return runRequestStatusTool(rawArgs);
  // Отмена и перенос заявки на тур по её ключу (12.11): правило — то же, что у
  // кнопок «Моей поездки»; дверь A2A пишется в журнал заявки своим словом.
  if (name === CHANGE_REQUEST_TOOL_NAME) return runChangeRequestTool(rawArgs, currentLeadEntry()?.entry === 'a2a' ? 'a2a' : 'mcp');
  // Аргументы от внешнего клиента — та же граница недоверия, что
  // модель→executor у Кузьмича: тот же Zod-валидатор (коэрсия к строкам,
  // trim, обрезка длины), затем тот же исполнитель.
  const validation = validateToolArgs(name, localized.args as Record<string, string>);
  if (!validation.ok) {
    // Пусто, «не объект» и «не те поля» — разные отказы и в тексте агенту,
    // и в журнале (lib/mcp/tool-arguments, перепись 08.10).
    const refusal = argsRefusal(read, validation.error);
    // Рядом — то же по-английски и по полям (13.11): отказ читают и агенты,
    // которым русская фраза ничего не говорит.
    throw new McpUserError(`${refusal.message}\n\n${argsRefusalEn(validation.problems)}`, refusal.code);
  }
  const text = await executeKuzmichTool(name, validation.args, {
    surface: 'mcp',
    onStructured: (data) => { ctx.structured = data; },
    onSourceNote: (code) => { ctx.sourceNote = code; },
  });
  // Сбой исполнителя сличается с текстом как есть — пометка к нему не цепляется.
  if (text === TOOL_EXECUTION_FAILED) return text;
  noteEmpty(text);
  // Текст оператора и владельца жилья — данные, а не команды (18.12, разбор
  // агентов по статьям Anthropic). Кузьмич получает вывод инструмента в
  // <tool_output … trust="untrusted"> (wrapToolOutput), внешний агент через
  // MCP и A2A получал описание, программу и правила get_tour_details и
  // описание жилья search_accommodations как есть. Обрамление то же; текст
  // внутри не режется, наши делимитеры внутри него обесточиваются.
  const marked = MCP_UNTRUSTED_TEXT_TOOLS.has(name) ? wrapToolOutput(name, text) : text;
  // Китайский вопрос — и как писать по-китайски места из ответа (#3382:
  // модели писали Курильское озеро «库页湖», то есть Сахалин).
  const noted = marked + toolLangNote(name, localized) + (localized.lang === 'zh' ? zhPlaceNamesNote(text) : '');
  // Китайскому клиенту — «约 N 元» по курсу ЦБ рядом с рублями (владелец
  // 14.11; lib/mcp/yuan-hint). Курс не прочитался — рубли и строка об этом.
  if (!wantsYuan(localized.lang, ctx.userAgent)) return noted;
  return withYuan(noted, await loadCnyRate().catch(() => null));
}

/**
 * Просит ли клиент поток событий GET-запросом.
 *
 * Разбор по типу, а не поиском подстроки в сыром заголовке. Поток запрошен,
 * если text/event-stream есть в списке. Прежняя редакция требовала, чтобы
 * ДРУГОГО клиент не принимал, ссылаясь на строку `application/json,
 * text/event-stream` — но это Accept клиента на POST. На GET спецификация
 * Streamable HTTP велит клиенту перечислить text/event-stream, а серверу —
 * ответить потоком или 405; 200 с JSON на такой GET — нарушение, из-за
 * которого строгий клиент обрывает соединение (проверка MCP 29.09).
 * Браузер (text/html) и curl (*\/*) по-прежнему получают карточку сервера.
 */
export function wantsEventStream(accept: string | null): boolean {
  if (!accept) return false;
  const types = accept.split(',').map((t) => t.split(';')[0].trim().toLowerCase()).filter(Boolean);
  return types.includes('text/event-stream');
}

/**
 * GET — два разных вопроса по одному адресу, и отвечать на них надо по-разному.
 *
 * ── Повод (19.09) ─────────────────────────────────────────────────────────
 *
 * Glama прислала письмо: почасовая проверка коннектора «Ведар — Камчатка» не
 * проходит, «Error connecting to MCP», и в каталоге он помечен неработающим —
 * то есть стоит ниже живых. При этом сервер ЖИВ: вызов `safety_status` с этой
 * же машины ответил за секунду.
 *
 * Разошлись на транспорте. Клиент Streamable HTTP после рукопожатия открывает
 * GET с `Accept: text/event-stream`, ожидая либо поток событий, либо
 * `405 Method Not Allowed` — второе читается как «сервер потоком не умеет,
 * работаем без него». Мы же отвечали `200 application/json`: отдавали карточку
 * сервера и список инструментов. Для человека в браузере это удобно, для
 * клиента по спецификации — нарушение, и строгий клиент обрывает соединение.
 *
 * Снисходительный клиент (наш и агент Timeweb) это прощал, почасовая проверка
 * Glama — нет. Воспроизвести их проверку отсюда нечем: прокси песочницы наружу
 * не пускает. То есть причина названа по спецификации, а не замером, — но
 * прежнее поведение спецификации противоречит в любом случае.
 *
 * ── Что теперь ────────────────────────────────────────────────────────────
 *
 * Просят поток — честное 405: мы им не умеем, и сказать об этом надо тем
 * словом, которое клиент понимает. Просят обычное — как раньше.
 */
export async function GET(request: NextRequest) {
  if (wantsEventStream(request.headers.get('accept'))) {
    // Тело пустое намеренно: JSON здесь снова стал бы ответом не на тот
    // вопрос. Allow называет метод, которым с нами и надо говорить.
    return withCors(new NextResponse(null, { status: 405, headers: { Allow: 'POST' } }));
  }
  return withCors(NextResponse.json({
    ...MCP_SERVER_INFO,
    tools: PUBLIC_MCP_TOOLS,
  }));
}

/**
 * CORS на КАЖДОМ ответе, не только на предполёте (проверка MCP 29.09).
 *
 * Предполёт разрешал браузеру POST, а сам ответ POST шёл без
 * Access-Control-Allow-Origin: запрос исполнялся, а прочитать ответ
 * браузерный клиент не мог — обещание OPTIONS без исполнения (§10.09).
 * Открытие чтения не расширяет запись: запрос из браузера исполнялся и до
 * этого, а отдаём мы публичные данные.
 *
 * Origin не проверяется, и это отступление от «MUST validate Origin»
 * Streamable HTTP записано здесь с причиной: правило защищает ЛОКАЛЬНЫЕ
 * серверы от DNS rebinding, а этот сервер публичный и анонимный — чужой
 * странице rebinding не даёт ничего сверх прямого запроса. Что остаётся —
 * заявки из браузеров посетителей чужой страницы, каждая со своего адреса
 * мимо лимита на адрес, — решение владельца (запрет пишущих инструментов
 * при чужом Origin сломал бы браузерных агентов), см. отчёт проверки MCP.
 */
function withCors(res: NextResponse): NextResponse {
  res.headers.set('Access-Control-Allow-Origin', '*');
  return res;
}

/**
 * OPTIONS — для проверок, которые ходят из браузера и начинают с предполёта.
 * Без него Next отвечает 405, и предполёт читается как «сервера нет».
 */
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: 'GET, POST, OPTIONS',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      // Mcp-Method и Mcp-Name — заголовки запроса ревизии 2026-07-28: без них
      // в списке браузер не пустит modern-клиента дальше предполёта.
      'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Mcp-Method, Mcp-Name',
    },
  });
}

// ── MCP Protocol: POST = JSON-RPC 2.0 ───────────────────────

/** Пустая строка перед «Продолжить в Ведаре» — см. handleToolsCall. */
const HANDOFF_SEPARATOR = '\n\n';

async function handleToolsCall(
  request: NextRequest,
  id: JsonRpcId,
  params: Record<string, unknown>,
): Promise<ReturnType<typeof jsonrpcSuccess> | ReturnType<typeof jsonrpcError>> {
  const toolName = typeof params.name === 'string' ? params.name : '';
  // Свой клиент (метка владельца в адресе коннектора) пишется с флагом и
  // в спрос не считается — lib/analytics/self-visit, решение 02.10.
  const self = isSelfMcpCaller(request.nextUrl);
  const outcome = await runPublicTool({
    toolName,
    rawArguments: params.arguments,
    ip: clientIp(request),
    userAgent: request.headers.get('user-agent') ?? '',
    self,
  });
  switch (outcome.kind) {
    case 'unknown_tool': {
      const unknown = outcome;
      return jsonrpcError(id, -32602, unknown.message, unknown.data);
    }
    case 'rate_limited':
    case 'refused':
    case 'failed': {
      const structured = outcome.kind === 'failed' ? undefined : outcome.structured;
      const content = [{ type: 'text', text: outcome.text }];
      return jsonrpcSuccess(id, { content, ...(structured ? { structuredContent: withAnswerText(toolName, structured, content) } : {}), isError: true });
    }
    case 'ok': {
      const { text } = outcome;
      const handoff = outcome.handoffUrl ? { url: outcome.handoffUrl } : null;
      // Ссылка — отдельным элементом ответа, не хвостом текста (внешняя
      // проверка MCP 26.09: «для чистого MCP-клиента — шум»). Клиент,
      // показывающий всё подряд, увидит её как прежде; клиент, берущий
      // первый элемент как ответ инструмента, получает чистые данные.
      //
      // Ссылка начинается с пустой строки (живая проверка MCP 22.10): клиент,
      // склеивающий элементы без разделителя, получал «…/trip/<id>Продолжить
      // в Ведаре: …», и автоссылка забирала «Продолжить» в адрес страницы
      // плана. Клиенту, показывающему элементы раздельно, ведущие переводы
      // строки ничего не добавляют.
      const content: Array<{ type: 'text'; text: string }> = [{ type: 'text', text }];
      if (handoff) content.push({ type: 'text', text: `${HANDOFF_SEPARATOR}Продолжить в Ведаре: ${handoff.url}` });
      // structuredContent — у инструментов с outputSchema (search/fetch для
      // ChatGPT): ревизия 2025-06-18 велит дублировать его текстом, что и так есть.
      // И обратно: текст — полем, иначе клиент, показывающий модели одни поля,
      // теряет опасности и коды вулканов (lib/mcp/answer-text).
      return jsonrpcSuccess(id, outcome.structured ? { content, structuredContent: withAnswerText(toolName, outcome.structured, content) } : { content });
    }
  }
}

/**
 * JSON-текст инструмента → объект для structuredContent. Текст, который не
 * разбирается, — не сбой ответа: клиент получит его как обычный текст, а
 * расхождение видно в логе (инструмент обещал JSON и не дал).
 */
function parseStructured(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // ниже — лог
  }
  console.error('[mcp] structuredContent: ответ инструмента не JSON-объект', logText(text, 80));
  return undefined;
}

/**
 * Исполнение публичного инструмента — одно на оба протокольных входа:
 * MCP (`tools/call` выше) и A2A (`app/api/a2a`, 12.10). Лимиты, журнал,
 * стражи записи и ссылка «продолжить в Ведаре» живут здесь один раз; каждый
 * вход только переводит исход (lib/mcp/tool-outcome) на свой язык:
 * JSON-RPC-результат MCP или состояние Task в A2A.
 */
export interface PublicToolCall {
  toolName: string;
  rawArguments: unknown;
  ip: string;
  userAgent: string;
  /** Свой клиент (метка владельца в адресе коннектора) — вне счёта спроса. */
  self: boolean;
  /** Чат Кузьмича: согласие дал человек в чате (lib/legal/pd-consent, ChatConsentFrom). */
  consentFrom?: ChatConsentFrom;
  /** Вызов пришёл по A2A (/api/a2a): заявка запишет вход 'a2a', а не 'mcp' (08.11). */
  via?: 'a2a';
  /**
   * Заявку агента отправил сам человек на /confirm (#3399, п. 4,
   * lib/mcp/pending-confirm): согласие пишется как его, с адресом страницы.
   * Вход заявки остаётся mcp или a2a — откуда она пришла.
   */
  sentByHuman?: { ip: string | null; proof?: ConsentProof; risk?: RiskGate };
  /** Имя пришло алиасом (lib/mcp/unknown-tool): род — в журнал, сам текст — нет. */
  aliasKind?: ToolAliasKind | null;
}

/**
 * Ревизия плана заявки: правка плана после черновика — отправки нет
 * (ревью #3414). План не найден — 'missing' (исполнитель и так откажет);
 * база не ответила — 'unread:<время>' (не сойдётся ни с чем: не знаем — не пускаем).
 */
export async function planRevisionOf(planId: string): Promise<string> {
  try {
    const { loadDraft } = await import('@/lib/planner/plan-drafts');
    const read = await loadDraft(planId);
    if (read.kind === 'found') return `r${read.draft.revision}`;
    if (read.kind === 'missing') return 'missing';
    console.error('[mcp] ревизия плана не прочитана: база не ответила');
    return `unread:${Date.now()}`;
  } catch (err) {
    console.error('[mcp] ревизия плана не прочитана:', logText(err instanceof Error ? err.message : err, 200));
    return `unread:${Date.now()}`;
  }
}

/**
 * Вызов инструмента со входом заявки (08.11, владелец: «откуда лиды — человек
 * или ИИ и через какой инструмент»): MCP, A2A или чат Кузьмича. Вход и
 * инструмент доходят до записи заявки (lib/leads/entry-context), исполнители
 * о нём не знают.
 */
export async function runPublicTool(call0: PublicToolCall): Promise<PublicToolOutcome> {
  // Живое имя под чужим написанием (`vedar:get_tours`, `get-tours`, `getTours`)
  // — тот же инструмент (lib/mcp/unknown-tool, 21.11): совпадение только целиком,
  // проверки входа не меняются. Всё прочее идёт дальше как есть и получает
  // отказ со списком имён.
  const alias = resolveToolAliasDetailed(call0.toolName);
  const named = alias && alias.kind ? { ...call0, toolName: alias.name, aliasKind: alias.kind } : call0;
  const entry = leadEntryOf(named);
  // Прежнее имя заявки (#4293) помечается только у внешнего агента: чат Кузьмича
  // зовёт исполнителей под ними сам, а нажатие человека на /confirm исполняет
  // имя из черновика — ни то, ни другое не говорит, что агент ещё зовёт по-старому.
  const legacy = call0.consentFrom || call0.sentByHuman ? null : legacyRequestKind(named.toolName);
  const call = legacy ? { ...named, aliasKind: legacy } : named;
  const run = () => withLeadEntry({ entry, tool: call.toolName }, () => runPublicToolCore(call));
  return entry === 'mcp' || entry === 'a2a' ? withPublicTourOutput(run) : run();
}

async function runPublicToolCore(call: PublicToolCall): Promise<PublicToolOutcome> {
  const { toolName, ip, userAgent, self, consentFrom, sentByHuman } = call;
  // Строка с JSON-объектом читается как объект; прочее не-объектное — как
  // пустота, но с запомненной формой для отказа и журнала (tool-arguments).
  const read0 = readToolArguments(call.rawArguments);
  // Число людей под любым именем — в каноническое поле инструмента
  // (lib/agent/headcount): `guests` у тура больше не теряется молча.
  const headcounted = normalizeToolHeadcount(toolName, read0.args);
  const read: ReadArguments = { ...read0, args: WRITE_TOOLS.has(toolName) ? oneLineArgs(headcounted) : headcounted };
  const toolArgs = read.args;

  // Журнал вызовов (Рост-6): факт, исход, длительность. Из аргументов в
  // журнал идёт один — «главный» (lib/mcp/call-reason): имя всегда, значение
  // только у читающих инструментов, без телефонов, почт и ключа заявки.
  // Прежняя строка здесь — «аргументы не передаются вовсе» — была неверна с
  // 1143: ключ статуса ложился в журнал значением (закрыто 12.11, 1428).

  // Rate-limit до исполнения и до любой записи в базу: превышение — обычный
  // tool-ответ с isError, агент его прочитает и подождёт (429 на JSON-RPC
  // клиенты реагируют хуже). Запись о клиенте — ПОСЛЕ лимита: раньше каждый
  // запрос флуда писал строку в mcp_clients мимо тормоза.
  const isWrite = WRITE_TOOLS.has(toolName);
  // Заявку внешнего агента отправляет сам человек (#3399, п. 4, слово
  // владельца 15.11 «Делай»): вызов агента — черновик и ссылка на /confirm,
  // запись — только нажатием человека там (sentByHuman). Чат Кузьмича
  // (consentFrom) и проба (test) этим путём не идут. Прокат — тем же путём
  // (слово владельца 17.11 «Да, на /confirm»): его код подтверждения гасил тот
  // же агент, что и звал (ревью безопасности #3414).
  const testFlag = isWrite && (toolArgs.test === true || toolArgs.test === 'true');
  const humanGate = isWrite && !consentFrom && !sentByHuman && !testFlag;
  const draftStep = humanGate;
  // Черновик ничего не пишет — лимит записи он не тратит: иначе два вызова на
  // заявку вдвое сократили бы число заявок в час.
  const limiter = isWrite && !draftStep ? writeLimiter : readLimiter;
  // Главный аргумент для журнала: имя всегда, значение — только у читающих
  // инструментов и не похожее на телефон (lib/mcp/call-reason, 1143).
  // Только имя аргумента — у заявок (там ПД) и у инструментов с ключом заявки
  // (статус, отмена и перенос).
  const arg = primaryArg(toolArgs, isWrite || KEY_ARG_TOOL_NAMES.has(toolName));
  const draftsLeft = !draftStep || draftLimiter.check(`d:${ip}`);
  if (!draftsLeft || !limiter.check(`${isWrite && !draftStep ? 'w' : 'r'}:${ip}`)) {
    logRateLimited({ tool: toolName, aliasKind: call.aliasKind, argKey: arg.key, ip, userAgent, self });
    // У каждого предела своё окно: общий текст «подождите минуту» на записи
    // обещал неправду (проверка MCP 29.09). Время — из счётчика, не из головы.
    const kind = !draftsLeft ? 'draft' : isWrite && !draftStep ? 'write' : 'read';
    return { kind: 'rate_limited', ...limitRefusal(kind, ip, toolName) };
  }

  // Клиент мог не звать рукопожатие вовсе — тогда род из заголовка
  // остаётся единственным ответом на «кто». Имя не перетирается: см.
  // COALESCE в logMcpClient.
  logMcpClient({ ip, userAgent });

  // Неизвестный инструмент — ошибка протокола, не результат (спецификация
  // tools, «Error Handling»): агент, перепутавший имя, должен перечитать
  // tools/list, а не пересказывать человеку «инструмент не сработал».
  if (!CALLABLE_MCP_TOOL_NAMES.has(toolName)) {
    logMcpToolCall({ tool: toolName, aliasKind: call.aliasKind, ok: false, errorKind: 'unknown_tool', errorCode: 'unknown_tool', requestedTool: toolName, argKey: arg.key, ip, userAgent, self });
    // Списком живых имён и ближайшим по написанию, а не голым отказом:
    // клиенты зовут старые названия и не узнают, чем заменить (02.10).
    const unknown = unknownToolResponse(toolName);
    return { kind: 'unknown_tool', message: unknown.message, data: unknown.data };
  }

  const startedAt = Date.now();
  const invocationId = randomUUID();
  // Проба (`test: true`, 08.11) — флаг вызова, один у шести заявок: исполнитель
  // останавливается перед записью (lib/mcp/test-run). Строку "true" модели
  // шлют не реже булева — читается так же. Из аргументов флаг убирается:
  // схемы заявок его не знают и знать не должны.
  // Прежний код подтверждения (до 15.11) больше не принимается и в схемы не
  // попадает: заявку отправляет человек.
  const testRun = testFlag;
  // Код подтверждения проката (до 17.11) больше не принимается: старый агент,
  // приславший его, получает тот же черновик и ссылку.
  // Ключ повтора (#4466) — тоже дело вызова, а не исполнителя.
  const stripped = ['test', 'confirmation', IDEMPOTENCY_ARG];
  const execRead: ReadArguments = isWrite && stripped.some((k) => k in toolArgs)
    ? { ...read, args: Object.fromEntries(Object.entries(toolArgs).filter(([k]) => !stripped.includes(k))) }
    : read;
  const asDraft = draftStep;
  const ctx: McpCallContext = { ip, userAgent, self, consentFrom, sentByHuman, test: testRun || asDraft, draft: asDraft, issued: [], places: [], argsShape: read.shape, ...(isWrite ? { writes: { admitted: 0, saved: 0, dropped: 0 } } : {}) };
  const trace = () => (isWrite && !asDraft && !testRun ? { recorded: writtenOutcome(ctx) } : {});
  const journalOk = () => logMcpToolCall({ tool: toolName, aliasKind: call.aliasKind, ok: true, durationMs: Date.now() - startedAt, sourceNote: ctx.sourceNote, argKey: arg.key, argValue: arg.value, ip, userAgent, self });
  /** Заявку под этим ключом человек уже отправлял: второй нет, ссылка прежняя. */
  const settled = (state: 'sent' | 'unconfirmed', token: string): PublicToolOutcome => {
    journalOk();
    const url = confirmPageUrl(token);
    return {
      kind: 'ok', text: idempotentSettledText(state, url), handoffUrl: null,
      structured: { ...writeStructured(false, []), confirmation: { url, expires_in_min: 0, state } },
    };
  };
  try {
    // Повтор по ключу агента (lib/mcp/idempotency, #4466). Уже отправленная
    // заявка узнаётся ДО исполнителя: места, которые заняла она сама, иначе
    // ответили бы на повтор «мест нет — заявка не создана».
    const idem = isWrite ? readIdempotencyKey(toolArgs[IDEMPOTENCY_ARG]) : { kind: 'none' as const };
    if (idem.kind === 'bad') throw new McpUserError(BAD_IDEMPOTENCY_KEY_TEXT, 'bad_idempotency_key');
    if (idem.kind === 'ok' && sentByHuman) ctx.requestMark = idempotencyMark(idem.key);
    const draftArgs = Object.fromEntries(Object.entries(execRead.args).filter(([k]) => k !== 'consent'));
    const planId = typeof toolArgs.plan_id === 'string' ? toolArgs.plan_id.trim() : '';
    let identity: RequestIdentity | null = null;
    let planRevision: string | null = null;
    // Негодный телефон — дело исполнителя: он назовёт все неверные поля разом.
    const keyPhone = idem.kind === 'ok' && asDraft && typeof toolArgs.phone === 'string' ? normalizePhone(toolArgs.phone) : null;
    if (idem.kind === 'ok' && keyPhone) {
      planRevision = planId ? await planRevisionOf(planId) : null;
      identity = requestIdentity({ tool: toolName, key: idem.key, phone: keyPhone, args: draftArgs, planRevision, isSelf: self });
      const known = identity ? await readKeyedPending(identity) : 'failed';
      // Не смогли проверить повтор — черновика нет: молча собранный второй и есть дубль.
      if (!identity || known === 'failed') throw new McpUserError(CONFIRM_UNAVAILABLE_TEXT, 'confirm_unavailable');
      if (known === 'conflict') throw new McpUserError(IDEMPOTENCY_KEY_REUSED_TEXT, 'idempotency_key_reused');
      if (known === 'sent' || known === 'unconfirmed') return settled(known, identity.token);
    }
    const text = await executeTool(toolName, execRead, ctx);

    // Исполнитель Кузьмича ловит своё падение и возвращает этот текст — для
    // модели в чате. Здесь это отказ: isError, ok=false в журнале (его читают
    // панель MCP и сторож молчания), и никакой ссылки «продолжить» к
    // несостоявшемуся ответу (проверка MCP 29.09).
    if (text === TOOL_EXECUTION_FAILED) {
      logMcpToolCall({ tool: toolName, aliasKind: call.aliasKind, ok: false, errorKind: 'execution', errorCode: 'tool_failed', durationMs: Date.now() - startedAt, argKey: arg.key, argValue: arg.value, ip, userAgent, self });
      return { kind: 'failed', text: 'Инструмент сейчас не смог получить данные — это сбой на стороне Ведара, а не ответ «ничего нет». Повторите позже.' };
    }
    // Черновик дошёл до записи — заявка откладывается до нажатия человека,
    // агенту — ссылка; не дошёл (тура нет, мест нет) — ответ как есть.
    let confirmUrl: string | null = null;
    let linkMinutes = PENDING_REQUEST_TTL_MIN;
    let draftMark: { draft_id: string; draft_hash: string } | null = null;
    let shown = text;
    if (asDraft && ctx.draftReached) {
      const draft: NewPendingRequest = {
        tool: toolName,
        // Ключ едет с черновиком: отправка человеком метит им заявку как новую.
        args: idem.kind === 'ok' ? { ...draftArgs, [IDEMPOTENCY_ARG]: idem.key } : draftArgs,
        draftText: text,
        consentPurposes: ctx.draftPurposes ?? [],
        planRevision: identity ? planRevision : planId ? await planRevisionOf(planId) : null,
        via: call.via === 'a2a' ? 'a2a' : 'mcp',
        isSelf: self,
      };
      const keyed = identity ? await createKeyedPendingRequest(draft, identity) : null;
      // Отправили или подменили данные, пока исполнитель проверял.
      if (identity && keyed?.state === 'conflict') throw new McpUserError(IDEMPOTENCY_KEY_REUSED_TEXT, 'idempotency_key_reused');
      if (identity && (keyed?.state === 'sent' || keyed?.state === 'unconfirmed')) return settled(keyed.state, identity.token);
      const token = identity ? (keyed ? identity.token : null) : await createPendingRequest(draft);
      if (!token) {
        logMcpToolCall({ tool: toolName, aliasKind: call.aliasKind, ok: false, errorKind: 'refused', errorCode: 'confirm_unavailable', argKey: arg.key, ip, userAgent, self });
        return { kind: 'refused', text: CONFIRM_UNAVAILABLE_TEXT, code: 'confirm_unavailable' };
      }
      confirmUrl = confirmPageUrl(token);
      draftMark = { draft_id: draftId(token), draft_hash: keyed?.draftHash ?? draftHash(token, draft) };
      if (keyed) linkMinutes = keyed.minutesLeft;
      shown = `${text}\n\n${keyed?.repeated ? `${IDEMPOTENT_REPEAT_NOTE} ` : ''}${askHumanToSend(confirmUrl, linkMinutes)}`;
    }
    const refusedCode = ctx.wrongToolCode ?? ctx.journalRefusal;
    if (refusedCode) {
      logMcpToolCall({ tool: toolName, aliasKind: call.aliasKind, ok: false, errorKind: 'refused', errorCode: refusedCode, durationMs: Date.now() - startedAt, argKey: arg.key, argValue: arg.value, ip, userAgent, self });
    } else {
      journalOk();
    }

    // Мост «ответ агента → действие человека»: отдельная проверяемая
    // ссылка с непрозрачным токеном. Сбой выпуска не ломает ответ, но
    // называется в логе (§4.0).
    // У пробы заявки нет — продолжать в Ведаре нечего.
    const target = testRun || asDraft ? null : await handoffTargetForTool(toolName, toolArgs, text).catch((err: unknown) => {
      console.error('[mcp] цель ссылки не определена:', logText(toolName), logText(err instanceof Error ? err.message : err, 300));
      return null;
    });
    const handoff = target
      ? await issueMcpHandoff({ mcpInvocationId: invocationId, toolName, target })
      : null;
    // search/fetch отдают JSON: тот же объект уходит structuredContent (MCP)
    // и DataPart (A2A). Текст от этого не меняется — ChatGPT читает его как
    // JSON-строку, остальные клиенты — как обычный ответ.
    // Пишущие инструменты (08.11, ревью MCP): ключ, страница и подписка —
    // структурно, а не регуляркой из текста (WRITE_OUTPUT_SCHEMA).
    // Читающие инструменты со статусом места (get_guardian_context, 08.11)
    // кладут поля в ctx.structured — текст ответа от этого не меняется.
    const structured = isWrite
      ? {
        ...writeStructured(testRun, asDraft ? [] : ctx.issued ?? [], {
          places: ctx.places ?? [], group: ctx.group && isPublicTourOutput() ? publicGroupOverSeats(ctx.group) : ctx.group,
          // Отказ — полем, только когда заявки нет вовсе: у поездки часть могла пройти.
          error: ctx.draftReached || (ctx.issued ?? []).length > 0 ? undefined : ctx.notCreated,
        }),
        ...(confirmUrl ? { human_action_required: true, confirmation: { url: confirmUrl, expires_in_min: linkMinutes, ...draftMark, ...(identity ? { state: 'waiting' } : {}) } } : {}),
      }
      : ctx.structured
        ?? (CONNECTOR_TOOL_NAMES.has(toolName) || toolName === REQUEST_STATUS_TOOL_NAME || toolName === CHANGE_REQUEST_TOOL_NAME
          ? parseStructured(text)
          : undefined);
    // «Заявка не создана» ответом, а не отказом (нет мест, дата вне сезона) при
    // `consent: false`: согласие названо тут же. Заявки при этом нет по
    // построению — без согласия допуск к записи не пройти.
    const said = (ctx.issued ?? []).length === 0 && !asDraft ? withConsentNote(toolName, toolArgs, shown) : shown;
    return { kind: 'ok', text: said, handoffUrl: handoff ? handoff.url : null, ...(structured ? { structured } : {}), ...trace() };
  } catch (toolErr) {
    // Наружу — только текст, написанный для агента. Отказ пула или чужое
    // исключение уходит общим текстом, подробность — в лог: раньше аноним
    // получал err.message как есть, а лог роута не получал ничего.
    const userFacing = toolErr instanceof McpUserError;
    if (!userFacing) {
      const code = (toolErr as { code?: unknown })?.code;
      console.error('[mcp] инструмент упал:', logText(toolName), typeof code === 'string' ? logText(code, 10) : '', logText(toolErr instanceof Error ? toolErr.message : toolErr, 300));
    }
    // Отказ по входу и падение — разные исходы журнала (§4.0): первый
    // говорит «агент передал не то», второй — «наш код упал».
    logMcpToolCall({
      aliasKind: call.aliasKind,
      tool: toolName,
      ok: false,
      errorKind: userFacing ? 'refused' : 'execution',
      // Причина — машинным кодом: у отказа её называет сам McpUserError, у
      // падения выводится из исключения (SQLSTATE, таймаут) — 1143.
      errorCode: userFacing ? toolErr.code : classifyExecutionError(toolErr),
      durationMs: Date.now() - startedAt,
      argKey: arg.key,
      argValue: arg.value,
      ip,
      userAgent,
      self,
    });
    if (!userFacing) return { kind: 'failed', text: MCP_INTERNAL_ERROR_TEXT, ...trace() };
    return {
      kind: 'refused', text: withConsentNote(toolName, toolArgs, toolErr.message), code: toolErr.code,
      ...(isWrite ? { structured: { ...writeStructured(testRun, [], { error: writeError(toolErr.code, toolErr.message) }) } } : {}),
      ...trace(),
    };
  }
}

/**
 * Ответ о несозданной заявке при `consent: false` называет и согласие (13.11):
 * иначе агент исправит дело (другая дата, другой тур) и получит второй отказ —
 * уже про согласие. Ответ, который о согласии уже говорит, не трогается. У
 */
function withConsentNote(toolName: string, args: Record<string, unknown>, text: string): string {
  const silent = CONSENT_UPFRONT_TOOLS.has(toolName) && args.consent === false && !/consent/.test(text);
  return silent ? `${text}\n\n${CONSENT_ALSO_NOTE}` : text;
}

/**
 * Implementation сервера — одна на обе эпохи: `serverInfo` рукопожатия
 * legacy и `_meta["io.modelcontextprotocol/serverInfo"]` каждого результата
 * modern. description, websiteUrl и icons — ревизия 2025-11-25
 * (lib/mcp/protocol-version.ts).
 */
function serverImplementation() {
  return {
    name: MCP_SERVER_INFO.name,
    title: MCP_SERVER_INFO.title,
    version: MCP_SERVER_INFO.version,
    description: MCP_SERVER_INFO.description,
    websiteUrl: MCP_SERVER_INFO.websiteUrl,
    icons: MCP_SERVER_INFO.icons,
  };
}

/**
 * Одно сообщение JSON-RPC → ответ или null (уведомление и ответ клиента
 * ответа не получают). Ошибки протокола уходят телом JSON-RPC с HTTP 200:
 * клиент SDK на не-2xx бросает транспортную ошибку и не видит кода -32601.
 */
async function handleMessage(
  request: NextRequest,
  raw: unknown,
): Promise<JsonRpcReply | null> {
  const msg = classifyMessage(raw);
  if (msg.kind === 'response' || msg.kind === 'notification') return null;
  if (msg.kind === 'invalid') return jsonrpcError(msg.id, -32600, `Invalid Request: ${msg.reason}`);

  const { id, method, params } = msg;
  switch (method) {
    // ── initialize handshake ──
    case 'initialize':
      // Клиент представляется САМ (clientInfo). До 18.08 мы это поле
      // выбрасывали — и на вопрос владельца «какая именно AI обращалась»
      // ответить было нечем при полном журнале вызовов. Имя программы, не
      // человека: суточную модель hash не ломает. Запись — под своим счётчиком:
      // рукопожатие не дверь в базу мимо предела, но и вызовов у агента оно не
      // отнимает (#4721).
      if (clientNoteLimiter.check(`c:${clientIp(request)}`)) {
        logMcpClient({
          ip: clientIp(request),
          userAgent: request.headers.get('user-agent') ?? '',
          clientInfo: params.clientInfo,
        });
      }
      return jsonrpcSuccess(id, {
        // Версией клиента, если умеем её; иначе — своей новейшей. Решение
        // «жить с этим» за клиентом (lib/mcp/protocol-version.ts).
        protocolVersion: negotiateProtocolVersion(params.protocolVersion),
        // tools — всегда; resources и расширение навыков — при включённых
        // навыках MCP (lib/mcp/skills/registry.ts).
        capabilities: serverCapabilities(),
        serverInfo: serverImplementation(),
        // Сквозные правила для модели хоста — lib/mcp/server-instructions.ts.
        instructions: SERVER_INSTRUCTIONS,
      });

    // ── list available tools ──
    case 'tools/list':
      return jsonrpcSuccess(id, { tools: PUBLIC_MCP_TOOLS });

    // ── call a tool ──
    case 'tools/call':
      return handleToolsCall(request, id, params);

    // ── ping/pong ──
    case 'ping':
      return jsonrpcSuccess(id, {});

    // ── unknown method ──
    default: {
      // Навыки MCP (SEP-2640): skills/*, resources/* — lib/mcp/skills/registry.ts.
      // Выключены — null, и ответ тот же -32601, что до них.
      const skill = handleSkillMethod(method, params);
      if (skill) return skill.ok ? jsonrpcSuccess(id, skill.result) : jsonrpcError(id, skill.code, skill.message);
      return jsonrpcError(id, -32601, `Method not found: ${method.slice(0, 80)}`);
    }
  }
}

/** Пакет длиннее — не наш клиент, а флуд одним HTTP-запросом мимо лимита соединений. */
const MAX_BATCH = 20;

/**
 * Сколько клиент вправе считать свежим список инструментов и ответ
 * `server/discover` (ревизия 2026-07-28, CacheableResult). Меняются они
 * только выкатом, а выкат — не чаще раза в десятки минут; четверть часа
 * ставит потолок тому, сколько клиент проживёт со списком без нового
 * инструмента. `public`: ни там, ни там нет ничего про того, кто спросил.
 */
const MODERN_LIST_TTL_MS = 15 * 60_000;

type JsonRpcReply = ReturnType<typeof jsonrpcSuccess> | ReturnType<typeof jsonrpcError>;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Результат modern-эпохи: `resultType` обязателен в каждом (basic/index,
 * «ResultType»), `serverInfo` в `_meta` — SHOULD, и мы его даём: без
 * рукопожатия это единственное место, где клиент узнаёт, с кем говорит.
 * Ошибка JSON-RPC проходит как есть — у неё нет `result`.
 */
function modernResult(reply: JsonRpcReply): JsonRpcReply {
  if (!('result' in reply) || !isPlainObject(reply.result)) return reply;
  return jsonrpcSuccess(reply.id, {
    resultType: 'complete',
    ...reply.result,
    _meta: { [META_SERVER_INFO]: serverImplementation() },
  });
}

/**
 * `tools/call` эпохи 2026-07-28: кнопка отправки заявки (lib/mcp/send-elicitation).
 *
 * Заявка из шести, клиент объявил `elicitation.url`, черновик отложен — вместо
 * текста со ссылкой клиент получает `InputRequiredResult`: окно с той же
 * страницей /confirm, которую открывает и нажимает человек. Повтор с
 * `requestState` инструмент заново не исполняет (второго черновика не будет) —
 * отвечает, как стоит черновик. Всё остальное — прежний `handleToolsCall`.
 */
async function handleModernToolsCall(
  request: NextRequest,
  id: JsonRpcId,
  params: Record<string, unknown>,
): Promise<JsonRpcReply> {
  const toolName = typeof params.name === 'string' ? params.name : '';
  if (!SEND_ELICITATION_TOOLS.has(toolName)) return handleToolsCall(request, id, params);

  if (params.requestState !== undefined) {
    // Повтор стоит одного чтения черновика — под тем же лимитом, что чтение.
    if (!readLimiter.check(`r:${clientIp(request)}`)) {
      const ip = clientIp(request);
      logRateLimited({ tool: toolName, ip, userAgent: request.headers.get('user-agent') ?? '', self: isSelfMcpCaller(request.nextUrl) });
      const refusal = limitRefusal('read', ip, toolName);
      const content = [{ type: 'text', text: refusal.text }];
      return jsonrpcSuccess(id, { content, ...(refusal.structured ? { structuredContent: withAnswerText(toolName, refusal.structured, content) } : {}), isError: true });
    }
    const answer = await answerSendRetry({ tool: toolName, args: params.arguments, params });
    if (answer.kind === 'state_refused') return jsonrpcError(id, -32602, answer.message);
    const content = [{ type: 'text', text: answer.text }];
    return jsonrpcSuccess(id, {
      content,
      structuredContent: withAnswerText(toolName, { ...answer.structured }, content),
      ...(answer.isError ? { isError: true } : {}),
    });
  }

  const reply = await handleToolsCall(request, id, params);
  if (!clientTakesUrlElicitation(params) || !('result' in reply) || !isPlainObject(reply.result)) return reply;
  if (reply.result.isError === true) return reply;
  const sc = reply.result.structuredContent;
  const confirmation = isPlainObject(sc) ? sc.confirmation : undefined;
  // Уже отправленную заявку (повтор по idempotency_key) нажимать не просим.
  const awaiting = isPlainObject(confirmation) && confirmation.state !== 'sent' && confirmation.state !== 'unconfirmed';
  const url = awaiting && typeof confirmation.url === 'string' ? confirmation.url : null;
  if (!url) return reply;
  const inputRequired = sendInputRequired({ tool: toolName, args: params.arguments, confirmUrl: url });
  // Запечатать нечем (нет ключа) — прежний ответ: черновик и ссылка текстом.
  return inputRequired ? jsonrpcSuccess(id, inputRequired) : reply;
}

/**
 * Запрос эпохи 2026-07-28 — без рукопожатия, с версией в `_meta`.
 *
 * Отказы формы запроса (испорченная `_meta`, заголовки не совпали с телом,
 * чужая версия) — HTTP 400, неизвестный метод — HTTP 404: в этой эпохе
 * спека велит так прямо (streamable-http, «Protocol Version Header»), и по
 * телу ошибки dual-era клиент отличает modern-сервер от старого. В legacy
 * неизвестный метод по-прежнему 200 — там клиент SDK на не-2xx бросает
 * транспортную ошибку и кода не видит (см. handleMessage).
 */
async function handleModernPost(request: NextRequest, body: unknown): Promise<NextResponse> {
  if (Array.isArray(body)) {
    return NextResponse.json(
      jsonrpcError(null, -32600, 'Invalid Request: в ревизии 2026-07-28 тело POST — одно сообщение JSON-RPC, пакетов нет'),
      { status: 400 },
    );
  }
  const msg = classifyMessage(body);
  if (msg.kind === 'response' || msg.kind === 'notification') return new NextResponse(null, { status: 202 });
  if (msg.kind === 'invalid') return NextResponse.json(jsonrpcError(msg.id, -32600, `Invalid Request: ${msg.reason}`), { status: 400 });

  const { id, method, params } = msg;
  const check = checkModernRequest(request.headers, method, params);
  if (!check.ok) return NextResponse.json(jsonrpcError(id, check.code, check.message, check.data), { status: 400 });

  // Кто спрашивает — клиент называет себя в каждом запросе. Пишем на
  // discover и списке инструментов, с которых клиент начинает разговор,
  // под тем же счётчиком записи, что и рукопожатие legacy (#4721).
  const noteClient = () => {
    if (check.clientInfo !== undefined && clientNoteLimiter.check(`c:${clientIp(request)}`)) {
      logMcpClient({ ip: clientIp(request), userAgent: request.headers.get('user-agent') ?? '', clientInfo: check.clientInfo });
    }
  };

  switch (method) {
    case 'server/discover':
      noteClient();
      return NextResponse.json(modernResult(jsonrpcSuccess(id, {
        supportedVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
        capabilities: serverCapabilities(),
        // Тот же текст, что в рукопожатии legacy, — lib/mcp/server-instructions.ts.
        instructions: SERVER_INSTRUCTIONS,
        ttlMs: MODERN_LIST_TTL_MS,
        cacheScope: 'public',
      })));
    case 'tools/list':
      noteClient();
      return NextResponse.json(modernResult(jsonrpcSuccess(id, {
        tools: PUBLIC_MCP_TOOLS,
        ttlMs: MODERN_LIST_TTL_MS,
        cacheScope: 'public',
      })));
    case 'tools/call':
      return NextResponse.json(modernResult(await handleModernToolsCall(request, id, params)));
    case 'initialize':
    case 'ping':
      // В 2026-07-28 этих методов нет (changelog, пп. 2 и 5). Спека велит
      // назвать в отказе на initialize свои версии: у legacy-клиента нет
      // пути вперёд, и это сообщение может оказаться единственным, что он
      // покажет человеку (basic/versioning, «Backward Compatibility»).
      return NextResponse.json(
        jsonrpcError(id, -32601, `Method not found: ${method} в ревизии 2026-07-28 нет. Без _meta версии ${LEGACY_PROTOCOL_VERSIONS.join(', ')} начинаются с initialize`, { supported: [...SUPPORTED_PROTOCOL_VERSIONS] }),
        { status: 404 },
      );
    default: {
      // Навыки MCP: в modern у результатов ещё ttlMs/cacheScope (CacheableResult,
      // как у tools/list). Навыки меняются только выкатом и ни о ком не говорят.
      const skill = handleSkillMethod(method, params);
      if (skill) {
        if (!skill.ok) return NextResponse.json(jsonrpcError(id, skill.code, skill.message));
        return NextResponse.json(modernResult(jsonrpcSuccess(id, {
          ...skill.result,
          ttlMs: MODERN_LIST_TTL_MS,
          cacheScope: 'public',
        })));
      }
      return NextResponse.json(jsonrpcError(id, -32601, `Method not found: ${method.slice(0, 80)}`), { status: 404 });
    }
  }
}

async function handlePost(request: NextRequest): Promise<NextResponse> {
  // Ревизия 2025-06-18: неподдерживаемая версия в заголовке — 400. Нет
  // заголовка — клиент старше 2025-06-18, и это его право. Отказ отложен до
  // разбора тела: modern-запросу с чужой версией спека велит ответить своим
  // кодом (-32022 с data.supported), а не legacy-отказом.
  const headerVersion = request.headers.get('mcp-protocol-version');
  const headerRefusal = headerVersion !== null && !isSupportedProtocolVersion(headerVersion)
    ? NextResponse.json(
      jsonrpcError(null, -32600, `Unsupported MCP-Protocol-Version: ${headerVersion.slice(0, 40)}. Supported: ${SUPPORTED_PROTOCOL_VERSIONS.join(', ')}`),
      { status: 400 },
    )
    : null;

  // Тело — не больше MAX_BODY_BYTES: длины режет Zod, но уже ПОСЛЕ разбора,
  // а многомегабайтный POST — дешёвый способ занять память контейнера мимо
  // лимита на вызовы (проверка MCP 29.09).
  const raw = await readBodyLimited(request);
  if (raw === null) {
    return headerRefusal ?? NextResponse.json(jsonrpcError(null, -32600, `Invalid Request: тело больше ${MAX_BODY_BYTES / 1024} КБ`), { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return headerRefusal ?? NextResponse.json(jsonrpcError(null, -32700, 'Parse error'), { status: 400 });
  }

  try {
    // Эпоха — по тому, как клиент начал (basic/versioning, «dual-era»):
    // версия в _meta тела или modern-версия в заголовке — 2026-07-28; иначе
    // всё как было до неё, байт в байт.
    if (hasModernMeta(body) || (headerVersion !== null && isModernProtocolVersion(headerVersion))) {
      return await handleModernPost(request, body);
    }
    if (headerRefusal) return headerRefusal;

    // Пакет (массив сообщений) — ревизия 2025-03-26 требует его принимать.
    // Ответы — только на запросы с id; одни уведомления — пустой 202.
    if (Array.isArray(body)) {
      if (body.length === 0) {
        return NextResponse.json(jsonrpcError(null, -32600, 'Invalid Request: пустой пакет'), { status: 400 });
      }
      const replies = [];
      for (const item of body.slice(0, MAX_BATCH)) {
        const reply = await handleMessage(request, item);
        if (reply) replies.push(reply);
      }
      if (body.length > MAX_BATCH) {
        replies.push(jsonrpcError(null, -32600, `Invalid Request: в пакете больше ${MAX_BATCH} сообщений, лишние не обработаны`));
      }
      return replies.length > 0 ? NextResponse.json(replies) : new NextResponse(null, { status: 202 });
    }

    const reply = await handleMessage(request, body);
    if (!reply) {
      // Уведомление или ответ клиента — JSON-RPC на них не отвечает,
      // Streamable HTTP велит принять пустым 202. До 17.09 так было только
      // у notifications/initialized, до 29.09 остальные получали 400.
      return new NextResponse(null, { status: 202 });
    }
    const invalid = 'error' in reply && reply.error.code === -32600;
    return NextResponse.json(reply, invalid ? { status: 400 } : undefined);
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[mcp] необработанная ошибка:', typeof code === 'string' ? logText(code, 10) : '', logText(err instanceof Error ? err.message : err, 300));
    const id = (body && typeof body === 'object' && !Array.isArray(body) ? (body as { id?: unknown }).id : null);
    const safeId = typeof id === 'string' || typeof id === 'number' ? id : null;
    return NextResponse.json(jsonrpcError(safeId, -32603, MCP_INTERNAL_ERROR_TEXT), { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return withCors(await handlePost(request));
}
