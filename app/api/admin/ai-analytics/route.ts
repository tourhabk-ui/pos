/**
 * GET /api/admin/ai-analytics
 * Аналитика Кузьмича по каналам (lib/analytics/kuzmich-channels), память
 * пользователей и источники перехода.
 *
 * Каждый источник читается отдельно: отказ одного не гасит страницу, но и
 * нулём не становится — в ответе null, а имя источника в `failed`.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { pool } from '@/lib/db-pool';
import {
  A2A_CHANNEL_SQL, CHANNEL_TREND_SQL, MESSENGER_CHANNELS_SQL, WEB_CHANNELS_SQL, buildChannels, type TrendRow,
} from '@/lib/analytics/kuzmich-channels';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  const failed: string[] = [];
  const read = async <T extends object>(label: string, sql: string): Promise<T[] | null> => {
    try {
      return (await pool.query<T>(sql)).rows;
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      console.error('[ai-analytics] источник не прочитан:', label, 'SQLSTATE', typeof code === 'string' ? code : 'нет');
      failed.push(label);
      return null;
    }
  };

  type Row = NonNullable<Parameters<typeof buildChannels>[0]>[number];
  type A2aRow = NonNullable<Parameters<typeof buildChannels>[2]>[number];
  const [messengers, web, a2a, trend, memory, topActivities, utmSources] = await Promise.all([
    read<Row>('Telegram, MAX и WhatsApp', MESSENGER_CHANNELS_SQL),
    read<Row>('Сайт и виджеты', WEB_CHANNELS_SQL),
    read<A2aRow>('ИИ-агенты', A2A_CHANNEL_SQL),
    read<TrendRow>('Сообщения по дням', CHANNEL_TREND_SQL),
    read<{ total: number; with_notes: number; avg_sessions: number }>('Память', `
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE ai_notes IS NOT NULL AND ai_notes <> '')::int AS with_notes,
             COALESCE(ROUND(AVG(sessions_count), 1), 0)::float AS avg_sessions
        FROM user_ai_memory`),
    read<{ activity: string; cnt: number }>('Интересы', `
      SELECT UNNEST(preferred_activities) AS activity, COUNT(*)::int AS cnt
        FROM user_ai_memory
       WHERE preferred_activities IS NOT NULL
       GROUP BY activity ORDER BY cnt DESC, activity LIMIT 8`),
    read<{ source: string; cnt: number }>('Источники', `
      SELECT utm_source AS source, COUNT(*)::int AS cnt
        FROM chat_sessions
       WHERE created_at >= NOW() - INTERVAL '30 days' AND utm_source IS NOT NULL
       GROUP BY utm_source ORDER BY cnt DESC, source LIMIT 8`),
  ]);

  const m = memory?.[0];
  return NextResponse.json({
    channels: buildChannels(messengers, web, a2a),
    trend,
    memory: m ? { totalWithMemory: m.total, withNotes: m.with_notes, avgSessions: m.avg_sessions } : null,
    topActivities,
    utmSources,
    failed,
  });
}
