import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { ApiResponse } from '@/types';
import { requireOperator } from '@/lib/auth/middleware';
import { getOperatorPartnerId } from '@/lib/auth/operator-helpers';
import { isRowId } from '@/lib/text/slugify';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/**
 * POST /api/operator/tours/[id]/deactivate
 * Деактивация тура (снятие с публикации)
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userOrResponse = await requireOperator(request);
    if (userOrResponse instanceof NextResponse) {
      return userOrResponse;
    }

    const operatorId = await getOperatorPartnerId(userOrResponse.userId);
    if (!operatorId) {
      return NextResponse.json({
        success: false,
        error: 'Партнёрский профиль оператора не найден'
      } as ApiResponse<null>, { status: 404 });
    }

    const { id } = await params;
    // Номер тура — число. Не число база не прочла бы вовсе (22P02), и отказ
    // уходил наружу сырым текстом; для человека это тот же «тур не найден».
    if (!isRowId(id)) {
      return NextResponse.json({ success: false, error: 'Тур не найден' } as ApiResponse<null>, { status: 404 });
    }

    // Проверяем что тур принадлежит оператору
    const tourResult = await query(
      `SELECT id, title AS name, is_active, operator_id FROM operator_tours WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );

    if (tourResult.rows.length === 0) {
      return NextResponse.json({
        success: false,
        error: 'Тур не найден'
      } as ApiResponse<null>, { status: 404 });
    }

    const tour = tourResult.rows[0];

    // Проверка владельца
    if (tour.operator_id !== operatorId) {
      return NextResponse.json({
        success: false,
        error: 'Тур не найден'
      } as ApiResponse<null>, { status: 404 });
    }

    // Проверка что тур активен
    if (!tour.is_active) {
      return NextResponse.json({
        success: false,
        error: 'Тур уже деактивирован'
      } as ApiResponse<null>, { status: 400 });
    }

    // Деактивируем тур. Компания — и в самой записи, а не только в проверке
    // выше (#3961): запись чужой строки не держится на одном сравнении в коде.
    await query(
      `UPDATE operator_tours SET is_active = false, updated_at = NOW()
        WHERE id = $1 AND operator_id = $2 AND deleted_at IS NULL`,
      [id, operatorId]
    );

    return NextResponse.json({
      success: true,
      data: {
        id: tour.id,
        name: tour.name,
        status: 'draft',
        isActive: false
      },
      message: 'Тур деактивирован'
    });

  } catch (error) {
    // Причина — в лог с кодом; человеку — слова, а не текст ошибки базы.
    logSwallowedFailure('operator/tours/deactivate', 'снятие тура с показа', error);
    return NextResponse.json({
      success: false,
      error: 'Не удалось снять тур с показа. Попробуйте ещё раз.',
    } as ApiResponse<null>, { status: 500 });
  }
}
