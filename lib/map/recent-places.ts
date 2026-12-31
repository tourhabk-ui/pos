/**
 * Недавние места поиска на карте (#4932) — до пяти, только на этом устройстве.
 * Хранилища может не быть вовсе (встроенные браузеры): тогда список пуст.
 */
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export interface RecentPlace { id: string; title: string }

const KEY = 'vedar_map_recent_places';
const MAX = 5;

export function readRecentPlaces(): RecentPlace[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((r): r is RecentPlace => typeof r?.id === 'string' && typeof r?.title === 'string').slice(0, MAX);
  } catch (err) {
    logSwallowedFailure('map', 'чтение недавних мест', err);
    // Нет хранилища или в нём не наш формат — недавних нет, поиск работает.
    return [];
  }
}

function save(list: RecentPlace[]): RecentPlace[] {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch (err) {
    logSwallowedFailure('map', 'запись недавних мест', err);
    // Не записалось — список живёт до закрытия страницы.
  }
  return list;
}

export const addRecentPlace = (list: readonly RecentPlace[], { id, title }: RecentPlace): RecentPlace[] =>
  save([{ id, title }, ...list.filter((r) => r.id !== id)].slice(0, MAX));

export const removeRecentPlace = (list: readonly RecentPlace[], id: string): RecentPlace[] =>
  save(list.filter((r) => r.id !== id));
