/**
 * «Куда водит» и «Регистрация в МЧС» на странице компании /operators/[slug] —
 * часть 3 шаблона лендинга (задание Фло 05.12; слово владельца 04.12 «Да,
 * передавай Фло»).
 *
 * Сторож судит поведение: статус места — вызовом на граничных данных, блоки —
 * рендером, страницу — рендером с подставной базой. Отбор мест по связям
 * туров — на настоящем PostgreSQL (tests/integration/landing-places.pg.test.ts).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';

const dbQuery = vi.fn();
const poolQuery = vi.fn();
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => dbQuery(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...a) } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/operators/OperatorLeadForm', () => ({ OperatorLeadForm: () => null }));
vi.mock('@/lib/payments/accepting', () => ({ platformAcceptsPayments: () => false }));

import { landingPlace, landingPlacesFromRows, LANDING_PLACES_SHOWN, type LandingPlaceRow } from '@/lib/operators/landing-places';
import { LandingPlaces, LandingMchs } from '@/components/operators/LandingPlaces';
import { PLACE_DAY_ANSWER, PLACE_DAY_GREEN_SCOPE } from '@/lib/safety/place-day-words';
import { PARK_SEASON_ANSWER, PARK_SEASON_NOTE, kamchatkaStamp } from '@/lib/safety/place-day-status';
import { MCHS_WHO_SUBMITS } from '@/lib/safety/mchs-chat';

const NOW = Date.parse('2026-12-05T10:00:00Z');
const FRESH = '2026-12-05T09:55:00Z';

const row = (over: Partial<LandingPlaceRow> = {}): LandingPlaceRow => ({
  place_id: 'p-1', place_name: 'Вулкан Горелый', place_slug: 'vulkan-gorelyy', place_ark_id: 'a-1',
  location_type: 'volcano', zone: 'avachinsky',
  is_open: true, status: 'green', status_at: FRESH, status_reason: null, active_alerts: [], alert_message: null,
  ...over,
});

describe('статус места на сегодня — правило и слова карточки места', () => {
  it('свежий цвет — слова карточки; предупреждение — причиной', () => {
    expect(landingPlace(row(), NOW)).toMatchObject({ level: 'green', answer: PLACE_DAY_ANSWER.green, reason: null, type: 'вулкан', href: '/places/vulkan-gorelyy' });
    expect(landingPlace(row({ status: 'green', active_alerts: ['Ветер до 25 м/с'] }), NOW))
      .toMatchObject({ answer: 'Серьёзных предупреждений нет', reason: 'Ветер до 25 м/с' });
    expect(landingPlace(row({ status: 'yellow', active_alerts: ['Парк закрыт на осенний период', 'Парк закрыт на осенний период'] }), NOW))
      .toMatchObject({ level: 'yellow', answer: PLACE_DAY_ANSWER.yellow, reason: 'Парк закрыт на осенний период' });
    expect(landingPlace(row({ status: 'red', active_alerts: ['Вулкан Мутновский — не приближаться'] }), NOW))
      .toMatchObject({ level: 'red', answer: 'Сегодня там опасно' });
  });

  it('краевое предупреждение МЧС (regional_mchs / regional_ban) — спокойная подача без «Сегодня там опасно» и янтарной подложки', () => {
    const r = landingPlacesFromRows([
      row({ place_id: 'p-1', place_name: 'Вулкан Горелый', status: 'red', status_reason: 'regional_ban', active_alerts: ['Экстренное предупреждение на 19-21 декабря (лавины)'] }),
      row({ place_id: 'p-2', place_name: 'Бухта Русская', location_type: 'bay', status: 'yellow', status_reason: 'regional_mchs', active_alerts: ['По краю действует предупреждение МЧС'] }),
    ], [], NOW);
    expect(r.places[0]).toMatchObject({ level: 'red', regional: true, answer: 'Экстренное предупреждение МЧС по краю' });
    expect(r.places[1]).toMatchObject({ level: 'yellow', regional: true, answer: 'По краю действует предупреждение МЧС' });
    render(<LandingPlaces result={r} />);
    const section = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    expect(section.textContent).not.toContain('Сегодня там опасно');
    expect(section.querySelector('[data-testid="landing-places-regional"]')?.textContent).toContain('Сводка Ведара');
    const gorely = within(section).getByRole('link', { name: /Вулкан Горелый/ });
    const ans = gorely.querySelector('[data-level="red"]') as HTMLElement;
    expect(ans.getAttribute('data-regional')).toBe('true');
    expect(ans.className).not.toContain('text-[var(--warning)]');
    expect(gorely.textContent).not.toContain('лавины');
    cleanup();
  });

  it('закрыто человеком — причина записанная, иначе без выдуманной', () => {
    expect(landingPlace(row({ is_open: false, alert_message: 'Закрыто дирекцией парка' }), NOW))
      .toMatchObject({ level: 'closed', answer: 'Закрыто для посещения', reason: 'Закрыто дирекцией парка' });
    expect(landingPlace(row({ is_open: false, active_alerts: ['старое'] }), NOW)).toMatchObject({ level: 'closed', reason: null });
  });

  it('пересчёт старше трёх часов или не было — «не знаем»; прошлое предупреждение не роняется, но идёт с рамкой давности', () => {
    const stale = landingPlace(row({ status: 'red', status_at: '2026-12-04T09:00:00Z', active_alerts: ['вчерашнее'] }), NOW);
    expect(stale).toMatchObject({ level: 'unknown', answer: PLACE_DAY_ANSWER.unknown, reason: 'В последнем пересчёте: вчерашнее' });
    expect(landingPlace(row({ status: null, status_at: null }), NOW)).toMatchObject({ level: 'unknown', reason: null });
  });

  it('межсезонное закрытие троп парка называется закрытием, а не опасностью', () => {
    expect(landingPlace(row({ status: 'yellow', status_reason: 'park_season', active_alerts: ['Парк закрыт'] }), NOW))
      .toMatchObject({ level: 'yellow', answer: PARK_SEASON_ANSWER, reason: null, parkSeason: true });
  });

  it('без ЧПУ ссылка — на ark_id; тип не записан — без типа', () => {
    expect(landingPlace(row({ place_slug: null, location_type: null }), NOW)).toMatchObject({ href: '/places/a-1', type: null });
  });

  it(`мест больше ${LANDING_PLACES_SHOWN} — остальные названы числом, а не отрезаны молча`, () => {
    const rows = Array.from({ length: LANDING_PLACES_SHOWN + 3 }, (_, i) => row({ place_id: `p-${i}` }));
    const r = landingPlacesFromRows(rows, [], NOW);
    expect(r.places).toHaveLength(LANDING_PLACES_SHOWN);
    expect(r.hidden).toBe(3);
  });
});

describe('блок «Куда водит» рендером', () => {
  beforeEach(() => cleanup());

  it('подпись дня и время пересчёта; предупреждение — янтарём, без красного; строка мест без карточки', () => {
    const r = landingPlacesFromRows([
      row({ place_id: 'p-1', place_name: 'Дачные горячие источники', location_type: 'hot_spring', status: 'red', active_alerts: ['Вулкан Мутновский — не приближаться'] }),
      row({ place_id: 'p-2', place_name: 'Курильское озеро', location_type: 'lake' }),
    ], ['Ганальские Востряки', 'Халактырский пляж'], NOW);
    const { container } = render(<LandingPlaces result={r} />);
    const section = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    expect(section.textContent).toContain('Это сегодняшняя обстановка, а не прогноз на даты туров.');
    expect(section.textContent).toContain(`Сводки пересчитаны ${kamchatkaStamp(FRESH)} по Камчатке.`);
    const red = within(section).getByRole('link', { name: /Дачные горячие источники/ });
    expect(red.getAttribute('href')).toBe('/places/vulkan-gorelyy');
    const answer = red.querySelector('[data-level="red"]') as HTMLElement;
    expect(answer.textContent).toBe('Сегодня там опасно');
    expect(answer.className).toContain('text-[var(--warning)]');
    expect(red.textContent).toContain('Вулкан Мутновский — не приближаться');
    // Красный на странице — только SOS: статус места его не берёт.
    expect(container.innerHTML).not.toMatch(/--danger/);
    const green = within(section).getByRole('link', { name: /Курильское озеро/ }).querySelector('[data-level="green"]') as HTMLElement;
    expect(green.className).not.toMatch(/--success|--warning/);
    expect(section.textContent).toContain('У туров «Ганальские Востряки» и «Халактырский пляж» не отмечено ни одного места с карточкой на Ведаре — обстановки по ним здесь нет.');
    // Оговорка зелёного — та же, что на карточке места, один раз под списком.
    expect(section.textContent).toContain(PLACE_DAY_GREEN_SCOPE);
    expect(section.textContent).not.toContain(PARK_SEASON_NOTE);
  });

  // Свежий взгляд #4186: над строками «не знаем» «сегодняшняя обстановка» была бы неправдой.
  it('свежего пересчёта нет ни у одного места — «сегодняшняя обстановка» не говорится, время старого пересчёта не печатается', () => {
    const old = '2026-12-04T09:00:00Z';
    const r = landingPlacesFromRows([row({ status_at: old }), row({ place_id: 'p-2', status_at: old })], [], NOW);
    expect(r).toMatchObject({ known: false, checkedAt: null });
    render(<LandingPlaces result={r} />);
    const section = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    expect(section.textContent).not.toMatch(/сегодняшняя обстановка/);
    expect(section.textContent).toContain('Обстановку на сегодня по этим местам не знаем. Это и не прогноз на даты туров.');
    expect(section.textContent).not.toContain(kamchatkaStamp(old));
    // Зелёного на экране нет — нет и его оговорки.
    expect(section.textContent).not.toContain(PLACE_DAY_GREEN_SCOPE);
  });

  // Bugbot #4186: подпись решают строки, а не свежесть пересчёта сама по себе.
  it('свежий зелёный вне сводок края — строка «не знаем», и подпись не говорит «сегодняшняя» и не называет его время', () => {
    const r = landingPlacesFromRows([row({ zone: 'kuril_north' })], [], NOW);
    expect(r.places[0].level).toBe('unknown');
    expect(r).toMatchObject({ known: false, checkedAt: null });
    render(<LandingPlaces result={r} />);
    const section = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    expect(section.textContent).not.toMatch(/сегодняшняя обстановка|Сводки пересчитаны/);
  });

  it('закрыто человеком при устаревшем пересчёте — подпись «сегодняшняя», но без времени старого пересчёта', () => {
    const old = '2026-12-04T09:00:00Z';
    const r = landingPlacesFromRows([row({ is_open: false, status_at: old }), row({ place_id: 'p-2', status_at: old })], [], NOW);
    expect(r).toMatchObject({ known: true, checkedAt: null });
    render(<LandingPlaces result={r} />);
    const section = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    expect(section.textContent).toContain('Это сегодняшняя обстановка, а не прогноз на даты туров.');
    expect(section.textContent).not.toMatch(/Сводки пересчитаны|не знаем\. Это и не прогноз/);
    expect(section.textContent).toContain('Закрыто для посещения');
  });

  it('время в подписи — самое позднее среди строк с цветом, устаревший его не перебивает', () => {
    const r = landingPlacesFromRows([
      row({ place_id: 'p-1', status_at: '2026-12-05T09:50:00Z' }),
      row({ place_id: 'p-2', status_at: '2026-12-05T09:55:00Z' }),
      row({ place_id: 'p-3', status_at: 'not-a-date' }),
    ], [], NOW);
    expect(r.checkedAt).toBe('2026-12-05T09:55:00Z');
  });

  it('межсезонье парка — пояснение про выезды операторов под списком; мест больше предела — число без «на страницах туров»', () => {
    const rows = [
      row({ place_id: 'p-0', status: 'yellow', status_reason: 'park_season' }),
      ...Array.from({ length: LANDING_PLACES_SHOWN + 1 }, (_, i) => row({ place_id: `p-${i + 1}`, status: 'yellow', active_alerts: ['Ветер'] })),
    ];
    render(<LandingPlaces result={landingPlacesFromRows(rows, [], NOW)} />);
    const section = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    expect(section.textContent).toContain(PARK_SEASON_NOTE);
    expect(section.textContent).toContain('Ещё мест из туров: 2 — здесь не показаны.');
    expect(section.textContent).not.toMatch(/на страницах туров/);
  });

  it('одного тура без места — единственным числом; мест нет — без подписи дня', () => {
    render(<LandingPlaces result={landingPlacesFromRows([], ['Маяк'], NOW)} />);
    const section = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    expect(section.textContent).toContain('У тура «Маяк» не отмечено ни одного места с карточкой на Ведаре — обстановки по нему здесь нет.');
    expect(section.textContent).not.toMatch(/сегодняшняя обстановка/);
  });

  it('места не прочитались — третий исход словами, не «всё спокойно» и не пустота', () => {
    render(<LandingPlaces result={{ state: 'failed' }} />);
    const section = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    // Эскиз 14.12 (PASS #4350): одна строка-ссылка на /safety, без «прочитать не удалось».
    const link = within(section).getByRole('link', { name: 'Предупреждения МЧС и закрытия — на странице безопасности' });
    expect(link.getAttribute('href')).toBe('/safety');
    expect(section.textContent).not.toMatch(/прочитать не удалось/);
    expect(section.querySelector('[role="alert"]')).toBeNull();
  });

  it('ни мест, ни туров без места — блока нет', () => {
    const { container } = render(<LandingPlaces result={landingPlacesFromRows([], [], NOW)} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('блок «Регистрация в МЧС» рендером', () => {
  beforeEach(() => cleanup());

  it('словами /register: кто подаёт, срок, разрешение парка отдельно; ссылка на /register; без «обязательна»', () => {
    render(<LandingMchs who="гид" />);
    const section = screen.getByRole('heading', { level: 2, name: /Регистрация в МЧС/ }).closest('section') as HTMLElement;
    expect(section.textContent).toContain(MCHS_WHO_SUBMITS);
    expect(section.textContent).toContain('Кто подаёт её за группу — гид или вы, уточните, когда гид подтвердит вашу заявку на тур.');
    expect(section.textContent).toMatch(/рабочих дней до начала маршрута/);
    expect(section.textContent).toContain('разрешение парка, это отдельно от МЧС');
    expect(within(section).getByRole('link', { name: 'Данные для МЧС и контроль возвращения' }).getAttribute('href')).toBe('/register');
    expect(section.textContent).not.toMatch(/обязательн|зарегистрирован|мы напомним/i);
  });
});

const PROFILE = {
  id: 'p-1', slug: 'gid-test', name: 'Гид Тестовый', category: 'guide',
  description: null, short_description: 'Вожу на вулканы',
  hero_image: null, logo_image: null, gallery: [], gallery_credits: {},
  services: null, features: null, faq: null, season_info: null, reviews_data: null, contacts: null, location: null,
  legal_info: null, contact: null, rating: '0', review_count: '0', is_verified: true,
  registry_status: null, registry_number: null, registry_checked_at: null, created_at: '2026-10-01',
  materials_consent: null,
};
const TOUR = {
  id: '1', slug: 'tur-1', title: 'Тур 1', short_description: null, base_price: '10000', price_unit: 'per_person',
  duration_type: 'day', multi_day_count: null, duration_hours: null, season_start: '01.07.2026', season_end: '30.09.2026',
  photos: null, tour_image: null,
};

describe('страница компании: «Куда водит» и МЧС рендером', { timeout: 30_000 }, () => {
  beforeEach(() => {
    cleanup();
    dbQuery.mockReset();
    poolQuery.mockReset();
  });

  async function renderPage(tours: unknown[]) {
    dbQuery.mockImplementation((sql: string) => Promise.resolve({ rows: /FROM operator_tours/.test(String(sql)) ? tours : [PROFILE] }));
    const { default: OperatorProfilePage } = await import('@/app/operators/[slug]/page');
    return render(await OperatorProfilePage({ params: Promise.resolve({ slug: 'gid-test' }) }));
  }

  it('места туров компании — со статусом дня; оба блока стоят после туров', async () => {
    poolQuery.mockImplementation((sql: string) => Promise.resolve({
      rows: /SELECT t\.title/.test(String(sql)) ? [] : [row({ place_name: 'Вулкан Горелый', status_at: new Date().toISOString() })],
    }));
    await renderPage([TOUR]);
    const places = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    expect(within(places).getByRole('link', { name: /Вулкан Горелый/ }).textContent).toContain(PLACE_DAY_ANSWER.green);
    const mchs = screen.getByRole('heading', { level: 2, name: /Регистрация в МЧС/ }).closest('section') as HTMLElement;
    const tours = screen.getByRole('heading', { level: 2, name: 'Туры' }).closest('section') as HTMLElement;
    // Порядок в документе: туры → куда водит → МЧС.
    expect(tours.compareDocumentPosition(places) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(places.compareDocumentPosition(mchs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Запрос мест получает id компании, а не адрес страницы.
    expect(poolQuery.mock.calls.every((c) => (c[1] as unknown[])[0] === PROFILE.id)).toBe(true);
  });

  it('база мест отказала — страница стоит, блок говорит «не удалось прочитать»', async () => {
    poolQuery.mockRejectedValue(Object.assign(new Error('boom'), { code: '57014' }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderPage([TOUR]);
    expect(screen.getByRole('heading', { level: 2, name: 'Туры' })).toBeTruthy();
    const places = screen.getByRole('heading', { level: 2, name: 'Куда водит' }).closest('section') as HTMLElement;
    // Эскиз 14.12: вместо «прочитать не удалось» — ссылка на /safety.
    const safety = within(places).getByRole('link', { name: 'Предупреждения МЧС и закрытия — на странице безопасности' });
    expect(safety.getAttribute('href')).toBe('/safety');
    expect(places.textContent).not.toMatch(/прочитать не удалось/);
    // Отказ не глушится: имя проверки и SQLSTATE — в лог.
    expect(err.mock.calls.some((c) => String(c[0]).includes('[landing-places]') && JSON.stringify(c[1]).includes('57014'))).toBe(true);
    err.mockRestore();
  });

  it('туров нет — ни «Куда водит», ни МЧС, даже если места не прочитались', async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    await renderPage([]);
    expect(screen.queryByRole('heading', { level: 2, name: 'Куда водит' })).toBeNull();
    expect(screen.queryByRole('heading', { level: 2, name: /Регистрация в МЧС/ })).toBeNull();
    cleanup();
    // Без туров строке «не удалось прочитать» не о чем говорить.
    poolQuery.mockRejectedValue(new Error('boom'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderPage([]);
    expect(screen.queryByRole('heading', { level: 2, name: 'Куда водит' })).toBeNull();
    err.mockRestore();
  });
});
