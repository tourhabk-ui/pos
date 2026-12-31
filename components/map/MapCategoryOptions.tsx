import type { MapCategoryOption } from '@/components/map/MapDesktopPanel';

/**
 * Пункты списка «Категория» — одни на левую панель и на телефон. Толчки —
 * обстановка, а не вид места, поэтому стоят отдельной группой (#4920); сам
 * фильтр остаётся по слову владельца 02.10. Не прочитались — так и сказано,
 * а не «0» (§4.0).
 */
export function MapCategoryOptions({ options, loading }: { options: readonly MapCategoryOption[]; loading: boolean }) {
  const row = (c: MapCategoryOption) => (
    <option key={c.id} value={c.id}>
      {c.label} ({c.count === null ? 'не прочитаны' : (c.layer ? c.pending : loading) ? '…' : c.count})
    </option>
  );
  const layers = options.filter((c) => c.layer);
  return (
    <>
      <option value="all">Категория: все</option>
      <optgroup label="Виды мест">{options.filter((c) => !c.layer).map(row)}</optgroup>
      {layers.length > 0 && <optgroup label="Обстановка">{layers.map(row)}</optgroup>}
    </>
  );
}
