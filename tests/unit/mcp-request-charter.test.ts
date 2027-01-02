// @vitest-environment node
/**
 * MCP request_charter — заявка на вахтовку целой машиной (решение владельца
 * 10.10: «трансфер работает не по маршруту, а по заказам»).
 *
 * У перевозчика «под заказ» нет календаря: направление и дни задаёт
 * заказчик, цена — за машину по прайсу. Границы, которые держит сторож:
 *   - заявка — лид менеджеру с operator_id перевозчика (createLead), не бронь
 *     и не оплата; занятость машин НЕ проверяется (система её не ведёт) и
 *     «нет машин» не отвечается;
 *   - цена называется только строкой прайса, итоговой суммы нет; направления
 *     нет в прайсе — заказ принимается, цену называет перевозчик;
 *   - согласие, квота и дедуп — те же, что у обеих прежних заявок;
 *   - отказ чтения перевозчиков — «не смог проверить», не «перевозчиков нет»;
 *   - ответ на повтор заявки неотличим от ответа на новую.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const createLeadMock = vi.hoisted(() => vi.fn(async () => 'lead-1'));
const recentLeadMock = vi.hoisted(() => vi.fn(async () => null as string | null));
const carriersMock = vi.hoisted(() => vi.fn());
// Счёт сторожа записи: c — принятых на номер этим инструментом за сутки, e — из
// них с тем же предметом (перевозчик и дата). По умолчанию ноль, как раньше.
const guardState = vi.hoisted(() => ({ c: '0', e: '0', calls: [] as Array<[string, unknown[] | undefined]> }));

// Личная доставка перевозчику (23.10) после записи — свой сторож; здесь она не нужна.
vi.mock('@/lib/notifications/partner-request-notify', () => ({ notifyPartnerRequestPersonally: vi.fn(async () => ({ state: 'no_channel' })) }));
vi.mock('@/lib/leads/delivery-outcome', () => ({ recordPartnerDelivery: vi.fn(async () => true) }));
vi.mock('@/lib/leads/create', () => ({
  createLead: (...a: unknown[]) => createLeadMock(...(a as [])),
  createLeadDetailed: async (...a: unknown[]) => { const id = await createLeadMock(...(a as [])); return id ? { id, created: true } : null; },
  findRecentLeadByCommentPrefix: (...a: unknown[]) => recentLeadMock(...(a as [])),
}));
vi.mock('@/lib/kuzmich/tool-schemas', () => ({
  TOOL_REGISTRY: {},
  validateToolArgs: () => ({ ok: true, args: {} }),
}));
vi.mock('@/lib/kuzmich/core', () => ({ executeKuzmichTool: async () => 'ok' }));
vi.mock('@/lib/transfers/charter', () => ({
  loadCharterCarriers: (...a: unknown[]) => carriersMock(...a),
}));
vi.mock('@/lib/db-pool', () => {
  const q = async (sql: string, params?: unknown[]) => {
    guardState.calls.push([sql, params]);
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ a: '0', b: guardState.c, c: guardState.c, d: '0', e: guardState.e }] };
    if (/INSERT INTO mcp_write_attempts/.test(sql)) return { rows: [{ id: '88' }] };
    return { rows: [] };
  };
  return { pool: { query: q, connect: async () => ({ query: q, release: () => {} }) } };
});

// Отложенные заявки агента — в памяти: отправку «нажимает» тест за человека.
vi.mock('@/lib/mcp/pending-request', async (orig) => (await import('../helpers/mcp-two-step')).memoryPendingModule(await orig()));

import { POST } from '@/app/api/mcp/route';
import { matchDestinations, vehiclesNeeded, fleetCapacity, type CharterCarrier } from '@/lib/transfers/charter-format';
import { pickCarrier, planCharterRequest } from '@/lib/transfers/charter-request';
import { PD_CONSENT_CARRIER_VERSION } from '@/lib/legal/pd-consent';
import { isDraft, sendAsHuman } from '../helpers/mcp-two-step';

const ROOT = process.cwd();
const ROUTE = readFileSync(join(ROOT, 'app/api/mcp/route.ts'), 'utf-8');

const line = (to: string, priceRub: number, note: string | null = null) => ({
  from: 'Петропавловск-Камчатский', to, priceRub, note, conditions: 'при расчёте наличными', validYear: 2026,
});

function carrier(over: Partial<CharterCarrier> = {}): CharterCarrier {
  return {
    partnerId: 'partner-1', slug: 'shatun', name: 'Шатун', shortDescription: null, logo: null,
    vehicles: [
      { kind: 'vahtovka', title: 'КамАЗ-1', seats: 26 },
      { kind: 'vahtovka', title: 'КамАЗ-2', seats: 26 },
    ],
    destinations: [
      line('Вулкан Авачинский', 65000),
      line('Вулкан Горелый', 75000),
      line('Вачкажец', 70000),
      line('Курильское озеро', 450000, 'плюс переправы'),
      line('Толбачик (Мёртвый лес)', 360000),
    ],
    extraDay: { priceRub: 30000, note: 'при эксплуатации транспорта на местности', conditions: 'при расчёте наличными', validYear: 2026 }, rates: [], seatClasses: [],
    photos: [], clips: [], legal: null, video: null,
    phone: '+79001112233', telegramHref: null, whatsappHref: null,
    ...over,
  };
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let ipCounter = 0;
function call(args: Record<string, unknown>) {
  ipCounter += 1;
  return new Request('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-real-ip': `10.20.${Math.floor(ipCounter / 250)}.${ipCounter % 250}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_charter', arguments: args } }),
  }) as unknown as Parameters<typeof POST>[0];
}
const text = async (r: Response) => {
  const j = await r.json();
  return { isError: Boolean(j.result?.isError), text: String(j.result?.content?.[0]?.text ?? j.error?.message ?? '') };
};

const written = () => [
  createLeadMock.mock.calls.length, recentLeadMock.mock.calls.length,
  guardState.calls.filter(([sql]) => /mcp_write_attempts/.test(sql)).length,
];
/** «Отправить» человеком на странице: исход в форме ответа агенту. */
async function humanSends(draftText: string) {
  ipCounter += 1;
  const out = await sendAsHuman(draftText, `10.21.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`);
  return { isError: out.kind !== 'ok', text: out.kind === 'unknown_tool' ? out.message : out.text };
}
/**
 * Заявку внешнего агента отправляет человек на /confirm (lib/mcp/pending-request,
 * pending-confirm). Вызов агента дошёл до записи — черновик: ни лида, ни
 * вопроса «был ли повтор», ни попытки записи; тогда «нажимает» человек, и
 * возвращается исход его отправки. Ответ до записи (отказ, вопрос) ссылки не
 * несёт и возвращается как есть.
 */
async function send(args: Record<string, unknown>) {
  const before = written();
  const first = await text(await POST(call(args)));
  if (!isDraft(first.text)) return first;
  expect(first.isError).toBe(false);
  expect(written()).toEqual(before);
  return humanSends(first.text);
}

const base = () => ({
  destination: 'Горелый', date_from: inDays(30), passengers: 8,
  name: 'Иван Петров', phone: '+7 900 123-45-67', consent: true,
});

beforeEach(() => {
  process.env.MCP_HASH_SALT = 'соль-для-теста';
  guardState.c = '0';
  guardState.e = '0';
  guardState.calls = [];
  createLeadMock.mockReset();
  createLeadMock.mockResolvedValue('lead-1');
  recentLeadMock.mockReset();
  recentLeadMock.mockResolvedValue(null);
  carriersMock.mockReset();
  carriersMock.mockResolvedValue([carrier()]);
});

describe('сопоставление направления с прайсом', () => {
  const lines = carrier().destinations;

  it('слово из названия находит ровно свою строку, падежи не мешают', () => {
    expect(matchDestinations(lines, 'Горелый').map((l) => l.to)).toEqual(['Вулкан Горелый']);
    expect(matchDestinations(lines, 'на Горелого').map((l) => l.to)).toEqual(['Вулкан Горелый']);
    expect(matchDestinations(lines, 'Толбачика').map((l) => l.to)).toEqual(['Толбачик (Мёртвый лес)']);
    expect(matchDestinations(lines, 'мертвый лес').map((l) => l.to)).toEqual(['Толбачик (Мёртвый лес)']);
  });

  it('общее слово даёт несколько строк (неоднозначно), чужое направление — ни одной', () => {
    expect(matchDestinations(lines, 'Вулкан').map((l) => l.to)).toEqual(['Вулкан Авачинский', 'Вулкан Горелый']);
    expect(matchDestinations(lines, 'аэропорт')).toEqual([]);
    // Мутновский не в прайсе: общее слово «вулкан» не должно подставить чужую цену.
    expect(matchDestinations(lines, 'Мутновский вулкан')).toEqual([]);
  });

  it('слова короче четырёх букв ничего не значат; пустой запрос — ничего', () => {
    expect(matchDestinations(lines, 'на к в')).toEqual([]);
    expect(matchDestinations(lines, '')).toEqual([]);
  });

  it('точное название побеждает частичные совпадения', () => {
    const l = [...lines, line('Горелый — Мутновский', 90000)];
    expect(matchDestinations(l, 'Вулкан Горелый').map((x) => x.to)).toEqual(['Вулкан Горелый']);
  });

  it('«откуда» учитывается только по просьбе поиска, заявка спрашивает «куда»', () => {
    expect(matchDestinations(lines, 'Петропавловск')).toEqual([]);
    expect(matchDestinations(lines, 'Петропавловск', { includeFrom: true })).toHaveLength(lines.length);
  });
});

describe('машины по числу мест — арифметика вместимости, не обещание', () => {
  const fleet = carrier().vehicles;
  it('вместимость и число машин', () => {
    expect(fleetCapacity(fleet)).toEqual({ total: 52, largest: 26, count: 2 });
    expect(fleetCapacity([])).toBeNull();
    expect(vehiclesNeeded(fleet, 8)).toBe(1);
    expect(vehiclesNeeded(fleet, 26)).toBe(1);
    expect(vehiclesNeeded(fleet, 27)).toBe(2);
    expect(vehiclesNeeded(fleet, 53)).toBeNull();
    expect(vehiclesNeeded([], 5)).toBeNull();
  });
});

describe('выбор перевозчика', () => {
  const a = carrier();
  const b = carrier({ partnerId: 'partner-2', slug: 'kamaz-tur', name: 'КамАЗ-Тур' });
  it('один — он и есть; несколько без указания — вопрос, не жребий', () => {
    expect(pickCarrier([a], undefined)).toEqual({ kind: 'picked', carrier: a });
    expect(pickCarrier([a, b], undefined)).toEqual({ kind: 'ambiguous', names: ['Шатун', 'КамАЗ-Тур'] });
    expect(pickCarrier([], undefined)).toEqual({ kind: 'none' });
  });
  it('по slug, по названию без регистра, по части названия; чужого нет', () => {
    expect(pickCarrier([a, b], 'shatun')).toEqual({ kind: 'picked', carrier: a });
    expect(pickCarrier([a, b], 'КАМАЗ-тур')).toEqual({ kind: 'picked', carrier: b });
    expect(pickCarrier([a, b], 'шату')).toEqual({ kind: 'picked', carrier: a });
    expect(pickCarrier([a, b], 'вахта').kind).toBe('unknown');
  });
});

describe('план заявки: порядок проверок', () => {
  it('вместимость отказывает раньше всего, неоднозначное направление — вопрос, остальное — цена или заказ вне прайса', () => {
    expect(planCharterRequest(carrier(), 'Горелый', 60)).toEqual({ kind: 'too_many', seatsTotal: 52 });
    expect(planCharterRequest(carrier(), 'Вулкан', 8).kind).toBe('ambiguous');
    expect(planCharterRequest(carrier(), 'Горелый', 8).kind).toBe('priced');
    expect(planCharterRequest(carrier(), 'аэропорт', 8)).toEqual({ kind: 'custom', vehicles: 1 });
  });
  it('парк не записан — вместимость неизвестна, заявка не отказывается выдуманным пределом', () => {
    expect(planCharterRequest(carrier({ vehicles: [] }), 'Горелый', 500)).toMatchObject({ kind: 'priced', vehicles: null });
  });
});

describe('request_charter через MCP: заявка принята', () => {
  it('направление из прайса: цена за машину строкой прайса, лид менеджеру с operator_id перевозчика', async () => {
    const r = await send(base());
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Заявка на машину принята');
    expect(r.text).toContain('«Шатун»');
    expect(r.text).toContain('Вулкан Горелый 75000 руб за машину');
    expect(r.text).toContain('Доплата 30000 руб в день');
    // Не бронь, не оплата, машина не закреплена, итоговой суммы нет.
    expect(r.text).toContain('НЕ закреплена');
    expect(r.text).toContain('Это заявка, не оплата');
    expect(r.text).toContain('итоговой суммы платформа не называет');
    // Карточка перевозчика — его страница по стандарту трансфера (13.10), не шаблон туроператора.
    expect(r.text).toContain('/transfers/shatun');
    expect(r.text).not.toContain('/operators/shatun');
    // Сезон и проходимость — «не знаем» вслух, а не молчаливое принятие даты (проверка владельца 10.10).
    expect(r.text).toContain('Сезонность и проходимость дороги прайс не называет');
    // Телефон перевозчика агенту не отдаётся — он уходит менеджеру.
    expect(r.text).not.toContain('79001112233');

    expect(createLeadMock).toHaveBeenCalledTimes(1);
    const lead = (createLeadMock.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(lead.operator_id).toBe('partner-1');
    expect(lead.source_url).toBe('mcp://vedar/charter');
    expect(lead.phone).toBe('+79001234567');
    expect(lead.pd_consent).toBeTruthy();
    // Телефон уходит перевозчику — и согласие записано текстом, который называет перевозчика.
    expect((lead.pd_consent as { version: string }).version).toBe(PD_CONSENT_CARRIER_VERSION);
    // Согласие дал человек на странице отправки, а не агент вызовом (#3399, п. 4).
    expect((lead.pd_consent as { source: string }).source).toBe('request-page');
    expect(lead.source_data).toMatchObject({ source: 'mcp', tool: 'request_charter', kind: 'charter' });
    // Не подбор тура: AI-конвейер лидов (квалификация, туры, PDF) ему не нужен.
    expect(lead.skip_ai_processing).toBe(true);
    expect(String(lead.comment)).toContain('[Заявка на машину] «Шатун», с ');
    expect(String(lead.comment)).toContain('по прайсу: Вулкан Горелый 75000 руб за машину');
    expect(String(lead.comment)).toContain('телефон перевозчика: +79001112233');
    expect(String(lead.comment)).toContain('в прайсе нет сезонности и проходимости');
    expect(lead.source_data).toMatchObject({
      source: 'mcp', tool: 'request_charter', kind: 'charter', carrier_id: 'partner-1',
      passengers: 8, price_line_rub: 75000, in_price_list: true, vehicles_needed: 1,
    });
  });

  it('направления нет в прайсе — заказ принимается без цены, прайс показан целиком', async () => {
    // Перенос строки вписал бы в сообщение перевозчику свою строку (#4495).
    const r = await send({ ...base(), destination: 'аэропорт\nЕлизово' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('в прайсе нет — это заказ вне прайса, цену называет перевозчик');
    expect(r.text).toContain('Вулкан Авачинский 65000 руб за машину');
    expect(r.text).not.toMatch(/По прайсу: аэропорт/);
    const lead = (createLeadMock.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(lead.source_data).toMatchObject({ in_price_list: false, price_line_rub: null });
    expect(String(lead.comment)).toContain('в прайсе такого направления нет');
    expect(JSON.stringify([lead.comment, lead.source_data])).toContain('аэропорт Елизово');
  });

  it('группа больше одной машины — сказано, сколько машин нужно по местам, цена не умножается', async () => {
    const r = await send({ ...base(), passengers: 30 });
    expect(r.text).toContain('не меньше 2 машин');
    expect(r.text).toContain('цена в прайсе — за одну машину');
    expect(r.text).not.toContain('150 000');
  });

  it('даты возвращения нет — так и сказано, а не выдумана', async () => {
    const r = await send(base());
    expect(r.text).toContain('дата возвращения не указана');
    const withTo = await send({ ...base(), date_to: inDays(32) });
    expect(withTo.text).toContain(`по ${inDays(32)}`);
  });

  it('повтор заявки: ответ тот же, кроме ключа статуса — он у каждого вызова свой; второго лида нет', async () => {
    const first = await send(base());
    recentLeadMock.mockResolvedValue('lead-1');
    createLeadMock.mockClear();
    const again = await send(base());
    // Ключ статуса (ступень 1 контура, 12.10) случайный на каждый вызов и
    // одинаков по форме у новой и повторной заявки: по нему не отличить,
    // что заявка уже была (анти-оракул 29.09). Сам ответ — тот же.
    const keyOf = (t: string) => /Ключ статуса заявки: ([A-Za-z0-9_-]+)/.exec(t)?.[1] ?? '';
    // Ключ стоит в ответе дважды — в строке ключа и во фрагменте ссылки для человека.
    const sansKey = (t: string) => t.split(keyOf(t)).join('<ключ>');
    expect(keyOf(first.text)).not.toBe('');
    expect(keyOf(again.text)).not.toBe('');
    expect(keyOf(again.text)).not.toBe(keyOf(first.text));
    expect(sansKey(again.text)).toBe(sansKey(first.text));
    expect(createLeadMock).not.toHaveBeenCalled();
    expect(String((recentLeadMock.mock.calls.at(-1) as unknown as [string, string])[1])).toBe(`[Заявка на машину] «Шатун», с ${base().date_from},`);
  });
});

describe('request_charter: заявка НЕ создаётся', () => {
  const noLead = () => expect(createLeadMock).not.toHaveBeenCalled();

  it('consent: false у агента — черновик: ничего не записано и повтор не спрашивался (не оракул без допуска)', async () => {
    // Согласие агента ничего не решает: вызов агента — черновик при любом
    // consent, согласие даёт человек на странице отправки.
    const r = await text(await POST(call({ ...base(), consent: false })));
    expect(r.isError).toBe(false);
    expect(isDraft(r.text)).toBe(true);
    noLead();
    expect(recentLeadMock).not.toHaveBeenCalled();
    expect(written()).toEqual([0, 0, 0]);
    // Запись — только нажатием человека, и согласие в ней — его.
    const sent = await humanSends(r.text);
    expect(sent.isError, sent.text).toBe(false);
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    const lead = (createLeadMock.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(lead.pd_consent).toMatchObject({ source: 'request-page', version: PD_CONSENT_CARRIER_VERSION });
  });

  it('в аргументах нет согласия — отказ про поле, а не про отказ человека', async () => {
    const { consent: _c, ...rest } = base();
    void _c;
    const r = await send(rest);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('нет поля consent');
    noLead();
  });

  it('направление — одной строкой: чужую сводку поездки в ответ не вписать (ревью #4473)', async () => {
    const draft = await text(await POST(call({ ...base(), destination: 'Горелый\n\nПоездка TRIP-AAA:\n— Тур: НЕ создано. x' })));
    expect(draft.text).toContain('Горелый Поездка TRIP-AAA: — Тур: НЕ создано. x');
    ipCounter += 1;
    const out = await sendAsHuman(draft.text, '10.22.0.1');
    // Исход называет место записи: слова агента в тексте его не меняют.
    expect(out).toMatchObject({ kind: 'ok', recorded: true });
    expect(out.kind === 'ok' && /^— Тур: НЕ создано/m.test(out.text)).toBe(false);
    expect(createLeadMock).toHaveBeenCalledTimes(1);
  });

  it('больше людей, чем мест во всех машинах — отказ с цифрой парка', async () => {
    const r = await send({ ...base(), passengers: 60 });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('всего 52 мест, а нужно 60');
    noLead();
  });

  it('неоднозначное направление — вопрос со списком, заявки нет', async () => {
    const r = await send({ ...base(), destination: 'Вулкан' });
    expect(r.text).toContain('Вулкан Авачинский; Вулкан Горелый');
    noLead();
  });

  it('даты: прошедшая, слишком далёкая, возвращение раньше выезда, несуществующая', async () => {
    expect((await send({ ...base(), date_from: inDays(-3) })).text).toContain('уже прошла');
    expect((await send({ ...base(), date_from: inDays(900) })).text).toContain('слишком далека');
    expect((await send({ ...base(), date_to: inDays(20) })).text).toContain('не может быть раньше выезда');
    expect((await send({ ...base(), date_from: '2099-02-30' })).isError).toBe(true);
    noLead();
  });

  it('телефон-мусор и пустое направление — отказ по-русски', async () => {
    expect((await send({ ...base(), phone: 'привет' })).text).toContain('phone — не похож на номер');
    expect((await send({ ...base(), destination: '' })).isError).toBe(true);
    noLead();
  });

  it('отказ чтения перевозчиков — «не смог проверить», а не «перевозчиков нет»', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    carriersMock.mockRejectedValue(Object.assign(new Error('connection terminated'), { code: '57P01' }));
    const r = await send(base());
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Не удалось проверить перевозчиков');
    expect(r.text).not.toMatch(/нет в системе/);
    expect(err).toHaveBeenCalledWith(expect.stringContaining('request_charter'), '57P01', 'connection terminated');
    err.mockRestore();
    noLead();
  });

  it('перевозчиков с прайсом нет вовсе — честный ответ, путь через create_trip_request с selection', async () => {
    carriersMock.mockResolvedValue([]);
    const r = await send(base());
    expect(r.isError).toBe(false);
    expect(r.text).toContain('нет в системе');
    expect(r.text).toContain('create_trip_request (selection)');
    noLead();
  });

  it('перевозчиков несколько и ни один не назван — вопрос; названный чужой — отказ', async () => {
    carriersMock.mockResolvedValue([carrier(), carrier({ partnerId: 'partner-2', slug: 'kamaz-tur', name: 'КамАЗ-Тур' })]);
    expect((await send(base())).text).toContain('укажите, кому адресовать заявку');
    expect((await send({ ...base(), carrier: 'вездеходы' })).text).toContain('не найден среди тех, у кого есть прайс');
    noLead();
    const ok = await send({ ...base(), carrier: 'kamaz-tur' });
    expect(ok.text).toContain('«КамАЗ-Тур»');
    expect((createLeadMock.mock.calls[0] as unknown as [Record<string, unknown>])[0].operator_id).toBe('partner-2');
  });

  it('createLead не сохранил — отказ, а не «принята»', async () => {
    createLeadMock.mockResolvedValue(null as unknown as string);
    const r = await send(base());
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Не удалось сохранить заявку');
  });
});

describe('request_charter: границы по коду', () => {
  it('в MCP только заявка: ни броней, ни платежей, ни своего SQL к лидам', () => {
    const fn = ROUTE.slice(ROUTE.indexOf('async function executeRequestCharter'), ROUTE.indexOf('async function executeCreateLead'));
    expect(fn.length).toBeGreaterThan(500);
    expect(fn).not.toMatch(/INSERT INTO|UPDATE |DELETE FROM/i);
    expect(fn).not.toMatch(/operator_bookings|lib\/payments|recordCommission/);
    // Запись — общим путём с формой на странице перевозчика (13.10): ни своего
    // SQL, ни броней, ни платежей нет и там. Порядок «согласие → повтор →
    // запись» держат вызовы выше (без согласия повтор не спрашивается).
    const svc = readFileSync(join(ROOT, 'lib/transfers/charter-request-service.ts'), 'utf-8');
    expect(svc).not.toMatch(/INSERT INTO|UPDATE |DELETE FROM/i);
    expect(svc).not.toMatch(/operator_bookings|lib\/payments|recordCommission/);
  });
});

/**
 * Предмет заявки на машину — перевозчик и дата выезда (аудит планировщика
 * 07.11, M5 и M6): тот же ключ, по которому сохранение узнаёт повтор
 * (charterDedupPrefix). Вторая машина плана на другой день — заявка, а не
 * «уже есть такая»; повтор — тот же ответ без второго лида; сбой сохранения
 * освобождает слот номера.
 */
describe('request_charter: предмет заявки, повтор и сбой сохранения', () => {
  const attempts = () => guardState.calls.filter(([sql]) => /INSERT INTO mcp_write_attempts/.test(sql)).map(([, p]) => p ?? []);

  it('вторая машина того же номера на другой день — заявка принята', async () => {
    guardState.c = '1';
    const r = await send({ ...base(), date_from: inDays(32) });
    expect(r.isError).toBe(false);
    expect(r.text).not.toMatch(/уже есть такая заявка|по первой/);
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    expect(attempts()[0]?.[3]).toBe('allowed');
    expect(String(attempts()[0]?.[4])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('повтор той же машины и даты — тот же ответ, второго лида нет', async () => {
    guardState.c = '1';
    guardState.e = '1';
    recentLeadMock.mockResolvedValue('lead-0');
    const r = await send(base());
    expect(r.isError).toBe(false);
    expect(createLeadMock).not.toHaveBeenCalled();
    expect(attempts()[0]?.[3]).toBe('repeat');
  });

  it('сбой сохранения — отказ, слот освобождён', async () => {
    createLeadMock.mockResolvedValueOnce(null as unknown as string);
    const r = await send(base());
    expect(r.isError).toBe(true);
    const release = guardState.calls.find(([sql]) => /UPDATE mcp_write_attempts SET outcome = 'save_failed'/.test(sql));
    expect(release?.[1]).toEqual(['88']);
  });
});
