/**
 * GET  /api/partners/profile — партнёрский профиль текущего пользователя
 *      (по роли из JWT; отсутствующий профиль создаётся автоматически
 *      через ensurePartnerForRole — закрывает legacy-аккаунты stay,
 *      которым раньше «профиль заводил администратор»)
 * PATCH /api/partners/profile — правка своего профиля + завершение
 *      онбординга (onboarding_completed)
 *
 * Общий эндпоинт для партнёрских ролей БЕЗ своего профильного API
 * (gear/stay/...). У оператора собственный /api/hub/operator/profile
 * с полем contacts — здесь пишется колонка contact (jsonb), которую
 * сидит ensurePartnerForRole и читают кабинеты gear/stay. Двухколоночное
 * legacy (contact/contacts) сознательно не трогаем в этом PR.
 */

import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { requireAuth } from '@/lib/auth/middleware';
import { ensurePartnerForRole } from '@/lib/auth/partner-profile';
import { PARTNER_ROLES } from '@/lib/auth/role-routes';
import { oneLine } from '@/lib/security/one-line';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const PARTNER_ROLE_SET = new Set<string>(PARTNER_ROLES);

/**
 * У оператора собственный профильный API с ДРУГОЙ колонкой контактов
 * (contacts, не contact) — сюда его не пускаем, чтобы данные не
 * расщеплялись между двумя колонками.
 */
function checkRole(role: string): NextResponse | null {
  if (!PARTNER_ROLE_SET.has(role)) {
    return NextResponse.json(
      { success: false, error: 'Партнёрский профиль доступен только партнёрским ролям' },
      { status: 403 }
    );
  }
  if (role === 'operator') {
    return NextResponse.json(
      { success: false, error: 'Профиль оператора редактируется через /api/hub/operator/profile' },
      { status: 403 }
    );
  }
  return null;
}

const PatchSchema = z.object({
  name:                z.string().overwrite(oneLine).min(1).max(255).optional(),
  description:         z.string().max(2000).optional(),
  short_description:   z.string().max(300).optional(),
  phone:               z.string().max(30).optional(),
  telegram:            z.string().max(100).optional(),
  website:             z.string().max(500).optional().or(z.literal('')),
  complete_onboarding: z.boolean().optional(),
  // Повторная подача на проверку после отказа — только агент (у гида своя
  // рука в /api/guide/profile).
  submit_for_review:   z.boolean().optional(),
});

async function resolvePartner(userId: string, role: string) {
  const r = await query(
    `SELECT id, name, category, description, short_description, contact,
            profile_status, profile_review_comment, onboarding_completed, is_verified
     FROM partners
     WHERE user_id = $1 AND category = $2
     LIMIT 1`,
    [userId, role]
  );
  return r.rows[0] ?? null;
}

export async function GET(request: NextRequest) {
  const authResult = await requireAuth(request);
  if (authResult instanceof NextResponse) return authResult;

  const role = authResult.role ?? '';
  const roleError = checkRole(role);
  if (roleError) return roleError;

  try {
    let partner = await resolvePartner(authResult.userId, role);
    if (!partner) {
      await ensurePartnerForRole(authResult.userId, role);
      partner = await resolvePartner(authResult.userId, role);
    }
    if (!partner) {
      return NextResponse.json({ success: false, error: 'Профиль не найден' }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: { partner } });
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.error('[partners/profile] GET не выполнился:', `sqlstate=${typeof code === 'string' ? code : 'нет'}`,
      error instanceof Error ? error.message : String(error));
    return NextResponse.json({ success: false, error: 'Ошибка при получении профиля' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const authResult = await requireAuth(request);
  if (authResult instanceof NextResponse) return authResult;

  const role = authResult.role ?? '';
  const roleError = checkRole(role);
  if (roleError) return roleError;

  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ success: false, error: 'Некорректный JSON' }, { status: 400 });
  }

  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Некорректные данные' },
      { status: 400 }
    );
  }
  const { name, description, short_description, phone, telegram, website, complete_onboarding, submit_for_review } = parsed.data;

  try {
    let partner = await resolvePartner(authResult.userId, role);
    if (!partner) {
      await ensurePartnerForRole(authResult.userId, role);
      partner = await resolvePartner(authResult.userId, role);
    }
    if (!partner) {
      return NextResponse.json({ success: false, error: 'Профиль не найден' }, { status: 404 });
    }

    // Merge contact (jsonb): непереданные ключи сохраняются,
    // пустая строка — явная очистка (ключ удаляется, а не копится '')
    const currentContact = (partner.contact as Record<string, string> | null) ?? {};
    const newContact = { ...currentContact };
    const setOrClear = (key: string, value: string | undefined) => {
      if (value === undefined) return;
      if (value.trim() === '') delete newContact[key];
      else newContact[key] = value.trim();
    };
    setOrClear('phone', phone);
    setOrClear('telegram', telegram);
    setOrClear('website', website);

    const params: unknown[] = [];
    const sets: string[] = ['updated_at = NOW()'];
    const set = (col: string, val: unknown) => {
      params.push(val);
      sets.push(`${col} = $${params.length}`);
    };

    if (name !== undefined) set('name', name);
    if (description !== undefined) set('description', description);
    if (short_description !== undefined) set('short_description', short_description);
    if (phone !== undefined || telegram !== undefined || website !== undefined) {
      set('contact', JSON.stringify(newContact));
    }
    if (complete_onboarding) {
      set('onboarding_completed', true);
      // Гид, прошедший онбординг, подаёт заявку на проверку платформой:
      // публичный реестр /guides показывает только одобренных
      // (lib/guides/visibility.ts). Прежде гид оставался в 'none' и в
      // очередь администратора не попадал вовсе — одобрять было некого.
      // Одобренного или уже ждущего повторное завершение не трогает.
      //
      // Агент — так же (решение владельца 26.09): агент работает только после
      // одобрения администратором; до него кабинет и профиль открыты, а
      // продажи и деньги закрыты (lib/auth/agent-approval.ts). Без перевода в
      // 'pending' агента не было бы в очереди /hub/admin/operators.
      if (partner.category === 'guide' || partner.category === 'agent') {
        sets.push(`applied_at = CASE WHEN profile_status = 'none' THEN NOW() ELSE applied_at END`);
        sets.push(`profile_status = CASE WHEN profile_status = 'none' THEN 'pending' ELSE profile_status END`);
      }
    }

    if (submit_for_review) {
      if (partner.category !== 'agent') {
        return NextResponse.json(
          { success: false, error: 'Повторная подача здесь доступна только агенту' },
          { status: 400 },
        );
      }
      if (partner.profile_status === 'approved' || partner.profile_status === 'pending') {
        return NextResponse.json(
          { success: false, error: partner.profile_status === 'approved' ? 'Профиль уже одобрен' : 'Профиль уже на проверке' },
          { status: 409 },
        );
      }
      sets.push(`applied_at = NOW()`);
      sets.push(`profile_status = 'pending'`);
      sets.push(`profile_review_comment = NULL`);
    }

    params.push(partner.id);
    await query(
      `UPDATE partners SET ${sets.join(', ')} WHERE id = $${params.length}`,
      params
    );

    return NextResponse.json({ success: true, message: 'Профиль сохранён' });
  } catch (error) {
    // Отказ здесь — это петля онбординга (визард → кабинет → визард), если
    // его не видно; теперь визард показывает ошибку, а лог называет причину.
    const code = (error as { code?: unknown } | null)?.code;
    console.error('[partners/profile] PATCH не выполнился:', `sqlstate=${typeof code === 'string' ? code : 'нет'}`,
      error instanceof Error ? error.message : String(error));
    return NextResponse.json({ success: false, error: 'Ошибка при сохранении профиля' }, { status: 500 });
  }
}
