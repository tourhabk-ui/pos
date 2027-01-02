import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/lib/database';
import { ApiResponse } from '@/types';
import { requireAuth } from '@/lib/auth/middleware';
import { getTouristProfile } from '@/lib/auth/tourist-helpers';
import { WISHLIST_TYPES } from '@/lib/wishlist/contract';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { parseTrip } from '@/lib/tours/trip-window';
import { askDepartureNotice, cancelDepartureNotice, MAX_TRIPS_PER_PERSON, type AskResult } from '@/lib/wishlist/departure-notice';

/**
 * Типы — из общего контракта (`lib/wishlist/contract`), а не своим списком:
 * витрина слала `place` и `route`, которых здесь не было, и получала 400 на
 * каждое нажатие (владелец 09.08: «избранное так и не работает»).
 */
const AddWishlistItemSchema = z.object({
  itemType: z.enum(WISHLIST_TYPES, { message: 'Укажите корректный тип элемента' }),
  itemId: z.string().min(1, 'Укажите ID элемента'),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  notes: z.string().optional(),
});

/** «Сообщить, когда появится выезд»: дни поездки `2027-07-10_2027-07-20`, null — не сообщать. */
const NoticeSchema = z.object({
  itemId: z.string().regex(/^\d{1,18}$/, 'Укажите номер тура'),
  trip: z.string().max(40).nullable(),
});

const NOTICE_REFUSED: Record<Extract<AskResult, { ok: false }>['why'], { status: number; text: string }> = {
  no_channel: { status: 409, text: 'Ведару некуда вам написать. Привяжите Telegram в профиле и попробуйте снова.' },
  too_many: { status: 409, text: `Ведар следит не больше чем за ${MAX_TRIPS_PER_PERSON} поездками сразу. Отмените одну из прежних просьб.` },
  not_saved: { status: 404, text: 'Этого тура уже нет в избранном. Обновите страницу.' },
};

export const dynamic = 'force-dynamic';

/**
 * GET /api/tourist/wishlist - Get tourist wishlist
 */
export async function GET(request: NextRequest) {
  try {
    const userOrResponse = await requireAuth(request);
    if (userOrResponse instanceof NextResponse) {
      return userOrResponse;
    }

    const profile = await getTouristProfile(userOrResponse.userId);
    if (!profile) {
      return NextResponse.json(
        { success: false, error: 'Профиль не найден' } as ApiResponse<null>,
        { status: 404 }
      );
    }

    const { searchParams } = new URL(request.url);
    const itemType = searchParams.get('type');

    let queryText = `SELECT id, item_type, item_id, priority, notes,
       CASE WHEN notify_on_availability THEN notify_from::text END AS notify_from,
       CASE WHEN notify_on_availability THEN notify_to::text END AS notify_to, created_at, updated_at
       FROM tourist_wishlist WHERE tourist_id = $1`;
    const params: unknown[] = [profile.id];

    if (itemType) {
      queryText += ` AND item_type = $2`;
      params.push(itemType);
    }

    queryText += ` ORDER BY created_at DESC`;

    const result = await query(queryText, params);

    return NextResponse.json({
      success: true,
      data: result.rows
    } as ApiResponse<unknown>);
  } catch (error) {
   const e = error as { code?: string; message?: string };
   console.error('[tourist/wishlist] отказ', { sqlstate: e?.code, message: e?.message });
    return NextResponse.json(
      { success: false, error: 'Ошибка при получении избранного' } as ApiResponse<null>,
      { status: 500 }
    );
  }
}

/**
 * POST /api/tourist/wishlist - Add item to wishlist
 */
export async function POST(request: NextRequest) {
  try {
    const userOrResponse = await requireAuth(request);
    if (userOrResponse instanceof NextResponse) {
      return userOrResponse;
    }

    const profile = await getTouristProfile(userOrResponse.userId);
    if (!profile) {
      return NextResponse.json(
        { success: false, error: 'Профиль не найден' } as ApiResponse<null>,
        { status: 404 }
      );
    }

    const body = await request.json();
    const parsed = AddWishlistItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Некорректные данные' } as ApiResponse<null>,
        { status: 400 }
      );
    }
    const { itemType, itemId, priority, notes } = parsed.data;

    const result = await query(
      `INSERT INTO tourist_wishlist (tourist_id, item_type, item_id, priority, notes)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tourist_id, item_type, item_id) DO UPDATE
       SET priority = EXCLUDED.priority, notes = EXCLUDED.notes
       RETURNING id, tourist_id, item_type, item_id, priority, notes, created_at, updated_at`,
      [profile.id, itemType, itemId, priority || 'medium', notes || null]
    );

    return NextResponse.json({
      success: true,
      data: result.rows[0]
    } as ApiResponse<unknown>);
  } catch (error) {
   const e = error as { code?: string; message?: string };
   console.error('[tourist/wishlist] отказ', { sqlstate: e?.code, message: e?.message });
    return NextResponse.json(
      { success: false, error: 'Ошибка при добавлении в избранное' } as ApiResponse<null>,
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/tourist/wishlist — сообщить, когда у сохранённого тура появится
 * выезд на дни поездки (#5034), или больше не сообщать.
 */
export async function PATCH(request: NextRequest) {
  try {
    const userOrResponse = await requireAuth(request);
    if (userOrResponse instanceof NextResponse) return userOrResponse;

    const parsed = NoticeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Некорректные данные' }, { status: 400 });
    }
    const { itemId, trip: raw } = parsed.data;
    const trip = raw === null ? null : parseTrip(raw, kamchatkaDate(new Date()));
    if (raw !== null && !trip) {
      return NextResponse.json({ success: false, error: 'Эти даты уже не подходят. Выберите дни поездки заново.' }, { status: 400 });
    }
    const profile = await getTouristProfile(userOrResponse.userId);
    if (!profile) return NextResponse.json({ success: false, error: 'Профиль не найден' }, { status: 404 });

    if (!trip) {
      const found = await cancelDepartureNotice(String(profile.id), itemId);
      return found
        ? NextResponse.json({ success: true, data: { notify_from: null, notify_to: null } })
        : NextResponse.json({ success: false, error: NOTICE_REFUSED.not_saved.text }, { status: 404 });
    }
    const asked = await askDepartureNotice(userOrResponse.userId, String(profile.id), itemId, trip);
    if (!asked.ok) {
      const no = NOTICE_REFUSED[asked.why];
      return NextResponse.json({ success: false, error: no.text }, { status: no.status });
    }
    return NextResponse.json({ success: true, data: { notify_from: trip.from, notify_to: trip.to, channel: asked.channel } });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    console.error('[tourist/wishlist] просьба сообщить о выезде не записана', { sqlstate: e?.code, message: e?.message });
    return NextResponse.json({ success: false, error: 'Не удалось сохранить. Попробуйте ещё раз.' }, { status: 500 });
  }
}

/**
 * DELETE /api/tourist/wishlist - Remove item from wishlist
 */
export async function DELETE(request: NextRequest) {
  try {
    const userOrResponse = await requireAuth(request);
    if (userOrResponse instanceof NextResponse) {
      return userOrResponse;
    }

    const profile = await getTouristProfile(userOrResponse.userId);
    if (!profile) {
      return NextResponse.json(
        { success: false, error: 'Профиль не найден' } as ApiResponse<null>,
        { status: 404 }
      );
    }

    // Два контракта удаления. Карточка тура шлёт JSON {itemType, itemId} — тот
    // же формат, что у добавления (id строки избранного клиент не знает).
    // Раньше сервер ждал ТОЛЬКО ?id=, и «убрать из избранного» с карточки не
    // работало никогда (владелец 07.08: «кнопка не работает»).
    const { searchParams } = new URL(request.url);
    const wishlistId = searchParams.get('id');

    if (wishlistId) {
      await query(
        `DELETE FROM tourist_wishlist WHERE id = $1 AND tourist_id = $2`,
        [wishlistId, profile.id]
      );
    } else {
      const body = await request.json().catch(() => null) as { itemType?: string; itemId?: string } | null;
      if (!body?.itemType || !body?.itemId) {
        return NextResponse.json(
          { success: false, error: 'Укажите id записи либо itemType и itemId' } as ApiResponse<null>,
          { status: 400 }
        );
      }
      await query(
        `DELETE FROM tourist_wishlist WHERE tourist_id = $1 AND item_type = $2 AND item_id = $3`,
        [profile.id, body.itemType, String(body.itemId)]
      );
    }

    return NextResponse.json({
      success: true,
      data: { message: 'Удалено из избранного' }
    } as ApiResponse<unknown>);
  } catch (error) {
   const e = error as { code?: string; message?: string };
   console.error('[tourist/wishlist] отказ', { sqlstate: e?.code, message: e?.message });
    return NextResponse.json(
      { success: false, error: 'Ошибка при удалении из избранного' } as ApiResponse<null>,
      { status: 500 }
    );
  }
}
