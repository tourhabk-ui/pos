/**
 * tests/unit/mcp-operator-link-flight-scope.test.ts
 *
 * Две безопасные правки публичного MCP (разбор A/B Гло, 12.12):
 *  1. get_tour_details называет страницу оператора (operatorPagePath), и только
 *     её: ни телефона, ни почты, ни мессенджеров, ни admin_name ни в запросе,
 *     ни в ответе. Нет slug или карточка закрыта — строки нет.
 *  2. get_flight_board получил необязательный scope: «disrupted» (по умолчанию,
 *     поведение прежнее) и «all» (ближайшие вылеты и прилёты, список ограничен,
 *     сводка задержек, METAR и источник на месте). С номером рейса scope не нужен.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const poolQueryMock = vi.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>>();
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (sql: string, params?: unknown[]) => poolQueryMock(sql, params) },
  transaction: vi.fn(),
}));

import { getTourDetails } from '@/lib/kuzmich/core';
import { flightBoardText, readBoardScope, ALL_BOARD_PER_DIRECTION, ALL_BOARD_DISRUPTED_SHOWN } from '@/lib/kuzmich/flight-tool';
import { KUZMICH_TOOLS, validateToolArgs } from '@/lib/kuzmich/tool-schemas';
import { PUBLIC_MCP_TOOLS } from '@/lib/mcp/public-tools';
import { PKC_BOARD_URL, type BoardFlight, type PkcBoard } from '@/lib/flights/pkc-board';

beforeEach(() => poolQueryMock.mockReset());

const CONTACT_RE = /(\+7|8)[\s(-]*\d{3}|@[a-z0-9_.-]+\.[a-z]{2,}|t\.me\/|wa\.me\/|whatsapp|telegram|admin_name/i;

describe('get_tour_details: страница оператора вместо контактов', () => {
  const TOUR = {
    id: 27, title: 'Сплав по реке Быстрая', slug: 'splav-bystraya', base_price: 13000, price_unit: 'per_person',
    short_description: null, description: 'коротко', meeting_point: null,
    included: null, not_included: null, what_to_bring: null, cancellation_policy: null,
    location_name: null, activity_type: 'rafting', program: null, safety_notes: null,
    pickup_type: null, pickup_details: null, operator_name: 'Местечко Камчатка',
  };

  async function details(extra: Record<string, unknown>): Promise<{ out: string; detailSql: string }> {
    poolQueryMock.mockImplementation(async (sql: string) =>
      /LIMIT 1/.test(sql) ? { rows: [{ id: 27, title: TOUR.title, base_price: 13000, price_unit: 'per_person' }] } : { rows: [{ ...TOUR, ...extra }] });
    const out = await getTourDetails('сплав');
    const detailSql = poolQueryMock.mock.calls.map((c) => c[0]).find((q) => q.includes('meeting_point')) ?? '';
    return { out, detailSql };
  }

  it('slug и открытая карточка — строка со ссылкой /operators/<slug>', async () => {
    const { out } = await details({ operator_slug: 'mestechko-kam', operator_public: true });
    expect(out).toMatch(/Контакты оператора — на его странице: https?:\/\/[^\s/]+\/operators\/mestechko-kam(\n|$)/);
  });

  it('нет slug, карточка закрыта или флаг не записан — строки нет (ссылка на 404 хуже отсутствия)', async () => {
    for (const extra of [
      { operator_slug: null, operator_public: true },
      { operator_slug: 'mestechko-kam', operator_public: false },
      { operator_slug: 'mestechko-kam', operator_public: null },
      {},
    ]) {
      const { out } = await details(extra);
      expect(out).not.toContain('Контакты оператора');
      expect(out).not.toContain('/operators/');
    }
  });

  it('запрос не берёт контакты партнёра, ответ их не несёт', async () => {
    const { out, detailSql } = await details({
      operator_slug: 'mestechko-kam', operator_public: true,
      // Даже если бы строка пришла из базы с лишними полями — в ответ они не идут.
      phone: '+7 914 000-00-00', email: 'a@b.ru', telegram: '@x', whatsapp: '79140000000', admin_name: 'Иван',
    });
    expect(detailSql).not.toMatch(/\bp\.(phone|email|telegram|whatsapp|admin_name|contact)/i);
    expect(detailSql).not.toMatch(/admin_name/);
    expect(out).not.toMatch(CONTACT_RE);
    expect(out).not.toContain('Иван');
  });
});

describe('get_flight_board: scope', () => {
  const NOW = new Date('2026-12-12T00:00:00Z'); // 12:00 по Камчатке
  const iso = (hoursFromNow: number) => new Date(NOW.getTime() + hoursFromNow * 3_600_000).toISOString();
  const flight = (n: number, h: number, o: Partial<BoardFlight> = {}): BoardFlight => ({
    direction: 'dep', flight: `HZ-${1000 + n}`, airline: 'Аврора', city: 'Москва', cityCode: 'SVO',
    status: null, statusKind: 'other', scheduledAt: iso(h), expectedAt: null, lateMinutes: null, note: null, ...o,
  });
  const board = (dep: BoardFlight[], arr: BoardFlight[] = []): PkcBoard => ({
    departures: { kind: 'ok', flights: dep }, arrivals: { kind: 'ok', flights: arr }, fetchedAt: NOW.toISOString(),
  });
  const lines = (t: string) => t.split('\n');

  it('readBoardScope: «all» без учёта регистра и пробелов, всё прочее — disrupted', () => {
    expect(readBoardScope('all')).toBe('all');
    expect(readBoardScope(' ALL ')).toBe('all');
    expect(readBoardScope(undefined)).toBe('disrupted');
    expect(readBoardScope('disrupted')).toBe('disrupted');
    expect(readBoardScope('everything')).toBe('disrupted');
  });

  it('по умолчанию ответ прежний: только сбои, без списка ближайших рейсов', () => {
    const b = board([flight(1, 1), flight(2, 2, { status: 'Задержан', statusKind: 'delayed' })]);
    const base = flightBoardText(b, {});
    expect(flightBoardText(b, { scope: 'disrupted' })).toBe(base);
    expect(flightBoardText(b, { scope: 'мусор' })).toBe(base);
    expect(base).toContain('Задержки и отмены:');
    expect(base).toContain('HZ-1002');
    expect(base).not.toContain('HZ-1001');
    expect(base).not.toContain('Вылеты');
  });

  it('scope «all»: сводка сбоев, вылеты и прилёты по времени, источник и время снимка на месте', () => {
    const b = board(
      [flight(2, 3), flight(1, 1, { status: 'Отменен', statusKind: 'cancelled' })],
      [flight(3, 2, { direction: 'arr', city: 'Новосибирск', cityCode: 'OVB' })],
    );
    const t = flightBoardText(b, { scope: 'all' });
    expect(t).toContain(PKC_BOARD_URL);
    expect(t).toContain('снято в 12:00 по Камчатке');
    expect(t).toContain('Задержки и отмены (1 из 3 рейсов на табло):');
    expect(t).toContain('Вылеты (ближайшие 2):');
    expect(t).toContain('Прилёты (ближайшие 1):');
    expect(t.indexOf('HZ-1001 (') ).toBeLessThan(t.indexOf('HZ-1002 ('));
    expect(t).toContain('прилёт из Новосибирск');
    expect(t).toContain('Причину задержки табло не называет.');
  });

  it('scope «all» ограничен: не больше N рейсов в направлении, остальное — числом и ссылкой на табло', () => {
    const many = Array.from({ length: 60 }, (_, i) => flight(i, 1 + i * 0.1));
    const t = flightBoardText(board(many), { scope: 'all' });
    const listed = lines(t).filter((l) => /^- HZ-/.test(l));
    expect(listed.length).toBe(ALL_BOARD_PER_DIRECTION);
    expect(t).toContain(`Вылеты (ближайшие ${ALL_BOARD_PER_DIRECTION} из 60):`);
    expect(t).toContain(`…и ещё ${60 - ALL_BOARD_PER_DIRECTION} — полное табло: ${PKC_BOARD_URL}`);
    expect(t.length).toBeLessThan(8000);
  });

  it('scope «all»: список сбоев тоже ограничен, остальные — числом', () => {
    const bad = Array.from({ length: 40 }, (_, i) => flight(i, 1 + i * 0.1, { status: 'Задержан', statusKind: 'delayed' }));
    const t = flightBoardText(board(bad), { scope: 'all' });
    expect(t).toContain(`…и ещё ${40 - ALL_BOARD_DISRUPTED_SHOWN}: полное табло ${PKC_BOARD_URL}`);
    expect(t.length).toBeLessThan(12000);
  });

  it('scope «all»: давно ушедшие рейсы (старше 2 часов) в список не идут', () => {
    const t = flightBoardText(board([flight(1, -10), flight(2, -1), flight(3, 1)]), { scope: 'all' });
    expect(t).not.toContain('HZ-1001 (');
    expect(t).toContain('HZ-1002 (');
    expect(t).toContain('HZ-1003 (');
  });

  it('с номером рейса scope не нужен: ответ тот же, что без него', () => {
    const b = board([flight(1, 1), flight(2, 2)]);
    expect(flightBoardText(b, { flight: 'HZ 1002', scope: 'all' })).toBe(flightBoardText(b, { flight: 'HZ 1002' }));
  });

  it('пустое и непрочитанное табло честны и со scope «all»', () => {
    const empty = flightBoardText(board([], []), { scope: 'all' });
    expect(empty).toContain('Данных о рейсах нет');
    const failed: PkcBoard = {
      departures: { kind: 'failed', reason: 'HTTP 503' }, arrivals: { kind: 'failed', reason: 'HTTP 503' }, fetchedAt: NOW.toISOString(),
    };
    expect(flightBoardText(failed, { scope: 'all' })).toContain('Это не значит, что задержек нет');
  });

  it('одна сторона не прочиталась — об этом сказано, вторая идёт списком', () => {
    const b: PkcBoard = { departures: { kind: 'ok', flights: [flight(1, 1)] }, arrivals: { kind: 'failed', reason: 'HTTP 503' }, fetchedAt: NOW.toISOString() };
    const t = flightBoardText(b, { scope: 'all' });
    expect(t).toContain('Табло прилёта не прочиталось: HTTP 503.');
    expect(t).toContain('Вылеты (ближайшие 1):');
    expect(t).not.toContain('Прилёты (');
  });

  it('схема: scope необязателен, принимает disrupted/all, есть и в русском, и в английском слое', () => {
    const def = KUZMICH_TOOLS.find((t) => t.function.name === 'get_flight_board');
    const props = (def?.function.parameters as { properties: Record<string, { enum?: string[] }>; required: string[] });
    expect(props.properties.scope.enum).toEqual(['disrupted', 'all']);
    expect(props.required).toEqual([]);
    expect(validateToolArgs('get_flight_board', {}).ok).toBe(true);
    expect(validateToolArgs('get_flight_board', { scope: 'all' }).ok).toBe(true);
    const pub = PUBLIC_MCP_TOOLS.find((t) => t.name === 'get_flight_board');
    const scope = (pub?.inputSchema as { properties: Record<string, { description?: string; enum?: string[] }> }).properties.scope;
    expect(scope.enum).toEqual(['disrupted', 'all']);
    expect(scope.description).toMatch(/default/);
    expect(scope.description).not.toMatch(/[А-Яа-яЁё]/);
  });
});
