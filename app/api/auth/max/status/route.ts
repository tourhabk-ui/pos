/**
 * GET /api/auth/max/status?nonce=...
 *
 * Опрос статуса входа через MAX. Пока пользователь не подтвердил в боте —
 * pending. После подтверждения атомарно гасит сессию, находит/создаёт аккаунт
 * по max_user_id, выдаёт JWT + cookie (зеркало /api/auth/telegram).
 *
 * НОВЫЙ аккаунт заводится только с согласием на обработку персональных данных:
 * браузер, начавший вход, присылает `pd_consent=1` (галочка на /auth/login,
 * по умолчанию не отмечена). Без неё для максового id, у которого ещё нет
 * аккаунта, сессия НЕ гасится и аккаунт НЕ создаётся — ответ `consent_required`,
 * опрос продолжается, и после галочки тот же nonce доводит вход до конца.
 * Существующий аккаунт входит как раньше, его согласие не перезаписывается.
 */

import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { createToken } from '@/lib/auth/jwt';
import { createRateLimiter, getClientIp, getTrustedClientIpOrNull } from '@/lib/rate-limit';
import { getMaxLoginSession, consumeMaxLoginSession } from '@/lib/auth/max-login';

export const dynamic = 'force-dynamic';

const statusLimiter = createRateLimiter({ windowMs: 60_000, max: 60 }); // опрос — чаще

/** Ответ, когда для нового аккаунта нет согласия на обработку персональных данных. */
const CONSENT_REQUIRED_ERROR = 'Чтобы создать аккаунт, отметьте согласие на обработку персональных данных.';

interface MaxUserRow {
  id: string;
  email: string;
  name: string;
  role: string;
}

/**
 * Аккаунт по max_user_id; новый — только если согласие дано (`consent`).
 * null — аккаунта нет, а согласия нет: ничего не создано. Согласие записывается
 * так же, как у регистрации по почте: pd_consent_at и pd_consent_ip (версии
 * формулировки у users нет — колонок под неё в таблице нет).
 */
async function findOrCreateMaxUser(
  maxUserId: number,
  name: string | null,
  username: string | null,
  consent: { given: boolean; ip: string | null },
): Promise<MaxUserRow | null> {
  const existing = await query<MaxUserRow>(
    `SELECT id, email, name, role FROM users WHERE max_user_id = $1 LIMIT 1`,
    [maxUserId],
  );
  // Вход — только по уже записанному users.max_user_id. Кабинет партнёра по
  // id из partners (max_owner_user_id / max_chat_id) здесь НЕ ищется: эти
  // колонки пишет ссылка op_ (lib/partners/channel-link), а её пересылают, так
  // что открывший её чужой человек не должен получить ни кабинет, ни новый
  // партнёрский аккаунт (CHAT_MINIAPPS_PLAN §6.2 п. 5; прежний путь —
  // lib/auth/messenger-link, миграция 1386, снят). Вход в кабинет карточке без
  // аккаунта и привязку MAX к аккаунту делает администратор кнопкой
  // «Вход через MAX / Telegram» (lib/partners/messenger-login) — явным шагом.
  if (existing.rows[0]) return existing.rows[0];

  if (!consent.given) return null;

  const email = `max_${maxUserId}@max.local`;
  const created = await query<MaxUserRow>(
    `INSERT INTO users (email, name, role, max_user_id, max_username, password_hash, is_active, pd_consent_given, pd_consent_at, pd_consent_ip)
     VALUES ($1, $2, 'tourist', $3, $4, '', TRUE, TRUE, NOW(), $5)
     -- Индекс уникальности частичный (799: WHERE max_user_id IS NOT NULL), и
     -- без его условия здесь PostgreSQL не находит, по чему разрешать
     -- конфликт: 42P10 на каждом ПЕРВОМ входе через MAX (найдено pg-тестом
     -- подтверждения входа 22.10).
     ON CONFLICT (max_user_id) WHERE max_user_id IS NOT NULL DO UPDATE SET
       max_username = EXCLUDED.max_username,
       name = CASE WHEN users.name = '' THEN EXCLUDED.name ELSE users.name END
     RETURNING id, email, name, role`,
    [email, name ?? 'Путешественник', maxUserId, username ?? null, consent.ip],
  );
  return created.rows[0];
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ip = getClientIp(request.headers);
  if (!statusLimiter.check(ip)) {
    return NextResponse.json({ success: false, error: 'Слишком много запросов.' }, { status: 429 });
  }

  const nonce = request.nextUrl.searchParams.get('nonce');
  if (!nonce || nonce.length < 8 || nonce.length > 128) {
    return NextResponse.json({ success: false, status: 'invalid' }, { status: 400 });
  }

  const session = await getMaxLoginSession(nonce);
  if (!session) return NextResponse.json({ success: false, status: 'expired' });
  // Истечение судит база (`expired`), а не часы приложения: «Нет, не я»
  // гасит сессию по часам базы, и одна и та же миллисекунда не должна
  // читаться как «ещё pending» (lib/auth/max-login, MaxLoginSession.expired).
  if (session.expired) {
    return NextResponse.json({ success: false, status: 'expired' });
  }
  if (session.status === 'pending') {
    return NextResponse.json({ success: false, status: 'pending' });
  }

  // Согласие приходит с браузером, начавшим вход. Только строгое `1`: любое
  // другое значение — «не дано».
  const consentGiven = request.nextUrl.searchParams.get('pd_consent') === '1';

  // Нового аккаунта без согласия не будет — и сессию тогда НЕ гасим: человек
  // отметит галочку, и следующий опрос по тому же nonce завершит вход. Проверка
  // идёт ДО consume, по max_user_id, закреплённому за сессией в боте.
  if (!consentGiven) {
    const sessionMaxId = Number.parseInt(session.max_user_id ?? '', 10);
    if (!Number.isSafeInteger(sessionMaxId)) {
      return NextResponse.json({ success: false, status: 'expired' });
    }
    const known = await query<{ id: string }>(
      `SELECT id FROM users WHERE max_user_id = $1 LIMIT 1`,
      [sessionMaxId],
    );
    if (!known.rows[0]) {
      return NextResponse.json({ success: false, status: 'consent_required', error: CONSENT_REQUIRED_ERROR });
    }
  }

  // authenticated → атомарно гасим (единожды) и выдаём JWT
  const consumed = await consumeMaxLoginSession(nonce);
  if (!consumed) {
    // уже использован ранее или истёк между чтением и гашением
    return NextResponse.json({ success: false, status: 'expired' });
  }

  const user = await findOrCreateMaxUser(consumed.maxUserId, consumed.name, consumed.username, {
    given: consentGiven,
    ip: getTrustedClientIpOrNull(request.headers),
  });
  if (!user) {
    // Аккаунт был, когда проверяли, и пропал до вставки (удалён в этот момент):
    // создавать без согласия нельзя, сессия уже погашена — вход начать заново.
    return NextResponse.json({ success: false, status: 'expired' });
  }

  const token = await createToken({ userId: user.id, email: user.email, role: user.role });

  // Строка user_sessions — условие входа, не аудит (см. auth/telegram): без
  // неё verifyAuth отвергнет только что выданный токен (P1, аудит 28.08).
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);
  try {
    await query(
      `INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, $2, $3)`,
      [user.id, token, expiresAt],
    );
  } catch (err) {
    console.error('[auth/max/status] запись сессии не удалась:', err instanceof Error ? err.message : err);
    return NextResponse.json({ success: false, status: 'error', error: 'Не удалось создать сессию. Попробуйте войти ещё раз.' }, { status: 502 });
  }

  const response = NextResponse.json({
    success: true,
    status: 'authenticated',
    data: { id: user.id, email: user.email, name: user.name, role: user.role, token },
  });

  response.cookies.set('auth_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60,
    path: '/',
  });

  return response;
}
