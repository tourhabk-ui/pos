/**
 * POST /api/admin/pr-studio/fact-builder — факты из базы по выбранным
 * карточкам туров и мест и обстановка с временем проверки. Модель не зовётся.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { buildFacts, FACTS_MAX_CARDS } from '@/lib/pr-studio/facts';
import { fail, reason } from '@/lib/pr-studio/http';
import { PR_PLATFORMS } from '@/lib/pr-studio/platforms';

export const dynamic = 'force-dynamic';

const Body = z.object({
  tour_ids: z.array(z.number().int().positive()).max(FACTS_MAX_CARDS, `Не больше ${FACTS_MAX_CARDS} туров`).default([]),
  place_ids: z.array(z.string().trim().min(1).max(80)).max(FACTS_MAX_CARDS, `Не больше ${FACTS_MAX_CARDS} мест`).default([]),
  include_safety: z.boolean().default(false),
  platform: z.enum(PR_PLATFORMS, { message: 'Неизвестная площадка' }),
  campaign: z.string().trim().max(80).optional(),
}).refine((b) => b.tour_ids.length + b.place_ids.length > 0 || b.include_safety, { message: 'Выберите тур, место или обстановку' });

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0].message, 400);
  const b = parsed.data;
  try {
    const data = await buildFacts({ tourIds: b.tour_ids, placeIds: b.place_ids, includeSafety: b.include_safety, platform: b.platform, campaign: b.campaign });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('[pr-studio] факты не собраны:', reason(err));
    return fail('Факты не собраны', 500);
  }
}
