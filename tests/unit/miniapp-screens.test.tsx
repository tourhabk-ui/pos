/**
 * Экраны мини-приложения туриста (`/m`, набор v2 Эскиза, 06.12) — рендером.
 *
 * Сторож держит обещания макета и решения владельца:
 *  - на каждом экране «SOS · 112» в шапке — сразу tel:112, и под шапкой
 *    «Звонок не открылся? Мои координаты»; через 1,5 с без ухода в фон —
 *    подсказка «наберите 112 вручную»;
 *  - крупная «Позвонить 112» — только 05b, 07, 08;
 *  - красная плашка — только закрытие маршрута или запрет МЧС;
 *  - «Позвонить оператору» — только у подтверждённой брони и только с
 *    номером из API; на 05a звонка нет;
 *  - числа участников и сумм на экранах нет; меток «пример» нет;
 *  - ваучер — POST с номером брони в теле, не в адресе.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/m', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

import { StartScreen, PlacesScreen, RouteScreen, SosScreen, serverCheckedAt, verdictAlert, verdictText } from '@/components/miniapp/app/tourist';
import { NoTripScreen, TripPage, TripScreen, VoucherScreen } from '@/components/miniapp/app/trip';
import { OfflineScreen } from '@/components/miniapp/app/offline';
import { CabinetScreen, GuideScreen, OperatorScreen, PartnerScreen } from '@/components/miniapp/app/roles';
import { MiniAppProvider, forgetTrip, primaryItem } from '@/components/miniapp/app/state';
import type { MiniappTripItem } from '@/lib/miniapp/trip-item';

const SAFETY = { success: true, data: { hasAlert: true, topTitle: 'Пепловый выброс', source: 'МЧС России по Камчатскому краю (VK)', dataUpdatedAt: '2026-12-07T05:21:25.941Z',
  feedTitles: ['Пепловый выброс', 'Природный парк «Налычево» — маршруты закрыты'], feedWhen: [{ createdAt: '2026-12-07T01:17:21.000Z' }, { createdAt: '2026-12-03T04:12:48.000Z' }] } };
const ROUTES = { success: true, data: [{ id: '55cb0779-4e54-4a2b-9f8d-d84828274a0f', title: 'Однодневный поход к Авачинскому вулкану', distanceKm: 5, distanceNote: null, distanceWithApproachKm: null, difficulty: 'medium', place: { slug: 'vulkan-avachinskij', label: 'Авачинский вулкан' } }] };
const ROUTE = { success: true, data: { id: '55cb0779-4e54-4a2b-9f8d-d84828274a0f', title: 'Однодневный поход к Авачинскому вулкану', distanceKm: 5 } };
const verdictOf = (status: string, code: string) => ({ verdict: { status, code, reason: 'Причина из сводки', unknown: [], label: 'x' }, signals: { closures: [] } });

let verdict: unknown = verdictOf('caution', 'alert_warning');
const fetchMock = vi.fn(async (url: string) => {
  const body = url.includes('safety-status') ? SAFETY : url.includes('/verdict') ? verdict : url.startsWith('/api/routes?') ? ROUTES : url.startsWith('/api/routes/') ? ROUTE : null;
  return new Response(JSON.stringify(body), { status: body ? 200 : 404 });
});

beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockClear(); verdict = verdictOf('caution', 'alert_warning'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); forgetTrip(); delete (window as { Telegram?: unknown }).Telegram; });

const item = (over: Partial<MiniappTripItem>): MiniappTripItem => ({
  ref: '101', tour: 'Зимняя рыбалка', date: '2026-12-20', state: 'confirmed', human: 'Подтверждена оператором.',
  situation: { kind: 'later', days: 5 }, voucher: true, ...over,
});

const SCREENS: Array<[string, () => React.ReactElement]> = [
  ['01 Старт', () => <StartScreen />],
  ['02 Куда идёте', () => <PlacesScreen />],
  ['03 Маршрут', () => <RouteScreen id="55cb0779-4e54-4a2b-9f8d-d84828274a0f" />],
  ['04 Заявок нет', () => <NoTripScreen reason="none" />],
  ['04 Не связан', () => <NoTripScreen reason="unlinked" />],
  ['05a Ждём оператора', () => <TripScreen items={[item({ state: 'waiting', voucher: false, human: 'Ждём ответа оператора.' })]} />],
  ['05 Подтверждена', () => <TripScreen items={[item({ operatorPhone: '+7 415 200-00-01' })]} />],
  ['05b День тура', () => <TripScreen items={[item({ state: 'day', operatorPhone: '+7 415 200-00-01', situation: { kind: 'unchecked' } })]} />],
  ['06 Ваучер', () => <VoucherScreen item={item({})} />],
  ['07 SOS', () => <SosScreen />],
  ['08 Нет связи', () => <OfflineScreen trip={{ items: [item({ operatorPhone: '+7 415 200-00-01' })], loadedAt: Date.UTC(2026, 11, 7, 2, 0) }} />],
  ['09 Кабинет', () => <CabinetScreen />],
  ['10 Гид', () => <GuideScreen />],
  ['11 Оператор', () => <OperatorScreen />],
  ['12 Партнёр', () => <PartnerScreen />],
];

describe('каждый экран', () => {
  it.each(SCREENS)('%s: «SOS · 112» сразу tel:112, координаты под шапкой, без «пример»', async (_n, el) => {
    const { container } = render(el());
    await waitFor(() => expect(container.querySelector('.sk')).toBeNull());
    const sos = container.querySelectorAll('header a[data-miniapp-sos]');
    expect(sos.length).toBe(1);
    expect(sos[0]!.getAttribute('href')).toBe('tel:112');
    expect(sos[0]!.textContent).toContain('SOS · 112');
    expect(container.querySelector('[data-miniapp-coords] a')?.textContent).toMatch(/Звонок не открылся\? Мои координаты/);
    expect(container.textContent).not.toMatch(/пример/i);
  });
});

describe('крупная 112 и красный цвет', () => {
  it('крупная «Позвонить 112» — только на 05b, 07 и 08', async () => {
    const withBig = new Set(['05b День тура', '07 SOS', '08 Нет связи']);
    for (const [name, el] of SCREENS) {
      const { container, unmount } = render(el());
      await waitFor(() => expect(container.querySelector('.sk')).toBeNull());
      const big = container.querySelector('a[data-miniapp-call112]');
      expect(Boolean(big), name).toBe(withBig.has(name));
      if (big) expect(big.getAttribute('href')).toBe('tel:112');
      unmount();
    }
  });

  it('красная плашка — только запрет МЧС или закрытие маршрута', () => {
    expect(verdictAlert({ status: 'no', code: 'alert_ban', reason: '', unknown: [], label: '' }).kind).toBe('rd');
    expect(verdictAlert({ status: 'no', code: 'point_closed', reason: '', unknown: [], label: '' }).kind).toBe('rd');
    expect(verdictAlert({ status: 'no', code: 'volcano_red', reason: '', unknown: [], label: '' }).kind).toBe('am');
    expect(verdictAlert({ status: 'no', code: 'out_of_season', reason: '', unknown: [], label: '' }).kind).toBe('am');
    expect(verdictAlert({ status: 'caution', code: 'signals_unknown', reason: '', unknown: [], label: '' }).kind).toBe('am');
    expect(verdictAlert({ status: 'go', code: 'clear', reason: '', unknown: [], label: '' }).kind).toBe('in');
  });

  it('03: закрытый маршрут — красное «Маршрут закрыт» со словом; на 02 красного нет', async () => {
    verdict = verdictOf('no', 'point_closed');
    const r = render(<RouteScreen id="55cb0779-4e54-4a2b-9f8d-d84828274a0f" />);
    await screen.findByText('Маршрут закрыт');
    expect(r.container.querySelectorAll('[data-alert="rd"]').length).toBe(1);
    expect(r.container.textContent).toMatch(/Не выходите на этот маршрут/);
    expect(r.container.textContent).toMatch(/Регистрация в МЧС: проверьте заранее/);
    // Предупреждение края — в карточке, янтарём и со словом, что оно по краю (23.12).
    const region = (await screen.findByText(/маршруты закрыты/)).closest('[data-alert]')!;
    expect(region.getAttribute('data-alert')).toBe('am');
    expect(region.textContent).toMatch(/Сообщение по краю/);
    r.unmount();
    const p = render(<PlacesScreen />);
    await screen.findByText('Авачинский вулкан');
    expect(p.container.querySelector('[data-alert]')).toBeNull();
    expect(p.container.textContent).not.toMatch(/маршруты закрыты/);
  });

  it('звонок не открылся — через 1,5 с подсказка «наберите 112 вручную»', () => {
    vi.useFakeTimers();
    const { container } = render(<StartScreen />);
    expect(container.querySelector('[data-miniapp-call-fallback]')).toBeNull();
    fireEvent.click(container.querySelector('a[data-miniapp-sos]')!);
    act(() => { vi.advanceTimersByTime(1500); });
    expect(container.querySelector('[data-miniapp-call-fallback]')?.textContent).toMatch(/Наберите 112 на телефоне вручную/);
  });
});

describe('Моя поездка', () => {
  it('05a: звонка оператору нет, даже если номер вдруг пришёл', () => {
    const { container } = render(<TripScreen items={[item({ state: 'waiting', voucher: false, operatorPhone: '+7 415 200-00-01' })]} />);
    expect(container.querySelector('a[data-operator-call]')).toBeNull();
    expect(container.textContent).toMatch(/Ждём ответа оператора/);
  });

  it('05 и 05b: «Позвонить оператору» — tel: с номером из API; номера нет — кнопки нет', () => {
    const a = render(<TripScreen items={[item({ operatorPhone: '+7 (415) 200-00-01' })]} />);
    expect(a.container.querySelector('a[data-operator-call]')?.getAttribute('href')).toBe('tel:+74152000001');
    a.unmount();
    const b = render(<TripScreen items={[item({ state: 'day', operatorPhone: '+7 415 200-00-01' })]} />);
    expect(b.container.querySelector('a[data-operator-call]')?.getAttribute('href')).toBe('tel:+74152000001');
    b.unmount();
    const c = render(<TripScreen items={[item({})]} />);
    expect(c.container.querySelector('a[data-operator-call]')).toBeNull();
  });

  it('число участников и сумма на экранах не появляются, даже если оказались в данных', () => {
    const leaky = { ...item({ operatorPhone: '+7 415 200-00-01' }), participants: 777, total_price: 98765 } as unknown as MiniappTripItem;
    for (const el of [<TripScreen key="t" items={[leaky]} />, <VoucherScreen key="v" item={leaky} />, <OfflineScreen key="o" trip={{ items: [leaky], loadedAt: Date.now() }} />]) {
      const { container, unmount } = render(el);
      expect(container.textContent).not.toMatch(/777|98765|98 765/);
      unmount();
    }
  });

  it('время и место сбора — «назначает оператор», не выдуманные', () => {
    const { container } = render(<TripScreen items={[item({})]} />);
    expect(container.textContent).toMatch(/Время и место сбора назначает оператор/);
  });
});

describe('загрузка «Моей поездки»', () => {
  const tgLaunch = () => { (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'auth_date=1&hash=x', openLink: vi.fn(), openTelegramLink: vi.fn() } }; };

  it('Edge ответил 401 без outcome — «брони в кабинете на сайте» и вход, не «подпись устарела»', async () => {
    tgLaunch();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'Не авторизован' }), { status: 401 })));
    render(<MiniAppProvider><TripPage /></MiniAppProvider>);
    await screen.findByText('Брони — в кабинете на сайте');
    expect(screen.getByText('Войти на сайте')).toBeTruthy();
  });

  it('роут отказал подписи — «откройте заново»; аккаунт не связан — вход на сайте', async () => {
    tgLaunch();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ outcome: 'forbidden', reason: 'expired' }), { status: 401 })));
    const a = render(<MiniAppProvider><TripPage /></MiniAppProvider>);
    await screen.findByText('Откройте приложение заново');
    a.unmount();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ outcome: 'unlinked' }), { status: 200 })));
    render(<MiniAppProvider><TripPage /></MiniAppProvider>);
    await screen.findByText('Пока не видим ваши заявки');
  });

  it('подпись уходит в заголовке, не в адресе; ответ не кэшируется', async () => {
    tgLaunch();
    const f = vi.fn(async () => new Response(JSON.stringify({ outcome: 'none' }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    render(<MiniAppProvider><TripPage /></MiniAppProvider>);
    await screen.findByText('Заявок пока нет');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/miniapp/my-trip');
    expect((init.headers as Record<string, string>)['x-vedar-init-data']).toBe('auth_date=1&hash=x');
    expect(init.cache).toBe('no-store');
  });

  it('вне мессенджера — «откройте из чата бота», запроса нет', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    render(<MiniAppProvider><TripPage /></MiniAppProvider>);
    await act(async () => { vi.advanceTimersByTime(3200); });
    await screen.findByText('Откройте приложение из чата Кузьмича');
    expect(f).not.toHaveBeenCalled();
  });
});

describe('ваучер', () => {
  it('«Открыть ваучер (PDF)» — POST с номером в теле и подписью в заголовке, без кэша', async () => {
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'auth_date=1&hash=x', openLink: vi.fn(), openTelegramLink: vi.fn(), colorScheme: 'light' } };
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
    const pdfFetch = vi.fn(async () => new Response(new Blob(['%PDF']), { status: 200, headers: { 'content-type': 'application/pdf' } }));
    vi.stubGlobal('fetch', pdfFetch);
    render(<MiniAppProvider><VoucherScreen item={item({ ref: '4242' })} /></MiniAppProvider>);
    await new Promise((r) => setTimeout(r, 150));
    fireEvent.click(screen.getByRole('button', { name: /Открыть ваучер/ }));
    await waitFor(() => expect(pdfFetch).toHaveBeenCalled());
    const [url, init] = pdfFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/miniapp/voucher');
    expect(url).not.toMatch(/4242/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ ref: '4242' });
    expect((init.headers as Record<string, string>)['x-vedar-platform']).toBe('telegram');
    expect(init.cache).toBe('no-store');
  });

  it('06: кнопки «Сохранить для офлайна» нет, пока копия на телефоне не сохраняется (#3909)', () => {
    const { container } = render(<VoucherScreen item={item({})} />);
    expect(container.textContent).not.toMatch(/Сохранить для офлайна/);
    expect(container.textContent).toMatch(/копия на телефоне пока не сохраняется/);
  });
});

describe('SOS и роли', () => {
  it('07: «Мои координаты» — /sos во внешнем браузере через мост', () => {
    const openLink = vi.fn(() => true);
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'auth_date=1&hash=x', openLink, openTelegramLink: vi.fn() } };
    const { container } = render(<SosScreen />);
    const a = container.querySelector('[data-miniapp-coords] a')!;
    expect(a.getAttribute('href')).toBe('/sos');
    fireEvent.click(a);
    expect(openLink).toHaveBeenCalledWith(`${window.location.origin}/sos`);
  });

  it('с обычных экранов «Мои координаты» ведёт на экран SOS приложения', () => {
    const { container } = render(<StartScreen />);
    expect(container.querySelector('[data-miniapp-coords] a')?.getAttribute('href')).toBe('/m/sos');
  });

  it('09–12: только двери на сайт и в бот — без входа по аккаунту в приложении', () => {
    for (const el of [<CabinetScreen key="c" />, <GuideScreen key="g" />, <OperatorScreen key="o" />, <PartnerScreen key="p" />]) {
      const { container, unmount } = render(el);
      expect(container.textContent).not.toMatch(/Войти как|Проверить привязку/);
      expect(container.querySelector('input, form')).toBeNull();
      unmount();
    }
    const { container } = render(<CabinetScreen />);
    const loginHref = container.querySelector('a[href^="https://vedarai.ru/auth/login"]')?.getAttribute('href') ?? '';
    expect(loginHref).toContain('utm_source=max');
    expect(loginHref).toContain('utm_medium=miniapp');
  });
});

describe('исправления по замечаниям Эскиза к #4232 (11.12)', () => {
  const past = item({ ref: '201', tour: 'Старая поездка (прошла)', date: '2026-11-20', state: 'closed', human: 'Дата поездки прошла.' });
  const fresh = item({ ref: '202', tour: 'Новая заявка: вулкан', date: '2026-12-20', state: 'waiting', voucher: false, human: 'Ждём ответа оператора.' });

  it('primaryItem: прошедшая закрытая не главная, главная — новая заявка', () => {
    expect(primaryItem([past, fresh])?.ref).toBe('202');
    expect(primaryItem([fresh, past])?.ref).toBe('202');
  });

  it('primaryItem: среди будущих главная ближайшая по дате; день тура и подтверждённая идут раньше ждущей', () => {
    const a = item({ ref: 'a', state: 'confirmed', date: '2026-12-30' });
    const b = item({ ref: 'b', state: 'confirmed', date: '2026-12-15' });
    const w = item({ ref: 'w', state: 'waiting', date: '2026-12-12' });
    const d = item({ ref: 'd', state: 'day', date: '2026-12-11' });
    expect(primaryItem([a, b])?.ref).toBe('b');
    expect(primaryItem([w, a, b])?.ref).toBe('b');
    expect(primaryItem([w, a, b, d])?.ref).toBe('d');
  });

  it('primaryItem: среди одних закрытых главная самая свежая; без дат — первая; пусто — null', () => {
    const o1 = item({ ref: 'o1', state: 'closed', date: '2026-10-01' });
    const o2 = item({ ref: 'o2', state: 'closed', date: '2026-11-20' });
    expect(primaryItem([o1, o2])?.ref).toBe('o2');
    expect(primaryItem([item({ ref: 'n1', state: 'closed', date: null }), item({ ref: 'n2', state: 'closed', date: null })])?.ref).toBe('n1');
    expect(primaryItem([])).toBeNull();
  });

  it('экран «Моя поездка»: новая заявка — главная, прошедшая — в «Другие брони», телефона оператора нет', () => {
    const { container } = render(<TripScreen items={[past, fresh]} />);
    expect(container.querySelector('main h1.t')?.textContent).toBe('Новая заявка: вулкан');
    const others = [...container.querySelectorAll('.card')].find((c) => c.querySelector('h2')?.textContent === 'Другие брони');
    expect(others?.textContent).toContain('Старая поездка (прошла)');
    expect(others?.textContent).not.toContain('Новая заявка');
    expect(container.querySelector('[data-operator-call]')).toBeNull();
  });

  it('вердикт: оговорка «Не смог узнать… не значит, что спокойно» в основном тексте плашки, не в строке источника', async () => {
    verdict = { verdict: { status: 'caution', code: 'alert_warning', reason: 'Причина из сводки', unknown: ['погоду', 'закрытия'], label: 'x' }, signals: { closures: [] } };
    const { container } = render(<RouteScreen id="55cb0779-4e54-4a2b-9f8d-d84828274a0f" />);
    await waitFor(() => expect(container.querySelector('[data-alert]')).not.toBeNull());
    const al = container.querySelector('[data-alert]')!;
    expect(al.querySelector('p')?.textContent).toBe('Причина из сводки. Не смог узнать: погоду, закрытия. Это не значит, что спокойно.');
    expect(al.querySelector('.src')?.textContent).toBe('Сводка Ведара по маршруту');
  });

  it('verdictText: формулировка прежняя, точки не задваиваются, запрет сохраняет «Не выходите»', () => {
    expect(verdictText('Причина', false, [])).toBe('Причина');
    expect(verdictText('Причина.', false, ['погоду'])).toBe('Причина. Не смог узнать: погоду. Это не значит, что спокойно.');
    expect(verdictText('Закрыто', true, ['погоду'])).toBe('Закрыто. Не выходите на этот маршрут. Не смог узнать: погоду. Это не значит, что спокойно.');
  });

  it('стили: у списка на экране SOS есть цифры, у заголовка карточки жирность 700', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(process.cwd(), 'app/m/miniapp.css'), 'utf-8');
    expect(css).toMatch(/\.vm \.ol \{[^}]*list-style:\s*decimal/);
    expect(css).toMatch(/\.vm \.card h2 \{[^}]*font-weight:\s*700/);
    const { container } = render(<SosScreen />);
    const ol = container.querySelector('ol.ol');
    expect(ol).not.toBeNull();
    expect(ol!.querySelectorAll('li').length).toBe(3);
  });
});

describe('11.12: заглушки, повтор, время сервера', () => {
  const tgLaunch = () => { (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'auth_date=1&hash=x', openLink: vi.fn(), openTelegramLink: vi.fn() } }; };
  const ID = '55cb0779-4e54-4a2b-9f8d-d84828274a0f';

  it('загрузка — заглушка с зарезервированной высотой, а не одна строка: обстановка, маршруты, вердикт, поездка', async () => {
    const never = new Promise<Response>(() => undefined);
    vi.stubGlobal('fetch', vi.fn(() => never));
    const heights: Record<string, number> = {};
    for (const [name, el] of [
      ['places', <PlacesScreen key="p" />],
      ['route', <RouteScreen key="r" id={ID} />],
    ] as const) {
      const { container, unmount } = render(el);
      const sk = Array.from(container.querySelectorAll<HTMLElement>('[data-skeleton]'));
      expect(sk.length, name).toBeGreaterThan(0);
      for (const b of sk) {
        expect(b.getAttribute('role')).toBe('status');
        expect(Number.parseInt(b.style.minHeight, 10)).toBeGreaterThanOrEqual(90);
        expect(b.querySelector('.sk')?.textContent).toMatch(/Загружаю|Проверяю/);
      }
      heights[name] = sk.length;
      unmount();
    }
    tgLaunch();
    render(<MiniAppProvider><TripPage /></MiniAppProvider>);
    const trip = document.querySelector<HTMLElement>('[data-skeleton]');
    expect(Number.parseInt(trip!.style.minHeight, 10)).toBeGreaterThanOrEqual(280);
  });

  it('заглушки без красного, стекла и блюра (CSS)', () => {
    const css = readFileSync(join(process.cwd(), 'app/m/miniapp.css'), 'utf-8');
    const block = css.slice(css.indexOf('.vm .skl'), css.indexOf('.vm .skb.s') + 60);
    expect(block).not.toMatch(/blur|backdrop|filter|--vm-dg|--vm-sos|#B91C1C|red|animation/i);
  });

  it('сбой: «Повторить» заново спрашивает сервер и показывает брони', async () => {
    tgLaunch();
    const f = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ outcome: 'none' }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    render(<MiniAppProvider><TripPage /></MiniAppProvider>);
    await screen.findByText('Список броней не загрузился');
    expect(screen.queryByRole('button', { name: /Обновить/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    await screen.findByText('Заявок пока нет');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('подпись устарела: «Обновить» повторяет запрос, «Повторить» тут нет', async () => {
    tgLaunch();
    const f = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ outcome: 'forbidden', reason: 'expired' }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ outcome: 'unlinked' }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    render(<MiniAppProvider><TripPage /></MiniAppProvider>);
    await screen.findByText('Откройте приложение заново');
    expect(screen.queryByRole('button', { name: /Повторить/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Обновить/ }));
    await screen.findByText('Пока не видим ваши заявки');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('кнопки повтора нет на «Заявок нет» и «Не связан»', () => {
    for (const reason of ['none', 'unlinked', 'closed', 'outside'] as const) {
      const { container, unmount } = render(<NoTripScreen reason={reason} onRetry={() => undefined} />);
      expect(container.querySelector('[data-retry]'), reason).toBeNull();
      unmount();
    }
  });

  it('текст «брони не открыты» больше не говорит «пока не открыт»', () => {
    const { container } = render(<NoTripScreen reason="closed" />);
    expect(container.textContent).not.toMatch(/пока не открыт/);
    expect(container.textContent).toMatch(/кабинете на сайте/);
  });

  it('«данные на …» — время из ответа сервера, а не часы телефона', async () => {
    verdict = { ...verdictOf('caution', 'alert_warning'), checked_at: '2026-12-07T05:21:25.941Z' };
    // Часы телефона уведены на год вперёд: если бы время брали с них, подпись была бы 2027.
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2027-12-07T00:00:00Z') });
    const { container } = render(<RouteScreen id={ID} />);
    await screen.findByText('Осторожно');
    // 05:21 UTC = 17:21 по Камчатке
    expect(container.querySelector('.sub')?.textContent).toMatch(/данные на 7 дек\.?,? 17:21 по Камчатке/);
    expect(container.textContent).not.toMatch(/2027/);
  });

  it('сервер времени не дал — подписи «данные на» нет вовсе, а не «сейчас» с часов телефона', async () => {
    const { container } = render(<RouteScreen id={ID} />);
    await screen.findByText('Осторожно');
    expect(container.querySelector('.sub')?.textContent).not.toMatch(/данные на/);
    expect(serverCheckedAt(null)).toBeNull();
    expect(serverCheckedAt({ checked_at: 'не время' } as never)).toBeNull();
    expect(serverCheckedAt({ checked_at: '2026-12-07T05:21:25.941Z' } as never)).toBe(Date.parse('2026-12-07T05:21:25.941Z'));
  });
});
