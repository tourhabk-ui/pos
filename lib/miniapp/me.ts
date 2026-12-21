/**
 * «Кто я» мини-приложения: /api/miniapp/me (P1a, владелец 22.12.2026 «делай»).
 *
 * Кто спрашивает:
 *  1. подписанная сессия мини-приложения (cookie `vedar_miniapp`, ≥ 1 часа) —
 *     читается первой, поэтому протухшая 5-минутная `initData` не мешает;
 *  2. иначе свежая подписанная `initData` (заголовки x-vedar-init-data /
 *     x-vedar-platform или тело POST) — по ней выдаётся новая сессия.
 * Аккаунт — как у /api/miniapp/my-trip (users.max_user_id / telegram_id), и,
 * если там пусто, владелец карточки партнёра по `vedar_messenger_owner`
 * (миграция 1386). Аккаунт не создаётся и не привязывается.
 *
 * Роли партнёра: категории карточек, где человек владелец
 * (`partners.user_id` или `max_owner_user_id` / `telegram_owner_user_id`),
 * плюс активное членство в команде оператора (`operator_members`).
 * Наружу — только роли и адрес стартового экрана роли. Ни id, ни имени,
 * ни телефона, ни названий карточек.
 */
import { verifyInitData, type MiniappPlatform } from '@/lib/miniapp/init-data';
import { MINIAPP_INIT_HEADER, MINIAPP_PLATFORM_HEADER, MINIAPP_USER_SQL } from '@/lib/miniapp/my-trip';
import {
  issueMiniappSession, readMiniappSession, sessionCookieFrom, MINIAPP_SESSION_TTL_SEC,
} from '@/lib/miniapp/session';

type Query = <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;

export type MiniappRole = 'tourist' | 'guide' | 'operator' | 'stay' | 'carrier';
export type MiniappPartnerRole = Exclude<MiniappRole, 'tourist'>;

export interface MiniappMe {
  outcome: 'ok' | 'anonymous';
  /** Откуда узнали человека: сессия, свежая initData или никак. */
  via: 'session' | 'init_data' | null;
  platform: MiniappPlatform | null;
  /** Есть связанный аккаунт сайта. */
  linked: boolean;
  roles: MiniappRole[];
  partner: boolean;
  /** Куда вести партнёра сразу; туристу null. */
  home: string | null;
  session: { active: boolean; expiresAt: number | null; ttlSec: number };
  /** Почему вход по initData не удался (код, без содержимого); нет — поля нет. */
  reason?: string;
}

export interface MiniappMeResult {
  me: MiniappMe;
  /** Новая cookie сессии, если её надо выдать. */
  setCookie?: { token: string };
  /** Снять cookie сессии (она принадлежит другому человеку запуска). */
  clearCookie?: boolean;
}

/** До какого возраста подпись запуска сверяется с сессией по личности (вход по ней не выдаётся). */
export const LAUNCH_IDENTITY_MAX_AGE_SEC = 24 * 60 * 60;

type LaunchCheck = ReturnType<typeof verifyInitData> | { outcome: 'forbidden'; reason: 'expired'; identity: number };

const ROLE_OF_CATEGORY: Record<string, MiniappPartnerRole> = {
  guide: 'guide',
  operator: 'operator',
  agent: 'operator',
  stay: 'stay',
  transfer: 'carrier',
  cars: 'carrier',
  gear: 'carrier',
};

const ROLE_ORDER: MiniappPartnerRole[] = ['operator', 'guide', 'stay', 'carrier'];

export const ROLE_HOME: Record<MiniappPartnerRole, string> = {
  operator: '/m/cabinet/operator',
  guide: '/m/cabinet/guide',
  stay: '/m/cabinet/partner',
  carrier: '/m/cabinet/partner',
};

export const MINIAPP_PARTNER_CATEGORIES_SQL = `
  SELECT DISTINCT p.category AS category
    FROM partners p
   WHERE ($1::uuid IS NOT NULL AND p.user_id = $1::uuid)
      OR ($3 = 'max' AND p.max_owner_user_id = $2::bigint)
      OR ($3 = 'telegram' AND (p.telegram_owner_user_id = $2::bigint OR p.telegram_chat_id IN ($2::bigint)))
  UNION
  SELECT 'operator' AS category
    FROM operator_members m
   WHERE m.status = 'active'
     AND (($1::uuid IS NOT NULL AND m.user_id = $1::uuid)
       OR ($3 = 'telegram' AND m.telegram_chat_id IN ($2::bigint)))`;

export function rolesFromCategories(categories: Array<string | null>): MiniappPartnerRole[] {
  const set = new Set<MiniappPartnerRole>();
  for (const c of categories) {
    const r = c ? ROLE_OF_CATEGORY[c] : undefined;
    if (r) set.add(r);
  }
  return ROLE_ORDER.filter((r) => set.has(r));
}

function anonymous(reason?: string): MiniappMe {
  return {
    outcome: 'anonymous', via: null, platform: null, linked: false, roles: ['tourist'], partner: false, home: null,
    session: { active: false, expiresAt: null, ttlSec: MINIAPP_SESSION_TTL_SEC },
    ...(reason ? { reason } : {}),
  };
}

function platformOf(raw: unknown): MiniappPlatform | null {
  return raw === 'telegram' || raw === 'max' ? raw : null;
}

async function accountOf(
  q: Query, platform: MiniappPlatform, messengerId: number,
): Promise<{ userId: string | null }> {
  const { rows } = await q<{ id: string }>(MINIAPP_USER_SQL[platform], [messengerId]);
  if (rows.length === 1) return { userId: rows[0]!.id };
  if (rows.length > 1) return { userId: null };
  try {
    const owner = await q<{ id: string | null }>('SELECT vedar_messenger_owner($1, $2::bigint)::text AS id', [platform, messengerId]);
    return { userId: owner.rows[0]?.id ?? null };
  } catch (err) {
    // Функции может не быть на старой схеме — тогда владелец карточки ищется по max_owner_user_id в ролях.
    const code = (err as { code?: unknown })?.code;
    console.error('[miniapp/me] владелец карточки не прочитался:', typeof code === 'string' ? `SQLSTATE=${code.slice(0, 10)}` : 'нет SQLSTATE');
    return { userId: null };
  }
}

async function partnerRoles(
  q: Query, userId: string | null, platform: MiniappPlatform, messengerId: number,
): Promise<MiniappPartnerRole[]> {
  const { rows } = await q<{ category: string | null }>(MINIAPP_PARTNER_CATEGORIES_SQL, [userId, messengerId, platform]);
  return rolesFromCategories(rows.map((r) => r.category));
}

function sqlFail(where: string, err: unknown): void {
  const code = (err as { code?: unknown })?.code;
  console.error(`[miniapp/me] ${where}:`, typeof code === 'string' ? `SQLSTATE=${code.slice(0, 10)}` : 'нет SQLSTATE');
}

async function describe(
  q: Query, who: { platform: MiniappPlatform; messengerId: number; userId: string | null },
  via: 'session' | 'init_data', expiresAt: number | null,
): Promise<MiniappMe> {
  const partners = await partnerRoles(q, who.userId, who.platform, who.messengerId);
  const partner = partners.length > 0;
  return {
    outcome: 'ok', via, platform: who.platform, linked: who.userId !== null,
    roles: partner ? partners : ['tourist'], partner,
    home: partner ? ROLE_HOME[partners[0]!] : null,
    session: { active: expiresAt !== null, expiresAt, ttlSec: MINIAPP_SESSION_TTL_SEC },
  };
}

/**
 * Ответ «кто я». Никогда не бросает: сбой базы — анонимный ответ без 500.
 */
export async function resolveMiniappMe(
  headers: Headers,
  body: { initData?: unknown; platform?: unknown } | null,
  deps: { query: Query; env?: NodeJS.ProcessEnv; nowSec?: number },
): Promise<MiniappMeResult> {
  const env = deps.env ?? process.env;
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);

  const session = readMiniappSession(sessionCookieFrom(headers), { env, nowSec });

  const platform = platformOf(headers.get(MINIAPP_PLATFORM_HEADER)) ?? platformOf(body?.platform);
  const headerInit = headers.get(MINIAPP_INIT_HEADER) ?? '';
  const initData = headerInit !== '' ? headerInit : typeof body?.initData === 'string' ? body.initData : '';

  // Подпись запуска проверяется и при живой сессии: если запуск — другого
  // человека (другой аккаунт MAX на том же устройстве), старая сессия не
  // годится. Для сверки личности допускается подпись до суток; вход по ней
  // всё равно только в обычном 5-минутном окне.
  let launch: LaunchCheck | null = null;
  if (platform && initData !== '') {
    launch = verifyInitData(platform, initData, { env, nowSec });
    if (launch.outcome === 'forbidden' && launch.reason === 'expired') {
      const wide = verifyInitData(platform, initData, { env, nowSec, maxAgeSec: LAUNCH_IDENTITY_MAX_AGE_SEC });
      if (wide.outcome === 'ok') launch = { outcome: 'forbidden', reason: 'expired', identity: wide.user.id };
    }
  }
  const launchId = launch === null ? null
    : launch.outcome === 'ok' ? launch.user.id
      : launch.outcome === 'forbidden' && 'identity' in launch ? launch.identity : null;
  const foreign = session !== null && launchId !== null && (launchId !== session.messengerId || platform !== session.platform);

  if (session && !foreign) {
    try {
      // Аккаунт мог связаться уже после выдачи сессии — перечитываем, если его не было.
      const userId = session.userId ?? (await accountOf(deps.query, session.platform, session.messengerId)).userId;
      return { me: await describe(deps.query, { ...session, userId }, 'session', session.expiresAt) };
    } catch (err) {
      sqlFail('роли по сессии не прочитались', err);
      return { me: anonymous('failed') };
    }
  }

  if (!platform || initData === '' || launch === null) return foreign ? { me: anonymous(), clearCookie: true } : { me: anonymous() };

  const v = launch;
  if (v.outcome === 'not_configured') return { me: anonymous('not_configured'), ...(foreign ? { clearCookie: true } : {}) };
  if (v.outcome === 'forbidden') return { me: anonymous(v.reason), ...(foreign ? { clearCookie: true } : {}) };

  try {
    const { userId } = await accountOf(deps.query, platform, v.user.id);
    const issued = issueMiniappSession({ platform, messengerId: v.user.id, userId }, { env, nowSec });
    const me = await describe(deps.query, { platform, messengerId: v.user.id, userId }, 'init_data', issued?.session.expiresAt ?? null);
    return issued ? { me, setCookie: { token: issued.token } } : { me };
  } catch (err) {
    sqlFail('аккаунт или роли не прочитались', err);
    // Смена человека не удалась — прежнюю чужую сессию всё равно снимаем.
    return { me: anonymous('failed'), ...(foreign ? { clearCookie: true } : {}) };
  }
}
