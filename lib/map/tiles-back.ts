/**
 * Вернулась ли подложка Leaflet после отказа (01.01, #5088).
 *
 * Судим по самим тайлам, а не по кругам загрузки: отказавший тайл слой
 * второй раз не просит, и «новые пришли без ошибок» ещё не значит, что
 * пустых на карте не осталось. Вернулась — когда ни один тайл слоя не
 * ждёт и не отказал, а хоть один пришёл.
 */
import type { TileEvent, TileLayer } from 'leaflet';

/** Звать ДО `addTo(map)`: слой просит первые тайлы прямо в нём. */
export function watchTilesBack(layer: TileLayer, onBack: () => void): void {
  const tiles = new Map<unknown, 'wait' | 'ok' | 'bad'>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Отложенно: перерисовка снимает тайлы по одному, и посреди неё остаток
  // мог бы сойти за целую подложку.
  const judge = () => {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      const states = [...tiles.values()];
      if (states.length > 0 && states.every((s) => s === 'ok')) onBack();
    }, 0);
  };
  const mark = (state: 'ok' | 'bad') => (e: TileEvent) => {
    // Ответ пришёл после того, как тайл сняли с карты, — он ничего не решает.
    if (tiles.has(e.tile)) tiles.set(e.tile, state);
    judge();
  };
  const drop = (e: TileEvent) => { tiles.delete(e.tile); judge(); };
  layer.on('tileloadstart', (e) => { tiles.set(e.tile, 'wait'); });
  layer.on('tileload', mark('ok'));
  layer.on('tileerror', mark('bad'));
  layer.on('tileunload', drop);
  layer.on('tileabort', drop);
}
