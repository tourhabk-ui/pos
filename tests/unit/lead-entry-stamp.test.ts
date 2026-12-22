/**
 * Вход заявки через инструменты Ведара доходит до записи (слово владельца
 * 08.11: «нужно писать, откуда лиды — человек или ИИ и через какой
 * инструмент»).
 *
 * Судится вызовом настоящего createLeadDetailed до параметров INSERT: внутри
 * вызова инструмента (withLeadEntry) в source_data пишутся `entry` и `tool`,
 * канал лида считается по входу; вне вызова инструмента ничего не
 * дописывается; записанное исполнителем не перетирается. Подменены только
 * база и уведомления. Что граница вызова (runPublicTool) ставит вход для MCP,
 * A2A и чата — lead-entry-boundary.test.ts.
 *
 * Тем же вызовом судится второе правило двери (разбор 11.12): состояние
 * очереди заявок без адресата (`QUEUE_STATE_KEYS`, lib/leads/followup-state)
 * пишет только очередь. Анонимная форма принимает `source_data` целиком, и
 * заявка с присланным `escalated_to_admin` выпадала из очереди навсегда, а с
 * `followup_count` — сообщала менеджеру «получили компаний: N» о заявке,
 * которую не видел никто.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { poolQuery, notifyAdmin } = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  notifyAdmin: vi.fn(async (_: Record<string, unknown>) => undefined),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: poolQuery } }));
vi.mock('@/lib/notifications/telegram-channel', () => ({ notifyAdminNewLead: (a: Record<string, unknown>) => notifyAdmin(a) }));
vi.mock('@/lib/crm/contacts', () => ({ linkContactQuietly: vi.fn(async () => undefined) }));
// Для пути анонимной формы POST /api/leads — подмена отправок, как в widget-lead-channel.
vi.mock('@/lib/notifications/telegram', () => ({ telegramService: { sendMessage: vi.fn(async () => null) } }));
vi.mock('@/lib/notifications/lead-notify', () => ({
  notifyOperatorNewLead: vi.fn(async () => ({ ok: true })),
  notifyPartnerNewLeadPersonally: vi.fn(async () => ({ state: 'no_channel' })),
}));
vi.mock('@/lib/leads/delivery-outcome', () => ({ recordPartnerDelivery: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/services/operators/lead-processor.service', () => ({
  leadProcessor: { process: vi.fn(async () => { throw new Error('не нужен в этом тесте'); }) },
}));
vi.mock('@/lib/mcp/handoff', () => ({ attachMcpAttribution: vi.fn(async () => null), MCP_ATTRIBUTION: { cookieName: 'mcp_h' } }));

import { createLeadDetailed, type CreateLeadParams } from '@/lib/leads/create';
import { currentLeadEntry, withLeadEntry } from '@/lib/leads/entry-context';
import { leadOrigin } from '@/lib/leads/origin';
import { QUEUE_STATE_KEYS, queueStateOf } from '@/lib/leads/followup-state';
// Заявка — только после входа (слово владельца 14.12): в этих проверках турист вошёл по почте.
vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));


let n = 0;
/** Заявка с достаточным баллом, чтобы ушло уведомление; телефон — заглушка. */
function lead(over: Partial<CreateLeadParams> = {}): CreateLeadParams {
  n += 1;
  return {
    name: 'Тест Тестов',
    phone: '+79202740651',
    comment: `Хотим на вулкан в августе, 4 человека, бюджет 200000 руб, заявка ${n}`,
    source_url: 'mcp://vedar',
    source_data: { source: 'mcp' },
    pd_consent: { at: new Date('2026-11-08T00:00:00Z'), ip: '10.0.0.1', source: 'mcp', version: 'test' },
    ...over,
  };
}

/** Значение колонки из настоящего INSERT по списку колонок запроса. */
function inserted(column: string): unknown {
  const call = poolQuery.mock.calls.find((c) => /INSERT INTO leads/.test(String(c[0])));
  expect(call, 'INSERT INTO leads не выполнялся').toBeTruthy();
  const cols = String(call![0]).match(/INSERT INTO leads \(([^)]*)\)/)![1].split(',').map((c) => c.trim());
  const idx = cols.indexOf(column);
  expect(idx).toBeGreaterThanOrEqual(0);
  return (call![1] as unknown[])[idx];
}

function insertedSourceData(): Record<string, unknown> {
  const raw = inserted('source_data');
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>;
}

beforeEach(() => {
  poolQuery.mockReset().mockImplementation(async (sql: string) => {
    if (/INSERT INTO leads/.test(sql)) return { rows: [{ id: 'lead-1' }] };
    return { rows: [] };
  });
  notifyAdmin.mockClear();
});

describe('внутри вызова инструмента', () => {
  it('A2A: вход и инструмент в source_data, канал a2a, подпись — ИИ-агент через A2A', async () => {
    const saved = await withLeadEntry({ entry: 'a2a', tool: 'create_lead' }, () => createLeadDetailed(lead()));
    expect(saved).toEqual({ id: 'lead-1', created: true });
    const data = insertedSourceData();
    expect(data).toMatchObject({ source: 'mcp', entry: 'a2a', tool: 'create_lead' });
    expect(inserted('source_channel')).toBe('a2a');
    expect(leadOrigin({ source_data: data }).label).toBe('ИИ-агент · A2A · подбор тура');
  });

  it('чат Кузьмича в Telegram: канал telegram, подпись — человек', async () => {
    await withLeadEntry({ entry: 'kuzmich-tg', tool: 'create_booking_request' }, () => createLeadDetailed(lead({
      source_url: 'mcp://vedar/booking',
      pd_consent: { at: new Date(), ip: '', source: 'kuzmich-tg', version: 'test' },
    })));
    expect(inserted('source_channel')).toBe('telegram');
    expect(leadOrigin({ source_data: insertedSourceData() }).label).toBe('Человек · Кузьмич в Telegram · заявка на тур');
  });

  it('инструмент, записанный исполнителем, не перетирается', async () => {
    await withLeadEntry({ entry: 'mcp', tool: 'create_trip_request' }, () => createLeadDetailed(lead({
      source_data: { source: 'mcp', tool: 'request_charter' },
    })));
    expect(insertedSourceData()).toMatchObject({ entry: 'mcp', tool: 'request_charter' });
  });

  it('уведомление админу получает канал согласия — подпись в нём та же, что на экране', async () => {
    await withLeadEntry({ entry: 'mcp', tool: 'create_lead' }, () => createLeadDetailed(lead()));
    await vi.waitFor(() => expect(notifyAdmin).toHaveBeenCalled());
    const arg = notifyAdmin.mock.calls[0]![0];
    expect(arg.pdConsentSource).toBe('mcp');
    expect((arg.sourceData as Record<string, unknown>).entry).toBe('mcp');
  });
});

describe('вход пишет только граница вызова', () => {
  it('анонимная форма прислала entry и tool — они не приняты: заявка с сайта не подписана «ИИ-агент»', async () => {
    const { POST } = await import('@/app/api/leads/route');
    const res = await POST(new NextRequest('https://vedarai.ru/api/leads', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.2.0.1' },
      body: JSON.stringify({
        name: 'Тест Тестов', phone: '+79202740651', comment: 'Хотим на вулкан в августе, 4 человека',
        source_url: 'https://vedarai.ru/contact',
        source_data: { source: 'website', entry: 'mcp', tool: 'create_booking_request' },
        pd_consent: true,
      }),
    }));
    expect(res.status).toBe(201);
    const data = insertedSourceData();
    expect(data).not.toHaveProperty('entry');
    expect(data).not.toHaveProperty('tool');
    expect(inserted('source_channel')).not.toBe('mcp');
    expect(leadOrigin({ source_url: 'https://vedarai.ru/contact', source_data: data, pd_consent_source: 'web-form' }).label)
      .toBe('Человек · сайт, страница контактов');
  });

  it('внутри вызова присланный вход не сильнее границы: A2A остаётся A2A', async () => {
    await withLeadEntry({ entry: 'a2a', tool: 'create_lead' }, () => createLeadDetailed(lead({
      source_data: { source: 'mcp', entry: 'kuzmich-tg' },
    })));
    expect(insertedSourceData()).toMatchObject({ entry: 'a2a', tool: 'create_lead' });
    expect(inserted('source_channel')).toBe('a2a');
  });
});

describe('вне вызова инструмента', () => {
  it('форма сайта: ни входа, ни инструмента не дописано', async () => {
    expect(currentLeadEntry()).toBeNull();
    await createLeadDetailed(lead({
      source_url: 'https://vedarai.ru/planner',
      source_data: { source: 'trip_planner' },
      pd_consent: { at: new Date(), ip: '10.0.0.2', source: 'web-form', version: 'test' },
    }));
    const data = insertedSourceData();
    expect(data).not.toHaveProperty('entry');
    expect(data).not.toHaveProperty('tool');
  });

  it('вход вызова не утекает за его границу', async () => {
    await withLeadEntry({ entry: 'a2a', tool: 'create_lead' }, async () => {
      expect(currentLeadEntry()).toEqual({ entry: 'a2a', tool: 'create_lead' });
    });
    expect(currentLeadEntry()).toBeNull();
  });
});

describe('состояние очереди пишет только очередь', () => {
  /**
   * Каждый ключ состояния — со значением, которым присланная заявка навредила
   * бы очереди: «уже передана менеджеру», «уже получили семь компаний», взята
   * в работу и предложена «в будущем», так что отметка не устареет.
   */
  const SENT_STATE: Record<string, unknown> = {
    notified_operators: ['kompaniya-odin', 'kompaniya-dva'],
    undelivered_operators: ['kompaniya-tri'],
    followup_count: 7,
    delivered_count: 5,
    last_followup: '2099-01-01T00:00:00.000Z',
    followup_started_at: '2099-01-01T00:00:00.000Z',
    escalated_to_admin: true,
    escalated_at: '2026-12-01T00:00:00.000Z',
    escalated_reason: 'no_operators',
    declined_by: 'kompaniya-odin',
    // Передача от молчащего адресата (правило 2 владельца, 11.12): присланная
    // форма не должна выдавать заявку за «уже переданную».
    handed_off_from: 'kompaniya-odin',
    handed_off_at: '2026-12-01T00:00:00.000Z',
    handed_off_reason: 'no_reply_24h',
    addressed_at_creation: true,
    claimed_at: '2026-12-01T00:00:00.000Z',
  };

  /** Заявка без следа очереди — такой её читает очередь после создания. */
  const UNTOUCHED = { notified: [], undelivered: [], offered: 0, delivered: 0, sentUnconfirmed: 0 };

  it('перечень в тесте — все ключи состояния очереди, ни одним меньше', () => {
    expect(Object.keys(SENT_STATE).sort()).toEqual([...QUEUE_STATE_KEYS].sort());
  });

  it('присланное состояние и вправду читалось бы очередью — тест проверяет не пустышку', () => {
    expect(queueStateOf(SENT_STATE)).toMatchObject({
      notified: ['kompaniya-odin', 'kompaniya-dva'], undelivered: ['kompaniya-tri'],
      offered: 7, delivered: 5, sentUnconfirmed: 2,
    });
  });

  it('анонимная форма: ни один ключ состояния не дошёл до заявки, остальной ввод цел', async () => {
    const { POST } = await import('@/app/api/leads/route');
    const res = await POST(new NextRequest('https://vedarai.ru/api/leads', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.2.0.7' },
      body: JSON.stringify({
        name: 'Тест Тестов', phone: '+79202740651', comment: 'Хотим на вулкан в августе, 4 человека, заявка с состоянием',
        source_url: 'https://vedarai.ru/contact',
        source_data: { source: 'website', interests: ['volcano'], group_size: 4, ...SENT_STATE },
        pd_consent: true,
      }),
    }));
    expect(res.status).toBe(201);

    const data = insertedSourceData();
    for (const key of QUEUE_STATE_KEYS) expect(data, key).not.toHaveProperty(key);
    expect(data).toMatchObject({ source: 'website', interests: ['volcano'], group_size: 4 });
    expect(queueStateOf(data)).toEqual({ interests: ['volcano'], ...UNTOUCHED });
  });

  it('инструмент ИИ-агента: то же правило, вход и инструмент записаны как обычно', async () => {
    await withLeadEntry({ entry: 'mcp', tool: 'create_lead' }, () => createLeadDetailed(lead({
      source_data: { source: 'mcp', interests: ['fishing'], ...SENT_STATE },
    })));

    const data = insertedSourceData();
    for (const key of QUEUE_STATE_KEYS) expect(data, key).not.toHaveProperty(key);
    expect(data).toMatchObject({ source: 'mcp', entry: 'mcp', tool: 'create_lead', interests: ['fishing'] });
    expect(queueStateOf(data)).toEqual({ interests: ['fishing'], ...UNTOUCHED });
  });

  it('заявка из одних ключей состояния рождается без данных формы, а не с ними', async () => {
    await createLeadDetailed(lead({
      source_url: 'https://vedarai.ru/',
      source_data: { ...SENT_STATE },
      pd_consent: { at: new Date(), ip: '10.0.0.3', source: 'web-form', version: 'test' },
    }));
    const raw = inserted('source_data');
    const data = raw === null ? {} : insertedSourceData();
    for (const key of QUEUE_STATE_KEYS) expect(data, key).not.toHaveProperty(key);
    expect(queueStateOf(raw === null ? null : data)).toEqual({ interests: [], ...UNTOUCHED });
  });
});

describe('имя и название — одной строкой, откуда бы ни пришла заявка', () => {
  it('имя из профиля мессенджера с переносом не подделывает строку телефона', async () => {
    await createLeadDetailed(lead({ name: 'Иван\nТел: +7\u20289990000000', route_title: 'Горелый\nТел: 1' }));
    expect(inserted('name')).toBe('Иван Тел: +7 9990000000');
    expect(inserted('route_title')).toBe('Горелый Тел: 1');
    expect(notifyAdmin.mock.calls[0]![0]).toMatchObject({ name: 'Иван Тел: +7 9990000000' });
  });
});
