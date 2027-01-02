/**
 * POST /api/admin/history-attestations/review — решение по свидетельствам о
 * месте (миграция 1611, #4778): одобрить, отклонить с причиной или пометить
 * «не сопоставлено».
 *
 * Пачкой: проверяющий одобряет хронику извержений одного вулкана целиком.
 * Пачка решается вся или никак: если хоть одну выписку нельзя одобрить
 * (рассмотрена, признаков меньше двух, право на источник не проверено, отрывок
 * книги — его одобряют только по одному), ответ
 * 409 со списком причин и ничего не меняется — половина решения хуже никакого.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { transaction } from '@/lib/database';
import { safeMsg } from '@/lib/errors/sanitize';
import { approvalBlocker, batchBlocker } from '@/lib/history/attestations';

export const dynamic = 'force-dynamic';

// Выписки называются либо номерами, либо местом целиком: тогда решение
// касается ВСЕХ ждущих выписок места в базе, а не только тех, что попали на
// экран (Bugbot к #4785: кнопка места действовала на загруженные строки).
const Schema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(500).optional(),
  placeId: z.string().trim().min(1).max(200).optional(),
  // С местом — источник: книга и хроника одного места решаются раздельно.
  sourceKey: z.string().trim().min(1).max(100).optional(),
  action: z.enum(['approve', 'reject', 'unmatched']),
  reason: z.string().trim().max(1000).optional(),
}).refine((v) => (v.ids ? 1 : 0) + (v.placeId ? 1 : 0) === 1, {
  message: 'Назовите либо выписки, либо место',
  path: ['ids'],
}).refine((v) => !v.sourceKey || Boolean(v.placeId), {
  message: 'Источник называется только вместе с местом',
  path: ['sourceKey'],
}).refine((v) => v.action !== 'reject' || (v.reason?.length ?? 0) > 0, {
  message: 'Чтобы отклонить, напишите причину',
  path: ['reason'],
});

const NEXT_STATUS = { approve: 'approved', reject: 'rejected', unmatched: 'unmatched' } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Refused extends Error {
  constructor(readonly problems: Array<{ id: string; reason: string }>) { super('refused'); }
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const body: unknown = await request.json().catch(() => null);
  const parsed = Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Неверный запрос' },
      { status: 400 },
    );
  }
  const { action, reason, placeId, sourceKey } = parsed.data;
  const reviewer = UUID_RE.test(auth.userId) ? auth.userId : null;

  try {
    const changed = await transaction(async (client) => {
      const res = placeId
        ? await client.query<{ id: string; status: string; source_key: string; match_signals: unknown }>(
          `SELECT id::text, status, source_key, match_signals
             FROM place_history_attestations
            WHERE place_id = $1 AND status = 'pending'
              AND ($2::text IS NULL OR source_key = $2::text)
            ORDER BY id
            FOR UPDATE`,
          [placeId, sourceKey ?? null],
        )
        : await client.query<{ id: string; status: string; source_key: string; match_signals: unknown }>(
          `SELECT id::text, status, source_key, match_signals
             FROM place_history_attestations
            WHERE id = ANY($1::bigint[])
            FOR UPDATE`,
          [parsed.data.ids],
        );
      const ids = placeId ? res.rows.map((r) => Number(r.id)) : parsed.data.ids ?? [];
      if (ids.length === 0) throw new Refused([{ id: placeId ?? '—', reason: 'у места нет выписок, ждущих проверки' }]);
      const found = new Map(res.rows.map((r) => [r.id, r]));
      const problems: Array<{ id: string; reason: string }> = [];
      const batch = action === 'approve' ? batchBlocker(res.rows, { wholePlace: Boolean(placeId) }) : null;
      for (const id of ids.map(String)) {
        const row = found.get(id);
        if (!row) { problems.push({ id, reason: 'выписки нет' }); continue; }
        if (action === 'approve') {
          const blocker = approvalBlocker(row) ?? (batch && batchBlocker([row], { wholePlace: true }) ? batch : null);
          if (blocker) problems.push({ id, reason: blocker });
        } else if (row.status !== 'pending') {
          problems.push({ id, reason: 'выписка уже рассмотрена' });
        }
      }
      if (problems.length > 0) throw new Refused(problems);

      const upd = await client.query(
        `UPDATE place_history_attestations
            SET status = $2, reject_reason = $3, reviewed_by = $4::uuid, reviewed_at = NOW()
          WHERE id = ANY($1::bigint[]) AND status = 'pending'`,
        [ids, NEXT_STATUS[action], action === 'reject' ? reason ?? null : null, reviewer],
      );
      return upd.rowCount ?? 0;
    });
    return NextResponse.json({ success: true, action, changed });
  } catch (error) {
    if (error instanceof Refused) {
      return NextResponse.json(
        { success: false, error: 'Решение не записано: часть выписок так решить нельзя.', problems: error.problems },
        { status: 409 },
      );
    }
    console.error('[admin/history-attestations/review] решение не записано', safeMsg(error));
    return NextResponse.json({ success: false, error: 'Решение не записалось, попробуйте позже.' }, { status: 503 });
  }
}
