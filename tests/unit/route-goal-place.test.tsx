/**
 * Карточка маршрута без описания показывает текст места из своего имени (30.12).
 * Чужое место за цель не выдаётся: совпасть должны все собственные слова и род.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { goalPlaceText, titleNamesPlace } from '@/lib/routes/goal-place';
import RouteGoalPlace from '@/components/routes/RouteGoalPlace';

afterEach(cleanup);

describe('имя маршрута называет место', () => {
  it.each([
    ['Оксинские термальные источники', 'Оксинские источники'],
    ['Экструзия Верблюд', 'Экструзия Верблюд'],
    ['Экструзия «Верблюд».', 'Экструзия Верблюд'],
    ['Эссовские (Уксичанские) термальные источники', 'Эссовские горячие источники'],
    ['Восхождение на вулкан Козельский', 'Вулкан Козельский'],
    ['Корякский вулкан', 'Корякская сопка'],
    ['Арка Стеллера, о. Беринга', 'Арка Стеллера'],
  ])('%s — %s', (title, place) => expect(titleNamesPlace(title, place)).toBe(true));

  it.each([
    ['Бухта Вилючинская', 'Вилючинский водопад'],
    ['Большие Банные источники', 'Малые Банные источники'],
    ['Авачинский — Аагские нарзаны', 'Аагские нарзаны'],
    ['Гора Копыто — Долина Великанов (кольцо)', 'Долина великанов'],
    ['Горячие источники', 'Термальные источники'],
    ['Вилючинская', 'Вилючинский водопад'],
    ['Вулкан Опала', 'Опала'],
    ['Гора Стеллера, о. Беринга', 'Арка Стеллера'],
  ])('%s — не %s', (title, place) => expect(titleNamesPlace(title, place)).toBe(false));
});

describe('имя места без рода: решает его тип', () => {
  it('«Асача» — вулкан, и бухте Асача его текст не достаётся', () => {
    expect(titleNamesPlace('Вулкан Асача', 'Асача', 'volcano')).toBe(true);
    expect(titleNamesPlace('Вулкан Крестовский (Плоский Ближний)', 'Крестовский', 'volcano')).toBe(true);
    expect(titleNamesPlace('Бухта Асача', 'Асача', 'volcano')).toBe(false);
    expect(titleNamesPlace('Бухта Асача', 'Асача', 'bay')).toBe(true);
    expect(titleNamesPlace('Вулкан Камень', 'Камень', 'rock')).toBe(false);
    expect(titleNamesPlace('Вулкан Камень', 'Камень', null)).toBe(false);
  });
});

describe('текст о месте', () => {
  const TEXT = 'Кизимен — действующий вулкан.\nПодходить к выходам газа опасно.';
  const p = (over = {}) => ({ name: 'Кизимен', slug: 'kizimen', linkKind: 'unknown' as const, locationType: 'volcano', description: TEXT, ...over });

  it('нет текста, адреса или однозначной цели — нет и блока', () => {
    expect(goalPlaceText('Вулкан Кизимен', [p()])?.paragraphs).toHaveLength(2);
    expect(goalPlaceText('Вулкан Кизимен', [p({ description: null })])).toBeNull();
    expect(goalPlaceText('Вулкан Кизимен', [p({ slug: null })])).toBeNull();
    expect(goalPlaceText('Вулкан Кизимен', [p({ linkKind: 'nearby' })])).toBeNull();
    expect(goalPlaceText('Вулкан Кизимен', [p(), p({ slug: 'kizimen-2' })])).toBeNull();
  });

  it('на карточке — под именем места, целиком и со ссылкой', () => {
    const long = `${'Вода выходит у подножия и собирается в ручей. '.repeat(12)}\nГаз скапливается в ямах, это опасно.`;
    const { container } = render(<RouteGoalPlace place={goalPlaceText('Вулкан Кизимен', [p({ description: long })])!} />);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('О месте: Кизимен');
    expect(screen.getByRole('link', { name: 'Карточка места' }).getAttribute('href')).toBe('/places/kizimen');
    expect(screen.getByText(/Газ скапливается в ямах/).closest('details')).toBeNull();
    expect(container.querySelector('details')).toBeNull();
  });
});

describe('карточка места берёт текст маршрута своего имени (зеркало)', () => {
  it('служебная вставка в начале снимается, ссылка маршрута-статьи ведёт на статью', async () => {
    const { pickPlaceRouteText } = await import('@/lib/places/route-text');
    const place = { name: 'Мыс Пробный', locationType: 'cape' };
    const row = (description: string, slug: string | null) => ({
      id: 'r-1', slug, title: 'Мыс Пробный', description, chars: description.length,
      last_write: { by: 'fact-correction', chars: description.length, facts: ['https://visitkamchatka.ru/x.pdf'] },
    });
    const STUB = 'Это Мыс Пробный в Камчатском крае. Место, которое стоит посмотреть.';
    expect(pickPlaceRouteText(place, [row(`${STUB} Мыс стоит у входа в бухту.`, 'mys')]))
      .toEqual({ title: 'Мыс Пробный', href: '/routes/mys', paragraphs: ['Мыс стоит у входа в бухту.'] });
    // Кроме вставки ничего нет — показывать нечего.
    expect(pickPlaceRouteText(place, [row(STUB, 'mys')])).toBeNull();
    expect(pickPlaceRouteText(place, [row('Мыс стоит у входа в бухту.', 'kl-mys')])?.href).toBe('/articles/mys');
    expect(pickPlaceRouteText(place, [row('Мыс стоит у входа в бухту.', null)])?.href).toBe('/routes/r-1');
  });
});
