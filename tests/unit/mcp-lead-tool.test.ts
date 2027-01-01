/**
 * MCP create_lead — единственный пишущий инструмент публичного MCP.
 *
 * Инварианты:
 * - заявка идёт в общий createLead() (скоринг/дедуп/уведомление), не в свой SQL;
 * - телефон обязателен — заявка без контакта бесполезна менеджеру;
 * - невалидные аргументы дают isError-ответ, createLead не вызывается;
 * - квотные инструменты (search_kamchatka/search_taaft) наружу не отдаются;
 * - без согласия на обработку ПД заявка НЕ создаётся (policy v3, 07.09):
 *   анонимный клиент присылает чужие имя и телефон, и принимать их без
 *   основания нельзя. Проверяется на живом пути роута, а не только в
 *   сторожевом модуле: связка «схема → роут → createLead» рвётся тихо.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const createLeadMock = vi.fn(async () => 'lead-123');

vi.mock('@/lib/leads/create', () => ({
  createLead: (...args: unknown[]) => createLeadMock(...(args as [])),
}));

vi.mock('@/lib/kuzmich/tool-schemas', () => ({
  TOOL_REGISTRY: {
    get_weather: {
      definition: {
        function: {
          name: 'get_weather',
          description: 'погода',
          parameters: { type: 'object', properties: {} },
        },
      },
    },
    search_kamchatka: {
      definition: {
        function: {
          name: 'search_kamchatka',
          description: 'платный веб-поиск',
          parameters: { type: 'object', properties: {} },
        },
      },
    },
  },
  validateToolArgs: () => ({ ok: true, args: {} }),
}));

vi.mock('@/lib/kuzmich/core', () => ({
  executeKuzmichTool: async () => 'ok',
}));

// Счётчик попыток записи живёт в базе (миграция 940). Здесь она пустая:
// проверяем не пороги — их держит mcp-write-policy.test.ts, — а то, что
// решение вообще спрашивается на живом пути.
// Решение о допуске считается ОДНОЙ транзакцией под advisory-замком, поэтому
// мок обязан уметь connect: счёт идёт на клиенте транзакции, а не на пуле.
// Фабрика vi.mock поднимается наверх файла — переменные из модуля ей
// недоступны, поэтому запрос описан внутри неё.
vi.mock('@/lib/db-pool', () => {
  const q = async (sql: string) =>
    /COUNT\(\*\)/.test(sql) ? { rows: [{ a: '0', b: '0', c: '0' }] } : { rows: [] };
  return { pool: { query: q, connect: async () => ({ query: q, release: () => {} }) } };
});

// Отложенные заявки агента — в памяти: отправку «нажимает» тест за человека.
vi.mock('@/lib/mcp/pending-request', async (orig) => (await import('../helpers/mcp-two-step')).memoryPendingModule(await orig()));

import { NextRequest } from 'next/server';
import { POST, GET } from '@/app/api/mcp/route';
import { isDraft, sendAsHuman, pendingPurposesOf } from '../helpers/mcp-two-step';

function rpc(method: string, params?: Record<string, unknown>) {
  return new Request('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    // NextRequest-совместимо: роут читает только .json()
  }) as unknown as Parameters<typeof POST>[0];
}

type Rpc = (method: string, params: Record<string, unknown>) => Parameters<typeof POST>[0];

/**
 * Заявку внешнего агента отправляет человек на /confirm (lib/mcp/pending-request,
 * pending-confirm): вызов агента — черновик, createLead не зовётся; запись —
 * только нажатием человека. Возвращает исход отправки человеком (адрес
 * страницы — свой на отправку: лимит записи считает заявки по адресу).
 */
let sendIpSeq = 0;
const lastSendIp = () => `10.202.0.${sendIpSeq}`;
let lastPurposes: string[] = [];
async function twoStep(name: string, args: Record<string, unknown>, send: Rpc = rpc) {
  const first = await (await POST(send('tools/call', { name, arguments: args }))).json();
  const draft = first.result.content[0].text as string;
  expect(first.result.isError).toBeFalsy();
  expect(isDraft(draft)).toBe(true);
  expect(createLeadMock).not.toHaveBeenCalled();
  lastPurposes = await pendingPurposesOf(draft);
  sendIpSeq += 1;
  return sendAsHuman(draft, lastSendIp());
}

beforeEach(() => {
  process.env.MCP_HASH_SALT = 'соль-для-теста';
  createLeadMock.mockClear();
});

describe('MCP create_lead', () => {
  it('tools/list отдаёт create_trip_request и НЕ отдаёт прежние заявки и квотные инструменты', async () => {
    const res = await POST(rpc('tools/list'));
    const json = await res.json();
    const names = json.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain('create_trip_request');
    expect(names).not.toContain('create_lead');
    expect(names).toContain('get_weather');
    expect(names).not.toContain('search_kamchatka');
    expect(names).not.toContain('search_taaft');
  });

  const withoutConsent = {
    name: 'Иван',
    phone: '+7 900 000-00-00',
    comment: 'Хотим на Толбачик в августе, двое взрослых',
  };

  it('поля consent нет — отказ говорит про СХЕМУ, клиент отстал от tools/list', async () => {
    const res = await POST(rpc('tools/call', { name: 'create_lead', arguments: withoutConsent }));
    const json = await res.json();
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toContain('нет поля consent');
    expect(createLeadMock).not.toHaveBeenCalled();
  });

  it('consent: false у агента — черновик, а не отказ по схеме; согласие даёт человек на странице', async () => {
    // Согласие заявлял агент (флагом, потом кодом) — теперь его даёт сам
    // человек на /confirm (#3399, п. 4). Вызов агента — черновик при любом
    // consent, и это не отказ «перечитай схему»: поле есть, схема в порядке.
    const first = await (await POST(rpc('tools/call', { name: 'create_lead', arguments: { ...withoutConsent, consent: false } }))).json();
    const draft = first.result.content[0].text as string;
    expect(first.result.isError).toBeFalsy();
    expect(isDraft(draft)).toBe(true);
    expect(draft).not.toContain('нет поля consent');
    expect(createLeadMock).not.toHaveBeenCalled();
    // Запись — только отправкой человека, и согласие записано как его.
    sendIpSeq += 1;
    const out = await sendAsHuman(draft, lastSendIp());
    expect(out.kind).toBe('ok');
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    const arg = createLeadMock.mock.calls[0][0] as { pd_consent: Record<string, unknown> };
    expect(arg.pd_consent).toMatchObject({ source: 'request-page', ip: lastSendIp() });
  });

  it('валидная заявка уходит в общий createLead с source mcp', async () => {
    const res = await twoStep('create_lead', {
      name: 'Иван',
      phone: '+7 900 000-00-00',
      comment: 'Хотим на Толбачик в августе, двое взрослых',
      interest: 'Толбачик',
      // policy v3 (07.09): без согласия на обработку ПД заявка не создаётся.
      consent: true,
    });
    expect(res.kind).toBe('ok');
    expect((res as { text: string }).text).toContain('Заявка принята');
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    const arg = createLeadMock.mock.calls[0][0] as Record<string, unknown>;
    // Аудит 08.08: телефон нормализуется к +7XXXXXXXXXX до создания лида.
    expect(arg.phone).toBe('+79000000000');
    expect(arg.comment).toContain('Толбачик');
    expect(arg.source_url).toBe('mcp://vedar');
    // Вход заявки — mcp (откуда пришла), согласие — человека на странице.
    expect((arg.source_data as Record<string, unknown>).source).toBe('mcp');
    expect(arg.pd_consent).toMatchObject({ source: 'request-page', ip: lastSendIp() });
  });

  it('без телефона — isError, createLead не вызывается', async () => {
    const res = await POST(rpc('tools/call', {
      name: 'create_lead',
      arguments: { name: 'Иван', comment: 'Хотим на Толбачик в августе' },
    }));
    const json = await res.json();
    expect(json.result.isError).toBe(true);
    expect(createLeadMock).not.toHaveBeenCalled();
  });

  it('слишком короткий запрос — isError с понятным русским текстом', async () => {
    const res = await POST(rpc('tools/call', {
      name: 'create_lead',
      arguments: { name: 'Иван', phone: '+79000000000', comment: 'тур' },
    }));
    const json = await res.json();
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toContain('10 символах');
  });

  it('GET-описание сервера упоминает create_trip_request', async () => {
    // GET принимает запрос с 19.09 (сторож mcp-transport-accept).
    const res = await GET(new NextRequest('https://vedarai.ru/api/mcp'));
    const json = await res.json();
    expect(json.description).toContain('create_trip_request');
  });
});

describe('create_trip_request: часть менеджеру — часть поездки, а не подбор тура (разбор 06.11)', () => {
  // Свой адрес на каждый вызов: лимит записи считает заявки по адресу, а
  // соседние проверки файла его уже исчерпали.
  let ipSeq = 0;
  const rpcFrom = (method: string, params: Record<string, unknown>) => new Request('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-real-ip': `198.51.100.${(ipSeq += 1)}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }) as unknown as Parameters<typeof POST>[0];
  it('лид получает род trip_manager, номер поездки и состав; подбор туров моделью к нему не идёт', async () => {
    const res = await twoStep('create_trip_request', {
      name: 'Иван', phone: '+7 900 000-00-00', consent: true, participants: '2',
      lodging: 'на подбор', check_in: '2027-07-10', check_out: '2027-07-14',
    }, rpcFrom);
    expect(res.kind).toBe('ok');
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    // Страница покажет текст согласия той двери, что запишет заявку (жильё на
    // подбор — менеджеру и партнёрам), хотя жильё названо алиасом lodging.
    expect(lastPurposes).toEqual(['operators']);
    const { consentWording } = await import('@/lib/legal/pd-consent');
    expect((createLeadMock.mock.calls[0][0] as { pd_consent?: { version?: string } }).pd_consent?.version)
      .toBe(consentWording('operators').version);
    const arg = createLeadMock.mock.calls[0][0] as { source_data: Record<string, unknown>; skip_ai_processing: boolean };
    expect(arg.source_data).toMatchObject({ source: 'mcp', kind: 'trip_manager', trip_parts: ['stay'] });
    expect(String(arg.source_data.trip_id)).toMatch(/^TRIP-/);
    expect(arg.skip_ai_processing).toBe(true);
  });

  it('отдельный create_lead — подбор тура, рода у него нет', async () => {
    await twoStep('create_lead', { name: 'Иван', phone: '+7 900 000-00-01', comment: 'Хотим на Толбачик в августе, двое взрослых', consent: true }, rpcFrom);
    // Ключ статуса у подбора — 'operator', а текст согласия — 'operators': страница берёт второй.
    expect(lastPurposes).toEqual(['operators']);
    const arg = createLeadMock.mock.calls[0][0] as { source_data: Record<string, unknown>; skip_ai_processing: boolean };
    expect(arg.source_data.kind).toBeUndefined();
    expect(arg.skip_ai_processing).toBe(false);
  });

  it('заказ машины через create_lead уходит менеджеру без подбора туров моделью', async () => {
    const res = await twoStep('create_lead', { name: 'Иван', phone: '+7 900 000-00-02', comment: 'Нужны две вахтовки на Горелый 12.07, нас шестеро', consent: true }, rpcFrom);
    expect(res.kind).toBe('ok');
    const arg = createLeadMock.mock.calls[0][0] as { source_data: Record<string, unknown>; skip_ai_processing: boolean };
    expect(arg.skip_ai_processing).toBe(true);
    expect(arg.source_data.kind).toBeUndefined();
  });
});

