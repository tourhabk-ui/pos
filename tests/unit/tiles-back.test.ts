// @vitest-environment jsdom
/**
 * «Подложка вернулась» — на настоящем Leaflet (01.01, #5088): карта и слой
 * его, ответы на картинки даёт тест. Держит: пустые тайлы на карте —
 * подложка не вернулась, даже если новые с края пришли; прерванный сдвигом
 * круг загрузки возврату не мешает; перерисовка за возврат не сходит.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import L from 'leaflet';
import { watchTilesBack } from '@/lib/map/tiles-back';

let map: L.Map;
let layer: L.TileLayer;
let waiting: HTMLImageElement[];
const back = vi.fn();

beforeEach(() => {
  back.mockReset();
  waiting = [];
  const box = document.createElement('div');
  Object.defineProperty(box, 'clientWidth', { value: 400 });
  Object.defineProperty(box, 'clientHeight', { value: 400 });
  document.body.appendChild(box);
  map = L.map(box, { zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([53, 158], 8);
  layer = L.tileLayer('https://tiles.example/{z}/{x}/{y}.png', { keepBuffer: 0, updateWhenIdle: false });
  watchTilesBack(layer, back);
  layer.on('tileloadstart', (e) => { waiting.push((e as L.TileEvent).tile as HTMLImageElement); });
  layer.addTo(map);
});
afterEach(() => { map.remove(); document.body.innerHTML = ''; });

const answer = (ok: boolean, n = waiting.length) => {
  for (const img of waiting.splice(0, n)) img.dispatchEvent(new Event(ok ? 'load' : 'error'));
};
/** Leaflet снимает ушедшие за край тайлы через четверть секунды. */
const settle = () => new Promise((r) => setTimeout(r, 400));
const pan = (px: number) => map.panBy([px, 0], { animate: false });

describe('подложка вернулась', () => {
  it('пришли все — да', async () => {
    expect(waiting.length).toBeGreaterThan(3);
    answer(true);
    await settle();
    expect(back).toHaveBeenCalled();
  });

  it('малый сдвиг догрузил край, а середина пуста — нет; пустые ушли с карты — да', async () => {
    answer(false);
    pan(256);
    expect(waiting.length).toBeGreaterThan(0);
    answer(true);
    await settle();
    expect(back).not.toHaveBeenCalled();
    pan(3000);
    answer(true);
    await settle();
    expect(back).toHaveBeenCalled();
  });

  it('круг прерван масштабом на полпути — новые тайлы всё равно считаются', async () => {
    answer(false, 2);
    waiting = [];
    map.setZoom(10, { animate: false });
    answer(true);
    await settle();
    expect(back).toHaveBeenCalled();
  });

  it('перерисовка, за которой тайлов нет, — не возврат', async () => {
    answer(false, 1);
    answer(true);
    await settle();
    expect(back).not.toHaveBeenCalled();
    layer.redraw();
    answer(false);
    await settle();
    expect(back).not.toHaveBeenCalled();
  });
});
