/**
 * GET  /api/hub/operator/profile — получить профиль оператора
 * PATCH /api/hub/operator/profile — обновить профиль
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireOperatorOwner, requireOperatorTeam, type OperatorTeamContext } from '@/lib/operators/team-access';
import { requireOperator } from '@/lib/auth/middleware';
import { ensurePartnerForRole } from '@/lib/auth/partner-profile';
import { query, transaction } from '@/lib/database';
import { reachForPartner, requestsChannelStatus } from '@/lib/partners/reach';
import { PROFILE_STATUS_FOR_UPDATE_SQL, recordOperatorApplication, wentToReview } from '@/lib/operators/application';
import { notifyAdminOperatorPending } from '@/lib/telegram/admin-notify';
import { isCleared, mergeClearable } from '@/lib/operator/profile-patch';
import { RESUBMIT_RACE_TEXT, RESUBMITTED_TEXT, resubmitRefusal } from '@/lib/operator/profile-status';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

// Партнёр выбирается общим helper'ом: у одного user_id бывает несколько
// партнёрских записей (гид + оператор — обычный камчатский случай), и прежний
// `WHERE user_id = $1 LIMIT 1` без category и ORDER BY отдавал произвольную из
// них — оператор мог править профиль своей же гидовской записи.

/**
 * Статус уведомлений о заявках — по РЕАЛЬНОМУ источнику.
 *
 * «Подключены» — когда заявка дойдёт: привязан MAX ИЛИ Telegram (то же
 * правило достижимости, что у доставки и у двери «на витрину»,
 * lib/partners/reach). До 23.11 статус считался по одному Telegram: оператор
 * с одним MAX видел «Не подключены» в блоке «Заявки в Telegram и MAX» — при
 * том что справка просит добиться там «Подключены».
 *
 * Уведомления читают `partners.telegram_chat_id` или `users.telegram_id`
 * (lib/partners/reach.ts), а поле «Telegram» профиля пишет
 * `contacts.telegram` — публичный контакт для клиентов, который бот не читает.
 * Поэтому статус считается reachFrom-правилом, а не по заполненности поля.
 * Не смогли прочитать — `unknown`, а не «не подключены» (§4.0).
 */
async function telegramNotifications(partnerId: string): Promise<{
  status: 'connected' | 'not_connected' | 'unknown';
  source: 'partner' | 'user' | null;
}> {
  const reach = await reachForPartner(partnerId);
  return { status: requestsChannelStatus(reach), source: reach?.telegramSource ?? null };
}

const ADMIN_NO_COMPANY = {
  success: false as const,
  code: 'admin_no_company' as const,
  error: 'У этой учётной записи нет кабинета туроператора. Откройте его через «Войти как → Туроператор».',
};

/**
 * Черновик профиля — только роли operator.
 *
 * «Войти как → Туроператор» зовёт ensurePartnerForRole и глотает отказ,
 * поэтому кабинет открывался без строки partners. Админу строку не заводим:
 * до 25.09 так в каталог попадали сотрудники платформы.
 */
async function healOperatorDraft(request: NextRequest): Promise<OperatorTeamContext | NextResponse> {
  const auth = await requireOperator(request);
  if (auth instanceof NextResponse) return auth;
  if (auth.role === 'admin') {
    return NextResponse.json(ADMIN_NO_COMPANY, { status: 404 });
  }
  if (auth.role !== 'operator') {
    return NextResponse.json({ success: false, error: 'Профиль оператора не найден' }, { status: 404 });
  }
  try {
    await ensurePartnerForRole(auth.userId, 'operator');
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? 'нет SQLSTATE';
    console.error('[hub/operator/profile] черновик профиля не создан, SQLSTATE', code);
    return NextResponse.json(
      { success: false, error: 'Не удалось открыть кабинет — попробуйте позже' },
      { status: 503 },
    );
  }
  return requireOperatorTeam(request, { noProfileStatus: 404 });
}

async function readProfile(ctx: OperatorTeamContext) {
  const partnerId = ctx.partnerId;

  const r = await query(`
    SELECT
      p.id, p.name AS company_name, p.category, p.description, p.short_description,
      p.profile_status, p.onboarding_completed, p.is_public, p.is_verified,
      p.contacts, p.location, p.services, p.features,
      p.hero_image, p.logo_image,
      p.payout_method, p.payout_verified, p.commission_current,
      p.profile_review_comment,
      p.telegram_chat_id,
      u.email, u.name AS contact_name
    FROM partners p
    JOIN users u ON u.id = p.user_id
    WHERE p.id = $1
  `, [partnerId]);

  const row = r.rows[0];
  if (!row) return NextResponse.json({ success: true, data: null });

  const visible = ctx.access.kind === 'owner'
    ? row
    : { ...row, payout_method: null, payout_verified: null, commission_current: null };
  // Кто читает: ворота кабинета уводят на настройку только владельца.
  // Менеджер компании с незавершённым профилем иначе застревает на форме,
  // которую ему не дать сохранить.
  return NextResponse.json({
    success: true,
    data: {
      ...visible,
      viewer: ctx.access.kind,
      telegram_notifications: await telegramNotifications(partnerId),
    },
  });
}

export async function GET(request: NextRequest) {
  // Профиль читает и менеджер команды (CRM 2г), но без денег: способ и
  // проверка выплат, ставка комиссии ему не показываются.
  const ctx = await requireOperatorTeam(request, { noProfileStatus: 404 });
  if (ctx instanceof NextResponse) {
    if (ctx.status !== 404) return ctx;
    const healed = await healOperatorDraft(request);
    if (healed instanceof NextResponse) return healed;
    return readProfile(healed);
  }
  return readProfile(ctx);
}

/**
 * Текстовое поле профиля: строка — записать, '' или null — ОЧИСТИТЬ,
 * отсутствие — не трогать. До 25.09 клиент слал `x.trim() || undefined`,
 * и стёртое поле молча оставалось в базе: человек видел «Профиль сохранён»,
 * а старый телефон продолжал висеть в карточке.
 */
const clearable = (max: number) => z.string().trim().max(max).nullable().optional();

const PatchSchema = z.object({
  description:         clearable(2000),
  short_description:   clearable(300),
  website:             clearable(500),
  phone:               clearable(30),
  telegram:            clearable(100),
  services:            z.array(z.string().max(100)).max(20).optional(),
  features:            z.array(z.string().max(100)).max(20).optional(),
  location:            z.object({
    address: clearable(255),
    city:    clearable(100),
  }).optional(),
  complete_onboarding: z.boolean().optional(),
  // Повторная подача после отказа (слово владельца 23.11: «отклонённый
  // оператор видит причину отказа и может подать заявку снова, как у гида»).
  submit_for_review:   z.boolean().optional(),
  // Поля `telegram_chat_id` здесь нет намеренно (ревью 23.11). Оно стояло в
  // схеме и писалось как есть: оператор мог вписать любой id — выдуманный
  // или чужой, — а шлюз «канал до витрины» (lib/partners/storefront-gate) и
  // доставка заявок читали его как подключённый Telegram. Форма профиля это
  // поле не слала никогда. Канал привязывает только бот: ссылка, код или
  // вход через Telegram (lib/partners/bind-channel, bind-code).
});

export async function PATCH(request: NextRequest) {
  // Профиль компании — настройки: правит только владелец кабинета (CRM 2г).
  const owner = await requireOperatorOwner(request, { noProfileStatus: 404 });
  if (owner instanceof NextResponse) return owner;
  const partnerId = owner.partnerId;

  const body: unknown = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ success: false, error: 'Неверный JSON' }, { status: 400 });

  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Ошибка валидации' },
      { status: 422 }
    );
  }

  const {
    description, short_description,
    website, phone, telegram,
    services, features, location,
    complete_onboarding, submit_for_review,
  } = parsed.data;

  const existingRes = await query(
    `SELECT contacts, location, profile_status FROM partners WHERE id = $1`, [partnerId]
  );
  // Подать снова можно только отклонённую заявку. Остальным состояниям
  // отвечаем словами, а не молчаливым «сохранено»: до 23.11 повторное
  // завершение настройки возвращало 200, а заявка оставалась отклонённой.
  if (submit_for_review === true) {
    const refusal = resubmitRefusal(existingRes.rows[0]?.profile_status);
    if (refusal) return NextResponse.json({ success: false, error: refusal }, { status: 409 });
  }
  const currentContacts = (existingRes.rows[0]?.contacts as Record<string, unknown> | null) ?? {};
  const currentLocation = (existingRes.rows[0]?.location as Record<string, unknown> | null) ?? {};
  const newContacts = mergeClearable(currentContacts, { phone, telegram, website });

  const params: unknown[] = [];
  const setClauses: string[] = ['updated_at = NOW()'];

  const p = (col: string, val: unknown) => {
    params.push(val);
    setClauses.push(`${col} = $${params.length}`);
  };

  if (description       !== undefined) p('description',       isCleared(description) ? null : description);
  if (short_description !== undefined) p('short_description', isCleared(short_description) ? null : short_description);
  if (services          !== undefined) p('services',          JSON.stringify(services));
  if (features          !== undefined) p('features',          JSON.stringify(features));
  if (location          !== undefined) {
    const nextLocation = mergeClearable(currentLocation, { city: location.city, address: location.address });
    p('location', Object.keys(nextLocation).length > 0 ? JSON.stringify(nextLocation) : null);
  }
  if (complete_onboarding) {
    p('onboarding_completed', true);
    // Завершённый онбординг — это поданная заявка. До 25.09 оператор после
    // регистрации оставался в 'none' навсегда: админка модерации по
    // умолчанию показывает status=pending и его не видела. Переводим ТОЛЬКО
    // из 'none': одобренного или отклонённого повторное завершение не
    // возвращает в очередь, и applied_at не переписывается.
    setClauses.push(`applied_at = CASE WHEN profile_status = 'none' THEN NOW() ELSE applied_at END`);
    setClauses.push(`profile_status = CASE WHEN profile_status = 'none' THEN 'pending' ELSE profile_status END`);
  }
  if (submit_for_review === true) {
    // Только из «отклонена» — и в самом UPDATE тоже: администратор мог
    // решить заявку между чтением и записью. Причина прошлого отказа
    // остаётся в карточке до следующего решения, как у гида.
    setClauses.push(`applied_at = CASE WHEN profile_status = 'rejected' THEN NOW() ELSE applied_at END`);
    setClauses.push(`profile_status = CASE WHEN profile_status = 'rejected' THEN 'pending' ELSE profile_status END`);
  }
  p('contacts', JSON.stringify(newContacts));

  params.push(partnerId);
  const update = `UPDATE partners SET ${setClauses.join(', ')} WHERE id = $${params.length}`;

  // Без перехода «на проверку» — обычная запись профиля.
  if (complete_onboarding !== true && submit_for_review !== true) {
    await query(update, params);
    return NextResponse.json({ success: true, message: 'Профиль сохранён' });
  }

  // Переход «на проверку» (#3958): статус до записи читается под блокировкой
  // строки, журнал заявок (052) пишется в той же транзакции. Сообщение
  // администратору — только при настоящем переходе (none → pending из
  // онбординга, rejected → pending при повторной подаче): второе нажатие и
  // уже одобренный профиль его не шлют.
  const moved = await transaction(async (c) => {
    const prev = await c.query<{ profile_status: string | null }>(PROFILE_STATUS_FOR_UPDATE_SQL, [partnerId]);
    const written = await c.query<{ profile_status: string | null; company: string | null }>(
      `${update} RETURNING profile_status, COALESCE(NULLIF(btrim(company_name), ''), name) AS company`,
      params,
    );
    const was = prev.rows[0]?.profile_status ?? null;
    const now = written.rows[0]?.profile_status ?? null;
    const company = written.rows[0]?.company ?? null;
    const toReview = wentToReview(was, now);
    if (toReview) {
      // Отказ журнала заявку не отменяет — она уже в очереди (как до #3958):
      // откатывается только журнал, до точки сохранения; причина — в лог.
      await c.query('SAVEPOINT operator_application');
      try {
        await recordOperatorApplication(c, { partnerId, userId: owner.userId, companyName: company });
        await c.query('RELEASE SAVEPOINT operator_application');
      } catch (err) {
        await c.query('ROLLBACK TO SAVEPOINT operator_application');
        console.error('[hub/operator/profile] журнал заявок не обновлён, SQLSTATE', (err as { code?: string })?.code ?? 'нет');
      }
    }
    return { was, now, company, toReview };
  });

  if (moved.toReview) {
    const sent = await notifyAdminOperatorPending({ companyName: moved.company, resubmitted: moved.was === 'rejected' })
      .catch((err: unknown) => ({ ok: false as const, reason: err instanceof Error ? err.message : 'ошибка отправки' }));
    if (!sent.ok) console.error('[hub/operator/profile] сообщение администратору о заявке не доставлено:', sent.reason);
  }

  if (submit_for_review === true) {
    // Заявка ушла в очередь, только если статус стал «на проверке».
    if (moved.now !== 'pending') {
      return NextResponse.json({ success: false, error: RESUBMIT_RACE_TEXT }, { status: 409 });
    }
    return NextResponse.json({ success: true, message: RESUBMITTED_TEXT, profile_status: 'pending' });
  }

  return NextResponse.json({ success: true, message: 'Профиль сохранён', profile_status: moved.now });
}
