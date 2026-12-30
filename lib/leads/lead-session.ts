/**
 * Дверь заявки на сервере. Правил два:
 *
 * — `requireLeadSession` — без входа 401 до разбора тела (lib/leads/login-gate,
 *   слово владельца 14.12): бронь тура, запрос мест, жильё, прокат, машина;
 * — `leadVisitor` — заявка, контакт которой подтверждается ПОСЛЕ отправки в
 *   боте (1551): `/api/leads`, вопрос о дате и короткая заявка на тур. С 30.12
 *   вход для неё не нужен: за 16 дней со входом форма не дала ни одной заявки.
 *   От спама, ради которого вход вводился, держит подтверждение — до него
 *   заявку видит только администратор — и два условия, при которых гостя
 *   всё-таки просят войти: суточный предел адреса и один и тот же текст с
 *   разных телефонов.
 *
 * Вошёл через MAX или Telegram (к аккаунту привязан мессенджер) — контакт уже
 * подтверждён мессенджером: заявка записывается подтверждённой (1551), второй
 * раз код в боте не просим.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { pool } from '@/lib/db-pool';
import { getUserFromRequest, type JWTPayload } from '@/lib/auth/jwt';
import { createRateLimiter, getTrustedClientIpOrNull } from '@/lib/rate-limit';
import { LEAD_LOGIN_REQUIRED_CODE, LEAD_LOGIN_TEXT } from '@/lib/leads/login-gate';
import type { LeadVerifyChannel } from '@/lib/leads/contact-verify';

export interface LeadSession {
  user: JWTPayload;
  /** Мессенджер аккаунта: им контакт подтверждён. null — вход по почте. */
  messenger: LeadVerifyChannel | null;
}

/** 401 «нужен вход» — одно тело у всех дверей. */
export function leadLoginRequiredResponse(): NextResponse {
  return NextResponse.json(
    { success: false, created: false, error: LEAD_LOGIN_TEXT, code: LEAD_LOGIN_REQUIRED_CODE, login: '/auth/login' },
    { status: 401 },
  );
}

/** Мессенджер аккаунта; база не ответила — null (тогда подтверждение кодом, как было). */
export async function accountMessenger(userId: string): Promise<LeadVerifyChannel | null> {
  try {
    const { rows } = await pool.query<{ mx: boolean; tg: boolean }>(
      `SELECT max_user_id IS NOT NULL AS mx, telegram_id IS NOT NULL AS tg FROM users WHERE id::text = $1 LIMIT 1`,
      [userId],
    );
    const r = rows[0];
    if (!r) return null;
    return r.mx ? 'max' : r.tg ? 'telegram' : null;
  } catch (err) {
    console.error('[leads/session] мессенджер аккаунта не прочитан:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Вход для двери заявки: сессия или готовый ответ 401. */
export async function requireLeadSession(req: NextRequest, opts: { messenger?: boolean } = {}): Promise<LeadSession | NextResponse> {
  const user = await getUserFromRequest(req);
  if (!user?.userId) return leadLoginRequiredResponse();
  const messenger = opts.messenger ? await accountMessenger(String(user.userId)) : null;
  return { user, messenger };
}

export interface LeadVisitor {
  /** null — гость. */
  user: JWTPayload | null;
  messenger: LeadVerifyChannel | null;
}

/** Заявок гостя с одного адреса за сутки; дальше — вход. Общий адрес у гостиницы или оператора связи бывает, поэтому не единицы. */
export const GUEST_LEADS_PER_DAY = 10;
const guestDaily = createRateLimiter({ windowMs: 24 * 60 * 60_000, max: GUEST_LEADS_PER_DAY });

/** Кто пришёл с заявкой: вошедший, гость или — сверх суточного предела адреса — готовый ответ «войдите». */
export async function leadVisitor(req: NextRequest): Promise<LeadVisitor | NextResponse> {
  const user = await getUserFromRequest(req);
  if (user?.userId) return { user, messenger: await accountMessenger(String(user.userId)) };
  // Адрес не определён — общий счёт на всех таких запер бы форму каждому: его не ведём.
  const ip = getTrustedClientIpOrNull(req.headers);
  if (ip && !guestDaily.check(ip)) return leadLoginRequiredResponse();
  return { user: null, messenger: null };
}

/** Меньше пар слов — выбор из формы («Интересы: вулканы, медведи»): у разных людей он совпадает. */
const SPAM_MIN_PAIRS = 4;
/** Доля пар нового текста, найденная в прежней заявке: рассылку меняют хвостом, регистром и знаками. */
const SPAM_SAME_SHARE = 0.8;
/** Со скольких ДРУГИХ телефонов тот же текст за сутки считается рассылкой. */
const SPAM_OTHER_PHONES = 2;

/**
 * Пары соседних слов от четырёх букв: цифры, знаки и регистр на сверку не влияют.
 * Именно пары: «вулканы», «медведи» и «двое» есть в заявках разных людей, а
 * подряд в одном порядке их ставит только один и тот же текст.
 */
function spamPairs(text: string): Set<string> {
  const words = text.toLowerCase().replace(/ё/g, 'е').match(/\p{L}{4,}/gu) ?? [];
  return new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`));
}

/**
 * Тот же текст с разных номеров — ровно тот спам, из-за которого 14.12 ввели
 * вход. Такому гостю отвечают «войдите», а не «спам»: ошибка правила стоит
 * человеку входа, а не потерянной заявки. Это отсев простой рассылки, а не
 * замок: переписанный целиком текст пройдёт, и держит его подтверждение
 * контакта. Проверить не удалось — в лог, и заявка идёт дальше: до
 * подтверждения её всё равно видит один администратор.
 */
export async function guestTextNeedsLogin(text: string | null | undefined, phone: string): Promise<boolean> {
  const pairs = [...spamPairs(text ?? '')];
  if (pairs.length < SPAM_MIN_PAIRS) return false;
  try {
    const { rows } = await pool.query<{ phone: string; comment: string }>(
      `SELECT phone, comment FROM leads
        WHERE created_at > NOW() - INTERVAL '24 hours'
          AND phone <> $1::text AND comment IS NOT NULL
        ORDER BY created_at DESC LIMIT 500`,
      [phone],
    );
    const same = new Set<string>();
    for (const r of rows) {
      const seen = spamPairs(r.comment);
      if (pairs.filter((p) => seen.has(p)).length >= pairs.length * SPAM_SAME_SHARE) same.add(r.phone);
    }
    return same.size >= SPAM_OTHER_PHONES;
  } catch (err) {
    console.error('[leads/session] повтор текста с других телефонов не проверен:', err instanceof Error ? err.message : err);
    return false;
  }
}
