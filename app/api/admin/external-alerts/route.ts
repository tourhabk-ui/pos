import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/lib/database';
import { ApiResponse } from '@/types';
import { requireAdmin } from '@/lib/auth/middleware';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { REOPENING_WINDOW_DAYS } from '@/lib/services/safety/park-reopening';
import { BIND_WINDOW_DAYS } from '@/lib/services/safety/park-route-opening';
import { PARK_ROUTE_OPENING_TYPE } from '@/lib/services/safety/alert-place-scope';

export const dynamic = 'force-dynamic';

/**
 * Ручное управление алертами безопасности (таблица external_alerts).
 * Автоконвейер (cron/safety-ingest) ловит только то, что есть в источниках;
 * разовые новости (дорожные ограничения от подрядчиков, распоряжения) админ
 * заводит здесь — дальше их разливает по точкам тот же safety-ingest, они
 * попадают в мобильный баннер, карточки точек и live-контекст Кузьмича.
 */

const ZONES = ['northern', 'eastern', 'western', 'avachinsky'] as const;
/**
 * `park_closure` (29.10, карт-бланш владельца): закрытие маршрутов природного
 * парка — как у автоконвейера (#2133), привязывается ПАРКОМ, не зоной: зона
 * «avachinsky» — это и Налычево, и город. Парки — слаги справочника `parks`,
 * зоны у такой тревоги пустые (PARK_SCOPED_SQL красит то, что лежит в парке).
 * Еженедельная сводка Минтура до 29.10 в ленту не попадала вовсе, и руками
 * положить «закрыты парки» было нельзя — типа не было.
 */
const ALERT_TYPES = ['road_closure', 'info', 'flood', 'fire_danger', 'volcanic_eruption', 'tsunami_warning', 'park_closure'] as const;

const CreateAlertSchema = z.object({
  title: z.string().min(5, 'Заголовок минимум 5 символов').max(200),
  description: z.string().max(2000).optional(),
  alertType: z.enum(ALERT_TYPES, { message: 'Недопустимый тип алерта' }),
  severity: z.number().int().min(0).max(3),
  affectedZones: z.array(z.enum(ZONES)).default([]),
  /** Слаги закрытых парков (parks.slug) — обязательны у park_closure, запрещены у прочих. */
  affectedParks: z.array(z.string().regex(/^[a-z0-9-]{2,64}$/, 'Слаг парка — латиница, цифры и дефис')).max(20).optional(),
  expiresAt: z.string().datetime({ offset: true, message: 'expiresAt — ISO дата со смещением' }),
  sourceUrl: z.string().url().optional(),
  externalId: z.string().max(100).optional(),
  /**
   * Основание — документ, по которому введено ограничение (10.10): «Приказ
   * КГКУ "Камчатуправтодор" от 08.10.2026 № 122 …». Вписанное человеком
   * помечается manual — экран не пишет «распознано со снимка».
   */
  basisTitle: z.string().trim().min(5, 'Основание — минимум 5 символов').max(400).optional(),
  basisUrl: z.string().url().regex(/^https:\/\//, 'Ссылка на основание — только https').max(500).optional(),
});

function slugify(title: string): string {
  return title.toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * GET /api/admin/external-alerts - Активные алерты (ручные и автоматические)
 *
 * И сводки об открытии парков за окно прохода (REOPENING_WINDOW_DAYS), не
 * отклонённые: они рождаются истёкшими, но снимают парки с закрытий, и
 * дежурный должен их видеть, чтобы отклонить ложную (DELETE по id). Так же —
 * открытия маршрутов парков (#4266) за окно привязки (BIND_WINDOW_DAYS): они
 * снимают закрытие с мест маршрута.
 */
export async function GET(request: NextRequest) {
  try {
    const adminOrResponse = await requireAdmin(request);
    if (adminOrResponse instanceof NextResponse) return adminOrResponse;

    const result = await query(
      `SELECT id, alert_type, severity, title, description, affected_zones,
              created_at, expires_at, source_url, external_id,
              basis_title, basis_url, basis_origin, basis_check_outcome
       FROM external_alerts
       WHERE expires_at > ${UTC_WALL_NOW_SQL}
          OR (alert_type = 'park_reopening'
              AND ended_by IS NULL
              AND COALESCE(last_published_at, created_at) > ${UTC_WALL_NOW_SQL} - make_interval(days => $1::int))
          OR (alert_type = $3
              AND ended_by IS NULL
              AND COALESCE(last_published_at, created_at) > ${UTC_WALL_NOW_SQL} - make_interval(days => $2::int))
       ORDER BY severity DESC, created_at DESC
       LIMIT 100`,
      [REOPENING_WINDOW_DAYS, BIND_WINDOW_DAYS, PARK_ROUTE_OPENING_TYPE]
    );

    return NextResponse.json({
      success: true,
      data: { alerts: result.rows, count: result.rows.length }
    } as ApiResponse<unknown>);

  } catch (error) {
    return NextResponse.json(
      { success: false, error: 'Ошибка при получении алертов' } as ApiResponse<null>,
      { status: 500 }
    );
  }
}

/**
 * POST /api/admin/external-alerts - Создать ручной алерт
 */
export async function POST(request: NextRequest) {
  try {
    const adminOrResponse = await requireAdmin(request);
    if (adminOrResponse instanceof NextResponse) return adminOrResponse;

    const body = await request.json();
    const parsed = CreateAlertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Некорректные данные' } as ApiResponse<null>,
        { status: 400 }
      );
    }

    const { title, description, alertType, severity, affectedZones, affectedParks, expiresAt, sourceUrl, externalId, basisTitle, basisUrl } = parsed.data;

    const expires = new Date(expiresAt);
    if (expires.getTime() <= Date.now()) {
      return NextResponse.json(
        { success: false, error: 'expiresAt должен быть в будущем' } as ApiResponse<null>,
        { status: 400 }
      );
    }

    // Адресат тревоги: парк — у закрытия парка, зона — у остальных. Без
    // адресата тревога не красит никого и в ленте читается как край целиком.
    if (alertType === 'park_closure') {
      if (!affectedParks || affectedParks.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Закрытие парка: укажите хотя бы один парк (affectedParks, слаги справочника parks)' } as ApiResponse<null>,
          { status: 400 }
        );
      }
      const known = await query(`SELECT slug FROM parks WHERE slug = ANY($1::text[])`, [affectedParks]);
      const knownSlugs = new Set((known.rows as Array<{ slug: string }>).map((r) => r.slug));
      const unknown = affectedParks.filter((s) => !knownSlugs.has(s));
      if (unknown.length > 0) {
        return NextResponse.json(
          { success: false, error: `Парка нет в справочнике: ${unknown.join(', ')}` } as ApiResponse<null>,
          { status: 400 }
        );
      }
    } else {
      if (affectedParks && affectedParks.length > 0) {
        return NextResponse.json(
          { success: false, error: 'Парки указываются только у закрытия парка (park_closure)' } as ApiResponse<null>,
          { status: 400 }
        );
      }
      if (affectedZones.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Укажите хотя бы одну зону' } as ApiResponse<null>,
          { status: 400 }
        );
      }
    }

    const externalIdFinal = externalId || `manual-${slugify(title)}`;

    const result = await query(
      `INSERT INTO external_alerts (
        alert_type, severity, title, description,
        affected_zones, created_at, expires_at, source_url, external_id,
        basis_title, basis_url, basis_origin, affected_parks
      ) VALUES ($1, $2, $3, $4, $5, ${UTC_WALL_NOW_SQL}, $6, $7, $8, $9::text, $10::text,
                CASE WHEN $9::text IS NULL THEN NULL ELSE 'manual' END, $11::text[])
      ON CONFLICT (external_id) DO NOTHING
      RETURNING id`,
      [alertType, severity, title, description ?? '', alertType === 'park_closure' ? [] : affectedZones, expires, sourceUrl ?? null, externalIdFinal,
        basisTitle ?? null, basisTitle ? (basisUrl ?? null) : null,
        alertType === 'park_closure' ? affectedParks ?? null : null]
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: `Алерт с external_id «${externalIdFinal}» уже существует` } as ApiResponse<null>,
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      data: { id: result.rows[0].id, externalId: externalIdFinal },
      message: 'Алерт создан. Точки зоны обновятся при ближайшем safety-ingest (до 5 минут).'
    } as ApiResponse<unknown>, { status: 201 });

  } catch (error) {
    return NextResponse.json(
      { success: false, error: 'Ошибка при создании алерта' } as ApiResponse<null>,
      { status: 500 }
    );
  }
}
