// @vitest-environment node
/**
 * Разводка <title> Ключевской сопки и Вачкажца (владелец «добро» 11.12.2026;
 * поправка владельца: высоту Ключевской брать из той же карточки места).
 *
 * generateMetadata самих страниц зовётся на строках «из базы»: три целевые
 * карточки получают новые заголовки, числа берутся из записи, обычные места
 * и маршруты сохраняют прежнее поведение. Описание (meta description) не
 * меняется.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  heightFromCardText, klyuchevskayaHeightM, klyuchevskayaPlaceTitle, routeSplitTitle,
} from '@/lib/seo/title-split-1112';
import { NEARBY_PLACES_SQL } from '@/lib/places/nearby';

const KLYU_TEXT =
  'Действующий вулкан Ключевской группы и самый высокий действующий вулкан Евразии: около 4750 метров, причём высота меняется после извержений. Один из самых активных вулканов планеты.';

// ── Подмена базы ────────────────────────────────────────────────────────
let placeRow: Record<string, unknown> = {};
let routeRow: Record<string, unknown> = {};
let routeSlug = '';

const query = vi.fn(async (sql: string) => {
  if (sql === NEARBY_PLACES_SQL) return { rows: [] };
  if (/FROM places p/.test(sql) && /WHERE \(p\.ark_id::text = \$1/.test(sql)) return { rows: [placeRow] };
  if (sql.includes('FROM kamchatka_routes WHERE slug = $1')) return { rows: [{ id: routeRow.id, kind: 'route', ord: 0 }] };
  if (sql.includes('FROM agent_route_knowledge k')) return { rows: [routeRow] };
  return { rows: [] };
});
vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), cache: <T,>(fn: T) => fn }));
vi.mock('@/lib/database', () => ({ query: (sql: string) => query(sql) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('@/lib/places/aliases', async (orig) => ({
  ...(await orig<typeof import('@/lib/places/aliases')>()),
  resolveMergedTarget: vi.fn(async () => null),
}));
vi.mock('@/app/places/[id]/_PlaceDetailClient', () => ({ default: () => null }));
vi.mock('@/components/places/PlaceSOS', () => ({ default: () => null }));
vi.mock('@/app/routes/[id]/_RouteDetailClient', () => ({ default: () => null }));
vi.mock('@/components/routes/CategoryPage', () => ({ default: () => null }));

function place(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'Вулкан Ключевская сопка', essence: null, description: KLYU_TEXT, photo_url: null,
    location_type: 'volcano', images: [], place_pk: 'pk-klyu', slug: 'vulkan-klyuchevskaya-sopka',
    ark_id: '54b106de-d81a-42af-9a41-32ee49604309', lat: '56.056', lng: '160.642', zone: null, best_season: null,
    altitude_m: null, hazard_types: [], registration_required: false, profile_source: 'type_template',
    is_open: null, real_photo: null,
    ...over,
  };
}

function route(slug: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  routeSlug = slug;
  return {
    id: '413a7499-0000-4000-8000-000000000001', category: 'вулканы', title: 'Вулкан Ключевская сопка',
    description: 'Восхождение на Ключевскую сопку.', lat: '56.05', lng: '160.64', source_url: null, payload: {},
    location_type: null, activity_type: 'hiking', has_real_photo: false,
    kr_zone: null, distance_km: null, distance_note: null, duration_hours: null, kr_duration_days: null,
    elevation_gain_m: null, kr_difficulty: 'extreme', kr_season: null, mchs_registration_required: false,
    kr_park_name: null, elevation_max_m: null, kr_updated_at: null,
    ...over,
  };
}

async function placeMeta(slug: string) {
  const { generateMetadata } = await import('@/app/places/[id]/page');
  return generateMetadata({ params: Promise.resolve({ id: slug }) });
}
async function routeMeta() {
  const { generateMetadata } = await import('@/app/routes/[id]/page');
  return generateMetadata({ params: Promise.resolve({ id: routeSlug }) });
}

/** Как заголовок увидит браузер: строка + « | Ведар» из шаблона layout, либо absolute. */
function rendered(title: unknown): string {
  if (typeof title === 'string') return `${title} | Ведар`;
  return (title as { absolute: string }).absolute;
}

beforeEach(() => {
  placeRow = place();
  routeRow = route('vulkan-klyuchevskaya-sopka-413a7499');
});

describe('высота из текста карточки', () => {
  it('«около 4750 метров» — 4750', () => {
    expect(heightFromCardText(KLYU_TEXT)).toBe(4750);
  });
  it('текст переписали на 4754 — берётся 4754', () => {
    expect(heightFromCardText(KLYU_TEXT.replace('4750', '4754'))).toBe(4754);
  });
  it('«высотой 4 754 м» с пробелом в числе', () => {
    expect(heightFromCardText('Стратовулкан высотой 4 754 м.')).toBe(4754);
  });
  it('расстояния и прочие числа — не высота', () => {
    expect(heightFromCardText('В 30 км от посёлка Ключи, набор 1200 м на тропе.')).toBeNull();
    expect(heightFromCardText(null)).toBeNull();
  });
  it('две разные высоты в тексте — неоднозначно, null', () => {
    expect(heightFromCardText('Высота 4750 м. По другим данным высота 4754 м.')).toBeNull();
  });
  it('числовое поле карточки сильнее текста', () => {
    expect(klyuchevskayaHeightM({ altitudeM: 4754, cardTexts: [KLYU_TEXT] })).toBe(4754);
  });
  it('нет ни поля, ни высоты в тексте — null, число не выдумывается', () => {
    expect(klyuchevskayaHeightM({ altitudeM: null, cardTexts: ['Действующий вулкан.'] })).toBeNull();
    expect(klyuchevskayaPlaceTitle('vulkan-klyuchevskaya-sopka', { altitudeM: null, cardTexts: [] }))
      .toBe('Ключевская сопка: высота, где находится, статус');
  });
  it('другие места не задеты', () => {
    expect(klyuchevskayaPlaceTitle('vachkazhets', { altitudeM: 1000, cardTexts: [] })).toBeNull();
    expect(routeSplitTitle('mys-lopatka', { distanceKm: 2.7, elevationGainM: 10 })).toBeNull();
    expect(routeSplitTitle('vachkazhets', { distanceKm: 1, elevationGainM: 1 })).toBeNull();
  });
  it('в модуле нет вписанного числа высоты Ключевской', () => {
    const src = readFileSync('lib/seo/title-split-1112.ts', 'utf8');
    expect(src).not.toMatch(/4750|4754/);
  });
});

describe('generateMetadata места', () => {
  it('Ключевская: высота из текста карточки (поле altitude_m пустое, как на проде)', async () => {
    const m = await placeMeta('vulkan-klyuchevskaya-sopka');
    expect(rendered(m.title)).toBe('Ключевская сопка: высота 4750 м, где находится, статус | Ведар');
    expect(m.alternates?.canonical).toBe('/places/vulkan-klyuchevskaya-sopka');
  });
  it('Ключевская: текст карточки сменился — заголовок следует за ним', async () => {
    placeRow = place({ description: KLYU_TEXT.replace('4750', '4754') });
    const m = await placeMeta('vulkan-klyuchevskaya-sopka');
    expect(rendered(m.title)).toBe('Ключевская сопка: высота 4754 м, где находится, статус | Ведар');
  });
  it('Ключевская: заполнено поле altitude_m — берётся оно', async () => {
    placeRow = place({ altitude_m: '4754' });
    const m = await placeMeta('vulkan-klyuchevskaya-sopka');
    expect(rendered(m.title)).toBe('Ключевская сопка: высота 4754 м, где находится, статус | Ведар');
  });
  it('Ключевская: высоты нет нигде — заголовок без числа', async () => {
    placeRow = place({ description: 'Действующий вулкан Ключевской группы.' });
    const m = await placeMeta('vulkan-klyuchevskaya-sopka');
    expect(rendered(m.title)).toBe('Ключевская сопка: высота, где находится, статус | Ведар');
  });
  it('Ключевская: meta description прежнее', async () => {
    const m = await placeMeta('vulkan-klyuchevskaya-sopka');
    expect(String(m.description)).toMatch(/^Вулкан Ключевская сопка/);
  });
  it('/places/vachkazhets не тронут новым правилом', async () => {
    placeRow = place({ name: 'Вачкажец', slug: 'vachkazhets', description: 'Горный массив высотой 1556 м.' });
    const m = await placeMeta('vachkazhets');
    expect(rendered(m.title)).not.toMatch(/пеший маршрут|где находится, статус/);
    expect(rendered(m.title)).toMatch(/Вачкажец/);
  });
  it('обычное место — прежний шаблонный заголовок', async () => {
    placeRow = place({ name: 'Моржовый', slug: 'mys-morzhovyj', location_type: 'cape', description: 'Мыс на восточном побережье.' });
    const m = await placeMeta('mys-morzhovyj');
    expect(rendered(m.title)).toMatch(/^Моржовый/);
    expect(rendered(m.title)).not.toMatch(/Ключевская|Вачкажец/);
  });
});

describe('generateMetadata маршрута', () => {
  it('маршрут восхождения на Ключевскую', async () => {
    const m = await routeMeta();
    expect(rendered(m.title)).toBe('Восхождение на Ключевскую сопку: экстремальный маршрут | Ведар');
    expect(m.alternates?.canonical).toBe('https://vedarai.ru/routes/vulkan-klyuchevskaya-sopka-413a7499');
  });
  it('Вачкажец: длина и набор из записи маршрута', async () => {
    routeRow = route('gornyy-massiv-vachkazhets-e9ed7989', {
      title: 'Горный массив Вачкажец', distance_km: '12.2', elevation_gain_m: '791', kr_difficulty: 'medium',
    });
    const m = await routeMeta();
    expect(rendered(m.title)).toBe('Вачкажец: пеший маршрут 12,2 км, набор 791 м | Ведар');
  });
  it('Вачкажец: числа в записи изменились — заголовок следует за ними', async () => {
    routeRow = route('gornyy-massiv-vachkazhets-e9ed7989', {
      title: 'Горный массив Вачкажец', distance_km: '13', elevation_gain_m: '800',
    });
    const m = await routeMeta();
    expect(rendered(m.title)).toBe('Вачкажец: пеший маршрут 13 км, набор 800 м | Ведар');
  });
  it('Вачкажец: полей нет — заголовок без цифр', async () => {
    routeRow = route('gornyy-massiv-vachkazhets-e9ed7989', { title: 'Горный массив Вачкажец' });
    const m = await routeMeta();
    expect(rendered(m.title)).toBe('Вачкажец: пеший маршрут | Ведар');
  });
  it('обычный маршрут — прежний автозаголовок', async () => {
    routeRow = route('vulkan-gorelyy-3d0e808c', { title: 'Вулкан Горелый', distance_km: '10', kr_difficulty: 'medium' });
    const m = await routeMeta();
    expect(rendered(m.title)).toMatch(/^Вулкан Горелый/);
    expect(rendered(m.title)).not.toMatch(/пеший маршрут|Восхождение на Ключевскую/);
  });
});
