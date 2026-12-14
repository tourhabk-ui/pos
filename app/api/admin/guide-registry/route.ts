import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { query } from '@/lib/database';
import { z } from 'zod';
import {
  checkRegistryNumber, checkRegistryUrl, registryComplete, registryRuleActive, GUIDE_REGISTRY_CUTOVER,
} from '@/lib/guides/registry-235fz';

/**
 * 235-ФЗ: сведения гидов из единого федерального реестра — для администратора.
 *
 * GET  — гиды (category='guide') и состояние их записи реестра: пусто /
 *        заполнено, не сверено / сверено; фильтр ?filter=missing|unverified|all.
 * PATCH — записать номер, ссылку, вид реестра (у инструктора — вид и
 *        категорию маршрута) и отметку «проверено в реестре». Отметка приходит
 *        с каждым сохранением и ставится только на полный набор. Реестр сами не парсим — сверка ручная.
 *
 * Только администратор. Никаких писем гидам отсюда (слово владельца нужно).
 */

export const dynamic = 'force-dynamic';

const FilterSchema = z.enum(['all', 'missing', 'unverified']).default('missing');

const opt = (max: number) => z.string().trim().max(max).optional().nullable()
  .transform((s) => (s == null || s === '' ? null : s));

const PatchSchema = z.object({
  id: z.string().uuid('Некорректный идентификатор гида'),
  guide_reg_kind: z.enum(['guide', 'instructor']).nullable().optional(),
  guide_reg_number: opt(64),
  guide_reg_url: opt(500),
  guide_reg_route_kind: opt(200),
  guide_reg_route_category: opt(50),
  guide_reg_verified: z.boolean(),
});

interface Row {
  id: string;
  name: string;
  guide_reg_kind: string | null;
  guide_reg_number: string | null;
  guide_reg_url: string | null;
  guide_reg_route_kind: string | null;
  guide_reg_route_category: string | null;
  guide_reg_verified: boolean;
  guide_reg_checked_at: string | null;
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const parsed = FilterSchema.safeParse(request.nextUrl.searchParams.get('filter') ?? undefined);
  if (!parsed.success) return NextResponse.json({ success: false, error: 'Неизвестный фильтр' }, { status: 400 });
  const filter = parsed.data;
  const where = filter === 'missing'
    ? `AND (p.guide_reg_number IS NULL OR p.guide_reg_url IS NULL OR p.guide_reg_kind IS NULL)`
    : filter === 'unverified' ? `AND p.guide_reg_verified = FALSE` : '';
  try {
    const r = await query<Row>(
      `SELECT p.id::text AS id, p.name, p.guide_reg_kind, p.guide_reg_number, p.guide_reg_url,
              p.guide_reg_route_kind, p.guide_reg_route_category,
              COALESCE(p.guide_reg_verified, FALSE) AS guide_reg_verified, p.guide_reg_checked_at
         FROM partners p
        WHERE p.category = 'guide' ${where}
        ORDER BY p.guide_reg_verified ASC, p.name ASC
        LIMIT 500`,
    );
    return NextResponse.json({
      success: true,
      data: r.rows.map((row) => ({ ...row, complete: registryComplete(row), url_gov: checkRegistryUrl(row.guide_reg_url).isGovHost })),
      cutover: GUIDE_REGISTRY_CUTOVER.toISOString(),
      rule_active: registryRuleActive(),
    });
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error('[admin/guide-registry] список не прочитан:', `sqlstate=${err?.code ?? 'нет'}`, err?.message ?? String(e));
    return NextResponse.json({ success: false, error: 'Список не прочитан (миграция 1557 применена?)' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ success: false, error: 'Нужен JSON' }, { status: 400 }); }
  const p = PatchSchema.safeParse(body);
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message ?? 'Некорректные данные' }, { status: 400 });
  const v = p.data;
  const kind = v.guide_reg_kind ?? null;
  if (v.guide_reg_number && !checkRegistryNumber(v.guide_reg_number)) {
    return NextResponse.json({ success: false, error: 'Номер записи: до 64 символов, без переводов строки' }, { status: 400 });
  }
  if (v.guide_reg_url) {
    const u = checkRegistryUrl(v.guide_reg_url);
    if (!u.ok) return NextResponse.json({ success: false, error: `Ссылка: ${u.reason}` }, { status: 400 });
  }
  const fields = {
    guide_reg_kind: kind,
    guide_reg_number: v.guide_reg_number,
    guide_reg_url: v.guide_reg_url,
    guide_reg_route_kind: kind === 'instructor' ? v.guide_reg_route_kind : null,
    guide_reg_route_category: kind === 'instructor' ? v.guide_reg_route_category : null,
  };
  if (v.guide_reg_verified && !registryComplete({ ...fields, guide_reg_verified: true, guide_reg_checked_at: null })) {
    return NextResponse.json({
      success: false,
      error: '«Проверено в реестре» — только для полного набора: вид реестра, номер, ссылка https; у инструктора — вид и категория маршрута',
    }, { status: 400 });
  }
  try {
    const r = await query(
      `UPDATE partners SET
          guide_reg_kind = $2, guide_reg_number = $3, guide_reg_url = $4,
          guide_reg_route_kind = $5, guide_reg_route_category = $6,
          guide_reg_verified = $7,
          guide_reg_checked_at = CASE WHEN $7 THEN NOW() ELSE guide_reg_checked_at END,
          guide_reg_checked_by = CASE WHEN $7 THEN $8::uuid ELSE guide_reg_checked_by END
        WHERE id = $1 AND category = 'guide'`,
      [v.id, fields.guide_reg_kind, fields.guide_reg_number, fields.guide_reg_url,
        fields.guide_reg_route_kind, fields.guide_reg_route_category, v.guide_reg_verified, auth.userId],
    );
    if (!r.rowCount) return NextResponse.json({ success: false, error: 'Гид не найден' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error('[admin/guide-registry] не записано:', `sqlstate=${err?.code ?? 'нет'}`, err?.message ?? String(e));
    return NextResponse.json({ success: false, error: 'Не записано' }, { status: 500 });
  }
}
