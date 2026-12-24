import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { requireAdmin } from '@/lib/auth/middleware';
import { AUTO_CONTACTED_TEXT } from '@/lib/partners/outreach-queue';

export const dynamic = 'force-dynamic';

const STATUSES = ['found', 'contacted', 'replied', 'registered', 'declined'] as const;

/**
 * GET /api/admin/outreach — архив старой очереди «Аутрич», только чтение.
 *
 * Очередь наполнял автомат, снятый 23.12 (#4476). Записи не правятся и не
 * удаляются: это след того, что было. Менять статус здесь нельзя — новые
 * компании ведутся в partner_prospects. `auto_contacted` — сколько записей
 * автомат пометил «contacted», хотя компании никто не писал: сообщение ушло
 * только администратору.
 */
export async function GET(request: NextRequest) {
  const userOrResponse = await requireAdmin(request);
  if (userOrResponse instanceof NextResponse) return userOrResponse;

  const { searchParams } = new URL(request.url);
  const asked = searchParams.get('status');
  const status = STATUSES.find((s) => s === asked) ?? null;
  const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '50', 10) || 50, 1), 200);
  const offset = Math.max(parseInt(searchParams.get('offset') || '0', 10) || 0, 0);

  try {
    const [rows, counts] = await Promise.all([
      pool.query(
        `SELECT id, company_name, contact_name, email, phone, website,
                source, source_url, status, outreach_text, notes,
                contacted_at, created_at, updated_at,
                (status = 'contacted' AND outreach_text = $4::text) AS auto_contacted
           FROM outreach_queue
          WHERE ($3::text IS NULL OR status = $3::text)
          ORDER BY created_at DESC
          LIMIT $1 OFFSET $2`,
        [limit, offset, status, AUTO_CONTACTED_TEXT],
      ),
      pool.query<{ total: number; auto_contacted: number }>(
        `SELECT COUNT(*) FILTER (WHERE $1::text IS NULL OR status = $1::text)::int AS total,
                COUNT(*) FILTER (WHERE status = 'contacted' AND outreach_text = $2::text)::int AS auto_contacted
           FROM outreach_queue`,
        [status, AUTO_CONTACTED_TEXT],
      ),
    ]);
    return NextResponse.json({
      success: true,
      data: {
        rows: rows.rows,
        total: counts.rows[0].total,
        auto_contacted: counts.rows[0].auto_contacted,
        offset,
        limit,
      },
    });
  } catch (err) {
    const e = err as { message?: string; code?: string };
    console.error('[admin/outreach] архив не прочитан:', e?.message ?? 'неизвестная ошибка', `SQLSTATE=${e?.code ?? 'нет'}`);
    return NextResponse.json({ success: false, error: 'Архив не загрузился' }, { status: 500 });
  }
}
