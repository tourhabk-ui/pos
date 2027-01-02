/**
 * POST /api/ai/chat
 * AI chat with role support, memory (10 messages), anti-hallucination.
 * 5 free messages for anonymous users, unlimited for authenticated.
 * Encrypted interest collection from user messages.
 */

import { observedToolRuns, sseEvent, type ChatStreamEvent } from '@/lib/kuzmich/turn-steps';
import { answerSources } from '@/lib/kuzmich/answer-sources';
import { parseChatBookingPrefill } from '@/lib/kuzmich/booking-prefill';
import { latestChatPlanId, planIdOfTurn, chatPlanContext } from '@/lib/kuzmich/plan-id';
import { planChatRequest, parseChatContact, chatToolReply, chatRequestUnconfirmed, chatPastDateAsk, chatRequestSummary, type ChatRequestPlan } from '@/lib/kuzmich/chat-request';
import { holdChatRequest, hasPendingChatRequest, takeChatRequest, dropChatRequest, answerToSummary, PENDING_REQUEST_CANCELLED, PENDING_REQUEST_STALE, PENDING_REQUEST_NO_SESSION } from '@/lib/kuzmich/pending-request';
import { runPublicTool } from '@/app/api/mcp/route';
import { journaledWrite, sessionRefFrom } from '@/lib/kuzmich/write-journal';
import { finishKuzmichAnswer } from '@/lib/kuzmich/answer-guards';
import { catalogToolRuns } from '@/lib/kuzmich/offer-claim-guard';
import { withUntrustedRun } from '@/lib/ai/untrusted';
import { isDailyLlmBudgetStopped, isDailyBudgetStopped, KUZMICH_DAILY_REST_TEXT } from '@/lib/ai/daily-spend-gate';
import type { ToolRun } from '@/lib/agents/eval/grounding';
import { safeMsg } from '@/lib/errors/sanitize';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSystemPrompt, buildMessageHistory, ChatRole, ChatMessage } from '@/lib/ai/prompts';
import { effectiveChatRole, logRoleDowngrade } from '@/lib/ai/chat-role';
import { query } from '@/lib/database';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { callAIWithModelDirect } from '@/lib/ai/providers';
import { getModelForAgent } from '@/lib/ai/agent-models';
import { getUserFromRequest } from '@/lib/auth/jwt';
import { KUZMICH_LEAD_LOGIN_TEXT } from '@/lib/leads/login-gate';
import { extractAndEncryptInterests } from '@/lib/ai/interest-extractor';
import { PlatformAgent } from '@/lib/agents/platform-agent';
import {
  loadUserMemory,
  upsertUserMemory,
  extractMemoryFromMessage,
  buildMemoryContext,
  buildAgentInsightsForTourist,
  loadTripHistory,
  synthesizeUserNotes,
  addViewedTour,
} from '@/lib/ai/user-memory';
import { detectTourIntent, findRelevantTours, wantsTourCards, type TourSuggestion } from '@/lib/ai/booking-intent';
import { recordEngagementSignal } from '@/lib/kuzmich/engagement';
import { buildRAGContext, buildGeoContext } from '@/lib/ai/rag-context';
import { recordTouristDemand } from '@/lib/ai/tourist-demand-aggregator';
import { runSDKAgent } from '@/lib/agents/sdk/sdk-runner';
import { getOperatorTools } from '@/lib/agents/sdk/operator-tools';
import { partnerContextFor } from '@/lib/crm/partner-context';
import { pickChatBookingTour, tourNamedInPreviousAnswer } from '@/lib/ai/chat-booking-tour';
import { chatBookingForm, chatTourCards } from '@/lib/ai/chat-tour-cards';
import { aiChatAgentLoop, KUZMICH_SYSTEM, isAIErrorResponse, kuzmichTurnFacts, kuzmichSystemContent, loadTourCatalogEntries } from '@/lib/kuzmich/core';
import { cleanAIResponse } from '@/lib/kuzmich/clean-answer';
import { answerTours, keepNamed, withTourLinks, NO_ANSWER_TOURS, type AnswerTours } from '@/lib/ai/answer-tours';
import { mapAnswerBody } from '@/lib/kuzmich/live-source-line';
import { linkNamedPlaces } from '@/lib/kuzmich/answer-place-links';
import { refersToShownTour, wantsChatBooking } from '@/lib/ai/chat-booking-trigger';
import { isYes, isNo } from '@/lib/kuzmich/yes-no';
import { checkAnswerPrices } from '@/lib/kuzmich/answer-quality';
import { courtesyReply } from '@/lib/kuzmich/courtesy-reply';
import { resolveCommercialTurn } from '@/lib/kuzmich/commercial-turn';
import type { CatalogTour } from '@/lib/telegram/tourist-tours';
import { detectEmergency } from '@/lib/safety/sos-detector';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { gradeKuzmichResponse, fingerprintPrompt } from '@/lib/agents/managed/kuzmich-outcomes';
import { KUZMICH_TOOLS } from '@/lib/kuzmich/tool-schemas';
import { newLoopTiming, answerTokens } from '@/lib/kuzmich/answer-ceiling';
import { answerStall } from '@/lib/kuzmich/loop-stall';
import { recordKuzmichAnswer } from '@/lib/kuzmich/answer-timing';
import { saveChatSession } from '@/lib/kuzmich/chat-session-save';
import {
  anonChatGuard, trimHistory, MAX_MESSAGE_CHARS, MAX_HISTORY_ITEM_CHARS, MAX_IMAGE_BASE64_CHARS,
  ANON_DAILY_STOP_TEXT, ANON_IP_LIMIT_TEXT,
} from '@/lib/ai/anon-chat-guard';

export const dynamic = 'force-dynamic';

const FREE_MESSAGE_LIMIT = 10;

const chatRateLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });

// ── Session loading with new columns ─────────────────────────────
interface SessionRow {
  messages: ChatMessage[];
  user_message_count: number;
  interests_encrypted: string | null;
  is_authenticated: boolean;
  user_id: string | null;
}

async function loadSession(sessionId: string): Promise<SessionRow | null> {
  if (!sessionId) return null;
  try {
    const result = await query<SessionRow>(
      `SELECT messages, user_message_count, interests_encrypted, is_authenticated, user_id
       FROM chat_sessions WHERE session_id = $1 LIMIT 1`,
      [sessionId]
    );
    return result.rows[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Сессия ЧУЖАЯ, если она уже закреплена за аккаунтом, а спрашивает не он.
 *
 * Чат начинается анонимным (FREE_MESSAGE_LIMIT сообщений до входа), поэтому
 * пока user_id пуст, id сессии работает как предъявительский ключ — иначе
 * анонимную переписку было бы не продолжить. Но как только за сессией закреплён
 * аккаунт, одного знания id мало: переписка содержит имя, телефон и планы.
 * Без этой проверки любой, кто раздобыл id, читал чужой разговор целиком.
 */
function isForeignSession(session: SessionRow | null, requesterId: string | null): boolean {
  return !!session && session.user_id !== null && session.user_id !== requesterId;
}

// ── Save session with all fields ──────────────────────────────────
// Запись — одна на оба входа чата (lib/kuzmich/chat-session-save): там же
// хозяин ничьей сессии, продолженной после входа (#2327).
async function saveSession(
  sessionId: string,
  userId: string | null,
  role: ChatRole,
  messages: ChatMessage[],
  userMessageCount: number,
  isAuthenticated: boolean,
  interestsEncrypted: string | null,
  utm?: { referrerSource?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string },
): Promise<void> {
  await saveChatSession({
    sessionId, userId, role, messages, userMessageCount, isAuthenticated, interestsEncrypted, utm,
  });
}

// ── POST handler ──────────────────────────────────────────────────
const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  // Строка истории длиннее потолка не отвергается, а обрезается (trimHistory):
  // клиент мог законно сохранить длинный ответ Кузьмича. Отвергается только
  // явный мусор — вчетверо длиннее потолка.
  content: z.string().max(MAX_HISTORY_ITEM_CHARS * 4, 'Слишком длинная строка истории'),
});

const AiChatSchema = z.object({
  // Потолок длины (21.11, проверка по посту Reddit): без него один запрос
  // гостя мог нести сотни тысяч токенов за счёт Ведара.
  message: z.string().min(1, 'Сообщение обязательно')
    .max(MAX_MESSAGE_CHARS, `Сообщение длиннее ${MAX_MESSAGE_CHARS} знаков — сократите, пожалуйста, или разбейте на несколько`),
  sessionId: z.string().max(200).optional(),
  role: z.string().max(40).default('tourist'),
  userId: z.string().nullable().default(null),
  // Client-side history fallback (used when DB session is unavailable)
  history: z.array(ChatMessageSchema).max(20).optional(),
  // Vision: base64-encoded image from user
  // ≈3 МБ фото (base64 длиннее двоичного на треть).
  imageBase64: z.string().max(MAX_IMAGE_BASE64_CHARS, 'Фото больше 3 МБ — сожмите его или пришлите скриншот').optional(),
  imageMimeType: z.string().optional(),
  // Geo: user coordinates (from browser geolocation)
  userLocation: z.object({
    lat: z.number(),
    lng: z.number(),
    accuracy: z.number().optional(),
    timestamp: z.number().optional(),
  }).optional(),
  // UTM & referrer (saved only on first message)
  referrerSource: z.string().max(255).optional(),
  utmSource:      z.string().max(100).optional(),
  utmMedium:      z.string().max(100).optional(),
  utmCampaign:    z.string().max(100).optional(),
});

/**
 * Поток шагов (#3412, п. 4): клиент с Accept: text/event-stream получает
 * шаги хода (вызовы инструментов словами, lib/kuzmich/turn-steps) по мере
 * работы цикла, а итог — тем же JSON, что без потока, последним событием.
 * Текст ответа потоком не идёт: он уходит только после проверок.
 */
export async function POST(request: NextRequest) {
  if (!(request.headers.get('accept') ?? '').includes('text/event-stream')) return handleChat(request);
  const encoder = new TextEncoder();
  // Человек нажал «Остановить» — поток закрыт, но ход доделывается и пишется
  // в историю: запись шага в закрытый поток не должна уронить цикл Кузьмича.
  let closed = false;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: ChatStreamEvent) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(sseEvent(e))); } catch (err) { closed = true; logSwallowedFailure('ai-chat', 'запись в поток шагов', err); }
      };
      try {
        const res = await handleChat(request, (label) => send({ type: 'step', label }));
        send({ type: 'final', status: res.status, body: await res.json() });
      } catch (err) {
        logSwallowedFailure('ai-chat', 'поток шагов', err);
        send({ type: 'final', status: 500, body: { success: false, error: 'Внутренняя ошибка сервера' } });
      } finally {
        if (!closed) {
          closed = true;
          try { controller.close(); } catch (err) { logSwallowedFailure('ai-chat', 'закрытие потока шагов', err); }
        }
      }
    },
    cancel() { closed = true; },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
  });
}

async function handleChat(request: NextRequest, onStep?: (label: string) => void): Promise<Response> {
  const ip = getClientIp(request.headers);
  if (!chatRateLimiter.check(ip)) {
    return NextResponse.json(
      { success: false, error: 'Слишком много запросов. Попробуйте через минуту.' },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const parsed = AiChatSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Некорректные данные' },
        { status: 400 }
      );
    }

    const { message, sessionId, role = 'tourist', history: clientHistory, imageBase64, imageMimeType,
            userLocation,
            referrerSource, utmSource, utmMedium, utmCampaign } = parsed.data;

    if (!message?.trim()) {
      return NextResponse.json({ success: false, error: 'Сообщение не может быть пустым' }, { status: 400 });
    }

    // Auth check — 3 free messages for anonymous, then require registration
    const user = await getUserFromRequest(request);
    const isAuthenticated = !!user;

    // Роль — из входа, не из тела (lib/ai/chat-role): по ней открываются
    // PlatformAgent и инструменты оператора ниже.
    const roleDecision = effectiveChatRole(role, user?.role ?? null);
    if (roleDecision.downgraded) logRoleDowngrade('ai-chat', role, user?.role ?? null);
    const safeRole: ChatRole = roleDecision.role;

    // Load session from DB; fall back to client-provided history if DB has nothing
    const loaded = sessionId ? await loadSession(sessionId) : null;
    // Чужую сессию не читаем и не перезаписываем: ON CONFLICT DO UPDATE в
    // saveSession иначе затёр бы переписку владельца по одному лишь знанию id.
    const foreign = isForeignSession(loaded, user?.userId ?? null);
    const session = foreign ? null : loaded;
    const storableSessionId = foreign ? null : (sessionId ?? null);
    const currentCount = session?.user_message_count ?? 0;
    const history: ChatMessage[] = (session?.messages?.length ? session.messages : null)
      ?? (clientHistory?.length ? (trimHistory(clientHistory) as ChatMessage[]) : undefined)
      ?? [];
    const isNewSession = !session;

    // Check limit for anonymous users
    if (!isAuthenticated && currentCount >= FREE_MESSAGE_LIMIT) {
      return NextResponse.json({
        success: true,
        data: {
          limitReached: true,
          authRequired: true,
          message: 'Зарегистрируйтесь, чтобы продолжить общение с AI-помощником Кузьмичом. Это бесплатно!',
          registerUrl: '/auth/login',
          userMessageCount: currentCount,
          remainingFree: 0,
        },
      });
    }

    if (await isDailyLlmBudgetStopped()) {
      console.error('[ai-chat] суточный стоп вызовов LLM: дневной бюджет исчерпан');
      return NextResponse.json({
        success: true,
        data: {
          answer: KUZMICH_DAILY_REST_TEXT,
          dailyStop: true,
          sessionId: storableSessionId,
          role: safeRole,
          isAuthenticated,
          remainingFree: isAuthenticated ? undefined : Math.max(0, FREE_MESSAGE_LIMIT - currentCount),
        },
      });
    }

    // Предохранители гостя (lib/ai/anon-chat-guard, 21.11). Сессию клиент
    // называет сам — новый sessionId давал новые 10 сообщений, поэтому
    // бесплатный лимит ещё и на IP за сутки. И жёсткий суточный стоп: траты
    // LLM за сегодня дошли до дневного бюджета — гостю отвечаем честно, без
    // вызова модели. Порядок: сначала стоп (он не тратит место IP).
    if (!isAuthenticated) {
      if (await anonChatGuard.dailyStopped()) {
        console.error('[ai-chat] суточный стоп гостевых вызовов LLM: дневной бюджет исчерпан');
        return NextResponse.json({
          success: true,
          data: {
            answer: ANON_DAILY_STOP_TEXT,
            dailyStop: true,
            sessionId: storableSessionId,
            role: safeRole,
            isAuthenticated: false,
            remainingFree: Math.max(0, FREE_MESSAGE_LIMIT - currentCount),
          },
        });
      }
      if (!anonChatGuard.takeIpSlot(getClientIp(request.headers))) {
        return NextResponse.json({
          success: true,
          data: {
            limitReached: true,
            authRequired: true,
            answer: ANON_IP_LIMIT_TEXT,
            message: ANON_IP_LIMIT_TEXT,
            registerUrl: '/auth/login',
            userMessageCount: currentCount,
            remainingFree: 0,
          },
        });
      }
      anonChatGuard.countAnonCall();
    }

    // Долгосрочная память (только для авторизованных)
    // userId — UUID строка (users.id uuid), НЕ parseInt
    const userId = user?.userId ?? null;
    const [userMemory, tripHistory] = await Promise.all([
      userId ? loadUserMemory(userId) : Promise.resolve(null),
      userId ? loadTripHistory(userId) : Promise.resolve([]),
    ]);

    // Vision: что видно на фото, и факты узнанного места — из базы
    // (lib/kuzmich/photo-vision, одно правило на все каналы Кузьмича).
    let visionDescription: string | null = null;
    if (imageBase64 && imageMimeType && safeRole === 'tourist') {
      try {
        const { describeKuzmichPhoto } = await import('@/lib/kuzmich/photo-vision');
        // Суточный потолок распознавания считается на аккаунт, у гостя — на адрес.
        visionDescription = await describeKuzmichPhoto(imageBase64, imageMimeType, userId ? `user:${userId}` : `ip:${ip}`);
      } catch (err) {
        // Ответ без фото лучше, чем никакой; но отказ виден в логе.
        console.error('[ai/chat] фото не разобрано', err instanceof Error ? err.message : err);
      }
    }

    // Build AI prompt
    const rawMessage = message.trim();
    // Признак ЧП — тем же детектором, что ниже добавит блок 112 к ответу.
    // Считается один раз и раньше всего, что продаёт: человеку, который
    // пишет «я турист, заблудился» или «медведь у палатки», нельзя в том же
    // ответе показывать туры, форму брони или запускать агента бронирования
    // (разбор 24.09: «тур» в «турист» и «медвед» в ключах интереса к туру).
    const emergencyNow = detectEmergency(rawMessage).detected;
    const messageWithVision = visionDescription
      ? `[Фото пользователя: ${visionDescription}]${rawMessage ? `\n\n${rawMessage}` : ''}`
      : rawMessage;
    const userMsg: ChatMessage = { role: 'user', content: messageWithVision, timestamp: Date.now() };
    history.push(userMsg);
    // План поездки этого разговора (аудит 07.11, K6, K7): по нему заявка из
    // чата уходит с plan_id, а цикл правит его по ID, даже если модель этот
    // ID в ответе не повторила.
    const chatPlanId = latestChatPlanId(history);

    const basePrompt   = getSystemPrompt(safeRole);
    const memContext   = userMemory ? buildMemoryContext(userMemory, tripHistory) : '';

    // Geo-context: inject user location into system prompt + RAG boost
    // Normalize userLocation to full UserLocation type
    const geo = userLocation
      ? { lat: userLocation.lat, lng: userLocation.lng, accuracy: userLocation.accuracy ?? 0, timestamp: userLocation.timestamp ?? Date.now() }
      : undefined;

    const geoContext = geo ? await buildGeoContext(geo).catch((err: unknown) => {
      logSwallowedFailure('ai-chat', 'контекст места человека', err);
      return '';
    }) : '';

    // Туристу — те же данные хода, что Кузьмичу в Telegram и MAX
    // (kuzmichTurnFacts): каталог, места, дорога, сезоны, маршруты, наличие,
    // погода зоны, законы и сводка МЧС. Слово владельца 15.11 «на сайте и в тг
    // разные ответы»: сайт собирал свой поиск маршрутов с тремя турами и
    // ценами, без справок дороги и сезонов, и на «сколько ехать до Паратунки»
    // отвечал «примерно в 70 км» и списком туров, а Telegram — «60 км по
    // автодороге» по справке с источником. Свой поиск остался ролям, у
    // которых нет цикла Кузьмича.
    const [ragContext, agentInsights, turnFacts] = await Promise.all([
      safeRole === 'tourist' ? Promise.resolve('') : buildRAGContext(message.trim(), safeRole, geo),
      safeRole === 'tourist' ? buildAgentInsightsForTourist() : Promise.resolve(''),
      safeRole === 'tourist' ? kuzmichTurnFacts(rawMessage) : Promise.resolve(null),
    ]);
    const mchsBlock = turnFacts?.mchsBlock ?? '';
    // Поверхность добавляет своё: место человека (сайт знает его по
    // геолокации), память вошедшего, предупреждения агентов платформы.
    return await withUntrustedRun(async () => {
    const kuzmichParts = turnFacts
      ? kuzmichSystemContent(turnFacts, { lead: [chatPlanContext(chatPlanId)], tail: [geoContext, memContext, agentInsights] })
      : null;
    const systemPrompt = [basePrompt, turnFacts?.modules ?? '', mchsBlock, turnFacts?.facts ?? '', geoContext, ragContext, memContext, agentInsights].filter(Boolean).join('\n\n');
    // Запасной вызов туристу получает ТОТ ЖЕ промпт и данные, что цикл, —
    // как в Telegram и MAX (разбор ответа 22.12, слово владельца 23.12). До
    // этого он шёл со своей старой инструкцией, без каталога и цен: гость
    // читал «цены примерные» и советы мимо данных.
    const messagesForAI = buildMessageHistory(kuzmichParts?.system ?? systemPrompt, history, 10);

    // Замер ответа Кузьмича туристу (аудит 15.10, A19): от начала ответа до
    // готового текста — через агента брони, цикл или запасной вызов.
    const answerStartedAt = Date.now();

    // Быстрый путь (02.11, P0 «скорость»): имя, телефон, согласие и дата уже в
    // реплике — заявку создаём без вызова модели тем же исполнителем, что у MCP.
    // Подтверждает человек; не создалась — идём обычным путём.
    let fastRequestText: string | null = null;
    if (safeRole === 'tourist' && !emergencyNow && !imageBase64) {
      // Код раньше модели: ссылка или ключ заявки — статус из базы, без модели.
      const { extractRequestKey, requestStatusReply } = await import('@/lib/kuzmich/code-first');
      const statusKey = extractRequestKey(rawMessage);
      if (statusKey) fastRequestText = await requestStatusReply(statusKey);
      if (!statusKey) {
        const { extractHandoffCode, handoffReply } = await import('@/lib/requests/handoff');
        const code = extractHandoffCode(rawMessage);
        if (code) fastRequestText = await handoffReply(code, 'web', ip);
      }
    }
    // Заявка ждёт «да» на сводку (#3399, п. 4): уходит только этим ответом,
    // «нет» её снимает, любой другой ответ — тоже (согласие — на ту сводку,
    // что стояла прямо перед ним).
    const pendKey = storableSessionId ? `web:${storableSessionId}` : null;
    if (!fastRequestText && pendKey && safeRole === 'tourist' && !emergencyNow && hasPendingChatRequest(pendKey)) {
      const ans = answerToSummary(rawMessage, { isYes, isNo });
      if (ans === 'no') {
        dropChatRequest(pendKey);
        fastRequestText = PENDING_REQUEST_CANCELLED;
      } else if (ans === 'yes' && !user?.userId) {
        // Заявка — только после входа (слово владельца 14.12, lib/leads/login-gate):
        // сводка остаётся ждать, после входа хватит ещё одного «да».
        fastRequestText = KUZMICH_LEAD_LOGIN_TEXT;
      } else if (ans === 'yes') {
        const held = takeChatRequest(pendKey);
        if (!held) fastRequestText = PENDING_REQUEST_STALE;
        else {
          try {
            const out = await journaledWrite({ channel: 'web', sessionRef: sessionRefFrom(storableSessionId, ip), tool: held.plan.tool, args: held.plan.args },
              () => runPublicTool({ toolName: held.plan.tool, rawArguments: held.plan.args, ip, userAgent: 'kuzmich-web-chat-confirmed', self: false, consentFrom: { source: 'kuzmich-web', ip } }));
            fastRequestText = chatToolReply(out, held.tourTitle).text;
          } catch (e) {
            console.warn('[kuzmich-chat] заявка после «да»: исполнитель упал после начала записи', safeMsg(e));
            fastRequestText = chatRequestUnconfirmed();
          }
        }
      } else dropChatRequest(pendKey);
    }
    /** Сводка вместо отправки: заявка ждёт «да» в этом чате. */
    const summarizeRequest = (plan: ChatRequestPlan, tour: TourSuggestion | null): string => {
      if (!pendKey) return PENDING_REQUEST_NO_SESSION;
      holdChatRequest(pendKey, plan, tour?.title ?? null);
      return chatRequestSummary(plan, tour);
    };
    if (!fastRequestText && safeRole === 'tourist' && !emergencyNow && !imageBase64) {
      const contact = parseChatContact(rawMessage);
      const pre = parseChatBookingPrefill(rawMessage);
      if (contact.name && contact.phone && contact.consent && !pre.date && pre.pastDate) {
        fastRequestText = chatPastDateAsk(pre.pastDate);
      } else if (contact.name && contact.phone && contact.consent && pre.date) {
        // Данные заявки в реплике — сводка и «да» следующим ходом (#3399,
        // п. 4); записи в этом ходе нет, второй путь её тоже не делает.
        try {
          const intent = detectTourIntent(rawMessage);
          const found = intent.detected ? await findRelevantTours(intent.activityType, intent.rawWords) : [];
          const pick = await pickChatBookingTour(rawMessage, found);
          const plan = planChatRequest(rawMessage, pick.tour, pre, { planId: chatPlanId });
          if (plan) fastRequestText = summarizeRequest(plan, pick.tour);
        } catch (e) {
          console.warn('[kuzmich-chat] быстрый путь не сработал до сводки, обычный ответ', safeMsg(e));
        }
      }
    }

    // PlatformAgent intercept: admin/operator с распознанным интентом
    let answer: string | null = null;
    if (fastRequestText) answer = fastRequestText;
    if (isAuthenticated && user && (safeRole === 'admin' || safeRole === 'operator')) {
      try {
        const agentResult = await PlatformAgent.dispatch({
          message: message.trim(),
          userId: user.userId || undefined,
          role: safeRole,
        });
        if (agentResult.intent !== 'unknown') answer = agentResult.response;
      } catch (err) {
        // Падение ступени не роняет ответ — идём к следующей, но отказ
        // назван (аудит 15.10, P4-03, п. 1.12; §4.0): иначе весь веб-чат
        // молча съезжает на одиночный вызов, и снаружи это не отличить от нормы.
        logSwallowedFailure('ai-chat', 'PlatformAgent', err);
      }
    }

    // Agentic Operator: authenticated operators → SDK tool calling for tour/booking management
    if (!answer && safeRole === 'operator' && isAuthenticated && userId) {
      try {
        // Профиль оператора — по роли, а не первая строка partners этого
        // человека: у кого есть ещё профиль гида или агента, тот получал бы
        // инструменты броней на чужую категорию. Правило одно с кабинетом
        // (partnerContextFor): категория и старший профиль; «не смогли
        // проверить» записано в лог там же.
        const opCtx = await partnerContextFor(userId, 'operator');
        const partnerId = opCtx.outcome === 'ok' ? opCtx.partnerId : null;
        // Модель — из карты агентов (lib/ai/agent-models), без зашитого id в
        // роуте (аудит 07.11, K5): запасная строка здесь подменяла бы карту молча.
        const operatorModel = getModelForAgent('operator');
        if (partnerId && operatorModel) {
          // Seed инвокации — из доверенного контекста запроса (сессия +
          // само сообщение): один пользовательский запрос — один эффект
          // мутации, повтор модели внутри agentic-цикла отбивается ядром.
          const invocationSeed = `${sessionId ?? 'nosession'}:${message.trim()}`;
          // Сообщение оператора — доверенным полем: подтверждение цены и
          // публикации инструменты читают из него, а не из аргументов модели (26.11).
          const opTools = getOperatorTools(partnerId, invocationSeed, message.trim());
          const sdkResult = await runSDKAgent({
            agentId: 'operator',
            intent: 'operator_management',
            systemPrompt: systemPrompt + `\n\nТы — AI-ассистент оператора туров на Камчатке. ` +
              `Используй инструменты для просмотра туров, бронирований, выручки. ` +
              `При запросе изменения цены или публикации — выполняй через инструменты. ` +
              // Принцип Volcano OS (§8: принципы, не перечни кейсов): мутации
              // проходят через ядро, и отказ ядра — решение, а не сбой.
              `Если инструмент ответил отказом — «требуется одобрение человека», ` +
              `«запрещено», «конфликт» — передай отказ оператору дословно и не ` +
              `пытайся добиться того же действия другим инструментом или повтором. ` +
              `Отвечай кратко, с цифрами. Не придумывай данных.`,
            userMessage: message.trim(),
            tools: opTools,
            model: operatorModel,
            maxIterations: 4,
          });
          if (sdkResult.response) answer = sdkResult.response;
        }
      } catch (err) {
        logSwallowedFailure('ai-chat', 'агент оператора с инструментами', err);
      }
    }

    // Тур, трансфер, жильё, прокат и «сколько стоит первый» — из витрины этого
    // хода, тем же сборщиком, что Telegram, MAX и /api/ai/chat-stream. Модель
    // эти вопросы не пишет. Вошедшему туристу — то же, что анониму (аудит
    // 07.11, K5): до этого «хочу тур …» у вошедшего уходил агенту брони мимо
    // витрины.
    let commercialTours: CatalogTour[] = [];
    let commercialHit = false;
    // «Спасибо» и «ок» — готовой фразой, без модели (#5002).
    const courtesy = !answer && safeRole === 'tourist' && !emergencyNow && !imageBase64 ? courtesyReply(message, history) : null;
    if (courtesy) {
      answer = courtesy.text;
      commercialHit = true;
    }
    if (!answer && safeRole === 'tourist' && !emergencyNow) {
      const historyText = history
        .filter((message) => message.role === 'assistant')
        .map((message) => message.content)
        .join('\n\n');
      try {
        const turn = await resolveCommercialTurn(message.trim(), { history: historyText, surface: 'web' });
        if (turn) {
          answer = turn.visible;
          commercialTours = turn.tours;
          commercialHit = true;
        }
      } catch (err) {
        logSwallowedFailure('ai-chat', 'коммерческий ответ', err);
      }
    }

    // Агента брони с инструментами для вошедшего туриста здесь больше нет
    // (аудит планировщика 07.11, K5). Он ходил прямо в OpenRouter, а с прода
    // это гео-блок: каждый такой вопрос стоил секунд ожидания и строки в логе,
    // и отвечал всё равно цикл ниже. Ответь он — это был бы план без занятости
    // и дат, с бюджетом по умолчанию и без сверки цен. Вошедший турист идёт
    // тем же путём, что аноним и /api/ai/chat-stream: витрина, затем цикл
    // Кузьмича с его инструментами и границей ПД.

    // Кузьмич-мозг (lib/kuzmich/core.ts) для туристов — ВКЛЮЧАЯ анонимов.
    // Тот же agent loop, что у Telegram/MAX: обязательный safety-тул
    // get_guardian_context перед разговором о любом месте, персона Хранителя
    // (KUZMICH_SYSTEM) вместо legacy TOURIST_PROMPT. Все инструменты цикла
    // read-only — безопасны без авторизации. До этого анонимы (основной
    // трафик) получали one-shot LLM без каких-либо safety-инструментов.
    // Журнал инструментов хода — для сверки утверждений о безопасности (#2300).
    const webToolRuns: ToolRun[] = onStep ? observedToolRuns<ToolRun>(onStep) : [];
    const webProvenance: { provider?: string } = {};
    const webTiming = newLoopTiming();
    let loopAnswered = false;
    // Ответила ли модель запасным вызовом: инструментов у него нет.
    let backupAnswered = false;
    if (!answer && safeRole === 'tourist' && kuzmichParts) {
      try {
        answer = await aiChatAgentLoop(messageWithVision, kuzmichParts.system, history.slice(-10), [], webToolRuns, webProvenance, webTiming);
        loopAnswered = Boolean(answer?.trim());
      } catch (err) {
        logSwallowedFailure('ai-chat', 'цикл инструментов Кузьмича', err);
      }
    }

    if (!answer?.trim()) {
      answer = await callAIWithModelDirect(messagesForAI, getModelForAgent('kuzmich'));
      backupAnswered = safeRole === 'tourist' && Boolean(kuzmichParts) && !isAIErrorResponse(answer);
    }
    // Звёздочки и решётки разметки чат показывает знаками — снимаем, как в мессенджерах.
    if (loopAnswered || backupAnswered) answer = cleanAIResponse(answer);
    // Ответ модели до поправок сторожей и SOS-блока — его и оценивает грейдер,
    // как в Telegram и MAX: иначе он судил бы нашу вставку, а не модель.
    const modelAnswer = commercialHit ? '' : answer;
    // Туры, названные в ответе модели, — одним правилом для цикла и запасного вызова.
    let answerTourSet: AnswerTours = NO_ANSWER_TOURS;
    if ((loopAnswered || backupAnswered) && !emergencyNow) {
      try {
        answerTourSet = await answerTours(answer, await loadTourCatalogEntries());
      } catch (err) {
        logSwallowedFailure('ai-chat', 'карточки названных туров', err);
      }
    }
    // Чем обоснована цена: вывод инструментов или цена того тура, о котором
    // речь. О местах говорит только инструмент.
    const offerTours = loopAnswered || backupAnswered ? answerTourSet.offerTours : null;
    if (!commercialHit && answer) {
      answer = checkAnswerPrices(answer, loopAnswered ? webToolRuns : null, offerTours);
    }

    // Tour suggestions — only for tourist role, и никогда при признаках ЧП.
    // Карточки — те же туры, что в тексте. Чужой срез «три из поиска» не подмешивается.
    let tourSuggestions: TourSuggestion[] = [];
    // Карточки пришли поиском по словам реплики, а не из текста ответа.
    let suggestionsBySearch = false;
    if (commercialHit) {
      tourSuggestions = commercialTours.flatMap((tour) => {
        const price = Number(tour.base_price);
        if (!Number.isFinite(price) || price <= 0) return [];
        const card: TourSuggestion = {
          id: tour.id,
          slug: tour.slug,
          title: tour.title,
          description: tour.description ?? null,
          base_price: price,
          price_unit: tour.price_unit,
          multi_day_count: tour.multi_day_count,
          duration_hours: null,
          activity_type: tour.activity_type ?? null,
          location_type: null,
          location: tour.location_name ?? null,
          tour_image: null,
          operator_name: tour.operator_name ?? '',
          operator_slug: null,
          operator_public: null,
        };
        return [card];
      });
    } else if (safeRole === 'tourist' && !emergencyNow && (loopAnswered || backupAnswered)) {
      // Ответ модели (план, список, совет): карточки — ровно туры, названные в
      // тексте (тест планировщика 21.11). Поиск по слову вопроса сюда не
      // подмешивается: под планом «Горелый и бухта Русская» он ставил «Вулканы
      // 5 дней» и вертолёты, а под ответом запасного вызова 22.12 — туры,
      // которых в тексте не было.
      tourSuggestions = answerTourSet.cards;
    } else if (safeRole === 'tourist' && !emergencyNow) {
      const intentResult = detectTourIntent(rawMessage);
      if (intentResult.detected && wantsTourCards(rawMessage)) {
        tourSuggestions = await findRelevantTours(intentResult.activityType, intentResult.rawWords);
        suggestionsBySearch = true;
      }
    }

    // Booking form: показываем inline-форму когда турист явно хочет забронировать
    // Правило — lib/ai/chat-booking-trigger: готовый оборот либо желание ехать
    // с названным туром и датой или числом людей («хочу на этот тур 12-го вдвоём»).
    const bookingTriggered = safeRole === 'tourist' && wantsChatBooking(rawMessage);
    // «Этот тур», «туда» без названия: тур — единственный, названный в прошлом
    // ответе Кузьмича (#3955). Двух и больше — не угадываем. Смотрим его раньше
    // поиска по словам реплики: тот по «хочу на этот тур» нашёл бы случайные туры.
    let shownTour: TourSuggestion | null = null;
    // Туры, названные в ответе этого хода, важнее прошлого ответа. Туры поиска
    // по словам реплики — нет: когда цикл Кузьмича не ответил, поиск уже
    // наполнил список по «хочу на этот тур», и без этой ветки показанный тур
    // не искался бы вовсе (находка Bugbot, #4121).
    if (bookingTriggered && (tourSuggestions.length === 0 || suggestionsBySearch) && !emergencyNow && refersToShownTour(rawMessage)) {
      const previous = [...history].reverse().find((m) => m.role === 'assistant');
      shownTour = await tourNamedInPreviousAnswer(typeof previous?.content === 'string' ? previous.content : null);
      // Показанный тур найден — случайные туры поиска под ответ не ставим.
      if (shownTour && suggestionsBySearch) tourSuggestions = [];
    }
    // Хочет оформить, а карточек в этом ходе не было — ищем тур по той же
    // реплике: Кузьмич оформляет заявку в чате сам (01.11), а не отсылает к форме.
    if (bookingTriggered && tourSuggestions.length === 0 && !emergencyNow && !shownTour) {
      const intent = detectTourIntent(rawMessage);
      if (intent.detected) tourSuggestions = await findRelevantTours(intent.activityType, intent.rawWords);
    }
    // Тур формы — резолвером мессенджеров (продавец → тур), а не первая карточка.
    let bookingFormTour: TourSuggestion | null = null;
    if (bookingTriggered && !emergencyNow) {
      const pick = await pickChatBookingTour(rawMessage, shownTour ? [shownTour] : tourSuggestions);
      bookingFormTour = pick.tour;
      // Реплика сама тура не назвала или назвала вид, к которому относится
      // показанный тур («хочу на эту рыбалку вдвоём»), — это он. Назван другой
      // тур — резолвер уже вернул его выше.
      if (!bookingFormTour && shownTour
        && (pick.candidates.length === 0 || pick.candidates.some((c) => String(c.id) === String(shownTour.id)))) {
        bookingFormTour = shownTour;
      }
      if (!bookingFormTour && tourSuggestions.length === 0) tourSuggestions = pick.candidates.filter((c) => c.base_price > 0);
    }
    const bookingPrefill = bookingFormTour ? parseChatBookingPrefill(rawMessage) : {};
    // Имя, телефон и согласие уже в реплике — заявку создаём здесь же тем
    // исполнителем, что у MCP, а не оставляем карточку (разбор 01.11).
    let chatRequestText: string | null = null;
    if (fastRequestText) chatRequestText = fastRequestText;
    else if (safeRole === 'tourist' && !emergencyNow && (bookingTriggered || parseChatContact(rawMessage).consent)) {
      const plan = planChatRequest(rawMessage, bookingFormTour, bookingFormTour ? bookingPrefill : parseChatBookingPrefill(rawMessage), { planId: chatPlanId });
      // Сводка и «да» следующим ходом (#3399, п. 4), как у быстрого пути.
      if (plan) chatRequestText = summarizeRequest(plan, bookingFormTour);
    }

    // Фолбэк-ошибки конвейера («Извините, сервис временно недоступен») не
    // сохраняем в историю — они отравляют контекст следующих ответов (модель
    // начинает подражать «недоступности»). Telegram-путь (lib/kuzmich/core.ts)
    // делает так же. И не списываем за ошибку бесплатное сообщение анонима.
    // Проверка — по ответу ДО SOS-префикса.
    const answerIsError = isAIErrorResponse(answer);

    // Один выход ответа (аудит 15.10, 1.14): расстояния → безопасность →
    // доставка → блок 112, как в Telegram и MAX (lib/kuzmich/answer-guards).
    // Правим ответ модели, а не собственную вставку. Ответ не из цикла
    // инструментов (одиночный вызов) сверять не с чем — null. Блок 112
    // ставится и к фолбэк-ошибке: человеку в беде он нужнее всего, когда
    // конвейер лежит. Километраж — против данных хода: вывода инструментов и
    // контекста, положенного в промпт.
    const finished = finishKuzmichAnswer({
      surface: 'web',
      answer,
      question: rawMessage,
      toolRuns: commercialHit ? catalogToolRuns(answer) : (loopAnswered ? webToolRuns : null),
      offerTours,
      context: kuzmichParts?.guardContext
        ?? [mchsBlock, geoContext, ragContext, memContext, agentInsights].filter(Boolean).join('\n\n'),
      preloadedLive: turnFacts?.live ?? [],
    });
    answer = finished.text;
    // Туры, названные в тексте, — ссылками на свои страницы (21.11). После
    // сторожей: они правят текст, а ссылка должна стоять на итоговом.
    // Сверка цен и сторож могли убрать строку с названием — карточки тура тогда тоже нет.
    if (tourSuggestions === answerTourSet.cards) tourSuggestions = keepNamed(answer, answerTourSet).cards;
    if (answer) answer = mapAnswerBody(answer, (body) => withTourLinks(body, answerTourSet));
    // Места ответа — ссылками на свои страницы, после туров: название места
    // внутри названия тура остаётся туром.
    if ((loopAnswered || backupAnswered) && !emergencyNow) answer = mapAnswerBody(answer, (body) => linkNamedPlaces(body, turnFacts?.places ?? []));
    // Заявка создана — ответом становится её итог: текст модели до заявки
    // («оставить заявку?», «занятость не прочитана») ему противоречит.
    if (chatRequestText) answer = chatRequestText;

    if (safeRole === 'tourist') {
      void recordKuzmichAnswer({
        surface: 'web',
        elapsedMs: Date.now() - answerStartedAt,
        turns: webTiming.turns,
        toolRounds: webTiming.toolRounds,
        path: loopAnswered ? 'tools' : 'single',
        provider: loopAnswered ? (webProvenance.provider ?? null) : null,
        ceilingHit: webTiming.ceilingHit,
        // Расход цикла — и когда ответил запасной путь: ходы уже оплачены. Сам
        // ответивший вызов в цикл не входит — сумма тогда помечена неполной.
        tokens: answerTokens(webTiming, { answeredOutsideLoop: !loopAnswered }),
        // Застревания цикла — и когда ответил запасной путь: туда и приводит
        // истраченный без ответа цикл (lib/kuzmich/loop-stall).
        stall: answerStall(webTiming),
      });
    }

    // Исход ответа туристу на сайте — грейдеру (аудит 15.10, P4-06, A20 (б)):
    // до этого веб-ответы не оценивались вовсе, и «Кузьмич на сайте» был
    // неизмерим. Оцениваются все содержательные вопросы; потолок в сутки,
    // чистка ПД и хэш сессии — внутри грейдера. Журнал инструментов есть
    // только у цикла Кузьмича: у одиночного вызова инструментов не было ([]).
    if (safeRole === 'tourist' && !commercialHit) {
      void gradeKuzmichResponse(rawMessage, modelAnswer, storableSessionId, {
        surface: 'web',
        toolRuns: loopAnswered ? webToolRuns : [],
        promptFingerprint: loopAnswered ? fingerprintPrompt(KUZMICH_SYSTEM) : undefined,
        provider: loopAnswered ? (webProvenance.provider ?? null) : null,
        answerPath: loopAnswered ? 'tools' : null,
        toolsOffered: loopAnswered ? KUZMICH_TOOLS.map((t) => t.function.name) : undefined,
      });
    }

    if (!answerIsError) {
      // План, собранный или поправленный в этом ходе, — меткой ответа: со
      // следующей реплики он «план разговора» (lib/kuzmich/plan-id).
      const turnPlanId = loopAnswered ? planIdOfTurn(webToolRuns) : null;
      const assistantMsg: ChatMessage = { role: 'assistant', content: answer, timestamp: Date.now(), ...(turnPlanId ? { planId: turnPlanId } : {}) };
      history.push(assistantMsg);
    }

    // Increment count and extract interests
    const newCount = answerIsError ? currentCount : currentCount + 1;
    const interestsEncrypted = extractAndEncryptInterests(message, session?.interests_encrypted ?? null);

    // Обновить долгосрочную память пользователя (fire-and-forget, не блокирует ответ)
    const extracted = extractMemoryFromMessage(message.trim());
    if (userId) {
      void upsertUserMemory(userId, extracted, true, isNewSession);
      // Трекинг просмотренного тура (для re-engagement + smart memory)
      if (bookingFormTour) {
        void addViewedTour(userId, bookingFormTour.id);
        void recordEngagementSignal(userId, bookingFormTour.id, storableSessionId, 'viewed');
      }
    }

    // Синтез заметок о пользователе (fire-and-forget, каждые 5 сообщений)
    if (userId && safeRole === 'tourist' && newCount % 5 === 0) {
      void synthesizeUserNotes(userId, history, userMemory?.ai_notes ?? null);
    }

    // Bridge tourist demand to agent system (fire-and-forget)
    if (safeRole === 'tourist') {
      const intentResult = detectTourIntent(message.trim());
      void recordTouristDemand({
        userId,
        activities: extracted.preferred_activities ?? [],
        locations: extracted.preferred_locations ?? [],
        travelStyle: extracted.travel_style ?? null,
        budgetLevel: extracted.budget_level ?? null,
        bookingIntentDetected: intentResult.detected,
        sessionId: storableSessionId,
      });
    }

    // Save
    if (storableSessionId) {
      await saveSession(storableSessionId, user?.userId ?? null, safeRole, history, newCount, isAuthenticated, interestsEncrypted,
        { referrerSource, utmSource, utmMedium, utmCampaign });
    }

    const remaining = isAuthenticated ? null : Math.max(0, FREE_MESSAGE_LIMIT - newCount);
    // Источники под ответом (#3412, п. 1): инструменты хода, принёсшие данные,
    // со страницей Ведара из их вывода (lib/kuzmich/answer-sources). Ответ не
    // из цикла инструментов — без источников: проверять его было не по чему.
    const sources = loopAnswered ? answerSources(webToolRuns.filter((r) => r.producedData).map((r) => r.source)) : [];

    return NextResponse.json({
      success: true,
      data: {
        answer,
        sessionId: storableSessionId,
        role: safeRole,
        messagesInHistory: history.length,
        remainingFree: remaining,
        isAuthenticated,
        ...(tourSuggestions.length > 0 ? { tours: chatTourCards(tourSuggestions) } : {}),
        ...(sources.length > 0 ? { sources } : {}),
        ...(finished.emergency ? { emergency: true } : {}),
        ...(visionDescription ? { visionDescription } : {}),
        ...(bookingFormTour ? { bookingForm: chatBookingForm(bookingFormTour, bookingPrefill) } : {}),
      },
    });
    });
  } catch (error) {
    if (isDailyBudgetStopped(error)) {
      return NextResponse.json({ success: true, data: { answer: KUZMICH_DAILY_REST_TEXT, dailyStop: true } });
    }
    const msg = safeMsg(error);
    return NextResponse.json(
      { success: false, error: 'Внутренняя ошибка сервера', details: msg },
      { status: 500 }
    );
  }
}

// ── GET: get session history + limit status ──────────────────────
export async function GET(request: NextRequest) {
  try {
    const sessionId = request.nextUrl.searchParams.get('sessionId');
    if (!sessionId) {
      return NextResponse.json({ success: false, error: 'sessionId обязателен' }, { status: 400 });
    }

    const user = await getUserFromRequest(request);
    const isAuthenticated = !!user;

    const loaded = await loadSession(sessionId);
    // Чужая сессия выглядит как пустая, а не как чужая переписка и не как
    // ошибка: отвечать 403 значило бы подтвердить, что такой id существует.
    const session = isForeignSession(loaded, user?.userId ?? null) ? null : loaded;
    const history = session?.messages ?? [];
    const publicHistory = history.filter((m) => m.role !== 'system');
    const count = session?.user_message_count ?? 0;
    const limitReached = !isAuthenticated && count >= FREE_MESSAGE_LIMIT;

    return NextResponse.json({
      success: true,
      data: {
        messages: publicHistory,
        userMessageCount: count,
        limitReached,
        isAuthenticated,
        remainingFree: isAuthenticated ? null : Math.max(0, FREE_MESSAGE_LIMIT - count),
      },
    });
  } catch (error) {
    const msg = safeMsg(error);
    return NextResponse.json({ success: false, error: 'Ошибка загрузки истории', details: msg }, { status: 500 });
  }
}
