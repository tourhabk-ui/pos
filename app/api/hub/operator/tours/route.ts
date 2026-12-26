/**
 * POST /api/hub/operator/tours   — Create tour
 * GET  /api/hub/operator/tours   — List tours (paginated)
 * Auth: operator role
 */

import { NextRequest, NextResponse } from 'next/server';
import { loadOwnTourEdits } from '@/lib/tours/moderation-store';
import { tourReviewMark } from '@/lib/tours/moderation';
import { z } from 'zod';
import { requireOperator } from '@/lib/auth/middleware';
import {
  CreateTourSchema,
  PaginationSchema,
  createTour,
  getToursByOperator,
} from '@/lib/api/operator-tours';
import { getOperatorPartnerId } from '@/lib/auth/operator-helpers';
import { requireTeamPermission } from '@/lib/operators/team-access';
import { MainPlaceRejected } from '@/lib/tours/main-place';
import { TourQuotaReached } from '@/lib/operators/cabinet-quotas';
import { zodErrorMessage } from '@/lib/api/zod-errors';
import { query } from '@/lib/database';
import { loadOperatorTourMapReadiness } from '@/lib/operator/screen-queries';
import { buildTourMapReport, type TourMapReadiness } from '@/lib/routes/route-card-status';

export async function GET(request: NextRequest) {
  try {
    const authOrResponse = await requireOperator(request);
    if (authOrResponse instanceof NextResponse) return authOrResponse;

    const operator_id = await getOperatorPartnerId(authOrResponse.userId);
    if (!operator_id) {
      return NextResponse.json({ error: 'Not an operator' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const pagination = PaginationSchema.parse({
      limit: searchParams.get('limit'),
      offset: searchParams.get('offset'),
    });

    const data = await getToursByOperator(operator_id, pagination);

    // Метка проверки у каждого тура (план готовности 23.11, этап 4): тур или
    // правка ждут администратора либо возвращены. Правки не прочитались —
    // «не прочитано», а не «проверки нет»; сам список от этого не падает.
    const ids = data.rows.map((r) => String(r.id));
    const edits = await loadOwnTourEdits(ids, new Map());

    // Какие туры не попадут на карту (#4678). Отказ этой проверки не роняет
    // список: исход «не смогли проверить», а не «маршрута нет».
    const loaded = await loadOperatorTourMapReadiness(operator_id, query);
    const { report, byTourId } = buildTourMapReport(
      loaded.ok ? loaded.facts : null,
      loaded.ok ? loaded.lines : null,
      data.total,
    );
    const readinessOf = (id: string): TourMapReadiness => byTourId.get(id) ?? 'unknown';

    return NextResponse.json({
      success: true,
      data: data.rows.map((r) => ({
        ...r,
        review: edits === null ? 'unknown' as const : tourReviewMark(edits.get(String(r.id))),
        map_readiness: readinessOf(String(r.id)),
      })),
      map_readiness: report,
      pagination: {
        total: data.total,
        limit: data.limit,
        offset: data.offset,
        has_more: data.offset + data.rows.length < data.total,
      },
    });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    console.error('[hub/operator/tours] GET отказ:', `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(error));
    return NextResponse.json({ error: 'Failed to fetch tours' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const authOrResponse = await requireOperator(request);
    if (authOrResponse instanceof NextResponse) return authOrResponse;

    const operator_id = await getOperatorPartnerId(authOrResponse.userId);
    if (!operator_id) {
      return NextResponse.json({ error: 'You are not registered as an operator' }, { status: 403 });
    }

    // Новый тур — это и его цена: менеджеру команды только с правом
    // can_edit_prices, которое даёт владелец кабинета (CRM 2г).
    const denied = await requireTeamPermission(authOrResponse.userId, 'can_edit_prices');
    if (denied) return denied;

    const body = await request.json();
    const input = CreateTourSchema.parse(body);

    const result = await createTour(operator_id, authOrResponse.userId, input);

    return NextResponse.json(
      {
        success: true,
        data: result,
        message: 'Tour created successfully. Add availability dates next.',
      },
      { status: 201 }
    );
  } catch (error) {
    // Главное место выбрано, но его нет, оно скрыто или слито — отказ, тур
    // не создан (проверка и запись в одной транзакции, lib/tours/main-place).
    if (error instanceof MainPlaceRejected) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    // Предел туров до одобрения профиля (#3961) — не сбой, а предел.
    if (error instanceof TourQuotaReached) {
      return NextResponse.json({ error: error.message }, { status: 429 });
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: 'Не удалось прочитать запрос: тело не является корректным JSON' }, { status: 400 });
    }
    // Мёртвая ветка: ZodError.message — JSON-массив issue-объектов и НИКОГДА
    // не содержит подстроку "validation", поэтому эта проверка не срабатывала
    // ни разу, и любая ошибка валидации (пустой title, отрицательная цена)
    // падала в generic 500 без объяснения (аудит кабинета оператора).
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: zodErrorMessage(error) }, { status: 400 });
    }
    const e = error as { code?: string; message?: string };
    console.error('[hub/operator/tours] POST отказ:', `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(error));
    return NextResponse.json({ error: 'Failed to create tour' }, { status: 500 });
  }
}
