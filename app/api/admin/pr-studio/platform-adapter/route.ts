/**
 * POST /api/admin/pr-studio/platform-adapter — текст под площадку. Ссылки на
 * vedarai.ru с метками расставляет код, оговорку дописывает код; модель
 * зовётся один раз на нажатие, её ответ проверяется, ничего не сохраняется.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { ADAPT_TEXT_MAX, runPlatformAdapter } from '@/lib/pr-studio/assist';
import { assistFailure, fail, reason } from '@/lib/pr-studio/http';
import { loadLintContext } from '@/lib/pr-studio/materials';
import { PR_PLATFORMS } from '@/lib/pr-studio/platforms';

export const dynamic = 'force-dynamic';

const Body = z.object({
  text: z.string().trim().min(20, 'Текст короче 20 знаков').max(ADAPT_TEXT_MAX, 'Текст длиннее 30 000 знаков'),
  platform: z.enum(PR_PLATFORMS, { message: 'Неизвестная площадка' }),
  campaign: z.string().trim().max(80).optional(),
  is_partner_material: z.boolean().default(false),
});

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0].message, 400);
  const b = parsed.data;
  let slugs: string[];
  try {
    // До модели: без списка запрещённых туров линтер ответа был бы неполным, а вызов — оплачен.
    slugs = (await loadLintContext()).forbiddenTourSlugs;
  } catch (err) {
    console.error('[pr-studio] правила линтера не прочитались:', reason(err));
    return fail('Правила проверки не прочитались — помощник не запущен', 500);
  }
  const out = await runPlatformAdapter({
    text: b.text, platform: b.platform, campaign: b.campaign, isPartnerMaterial: b.is_partner_material, forbiddenTourSlugs: slugs,
  });
  if (out.state !== 'ok') return assistFailure(out, { prepared: out.prepared });
  return NextResponse.json({
    success: true,
    data: { text: out.text, prepared: out.prepared, lint: out.lint, style: out.style, disclaimerAdded: out.disclaimerAdded },
  });
}
