/**
 * POST /api/ai/chat-stream
 * 
 * Server-Sent Events (SSE) streaming for AI responses.
 * Streams tokens as they arrive from OpenRouter API.
 * 
 * Usage:
 *   const response = await fetch('/api/ai/chat-stream', {
 *     method: 'POST',
 *     body: JSON.stringify({ message: '...', sessionId: '...', role: 'tourist' })
 *   });
 *   const reader = response.body.getReader();
 *   while (true) {
 *     const { done, value } = await reader.read();
 *     if (done) break;
 *     const chunk = new TextDecoder().decode(value);
 *     events.push(chunk); // data: token format
 *   }
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { safeMsg } from '@/lib/errors/sanitize';
import { query } from '@/lib/database';
import { getSystemPrompt, buildMessageHistory, type ChatMessage, type ChatRole } from '@/lib/ai/prompts';
import { effectiveChatRole, logRoleDowngrade } from '@/lib/ai/chat-role';
import { buildRAGContext, buildGeoContext } from '@/lib/ai/rag-context';
import { getOpenRouterKey } from '@/lib/ai/provider-config';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { getUserFromRequest } from '@/lib/auth/jwt';
import { getModelForAgent } from '@/lib/ai/agent-models';
import { callAIWithModelDirect, withoutCacheBreak } from '@/lib/ai/providers';
import { extractAndEncryptInterests } from '@/lib/ai/interest-extractor';
import {
  loadUserMemory,
  loadTripHistory,
  extractMemoryFromMessage,
  buildMemoryContext,
  buildAgentInsightsForTourist,
  upsertUserMemory,
  synthesizeUserNotes,
} from '@/lib/ai/user-memory';
import { aiChatAgentLoop, KUZMICH_SYSTEM, kuzmichTurnFacts, kuzmichSystemContent, loadTourCatalogEntries } from '@/lib/kuzmich/core';
import { cleanAIResponse } from '@/lib/kuzmich/clean-answer';
import { linkNamedPlaces } from '@/lib/kuzmich/answer-place-links';
import { answerTours, withTourLinks, NO_ANSWER_TOURS, type AnswerTours } from '@/lib/ai/answer-tours';
import { mapAnswerBody } from '@/lib/kuzmich/live-source-line';
import { checkAnswerPrices } from '@/lib/kuzmich/answer-quality';
import { courtesyReply } from '@/lib/kuzmich/courtesy-reply';
import { resolveCommercialTurn } from '@/lib/kuzmich/commercial-turn';
import { finishKuzmichAnswer } from '@/lib/kuzmich/answer-guards';
import { catalogToolRuns } from '@/lib/kuzmich/offer-claim-guard';
import { createUntrustedMark, runWithUntrustedMark } from '@/lib/ai/untrusted';
import { isDailyLlmBudgetStopped, isDailyBudgetStopped, KUZMICH_DAILY_REST_TEXT } from '@/lib/ai/daily-spend-gate';
import { trimHistory } from '@/lib/ai/anon-chat-guard';
import { recordKuzmichAnswer } from '@/lib/kuzmich/answer-timing';
import { saveChatSession } from '@/lib/kuzmich/chat-session-save';
import { newLoopTiming, answerTokens } from '@/lib/kuzmich/answer-ceiling';
import { answerStall } from '@/lib/kuzmich/loop-stall';
import { gradeKuzmichResponse, fingerprintPrompt } from '@/lib/agents/managed/kuzmich-outcomes';
import { KUZMICH_TOOLS } from '@/lib/kuzmich/tool-schemas';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import type { ToolRun } from '@/lib/agents/eval/grounding';
import { detectEmergency, buildSosBlock } from '@/lib/safety/sos-detector';
import { openRouterAttribution } from '@/lib/ai/attribution';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const FREE_MESSAGE_LIMIT = 3;

const streamLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });

// Потолок одной реплики истории, которую присылает клиент (проверка
// безопасности 26.11): до этого дня длина не ограничивалась, и десять реплик
// по сорок тысяч знаков уходили в модель на каждом из четырёх ходов. В модель
// история идёт ещё и через trimHistory — те же потолки, что у гостя.
const CLIENT_HISTORY_ITEM_MAX = 20_000;
const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(CLIENT_HISTORY_ITEM_MAX),
});

/** История для модели: только реплики человека и Кузьмича, под потолками гостя. */
function historyForModel(history: ChatMessage[]): ChatMessage[] {
  return trimHistory(history.filter((m): m is ChatMessage & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant'));
}

const Schema = z.object({
  message: z.string().min(1).max(1000),
  sessionId: z.string().optional(),
  role: z.string().default('tourist'),
  history: z.array(ChatMessageSchema).max(20).optional(),
  // Geo: user coordinates (from browser geolocation)
  userLocation: z.object({
    lat: z.number(),
    lng: z.number(),
    accuracy: z.number().optional(),
    timestamp: z.number().optional(),
  }).optional(),
});

interface SessionRow {
  messages: ChatMessage[];
  user_message_count: number;
  interests_encrypted: string | null;
  user_id: string | null;
}

/**
 * Сессия ЧУЖАЯ, если за ней закреплён аккаунт, а спрашивает не он — то же
 * правило, что в /api/ai/chat. Стрим его не применял: зная id чужой сессии,
 * можно было получить её переписку в контекст ответа и затереть её своей
 * (аудит 15.10, 1.14 — найдено при сведении выходов Кузьмича).
 */
function isForeignSession(session: SessionRow | null, requesterId: string | null): boolean {
  return !!session && session.user_id !== null && session.user_id !== requesterId;
}

async function loadSession(sessionId: string): Promise<SessionRow | null> {
  if (!sessionId) return null;
  try {
    const result = await query<SessionRow>(
      `SELECT messages, user_message_count, interests_encrypted, user_id
       FROM chat_sessions WHERE session_id = $1 LIMIT 1`,
      [sessionId],
    );
    return result.rows[0] ?? null;
  } catch {
    return null;
  }
}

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
): Promise<void> {
  await saveChatSession({ sessionId, userId, role, messages, userMessageCount, isAuthenticated, interestsEncrypted });
}

async function streamViaOpenRouter(messages: ChatMessage[]): Promise<Response | null> {
  const apiKey = getOpenRouterKey();
  if (!apiKey) return null;

  const payload = withoutCacheBreak(messages.map((m) => ({ role: m.role, content: m.content })));

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        ...openRouterAttribution('chat-stream'),
      },
      body: JSON.stringify({
        model: 'openai/gpt-4o-mini',
        messages: payload,
        temperature: 0.5,
        max_tokens: 800,
        stream: true,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!response.ok || !response.body) return null;
    return response;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request.headers);
  if (!streamLimiter.check(ip)) {
    return NextResponse.json(
      { error: 'Слишком много запросов' },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const parsed = Schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Некорректные данные' }, { status: 400 });
    }

    const { message, sessionId, role = 'tourist', history: clientHistory, userLocation } = parsed.data;
    const user = await getUserFromRequest(request);
    const isAuthenticated = !!user;
    // Роль — из входа, не из тела (lib/ai/chat-role), как в /api/ai/chat.
    const roleDecision = effectiveChatRole(role, user?.role ?? null);
    if (roleDecision.downgraded) logRoleDowngrade('ai-chat-stream', role, user?.role ?? null);
    const safeRole: ChatRole = roleDecision.role;

    const loaded = sessionId ? await loadSession(sessionId) : null;
    // Чужую сессию не читаем и не перезаписываем (см. isForeignSession).
    const foreign = isForeignSession(loaded, user?.userId ?? null);
    const session = foreign ? null : loaded;
    const storableSessionId = foreign ? null : (sessionId ?? null);
    const history: ChatMessage[] = (session?.messages?.length ? session.messages : null)
      ?? (clientHistory as ChatMessage[] | undefined)
      ?? [];
    const currentCount = session?.user_message_count ?? 0;
    const isNewSession = !session;

    if (await isDailyLlmBudgetStopped()) {
      return NextResponse.json({
        success: true,
        data: { answer: KUZMICH_DAILY_REST_TEXT, dailyStop: true, role: safeRole, isAuthenticated },
      });
    }

    if (!isAuthenticated && currentCount >= FREE_MESSAGE_LIMIT) {
      return NextResponse.json(
        {
          success: true,
          data: {
            limitReached: true,
            authRequired: true,
            message: 'Зарегистрируйтесь, чтобы продолжить общение с AI-помощником Кузьмичом. Это бесплатно!',
            registerUrl: '/auth/login',
            userMessageCount: currentCount,
            remainingFree: 0,
          },
        },
        { status: 200 },
      );
    }

    const userId = user?.userId ?? null; // UUID строка, не parseInt
    const [userMemory, tripHistory] = await Promise.all([
      userId ? loadUserMemory(userId) : Promise.resolve(null),
      userId ? loadTripHistory(userId) : Promise.resolve([]),
    ]);

    const userMsg: ChatMessage = { role: 'user', content: message.trim(), timestamp: Date.now() };
    history.push(userMsg);

    const basePrompt = getSystemPrompt(safeRole);
    const memContext = userMemory ? buildMemoryContext(userMemory, tripHistory) : '';

    // Geo-context: inject user location into system prompt + RAG boost
    // Normalize userLocation to full UserLocation type
    const geo = userLocation
      ? { lat: userLocation.lat, lng: userLocation.lng, accuracy: userLocation.accuracy ?? 0, timestamp: userLocation.timestamp ?? Date.now() }
      : undefined;

    const geoContext = geo ? await buildGeoContext(geo).catch((err: unknown) => {
      logSwallowedFailure('ai-chat-stream', 'контекст места человека', err);
      return '';
    }) : '';

    // Туристу — те же данные хода, что Кузьмичу на сайте, в Telegram и MAX
    // (kuzmichTurnFacts, слово владельца 15.11 «на сайте и в тг разные
    // ответы»). Свой поиск маршрутов остался ролям без цикла Кузьмича.
    const [ragContext, agentInsights, turnFacts] = await Promise.all([
      safeRole === 'tourist' ? Promise.resolve('') : buildRAGContext(message.trim(), safeRole, geo),
      safeRole === 'tourist' ? buildAgentInsightsForTourist() : Promise.resolve(''),
      safeRole === 'tourist' ? kuzmichTurnFacts(message.trim()) : Promise.resolve(null),
    ]);
    const mchsBlock = turnFacts?.mchsBlock ?? '';
    const systemPrompt = [basePrompt, turnFacts?.modules ?? '', mchsBlock, turnFacts?.facts ?? '', geoContext, ragContext, memContext, agentInsights].filter(Boolean).join('\n\n');
    // Мозг Кузьмича для туристов — та же связка, что в /api/ai/chat:
    // KUZMICH_SYSTEM (обязательный get_guardian_context) + данные хода; место
    // человека, память и предупреждения агентов — своё у этой поверхности.
    const untrustedMark = createUntrustedMark();
    const kuzmichParts = runWithUntrustedMark(untrustedMark, () => (
      turnFacts ? kuzmichSystemContent(turnFacts, { tail: [geoContext, memContext, agentInsights] }) : null
    ));
    const kuzmichSystem = kuzmichParts?.system ?? '';
    // Запасной вызов — с тем же промптом и данными, что цикл (как /api/ai/chat).
    const messagesForAI = buildMessageHistory(kuzmichParts?.system ?? systemPrompt, historyForModel(history), 10);

    // Серверная SOS-страховка (как в /api/ai/chat): признаки ЧП известны из
    // вопроса ДО генерации — блок 112/МЧС уходит первыми токенами стрима,
    // независимо от того, что ответит (или не ответит) модель.
    const sosDetection = detectEmergency(message.trim());
    const sosHead = sosDetection.detected ? `${buildSosBlock(sosDetection.categories)}\n\n` : '';

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        await runWithUntrustedMark(untrustedMark, async () => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'start' })}\n\n`));

        let fullAnswer = '';

        // Готовый ответ (от agent loop или non-stream фолбэка) — по словам,
        // тем же псевдостримом, что и существующий фолбэк ниже
        const flushWords = (text: string) => {
          for (const word of text.split(/(\s+)/)) {
            if (!word) continue;
            controller.enqueue(encoder.encode(
              `data: ${JSON.stringify({ type: 'token', content: word })}\n\n`,
            ));
          }
        };
        const persistState = async () => {
          // В историю — то, что реально видел пользователь (с SOS-блоком)
          const assistantMsg: ChatMessage = { role: 'assistant', content: sosHead + fullAnswer, timestamp: Date.now() };
          history.push(assistantMsg);
          const newCount = currentCount + 1;
          const interestsEncrypted = extractAndEncryptInterests(message, session?.interests_encrypted ?? null);

          if (storableSessionId) {
            await saveSession(
              storableSessionId,
              user?.userId ?? null,
              safeRole,
              history,
              newCount,
              isAuthenticated,
              interestsEncrypted,
            );
          }

          const extracted = extractMemoryFromMessage(message.trim());
          if (userId) {
            void upsertUserMemory(userId, extracted, true, isNewSession);
            if (safeRole === 'tourist' && newCount % 5 === 0) {
              void synthesizeUserNotes(userId, history, userMemory?.ai_notes ?? null);
            }
          }
        };

        try {
          // SOS-блок — первыми токенами, до любой генерации
          if (sosHead) flushWords(sosHead);

          // Туристы (включая анонимов) — через agent loop core.ts:
          // get_guardian_context и персона Хранителя, как в Telegram/MAX и
          // /api/ai/chat (PR #333). Ответ приходит целиком — отдаём по словам.
          // Журнал инструментов хода — для сверки утверждений о безопасности (#2300).
          // Замер ответа (A19): от входа в цикл до готового ответа со сторожами.
          const answerStartedAt = Date.now();
          const streamToolRuns: ToolRun[] = [];
          const streamProvenance: { provider?: string } = {};
          const streamTiming = newLoopTiming();
          let commercialHit = false;
          // «Спасибо» и «ок» — готовой фразой, без модели (#5002).
          const courtesy = safeRole === 'tourist' && !sosDetection.detected ? courtesyReply(message, history) : null;
          if (courtesy) {
            fullAnswer = courtesy.text;
            commercialHit = true;
          }
          if (safeRole === 'tourist' && !sosDetection.detected && !commercialHit) {
            const historyText = history
              .filter((item) => item.role === 'assistant')
              .map((item) => item.content)
              .join('\n\n');
            try {
              const turn = await resolveCommercialTurn(message.trim(), { history: historyText, surface: 'web' });
              if (turn) {
                fullAnswer = turn.visible;
                commercialHit = true;
              }
            } catch (err) {
              logSwallowedFailure('ai-chat-stream', 'коммерческий ответ', err);
            }
          }
          let loopAnswered = false;
          if (safeRole === 'tourist' && !commercialHit) {
            try {
              fullAnswer = (await aiChatAgentLoop(message.trim(), kuzmichSystem, historyForModel(history), [], streamToolRuns, streamProvenance, streamTiming)) ?? '';
              loopAnswered = Boolean(fullAnswer.trim());
            } catch (err) {
              if (isDailyBudgetStopped(err)) throw err;
              // Фолбэк на прежний стрим ниже; отказ цикла — в лог, не молча (§4.0).
              logSwallowedFailure('ai-chat-stream', 'цикл инструментов Кузьмича', err);
              fullAnswer = '';
            }
          }
          // Туры, названные в ответе модели, — ссылками на свои страницы, тем же
          // правилом, что /api/ai/chat (lib/ai/answer-tours).
          const toursOf = async (text: string): Promise<AnswerTours> => {
            if (safeRole !== 'tourist' || sosDetection.detected) return NO_ANSWER_TOURS;
            try {
              return await answerTours(text, await loadTourCatalogEntries());
            } catch (err) {
              logSwallowedFailure('ai-chat-stream', 'туры, названные в ответе', err);
              return NO_ANSWER_TOURS;
            }
          };
          // Места из данных хода — ссылками на свои страницы; в беде ссылок нет.
          const withPlaceLinks = (text: string): string =>
            (sosDetection.detected ? text : linkNamedPlaces(text, turnFacts?.places ?? []));
          let loopTours: AnswerTours | null = null;
          if (loopAnswered) {
            fullAnswer = cleanAIResponse(fullAnswer);
            loopTours = await toursOf(fullAnswer);
            fullAnswer = checkAnswerPrices(fullAnswer, streamToolRuns, loopTours.offerTours);
          }
          // Ответ модели до сторожей — его оценивает грейдер, как на сайте.
          let modelAnswer = fullAnswer;
          // Данные хода, которыми обосновывается километраж.
          const turnContext = kuzmichParts?.guardContext
            ?? [mchsBlock, geoContext, ragContext, memContext, agentInsights].filter(Boolean).join('\n\n');

          if (fullAnswer) {
            // Один выход ответа (аудит 15.10, 1.14) ДО отправки по словам:
            // после flushWords текст уже у человека. Блок 112 уже ушёл
            // первыми токенами — второй под ответом не ставится.
            const finished = finishKuzmichAnswer({
              surface: 'web-stream',
              answer: fullAnswer,
              question: message.trim(),
              toolRuns: commercialHit ? catalogToolRuns(fullAnswer) : streamToolRuns,
              offerTours: loopTours?.offerTours,
              context: turnContext,
              sos: false,
              preloadedLive: turnFacts?.live ?? [],
            });
            fullAnswer = loopTours ? mapAnswerBody(finished.text, (body) => withPlaceLinks(withTourLinks(body, loopTours))) : finished.text;
            flushWords(fullAnswer);
          } else {
            // OpenRouter-стрим открываем ЛЕНИВО — только когда мозг не ответил,
            // иначе платили бы за две генерации на каждый запрос.
            //
            // Токены запасного стрима человеку по одному НЕ уходят (#3412, п. 4):
            // текст собирается целиком, проходит тот же выход ответа
            // (finishKuzmichAnswer — километраж, «безопасно», «дошло»), и только
            // потом идёт по словам. До этого запасная ветка показывала
            // непроверенное и могла лишь дописать поправку хвостом.
            const orStreamResponse = await streamViaOpenRouter(messagesForAI);
            if (orStreamResponse?.body) {
              const reader = orStreamResponse.body.getReader();
              const decoder = new TextDecoder();
              let buffer = '';
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const events = buffer.split('\n\n');
                buffer = events.pop() ?? '';
                for (const evt of events) {
                  const line = evt.split('\n').find((l) => l.startsWith('data: '));
                  if (!line) continue;
                  const payload = line.slice(6).trim();
                  if (!payload || payload === '[DONE]') continue;
                  try {
                    const parsedChunk = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: string } }> };
                    fullAnswer += parsedChunk.choices?.[0]?.delta?.content ?? '';
                  } catch (err) {
                    logSwallowedFailure('ai-chat-stream', 'кусок запасного стрима', err);
                  }
                }
              }
            } else {
              fullAnswer = await callAIWithModelDirect(messagesForAI, getModelForAgent('kuzmich'));
            }
            modelAnswer = fullAnswer;
            if (fullAnswer) {
              const tours = await toursOf(fullAnswer);
              if (kuzmichParts) fullAnswer = checkAnswerPrices(cleanAIResponse(fullAnswer), null, tours.offerTours);
              const finished = finishKuzmichAnswer({
                surface: 'web-stream',
                answer: fullAnswer,
                question: message.trim(),
                toolRuns: null,
                offerTours: tours.offerTours,
                context: turnContext,
                sos: false,
                preloadedLive: turnFacts?.live ?? [],
              });
              fullAnswer = mapAnswerBody(finished.text, (body) => withPlaceLinks(withTourLinks(body, tours)));
              flushWords(fullAnswer);
            }
          }

          if (safeRole === 'tourist') {
            void recordKuzmichAnswer({
              surface: 'web-stream',
              elapsedMs: Date.now() - answerStartedAt,
              turns: commercialHit ? 0 : (loopAnswered ? streamTiming.turns : null),
              toolRounds: commercialHit ? 0 : (loopAnswered ? streamTiming.toolRounds : null),
              path: commercialHit ? 'single' : (loopAnswered ? 'tools' : 'single'),
              provider: loopAnswered ? (streamProvenance.provider ?? null) : null,
              ceilingHit: streamTiming.ceilingHit,
              tokens: commercialHit ? null : answerTokens(streamTiming, { answeredOutsideLoop: !loopAnswered }),
              stall: commercialHit ? null : answerStall(streamTiming),
            });
          }
          if (safeRole === 'tourist' && !commercialHit) {
            // Исход ответа в стриме — грейдеру, как с сайта (аудит 15.10, 1.14):
            // ключ сессии грейдер хэширует сам, ПД чистит сам, потолок в сутки
            // общий. У запасного стрима инструментов не было — журнал пуст ([]).
            // Сборщик витрины модель не звал — оценивать его текст как ответ модели нельзя.
            void gradeKuzmichResponse(message.trim(), modelAnswer, storableSessionId, {
              surface: 'web-stream',
              toolRuns: loopAnswered ? streamToolRuns : [],
              promptFingerprint: loopAnswered ? fingerprintPrompt(KUZMICH_SYSTEM) : undefined,
              provider: loopAnswered ? (streamProvenance.provider ?? null) : null,
              answerPath: loopAnswered ? 'tools' : null,
              toolsOffered: loopAnswered ? KUZMICH_TOOLS.map((t) => t.function.name) : undefined,
            });
          }

          await persistState();
          controller.enqueue(encoder.encode(
            `data: ${JSON.stringify({ type: 'end', finalResponse: sosHead + fullAnswer, ...(sosDetection.detected ? { emergency: true } : {}) })}\n\n`,
          ));
          controller.close();
        } catch (err) {
          if (isDailyBudgetStopped(err)) {
            flushWords(KUZMICH_DAILY_REST_TEXT);
            controller.enqueue(encoder.encode(
              `data: ${JSON.stringify({ type: 'end', finalResponse: sosHead + KUZMICH_DAILY_REST_TEXT })}\n\n`,
            ));
            controller.close();
            return;
          }
          // Даже при полном отказе генерации человек в ЧП уже получил
          // SOS-блок первыми токенами — теряется только ответ модели
          controller.enqueue(encoder.encode(
            `data: ${JSON.stringify({ type: 'error', message: 'Ошибка генерации ответа' })}\n\n`,
          ));
          controller.close();
        }
        });
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (error) {
    if (isDailyBudgetStopped(error)) {
      return NextResponse.json({ success: true, data: { answer: KUZMICH_DAILY_REST_TEXT, dailyStop: true } });
    }
    const msg = safeMsg(error);
    return NextResponse.json({ error: 'Ошибка сервера', details: msg }, { status: 500 });
  }
}
