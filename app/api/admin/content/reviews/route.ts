import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { query } from '@/lib/database';
import { loyaltySystem } from '@/lib/loyalty/loyalty-system';
import { ApiResponse } from '@/types';
import { ReviewAdminRow, CountRow } from '@/lib/types/db-rows';
import { logText } from '@/lib/log/log-text';

export const dynamic = 'force-dynamic';

function logFailure(what: string, err: unknown): void {
  const code = (err as { code?: unknown } | null)?.code;
  console.error(
    `[admin/content/reviews] ${what}: sqlstate=${typeof code === 'string' ? code : 'нет'}`,
    logText(err instanceof Error ? err.message : err, 200),
  );
}

export async function GET(request: NextRequest) {
  try {
    const adminOrResponse = await requireAdmin(request);
    if (adminOrResponse instanceof NextResponse) return adminOrResponse;

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');
    const offset = (page - 1) * limit;
    const status = searchParams.get('status'); // verified, unverified, pending
    const search = searchParams.get('search');

    const conditions: string[] = [];
    const params: (string | number | boolean)[] = [];
    let paramIndex = 1;

    if (status === 'verified') {
      conditions.push(`r.is_verified = true`);
    } else if (status === 'unverified') {
      conditions.push(`r.is_verified = false`);
    } else if (status === 'pending') {
      // Отзывы о местах без завершённой брони: скрыты, ждут одобрения (1540).
      conditions.push(`COALESCE((to_jsonb(r)->>'is_hidden')::boolean, FALSE) = TRUE`);
    }

    if (search) {
      // Название — маршрута или места (kr, pl); до 13.10 здесь стоял t.title
      // без таблицы t в запросе — поиск падал 42P01.
      conditions.push(`(u.name ILIKE $${paramIndex} OR r.comment ILIKE $${paramIndex} OR kr.title ILIKE $${paramIndex} OR pl.name ILIKE $${paramIndex})`);
      params.push(`%${search}%`);
      paramIndex++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countResult = await query<CountRow>(
      `SELECT COUNT(*) as count FROM reviews r
       LEFT JOIN users u ON r.user_id = u.id
       LEFT JOIN kamchatka_routes kr ON kr.ark_id = r.tour_id
       LEFT JOIN places pl ON pl.ark_id = r.place_id
       ${whereClause}`,
      params
    );

    const reviewsResult = await query<ReviewAdminRow>(
      /**
       * Таблица `reviews` держит отзывы о МАРШРУТАХ и МЕСТАХ, а не о турах.
       *
       * Её `tour_id` — uuid и хранит `ark_id` маршрута: так его читает
       * карточка маршрута (`rv.tour_id::text` против `kamchatka_routes.ark_id`),
       * а `place_id` завела миграция 162 как ссылку на `places.ark_id`.
       * Соединение с `operator_tours` (id bigint) падало целиком — админская
       * модерация не открывалась ни разу.
       *
       * Отзывы о ТУРАХ живут отдельно, в `operator_tour_reviews`, и
       * модерируются из кабинета оператора.
       *
       * Поле называется `subject_name`, а не `tour_name`: имя обязано
       * описывать содержимое, иначе следующий читатель снова соединит его с
       * турами — как и было.
       */
      `SELECT
         r.id, r.user_id, r.tour_id, r.rating, r.comment, r.is_verified, r.created_at,
         COALESCE((to_jsonb(r)->>'is_hidden')::boolean, FALSE) AS is_hidden,
         u.name as user_name,
         COALESCE(kr.title, pl.name) as subject_name
       FROM reviews r
       LEFT JOIN users u ON r.user_id = u.id
       LEFT JOIN kamchatka_routes kr ON kr.ark_id = r.tour_id
       LEFT JOIN places pl ON pl.ark_id = r.place_id
       ${whereClause}
       ORDER BY r.created_at DESC
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, limit, offset]
    );

    return NextResponse.json({
      success: true,
      data: {
        reviews: reviewsResult.rows,
        pagination: {
          page,
          limit,
          total: parseInt(countResult.rows[0].count),
          totalPages: Math.ceil(parseInt(countResult.rows[0].count) / limit),
        },
      },
    } as ApiResponse<unknown>);
  } catch (error) {
    // До 13.10 отказ здесь не оставлял строки в логе — так поиск месяцами
    // падал 42P01 незаметно (§4.0).
    logFailure('список отзывов не прочитан', error);
    return NextResponse.json(
      { success: false, error: 'Ошибка при получении отзывов' } as ApiResponse<null>,
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const adminOrResponse = await requireAdmin(request);
    if (adminOrResponse instanceof NextResponse) return adminOrResponse;

    const body = await request.json() as { id?: unknown; action?: unknown };
    const { id, action } = body;

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ success: false, error: 'ID обязателен' }, { status: 400 });
    }

    if (action === 'verify') {
      // verify снимает и «ждёт модератора» (is_hidden, миграция 1540).
      await query('UPDATE reviews SET is_verified = true, is_hidden = false, updated_at = NOW() WHERE id = $1', [id]);
      // Фото-бонус лояльности — только после одобрения модератором
      // (внутри проверяется наличие фото и дедуп). Fire-and-forget.
      loyaltySystem.awardPhotoBonusIfEligible(String(id)).catch(() => {});
    } else if (action === 'unverify') {
      await query('UPDATE reviews SET is_verified = false, updated_at = NOW() WHERE id = $1', [id]);
    } else if (action === 'delete') {
      await query('DELETE FROM reviews WHERE id = $1', [id]);
    } else {
      return NextResponse.json({ success: false, error: 'Неверное действие' }, { status: 400 });
    }

    return NextResponse.json({ success: true, message: 'Действие выполнено' });
  } catch (error) {
    logFailure('отзыв не обновлён', error);
    return NextResponse.json(
      { success: false, error: 'Ошибка при обновлении отзыва' } as ApiResponse<null>,
      { status: 500 }
    );
  }
}
