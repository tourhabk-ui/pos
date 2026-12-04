/**
 * GET  /api/places/[id]/reviews — список отзывов о месте
 * POST /api/places/[id]/reviews — оставить отзыв (с rate-limit)
 *
 * Публикация — как у отзывов о турах (lib/reviews/place-review-gate): есть
 * завершённая бронь тура к этому месту — отзыв виден сразу; нет — отзыв
 * сохраняется скрытым и ждёт модератора. В списке — только видимые.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/lib/database';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { containsProfanity } from '@/lib/services/profanity-filter';
import { publicReviewerName } from '@/lib/reviews/public-name';
import { getUserFromRequest } from '@/lib/auth/jwt';
import {
  decidePlaceReviewPublication,
  placeReviewVisibleSql,
} from '@/lib/reviews/place-review-gate';

export const dynamic = 'force-dynamic';

const reviewLimiter = createRateLimiter({ windowMs: 60_000 * 60, max: 3 }); // 3 в час

const PostSchema = z.object({
  rating:     z.number().int().min(1).max(5),
  comment:    z.string().trim().max(3000).optional().default(''),
  authorName: z.string().trim().min(1).max(100).default('Турист'),
});

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!id || id.length < 10) {
    return NextResponse.json({ success: false, error: 'Некорректный ID' }, { status: 400 });
  }

  try {
    const place = await query(
      `SELECT ark_id FROM places WHERE (ark_id::text = $1 OR id = $1) AND is_visible = true`,
      [id]
    );
    if (!place.rows[0]) {
      return NextResponse.json({ success: false, error: 'Место не найдено' }, { status: 404 });
    }
    const placeId = place.rows[0].ark_id as string;

    // Имя — только то, что автор сам вписал в форму отзыва, и сокращённо
    // («Имя Ф.», publicReviewerName). Имя аккаунта (users.name) роут не
    // выбирает вовсе: до аудита 15.10 (Д4-3) COALESCE(rv.author_name, u.name)
    // отдавал анониму полное имя пользователя, если автор не вписал своё.
    const result = await query(
      `SELECT rv.id, rv.rating, rv.comment, rv.created_at, rv.author_name
       FROM reviews rv
       WHERE rv.place_id = $1
         AND ${placeReviewVisibleSql('rv')}
       ORDER BY rv.created_at DESC
       LIMIT 50`,
      [placeId]
    );

    return NextResponse.json({
      success: true,
      data: result.rows.map(r => ({
        id:         r.id as string,
        rating:     Number(r.rating),
        comment:    r.comment as string | null,
        authorName: publicReviewerName(r.author_name as string | null),
        createdAt:  r.created_at as string,
      })),
    });
  } catch (err: unknown) {
    return NextResponse.json({ success: false, error: 'Ошибка загрузки отзывов' }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ip = getClientIp(req.headers);
  if (!reviewLimiter.check(ip)) {
    return NextResponse.json(
      { success: false, error: 'Слишком много отзывов. Попробуйте через час.' },
      { status: 429 }
    );
  }

  const { id } = await params;
  if (!id || id.length < 10) {
    return NextResponse.json({ success: false, error: 'Некорректный ID' }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const parsed = PostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: 'Неверные данные', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { rating, comment, authorName } = parsed.data;

  // Проверка на мат — первая защита и для отзыва, ждущего модератора.
  // Fail-open: недоступность PurgoMalum не блокирует легитимный отзыв.
  const textToCheck = [comment, authorName].filter(Boolean).join(' ');
  if (textToCheck) {
    const profane = await containsProfanity(textToCheck);
    if (profane === true) {
      return NextResponse.json(
        { success: false, error: 'Отзыв содержит недопустимую лексику. Пожалуйста, перефразируйте.' },
        { status: 422 },
      );
    }
  }

  try {
    const place = await query(
      `SELECT ark_id, id FROM places WHERE (ark_id::text = $1 OR id = $1) AND is_visible = true`,
      [id]
    );
    if (!place.rows[0]) {
      return NextResponse.json({ success: false, error: 'Место не найдено' }, { status: 404 });
    }
    const placeId = place.rows[0].ark_id as string;
    const placePk = String(place.rows[0].id);

    // Автор не обязан входить: без входа отзыв уходит на модерацию. Вошёл и
    // съездил (завершённая бронь тура к месту) — публикуется сразу.
    const user = await getUserFromRequest(req).catch(() => null);
    const userId = user?.userId ? String(user.userId) : null;

    if (userId) {
      const already = await query(
        `SELECT id FROM reviews WHERE user_id = $1 AND place_id = $2 LIMIT 1`,
        [userId, placeId]
      );
      if (already.rows.length > 0) {
        return NextResponse.json(
          { success: false, error: 'Вы уже оставили отзыв об этом месте' },
          { status: 400 }
        );
      }
    }

    const decision = await decidePlaceReviewPublication(
      (sql, p) => query(sql, p),
      { userId, placePk },
    );
    const published = decision.status === 'published';

    const result = await query(
      `INSERT INTO reviews (place_id, user_id, rating, comment, author_name, is_verified, is_hidden)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, created_at`,
      [placeId, userId, rating, comment || null, authorName, published, !published]
    );

    return NextResponse.json({
      success: true,
      data: {
        id: result.rows[0].id,
        createdAt: result.rows[0].created_at,
        status: decision.status,
      },
      message: published
        ? 'Спасибо за отзыв! Он опубликован: вы ездили к этому месту через Ведар.'
        : 'Спасибо за отзыв! Он появится на странице места после проверки модератором.',
    });
  } catch (err: unknown) {
    // Текст ошибки PostgreSQL наружу НЕ уходит. До 26.09 уходил, и турист,
    // нажавший «Отправить отзыв», читал на экране
    // `record "new" has no field "operator_id"` — внутреннее устройство базы
    // вместо понятного сообщения (CLAUDE.md: «ошибки — понятные сообщения на
    // русском»). Причина обязана оседать в логе с SQLSTATE: молчащий catch
    // превращает поломку в «данных нет» (§4.0).
    const e = err as { code?: string; message?: string };
    console.error('[places/reviews] не удалось записать отзыв', {
      placeRef: id,
      sqlstate: e?.code,
      message: e?.message,
    });
    return NextResponse.json(
      { success: false, error: 'Не удалось сохранить отзыв. Мы записали отказ и разберёмся; попробуйте позже.' },
      { status: 500 },
    );
  }
}
