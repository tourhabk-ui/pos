// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { isValidElement, type ReactNode } from 'react';
import type { ChannelTour } from '@/lib/channels/types';

const poolQuery = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...a) } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => '/hub/fishing',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));

const TOUR = {
  id: 1, slug: 'rybalka', title: 'Рыбалка на Быстрой', short_description: 'Чавыча', description: null,
  base_price: 15000, duration_hours: 24, max_participants: 14, min_participants: 5,
  group_size_unlimited: false, group_size_max: 14, difficulty: 'easy',
  photos: [], included: [], season_start: null, season_end: null,
  operator_name: 'Камчатская рыбалка', operator_slug: 'fishingkam', operator_public: true,
};

function findClientTours(node: ReactNode): unknown[] {
  if (Array.isArray(node)) return node.flatMap(findClientTours);
  if (!isValidElement(node)) return [];
  const p = node.props as { tours?: unknown; children?: ReactNode };
  return [...(p.tours ? [p.tours] : []), ...findClientTours(p.children)];
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); poolQuery.mockClear(); });

describe('размер группы и число мест скрыты от туриста', () => {
  it('/hub/fishing не показывает размер группы и не передаёт его в браузер', async () => {
    poolQuery.mockResolvedValue({ rows: [TOUR] });
    const { default: Page } = await import('@/app/hub/fishing/page');
    const tree = await Page();
    const props = findClientTours(tree);
    expect(props).toHaveLength(1);
    const payload = JSON.stringify(props);
    expect(payload).not.toMatch(/max_participants|min_participants|group_size_unlimited|group_size_max/);
    expect(payload).toContain('Рыбалка на Быстрой');

    const { container } = render(tree);
    expect(screen.getByText('Туры (1)')).toBeTruthy();
    const text = (container.textContent ?? '').replace(/\u00a0/g, ' ');
    expect(text).toContain('15 000');
    expect(text).toContain('Продолжительность — от 1 до 1 дн. Зимой рыбачат со льда.');
    expect(text).not.toMatch(/до 14 чел|группы от 5 до 14|14 человек/);
    expect(container.innerHTML).not.toMatch(/max_participants|min_participants/);
    expect(TOUR.max_participants).toBe(14);
  });

  it('фиды Яндекса и Авито и пост канала сохраняют цену без размера группы', async () => {
    const tour: ChannelTour = {
      id: 1, slug: 'rybalka', title: 'Рыбалка на Быстрой', description: 'Ловля форели', short_description: 'Ловля форели',
      activity_type: 'fishing', location_name: 'Елизово', latitude: null, longitude: null,
      base_price: 15000, max_participants: 14, duration_hours: 8, difficulty: 'easy',
      photos: ['https://vedarai.ru/photo.jpg'], included: [], season_start: null, season_end: null,
      tripster_experience_id: null, avito_listing_id: null, sputnik8_product_id: null,
    };
    const { generateYandexYmlFeed } = await import('@/lib/channels/yandex');
    const { generateAvitoXmlFeed } = await import('@/lib/channels/avito');
    const { buildTourPostText } = await import('@/lib/notifications/tour-channel-post');

    for (const unlimited of [false, true]) {
      const t = { ...tour, group_size_unlimited: unlimited };
      const yandex = generateYandexYmlFeed([t]);
      const avito = generateAvitoXmlFeed([t]);
      expect(yandex).toContain('Рыбалка на Быстрой');
      expect(yandex).toContain('15000');
      expect(yandex).not.toMatch(/Размер группы|Группа до|Группа не ограничена|до 14/);
      expect(new DOMParser().parseFromString(avito.xml, 'application/xml').querySelector('Ad > Id')?.textContent).toBe('1');
      expect(new DOMParser().parseFromString(avito.xml, 'application/xml').querySelector('Ad > Price')?.textContent).toBe('15000');
      expect(avito.xml).not.toMatch(/Количество участников|до 14/);
    }
    const post = buildTourPostText({
      id: 1, slug: 'rybalka', title: 'Рыбалка на Быстрой', short_description: 'Ловля форели',
      base_price: 15000, price_unit: 'per_person', duration_hours: 8, multi_day_count: null,
      max_participants: 14, difficulty: 'easy', activity_type: 'fishing', location: 'Елизово',
      photos: [], operator_name: 'Камчатская рыбалка',
    } as Parameters<typeof buildTourPostText>[0], 'https://vedarai.ru');
    expect(post).toContain('Рыбалка на Быстрой');
    expect(post).not.toMatch(/до 14/);
  });

  it('предупреждения плана, в том числе сохранённые раньше, показываются без чисел группы', async () => {
    const { capacityWarningFor, CAPACITY_CEILING_PREFIX } = await import('@/lib/planner/capacity-warning');
    const { groupMinimumNote } = await import('@/lib/planner/group-minimum');
    const { hidePlanCapacity } = await import('@/lib/planner/hide-plan-capacity');
    const { safetyBlock } = await import('@/lib/planner/day-card-view');

    const ceiling = capacityWarningFor(14, 14, 2 + 14)!;
    expect(ceiling.startsWith(CAPACITY_CEILING_PREFIX)).toBe(true);
    expect(hidePlanCapacity(ceiling)).toBe('Нужно согласовать выезд с оператором, вас 16: на одну дату вся группа не войдёт. Заявка на всю группу уйдёт оператору запросом: несколько выездов или своя группа — по договорённости с ним.');
    expect(hidePlanCapacity(capacityWarningFor(2, 14, 4)!)).toBe('На эту дату мест на всю группу не хватит, вас 4. Возможно, придётся выбрать другую дату.');
    expect(hidePlanCapacity(capacityWarningFor(1, null, 4)!)).toBe('На эту дату мест на всю группу не хватит, вас 4. Возможно, придётся выбрать другую дату.');
    expect(hidePlanCapacity(capacityWarningFor(3, 14, 2)!)).toBe('Высокий спрос');

    const old = 'Нужен набор группы от 5 чел.: вас 2. Выезд подтверждает оператор.';
    const fresh = groupMinimumNote(5, 2)!;
    expect(hidePlanCapacity(old)).toBe(fresh);
    expect(fresh).not.toMatch(/\b5\b/);

    const safety = 'При встрече с медведем не убегайте. Цена — 15 000 ₽.';
    expect(hidePlanCapacity(safety)).toBe(safety);
    const block = safetyBlock([{ day: 1, title: 'Рыбалка', dayWarnings: [old, safety] }], []);
    expect(JSON.stringify(block)).not.toContain('от 5 чел');
    expect(JSON.stringify(block)).toContain('не убегайте');

    const { withoutSearchGroupSize } = await import('@/lib/tours/client-tour');
    expect(withoutSearchGroupSize({ id: 1, price: 15000, maxGroupSize: 14, minGroupSize: 5 })).toEqual({ id: 1, price: 15000 });
  });
});
