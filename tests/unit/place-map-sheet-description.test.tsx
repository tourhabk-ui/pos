/**
 * PlaceMapSheet — описание места не теряется после перехода /map на VedarMap.
 *
 * VedarMap несёт с тапа только id/имя/тип/координаты (описание тапа не
 * бывает — оно живёт на месте, не в GeoJSON-слое), поэтому вызывающий
 * (_MapPageClient) передаёт initialData.description как пустую строку и
 * ждёт, что сам лист догрузит текст из /api/places/[id]. До этой правки
 * fetch-эффект листа разбирал из ответа только photoUrl и routes — поле
 * description из тела ответа выбрасывалось, и текст не появлялся никогда,
 * даже после успешной загрузки. На старой Leaflet-карте бага не было видно:
 * там initialData.description уже нёс текст из allRoutes.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('next/image', () => ({
  default: (props: { src: string; alt: string }) => React.createElement('img', { src: props.src, alt: props.alt }),
}));

// Подпись и подсказку берём НАСТОЯЩИЕ (importOriginal), мокаем только сам
// хук: иначе мок тихо разъезжается с контрактом при каждом новом экспорте —
// ровно это и случилось 13.09, когда у хука появился localOnly.
vi.mock('@/hooks/use-wishlist', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-wishlist')>()),
  useWishlist: () => ({ on: false, busy: false, error: null, localOnly: false, toggle: vi.fn() }),
}));

import { PlaceMapSheet, SHEET_HAZARDS_FAILED, SHEET_NO_DESCRIPTION } from '@/components/map/PlaceMapSheet';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PlaceMapSheet — описание догружается с /api/places/[id]', () => {
  it('тап с VedarMap (description пуст) показывает текст после ответа API', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: () => Promise.resolve({
        success: true,
        data: { photoUrl: null, routes: [], description: 'Вулкан виден с любой точки города.' },
      }),
    }));

    render(
      <PlaceMapSheet
        initialData={{ id: 'p1', title: 'Авачинский', locationType: 'volcano', lat: 53.1, lng: 158.8, description: '' }}
        userPos={null}
        isOffline={false}
        onClose={() => {}}
        distLabel={null}
      />
    );

    expect(screen.queryByText(/Вулкан виден с любой точки города/)).toBeNull();
    await waitFor(() => {
      expect(screen.getByText(/Вулкан виден с любой точки города/)).toBeTruthy();
    });
  });

  it('старая карта (initialData.description уже есть) показывает текст сразу, без ожидания сети', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));

    render(
      <PlaceMapSheet
        initialData={{ id: 'p2', title: 'Корякская сопка', locationType: 'volcano', lat: 53.3, lng: 158.7, description: 'Действующий вулкан.' }}
        userPos={null}
        isOffline={false}
        onClose={() => {}}
        distLabel={null}
      />
    );

    expect(screen.getByText(/Действующий вулкан/)).toBeTruthy();
  });

  it('офлайн — сеть не зовётся, initialData.description остаётся единственным источником', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    render(
      <PlaceMapSheet
        initialData={{ id: 'p3', title: 'Место без сети', locationType: 'lake', lat: 53.0, lng: 158.0, description: 'Офлайн-описание.' }}
        userPos={null}
        isOffline={true}
        onClose={() => {}}
        distLabel={null}
      />
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/Офлайн-описание/)).toBeTruthy();
  });

  const sheet = (isOffline: boolean) => render(
    <PlaceMapSheet
      initialData={{ id: 'p4', title: 'Пруд', locationType: 'lake', lat: 53.0, lng: 158.0, description: '' }}
      userPos={null}
      isOffline={isOffline}
      onClose={() => {}}
      distLabel={null}
    />
  );

  it('карточка прочиталась без текста — так и сказано; пока грузится — нет', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ success: true, data: { photoUrl: null, routes: [], description: null } }),
    }));
    sheet(false);
    expect(screen.queryByText(SHEET_NO_DESCRIPTION)).toBeNull();
    await waitFor(() => expect(screen.getByText(SHEET_NO_DESCRIPTION)).toBeTruthy());
  });

  it.each([
    ['суть места', { essence: 'Застывшая лава у моря.' }, 'Застывшая лава у моря.'],
    ['суть раньше описания', { essence: 'Застывшая лава у моря.', description: 'Длинное описание.' }, 'Застывшая лава у моря.'],
    ['текст маршрута', { routeText: { title: 'Каменный городок', href: '/routes/x', paragraphs: ['Тропа идёт к останцам.', 'Второй абзац.'] } },
      'Из описания маршрута «Каменный городок»: Тропа идёт к останцам.'],
  ])('карточка открывается так: %s — лист говорит то же', async (_name, extra, text) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ success: true, data: { photoUrl: null, routes: [], description: null, ...extra } }),
    }));
    sheet(false);
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
    expect(screen.queryByText(SHEET_NO_DESCRIPTION)).toBeNull();
  });

  it('сбой и офлайн не выдаются за «описания нет»', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('нет связи')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sheet(false);
    await waitFor(() => expect(screen.getByText(SHEET_HAZARDS_FAILED)).toBeTruthy());
    expect(screen.queryByText(SHEET_NO_DESCRIPTION)).toBeNull();
    cleanup();
    sheet(true);
    expect(screen.queryByText(SHEET_NO_DESCRIPTION)).toBeNull();
  });
});
