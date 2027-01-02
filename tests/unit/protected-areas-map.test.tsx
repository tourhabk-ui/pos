/**
 * @vitest-environment jsdom
 *
 * Слой «Заповедники и парки» на карте (#5038).
 *
 * Турист узнаёт о пропуске до выхода, а не на тропе. Поэтому сторож судит по
 * настоящему файлу границ: контрольные точки попадают в свои территории, у
 * каждой территории есть слова об условиях, у записанной — живая страница, а
 * примерность границы названа на карточке.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { AREA_RECORDS, PROTECTED_AREAS_URL, VISIT_NOT_RECORDED, isProtectedAreas, protectedAreaAt, protectedAreaInfo, type ProtectedAreasData } from '@/lib/map/protected-areas';
import { simplifyArea, simplifyLine } from '@/lib/geo/simplify';
import { DEFAULT_OVERLAYS } from '@/lib/map/map-layers';
import { MapLayersPopover } from '@/components/map/MapLayersPopover';
import { ProtectedAreaCard } from '@/components/map/ProtectedAreaCard';
import { useProtectedAreas } from '@/hooks/use-protected-areas';

const FILE = join(process.cwd(), 'public', PROTECTED_AREAS_URL);
const DATA = JSON.parse(readFileSync(FILE, 'utf8')) as ProtectedAreasData;
const at = (lat: number, lng: number) => protectedAreaAt(DATA, lng, lat);

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('файл границ', () => {
  it('это границы, с датой выгрузки, и не тяжелее 300 КБ: он едет в прекэш каждого телефона', () => {
    expect(isProtectedAreas(DATA)).toBe(true);
    expect(DATA.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(statSync(FILE).size).toBeLessThan(300_000);
  });

  it('каждая запись о территории относится к контуру из файла', () => {
    const inFile = new Set(DATA.features.map((f) => f.properties.osm));
    expect(Object.keys(AREA_RECORDS).filter((osm) => !inFile.has(osm))).toEqual([]);
  });

  it('Долина гейзеров — в Кроноцком заповеднике, город и Мутновка — вне территорий', () => {
    expect(at(54.4306, 160.1397)?.title).toMatch(/Кроноцкий/);
    expect(at(53.0245, 158.6435)).toBeNull();
  });

  it('Курильское озеро — в Южно-Камчатском заказнике, за пропуском — в Кроноцкий заповедник', () => {
    const hit = at(51.45, 157.1);
    expect(hit?.title).toMatch(/Южно-Камчатский.*заказник/);
    expect(hit?.visit).toMatch(/разрешению Кроноцкого заповедника/);
  });
});

describe('что сказано о территории', () => {
  it('Мутновский — в национальном парке, который ещё не принимает посетителей, и сказано, что граница неполная', () => {
    const hit = at(52.449, 158.196);
    expect(hit).toMatchObject({ href: '/park/yuzhno-kamchatsky' });
    expect(hit?.visit).toMatch(/ограничено/);
    expect(hit?.partial).toMatch(/Ходутка/);
  });

  it('Авачинский перевал: он внутри «Налычево», и сказано, что там вход свободный', () => {
    expect(at(53.2609, 158.74)?.visit).toMatch(/На Авачинском перевале посещение свободное/);
  });

  it('условия есть у каждой, а незаписанные так и названы', () => {
    for (const f of DATA.features) {
      const info = protectedAreaInfo(f.properties.osm, f.properties.name);
      expect(info.visit.length, f.properties.osm).toBeGreaterThan(20);
      expect(info.title.length, f.properties.osm).toBeGreaterThan(3);
    }
    expect(protectedAreaInfo('way/1', null)).toMatchObject({ visit: VISIT_NOT_RECORDED, href: null });
  });

  it('карточка: имя, условия, ссылка на страницу парка и примерность границы', () => {
    const info = at(54.4306, 160.1397)!;
    render(<ProtectedAreaCard area={info} asOf="2027-01-01" onClose={() => {}} />);
    expect(screen.getByText(info.visit)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Условия посещения' }).getAttribute('href')).toBe('/park/kronotsky');
    expect(screen.getByText(/Граница примерная: OpenStreetMap, 01\.01\.2027/)).toBeTruthy();
  });

  it('у территории без записи ссылка ведёт на общую справку о разрешениях', () => {
    render(<ProtectedAreaCard area={protectedAreaInfo('way/1', 'Заказник')} asOf="2027-01-01" onClose={() => {}} />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/razreshenie-na-poseshchenie');
  });
});

describe('слой в меню и без сети', () => {
  const popover = (failed: boolean) => render(
    <MapLayersPopover open onClose={() => {}} baseLayer="relief" onBaseLayerChange={() => {}}
      overlays={DEFAULT_OVERLAYS} onToggleOverlay={() => {}} areasFailed={failed} />,
  );

  it('включён сразу и выключается строкой «Заповедники и парки»', () => {
    popover(false);
    expect(screen.getByRole('checkbox', { name: 'Заповедники и парки' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText(/не загрузились/)).toBeNull();
    expect(screen.getByText(/Не отмечены юг парка «Южно-Камчатский»/)).toBeTruthy();
  });

  it('границы не прочитались — меню говорит об этом', () => {
    popover(true);
    expect(screen.getByText('Границы заповедников и парков не загрузились.')).toBeTruthy();
  });

  it('чужой ответ вместо границ — отказ, а не пустой слой', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ type: 'FeatureCollection', asOf: '2027-01-01', features: [] })));
    const { result } = renderHook(() => useProtectedAreas(true));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it('файл лежит в прекэше воркера', () => {
    const context = vm.createContext({
      self: { addEventListener: () => {}, location: { origin: 'https://vedarai.ru' } },
      caches: {}, fetch: () => {}, URL, Response, Headers, Set, Map, Promise, console, atob, Uint8Array, setTimeout, clearTimeout,
    });
    vm.runInContext(readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8'), context);
    expect(vm.runInContext('FIELD_URLS', context)).toContain(PROTECTED_AREAS_URL);
  });
});

describe('упрощение контура', () => {
  it('прямой участок теряет лишние точки, изгиб больше допуска остаётся', () => {
    const line: [number, number][] = [[158, 53], [158.01, 53.00001], [158.02, 53], [158.03, 53.01], [158.04, 53]];
    expect(simplifyLine(line, 150)).toEqual([[158, 53], [158.02, 53], [158.03, 53.01], [158.04, 53]]);
  });

  it('замкнутое кольцо остаётся замкнутым, а клочок мельче порога выпадает', () => {
    const sq = (x: number, y: number, s: number): [number, number][] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
    const out = simplifyArea({ type: 'MultiPolygon', coordinates: [[sq(158, 53, 1)], [sq(160, 55, 0.001)]] }, 150, 300_000);
    expect(out?.type).toBe('Polygon');
    const ring = out?.type === 'Polygon' ? out.coordinates[0] : [];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring).toHaveLength(5);
  });
});
