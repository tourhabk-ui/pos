/**
 * Пометка автоматики в журнале (#4714): серия одной страницы и проверочный 404
 * метит, живой гость остаётся в «Людях». Данные выдуманные.
 */
import { describe, it, expect } from 'vitest';
import {
  LONG_READ_MS,
  SUSPECTED_MIN_REPEATS,
  isProbeNotFoundPath,
  isHumanReferrer,
  isHumanUtmSource,
  markVisitRows,
  suspectReasonText,
  visitLogSql,
  EXPORT_SQL,
  type VisitMarkInput,
} from '@/lib/analytics/suspected-bot';
import { HEADERS } from '@/app/api/admin/analytics/visits-export/route';

function row(over: Partial<VisitMarkInput> & Pick<VisitMarkInput, 'id' | 'path'>): VisitMarkInput {
  return {
    is_bot: false,
    is_self: false,
    client_beacon: true,
    referrer: null,
    from_path: null,
    dwell_ms: null,
    session_id: over.id,
    ip_hash: 'addr-a',
    is_not_found: false,
    utm_source: null,
    ...over,
  };
}

function reasonsOf(rows: VisitMarkInput[], id: string): string[] {
  const i = rows.findIndex((r) => r.id === id);
  return markVisitRows(rows)[i]?.reasons ?? [];
}

describe('проверочный адрес', () => {
  it('узнаёт шаблон, лишний знак и известный проверочный путь', () => {
    expect(isProbeNotFoundPath('/.well-known/agent-card.jsonX')).toBe(true);
    expect(isProbeNotFoundPath('/mcp)')).toBe(true);
    expect(isProbeNotFoundPath('/:path')).toBe(true);
    expect(isProbeNotFoundPath('/trip/${token}')).toBe(true);
    expect(isProbeNotFoundPath('/a2a')).toBe(true);
    expect(isProbeNotFoundPath('/sitemaps.xml')).toBe(true);
  });

  it('обычный отсутствующий слаг проверочным адресом не считает', () => {
    expect(isProbeNotFoundPath('/places/no-such-place')).toBe(false);
    expect(isProbeNotFoundPath('/routes/old-slug')).toBe(false);
    expect(isProbeNotFoundPath('/catalog/tours/missing')).toBe(false);
    expect(isProbeNotFoundPath('/')).toBe(false);
  });
});

describe('пометка на синтетических строках', () => {
  it('серия одной страницы с записанным временем помечается, два повтора — нет', () => {
    const series = [1, 2, 3].map((n) => row({
      id: `s${n}`,
      path: '/synthetic/place-a',
      dwell_ms: 8000,
      from_path: '/synthetic/catalog',
    }));
    for (const id of ['s1', 's2', 's3']) {
      expect(reasonsOf(series, id)).toEqual(['series']);
    }
    const twice = series.slice(0, 2);
    expect(reasonsOf(twice, 's1')).toEqual([]);
    expect(SUSPECTED_MIN_REPEATS).toBe(3);
  });

  it('проверочный 404 помечается, обычный 404 живого гостя — нет', () => {
    const probe = row({ id: 'p', path: '/.well-known/probe-extra', is_not_found: true, ip_hash: null });
    expect(markVisitRows([probe])[0]).toEqual({ suspected: true, reasons: ['probe'] });
    const human404 = row({ id: 'h', path: '/places/no-such-place', is_not_found: true });
    expect(markVisitRows([human404])[0]?.suspected).toBe(false);
    const route404 = row({ id: 'r', path: '/routes/old-slug', is_not_found: true });
    expect(markVisitRows([route404])[0]?.suspected).toBe(false);
  });

  it('одиночный заход из поиска, визит из нескольких страниц и долгое чтение остаются людьми', () => {
    const fromSearch = row({
      id: 'search',
      path: '/synthetic/place-a',
      referrer: 'https://yandex.ru/search?text=kamchatka',
      dwell_ms: 4000,
    });
    expect(isHumanReferrer(fromSearch.referrer)).toBe(true);
    expect(markVisitRows([fromSearch])[0]?.suspected).toBe(false);

    const multi = [
      row({ id: 'm1', path: '/synthetic/place-a', session_id: 'visit-m' }),
      row({ id: 'm2', path: '/synthetic/tour-b', session_id: 'visit-m', from_path: '/synthetic/place-a' }),
    ];
    expect(markVisitRows(multi).every((m) => !m.suspected)).toBe(true);

    const longRead = [1, 2, 3].map((n) => row({
      id: `l${n}`,
      path: '/synthetic/place-a',
      dwell_ms: LONG_READ_MS,
      ip_hash: 'addr-long',
    }));
    expect(markVisitRows(longRead).every((m) => !m.suspected)).toBe(true);
  });

  it('одиночный короткий заход на главную сам по себе автоматикой не считается', () => {
    const home = row({ id: 'home', path: '/', dwell_ms: 6000, ip_hash: 'addr-home' });
    expect(markVisitRows([home])[0]?.suspected).toBe(false);
  });

  it('переход из Дзена или ChatGPT по метке снимает серию', () => {
    expect(isHumanUtmSource('dzen')).toBe(true);
    expect(isHumanUtmSource('chatgpt.com')).toBe(true);
    expect(isHumanUtmSource('probe')).toBe(false);
    const series = [1, 2, 3].map((n) => row({
      id: `d${n}`,
      path: '/synthetic/place-a',
      dwell_ms: 5000,
      utm_source: 'dzen',
      ip_hash: 'addr-dzen',
    }));
    expect(markVisitRows(series).every((m) => !m.suspected)).toBe(true);
  });

  it('проверочный 404 после перехода из поиска остаётся человеком', () => {
    const rowSearch = row({
      id: 'ps',
      path: '/mcp)',
      is_not_found: true,
      referrer: 'https://www.google.com/search?q=vedar',
    });
    expect(markVisitRows([rowSearch])[0]?.suspected).toBe(false);
  });

  it('свой заход и бот пометку автоматики не получают', () => {
    const selfProbe = row({ id: 'self', path: '/a2a', is_not_found: true, is_self: true });
    const botProbe = row({ id: 'bot', path: '/sitemaps.xml', is_not_found: true, is_bot: true, client_beacon: false });
    expect(markVisitRows([selfProbe, botProbe]).every((m) => !m.suspected)).toBe(true);
  });

  it('подпись причины есть только для известных меток', () => {
    expect(suspectReasonText('series')).toBe('серия повторов одной страницы с того же адреса');
    expect(suspectReasonText('probe+series', true)).toBe('проверка 404 · серия');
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
