/**
 * POST /api/preparation/share — создать брифинг похода по ссылке.
 *
 * План подготовки живёт локально на устройстве (anonymous-first). Здесь он
 * впервые получает серверное хранение — ровно в тот момент, когда в нём
 * появляется смысл: планом делятся с контактом вне маршрута.
 *
 * Отдаём ссылку, а не отправляем сообщение: контактных данных получателя мы
 * не собираем (см. миграцию 870). Положения в снимке нет — брифинг про план
 * и время возврата, а не про то, где человек.
 *
 * ── Текст на странице пишет платформа (проверка пишущих маршрутов 02.12) ───
 *
 * Ссылка публичная и создаётся без входа. До этого дня снимок целиком
 * присылало устройство, и сервер писал его в базу как есть: название
 * маршрута, список «не закрыто» и пять строк без предела длины. На странице
 * Ведара с кнопкой 112 можно было показать любой текст. Теперь снимок
 * собирает сервер (lib/preparation/briefing-compose): название — из записи
 * маршрута, слова — из словарей платформы, время — из проверенных полей
 * запроса и с часов сервера. От устройства берутся только числа и состояние
 * полевого пакета. Тело больше предела не читается вовсе. Время возврата в
 * прошлом или дальше срока жизни ссылки — отказ со словами
 * (returnTimeRefusal): такая ссылка обманула бы контакта.
 *
 * Сторож: tests/unit/briefing-share-server-snapshot.test.ts.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { pool } from '@/lib/db-pool';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { briefingExpiry, returnTimeRefusal } from '@/lib/preparation/briefing';
import { BRIEFING_MAX_WAYPOINTS, composeBriefingSnapshot } from '@/lib/preparation/briefing-compose';
import { readBodyLimited } from '@/lib/mcp/read-body';
import { isRealDate } from '@/lib/analytics/kamchatka-day';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const dynamic = 'force-dynamic';

// Ссылка создаётся человеком руками — десяти в час хватает с запасом,
// а массовую генерацию токенов анонимом это останавливает.
const limiter = createRateLimiter({ windowMs: 3_600_000, max: 10 });

/** Тело запроса — полтора десятка коротких полей. Больше — не читается вовсе. */
const SHARE_BODY_MAX_BYTES = 32 * 1024;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const BodySchema = z.object({
  routeId: z.string().uuid(),
  routeVersion: z.number().int().min(1).max(100_000).optional(),
  departureAt: z.string().regex(ISO_DATE).refine(isRealDate, 'Такой даты нет').nullable().optional(),
  // Дробная часть секунды у формата любой длины — отсюда предел до формы.
  returnBy: z.string().max(40).datetime().nullable().optional(),
  answers: z.object({
    duration: z.enum(['under_4h', 'day', 'overnight', 'multi_day']).optional(),
    party: z.enum(['solo', 'group', 'guided']).optional(),
    experience: z.enum(['first_time', 'some', 'confident']).optional(),
    ownership: z.enum(['own_all', 'partial_rent', 'need_advice']).optional(),
  }).default({}),
  // Снимок собирается на клиенте (состояние пакета известно только ему) и
  // здесь проверяется по форме: лишние поля отсекаются, положение человека
  // схемой не предусмотрено вовсе — его нельзя передать даже намеренно.
  snapshot: z.object({
    // То, что знает только устройство. Слова отсюда идут на страницу лишь
    // через словари платформы.
    routeGrade: z.string().max(40),
    waypointsCount: z.number().int().min(0).max(BRIEFING_MAX_WAYPOINTS),
    packReadiness: z.enum(['ready', 'partial', 'not_ready', 'unknown']),
    preparedDomains: z.number().int().min(0).max(50),
    totalDomains: z.number().int().min(0).max(50),
    openActions: z.array(z.string().max(200)).max(20),
    // Эти поля присылает и прежний клиент. Они принимаются по форме, чтобы
    // его запрос не отвергался, и НЕ используются: то же самое сервер берёт
    // из записи маршрута, из проверенных полей запроса и со своих часов.
    routeTitle: z.string().max(200).optional(),
    routeVersion: z.number().int().min(1).max(100_000).optional(),
    departureAt: z.string().max(40).nullable().optional(),
    returnBy: z.string().max(40).nullable().optional(),
    duration: z.string().max(40).nullable().optional(),
    party: z.string().max(40).nullable().optional(),
    takenAt: z.string().max(40).optional(),
  }).strict(),
});

/**
 * Отказ по форме запроса — словами для человека, а не сообщением разборщика:
 * оно на английском и называет устройство схемы. Что именно не так, человеку
 * нужно знать у двух полей, которые он вводит сам.
 */
function refusalFor(field: unknown): string {
  if (field === 'returnBy') return 'Время возврата не прочиталось — проверьте дату и время.';
  if (field === 'departureAt') return 'Дата выхода не прочиталась — проверьте её.';
  if (field === 'routeId') return 'Маршрут не указан или указан неверно.';
  return 'Запрос собран неверно — обновите страницу и создайте ссылку снова.';
}

export async function POST(request: NextRequest) {
  if (!limiter.check(getClientIp(request.headers))) {
    return NextResponse.json(
      { success: false, error: 'Слишком много ссылок — попробуйте через час' },
      { status: 429 },
    );
  }

  const raw = await readBodyLimited(request, SHARE_BODY_MAX_BYTES);
  if (raw === null) {
    return NextResponse.json({ success: false, error: 'Запрос слишком большой' }, { status: 413 });
  }
  let body: unknown;
  try { body = JSON.parse(raw); } catch {
    return NextResponse.json({ success: false, error: 'Неверный JSON' }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: refusalFor(parsed.error.issues[0]?.path[0]) },
      { status: 400 },
    );
  }

  const { routeId, departureAt, returnBy, answers, snapshot } = parsed.data;

  // Время возврата в прошлом или дальше срока жизни ссылки: ссылка соврала бы
  // контакту с первой секунды либо умерла бы до возврата. Отказ со словами.
  const refusal = returnTimeRefusal(returnBy ?? null);
  if (refusal) {
    return NextResponse.json({ success: false, error: refusal }, { status: 400 });
  }

  try {
    // id из клиента — в пространстве VIEW (COALESCE(ark_id, id)), а FK плана
    // смотрит на kamchatka_routes.id. Резолвим по обоим, иначе маршрут с
    // заполненным ark_id не сохранится (тот же разрыв, что чинил этап 1).
    const routeRes = await pool.query<{ id: string; title: string; park_name: string | null; route_version: number }>(
      `SELECT id, title, park_name, COALESCE(route_version, 1) AS route_version
         FROM kamchatka_routes
        WHERE (id = $1 OR ark_id = $1) AND is_visible = TRUE
        LIMIT 1`,
      [routeId],
    );
    const route = routeRes.rows[0];
    if (!route) {
      return NextResponse.json({ success: false, error: 'Маршрут не найден' }, { status: 404 });
    }

    const composed = composeBriefingSnapshot(
      {
        routeGrade: snapshot.routeGrade,
        waypointsCount: snapshot.waypointsCount,
        packReadiness: snapshot.packReadiness,
        preparedDomains: snapshot.preparedDomains,
        totalDomains: snapshot.totalDomains,
        openActions: snapshot.openActions,
      },
      { title: route.title, version: route.route_version, parkName: route.park_name },
      { departureAt: departureAt ?? null, returnBy: returnBy ?? null, answers },
    );
    if (composed.droppedActions > 0) {
      // Заголовки, которых движок не пишет: устаревший клиент либо чужой
      // текст. Сам текст в лог не идёт — только число.
      console.warn(`[preparation/share] в «не закрыто» отброшено заголовков не из движка: ${composed.droppedActions}`);
    }

    const planRes = await pool.query<{ id: string }>(
      `INSERT INTO trip_preparation_plans
         (route_id, route_version, departure_at, duration_type, party_size, experience, ownership)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        route.id,
        route.route_version,
        departureAt ?? null,
        answers.duration ?? null,
        answers.party ?? null,
        answers.experience ?? null,
        answers.ownership ?? null,
      ],
    );
    const planId = planRes.rows[0].id;

    const expiresAt = briefingExpiry(returnBy ?? null);

    const shareRes = await pool.query<{ token: string; expires_at: string }>(
      `INSERT INTO trip_preparation_shares (plan_id, snapshot, scope, expires_at)
       VALUES ($1, $2::jsonb, 'briefing', $3)
       RETURNING token, expires_at`,
      [planId, JSON.stringify(composed.snapshot), expiresAt.toISOString()],
    );

    await pool.query(
      `INSERT INTO trip_preparation_events (plan_id, event_type, actor, metadata)
       VALUES ($1, 'briefing_shared', 'user', $2::jsonb)`,
      [planId, JSON.stringify({ scope: 'briefing' })],
    ).catch((err: unknown) => {
      // Журнал не критичен для выдачи ссылки, но отказ назван (§4.0).
      logSwallowedFailure('preparation/share', 'журнал события «брифинг создан»', err);
    });

    return NextResponse.json({
      success: true,
      data: {
        token: shareRes.rows[0].token,
        expiresAt: shareRes.rows[0].expires_at,
        path: `/briefing/${shareRes.rows[0].token}`,
      },
    });
  } catch (err) {
    logSwallowedFailure('preparation/share', 'создание ссылки на брифинг', err);
    return NextResponse.json({ success: false, error: 'Не удалось создать ссылку' }, { status: 500 });
  }
}
