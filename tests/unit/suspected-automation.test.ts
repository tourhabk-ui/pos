/**
 * Пометка автоматики в журнале (#4714): слова причины и состав колонок. Само правило —
 * кого метит серия и проверочный 404, а кто остаётся в «Людях», — судит настоящая база:
 * tests/integration/visit-journal-sql.pg.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { suspectReasonText, visitLogSql, EXPORT_SQL } from '@/lib/analytics/suspected-bot';
import { HEADERS } from '@/app/api/admin/analytics/visits-export/route';

describe('подпись причины', () => {
  it('подпись причины есть только для известных меток', () => {
    expect(suspectReasonText('series')).toBe('серия повторов одной страницы с того же адреса');
    expect(suspectReasonText('probe+series', true)).toBe('проверка · серия');
    expect(suspectReasonText(null)).toBeNull();
    expect(suspectReasonText('unknown')).toBeNull();
  });
});

describe('журнал и выгрузка не меняют состав и не теряют параметр вкладки', () => {
  it('CSV держит прежние колонки, без хэша и без причины в файле', () => {
    expect(Object.keys(HEADERS)).toEqual([
      'time_utc', 'time_kamchatka', 'path', 'is_not_found', 'is_bot', 'anomaly_bot', 'is_self',
      'client_beacon', 'ua_family', 'device', 'referrer_host', 'from_path', 'dwell_ms', 'session_id',
      'utm_source', 'utm_medium', 'utm_campaign', 'target_step', 'visit_target', 'suspected_bot',
      'offline_sos',
    ]);
    const select = EXPORT_SQL.slice(EXPORT_SQL.lastIndexOf('SELECT'));
    expect(select).not.toMatch(/ip_hash|visitor_hash|user_agent|\breferrer\b(?!_host)/);
    expect(select).not.toContain('suspected_reason');
  });

  it('вкладка журнала отдаёт причину, session_id с именем таблицы и четвёртый параметр', () => {
    const sql = visitLogSql('people', false, false, true);
    expect(sql).toContain('j.session_id');
    expect(sql).toContain('j.suspected_reason');
    expect(sql).toContain('$4::text[]');
    const tail = sql.slice(sql.lastIndexOf('SELECT'));
    expect(tail).not.toMatch(/\bip_hash\b|\bvisitor_hash\b|\buser_agent\b/);
  });
});
