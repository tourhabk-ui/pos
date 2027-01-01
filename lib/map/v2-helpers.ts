/**
 * Чистые хелперы пересборки /map v2 (PR 1): подписи категорий, сводки МЧС,
 * пресетов, статуса места в шторке и ссылок на Кузьмича.
 */
import { plural } from '@/lib/home/data-freshness';
import { locationTypeLabel } from '@/lib/places/location-types';

export const MAP_PLACES_INDEX_ANCHOR = '#map-places-index';
export const MAP_LIST_BATCH_SIZE = 24;

/** Русская подпись категории для фильтров и карточек /map (включая monument → «Памятники»). */
export function mapCategoryLabel(type: string | null | undefined): string {
  if (type === 'monument') return 'Памятники';
  return locationTypeLabel(type);
}

export interface MchsSummaryButton {
  label: string;
  isCalm: boolean;
}

/**
 * Кнопка в полосе безопасности 48 px:
 * - при N > 0: «Сводка МЧС · N» (акцент предупреждения)
 * - при N === 0: «Сводка МЧС · спокойно» (спокойное состояние)
 * - при недоступности/загрузке: честное состояние без тревоги
 */
export function formatMchsSummaryLabel(
  activeCount: number | null,
  state: 'loading' | 'ok' | 'unavailable' = 'ok',
): MchsSummaryButton {
  if (state === 'loading') {
    return { label: 'Сводка МЧС · …', isCalm: true };
  }
  if (state === 'unavailable' || activeCount === null) {
    return { label: 'Сводка МЧС · нет данных', isCalm: true };
  }
  if (activeCount <= 0) {
    return { label: 'Сводка МЧС · спокойно', isCalm: true };
  }
  return { label: `Сводка МЧС · ${activeCount}`, isCalm: false };
}

export interface PlaceSheetStatusInput {
  /** Зафиксированные ограничения/предупреждения конкретно по этому месту. */
  placeStatus?: string | null;
  /** Источник статуса (например, МЧС, КГКУ, KVERT). */
  source?: string | null;
  /** ISO-дата или timestamp проверки/обновления. */
  updatedAt?: string | number | null;
  /** Предупреждений МЧС по краю (из ленты сводки); null — не знаем, а не «нет». */
  regionalAlertCount?: number | null;
  /** Прочитали ли ограничения самого места. */
  checked: 'ok' | 'loading' | 'failed' | 'offline';
}

function formatRuDate(value: string | number | null | undefined): string | null {
  if (value == null || value === '') return null;
  const d = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

/**
 * Текст статуса в шторке точки (требование Гло — строго без слова «проверенным»):
 * - при наличии данных/ограничений по точке: статус + источник + дата;
 * - без отдельных ограничений:
 *   «По этому месту отдельные ограничения не зафиксированы. По краю сейчас N предупреждений МЧС — подробности в сводке сверху.»
 *   (при N === 0 — спокойная формулировка без тревог);
 * - чего не узнали, о том так и говорим (§4.0). До 01.01.2027 незнание читалось как
 *   «действующих предупреждений МЧС сейчас нет» — в том числе без связи.
 */
export function formatPlaceSheetStatus(input: PlaceSheetStatusInput): string {
  const status = input.placeStatus?.trim();
  if (status) {
    const meta: string[] = [];
    if (input.source?.trim()) meta.push(input.source.trim());
    const dateStr = formatRuDate(input.updatedAt);
    if (dateStr) meta.push(dateStr);
    return meta.length > 0 ? `${status} (${meta.join(', ')})` : status;
  }

  if (input.checked === 'offline') {
    return 'Нет связи: ограничения по этому месту и предупреждения МЧС по краю не проверены.';
  }
  const place = {
    ok: 'По этому месту отдельные ограничения не зафиксированы.',
    loading: 'Проверяем ограничения по этому месту…',
    failed: 'Ограничения по этому месту не загрузились.',
  }[input.checked];

  const n = input.regionalAlertCount;
  if (typeof n !== 'number') return `${place} Предупреждения МЧС по краю не проверены.`;
  if (n <= 0) return `${place} По краю действующих предупреждений МЧС сейчас нет.`;
  const word = plural(n, 'предупреждение', 'предупреждения', 'предупреждений');
  return `${place} По краю сейчас ${n} ${word} МЧС — подробности в сводке сверху.`;
}

/** Ссылка «Спросить Кузьмича про это место» (без изменения canonical /map). */
export function buildKuzmichPlaceHref(placeTitle: string): string {
  const clean = placeTitle.trim() || 'это место';
  const q = `Расскажи про «${clean}» на Камчатке: маршрут, сезон и безопасность`;
  return `/ai-assistant?q=${encodeURIComponent(q)}`;
}

/** Ссылка «Спросить Кузьмича про этот район» (PR 1: переход в /ai-assistant с контекстом фильтра/поиска). */
export function buildKuzmichAreaHref(context?: string | null): string {
  const clean = context?.trim();
  const q = clean
    ? `Что посмотреть и на что обратить внимание на Камчатке по запросу «${clean}»?`
    : 'Какие маршруты и места на Камчатке сейчас лучше выбрать с учётом обстановки?';
  return `/ai-assistant?q=${encodeURIComponent(q)}`;
}

/** Подписи 3 быстрых пресетов панели / фильтров. */
export function formatPresetLabels(counts: { onRoute: number; all: number; loading?: boolean }) {
  const onRouteVal = counts.loading ? '…' : String(counts.onRoute);
  const allVal = counts.loading ? '…' : String(counts.all);
  return {
    onRoute: `С маршрутом · ${onRouteVal}`,
    all: `Все · ${allVal}`,
    top16: 'Топ-16 МЧС',
  };
}

/** Что такое «Топ-16 МЧС» — словами под кнопкой фильтра (#4920). */
export const MCHS_TOP16_CAPTION = 'Топ-16 МЧС — популярные маршруты Камчатки по данным МЧС за 2026 год';

/** Подпись кнопки «Показать ещё»: сколько добавится и сколько ещё не показано. */
export function formatShowMoreLabel(remaining: number): string {
  return `Показать ещё ${Math.min(MAP_LIST_BATCH_SIZE, remaining)} · осталось ${remaining}`;
}

/** Подпись якоря внизу левой панели на #map-places-index. */
export function formatAllPlacesAnchorLabel(total: number): string {
  const word = plural(total, 'место', 'места', 'мест');
  return `Все ${total} ${word} списком ↓`;
}

/** «350 м», «4,2 км», «120 км» — расстояние по прямой. */
export function formatDistanceLabel(m: number): string {
  if (m < 1000) return `${Math.round(m)} м`;
  return `${(m / 1000).toLocaleString('ru-RU', { maximumFractionDigits: m < 10_000 ? 1 : 0 })} км`;
}
