/**
 * POST /api/planner/recommend
 * AI-powered trip recommendation based on user profile, group, and interests.
 * Optionally loads saved preferences from AgentMemory for authenticated users.
 */

import { serverTiming } from '@/lib/planner/server-timing';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { INTERESTS_MAX, describeRecommendError } from '@/lib/planner/recommend-errors';
import { recommendTrip } from '@/lib/planner/engine';
import { plannerSession } from '@/lib/planner/require-session';
import { agentMemory } from '@/lib/agents/memory/agent-memory';
import { MAX_REST_DAYS } from '@/lib/planner/travel-style';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { tripDatesProblem } from '@/lib/planner/calendar-days';
import { tripCalendarDays } from '@/lib/planner/flow-balance';
import { fetchSelfFillPlaces } from '@/lib/planner/self-fill';
import { fillFreePlanDays, fillMissingPlanDays } from '@/lib/planner/fill-free-days';
import { MAX_ADULTS } from '@/lib/planner/party-limits';

/** Потолок заметки о здоровье: коротко, «колено, астма», а не история болезни. */
const HEALTH_NOTES_MAX = 300;

/**
 * Предел частоты (#3199, (а)-1). Роут публичный, а сборка плана может звать
 * флагманскую модель — без предела любой цикл со стороны платил бы ею без
 * счёта. Общий лимит Edge есть только при Upstash, которого нет. Потолок
 * строже чата планера (20/мин): здесь каждый запрос — целый план; и с запасом
 * для людей за одним адресом. Ключ — доверенный адрес (x-real-ip первым):
 * подмена X-Forwarded-For лимит не обходит, ЕСЛИ x-real-ip ставит прокси.
 * Ставит ли его прокси Timeweb, пока не подтверждено (проба
 * client-ip-headers-probe, lib/security/client-ip-headers.ts); если нет —
 * предел обходится сменой заголовка, и это общий долг 58 роутов, а не этого.
 */
export const RECOMMEND_LIMIT_PER_MIN = 10;
const recommendLimiter = createRateLimiter({ windowMs: 60_000, max: RECOMMEND_LIMIT_PER_MIN });


interface SavedPrefs {
  interests?: string[];
  fitnessLevel?: string;
  budgetTier?: string;
  adults?: number;
}

const RecommendSchema = z.object({
  // Потолок с запасом над числом чипов формы (14): прежние 12 отвергали
  // человека, отметившего почти всё (снимок владельца 26.09).
  interests: z.array(z.string().max(40)).min(1).max(INTERESTS_MAX),
  arrivalDate: z.string().date().optional(),
  departureDate: z.string().date().optional(),
  flightArrivalTime: z.string().max(5).optional(),
  flightDepartureTime: z.string().max(5).optional(),
  adults: z.number().int().min(1).max(MAX_ADULTS).default(2),
  children: z.array(z.number().int().min(0).max(17)).max(10).default([]),
  fitnessLevel: z.enum(['beginner', 'moderate', 'active']).default('moderate'),
  budgetTier: z.enum(['economy', 'comfort', 'premium']).default('comfort'),
  seasickness: z.boolean().default(false),
  // Здоровье — особая категория ПД. Приходит ТОЛЬКО сюда, в наш движок: в
  // модель (зарубежную, §8) не уходит, в память предпочтений не пишется, в
  // лог не попадает. Сторож: tests/unit/planner-health-stays-local.test.ts.
  healthNotes: z.string().trim().max(HEALTH_NOTES_MAX).optional(),
  mobilityLevel: z.enum(['full', 'limited', 'wheelchair']).optional(),
  // Стиль поездки и дни отдыха (владелец 26.09, lib/planner/travel-style).
  travelStyle: z.enum(['self', 'operator', 'mixed']).optional(),
  restDays: z.number().int().min(0).max(MAX_REST_DAYS).optional(),
  // Планер 2.0, этап 1 (слово владельца «го», 18.12): пустые дни —
  // местами из базы, кроме спокойного темпа по просьбе человека.
  keepFreeDays: z.boolean().optional(),
  // Прилетает человек или живёт в крае (владелец 27.09,
  // lib/planner/trip-origin). Нет — прежнее поведение: считаем, что прилетает.
  tripOrigin: z.enum(['visitor', 'local']).optional(),
});

export async function POST(req: NextRequest) {
  if (!recommendLimiter.check(getTrustedClientIp(req.headers))) {
    return NextResponse.json(
      { success: false, error: 'Слишком много запросов. Попробуйте через минуту.' },
      { status: 429 },
    );
  }

  // Только после входа (слово владельца 14.11 «6-3»: без входа планер не
  // работает). До 14.11 вход был необязателен и читался для сохранённых
  // предпочтений. lib/planner/require-session.
  const session = await plannerSession(req);
  if (session instanceof NextResponse) return session;
  const userId = session.userId;

  // Битый JSON — ошибка запроса, а не сбой сборки (разбор 14.11, экран-15).
  let rawBody: unknown;
  try { rawBody = await req.json(); } catch {
    return NextResponse.json({ success: false, error: 'Некорректный JSON' }, { status: 400 });
  }

  try {

    // If authenticated, merge saved preferences (request body wins)
    let mergedBody: unknown = rawBody;
    if (userId) {
      try {
        const entry = await agentMemory.get('tourist-agency', 'user_preference', `user_${userId}_prefs`);
        if (entry) {
          const saved = entry.value as SavedPrefs;
          const bodyObj = rawBody as Record<string, unknown>;
          mergedBody = {
            interests:    bodyObj.interests    ?? saved.interests,
            fitnessLevel: bodyObj.fitnessLevel ?? saved.fitnessLevel,
            budgetTier:   bodyObj.budgetTier   ?? saved.budgetTier,
            adults:       bodyObj.adults       ?? saved.adults,
            ...bodyObj,
          };
        }
      } catch (err) {
        // Без сохранённых предпочтений план собирается по телу запроса.
        logSwallowedFailure('planner-recommend', 'чтение предпочтений', err);
      }
    }

    const parsed = RecommendSchema.parse(mergedBody);

    // Равные даты допустимы: это поездка на ОДИН день. Форма их и так
    // позволяет (`min={arrival}`), а сервер отвергал — и житель края,
    // собравший однодневный выход, получал отказ на том, что форма разрешила.
    if (parsed.arrivalDate && parsed.departureDate && parsed.departureDate < parsed.arrivalDate) {
      return NextResponse.json(
        // Нейтрально: у местного прилёта нет, а даты те же самые — первый и
        // последний день поездки (lib/planner/trip-origin).
        { success: false, error: 'Дата окончания должна быть позже даты начала' },
        { status: 400 },
      );
    }
    // Те же границы, что у анкеты (разбор планера 14.11, экран-7): начало не в
    // прошлом по Камчатке и не длиннее MAX_TRIP_DAYS. Правило одно —
    // tripDatesProblem. Один день — только у жителя края: у приезжего план
    // из одного «Прилёта» без вылета (разбор 14.11, движок-16), как и в анкете.
    if (parsed.arrivalDate && parsed.departureDate) {
      const problem = tripDatesProblem(parsed.arrivalDate, parsed.departureDate, parsed.tripOrigin === 'local');
      if (problem) return NextResponse.json({ success: false, error: problem }, { status: 400 });
    }

    // План — сразу, без ожидания модели (фича 7, слово владельца 23.11):
    // «Подробная программа» — по кнопке, /api/planner/itinerary.
    // Замер этапов (фича 7, 23.11): только имена этапов и миллисекунды —
    // в заголовок Server-Timing (видно во вкладке Network) и строкой в лог.
    const stages: Array<[string, number]> = [];
    const t0 = performance.now();
    const recommendation = await recommendTrip(parsed, { itinerary: 'plain', onStage: (stage, ms) => { stages.push([stage, ms]); } });
    // Ноль пустых дней по умолчанию: пропуски, хвост и «Свободный день» /
    // «на своё усмотрение» — самостоятельными местами из базы. Спокойный
    // темп (keepFreeDays) оставляет их свободными. База не ответила — дни
    // как были.
    if (!parsed.keepFreeDays && recommendation.days.length > 0 && parsed.arrivalDate && parsed.departureDate) {
      try {
        const month = Number(parsed.arrivalDate.slice(5, 7)) || 1;
        const places = await fetchSelfFillPlaces(month, 24);
        const tripDays = tripCalendarDays(parsed.arrivalDate, parsed.departureDate);
        const missing = fillMissingPlanDays(recommendation.days, tripDays > 0 ? tripDays : null, places, '');
        const free = fillFreePlanDays(missing.days, places, '');
        recommendation.days = free.days;
        if (missing.filled.length + free.filled.length > 0) {
          recommendation.warnings = recommendation.warnings.filter((w) => !(w.type === 'duration' && /^Наполнили /.test(w.message)));
        }
      } catch (err) {
        console.error('[planner/recommend] пустые дни не заполнились:', err instanceof Error ? err.message : String(err));
      }
    }
    const totalMs = Math.round(performance.now() - t0);

    // Fire-and-forget: persist preferences for authenticated users
    if (userId) {
      agentMemory.remember({
        agent_id:    'tourist-agency',
        memory_type: 'user_preference',
        key:         `user_${userId}_prefs`,
        value: {
          interests:    parsed.interests,
          fitnessLevel: parsed.fitnessLevel,
          budgetTier:   parsed.budgetTier,
          adults:       parsed.adults,
          savedAt:      new Date().toISOString(),
        },
        confidence: 1.0,
        source:     'recommend_request',
      }).catch((err) => logSwallowedFailure('planner-recommend', 'запись предпочтений', err));
    }

    console.info(`[planner/recommend] этапы, мс: ${stages.map(([n, ms]) => `${n}=${ms}`).join(' ')} total=${totalMs} days=${recommendation.days.length}`);
    return NextResponse.json({ success: true, data: recommendation }, {
      headers: { 'Server-Timing': serverTiming(stages, totalMs) },
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: describeRecommendError(err.issues), details: err.issues },
        { status: 400 },
      );
    }
    // Текст исключения наружу не уходит: у PostgreSQL и провайдеров модели он
    // называет таблицы, колонки и адреса. Планер показывает поле человеку.
    logSwallowedFailure('planner-recommend', 'сборка плана', err);
    return NextResponse.json(
      { success: false, error: 'План не собрался — попробуйте ещё раз через минуту' },
      { status: 500 },
    );
  }
}
