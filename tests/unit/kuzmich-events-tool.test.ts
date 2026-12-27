/**
 * get_events: Кузьмич и внешние агенты видят те же события, что страница
 * /events (24.12: страница была, а Кузьмич отвечал «данных нет»). Судит вызовом.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parseSport41, resetSportEventsCache } from '@/lib/calendar/sport41';
import { EVENTS_SHOWN, eventsText } from '@/lib/kuzmich/events-tool';

const row = (o: Record<string, unknown> = {}) => ({
  id: 10, title: 'Массовые катания', event_date: '2026-12-26', start_time: '11:30', end_time: '17:00', sport: 'Коньки',
  fee: 'paid', audience_svo: 0, status: 'approved', facility_name: 'Ледовая арена «Вулкан»', other_venue: '', ...o,
});
const feed = (...results: unknown[]) => ({ period: { from: '2026-12-14', to: '2027-01-31' }, results });
const NOW = new Date('2026-12-24T12:00:00Z'); // 25 декабря, 00:00 на Камчатке
const read = (...rows: unknown[]) => parseSport41(feed(...rows), '2026-12-24T11:30:00.000Z');
const ALL = [
  row({ id: 9, event_date: '2026-12-24', title: 'Вчерашний забег' }),
  row(),
  row({ id: 11, title: 'Лыжные гонки', sport: 'Лыжные гонки', fee: 'free', facility_name: 'Лыжная база «Лесная»', event_date: '2026-12-27' }),
  row({ id: 12, title: 'Кубок по волейболу', sport: 'Волейбол', fee: 'donation', facility_name: null, event_date: '2027-01-05' }),
];
const ask = (args: Parameters<typeof eventsText>[1], rows: unknown[] = ALL) => eventsText(read(...rows), args, NOW);

describe('что отвечает get_events', () => {
  it('выходные: оба дня, время, площадка, условия и ссылка; другие дни и прошедшее не попадают', () => {
    const t = ask({ date_from: '2026-12-26', date_to: '2026-12-27' });
    expect(t).toContain('11:30–17:00 — Массовые катания (Коньки); Ледовая арена «Вулкан»; платно; https://sport41.ru/events?day=2026-12-26#event-10');
    expect(t).toContain('Лыжные гонки');
    expect(t).not.toMatch(/волейбол|Вчерашний/i);
    expect(t).toContain('https://vedarai.ru/events');
    expect(t).toContain('концертов, выставок и ярмарок в нём нет');
  });

  it('один день — только он; без дат — всё предстоящее', () => {
    expect(ask({ date_from: '2026-12-27' })).not.toContain('Массовые катания');
    const all = ask({});
    expect(all).toContain('Кубок по волейболу');
    expect(all).not.toContain('Вчерашний');
    expect(all).toContain('условия участия источник не назвал');
    expect(all).toContain('место источник не назвал');
  });

  it('слово запроса в любом падеже; не нашлось — так и сказано, и названы другие события', () => {
    for (const query of ['лыжи', 'на лыжах', 'база Лесная']) {
      expect(ask({ query }), query).toContain('Лыжные гонки');
      expect(ask({ query }), query).not.toContain('Массовые катания');
    }
    const none = ask({ query: 'хоккей', date_from: '2026-12-26' });
    expect(none).toContain('По словам «хоккей»');
    expect(none).toContain('Массовые катания');
  });

  it('только бесплатные; платное за бесплатное не выдаётся', () => {
    expect(ask({ free: 'true' })).toContain('Лыжные гонки');
    expect(ask({ free: 'true' })).not.toContain('Массовые катания');
    const mixed = ask({ free: 'true' }, [...ALL, row({ id: 13, title: 'Фестиваль спорта', fee: 'mixed' })]);
    expect(mixed).not.toContain('Фестиваль спорта');
    expect(mixed).toContain('частью платное: 1');
    expect(ask({ free: 'true', query: 'лыжи' }, [...ALL, row({ id: 13, title: 'Фестиваль спорта', fee: 'mixed' })])).not.toContain('частью платное');
    expect(ask({ free: 'true', date_from: '2026-12-26' })).toMatch(/Бесплатных событий .* нет; всего событий на эти дни — 1/);
  });

  it('три разных «нет»: источник не прочитан, дни позже списка, в списке пусто', () => {
    const failed = eventsText({ kind: 'failed', reason: 'sport41.ru ответил HTTP 503' }, {}, NOW);
    expect(failed).toContain('Это не значит, что событий нет');
    expect(failed).not.toContain('В этом списке');
    const later = ask({ date_from: '2027-03-01' });
    expect(later).toContain('пока неизвестно');
    expect(later).not.toContain('событий нет');
    const partly = ask({ date_from: '2027-01-30', date_to: '2027-02-05' });
    expect(partly).toMatch(/по [^.]*31 января 2027[^.]*\. событий нет/);
    expect(partly).toContain('о более поздних днях данных пока нет');
    // Без дат: в списке пусто — «нет» только до последнего дня списка.
    const open = ask({}, [ALL[0]]);
    expect(open).toMatch(/по [^.]*31 января 2027[^.]*\. событий нет/);
    expect(open).toContain('о более поздних днях данных пока нет');
    const empty = ask({ date_from: '2026-12-28' });
    expect(empty).toContain('событий нет');
    expect(empty).not.toContain('о более поздних днях');
  });

  it('старый снимок назван старым', () => {
    const r = read(...ALL);
    if (r.kind !== 'ok') throw new Error(r.reason);
    expect(eventsText({ ...r, stale: true }, {}, NOW)).toContain('мог устареть');
  });

  it('непонятная, прошедшая и перевёрнутая дата — просьба, а не список', () => {
    for (const date_from of ['на выходных', '2026-02-31']) expect(ask({ date_from }), date_from).toMatch(/не разобрал.*2026-12-25/);
    expect(ask({ date_from: '2026-12-01', date_to: '2026-12-02' })).toContain('уже прошли');
    expect(ask({ date_from: '2026-12-27', date_to: '2026-12-26' })).toContain('раньше начала');
  });

  it('длинный список обрезан вслух', () => {
    const many = Array.from({ length: EVENTS_SHOWN + 5 }, (_, i) => row({ id: 100 + i }));
    expect(ask({}, many)).toContain(`Показано ${EVENTS_SHOWN} из ${EVENTS_SHOWN + 5}`);
  });
});

describe('инструмент подключён', () => {
  beforeEach(() => { resetSportEventsCache(); });
  afterEach(() => { vi.unstubAllGlobals(); resetSportEventsCache(); });

  it('вызов по имени доходит до sport41.ru и возвращает событие', async () => {
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(feed(row({ event_date: future })))));
    vi.stubGlobal('fetch', fetchMock);
    const { executeKuzmichTool } = await import('@/lib/kuzmich/core');
    expect(await executeKuzmichTool('get_events', {})).toContain('Массовые катания');
    expect(fetchMock).toHaveBeenCalledWith('https://sport41.ru/api/events', expect.anything());
  });

  it('виден модели чата, внешнему MCP и в карточке A2A', async () => {
    const { KUZMICH_TOOLS } = await import('@/lib/kuzmich/tool-schemas');
    const { PUBLIC_MCP_TOOL_NAMES } = await import('@/lib/mcp/public-tools');
    const { skillToolNames } = await import('@/lib/a2a/agent-card');
    expect(KUZMICH_TOOLS.map((t) => t.function.name)).toContain('get_events');
    expect(PUBLIC_MCP_TOOL_NAMES.has('get_events')).toBe(true);
    expect(skillToolNames()).toContain('get_events');
  });
});
