/**
 * Нажатие на группу точек карты (#5065).
 *
 * Мест немного или дальше приближать некуда — список этой группы в шторке.
 * Группа крупнее порога и карта ещё может приблизиться — как раньше: зум,
 * а список по видимой области остаётся за кнопкой «Показать места здесь».
 * Одно правило для своей карты и для запасной.
 */

/** Столько мест в группе ещё показываем списком, не приближая карту. */
export const CLUSTER_LIST_MAX = 20;

export const CLUSTER_GROUP_TITLE = 'Места в этой группе';

export function clusterGroupHeading(count: number): string {
  return `${CLUSTER_GROUP_TITLE} · ${count}`;
}

export type ClusterTap = 'list' | 'zoom';

export interface ClusterProbe {
  /** Мест в группе; null — число не прочиталось, список не открываем. */
  count: number | null;
  /** Зум, на котором группа распадается; null — не узнали. */
  expansionZoom: number | null;
  currentZoom: number | null;
  /** Предел карты; null — не узнали, и «дальше некуда» не утверждаем. */
  maxZoom: number | null;
}

function finite(n: number | null): n is number {
  return n !== null && Number.isFinite(n);
}

/**
 * Список, если мест не больше порога, или карта уже на своём пределе, или
 * зум раскрытия не дальше текущего. Не знаем число — приближаем, не выдумываем список.
 */
export function clusterTap(probe: ClusterProbe): ClusterTap {
  if (!finite(probe.count) || probe.count < 1) return 'zoom';
  if (probe.count <= CLUSTER_LIST_MAX) return 'list';
  if (finite(probe.currentZoom) && finite(probe.maxZoom) && probe.currentZoom >= probe.maxZoom - 1e-6) return 'list';
  if (finite(probe.currentZoom) && finite(probe.expansionZoom) && probe.expansionZoom <= probe.currentZoom + 1e-6) return 'list';
  return 'zoom';
}

/** Число на группе: карта иногда отдаёт его строкой. Нечисло — «не знаю». */
export function readClusterCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return null;
}

export function clusterLeafIds(leaves: readonly { properties?: Record<string, unknown> | null }[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const leaf of leaves) {
    const raw = leaf.properties?.id;
    const id = typeof raw === 'string' && raw.length > 0
      ? raw
      : typeof raw === 'number' && Number.isFinite(raw)
        ? String(raw)
        : null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/**
 * Номер слоя (places.id) и номер списка (places.ark_id) — разные.
 * Уже списочный номер остаётся как есть. Чужой, которого нет в списке, не выдумываем.
 */
export function toListIds(
  raw: readonly string[],
  routes: readonly { id: string; placeId?: string | null }[],
): string[] {
  const byId = new Set<string>();
  const byPlace = new Map<string, string>();
  for (const route of routes) {
    byId.add(route.id);
    if (route.placeId) byPlace.set(route.placeId, route.id);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of raw) {
    const listId = byId.has(id) ? id : byPlace.get(id);
    if (!listId || seen.has(listId)) continue;
    seen.add(listId);
    out.push(listId);
  }
  return out;
}

export interface ClusterTapIo {
  leaves: () => Promise<readonly { properties?: Record<string, unknown> | null }[]>;
  zoom: () => void;
  open: (ids: string[]) => void;
}

/**
 * Решает и делает одно: либо список мест группы, либо приближение.
 * Листья без номеров и срыв чтения — не пустой список, а приближение (§4.0).
 */
export async function actOnCluster(probe: ClusterProbe, io: ClusterTapIo): Promise<ClusterTap> {
  if (clusterTap(probe) === 'zoom') {
    io.zoom();
    return 'zoom';
  }
  let ids: string[] = [];
  try {
    ids = clusterLeafIds(await io.leaves());
  } catch (err) {
    console.error('[cluster-sheet] места группы не прочитаны:', err instanceof Error ? err.message : String(err));
    io.zoom();
    return 'zoom';
  }
  if (ids.length === 0) {
    console.error('[cluster-sheet] в группе нет номеров мест, приближаем');
    io.zoom();
    return 'zoom';
  }
  io.open(ids);
  return 'list';
}
