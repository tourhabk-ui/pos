// @vitest-environment node
/**
 * Добивка лидов не отдаёт заявку на машину и на прокат чужому партнёру
 * (#2447; прокат — 23.10) — вызовом обработчика, а не чтением SQL.
 *
 * Заявка на машину (`request_charter`, форма на /transfers/[slug]) адресована
 * перевозчику, и согласие человека — на «передачу перевозчику». До 13.10 крон
 * через 2 часа без ответа отдавал её туроператору: по интересам или любому с
 * мессенджером. Держится двумя замками: выборка её не берёт (SQL проверен на
 * настоящем PostgreSQL), а цикл пропускает, даже если выборку поправят, —
 * этот второй замок и проверяется здесь: подменённый пул отдаёт заявку на
 * машину, и ни компании, ни менеджеру по ней не уходит ничего.
 *
 * Адресованную заявку на тур не берёт уже сам отбор (`operator_id IS NULL`,
 * решение владельца 13.10 «да, только без адресата») — его судит
 * tests/integration/leads-followup.pg.test.ts на настоящем PostgreSQL; лид без
 * адресата по-прежнему уходит следующему оператору.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
// Рассылка очереди выключена до подсчёта накопленных заявок (lib/leads/followup-switch);
// здесь судится работа включённой очереди. Выключенную держит tests/unit/leads-followup-switch.test.ts.
vi.mock('@/lib/leads/followup-switch', () => ({ LEADS_FOLLOWUP_SENDS: true }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
/** Менеджеру Ведара — с именем и телефоном. */
const alertMock = vi.fn();
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (...a: unknown[]) => alertMock(...a) }));
/** Компании — без имени и телефона (11.12). */
const noticeMock = vi.fn();
vi.mock('@/lib/partners/notice', () => ({ sendPartnerNotice: (...a: unknown[]) => noticeMock(...a) }));
vi.mock('@/lib/crm/events', () => ({ recordSourceEventQuietly: vi.fn(), statusChangeTitle: () => 'смена статуса' }));
vi.mock('@/lib/config', () => ({ getPublicBaseUrl: () => 'https://vedarai.ru' }));
// Аренда окна и отметка прогона (П1, 11.12) — не предмет этого теста: окно «наше», отметка в никуда.
vi.mock('@/lib/agents/cron-lease', () => ({ claimCronWindow: async () => 'claimed', shouldRun: () => true, leaseSkipBody: () => ({ skipped: 'lease_held' }) }));
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: vi.fn() }));

import { GET } from '@/app/api/cron/leads-followup/route';
import { recordSourceEventQuietly } from '@/lib/crm/events';
import { PD_CONSENT_CARRIER_VERSION, PD_CONSENT_RENTAL_VERSION } from '@/lib/legal/pd-consent';
import { addressedToPartnerOnly, FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_PARAMS, TAKE_LEAD_INTO_WORK_SQL } from '@/lib/leads/followup-scope';

const CHARTER = { id: 'l-charter', name: 'Иван Машинов', phone: '+79990000001', source_data: { kind: 'charter', carrier_slug: 'shatun' }, pd_consent_version: PD_CONSENT_CARRIER_VERSION };
const CONSENT_ONLY = { id: 'l-consent', name: 'Пётр Согласов', phone: '+79990000002', source_data: {}, pd_consent_version: PD_CONSENT_CARRIER_VERSION };
// Заявка на прокат автомобиля (23.10): адресат — прокатчик, согласие «прокату автомобилей».
const RENTAL = { id: 'l-rental', name: 'Олег Арендов', phone: '+79990000004', source_data: { kind: 'car_rental', company_slug: 'laguna' }, pd_consent_version: PD_CONSENT_RENTAL_VERSION };
const RENTAL_CONSENT_ONLY = { id: 'l-rental-consent', name: 'Зоя Прокатова', phone: '+79990000005', source_data: {}, pd_consent_version: PD_CONSENT_RENTAL_VERSION };
const TRIP_PART = { id: 'l-trip', name: 'Вера Поездкина', phone: '+79990000006', source_data: { source: 'mcp', kind: 'trip_manager', trip_id: 'TRIP-abc123', trip_parts: ['transfer'] }, pd_consent_version: '2026-10-08' };
const PLAIN = { id: 'l-plain', name: 'Анна Обычная', phone: '+79990000003', source_data: { interests: ['volcano'] }, pd_consent_version: '2026-09-01' };
// Большая группа, от которой отказался адресат: крон сначала делает её ничейной, потом передаёт следующему.
const GROUP = { id: 'l-group', name: 'Глеб Группов', phone: '+79990000007', source_data: { interests: ['volcano'], group_over_seats: true }, pd_consent_version: '2026-09-01', addressee_slug: 'first-op' };
const OPERATOR = { id: '7f3b2c1a-0000-4000-8000-000000000001', name: 'Туроператор', slug: 'tour-op', telegram_chat_id: null, user_telegram_id: null, max_chat_id: '555' };

let leadsParams: unknown[] | undefined;
/** Заявки, которые клиент отменил между выборкой и передачей. */
const cancelledMeanwhile = new Set<string>();
/** Что отдаёт выборка крона; по умолчанию — набор первого теста. */
let selected: unknown[] = [];
/** Заявки, которые клиент отменил между повторной сверкой и записью «ничейная». */
const cancelledAtFree = new Set<string>();
/** Операторов для передачи нет — заявка уходит менеджеру. */
let noOperators = false;
/** Заявки, которые клиент отменил между сверкой и записью эскалации. */
const cancelledAtEscalation = new Set<string>();
const savedSecret = process.env.CRON_SECRET;

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
  // Полдень по Камчатке: ночью (22:00–08:00) очередь никому не пишет.
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-11T00:00:00Z'));
  leadsParams = undefined;
  cancelledMeanwhile.clear();
  cancelledAtFree.clear();
  cancelledAtEscalation.clear();
  noOperators = false;
  vi.mocked(recordSourceEventQuietly).mockClear();
  selected = [CHARTER, CONSENT_ONLY, RENTAL, RENTAL_CONSENT_ONLY, TRIP_PART, PLAIN];
  alertMock.mockReset();
  alertMock.mockResolvedValue({ delivered: true, channel: 'max' });
  noticeMock.mockReset();
  noticeMock.mockResolvedValue('max');
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql === FOLLOWUP_LEADS_SQL) {
      leadsParams = params;
      // Пул «пропустил» заявки на машину и на прокат — проверяется второй замок, в цикле.
      return { rows: selected };
    }
    // Взятие в работу перед передачей: отменённую клиентом за время прогона заявку
    // взять не выходит (1427), как и ту, которую ведёт другой прогон.
    // Строка взятия несёт `source_data` заявки — прогон дальше читает его, а не снимок отбора.
    if (sql === TAKE_LEAD_INTO_WORK_SQL) {
      return { rows: cancelledMeanwhile.has(String(params?.[0])) ? [] : [{ source_data: (selected as Array<{ id: string; source_data: unknown }>).find((l) => l.id === params?.[0])?.source_data ?? null }] };
    }
    // Запись «заявка ничейная»: условие на статус — отмену клиента она не затирает (1427).
    if (/UPDATE leads SET operator_id = NULL, status = 'new'/.test(sql)) {
      return { rows: [], rowCount: cancelledAtFree.has(String(params?.[0])) ? 0 : 1 };
    }
    if (/COUNT\(\*\) AS total/.test(sql)) return { rows: [{ total: '1', with_telegram: '0', with_max: '1' }] };
    if (/FROM partners p/.test(sql)) return { rows: noOperators ? [] : [OPERATOR] };
    // Эскалация менеджеру: «связались» с условием на статус (1427).
    if (/escalated_to_admin/.test(String(params?.[0] ?? ''))) return { rows: [], rowCount: cancelledAtEscalation.has(String(params?.[1])) ? 0 : 1 };
    return { rows: [] };
  });
});
afterEach(() => {
  vi.useRealTimers();
  if (savedSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = savedSecret;
});

const call = () => GET(new NextRequest('https://vedarai.ru/api/cron/leads-followup', {
  headers: { authorization: 'Bearer test-secret' },
}));
/** Взятия заявок в работу — параметрами. */
const takes = () => queryMock.mock.calls.filter(([sql]) => sql === TAKE_LEAD_INTO_WORK_SQL).map(([, params]) => params as unknown[]);
/** Записи в заявки после взятия в работу: состояние очереди, снятие адресата, эскалация. */
const stateWrites = () => queryMock.mock.calls.filter(([sql]) => sql !== TAKE_LEAD_INTO_WORK_SQL && /UPDATE leads/.test(String(sql)));

describe('добивка лидов и заявка на машину', () => {
  it('заявка на машину и на прокат не уходит никому; обычный лид — следующему оператору', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const json = await res.json() as { processed: number };
    expect(json.processed).toBe(1);

    // Выборка спрошена с версиями согласия «перевозчику» и «прокату автомобилей» — их она и исключает.
    expect(leadsParams?.slice(0, 2)).toEqual([PD_CONSENT_CARRIER_VERSION, PD_CONSENT_RENTAL_VERSION]);
    // Потолок возраста (14 дней) и статусы без ответа человека (П1, 11.12).
    expect(leadsParams).toEqual([...FOLLOWUP_LEADS_PARAMS]);

    // Компании ушла одна заявка — обычная, и без имени и телефона (11.12).
    expect(noticeMock).toHaveBeenCalledTimes(1);
    expect(noticeMock.mock.calls[0]![0]).toMatchObject({ maxChatId: '555' });
    expect(noticeMock.mock.calls[0]![2]).toMatchObject({ url: 'https://vedarai.ru/hub/operator/leads/l-plain' });
    // Менеджеру в этом прогоне не ушло ничего.
    expect(alertMock).not.toHaveBeenCalled();
    const sent = JSON.stringify(noticeMock.mock.calls);
    expect(sent).not.toMatch(/Анна Обычная|Иван Машинов|Пётр Согласов|Олег Арендов|Зоя Прокатова|Вера Поездкина|\+7999000000[1-6]/);

    // Заявки на машину и на прокат не помечены как добитые и не эскалированы: их
    // ведёт менеджер. Очередь их и в работу не берёт.
    expect(stateWrites().map(([, params]) => (params as unknown[])[1])).toEqual(['l-plain']);
    expect(takes().map((params) => params[0])).toEqual(['l-plain']);
  });

  it('клиент отменил заявку, пока прогон шёл по списку, — её имя и телефон никому не уходят и статус не трогается (1427)', async () => {
    cancelledMeanwhile.add('l-plain');
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json() as { processed: number }).processed).toBe(0);
    expect(alertMock).not.toHaveBeenCalled();
    expect(noticeMock).not.toHaveBeenCalled();
    expect(stateWrites()).toHaveLength(0);
    // Взятие в работу спрашивает статусы, в которых заявку ещё предлагают
    // («отменена клиентом» среди них нет), — и что заявку без адресата за время
    // прогона не взяла компания (третий параметр — «адресат был»).
    expect(takes()).toEqual([['l-plain', ['new', 'ai_processing', 'ai_qualified'], false, 15]]);
    expect((takes()[0]![1] as string[])).not.toContain('cancelled');
  });

  it('большая группа после отказа адресата: «ничейной» её делает запись с условием на статус; отменил клиент в этот миг — никому не уходит (1427)', async () => {
    selected = [GROUP];
    let res = await call();
    expect((await res.json() as { processed: number }).processed).toBe(1);
    const free = queryMock.mock.calls.find(([sql]) => /UPDATE leads SET operator_id = NULL, status = 'new'/.test(String(sql)));
    expect(String(free?.[0])).toMatch(/WHERE id = \$1 AND status <> \$4/);
    expect((free?.[1] as unknown[])[0]).toBe('l-group');
    expect((free?.[1] as unknown[])[3]).toBe('cancelled');
    expect(noticeMock).toHaveBeenCalledTimes(1);
    // У заявки с адресатом взятие в работу не требует «без адресата»: его снимает
    // запись выше. Статусы — те, в которых группу после отказа передают дальше.
    expect(takes()).toEqual([['l-group', ['new', 'ai_qualified', 'lost'], true, 15]]);

    // Клиент отменил между сверкой и записью: строка не обновилась — заявку не передаём.
    noticeMock.mockClear();
    queryMock.mockClear();
    cancelledAtFree.add('l-group');
    res = await call();
    expect((await res.json() as { processed: number }).processed).toBe(0);
    expect(noticeMock).not.toHaveBeenCalled();
    expect(alertMock).not.toHaveBeenCalled();
    expect(stateWrites()).toHaveLength(1);
  });

  it('эскалация менеджеру: статус НЕ меняется, ложится метка; условие на статус сохранено, событие в ленту — только если метка легла (1427, П1 11.12)', async () => {
    selected = [PLAIN];
    noOperators = true;
    await call();
    const esc = queryMock.mock.calls.find(([sql, params]) => /UPDATE leads/.test(String(sql)) && /escalated_to_admin/.test(String((params as unknown[])?.[0] ?? '')));
    expect(esc, 'эскалация должна записать метку escalated_to_admin').toBeDefined();
    // Ни одной записи статуса: «связались» эскалация не ставит.
    expect(String(esc?.[0])).not.toMatch(/\bstatus\s*=\s*'/);
    expect(String(esc?.[0])).not.toMatch(/SET[^W]*\bstatus\b\s*=/);
    const mark = JSON.parse(String((esc?.[1] as unknown[])[0])) as Record<string, unknown>;
    expect(mark.escalated_to_admin).toBe(true);
    expect(typeof mark.escalated_at).toBe('string');
    expect(mark).not.toHaveProperty('status');
    // Отмену клиента метка не затирает: условие на статус осталось.
    expect(String(esc?.[0])).toMatch(/WHERE id = \$2 AND status <> \$3/);
    expect((esc?.[1] as unknown[])[2]).toBe('cancelled');
    expect(vi.mocked(recordSourceEventQuietly)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(recordSourceEventQuietly).mock.calls[0]![0]).not.toMatchObject({ kind: 'status_change' });

    // Клиент отменил в этот миг: строка не обновилась — события нет.
    vi.mocked(recordSourceEventQuietly).mockClear();
    cancelledAtEscalation.add('l-plain');
    await call();
    expect(vi.mocked(recordSourceEventQuietly)).not.toHaveBeenCalled();
  });

  it('отказ базы — 500 и след в логе с SQLSTATE, а не «лидов нет»', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    queryMock.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: '57P01' }));
    const res = await call();
    expect(res.status).toBe(500);
    expect(String(spy.mock.calls[0]?.[0])).toMatch(/\[leads-followup\].*sqlstate=57P01/);
    expect(alertMock).not.toHaveBeenCalled();
    expect(noticeMock).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('выборка добивки — первый замок', () => {
  // SQL — артефакт, и его судят по смыслу гейта (CLAUDE.md, «Сторож судит
  // поведение»): заявка на машину, заявка на прокат и согласия «перевозчику» и
  // «прокату автомобилей» в выборку не входят. Что сервер такой запрос
  // принимает и отбирает верно, проверено на настоящем PostgreSQL
  // (leads-followup.pg, car-rental.pg).
  it('исключает заявку на машину и на прокат по роду и по версии согласия', () => {
    expect(FOLLOWUP_LEADS_SQL).toMatch(/COALESCE\(source_data->>'kind', ''\) <> 'charter'/);
    expect(FOLLOWUP_LEADS_SQL).toMatch(/COALESCE\(source_data->>'kind', ''\) <> 'car_rental'/);
    // Часть поездки, которую ведёт менеджер (разбор 06.11).
    expect(FOLLOWUP_LEADS_SQL).toMatch(/COALESCE\(source_data->>'kind', ''\) <> 'trip_manager'/);
    expect(FOLLOWUP_LEADS_SQL).toMatch(/COALESCE\(pd_consent_version, ''\) <> \$1/);
    expect(FOLLOWUP_LEADS_SQL).toMatch(/COALESCE\(pd_consent_version, ''\) <> \$2/);
  });
});

describe('addressedToPartnerOnly', () => {
  it('заявка на машину или на прокат, согласие «перевозчику» или «прокату» — адресована одному партнёру; прочее — нет', () => {
    expect(addressedToPartnerOnly({ kind: 'charter' }, null)).toBe(true);
    expect(addressedToPartnerOnly({}, PD_CONSENT_CARRIER_VERSION)).toBe(true);
    expect(addressedToPartnerOnly({ kind: 'car_rental' }, null)).toBe(true);
    expect(addressedToPartnerOnly({}, PD_CONSENT_RENTAL_VERSION)).toBe(true);
    expect(addressedToPartnerOnly({ kind: 'trip_manager' }, '2026-10-08')).toBe(true);
    expect(addressedToPartnerOnly({ kind: 'tour' }, '2026-09-01')).toBe(false);
    expect(addressedToPartnerOnly({ kind: 42 }, null)).toBe(false);
    expect(addressedToPartnerOnly(null, null)).toBe(false);
  });
});
