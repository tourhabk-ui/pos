/**
 * Туры по вопросу и датам в данных хода Кузьмича (23.12, слово владельца
 * «исправь ответы Кузьмича целиком»). Прежний блок вопроса не читал: на
 * «Горячие источники на выходные» он отдавал десять ближайших выездов одной
 * компании. Запрос на настоящей базе — tests/integration/public-tour-gate.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const free = vi.fn();
vi.mock('@/lib/tours/nearest-free-date', async (orig) => ({
  ...(await orig<typeof import('@/lib/tours/nearest-free-date')>()),
  loadFreeDatesInWindow: (...a: unknown[]) => free(...a),
}));
const storefront = vi.fn();
vi.mock('@/lib/tours/on-storefront', () => ({ toursOnStorefront: (...a: unknown[]) => storefront(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import { turnToursBlock, TURN_TOURS_CAP, type TurnTourEntry } from '@/lib/kuzmich/turn-tours';
import { tourMatchEntry } from '@/lib/search/tour-match';
import { withPublicTourOutput } from '@/lib/mcp/public-tour-output';
import { VEDAR_SEATS_AGENT_NOTE, VEDAR_SEATS_TAG } from '@/lib/tours/seats-origin';

const NOW = new Date('2026-12-23T00:00:00Z');
interface Spec { title: string; type?: string; company?: string; schedule?: boolean; anyDay?: boolean; season?: [string, string]; brief?: string; days?: number }
const entry = (id: string, s: Spec): [string, TurnTourEntry] => [id, {
  ...tourMatchEntry({ title: s.title, short_description: s.brief ?? null }),
  line: `ID${id}: "${s.title}"`,
  activityType: s.type ?? null,
  hasSchedule: s.schedule ?? true,
  days: s.days,
  seasonStart: s.season?.[0] ?? null,
  seasonEnd: s.season?.[1] ?? null,
  order: { id: Number(id), nearestFreeDate: null, anyDayOpen: s.anyDay ?? false, partnerId: s.company ?? `c${id}` },
}];
const catalog = (...e: Array<[string, TurnTourEntry]>) => new Map(e);
const dates = (byId: Record<string, Array<{ date: string; free: number; vedar?: boolean }>>) =>
  free.mockImplementation(async (ids: string[]) => ({
    state: 'ok',
    byId: new Map(ids.map((id) => [id, (byId[id] ?? []).map((d) => ({ vedar: false, ...d }))])),
  }));

const SPRINGS = entry('1', { title: 'Малкинские источники на день', type: 'thermal' });
const SPRINGS2 = entry('2', { title: 'Купание в кратере', type: 'thermal' });
const FISHING = entry('3', { title: 'Зимняя рыбалка', type: 'fishing' });

beforeEach(() => {
  free.mockReset();
  dates({});
  storefront.mockReset();
  storefront.mockImplementation(async (ids: string[]) => new Set(ids));
});

describe('тур, снятый с витрины, пока каталог лежал в памяти (ревью безопасности 23.12)', () => {
  const ASK = entry('7', { title: 'Источники по заявке', type: 'thermal', schedule: false });
  const without = (...gone: string[]) =>
    storefront.mockImplementation(async (ids: string[]) => new Set(ids.filter((x) => !gone.includes(x))));

  it('вопрос без дат: снятого нет ни строкой, ни в счёте', async () => {
    without('2');
    const block = await turnToursBlock('горячие источники', catalog(SPRINGS, SPRINGS2, FISHING), NOW);
    expect(storefront.mock.calls[0][0]).toEqual(['1', '2']);
    expect(block).toContain('ID1:');
    expect(block).not.toMatch(/ID2|ещё/);
  });

  it('вопрос с датами: снятый тур без календаря не идёт «по заявке», даты его не читаются', async () => {
    without('7');
    dates({ 1: [{ date: '2026-12-26', free: 4 }] });
    const block = await turnToursBlock('горячие источники на выходные', catalog(SPRINGS, ASK), NOW);
    expect(block).toContain('ID1:');
    expect(block).not.toContain('ID7');
    expect((free.mock.calls[0] as [string[]])[0]).toEqual(['1']);
  });

  it('выездов на эти дни нет: снятый не назван и среди «не идут»', async () => {
    without('2');
    const block = await turnToursBlock('горячие источники на выходные', catalog(SPRINGS, SPRINGS2), NOW);
    expect(block).toContain('на эти дни не предлагай');
    expect(block).not.toContain('ID2');
  });

  it('сняты все — блока нет; витрина не прочиталась — так и сказано, туры не названы', async () => {
    without('1', '2');
    expect(await turnToursBlock('горячие источники', catalog(SPRINGS, SPRINGS2), NOW)).toBe('');
    storefront.mockResolvedValue(null);
    const block = await turnToursBlock('горячие источники', catalog(SPRINGS, SPRINGS2), NOW);
    expect(block).toContain('проверить, какие из них сейчас на витрине, не удалось');
    expect(block).not.toMatch(/ID1|ID2/);
  });
});

describe('тема и дни вопроса', () => {
  it('на выходные — туры темы с местами на эти дни; чужой темы и чужих дней нет', async () => {
    dates({ 1: [{ date: '2026-12-26', free: 4 }], 3: [{ date: '2026-12-26', free: 9 }] });
    const block = await turnToursBlock('Горячие источники на выходные', catalog(SPRINGS, SPRINGS2, FISHING), NOW);
    const [ids, from, to] = free.mock.calls[0] as [string[], string, string];
    expect([[...ids].sort(), from, to]).toEqual([['1', '2'], '2026-12-26', '2026-12-27']);
    expect(block).toContain('ID1: "Малкинские источники на день" | НА ЭТИ ДАТЫ: 26 декабря 2026 — свободно 4');
    expect(block).not.toContain('ID2');
    expect(block).not.toContain('рыбалка');
    expect(block).toContain('Туров по теме, у которых на эти даты выезда нет: 1.');
  });

  it('в чате человека — «есть места», без числа: и в строке тура, и у даты (#5002)', async () => {
    dates({ 1: [{ date: '2026-12-26', free: 4 }] });
    const [id, e] = SPRINGS;
    const withSeats = catalog([id, { ...e, line: 'ID1: "Малкинские" | Мест: 4', publicLine: 'ID1: "Малкинские" | Есть места' }]);
    for (const question of ['Горячие источники на выходные', 'горячие источники']) {
      const block = await withPublicTourOutput(() => turnToursBlock(question, withSeats, NOW));
      expect(block).toContain('ID1: "Малкинские" | Есть места');
      expect(block).not.toMatch(/Мест: 4|свободно 4/);
    }
    expect(await withPublicTourOutput(() => turnToursBlock('Горячие источники на выходные', withSeats, NOW))).toContain('26 декабря 2026 — есть места');
  });

  it('число мест назвал Ведар — слова вместо числа и одно объяснение', async () => {
    dates({ 1: [{ date: '2026-12-26', free: 8, vedar: true }] });
    const block = await turnToursBlock('Горячие источники на выходные', catalog(SPRINGS), NOW);
    expect(block).toContain(`26 декабря 2026 — ${VEDAR_SEATS_TAG}`);
    expect(block).not.toMatch(/свободно|\b8\b/);
    expect(block).toContain(VEDAR_SEATS_AGENT_NOTE);
  });

  it('ни одного выезда в эти дни — так и сказано, а другие даты не выдаются за эти', async () => {
    const block = await turnToursBlock('Горячие источники на выходные', catalog(SPRINGS, SPRINGS2), NOW);
    expect(block).toContain('ни у одного тура нет свободного выезда в календаре. Так и скажи.');
    expect(block).toContain('на эти дни не предлагай');
    expect(block).not.toContain('НА ЭТИ ДАТЫ');
  });

  it('календаря нет: сезон накрывает дни — дату подтверждает оператор; не накрывает — тур не идёт', async () => {
    const winter = entry('4', { title: 'Источники зимой', type: 'thermal', schedule: false, season: ['2026-12-01', '2027-03-01'] });
    const summer = entry('5', { title: 'Источники летом', type: 'thermal', schedule: false, season: ['2027-06-01', '2027-09-01'] });
    const anyDay = entry('6', { title: 'Источники всегда', type: 'thermal', anyDay: true, season: ['2027-06-01', '2027-09-01'] });
    const block = await turnToursBlock('источники на выходные', catalog(winter, summer, anyDay), NOW);
    expect(block).toMatch(/ID4: .* выезд в эти дни подтверждает оператор по заявке — мест не обещай/);
    expect(block).not.toMatch(/ID5|ID6/);
  });

  it('тур длиннее названных дней в них не предлагается; на один день выезда длина не смотрится', async () => {
    const spa = entry('9', { title: 'Термальные источники за пять дней', type: 'thermal', days: 5 });
    const two = entry('11', { title: 'Источники с ночёвкой', type: 'thermal', days: 2 });
    dates({ 9: [{ date: '2026-12-26', free: 4 }], 11: [{ date: '2026-12-26', free: 4 }] });
    const weekend = await turnToursBlock('источники на выходные', catalog(spa, two), NOW);
    expect(weekend).toContain('ID11');
    expect(weekend).not.toContain('ID9');
    expect(weekend).toContain('Туров длиннее этих дней: 1.');
    expect(await turnToursBlock('источники на выходные', catalog(spa), NOW)).toContain('нет тура, который помещается в эти дни');
    // Двухдневный с выездом в воскресенье в выходные не помещается.
    dates({ 11: [{ date: '2026-12-26', free: 4 }, { date: '2026-12-27', free: 4 }] });
    const line = (await turnToursBlock('источники на выходные', catalog(two), NOW)).split('НА ЭТИ ДАТЫ:')[1] ?? '';
    expect(line).toContain('26 декабря');
    expect(line).not.toContain('27 декабря');
    dates({ 9: [{ date: '2026-12-24', free: 4 }] });
    expect(await turnToursBlock('источники завтра', catalog(spa), NOW)).toMatch(/ID9: .* НА ЭТИ ДАТЫ: /);
  });

  it('места не прочитались — не «есть» и не «нет»', async () => {
    free.mockResolvedValue({ state: 'failed' });
    const block = await turnToursBlock('источники на выходные', catalog(SPRINGS), NOW);
    expect(block).toContain('прочитать не удалось');
    expect(block).not.toContain('ID1');
  });

  it('месяц — когда удобно, а не длина поездки: длинный тур в нём остаётся', async () => {
    const long = entry('12', { title: 'Источники юга за 12 дней', type: 'thermal', days: 12 });
    dates({ 12: [{ date: '2027-07-25', free: 4 }] });
    expect(await turnToursBlock('источники в июле', catalog(long), NOW)).toMatch(/ID12: .*25 июля 2027 — свободно 4/);
  });

  it('тема без дат — строки каталога этой темы, календарь не спрашивается', async () => {
    const block = await turnToursBlock('расскажи про рыбалку', catalog(SPRINGS, FISHING), NOW);
    expect(block).toContain('ID3');
    expect(block).not.toContain('ID1');
    expect(free).not.toHaveBeenCalled();
  });

  it('«поход на вулкан» — о вулканах, «рыбалка на реке» — о рыбалке; один «поход» — о походах (Bugbot #4536)', async () => {
    const volcano = entry('7', { title: 'Восхождение на Авачинский', type: 'volcano' });
    const trek = entry('8', { title: 'Тропа вдоль берега', type: 'trekking' });
    const raft = entry('9', { title: 'Спуск на лодках', type: 'rafting' });
    const about = async (q: string) => [...(await turnToursBlock(q, catalog(volcano, trek, raft, FISHING), NOW)).matchAll(/^ID(\d+)/gm)].map((m) => m[1]);
    expect(await about('хочу в поход на вулкан')).toEqual(['7']);
    expect(await about('рыбалка на реке')).toEqual(['3']);
    expect(await about('хочу в поход')).toEqual(['8']);
  });

  it('названо два занятия — туры каждого, и первыми те, где есть оба', async () => {
    const both = entry('12', { title: 'На снегоходах к источникам', type: 'snowmobile' });
    const snow = entry('13', { title: 'Снегоходы к океану', type: 'snowmobile' });
    dates({ 1: [{ date: '2026-12-26', free: 4 }], 12: [{ date: '2026-12-27', free: 4 }], 13: [{ date: '2026-12-26', free: 4 }] });
    for (const q of ['снегоход и горячие источники на выходные', 'снегоход и горячие источники']) {
      const block = await turnToursBlock(q, catalog(SPRINGS, snow, both, FISHING), NOW);
      const ids = [...block.matchAll(/^ID(\d+)/gm)].map((m) => m[1]!);
      expect(ids[0], q).toBe('12');
      expect([...ids].sort(), q).toEqual(['1', '12', '13']);
      expect(block, q).toContain('Сначала туры, где есть всё названное');
    }
    expect(await turnToursBlock('источники на выходные', catalog(SPRINGS, both), NOW)).not.toContain('всё названное');
  });

  it('названный вулкан — туры к нему любого вида, а не все «вулканы»', async () => {
    const gorely = entry('7', { title: 'Джип-тур на Горелый', type: 'jeep' });
    const other = entry('8', { title: 'Восхождение на Ключевскую сопку', type: 'volcano' });
    const block = await turnToursBlock('хочу на вулкан Горелый', catalog(gorely, other), NOW);
    expect(block).toContain('ID7');
    expect(block).not.toContain('ID8');
  });
});

describe('порядок и длина', () => {
  it('компании по кругу, шесть туров, остальные — числом', async () => {
    const own = Array.from({ length: 7 }, (_, i) => entry(String(10 + i), { title: `Источники ${i}`, type: 'thermal', company: 'одна' }));
    const other = entry('30', { title: 'Источники соседей', type: 'thermal', company: 'другая' });
    dates(Object.fromEntries([...own, other].map(([id]) => [id, [{ date: '2026-12-26', free: 3 }]])));
    const block = await turnToursBlock('источники на выходные', catalog(...own, other), NOW);
    const ids = [...block.matchAll(/^ID(\d+)/gm)].map((m) => m[1]);
    expect(ids).toHaveLength(TURN_TOURS_CAP);
    expect(ids.slice(0, 2)).toContain('30');
    expect(block).toContain('Подходящих туров ещё 2');
    expect(block).toContain('Место в списке не продаётся.');
  });

  it('никто в эти дни не идёт — остаток не назван подходящим', async () => {
    const many = Array.from({ length: 8 }, (_, i) => entry(String(40 + i), { title: `Источники ${i}`, type: 'thermal' }));
    const block = await turnToursBlock('источники на выходные', catalog(...many), NOW);
    expect(block).toContain('в эти дни тоже не идут, ещё 2');
    expect(block).not.toContain('Подходящих');
  });
});

describe('когда блока нет', () => {
  it.each([
    ['ни темы, ни дней', 'привет, кто ты?'],
    ['дни есть, вопрос не о том, чем заняться', 'как завтра доехать до аэропорта?'],
    ['обстановка', 'опасно ли завтра на вулкане?'],
    ['погода', 'какая погода на выходных на источниках?'],
    ['беда', 'помогите, мы заблудились у источников'],
    ['прокат машины', 'хочу арендовать джип до источников на выходные'],
  ])('%s: «%s»', async (_name, q) => {
    dates({ 1: [{ date: '2026-12-24', free: 4 }] });
    expect(await turnToursBlock(q, catalog(SPRINGS, FISHING), NOW)).toBe('');
  });

  it('каталог не прочитан — блока нет, отказ каталога называет сам каталог', async () => {
    expect(await turnToursBlock('источники на выходные', null, NOW)).toBe('');
  });

  it('дни без темы и вопрос, чем заняться, — туры этих дней', async () => {
    dates({ 3: [{ date: '2026-12-27', free: 2 }] });
    const block = await turnToursBlock('Что делать на выходных?', catalog(SPRINGS, FISHING), NOW);
    expect(block).toContain('ID3');
    expect(block).not.toContain('ID1');
    expect(block).not.toContain('по теме');
  });
});
