/**
 * Сценарии планировщика на подменённом хранилище (аудит планировщика 07.11).
 *
 * Настоящий recommendTrip, туры и маршруты — из подмены, без сети, базы и
 * моделей. Файл растёт вместе с волнами аудита (раздел 5, волна 5): каждый
 * сценарий держит инвариант плана, а не текст исходника.
 *
 * Даты — июль следующего года от сегодняшнего дня: вулканы в сезоне, а тест
 * с зашитой датой — бомба.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

interface Tour {
  tourId: string; title: string; durationHours: number | null; zone: string; activityType: string;
  basePrice?: number; minParticipants?: number | null; maxParticipants?: number | null;
}
/** Туры по паре «зона:активность» — свои в каждом сценарии. */
let TOURS: Record<string, Tour[]> = {};
/** Строки тревог платформы — то, что читает `FROM safety_alerts`. */
let ALERT_ROWS: Array<{ id: string; zone: string; severity: string; title: string; message: string; source: string }> = [];

function realTour(t: Tour) {
  return {
    tourId: t.tourId, title: t.title, shortDescription: null,
    operatorName: 'Оператор', operatorSlug: 'op', operatorRating: 0, operatorReviewCount: 0,
    operatorVerified: true, tourRating: null, tourReviewCount: 0, basePrice: t.basePrice ?? 10000, priceUnit: 'per_person',
    maxParticipants: t.maxParticipants === undefined ? 10 : t.maxParticipants,
    minParticipants: t.minParticipants === undefined ? 1 : t.minParticipants,
    durationHours: t.durationHours, multiDayCount: null, difficulty: null,
    weatherDependent: false, seasonStart: null, seasonEnd: null, included: null,
    lat: 53, lng: 158, zone: t.zone, activityType: t.activityType,
  };
}

vi.mock('@/lib/planner/data', () => ({
  createPlannerCache: () => new Map(),
  fetchRealToursForZone: vi.fn(async (zone: string, act: string, limit: number) =>
    (TOURS[`${zone}:${act}`] ?? []).slice(0, limit).map(realTour)),
  // Места есть на каждый день окна: сценарии здесь — про дни, не про места.
  fetchAvailabilityForTour: vi.fn(async (_tourId: string, from: string, to: string) => {
    const out = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
      out.push({ date: new Date(t).toISOString().slice(0, 10), availableSlots: 10, bookedSlots: 0, remaining: 10, priceOverride: null });
    }
    return out;
  }),
  fetchZoneCapacity: vi.fn(async () => ({ tourCount: 0, totalSlots: 0, totalBooked: 0, utilizationPercent: null })),
  fetchContingencyAlternatives: vi.fn(async () => []),
  fetchReviewSignals: vi.fn(async () => null),
  fetchActivitiesBookableInMonth: vi.fn(async () => new Set<string>()),
  fetchActivitiesOnRequest: vi.fn(async () => new Set<string>()),
  fetchTourKeepsSchedule: vi.fn(async () => true),
  fetchSelfSafety: vi.fn(async () => new Map()),
}));
vi.mock('@/lib/planner/place-load', () => ({
  fetchCandidateLoads: vi.fn(async () => new Map()),
  fetchTourLoads: vi.fn(async () => new Map()),
}));
vi.mock('@/lib/planner/intelligence', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/planner/intelligence')>();
  return { ...real, fetchForecastDays: vi.fn(async () => ({ ok: false, reason: 'test' })) };
});
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: vi.fn(async () => '') }));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: () => null }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async (sql: string) => ({ rows: String(sql).includes('FROM safety_alerts') ? ALERT_ROWS : [] })) } }));

import { callAIWithModelDirect } from '@/lib/ai/providers';
import { recommendTrip, unservedInterestMessage, type TripProfile } from '@/lib/planner/engine';
import { fetchRealToursForZone } from '@/lib/planner/data';
import { tourPlanSpan } from '@/lib/planner/tour-span';
import { ACTIVITY_CONSTRAINTS, ACTIVITY_NAMES } from '@/lib/planner/constants';

const NEXT_JULY = new Date().getUTCFullYear() + 1;
const profile = (days: number, interests: string[]): TripProfile => ({
  interests,
  arrivalDate: `${NEXT_JULY}-07-10`,
  departureDate: new Date(Date.parse(`${NEXT_JULY}-07-10T00:00:00Z`) + (days - 1) * 86_400_000).toISOString().slice(0, 10),
  adults: 2,
  children: [],
  fitnessLevel: 'moderate',
  budgetTier: 'comfort',
});

/** Сколько дней плана занимает каждый поставленный тур. */
function daysByTour(rec: Awaited<ReturnType<typeof recommendTrip>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of rec.days) {
    const id = d.realTour?.tourId;
    if (id) out.set(String(id), (out.get(String(id)) ?? 0) + 1);
  }
  return out;
}

beforeEach(() => { TOURS = {}; ALERT_ROWS = []; });

describe('E1: многодневный тур не режется на краю блока (волна 3.1)', () => {
  // Проба 6.4 C аудита: 7 дней, вулканы, туры на 1, 2 и 3 дня. До 3.1 тур
  // на три дня вставал днём 5, «день 2 из 3» — днём 6, третьего дня не было,
  // а цена в смете оставалась полной: проверка длины сравнивала тур с блоком
  // целиком, а не с остатком.
  const ONE: Tour = { tourId: 't-1', title: 'Вулкан за день', durationHours: 10, zone: 'avachinsky', activityType: 'volcano' };
  const TWO: Tour = { tourId: 't-2', title: 'Два вулкана', durationHours: 48, zone: 'avachinsky', activityType: 'volcano' };
  const THREE: Tour = { tourId: 't-3', title: 'Три вулкана', durationHours: 72, zone: 'avachinsky', activityType: 'volcano' };

  it('каждый поставленный тур — всеми своими днями; не вошедший — назван', async () => {
    TOURS['avachinsky:volcano'] = [ONE, TWO, THREE];
    const rec = await recommendTrip(profile(7, ['volcano']));
    const placed = daysByTour(rec);
    for (const t of [ONE, TWO, THREE]) {
      const span = tourPlanSpan(t.durationHours, null) ?? 1;
      const n = placed.get(t.tourId) ?? 0;
      expect([0, span], `${t.title}: в плане ${n} дн. из ${span}`).toContain(n);
    }
    // «Состав N туров не заполнен» считает туры, а не их дни.
    const lodging = rec.warnings.find((w) => w.message.startsWith('Состав '));
    const n = placed.size;
    expect(lodging?.message).toContain(n === 1 ? 'Состав одного тура' : `Состав ${n} туров`);
    expect(lodging?.message).toContain('искать его на эти ночи не нужно');
    expect(lodging?.severity).toBe('important');
    // Не вошедший многодневный тур назван словами, а не пропал молча.
    const missing = [ONE, TWO, THREE].filter((t) => !placed.has(t.tourId) && (tourPlanSpan(t.durationHours, null) ?? 1) > 1);
    const text = rec.warnings.map((w) => w.message).join('\n');
    for (const t of missing) expect(text).toContain(t.title);
  });

  it('цены туров на человека — ровно по поставленным турам: цена тура без его дней не считается', async () => {
    TOURS['avachinsky:volcano'] = [ONE, TWO, THREE];
    const rec = await recommendTrip(profile(7, ['volcano']));
    const placedTours = daysByTour(rec).size;
    // День без тура (с 08.11 блок не закрывается на туре длиннее остатка и
    // ставит общий день интереса) — без цены: её называет исполнитель (14.11,
    // слово владельца «5 -1»). До этого он шёл в сумму справочной вилкой.
    const notTour = rec.days.filter((d) => d.type === 'activity' && !d.realTour);
    expect(rec.priceBreakdown.activityPricing.open).toBe(notTour.length);
    for (const d of rec.days.filter((x) => !x.realTour)) expect([d.priceFrom, d.priceTo], `день ${d.day}`).toEqual([0, 0]);
    // У каждого тура цена 10 000 ₽ за человека; не поставленный тур в сумму не
    // входит; дни прилёта, отдыха и отъезда цены не несут.
    expect(rec.priceBreakdown.tours).toEqual([placedTours * 10000, placedTours * 10000]);
  });
});

describe('E3: минимум группы (волна 3.3)', () => {
  // Проба C аудита: один человек на туре с минимумом 4 — без единого слова.
  it('группа меньше минимума тура — день говорит «нужен набор группы»; дотягивает — молчит', async () => {
    TOURS['avachinsky:volcano'] = [{ tourId: 't-min', title: 'Вулкан с набором', durationHours: 10, zone: 'avachinsky', activityType: 'volcano', minParticipants: 4 }];
    const solo = await recommendTrip({ ...profile(4, ['volcano']), adults: 1 });
    const day = solo.days.find((d) => d.realTour?.tourId === 't-min');
    expect(day?.dayWarnings[0]).toBe('Нужен набор группы: участников у вас 1, и этого может не хватить для выезда. Выезд подтверждает оператор.');

    const four = await recommendTrip({ ...profile(4, ['volcano']), adults: 4 });
    const day4 = four.days.find((d) => d.realTour?.tourId === 't-min');
    expect(day4?.dayWarnings.some((w) => w.startsWith('Нужен набор группы'))).toBe(false);
    // Минимум доезжает до дня: правка состава пересчитает строку.
    expect(day4?.realTour?.minParticipants).toBe(4);
  });
});

describe('E5: туры зоны — в окне поездки (волна 3.5)', () => {
  it('движок просит туры зоны с окном дат поездки — каждый раз: и оценка зоны, и блок дней', async () => {
    TOURS['avachinsky:volcano'] = [{ tourId: 't-1', title: 'Вулкан за день', durationHours: 10, zone: 'avachinsky', activityType: 'volcano' }];
    const p = profile(4, ['volcano']);
    vi.mocked(fetchRealToursForZone).mockClear();
    await recommendTrip(p);
    const calls = vi.mocked(fetchRealToursForZone).mock.calls;
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) expect(call[4], `вызов ${call[0]}:${call[1]}:${call[2]}`).toEqual({ from: p.arrivalDate, to: p.departureDate });
  });
});

describe('E8: зима и пустой план (волна 3.6)', () => {
  // Проба 6.4 E аудита: январь, вулканы, рыбалка, треккинг — дней нет, а
  // смета показывала трансфер аэропорта и не говорила, что доступно.
  const winter = (): TripProfile => ({
    ...profile(7, ['volcano', 'fishing', 'trekking']),
    arrivalDate: `${NEXT_JULY}-01-15`, departureDate: `${NEXT_JULY}-01-21`,
  });

  it('дней нет — смета пустая, а «Важно» называет, что доступно в этом месяце', async () => {
    const rec = await recommendTrip(winter());
    expect(rec.days).toHaveLength(0);
    expect(rec.priceBreakdown.tours).toEqual([0, 0]);
    expect(rec.priceBreakdown.activityPricing).toEqual({ tourPriced: 0, open: 0, excluded: 0, unpriced: 0 });
    const line = rec.warnings.find((w) => w.message.startsWith('В эти даты план не собрался'));
    expect(line?.severity).toBe('important');
    const listed = line!.message.split('доступны: ')[1]!.split(' — ')[0]!.split(', ').sort();
    const january = Object.entries(ACTIVITY_CONSTRAINTS).filter(([, c]) => c.months.includes(1)).map(([a]) => ACTIVITY_NAMES[a] ?? a).sort();
    expect(listed).toEqual(january);
    for (const asked of ['volcano', 'fishing', 'trekking']) expect(listed).not.toContain(ACTIVITY_NAMES[asked]);
  });

  it('даты наоборот — строки «все просьбы вне сезона» нет: причина другая', async () => {
    const rec = await recommendTrip({ ...winter(), departureDate: `${NEXT_JULY}-01-10` });
    expect(rec.days).toHaveLength(0);
    expect(rec.warnings.some((w) => w.message.startsWith('В эти даты план не собрался'))).toBe(false);
  });
});

describe('E9: вертолётный выезд в Северную зону — из города (волна 3.7)', () => {
  // Проба 6.4 D аудита: 7 дней, гейзеры — дни в Северной зоне, резерв, вылет
  // и критическое «дня на возвращение в Петропавловск нет». Ребро графа
  // Северная → Авачинская дня не требует: вертолёт возвращается в тот же день.
  it('ни пустого «дня возвращения», ни ложной тревоги; ночи — в городе', async () => {
    TOURS['northern:geyser'] = [{ tourId: 't-geo', title: 'Долина гейзеров на вертолёте', durationHours: 9, zone: 'northern', activityType: 'geyser' }];
    const rec = await recommendTrip(profile(7, ['geyser']));
    expect(rec.days.some((d) => d.zone === 'northern')).toBe(true);
    expect(rec.days.some((d) => d.title.startsWith('Возвращение: Северная зона'))).toBe(false);
    expect(rec.warnings.some((w) => w.message.includes('дня на возвращение в Петропавловск в нём нет'))).toBe(false);
  });
});

describe('S4: тревоги — только по зонам, куда план пошёл (волна 3.7)', () => {
  it('тревога о Западной зоне в плане по Авачинской не выводится; своя зона и «весь край» — выводятся', async () => {
    TOURS['avachinsky:volcano'] = [{ tourId: 't-1', title: 'Вулкан за день', durationHours: 10, zone: 'avachinsky', activityType: 'volcano' }];
    ALERT_ROWS = [
      { id: 'a-w', zone: 'western', severity: 'important', title: 'Паводок на Опале', message: 'Броды закрыты', source: 'МЧС' },
      { id: 'a-a', zone: 'avachinsky', severity: 'important', title: 'Пепел над Авачей', message: 'Выход ограничен', source: 'KVERT' },
      { id: 'a-all', zone: 'all', severity: 'info', title: 'Штормовое', message: 'Ветер по краю', source: 'МЧС' },
    ];
    const rec = await recommendTrip(profile(4, ['volcano']));
    expect(new Set(rec.days.map((d) => d.zone))).toEqual(new Set(['avachinsky']));
    const text = rec.warnings.filter((w) => w.type === 'mchs').map((w) => w.message).join('\n');
    expect(text).not.toContain('Паводок на Опале');
    expect(text).toContain('Пепел над Авачей');
    expect(text).toContain('Штормовое');
  });

  it('зона-кандидат, не вошедшая в план, тревоги не даёт', async () => {
    // Три дня, вулкан и рыбалка: Западная — кандидат по рыбалке, но связка
    // «туда, день там, обратно» в два свободных дня не влезает. До 07.11
    // тревога шла по кандидатам и называла паводок в зоне, куда план не едет.
    TOURS['avachinsky:volcano'] = [{ tourId: 't-1', title: 'Вулкан за день', durationHours: 10, zone: 'avachinsky', activityType: 'volcano' }];
    TOURS['western:fishing'] = [{ tourId: 't-f', title: 'Рыбалка на Опале', durationHours: 10, zone: 'western', activityType: 'fishing' }];
    ALERT_ROWS = [
      { id: 'a-w', zone: 'western', severity: 'important', title: 'Паводок на Опале', message: 'Броды закрыты', source: 'МЧС' },
    ];
    const rec = await recommendTrip(profile(3, ['volcano', 'fishing']));
    expect(rec.zones.some((z) => z.zone === 'western')).toBe(true);
    expect(rec.days.some((d) => d.zone === 'western')).toBe(false);
    const text = rec.warnings.filter((w) => w.type === 'mchs').map((w) => w.message).join('\n');
    expect(text).not.toContain('Паводок на Опале');
  });
});

describe('разбор 08.11: «вулканы», 6 дней, группа, «с оператором»', () => {
  // Живой ответ прода: два длинных тура первыми в очереди закрывали блок
  // вулканов, и «Восхождение на Авачинский», проходившее в этот день, в план
  // не вставало; второй словарь добавлял «треккинг», и группу везли в
  // Восточную зону на день без тура; причина в «Важно» — «дня не нашлось»
  // при свободном дне.
  const LONG: Tour = { tourId: 'long', title: 'Ключевская на 12 дней', durationHours: 288, zone: 'avachinsky', activityType: 'volcano' };
  const AVACHA: Tour = { tourId: 'avacha', title: 'Восхождение на Авачинский', durationHours: 12, zone: 'avachinsky', activityType: 'volcano' };
  const operator = (days: number, interests: string[]): TripProfile => ({ ...profile(days, interests), travelStyle: 'operator', adults: 24 });

  it('тур длиннее поездки не закрывает блок: следующий подходящий тур встаёт', async () => {
    TOURS['avachinsky:volcano'] = [LONG, AVACHA];
    const rec = await recommendTrip(operator(6, ['volcano']));
    expect(daysByTour(rec).has('avacha')).toBe(true);
    expect(rec.warnings.map((w) => w.message).join('\n')).not.toMatch(/«вулканы» в этот план не вош/);
  });

  it('«с оператором» в зону без единого тура не едут — и это названо', async () => {
    // Туров треккинга нет нигде, дней на заход в Восточную зону хватает.
    const rec = await recommendTrip(operator(9, ['trekking']));
    expect(rec.days.filter((d) => d.type === 'travel')).toEqual([]);
    expect(rec.days.some((d) => d.zone === 'eastern')).toBe(false);
    const text = rec.warnings.map((w) => w.message).join('\n');
    expect(text).toMatch(/Восточная зона в план не вошла: туров операторов там под запрос «треккинг» в ваши даты нет/);
  });

  it('«в план не вошла» с несколькими интересами склеивает их по-русски без «;»', async () => {
    const rec = await recommendTrip(operator(9, ['hot_spring', 'sea']));
    const msg = rec.warnings.find((w) => w.message.includes('Восточная зона в план не вошла'))?.message ?? '';
    expect(msg).toContain('под запросы «горячие источники» и «море» в ваши даты нет');
    expect(msg).not.toContain(';');
  });

  it('интерес без дня — с настоящей причиной; «дня не нашлось» — только когда дня правда нет', () => {
    const why = unservedInterestMessage('вулканы', ['«Ключевская на 12 дней» — 12 дн., длиннее оставшихся дней поездки'], true);
    expect(why).toBe('Интерес «вулканы» в этот план не вошёл: «Ключевская на 12 дней» — 12 дн., длиннее оставшихся дней поездки. '
      + 'Сдвиньте даты или добавьте дни — тогда соберём заново.');
    expect(unservedInterestMessage('вулканы', [], true)).toMatch(/подходящего тура или маршрута в ваши даты не нашли — свободный день в плане есть/);
    expect(unservedInterestMessage('вулканы', [], true)).not.toMatch(/дня для него не нашлось/);
    expect(unservedInterestMessage('вулканы', [], false)).toMatch(/дня для него не нашлось/);
  });

  it('тур длиннее поездки назван у интереса, которому он принадлежал', async () => {
    TOURS['avachinsky:volcano'] = [LONG];
    const rec = await recommendTrip(operator(6, ['volcano']));
    // Тур длиннее поездки — назван словами; общего дня без тура нет (21.11).
    expect(rec.days.some((d) => d.type === 'activity' && d.activityType === 'volcano' && !d.realTour)).toBe(false);
    expect(rec.warnings.map((w) => w.message).join('\n')).toContain('Ключевская на 12 дней (12 дн.)');
  });

  it('короткая поездка приезжего: «5 дней», а не «5 дня»', async () => {
    TOURS['avachinsky:volcano'] = [AVACHA];
    const rec = await recommendTrip(profile(5, ['volcano']));
    const text = rec.warnings.map((w) => w.message).join('\n');
    expect(text).toContain('5 дней — очень мало для Камчатки');
    expect(text).not.toMatch(/\b5 дня\b/);
  });
});

describe('Б30: подсказка модели не просит рейтинг оператора (#3199)', () => {
  // Рейтинг неоценённого оператора — 0: модель называла туристу «0.0» или
  // сочиняла оценку в «Подробной программе». Имя оператора — да, оценки — нет.
  it('имя оператора в подсказке есть; «(0.0)» и просьбы назвать рейтинг — нет', async () => {
    TOURS['avachinsky:volcano'] = [{ tourId: 't-r', title: 'Вулкан за день', durationHours: 10, zone: 'avachinsky', activityType: 'volcano' }];
    const call = vi.mocked(callAIWithModelDirect);
    call.mockClear();
    await recommendTrip(profile(4, ['volcano']));
    const prompt = call.mock.calls.map((c) => (c[0] as Array<{ content: string }>).map((m) => m.content).join('\n')).join('\n');
    expect(prompt).toContain('оператор: Оператор');
    expect(prompt).not.toMatch(/\(\d\.\d\)/);
    expect(prompt).not.toMatch(/упомяни[^\n]*рейтинг/);
    expect(prompt).toMatch(/оценок и рейтингов не называй/);
  });
});

describe('Сценарии раздела 4 аудита, дописанные 11.11 (#3199)', () => {
  const AVACHA: Tour = { tourId: 't-ava', title: 'Авача за день', durationHours: 10, zone: 'avachinsky', activityType: 'volcano' };

  it('сценарий 10: местный, однодневный выход — один день, без прилёта и без слов о ночах', async () => {
    TOURS['avachinsky:volcano'] = [AVACHA];
    const rec = await recommendTrip({ ...profile(1, ['volcano']), tripOrigin: 'local' });
    expect(rec.days.map((d) => d.type)).toEqual(['activity']);
    expect(rec.days[0]!.realTour?.tourId).toBe('t-ava');
    const text = rec.warnings.map((w) => w.message).join('\n');
    // Ночей у плана нет: ни «проживания в смете нет», ни слов о ночах тура без состава.
    expect(text).not.toMatch(/Проживания в Авачинской зоне в смете нет/);
    expect(text).not.toMatch(/Ночи этих дней стоят в смете/);
  });

  it('сценарий 10, проверка от обратного: у приезжего ночь после дня тура есть — и слово о составе тура остаётся', async () => {
    TOURS['avachinsky:volcano'] = [AVACHA];
    const rec = await recommendTrip(profile(3, ['volcano']));
    expect(rec.warnings.map((w) => w.message).join('\n')).toMatch(/Ночи этих дней стоят в смете строкой проживания/);
  });

  it('сценарий 5: у тура не указана цена — «цену оператор не указал», а не «проверить не удалось»', async () => {
    TOURS['avachinsky:volcano'] = [{ ...AVACHA, tourId: 't-free', title: 'Авача без цены', basePrice: 0 }];
    const rec = await recommendTrip(profile(3, ['volcano']));
    const day = rec.days.find((d) => d.realTour?.tourId === 't-free');
    expect(day?.realPrice).toBeUndefined();
    expect(day?.priceMissing).toBe('Цену тура оператор не указал — её назовёт оператор.');
    expect(rec.priceBreakdown.activityPricing.unpriced).toBe(1);
  });

  it('сценарий 1: рыбалка и вулкан за 5 дней — у тура есть дата, а дальняя зона, не вошедшая в план, названа', async () => {
    TOURS['avachinsky:volcano'] = [AVACHA];
    TOURS['western:fishing'] = [{ tourId: 't-fish', title: 'Рыбалка на западе', durationHours: 10, zone: 'western', activityType: 'fishing' }];
    const rec = await recommendTrip(profile(5, ['fishing', 'volcano']));
    for (const d of rec.days.filter((x) => x.realTour)) expect(d.availableDate, d.title).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const westernPlanned = rec.days.some((d) => d.zone === 'western');
    if (!westernPlanned) {
      expect(rec.warnings.some((w) => w.type === 'zone_days' && /Западная зона в план не вошла/.test(w.message))).toBe(true);
    }
  });
});
