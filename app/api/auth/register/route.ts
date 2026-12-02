import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { pool } from '@/lib/database';
import { hashPassword, passwordSchema } from '@/lib/auth/password';
import { createToken } from '@/lib/auth/jwt';
import { recordUserSession, SESSION_TTL_DAYS } from '@/lib/auth/session-record';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { agentRoleOpen, requestsAgentRole, AGENT_SIGNUP_CLOSED } from '@/lib/auth/agent-role';
import { OFFER_REQUIRED_TEXT, offerRequiredFor } from '@/lib/legal/offer';
import { recordOfferAcceptanceForUser } from '@/lib/legal/offer-acceptance';

const VALID_ROLES = ['tourist', 'operator', 'guide', 'transfer', 'agent', 'stay', 'gear', 'cars'] as const;
// Роли, которым нужен партнёрский профиль (partners.category совпадает с ролью)
const PARTNER_ROLE_SET = new Set(['operator', 'guide', 'transfer', 'agent', 'stay', 'gear', 'cars']);

const RegisterSchema = z.object({
  email: z.string({ message: 'Email обязателен' }).email('Неверный формат email'),
  password: passwordSchema,
  name: z.string({ message: 'Имя обязательно' }).min(1, 'Имя не может быть пустым'),
  role: z.enum(VALID_ROLES).optional(),
  roles: z.array(z.enum(VALID_ROLES)).optional(),
  pd_consent: z.literal(true, { message: 'Необходимо согласие на обработку персональных данных' }),
  // Отметка «принимаю оферту» (план готовности 23.11, этап 5). Обязательна
  // ролям — сторонам оферты; туристу и агенту не нужна, поэтому проверяется
  // ниже по набору ролей, а не здесь.
  offer_accepted: z.boolean().optional(),
  referralCode: z.string().max(20).optional(),
  // Контакты партнёра с формы /operators/join. До 25.09 форма их собирала и
  // НЕ отправляла: телефон и Telegram, введённые человеком, терялись молча.
  // Пустая строка — «не указал», в профиль не пишется.
  phone: z.string().trim().max(30, 'Телефон длиннее 30 символов').optional(),
  telegram: z.string().trim().max(100, 'Telegram длиннее 100 символов').optional(),
});

/**
 * Роль аккаунта и все его роли — из ОБОИХ полей запроса, одним правилом
 * (находка ревью безопасности 23.11, этап 5 плана готовности).
 *
 * Роль аккаунта берётся из `role`, а карточки и отметка оферты считались по
 * `roles`: запрос `role: 'operator', roles: ['tourist']` проходил без отметки
 * оферты, не заводил карточку и акцепт, но выдавал вход оператора — а карточку
 * потом молча дозаводил кабинет. Теперь набор один: роль аккаунта всегда в
 * нём, и по нему судят и отметку, и карточки, и акцепт. Заморозку агента то же
 * правило держало и раньше (`requestsAgentRole` смотрит оба поля).
 */
export function registrationRoles<T extends string>(role: T | undefined, roles: readonly T[] | undefined): { userRole: T | 'tourist'; allRoles: Array<T | 'tourist'> } {
  // Определяем роль: переданная роль > первая из массива ролей > tourist
  const userRole: T | 'tourist' = role ?? roles?.[0] ?? 'tourist';
  const listed: Array<T | 'tourist'> = roles?.length ? [...roles] : [userRole];
  return { userRole, allRoles: listed.includes(userRole) ? listed : [userRole, ...listed] };
}

/** Контакты партнёра из формы: только непустые поля. */
function partnerContacts(phone?: string, telegram?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (phone) out.phone = phone;
  if (telegram) out.telegram = telegram;
  return out;
}

// Лимит считает только попытки, прошедшие проверку полей. До 20.10 он стоял
// первым и жёг попытку на каждом «пароль короче 8»: человек с телефона трижды
// получал невидимую ошибку, а на четвёртой — «слишком много попыток».
// 5 настоящих попыток за 10 минут с одного IP — достаточно человеку и мало боту.
const REGISTER_WINDOW_MS = 10 * 60_000;
const registerLimiter = createRateLimiter({ windowMs: REGISTER_WINDOW_MS, max: 5 });

// PUBLIC: Auth entry point — register endpoint intentionally public (no token required).
export async function POST(request: NextRequest) {
  let client;
  // Открыта ли транзакция: ранний выход по 409 случается ДО BEGIN, и
  // откатывать там нечего. Флаг отличает «не начинали» от «начали».
  let transactionOpen = false;

  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Некорректные данные' }, { status: 400 });
    }

    const parsed = RegisterSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Некорректные данные' },
        { status: 400 }
      );
    }

    // Роль агента заморожена, пока Ведар не принимает оплату (#3212): отказ
    // словами и до лимита — это проверка поля, а не попытка регистрации.
    // Роль остаётся в VALID_ROLES: откроют оплату — дверь откроется сама.
    if (!agentRoleOpen() && requestsAgentRole(parsed.data.role, parsed.data.roles)) {
      return NextResponse.json({ success: false, error: AGENT_SIGNUP_CLOSED }, { status: 403 });
    }

    // Оферта (этап 5 плана готовности, 23.11): партнёр — сторона оферты — без
    // отметки не заводится. Проверка поля, не попытка регистрации: до лимита.
    const { userRole, allRoles } = registrationRoles(parsed.data.role, parsed.data.roles);
    const wantsOfferRole = offerRequiredFor(allRoles);
    if (wantsOfferRole && parsed.data.offer_accepted !== true) {
      return NextResponse.json({ success: false, error: OFFER_REQUIRED_TEXT, code: 'offer_required' }, { status: 400 });
    }

    const ip = getTrustedClientIp(request.headers);
    if (!registerLimiter.check(ip)) {
      const { resetAt } = registerLimiter.getStatus(ip, 5);
      const waitSec = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
      const waitMin = Math.ceil(waitSec / 60);
      return NextResponse.json(
        {
          success: false,
          error: `Слишком много попыток регистрации. Попробуйте через ${waitMin} мин.`,
          retryAfter: waitSec,
        },
        { status: 429, headers: { 'Retry-After': String(waitSec) } }
      );
    }
    const { email, password, name, referralCode, phone, telegram } = parsed.data;
    const contacts = partnerContacts(phone, telegram);
    // Роль аккаунта и все роли (preferences, карточки, акцепт) — `registrationRoles` выше.

    // Подключаемся к БД
    client = await pool.connect();

    // Проверяем существование пользователя
    const existingUser = await client.query(
      'SELECT id FROM users WHERE email = $1',
      [email.toLowerCase()]
    );

    if (existingUser.rows.length > 0) {
      return NextResponse.json(
        { success: false, error: 'Пользователь с таким email уже существует' },
        { status: 409 }
      );
    }

    // Транзакция. До 24.08 её здесь не было, и это превращало сбой на любом
    // шаге ПОСЛЕ создания пользователя в запертую дверь: строка в users уже
    // зафиксирована автокоммитом, ответ — 500 «попробуйте позже», а повторная
    // попытка получает 409 «пользователь уже существует». Выйти из этого
    // состояния человек не может ничем.
    //
    // Что это было не теорией, показала перепись 24.08: INSERT партнёрского
    // профиля отвечал 42P08 и не выполнялся НИКОГДА — то есть регистрация
    // гида, перевозчика, агента, жилья и снаряжения (все партнёрские роли,
    // кроме оператора) заканчивалась ровно этой запертой дверью.
    await client.query('BEGIN');
    transactionOpen = true;

    // Хешируем пароль единым методом
    const hashedPassword = await hashPassword(password);

    // Создаем пользователя
    const preferences = { roles: allRoles };
    const result = await client.query(
      `INSERT INTO users (email, password_hash, name, role, preferences, pd_consent_at, pd_consent_ip, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, NOW(), $6, NOW(), NOW())
       RETURNING id, email, name, role, preferences, created_at`,
      [email.toLowerCase(), hashedPassword, name, userRole, JSON.stringify(preferences), ip]
    );
    
    const user = result.rows[0];

    // Партнёрский профиль — для каждой партнёрской роли из выбранных.
    // Без него кабинеты (hub/guide, hub/stay, ...) не видят своих данных:
    // всё партнёрское связано через partners.user_id + category.
    for (const partnerRole of allRoles) {
      if (!PARTNER_ROLE_SET.has(partnerRole)) continue;

      if (partnerRole === 'operator') {
        // Оператор — расширенный профиль под онбординг. Ставку комиссии
        // регистрация не пишет (#3962): её назначает владелец (§7), а прежняя
        // запись commission_rate = 0.15 совпадала с умолчанием колонки и
        // деньгами не читалась — ставку денег читает lib/payments/commission.
        const slug = name.toLowerCase()
          .replace(/[^a-zа-я0-9]/gi, '-')
          .replace(/-+/g, '-')
          .slice(0, 40) + '-' + (user.id as string).slice(0, 8);
        // contacts — то, что читает профиль кабинета (partners.contacts),
        // и туда же пишет PATCH /api/hub/operator/profile.
        await client.query(
          `INSERT INTO partners
             (user_id, name, category, contact, contacts,
              profile_status, onboarding_completed, is_public, slug, created_at, updated_at)
           VALUES ($1, $2, 'operator', '{}'::jsonb, $4::jsonb, 'none', false, false, $3, NOW(), NOW())
           ON CONFLICT DO NOTHING`,
          [user.id, name, slug, JSON.stringify(contacts)]
        );
      } else {
        await client.query(
          // Тип задан явно у каждого употребления параметра. Без этого
          // PostgreSQL выводит для $3 два разных типа — в списке SELECT
          // контекста нет, а в `category = $3` есть тип колонки — и отвечает
          // 42P08, то есть профиль партнёра НЕ СОЗДАЁТСЯ вовсе. Тот же дефект
          // формы, что убил маяк воронки; найден переписью PREPARE-ом 24.08
          // (/api/cron/sql-shape-check), а не глазами.
          `INSERT INTO partners
             (user_id, name, category, contact, is_verified, rating, review_count, created_at, updated_at)
           SELECT $1::uuid, $2, $3::varchar, $4::jsonb, false, CASE WHEN $3::varchar = 'stay' THEN NULL ELSE 0 END, 0, NOW(), NOW()
           WHERE NOT EXISTS (
             SELECT 1 FROM partners WHERE user_id = $1::uuid AND category = $3::varchar
           )`,
          [user.id, name, partnerRole, JSON.stringify({ email: email.toLowerCase(), ...contacts })]
        );
      }
    }

    // Акцепт оферты — в той же транзакции, что и карточка: либо партнёр
    // заведён и акцепт записан, либо ни того, ни другого. По строке на
    // карточку; версию ставит журнал сам (lib/legal/offer-acceptance).
    if (wantsOfferRole) {
      const logged = await recordOfferAcceptanceForUser(client, { userId: user.id as string, ipAddress: ip, source: 'registration' });
      if (logged === 0) throw new Error('акцепт оферты не записан: карточка партнёра не найдена');
    }

    // Handle referral code
    if (referralCode) {
      const referrerResult = await client.query(
        'SELECT id FROM users WHERE referral_code = $1',
        [referralCode.toUpperCase()]
      );
      if (referrerResult.rows[0]) {
        const referrerId = referrerResult.rows[0].id as string;
        await client.query(
          'UPDATE users SET referred_by = $1 WHERE id = $2',
          [referrerId, user.id]
        );
        await client.query(
          `INSERT INTO referrals (referrer_id, referred_id, referral_code, status)
           VALUES ($1, $2, $3, 'pending')
           ON CONFLICT (referrer_id, referred_id) DO NOTHING`,
          [referrerId, user.id, referralCode.toUpperCase()]
        );
      }
    }
    
    // Токен выдаётся ВМЕСТЕ со строкой сессии и внутри той же транзакции.
    // До 25.09 строки не было: getUserFromRequest требует её (isSessionActive),
    // и только что зарегистрированный человек получал 401 на любой запрос до
    // повторного входа — все роли, не только оператор. Форма записи — общая
    // с входом (lib/auth/session-record), а не своя копия INSERT.
    const token = await createToken({
      userId: user.id as string,
      email: user.email as string,
      role: user.role as string,
      roles: allRoles,
    });
    await recordUserSession(client, user.id as string, token);

    await client.query('COMMIT');
    transactionOpen = false;

    // Возвращаем ответ с токеном
    const response = NextResponse.json(
      {
        success: true,
        message: 'Регистрация успешна',
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          roles: allRoles,
        },
        token,
      },
      { status: 201 }
    );
    
    // Устанавливаем cookie с токеном
    response.cookies.set('auth_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * SESSION_TTL_DAYS, // срок сессии и JWT
      path: '/',
    });
    
    return response;
    
  } catch (error: unknown) {
    if (client && transactionOpen) {
      await client.query('ROLLBACK').catch((e) => {
        console.error('[register] откат не удался:', e instanceof Error ? e.message : e);
      });
      transactionOpen = false;
    }
    // Человеку — прежнее общее сообщение (подробности отказа наружу не
    // выдаём). В лог — причина и SQLSTATE: молчащий catch и был тем, из-за
    // чего сломанная регистрация партнёров не всплыла ни разу (§4.0).
    const e = error as { message?: string; code?: string };
    console.error(
      '[register] регистрация не завершена:',
      e?.message ?? 'неизвестная ошибка',
      `SQLSTATE=${e?.code ?? 'нет'}`,
    );
    return NextResponse.json(
      { success: false, error: 'Ошибка регистрации. Попробуйте позже.' },
      { status: 500 }
    );
  } finally {
    if (client) {
      if (transactionOpen) {
        await client.query('ROLLBACK').catch(() => { /* соединение уже мертво */ });
      }
      client.release();
    }
  }
}

