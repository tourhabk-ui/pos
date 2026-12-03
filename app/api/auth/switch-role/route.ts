/**
 * POST /api/auth/switch-role
 *
 * Переключение активной роли текущего пользователя («войти как …»).
 * Разрешено, если целевая роль — среди собственных ролей пользователя,
 * либо текущая роль admin (god-mode владельца: любой интерфейс для показа).
 *
 * Меняет users.role, пере-выпускает JWT (cookie auth_token + токен в ответе),
 * сохраняет сессию и пишет аудит. Возвращает redirect на кабинет новой роли.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { pool } from '@/lib/db-pool';
import { requireAuth } from '@/lib/auth/middleware';
import { createToken } from '@/lib/auth/jwt';
import { ensurePartnerForRole } from '@/lib/auth/partner-profile';
import { getClientIp } from '@/lib/rate-limit';
import { ROLE_HUB } from '@/lib/auth/role-routes';
import { ownedRoles, canSwitchTo, nextOwnedRoles, SWITCHABLE_ROLES } from '@/lib/auth/role-switch';
import type { ApiResponse } from '@/types';

export const dynamic = 'force-dynamic';

const BodySchema = z.object({
  // Каст в [string, ...string[]] был обходом zod 3; в zod 4 const-кортеж
  // подходит как есть, а каст, наоборот, ломает выбор перегрузки.
  role: z.enum(SWITCHABLE_ROLES, {
    message: 'Недопустимая роль',
  }),
});

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth instanceof NextResponse) return auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Неверный формат запроса' } as ApiResponse<null>, { status: 400 });
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Ошибка валидации' } as ApiResponse<null>,
      { status: 400 },
    );
  }
  const target = parsed.data.role;

  // Текущее состояние пользователя из БД (не доверяем клиенту).
  const { rows } = await pool.query<{ id: string; email: string; name: string; role: string; preferences: unknown }>(
    `SELECT id, email, name, role, preferences FROM users WHERE id = $1 LIMIT 1`,
    [auth.userId],
  );
  if (rows.length === 0) {
    return NextResponse.json({ success: false, error: 'Пользователь не найден' } as ApiResponse<null>, { status: 404 });
  }
  const user = rows[0]!;
  const prefs = (user.preferences ?? {}) as { roles?: unknown };
  const owned = ownedRoles(prefs.roles, user.role);

  if (!canSwitchTo(user.role, owned, target)) {
    return NextResponse.json(
      { success: false, error: 'У вас нет доступа к этой роли' } as ApiResponse<null>,
      { status: 403 },
    );
  }

  // Уже в этой роли — просто отдаём redirect, без лишней записи.
  if (user.role === target) {
    return NextResponse.json({
      success: true,
      data: { role: target, roles: owned, redirect: ROLE_HUB[target] ?? '/hub/tourist' },
    } as ApiResponse<unknown>);
  }

  const newOwned = nextOwnedRoles(user.role, owned, target);

  // Мутация + токен под try/catch: без него сбой UPDATE/createToken давал
  // необработанный 500 с ПУСТЫМ телом, и клиент падал на res.json()
  // («Unexpected end of JSON input»), а переключение молча срывалось. Теперь
  // всегда возвращаем JSON — клиент видит понятную ошибку, а не сырой JS-эксепшн.
  let token: string;
  try {
    // Меняем активную роль + сохраняем расширенный owned (god-mode admin бутстрапит admin+target).
    await pool.query(
      `UPDATE users
          SET role = $2,
              preferences = jsonb_set(COALESCE(preferences, '{}'::jsonb), '{roles}', $3::jsonb),
              updated_at = NOW()
        WHERE id = $1`,
      [user.id, target, JSON.stringify(newOwned)],
    );

    // Партнёрским ролям — партнёрский профиль (иначе кабинет пуст). Сбой смену
    // роли не блокирует: кабинет оператора доведёт карточку при первом входе
    // (getOperatorPartnerId, lib/auth/operator-helpers). Но и не глушится
    // (§4.0): до 03.12 отказ пропадал без следа, и разбирать «кабинет пуст»
    // было не по чему.
    await ensurePartnerForRole(user.id, target).catch((err: unknown) => {
      const code = (err as { code?: string } | null)?.code ?? 'нет SQLSTATE';
      console.error(`[auth/switch-role] карточка партнёра для роли ${target} не заведена, SQLSTATE ${code}`);
      return null;
    });

    // Пере-выпуск JWT под новую активную роль.
    token = await createToken({ userId: user.id, email: user.email, role: target });

    // Строка user_sessions — не аудит, а условие входа: с P1-фиксом
    // отзыва сессии (аудит 28.08) verifyAuth требует её присутствия для
    // ЛЮБОГО токена, включая этот. Раньше сбой INSERT глотался
    // (`.catch(() => {})`) — токен уходил клиенту рабочим на вид и
    // нерабочим на деле: каждый следующий запрос отвечал бы 401 без
    // единой подсказки, откуда взялся «выход из системы».
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    await pool.query(
      `INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, $2, $3)`,
      [user.id, token, expiresAt],
    );
  } catch (err) {
    console.error('[auth/switch-role] сбой:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { success: false, error: 'Не удалось переключить роль. Попробуйте ещё раз.' } as ApiResponse<null>,
      { status: 500 },
    );
  }

  await pool.query(
    `INSERT INTO audit_log (entity_type, entity_id, action, data, ip_address, created_at)
     VALUES ('user', $1, 'role_switch', $2, $3, NOW())`,
    [user.id, JSON.stringify({ from: user.role, to: target }), getClientIp(request.headers)],
  ).catch((err: unknown) => {
    // Переключение уже сделано — ответ не роняем, но «записи нет» обязано быть
    // видно: по этим строкам перепись admin-owners-census судит, как у человека
    // появился админ (§4.0, ревью 23.10).
    console.error('[auth/switch-role] аудит переключения не записан, SQLSTATE', (err as { code?: string })?.code ?? 'нет SQLSTATE');
  });

  const response = NextResponse.json({
    success: true,
    data: { role: target, roles: newOwned, token, redirect: ROLE_HUB[target] ?? '/hub/tourist' },
  } as ApiResponse<unknown>);

  response.cookies.set('auth_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60,
    path: '/',
  });

  return response;
}
