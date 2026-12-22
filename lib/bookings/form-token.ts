/**
 * lib/bookings/form-token.ts — бронь тура заводит форма Ведара, и это решает
 * сервер (#4477; решение владельца 22.12, вариант 2 вопроса 5 плана броней).
 *
 * До этого дня «бронь прислала форма» значило «клиент написал заголовок
 * `X-Vedar-Client: tour-form`». Его пишет любая программа, и её бронь
 * подтверждалась автоматом, а согласие подписывалось именем формы (ревью
 * безопасности #4173). Теперь форма перед отправкой берёт токен у сервера, а
 * дверь брони его гасит: свой аккаунт, свой тур, не истёк, не использован —
 * всё одним запросом. Нет токена — брони нет, человеку даётся ссылка на
 * /confirm (lib/bookings/direct-call-draft).
 *
 * Честный предел: токен доказывает, что этот аккаунт только что просил форму у
 * сервера, а не что кнопку нажал человек. Программа с сессией пользователя
 * возьмёт токен так же, как форма. Главный барьер от чужих программ — вход
 * (#4353); токен держит правило, если вход с брони снимут.
 *
 * Подписи у токена нет: он случайный (24 байта), и каждая проверка всё равно
 * идёт в базу — без неё одноразовость не держится. В базе лежит только sha256.
 */
import { createHash, randomBytes } from 'node:crypto';
import { query } from '@/lib/database';

/** Сколько живёт токен. Форма берёт его в момент отправки; запас — на медленную связь и корзину. */
export const BOOKING_FORM_TOKEN_TTL_MIN = 120;

const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

function logFail(what: string, err: unknown): void {
  const e = err as { code?: string; message?: string } | null;
  console.error(`[booking-form-token] ${what}:`, `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(err));
}

export type IssuedToken = { kind: 'ok'; token: string } | { kind: 'no_tour' } | { kind: 'failed' };

/** Выдать токен аккаунту на одну бронь одного тура. Заодно убираются отжившие строки. */
export async function issueBookingFormToken(userId: string, tourId: number): Promise<IssuedToken> {
  const token = randomBytes(24).toString('base64url');
  try {
    await query(`DELETE FROM booking_form_tokens WHERE expires_at < NOW() - INTERVAL '1 day'`);
    await query(
      `INSERT INTO booking_form_tokens (token_hash, user_id, tour_id, expires_at)
       VALUES ($1::text, $2::uuid, $3::bigint, NOW() + make_interval(mins => $4::int))`,
      [hashOf(token), userId, tourId, BOOKING_FORM_TOKEN_TTL_MIN],
    );
    return { kind: 'ok', token };
  } catch (err) {
    // Тура нет — ответ о туре, а не «сбой»: повтор не поможет.
    const e = err as { code?: string; constraint?: string } | null;
    if (e?.code === '23503' && /tour_id/.test(e.constraint ?? '')) return { kind: 'no_tour' };
    logFail('токен не выдан', err);
    return { kind: 'failed' };
  }
}

/**
 * Погасить токен. `refused` — токена нет, он чужой, на другой тур, истёк или уже
 * использован: дверь брони причин не различает и наружу не называет. `failed`
 * — проверить не смогли, и это не «можно» и не «нельзя» (§4.0).
 */
export async function claimBookingFormToken(
  token: string | null | undefined, userId: string, tourId: number,
): Promise<'ok' | 'refused' | 'failed'> {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return 'refused';
  try {
    const { rows } = await query<{ id: string }>(
      `UPDATE booking_form_tokens SET used_at = NOW()
        WHERE token_hash = $1::text AND user_id = $2::uuid AND tour_id = $3::bigint
          AND used_at IS NULL AND expires_at > NOW()
       RETURNING id::text`,
      [hashOf(token), userId, tourId],
    );
    return rows.length === 1 ? 'ok' : 'refused';
  } catch (err) {
    logFail('токен не проверен', err);
    return 'failed';
  }
}
