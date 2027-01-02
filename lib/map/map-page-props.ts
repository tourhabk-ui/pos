/**
 * Что страница карты передаёт клиенту по адресу: одна функция на `/map` и
 * узкий вход `/map/compact` (мини-приложение MAX) — правило ссылки одно
 * (lib/map/map-target.ts), место из базы (lib/map/map-focus.ts).
 */
import { mapAddressFromSearch, type MapAddress } from '@/lib/map/map-address';
import { mapTargetFromSearch, type MapFocus } from '@/lib/map/map-target';
import { loadMapFocus, loadMapRouteFocus } from '@/lib/map/map-focus';

export async function mapPageProps(
  searchParams: Promise<Record<string, string | string[] | undefined>>,
): Promise<{ focus: MapFocus | null; openSafety: boolean; address: MapAddress }> {
  const params = await searchParams;
  const target = mapTargetFromSearch(params);
  const address = mapAddressFromSearch(params);
  const focus = target.kind === 'place' ? await loadMapFocus(target.ref)
    : target.kind === 'route' ? await loadMapRouteFocus(target.id) : null;
  return { focus, openSafety: target.kind === 'safety', address };
}
