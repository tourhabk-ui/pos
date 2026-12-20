/**
 * Первый экран страницы компании /operators/[slug] (задание Фло 05.12,
 * шаблон лендинга гида без своего сайта; слово владельца 04.12 «Да,
 * передавай Фло»). Часть 1 из четырёх.
 *
 * Сторож судит поведение: плитки — вызовом на граничных данных, экран —
 * рендером страницы с данными из подставной базы. Что держится:
 *   - нет значка «Проверенный оператор», даже у проверенной компании; отметка
 *     реестра — по данным, как прежде;
 *   - плитки из туров: число, цена «от» в одной единице, сезон из дат — без
 *     размера группы и числа людей;
 *   - одна кнопка заявки и оговорка «Заявка — не бронь»; «Оплата — напрямую»
 *     говорится, только пока Ведар оплату не принимает;
 *   - подпись автора под снимком — только записанная;
 *   - длинное описание — под первым экраном, не в нём.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';

const dbQuery = vi.fn();
const acceptsPayments = vi.fn(() => false);
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => dbQuery(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
const leadFormProps = vi.fn();
vi.mock('@/components/operators/OperatorLeadForm', () => ({ OperatorLeadForm: (p: unknown) => { leadFormProps(p); return null; } }));
vi.mock('@/lib/payments/accepting', () => ({ platformAcceptsPayments: () => acceptsPayments() }));

import { landingHeroTiles, landingPriceFrom, landingSeasonText, landingHeroLine, dropPeopleCount, kamchatkaDayKey } from '@/lib/operators/landing-hero';
import { statesPeopleCount } from '@/lib/operators/people-count';

/** «Сегодня» сценариев: начало июня 2026 — сезоны 2026 года ещё впереди. */
const JUNE = 20260601;

const tour = (over: Partial<Record<string, unknown>> = {}) => ({
  id: '1', slug: 'tur', title: 'Тур', short_description: null, base_price: '13000', price_unit: 'per_person',
  duration_type: 'day', multi_day_count: null, season_start: '01.07.2026', season_end: '30.09.2026',
  photos: null, tour_image: null, ...over,
}) as {
  id: string; slug: string; title: string; short_description: null; base_price: string | null; price_unit: string | null;
  duration_type: string; multi_day_count: null; season_start: string | null; season_end: string | null;
  photos: null; tour_image: null;
};

describe('плитки первого экрана — из туров компании', () => {
  it('сезон: один отрезок, через Новый год, два отрезка, круглый год, нет дат', () => {
    expect(landingSeasonText([tour()], JUNE)).toBe('июль–сентябрь');
    expect(landingSeasonText([tour({ season_start: '01.12.2026', season_end: '31.03.2027' })], JUNE)).toBe('декабрь–март');
    expect(landingSeasonText([
      tour({ season_start: '01.06.2026', season_end: '31.08.2026' }),
      tour({ season_start: '01.12.2026', season_end: '28.02.2027' }),
    ], JUNE)).toBe('июнь–август, декабрь–февраль');
    expect(landingSeasonText([tour({ season_start: '01.01.2026', season_end: '31.12.2026' })], JUNE)).toBe('круглый год');
    expect(landingSeasonText([tour({ season_start: '15.08.2026', season_end: '20.08.2026' })], JUNE)).toBe('август');
    expect(landingSeasonText([tour({ season_start: null, season_end: null })], JUNE)).toBeNull();
    expect(landingSeasonText([tour({ season_start: '30.09.2026', season_end: '01.07.2026' })], JUNE)).toBeNull();
  });

  it('прошедший сезон не считается: сегодня 05.12.2026 — у июльского тура сезона нет, зимний остаётся', () => {
    const dec = kamchatkaDayKey(new Date('2026-12-05T10:00:00Z'));
    expect(dec).toBe(20261205);
    // 31 декабря 23:00 UTC — на Камчатке уже 1 января.
    expect(kamchatkaDayKey(new Date('2026-12-31T23:00:00Z'))).toBe(20270101);
    expect(landingSeasonText([tour()], dec)).toBeNull();
    expect(landingSeasonText([tour({ season_start: '01.06.2022', season_end: '30.09.2022' })], dec)).toBeNull();
    expect(landingSeasonText([tour(), tour({ season_start: '01.12.2026', season_end: '31.03.2027' })], dec)).toBe('декабрь–март');
    expect(landingSeasonText([tour({ season_end: '05.12.2026' })], dec)).toBe('июль–декабрь');
  });

  it('цена: «от» только у разных цен; за человека — первой; разные единицы без неё — плитки нет', () => {
    expect(landingPriceFrom([tour()])).toEqual({ value: '13 000 ₽', caption: 'за человека' });
    expect(landingPriceFrom([tour(), tour({ base_price: '9000' })])?.value).toBe('от 9 000 ₽');
    expect(landingPriceFrom([tour(), tour({ base_price: '13000' })])?.value).toBe('13 000 ₽');
    // Цена за группу ниже — но сравнивать её с ценой за человека нельзя.
    // ...и тогда число — цена одних туров, а не всей компании: «от».
    expect(landingPriceFrom([tour(), tour({ base_price: '5000', price_unit: 'per_tour' })])?.value).toBe('от 13 000 ₽');
    expect(landingPriceFrom([tour(), tour({ base_price: null })])?.value).toBe('от 13 000 ₽');
    expect(landingPriceFrom([tour({ price_unit: 'per_tour' }), tour({ base_price: '1000', price_unit: 'per_day_per_person' })])).toBeNull();
    expect(landingPriceFrom([tour({ base_price: null }), tour({ base_price: '0' })])).toBeNull();
  });

  it('три плитки без числа людей; без туров — пусто', () => {
    const tiles = landingHeroTiles([tour(), tour({ base_price: '20000' })], JUNE);
    expect(tiles.map((t) => t.caption)).toEqual(['тура', 'за человека', 'сезон']);
    expect(JSON.stringify(tiles)).not.toMatch(/чел\.|человек в|в машине|групп/);
    expect(landingHeroTiles([], JUNE)).toEqual([]);
  });

  it('строка героя — только короткое описание; длинное не режется и не повторяется', () => {
    expect(landingHeroLine(' Вожу на вулканы ', 'Длинно')).toEqual({ line: 'Вожу на вулканы', about: 'Длинно' });
    expect(landingHeroLine(null, 'Длинно')).toEqual({ line: null, about: 'Длинно' });
    expect(landingHeroLine('Одно', 'Одно')).toEqual({ line: 'Одно', about: null });
  });

  // Тексты гида из миграций 1338, 1342 и 1410 — те, что сейчас в базе.
  it('предложения с размером группы не показываются; остальное — слово в слово', () => {
    const cases: Array<[string, string]> = [
      ['Авторские туры гида — группы не больше четырёх человек, гид забирает с адресов. В каждый тур входит обед.', 'В каждый тур входит обед.'],
      ['Гид забирает с адреса. На Курильское озеро — по четыре человека в машине, число машин гид не ограничивает (для большой группы нанимает ещё). Обед включён.', 'Гид забирает с адреса. Обед включён.'],
      ['Подъём к кратеру. По четыре в машине.', 'Подъём к кратеру.'],
      ['Лодка по озеру, в лодке до 10 человек. Медведи.', 'Медведи.'],
      ['Вулкан Горелый. 4 дня, группа до 4 человек.', 'Вулкан Горелый.'],
      ['Группы максимум 4. Забор с адреса.', 'Забор с адреса.'],
      ['Вершина 2741 м. Подъём 4–6 часов. Двухдневный тур.', 'Вершина 2741 м. Подъём 4–6 часов. Двухдневный тур.'],
      // Не размер группы: гостевой дом, туристический маршрут, одноместный номер, длительность.
      ['Ночь в гостевом доме. Два туристических маршрута. Одноместный номер. Группа от 3 дней.', 'Ночь в гостевом доме. Два туристических маршрута. Одноместный номер. Группа от 3 дней.'],
      ['Три гостевых дома на выбор. Тропа к трём озёрам.', 'Три гостевых дома на выбор. Тропа к трём озёрам.'],
      ['Для семейного туриста — лёгкий маршрут. Минимум 2 участника. Нет.', 'Для семейного туриста — лёгкий маршрут. Нет.'],
      ['Принимаем до 6 гостей. Тропа.', 'Тропа.'],
      // Число — целым словом и в конце шаблона «группа до …» (ревью Bugbot).
      ['Группа до двумя перевалами идёт пешком. Группы до тремя часами в пути — по погоде.', 'Группа до двумя перевалами идёт пешком. Группы до тремя часами в пути — по погоде.'],
      ['Группы до трёх. Тропа.', 'Тропа.'],
      // Формы, которые первая узкая версия пропускала (ревью Bugbot).
      ['Принимаем от 1 человека. По одному в машине. Для троих человек — скидка. Тропа.', 'Тропа.'],
      ['Трое туристов в лодке. Обед.', 'Обед.'],
    ];
    for (const [input, out] of cases) expect(dropPeopleCount(input).text, input).toBe(out);
    // Проверка 05.12: два независимых проверяющих, каждый случай подтверждён запуском.
    const MUST_DROP = [
      'В машине помещается четверо.', 'Едем вчетвером на одной машине.', 'Берём не больше восьмерых.',
      'Ми-8 берёт до 20 пассажиров.', 'В Трэколе едут 6 пассажиров.', 'Тур рассчитан на 6 персон.',
      'В каждом рафте по 6 гребцов.', 'В лодке помещаются 6 рыбаков.', 'Тур для 2 взрослых и 2 детей.',
      'Мы работаем малыми группами — до восьми.', 'Группы небольшие, до 8.', 'Количество мест в группе — 10.',
      'В группе 8 мест.', 'В микроавтобусе 7 мест.', 'Максимальная наполняемость группы — 12.',
      'Группа до двенадцати человек.', 'Рассчитано на одиннадцать человек.', 'Берём не больше двадцати туристов.',
      'Для компании из пяти-шести друзей.', 'Берём до 12 чел на одну машину.', 'Выезжаем компанией до 4-х человек.',
      'Индивидуально или до 10-ти человек.', 'Человек 6-8 в группе.',
      // Окончание, приписанное к цифре слитно (ревью Bugbot).
      'Группы до 4х.', 'Возим до 10ти человек.', 'Группа не больше 6ти.',
      // Исключения — целыми словами, а не основами (ревью Bugbot): «летом», «часто».
      'Группы до 8 летом и до 6 зимой.', 'Группы до 6 часто собираются за неделю.',
      // Места в группе без слова «количество» (ревью Bugbot).
      '8 мест в группе.', 'В группе до 8 мест.', 'Количество мест: 8.',
      'Одно место в группе — для фотографа.', '1 место в группе осталось.',
      'Набираем по 8 мест в группы на август.', '6 мест в группах выходного дня.',
      // Свежий взгляд #4194: предел без слова «человек» и вместимость транспорта.
      'Максимум 8 в группе.', 'Группа 4–6.', 'Мини-группа (до 6).', 'Не больше 4 в машине.', 'Группы по 6.',
      'Микроавтобус на 18 мест.',
      // Ревью Bugbot #4194: «места», «место» — тоже места.
      'Лодка на 4 места.', 'Вертолёт на 22 места.', 'Машина на одно место.',
    ];
    const MUST_KEEP = [
      'Цена указана за 1 человека.', 'Стоимость тура — 45 000 рублей за одного человека.',
      'Проживание в двухместном номере — 8 000 ₽ с одного гостя.', 'Ужин входит в стоимость, напитки оплачиваются отдельно с 1 туриста.',
      'Снаряжение выдаём на каждого: один гость — один комплект.', 'Один турист из Москвы назвал этот тур лучшим в жизни.',
      'Каждый 10 турист получает скидку на следующий тур.', 'Размер групповой скидки — 10% от стоимости.',
      'Для групп до 1 июня действует скидка на вертолётные туры.', 'Группы до 15 июня идут на Авачинский по снегу.',
      'Группам до 18 лет нужен сопровождающий взрослый.', 'Группа до 3 дней живёт в палатках, дальше — в гостевом доме.',
      'Группа максимум 2 дня проводит в лагере у подножия.', 'Ночёвка в палатках на два человека, спальники выдаём.',
      'Двое суток в пути.', 'Посетим 5 мест силы Камчатки.',
      'Цена за двух человек — 50 000 ₽.', 'Стоимость 30 000 рублей с 2 туристов.',
      // Ревью Bugbot: цена с разрядами, «вместе», «место сбора», ночлег на двоих.
      'Для группы до 10 000 ₽ скидка.', 'Группы до 15\u00a0000 рублей за тур.', 'Идём вместе в группе с гидом.',
      'Место сбора группы — у морвокзала.', 'Номер на двоих с видом на вулкан.', 'Палатка на троих, спальники выдаём.',
      'Количество мест в гостевом доме ограничено.', 'Посетим места силы.',
      // Ревью Bugbot: «одно из» рядом с «количество мест», место в рейтинге.
      'Количество мест на маршруте — одно из главных ограничений.', 'Команда заняла 1 место в групповом зачёте.',
      // Ревью Bugbot #4194: «мест» целым словом — «местных» не места.
      'Аренда: автобус на 12 месяцев вперёд.', 'Едем на автобусе на 3 местных озера.',
    ];
    // Прячутся НАМЕРЕННО (правило выбора при сомнении в lib/operators/people-count.ts):
    // исключения после числа — целыми словами, иначе «группы до 8 летом» показало бы
    // размер группы. Цена — потерять одно предложение длинного описания.
    const BY_DESIGN_HIDDEN = ['Группы детей до 12 летнего возраста — со скидкой.', 'Группа до 2 часового перехода не устаёт.'];
    for (const s of [...MUST_DROP, ...BY_DESIGN_HIDDEN]) expect(statesPeopleCount(s), s).toBe(true);
    for (const s of MUST_KEEP) expect(statesPeopleCount(s), s).toBe(false);
    expect(dropPeopleCount('Обед. Группа до 4 человек.').dropped).toEqual(['Группа до 4 человек.']);
    expect(landingHeroLine('Туры к вулканам. Группы до 4 человек, забор с адреса.', 'по четыре человека в машине')).toEqual({ line: 'Туры к вулканам.', about: null });
  });
});

const PROFILE = {
  id: 'p-1', slug: 'gid-test', name: 'Гид Тестовый', category: 'guide',
  description: 'ДЛИННОЕ ОПИСАНИЕ гида, много абзацев. Группы не больше четырёх человек.', short_description: 'Вожу на вулканы Авачинской группы',
  hero_image: '/images/test-hero.jpg', logo_image: null, gallery: [], gallery_credits: { '/images/test-hero.jpg': 'Гид Тестовый' },
  services: null, features: null, faq: null, season_info: null, reviews_data: null, contacts: null, location: null,
  legal_info: null, contact: null, rating: '0', review_count: '0', is_verified: true,
  registry_status: 'verified', registry_number: null, registry_checked_at: null, created_at: '2026-10-01',
  materials_consent: null,
};

async function renderPage(profile: Record<string, unknown> = PROFILE, tours = [tour(), tour({ id: '2', slug: 't2', base_price: '20000', season_start: '01.08.2026', season_end: '31.08.2026' })]) {
  dbQuery.mockImplementation((sql: string) => Promise.resolve({
    rows: /FROM operator_tours/.test(String(sql)) ? tours : [profile],
  }));
  const { default: OperatorProfilePage } = await import('@/app/operators/[slug]/page');
  return render(await OperatorProfilePage({ params: Promise.resolve({ slug: String(profile.slug) }) }));
}

describe('первый экран страницы компании — рендером', { timeout: 30_000 }, () => {
  beforeEach(() => {
    dbQuery.mockReset(); acceptsPayments.mockReturnValue(false);
    // Сезоны туров сценария — лето 2026; «сегодня» — июнь 2026.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('проверенная компания — без «Проверенный оператор»; реестр — по данным', async () => {
    const { container } = await renderPage();
    expect(container.textContent).not.toMatch(/Проверенн/);
    expect(screen.getByText('В официальном реестре')).toBeTruthy();
  });

  it('плитки, одна кнопка заявки, оговорка и подпись автора — в первом экране', async () => {
    await renderPage();
    const hero = screen.getByRole('heading', { level: 1, name: 'Гид Тестовый' }).closest('section') as HTMLElement;
    const h = within(hero);
    expect(h.getByText('Вожу на вулканы Авачинской группы')).toBeTruthy();
    expect(h.getByText('2')).toBeTruthy();
    expect(hero.querySelector('dl')?.textContent).toMatch(/от 13\s000 ₽/);
    expect(h.getByText('июль–сентябрь')).toBeTruthy();
    expect(h.getByText('Фото: Гид Тестовый')).toBeTruthy();
    const buttons = h.getAllByRole('link', { name: /заявк/i });
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('href')).toBe('#lead-form');
    expect(hero.textContent).toContain('Заявка — не бронь: гид свяжется и подтвердит дату и цену. Оплата — напрямую гиду.');
    // Длинное описание — ниже, своим разделом.
    expect(hero.textContent).not.toContain('ДЛИННОЕ ОПИСАНИЕ');
    const about = screen.getByRole('heading', { level: 2, name: 'О гиде' }).closest('section') as HTMLElement;
    expect(about.textContent).toContain('ДЛИННОЕ ОПИСАНИЕ');
    expect(document.body.textContent).not.toMatch(/четыр/);
    expect(hero.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Форма зовёт его тем же словом, что первый экран.
    expect(screen.getByRole('heading', { level: 2, name: 'Написать гиду' })).toBeTruthy();
    expect(leadFormProps).toHaveBeenLastCalledWith(expect.objectContaining({ recipientDat: 'гиду', recipientNom: 'гид', partnerSlug: 'gid-test', partnerName: 'Гид Тестовый' }));
    // Кнопка героя ведёт к секции формы.
    expect(document.getElementById('lead-form')?.contains(screen.getByRole('heading', { level: 2, name: 'Написать гиду' }))).toBe(true);
  });

  it('оплата через Ведар включена — «напрямую» не обещается; у оператора — «оператор»', async () => {
    acceptsPayments.mockReturnValue(true);
    await renderPage({ ...PROFILE, category: 'operator' });
    const hero = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    expect(hero.textContent).toContain('Заявка — не бронь: оператор свяжется');
    expect(hero.textContent).not.toMatch(/напрямую/);
    expect(screen.getByRole('heading', { level: 2, name: 'Написать оператору' })).toBeTruthy();
  });

  it('сезоны туров прошли (сегодня — декабрь) — плитки «сезон» нет', async () => {
    vi.setSystemTime(new Date('2026-12-05T00:00:00Z'));
    await renderPage();
    const hero = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    expect(hero.querySelector('dl')?.textContent).not.toMatch(/сезон/);
  });

  it('без hero_image и gallery берёт обложкой снимок первого тура с фото (без серого прямоугольника)', async () => {
    await renderPage(
      { ...PROFILE, hero_image: null, gallery: [], gallery_credits: { '/api/images/s3/photos/gid/tour1.jpg': 'Гид Тестовый' } },
      [tour({ id: 't-1', slug: 'tour-1', base_price: '15000', season_start: '01.07.2027', season_end: '30.09.2027', photos: ['/api/images/s3/photos/gid/tour1.jpg'] })],
    );
    const hero = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    const img = hero.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toContain('/api/images/s3/photos/gid/tour1.jpg');
    expect(hero.textContent).toContain('Фото: Гид Тестовый');
  });

  it('подписи автора нет в записи — подписи нет; туров нет — плиток нет', async () => {
    await renderPage({ ...PROFILE, gallery_credits: {} }, []);
    const hero = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    expect(hero.textContent).not.toMatch(/Фото:/);
    expect(hero.querySelector('dl')).toBeNull();
  });
});
