/**
 * Сторож: заявка уходит с планом целиком (#2304, шаг 2).
 *
 * Из /planner в лид шли названия дней (`day_plan`) — без состава группы,
 * уровня, туров и цен, и этих полей не читал никто. MCP-заявка по плану Кузьмича
 * уходила одним комментарием. Теперь одна сводка (lib/planner/plan-for-lead):
 * её шлют /planner и MCP по plan_id, читают карточка лида в админке и
 * уведомление в Телеграм — одними словами.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let DRAFT: unknown = { kind: 'missing' };
const loadDraft = vi.fn(async () => DRAFT);
vi.mock('@/lib/planner/plan-drafts', () => ({
  loadDraft: (id: string) => loadDraft(id),
  isDraftId: (raw: string | undefined) => typeof raw === 'string' && /^[0-9a-f-]{36}$/.test(raw),
}));

import { planForLead, planLeadLines, asPlanForLead, type PlanLeadInputDay } from '@/lib/planner/plan-for-lead';
import { estimateGroup } from '@/lib/planner/estimate';
import { planFromDraft, planSourceFields, planAttachNote } from '@/lib/leads/plan-from-draft';
import { notifyAdminNewLead } from '@/lib/notifications/telegram-channel';
import { LISTED_REQUEST_TOOL_NAMES, PUBLIC_MCP_TOOLS, } from '@/lib/mcp/public-tools';

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');
const plain = (s: string) => s.replace(/ /g, ' ');

const day = (n: number, type: PlanLeadInputDay['type'], extra: Partial<PlanLeadInputDay> = {}): PlanLeadInputDay => ({
  day: n, type, zone: 'western', title: `День ${n}`, priceFrom: 0, priceTo: 0, ...extra,
});
const DAYS: PlanLeadInputDay[] = [
  day(1, 'arrival', { zone: 'avachinsky', title: 'Прилёт' }),
  day(2, 'activity', {
    title: 'Недельный рыболовный тур', realPrice: 196000, availableDate: '2027-08-03',
    realTour: { tourId: '11', priceUnit: 'per_tour', maxParticipants: 8, lodgingIncluded: true, operatorName: 'Камчатская рыбалка' },
  }),
  day(3, 'activity', { title: 'Недельный рыболовный тур — день 2 из 7', realTour: { tourId: '11', priceUnit: 'per_tour', lodgingIncluded: true } }),
  day(4, 'activity', {
    zone: 'avachinsky', title: 'Вулкан Плоский Толбачик',
    priceMissing: 'Для группы из 3 чел. цену называет оператор отдельно: оставьте заявку, и он пришлёт её.',
    realTour: { tourId: '41', priceUnit: 'per_person', maxParticipants: 15, lodgingIncluded: null, operatorName: 'Край Вулканов' },
  }),
  day(5, 'departure', { zone: 'avachinsky', title: 'Вылет' }),
];
const PROFILE = { adults: 2, children: [6], budgetTier: 'comfort' as const, tripOrigin: 'visitor' as const, arrivalDate: '2027-08-02' };

describe('сводка плана для заявки', () => {
  const plan = planForLead(DAYS, PROFILE);

  it('состав, уровень, откуда едут, дата начала', () => {
    expect(plan).toMatchObject({ v: 1, party: { adults: 2, children: [6] }, budget_tier: 'comfort', trip_origin: 'visitor', arrival: '2027-08-02' });
  });

  it('у дня — дата, у тура — оператор, цена с единицей или причина, что цены нет', () => {
    expect(plan.days.map((d) => d.date)).toEqual(['2027-08-02', '2027-08-03', '2027-08-04', '2027-08-05', '2027-08-06']);
    expect(plan.days[1]!.tour).toEqual({ id: '11', operator: 'Камчатская рыбалка', price: 196000, unit: 'per_tour', available_date: '2027-08-03' });
    expect(plan.days[2]).toMatchObject({ continues_tour: true });
    expect(plan.days[2]!.tour).toBeUndefined();
    expect(plan.days[3]!.tour).toMatchObject({ id: '41', price_missing: expect.stringMatching(/цену называет оператор/) });
    expect(plan.days[3]!.tour!.price).toBeUndefined();
  });

  it('смета — та же формула, что на экране', () => {
    const e = estimateGroup(DAYS, PROFILE);
    expect(plan.estimate.total).toEqual(e.total);
    expect(plan.estimate.per_person).toEqual(e.perPerson);
    expect(plan.estimate.unpriced).toEqual(e.unpriced);
    expect(plan.estimate.lines).toHaveLength(e.lines.length);
  });

  it('персональных данных в сводке нет', () => {
    expect(JSON.stringify(plan)).not.toMatch(/"(name|phone|email)"/);
  });

  it('словами: состав, смета и туры по дням', () => {
    const lines = planLeadLines(plan).map(plain);
    expect(lines[0]).toBe('Группа: 2 взр., ребёнок 6 лет · 02.08–06.08 · уровень «комфорт»');
    // Только цены туров (14.11, «5 -1»): тур за группу 196 000 ₽; тур без
    // цены, ночи и трансфер — без цены.
    expect(lines[1]).toMatch(/^Цены туров в плане: 196 000 ₽ на группу · без цены: \d+$/);
    expect(Number(/без цены: (\d+)$/.exec(lines[1]!)?.[1])).toBe(plan.estimate.unpriced.length);
    expect(lines).toContain('День 2 (03.08): «Недельный рыболовный тур» (ID11), Камчатская рыбалка, 196 000 ₽/группа, свободно с 03.08');
    expect(lines).toContain('День 4 (05.08): «Вулкан Плоский Толбачик» (ID41), Край Вулканов, цену называет оператор');
    expect(lines.some((l) => l.includes('день 2 из 7'))).toBe(false);
  });

  // Разбор планера 14.11 (Кузьмич/MCP-7): план без туров доходил до
  // менеджера и в Телеграм одной сметой — без дат поездки и без дней; строка
  // «мест нет в ваши даты» терялась.
  it('даты поездки, дни без тура и «в этот день мест нет» — словами', () => {
    const noTours = planForLead([
      day(1, 'arrival', { zone: 'avachinsky', title: 'Прилёт' }),
      day(2, 'activity', { zone: 'avachinsky', title: 'Вулканы — Авачинская зона', priceFrom: 5000, priceTo: 15000 }),
      day(3, 'rest', { zone: 'avachinsky', title: 'День отдыха' }),
      day(4, 'activity', {
        zone: 'avachinsky', title: 'Горелый', realPrice: 15000, availability: 'none', availableDate: '2027-07-15',
        realTour: { tourId: '12', priceUnit: 'per_person', lodgingIncluded: false },
      }),
      day(5, 'activity', {
        zone: 'avachinsky', title: 'Мутновский', realPrice: 9000, availability: 'none',
        realTour: { tourId: '13', priceUnit: 'per_person', lodgingIncluded: false },
      }),
      day(7, 'departure', { zone: 'avachinsky', title: 'Вылет' }),
    ], { ...PROFILE, arrivalDate: '2027-07-10', departureDate: '2027-07-16' });
    const lines = planLeadLines(noTours).map(plain);
    expect(lines[0]).toBe('Группа: 2 взр., ребёнок 6 лет · 10.07–16.07 · уровень «комфорт»');
    expect(lines).toContain('День 2 (11.07): «Вулканы — Авачинская зона» — без тура');
    expect(lines.some((l) => l.startsWith('День 3'))).toBe(false);
    expect(lines.find((l) => l.startsWith('День 4'))).toMatch(/в этот день мест нет, ближайшая свободная — 15\.07$/);
    expect(lines.find((l) => l.startsWith('День 5'))).toMatch(/в этот день мест нет$/);
  });

  it('отъезд не назван — последний день плана', () => {
    expect(plan.departure).toBe('2027-08-06');
  });

  it('чужую форму не принимает за план', () => {
    expect(asPlanForLead(plan)).toBe(plan);
    expect(asPlanForLead(null)).toBeNull();
    expect(asPlanForLead({ days: [] })).toBeNull();
    expect(asPlanForLead([{ day: 1, title: 'x' }])).toBeNull();
  });
});

describe('MCP: план по plan_id', () => {
  const ID = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';
  beforeEach(() => { loadDraft.mockClear(); });

  it('приложен — сводка и номер плана в source_data, агенту говорить нечего', async () => {
    DRAFT = { kind: 'found', draft: { id: ID, revision: 1, days: DAYS, params: {
      interests: ['fishing'], arrivalDate: '2027-08-02', departureDate: '2027-08-06', adults: 3, children: [], budgetTier: 'economy',
    } } };
    const a = await planFromDraft(ID);
    expect(a.kind).toBe('attached');
    const fields = planSourceFields(a) as { plan_id: string; plan: { party: unknown; budget_tier: string } };
    expect(fields.plan_id).toBe(ID);
    expect(fields.plan.party).toEqual({ adults: 3, children: [] });
    expect(fields.plan.budget_tier).toBe('economy');
    expect(planAttachNote(a)).toBe('');
  });

  // Аудит планировщика 07.11 (M7): факты плана — умолчания для заявок на
  // жильё, машину, прокат и поездку целиком. Дата тура — его ПЕРВЫЙ день:
  // недельный рыболовный тур со дня 2 стоит и на дне 3, заявка — на день 2.
  it('факты плана: даты поездки, люди со взрослыми и детьми, первый день каждого тура', async () => {
    DRAFT = { kind: 'found', draft: { id: ID, revision: 1, days: DAYS, params: {
      interests: ['fishing'], arrivalDate: '2027-08-02', departureDate: '2027-08-06', adults: 2, children: [6], budgetTier: 'comfort',
    } } };
    const a = await planFromDraft(ID);
    expect(a.kind === 'attached' && a.facts).toEqual({
      arrivalDate: '2027-08-02', departureDate: '2027-08-06', people: 3,
      tourDates: { '11': '2027-08-03', '41': '2027-08-05' },
      tourDateNotes: {}, tourNoFree: {},
    });
  });

  // Разбор планера 14.11 (Кузьмич/MCP-1): дата заявки — не день плана, где у
  // тура мест нет, а его ближайшая свободная дата; нет её — дата не берётся.
  it('факты плана: в день плана мест нет — ближайшая свободная дата или ничего', async () => {
    const days = DAYS.map((d) => d.realTour?.tourId === '11' ? { ...d, availability: 'none' as const, availableDate: '2027-08-04' }
      : d.realTour?.tourId === '41' ? { ...d, availability: 'none' as const } : d);
    DRAFT = { kind: 'found', draft: { id: ID, revision: 1, days, params: {
      interests: ['fishing'], arrivalDate: '2027-08-02', departureDate: '2027-08-06', adults: 2, children: [6], budgetTier: 'comfort',
    } } };
    const a = await planFromDraft(ID);
    if (a.kind !== 'attached') throw new Error(a.kind);
    expect(a.facts.tourDates).toEqual({ '11': '2027-08-04' });
    expect(a.facts.tourDateNotes['11']).toBe('дата тура — 2027-08-04: в день плана 2027-08-03 мест нет, взята ближайшая свободная');
    expect(a.facts.tourNoFree).toEqual({ '41': '2027-08-05' });
  });

  it('плана нет — заявка без плана, и агент это слышит', async () => {
    DRAFT = { kind: 'missing' };
    const a = await planFromDraft(ID);
    expect(planSourceFields(a)).toEqual({});
    expect(planAttachNote(a)).toMatch(/не найден .* заявка принята без плана/);
  });

  it('база не ответила — заявка без плана, номер плана записан', async () => {
    DRAFT = { kind: 'failed' };
    const a = await planFromDraft(ID);
    expect(planSourceFields(a)).toEqual({ plan_id: ID });
    expect(planAttachNote(a)).toMatch(/не прочитался/);
  });

  it('не ID вовсе — в базу не ходит; нет plan_id — нет и разговора о плане', async () => {
    expect((await planFromDraft('мой план')).kind).toBe('missing');
    expect(loadDraft).not.toHaveBeenCalled();
    const none = await planFromDraft(undefined);
    expect(planSourceFields(none)).toEqual({});
    expect(planAttachNote(none)).toBe('');
  });
});

describe('уведомление в Телеграм несёт план', () => {
  const fetchMock = vi.fn();
  const OLD_ENV = { ...process.env };
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal('fetch', fetchMock);
    process.env.TELEGRAM_BOT_TOKEN = 'test-token';
    process.env.TELEGRAM_CHAT_ID = '123';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...OLD_ENV };
  });

  it('состав, смета и туры — те же строки, что в админке, с экранированием', async () => {
    const plan = planForLead(DAYS.map((d) => (d.day === 2 ? { ...d, title: 'Тур <b>опасный</b>' } : d)), PROFILE);
    await notifyAdminNewLead({
      id: 'lead-plan', name: 'Тест', phone: '+70000000000', comment: null, routeTitle: null, sourceUrl: null,
      score: 60, labelRu: 'Тёплый', sourceData: { source: 'trip_planner', plan },
    });
    const body = plain(fetchMock.mock.calls.map((c) => String((c[1] as RequestInit | undefined)?.body ?? '')).join('\n'));
    expect(body).toContain('Группа: 2 взр., ребёнок 6 лет');
    expect(body).toMatch(/Цены туров в плане: [\d ]+ ₽ на группу/);
    expect(body).toContain('цену называет оператор');
    expect(body).not.toContain('<b>опасный</b>');
  });
});

describe('связка: производители и потребители сводки', () => {
  it('/planner шлёт план целиком вместо названий дней', () => {
    // Что план уходит целиком, с выбранным и с тем, что ещё нужно, — рендером:
    // tests/unit/planner-save-share.test.tsx (дни, просьбы) и
    // tests/unit/planner-plan-choices-ui.test.tsx (жильё). Здесь — запрет.
    const c = read('app/planner/_PlannerClient.tsx');
    expect(c).not.toMatch(/day_plan:/);
  });

  it('админка показывает план теми же словами', () => {
    const c = read('app/hub/admin/leads/_LeadsClient.tsx');
    expect(c).toMatch(/asPlanForLead\(sd\.plan\)/);
    expect(c).toMatch(/planLeadLines\(plan\)/);
  });

  // С аудита планировщика 07.11 (M7) план принимают все шесть записей, а
  // не две: жильё, машина, прокат и поездка целиком — тоже. Поведение каждой
  // держат mcp-plan-id-writes (через POST) и agent-trip-request; здесь —
  // объявление в схеме, которую видит агент.
  it('MCP: заявка объявляет plan_id', () => {
    for (const name of LISTED_REQUEST_TOOL_NAMES) {
      const tool = PUBLIC_MCP_TOOLS.find((t) => t.name === name);
      expect((tool?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties, name).toHaveProperty('plan_id');
    }
    expect(LISTED_REQUEST_TOOL_NAMES).toHaveLength(1);
  });
});

describe('заявка, сохранённая до 14.11 (слово владельца «5 -1»)', () => {
  it('итог с прежними вилками не показывается: только цены туров', () => {
    // Сводка того времени: итог 260 000 — 360 000 ₽ складывал тур 196 000 ₽
    // с ночами, трансфером и днями «по средним ценам» из кода.
    const old = {
      v: 1 as const, party: { adults: 2, children: [] }, budget_tier: 'comfort' as const, trip_origin: 'visitor' as const,
      arrival: '2027-08-02', days: [],
      estimate: { people: 2, total: [260000, 360000] as [number, number], per_person: [130000, 180000] as [number, number], from_tours: [196000, 196000] as [number, number], lines: [], unpriced: [] },
    };
    const lines = planLeadLines(old).map(plain);
    expect(lines[1]).toBe('Цены туров в плане: 196 000 ₽ на группу');
    expect(lines.join('\n')).not.toMatch(/260 000|360 000|130 000/);
  });

  it('без строк и итога туров — «цен туров нет», а не сбой', () => {
    const bare = { v: 1, party: { adults: 2, children: [] }, budget_tier: 'comfort', days: [], estimate: { total: [1, 2], per_person: [1, 1], unpriced: [] } };
    expect(planLeadLines(bare as unknown as Parameters<typeof planLeadLines>[0]).map(plain)[1]).toBe('Цен туров в плане нет');
  });
});
