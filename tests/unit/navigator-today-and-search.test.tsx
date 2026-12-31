// @vitest-environment jsdom
/**
 * Навигатор глазами туриста (31.12, слово владельца «теперь навигатор»).
 *
 * Проход по живому сайту: первыми предлагались «Ключевская сопка» и
 * «Мутновский» в день, когда их карточки говорили «Не сегодня» по сводке МЧС,
 * — и ни список, ни предпросмотр, ни экран ведения об этом не молвили слова.
 * Найденные места лежали за нижним краем листа. Стоящему человеку экран через
 * полминуты сообщал о потере сигнала. Полоса согласия делала экран выше
 * телефона, и он уезжал вместе с SOS.
 *
 * Держит рендером и вызовом: слово дня у строки, в предпросмотре и на ходу;
 * «не удалось узнать» не читается как «ограничений нет»; лист поднимается при
 * поиске; молчащий датчик переспрашивается; на экране поля согласия нет.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/script', () => ({ default: () => null }));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/planning',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const BANNED = '11111111-1111-4111-8111-111111111111';
const CALM = '22222222-2222-4222-8222-222222222222';
const REASON = 'МЧС: Вулкан Мутновский: не приближаться';

const verdict = (ban: boolean) => ({
  verdict: ban ? { status: 'no', code: 'alert_ban', reason: REASON, unknown: [], label: 'Не сегодня' } : { status: 'go', code: 'clear', reason: 'x', unknown: [], label: 'Идти' },
  signals: { alerts: ban ? [{ title: 'Вулкан Мутновский: не приближаться', severity: 3, type: 'volcano', zonal: false }] : [], volcanoes: [], inSeason: null, weather: null, closures: [] },
});
const detail = (title: string) => ({
  title, track: [[52.5, 158.1], [52.51, 158.12], [52.53, 158.19]], geometrySource: 'visitkamchatka',
  passport: { grade: 'surveyed' },
  navigability: { verdict: 'orientation_only', canLead: false, reasons: ['Линию не с чем сверить: путевых точек меньше двух'] },
  waypoints: [
    { lat: 52.53, lng: 158.192, position: 1, placeName: 'Дачные', linkKind: 'waypoint' },
    { lat: 52.54, lng: 158.2, position: 2, placeName: 'Мутновская ГеоЭС', linkKind: 'nearby' },
  ],
});

/** «Осторожно»: запрета нет, но код вулкана оранжевый. */
const CAUTION = {
  verdict: { status: 'caution', code: 'volcano_orange', reason: 'x', unknown: [], label: 'Осторожно' },
  signals: { alerts: [], volcanoes: [{ name: 'Мутновский', acc: 'orange' }], inSeason: null, weather: null, closures: [] },
};

function server(opts: { verdictFails?: boolean; caution?: boolean } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (u.endsWith('/verdict')) {
      if (opts.verdictFails) return new Response('', { status: 500 });
      if (opts.caution) return json(CAUTION);
      return json(verdict(u.includes(BANNED)));
    }
    if (u.startsWith('/api/routes?')) {
      return json({ success: true, data: [
        { id: BANNED, title: 'Закрытый вулкан', distanceKm: 6.3, difficulty: null, lineGrade: 'surveyed' },
        { id: CALM, title: 'Спокойный водопад', distanceKm: 4, difficulty: 'easy', lineGrade: 'surveyed' },
      ] });
    }
    if (u.startsWith('/api/routes/search')) return json({ routes: [] });
    if (u.startsWith(`/api/routes/${BANNED}`)) return json({ success: true, data: detail('Закрытый вулкан') });
    if (u.startsWith(`/api/routes/${CALM}`)) return json({ success: true, data: detail('Спокойный водопад') });
    return new Response('{}', { status: 404 });
  }));
}

async function open() {
  const { PlanningClient } = await import('@/app/planning/_PlanningClient');
  return render(<PlanningClient />);
}
const row = (name: RegExp) => screen.findByRole('button', { name }, { timeout: 10_000 });
const handle = () => screen.getByRole('button', { name: /^(Свернуть|Развернуть) приборы$/ });

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/planning?mode=trail');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'geolocation');
  window.history.replaceState(null, '', '/');
});

describe('обстановка на сегодня', () => {
  it('строка закрытого маршрута говорит «Не сегодня», спокойного — нет', { timeout: 30_000 }, async () => {
    server();
    await open();
    await waitFor(async () => expect((await row(/^Закрытый вулкан/)).textContent).toContain('Не сегодня'), { timeout: 10_000 });
    const calm = await row(/^Спокойный водопад/);
    expect(calm.textContent).toContain('На карте');
    expect(calm.textContent).not.toMatch(/Не сегодня|Осторожно/);
    // Неизвестная сложность — молчание, а не прочерк.
    expect((await row(/^Закрытый вулкан/)).textContent).toContain('6.3 км');
    expect((await row(/^Закрытый вулкан/)).textContent).not.toContain('—');
  });

  it('предпросмотр называет причину и не считает места «рядом» точками', { timeout: 30_000 }, async () => {
    server();
    await open();
    fireEvent.click(await row(/^Закрытый вулкан/));
    expect(await screen.findByRole('button', { name: 'Открыть ориентирование' }, { timeout: 10_000 })).toBeTruthy();
    expect(await screen.findByText(REASON)).toBeTruthy();
    expect(screen.getByText(/^1 точка/)).toBeTruthy();
  });

  it('узнать не удалось — так и сказано, в списке и в предпросмотре', { timeout: 30_000 }, async () => {
    server({ verdictFails: true });
    await open();
    expect(await screen.findByText(/узнать не удалось\. Это не значит, что ограничений нет/, {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(await row(/^Спокойный водопад/));
    expect(await screen.findByRole('button', { name: 'К вариантам' }, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getAllByText(/Это не значит, что ограничений нет/).length).toBeGreaterThan(0);
  });

  it('на ходу запрет стоит наверху экрана, нажатие открывает подробности', { timeout: 30_000 }, async () => {
    server();
    localStorage.setItem('active_trail_route_id', BANNED);
    await open();
    const ban = await screen.findByRole('button', { name: new RegExp(`^Не сегодня: ${REASON}`) }, { timeout: 10_000 });
    expect(handle().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(ban);
    expect(handle().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByText(REASON).length).toBeGreaterThan(0);
  });

  it('«Осторожно» и отказ проверки видны на ходу при свёрнутом листе (Bugbot к #4954)', { timeout: 30_000 }, async () => {
    localStorage.setItem('active_trail_route_id', CALM);
    server({ caution: true });
    await open();
    expect(await screen.findByRole('button', { name: /^Осторожно: .*Подробнее$/ }, { timeout: 10_000 })).toBeTruthy();
    expect(handle().getAttribute('aria-expanded')).toBe('false');
    cleanup();
    server({ verdictFails: true });
    await open();
    expect(await screen.findByRole('button', { name: /^Обстановку на сегодня узнать не удалось/ }, { timeout: 10_000 })).toBeTruthy();
    expect(handle().getAttribute('aria-expanded')).toBe('false');
  });

  it('спокойный маршрут — строки запрета нет', { timeout: 30_000 }, async () => {
    server();
    localStorage.setItem('active_trail_route_id', CALM);
    await open();
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u) === `/api/routes/${CALM}/verdict`)).toBe(true), { timeout: 10_000 });
    await act(async () => { await new Promise((ok) => { setTimeout(ok, 30); }); });
    expect(document.querySelector('[data-field-today]')).toBeNull();
  });
});

describe('лист выбора цели', () => {
  it('поднимается, когда ищут, и опускается ручкой', { timeout: 30_000 }, async () => {
    server();
    await open();
    await row(/^Закрытый вулкан/);
    expect(handle().getAttribute('aria-expanded')).toBe('false');
    const input = screen.getByRole('textbox', { name: /Куда идёте/ });
    fireEvent.focus(input);
    expect(handle().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(handle());
    expect(handle().getAttribute('aria-expanded')).toBe('false');
    fireEvent.change(input, { target: { value: 'Авачинский' } });
    expect(handle().getAttribute('aria-expanded')).toBe('true');
    // Состояние приборов на ходу это не трогает.
    expect(localStorage.getItem('field_sheet_open_v1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Очистить поиск' }));
    expect((input as HTMLInputElement).value).toBe('');
  });
});

describe('человек стоит на месте', () => {
  const fix = (accuracy: number) => ({
    coords: { latitude: 53.02, longitude: 158.65, accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
    timestamp: Date.now(),
  });
  /** Слежение прислало одну точку и замолчало; на вопрос датчик отвечает `again`. */
  async function standing(again: number) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server();
    let asked = 0;
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition: (ok: (p: unknown) => void, _e: unknown, o: { maximumAge?: number }) => { if (o.maximumAge === 0) { asked += 1; ok(fix(again)); } },
      watchPosition: (ok: (p: unknown) => void) => { setTimeout(() => ok(fix(8)), 0); return 1; },
      clearWatch: () => undefined,
    } });
    await open();
    expect(await screen.findByText('GPS ±8 м', {}, { timeout: 10_000 })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    return asked;
  }

  it('датчик ответил точно — потери сигнала нет', { timeout: 30_000 }, async () => {
    expect(await standing(9)).toBeGreaterThan(0);
    expect(screen.getByText('GPS ±9 м')).toBeTruthy();
    expect(screen.queryByText(/Последний сигнал/)).toBeNull();
  });

  it('ответил грубо — это не GPS, возраст честно стареет', { timeout: 30_000 }, async () => {
    expect(await standing(1500)).toBeGreaterThan(0);
    expect(screen.getAllByText(/Последний сигнал/).length).toBeGreaterThan(0);
  });
});

describe('полоса согласия', () => {
  it('на «На маршруте» её нет, на «Планировании» — есть', async () => {
    const { default: ThirdPartyScripts } = await import('@/components/legal/ThirdPartyScripts');
    render(<ThirdPartyScripts />);
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-consent-banner]')).toBeNull();
    act(() => {
      window.history.replaceState(null, '', '/planning');
      window.dispatchEvent(new Event('vedar:planning-tab'));
    });
    expect(document.querySelector('[data-consent-banner]')).not.toBeNull();
  });
});
