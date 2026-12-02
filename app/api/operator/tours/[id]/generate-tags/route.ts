/**
 * POST /api/operator/tours/[id]/generate-tags
 * Генерирует AI-теги для фотографий тура (только для операторов)
 */

import { NextRequest, NextResponse } from 'next/server';
import { tagTourPhotos } from '@/lib/ai/image-tagger';
import { isDailyBudgetStopped, OPERATOR_AI_DAILY_LIMIT_TEXT } from '@/lib/ai/daily-spend-gate';
import { query } from '@/lib/database';
import { requireOperator } from '@/lib/auth/middleware';
import { getOperatorPartnerId } from '@/lib/auth/operator-helpers';
import { aiQuotaRefusal, takeOperatorAiCall } from '@/lib/operators/ai-quota';

export const dynamic = 'force-dynamic';

async function getStrictOperatorId(request: NextRequest): Promise<string | NextResponse> {
  const operatorOrResponse = await requireOperator(request);
  if (operatorOrResponse instanceof NextResponse) {
    return operatorOrResponse;
  }

  if (operatorOrResponse.role !== 'operator') {
    return NextResponse.json(
      { success: false, error: 'Недостаточно прав доступа' },
      { status: 403 }
    );
  }

  const operatorId = await getOperatorPartnerId(operatorOrResponse.userId);
  if (!operatorId) {
    return NextResponse.json(
      { success: false, error: 'Партнёрский профиль оператора не найден' },
      { status: 404 }
    );
  }

  return operatorId;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const operatorIdOrResponse = await getStrictOperatorId(request);
    if (operatorIdOrResponse instanceof NextResponse) {
      return operatorIdOrResponse;
    }
    const operatorId = operatorIdOrResponse;

    const { id: tourId } = await params;

    // Получаем данные тура только при подтверждённом владении.
    const tourResult = await query<{
      id: string;
      title: string;
      photos: string[];
    }>(
      // Колонки images в operator_tours нет (DB_SCHEMA): запрос с ней
      // отвечал 500 всегда.
      `SELECT id, title, photos
       FROM operator_tours
       WHERE id = $1 AND operator_id = $2 AND deleted_at IS NULL`,
      [tourId, operatorId]
    );

    if (tourResult.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Тур не найден' },
        { status: 404 }
      );
    }

    const tour = tourResult.rows[0];

    // Собираем URL фотографий
    const photoUrls: string[] = [
      ...(Array.isArray(tour.photos) ? tour.photos : []),
    ].filter((url) => typeof url === 'string' && url.startsWith('http'));

    if (photoUrls.length === 0) {
      return NextResponse.json(
        { success: false, error: 'У тура нет фотографий для анализа' },
        { status: 422 }
      );
    }

    // Дневной предел ИИ компании (#3961): после владения и снимков, до модели.
    const quota = await takeOperatorAiCall(operatorId, 'photo_tags');
    if (!quota.ok) {
      const refusal = aiQuotaRefusal(quota);
      return NextResponse.json({ success: false, error: refusal.error }, { status: refusal.status });
    }

    // Генерируем теги
    const result = await tagTourPhotos(photoUrls);

    // Ни один снимок не разобран — сообщаем причину и НЕ пишем пустые теги
    // поверх существующих. Раньше здесь молча сохранялся пустой объект, а
    // ответ рапортовал «проанализировано N фото», хотя не удалось ни одно.
    if (result.analyzed === 0) {
      return NextResponse.json(
        { success: false, error: `Не удалось разобрать фотографии: ${result.reason}` },
        { status: 502 }
      );
    }

    // Сохраняем в БД. Раньше UPDATE шёл в таблицу tours, которой в схеме нет
    // (CLAUDE.md: только operator_tours) — то есть теги терялись даже тогда,
    // когда модель их возвращала.
    await query(
      `UPDATE operator_tours
       SET ai_tags = $1::jsonb, updated_at = NOW()
       WHERE id = $2 AND operator_id = $3 AND deleted_at IS NULL`,
      [JSON.stringify(result.tags), tourId, operatorId]
    );

    return NextResponse.json({
      success: true,
      data: {
        tourId,
        tourTitle: tour.title,
        tags: result.tags,
        // Факт, а не замысел: сколько снимков реально дали теги.
        photosAnalyzed: result.analyzed,
        photosAttempted: result.attempted,
      },
    });
  } catch (error) {
    // Стоп расхода на ИИ за сутки — не сбой, а лимит (#3961): называем его.
    if (isDailyBudgetStopped(error)) {
      return NextResponse.json({ success: false, error: OPERATOR_AI_DAILY_LIMIT_TEXT }, { status: 503 });
    }
    return NextResponse.json(
      { success: false, error: 'Ошибка генерации тегов' },
      { status: 500 }
    );
  }
}

/** GET — получить текущие ai_tags тура */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const operatorIdOrResponse = await getStrictOperatorId(request);
    if (operatorIdOrResponse instanceof NextResponse) {
      return operatorIdOrResponse;
    }
    const operatorId = operatorIdOrResponse;
    const { id: tourId } = await params;

    const result = await query<{ ai_tags: Record<string, unknown> }>(
      `SELECT ai_tags
       FROM operator_tours
       WHERE id = $1 AND operator_id = $2 AND deleted_at IS NULL`,
      [tourId, operatorId]
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Тур не найден' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      data: result.rows[0].ai_tags ?? {},
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: 'Ошибка' }, { status: 500 });
  }
}
