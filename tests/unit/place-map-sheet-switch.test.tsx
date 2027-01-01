// @vitest-environment jsdom
/**
 * Лист места на карте не размонтируется, когда выбирают другое место
 * (замечание ревью #4818, прислано владельцем 29.12). Судится рендером: под
 * именем нового места не стоит ни статус, ни описание, ни ссылка прежнего.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }), usePathname: () => '/map' }));

import { PlaceMapSheet } from '@/components/map/PlaceMapSheet';

const AVALANCHE = 'Лавинная опасность на склонах Горелого';
const body = (slug: string, description: string, alerts: string[]) => ({
  success: true,
  data: {
    slug, description, photoUrl: null, routes: [{ id: `r-${slug}`, title: `Маршрут ${slug}` }],
    realtime: { isOpen: true, activeAlerts: alerts, updatedAt: '2026-12-29T05:55:00Z' },
  },
});

/** Ответы приходят, когда их отпустит тест. */
function heldFetch() {
  const waiting = new Map<string, { ok: (b: unknown) => void; fail: () => void }>();
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise((resolve, reject) => {
    waiting.set(url, { ok: (b) => resolve({ json: () => Promise.resolve(b) }), fail: () => reject(new Error('сеть')) });
  })));
  return (id: string) => waiting.get(`/api/places/${id}`)!;
}
const sheet = (id: string, title: string) => (
  <PlaceMapSheet
    initialData={{ id, title, locationType: 'volcano', lat: 52.5, lng: 158, description: '' }}
    userPos={null} isOffline={false} onClose={() => {}} distLabel={null}
  />
);
const text = () => screen.getByTestId('place-map-sheet').textContent ?? '';
const links = () => screen.getAllByRole('link').map((a) => a.getAttribute('href') ?? '').join(' ');
const nothingOfFirst = () => {
  expect(text()).toContain('Мутновский');
  expect(text()).not.toMatch(/Лавинная опасность|Описание Горелого|Маршрут gorelyj/);
  expect(links()).not.toContain('gorelyj');
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('лист места: выбрали другое место', () => {
  it('до ответа, после отказа и после ответа — только о новом месте', async () => {
    const answer = heldFetch();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = render(sheet('p1', 'Горелый'));
    await act(async () => answer('p1').ok(body('gorelyj', 'Описание Горелого', [AVALANCHE])));
    await waitFor(() => expect(text()).toContain(AVALANCHE));

    rerender(sheet('p2', 'Мутновский'));
    nothingOfFirst();
    await act(async () => answer('p2').fail());
    await waitFor(() => expect(text()).toContain('Опасности места не загрузились'));
    nothingOfFirst();
  });

  it('запоздавший ответ о прежнем месте не вытесняет нынешнее', async () => {
    const answer = heldFetch();
    const { rerender } = render(sheet('p1', 'Горелый'));
    rerender(sheet('p2', 'Мутновский'));
    await act(async () => answer('p2').ok(body('mutnovskij', 'Описание Мутновского', [])));
    await waitFor(() => expect(text()).toContain('Описание Мутновского'));
    await act(async () => answer('p1').ok(body('gorelyj', 'Описание Горелого', [AVALANCHE])));
    expect(text()).toContain('Описание Мутновского');
    nothingOfFirst();
  });
});

describe('лист места: чего не узнали, о том не говорим «нет»', () => {
  const status = () => screen.getByTestId('sheet-safety-status').textContent ?? '';
  const open = (alerts: number | null, isOffline = false) => render(
    <PlaceMapSheet
      initialData={{ id: 'p1', title: 'Горелый', locationType: 'volcano', lat: 52.5, lng: 158, description: '' }}
      userPos={null} isOffline={isOffline} regionalAlertCount={alerts} onClose={() => {}} distLabel={null}
    />,
  );

  it('без связи — «не проверены», даже если число осталось с прошлого раза', () => {
    for (const alerts of [null, 0, 7]) {
      open(alerts, true);
      expect(status()).toMatch(/Нет связи: .*не проверены/);
      expect(status()).not.toMatch(/сейчас|не зафиксированы/);
      cleanup();
    }
  });

  it('число по краю неизвестно — «не проверены», ноль — «сейчас нет»', async () => {
    const answer = heldFetch();
    open(null);
    expect(status()).toContain('Проверяем ограничения');
    await act(async () => answer('p1').ok(body('gorelyj', '', [])));
    await waitFor(() => expect(status()).toContain('не зафиксированы'));
    expect(status()).toContain('Предупреждения МЧС по краю не проверены');
    cleanup();
    open(0);
    await act(async () => answer('p1').ok(body('gorelyj', '', [])));
    await waitFor(() => expect(status()).toContain('предупреждений МЧС сейчас нет'));
  });

  it('карточка места не загрузилась — ограничения не «не зафиксированы»', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const answer = heldFetch();
    open(0);
    await act(async () => answer('p1').fail());
    await waitFor(() => expect(status()).toContain('не загрузились'));
    expect(status()).not.toContain('не зафиксированы');
  });
});

describe('лист места: закрытое место и предупреждение', () => {
  const open = async (realtime: Record<string, unknown>) => {
    const answer = heldFetch();
    render(sheet('p1', 'Горелый'));
    const reply = body('gorelyj', 'Описание Горелого', []);
    await act(async () => answer('p1').ok({ ...reply, data: { ...reply.data, sourceName: 'Википедия', realtime: { ...reply.data.realtime, ...realtime } } }));
    return screen.getByTestId('sheet-safety-status').textContent ?? '';
  };

  it('причина закрытия — словами человека, а не кодом пересчёта', async () => {
    const said = await open({ isOpen: false, reason: 'place_alert', alertMessage: 'Сход лавин на подъезде' });
    expect(said).toContain('Закрыто: Сход лавин на подъезде');
    expect(said).not.toMatch(/place_alert|Википедия/);
  });

  it('причины нет — так и сказано', async () => {
    const said = await open({ isOpen: false, reason: 'place_alert' });
    expect(said).toContain('Закрыто. Причина не записана');
    expect(said).not.toContain('place_alert');
  });

  it('источник записи о месте не выдаётся за источник предупреждения', async () => {
    const said = await open({ activeAlerts: [AVALANCHE] });
    expect(said).toContain(AVALANCHE);
    expect(said).not.toContain('Википедия');
  });
});

describe('лист места: движение пальца вниз', () => {
  const swipeDown = (scrolledTo: number) => {
    heldFetch();
    const onClose = vi.fn();
    render(
      <PlaceMapSheet
        initialData={{ id: 'p1', title: 'Горелый', locationType: 'volcano', lat: 52.5, lng: 158, description: '' }}
        userPos={null} isOffline={false} onClose={onClose} distLabel={null}
      />,
    );
    const el = screen.getByTestId('place-map-sheet');
    el.scrollTop = scrolledTo;
    fireEvent.touchStart(el, { touches: [{ clientY: 500 }] });
    // Прокрутка доехала до верха, пока палец ещё на экране: лист всё равно открыт.
    el.scrollTop = 0;
    fireEvent.touchEnd(el, { changedTouches: [{ clientY: 640 }] });
    return onClose;
  };

  it('пролистанный лист возвращается к началу, а не закрывается', () => {
    expect(swipeDown(200)).not.toHaveBeenCalled();
  });

  it('лист у начала смахивание вниз закрывает, как и прежде', () => {
    expect(swipeDown(0)).toHaveBeenCalledTimes(1);
  });
});
