import { logSwallowedFailure } from '@/lib/observability/swallowed';
/**
 * «Недавно смотрели» — туры и места, открытые на этом устройстве.
 * localStorage `vedar_recent_views`, до 10 записей, новое сверху. Без входа и
 * сервера; без сети лента читается отсюда же. Хранятся только публичные
 * данные витрины: вид, номер, адрес, название, снимок, автор снимка и короткая подпись.
 */
export const RECENT_VIEWS_KEY = 'vedar_recent_views';
export const RECENT_VIEWS_MAX = 10;

export interface RecentView {
  kind: 'tour' | 'place';
  /** Номер тура или id/слаг места. */
  id: string;
  href: string;
  title: string;
  photo: string | null;
  /** Записанный автор именно этого снимка. */
  photoAuthor?: string | null;
  /** «7 ч · 15 000 ₽», «14 км от Петропавловска». */
  meta: string | null;
  /** Номер тура числом — для кнопки сравнения. */
  tourId?: number;
  at: string;
}

const EVENT = 'vedar-recent-views';

function valid(v: unknown): v is RecentView {
  const r = v as Partial<RecentView> | null;
  return Boolean(r && (r.kind === 'tour' || r.kind === 'place') && typeof r.id === 'string' && typeof r.href === 'string'
    && r.href.startsWith('/') && typeof r.title === 'string' && r.title.length > 0);
}

export function readRecentViews(): RecentView[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(RECENT_VIEWS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(valid).slice(0, RECENT_VIEWS_MAX);
  } catch (err) {
    logSwallowedFailure('recent-views', 'чтение недавно просмотренных', err);
    return [];
  }
}

function write(list: RecentView[]): void {
  try {
    if (list.length > 0) window.localStorage.setItem(RECENT_VIEWS_KEY, JSON.stringify(list.slice(0, RECENT_VIEWS_MAX)));
    else window.localStorage.removeItem(RECENT_VIEWS_KEY);
  } catch (err) {
    // Хранилище закрыто — ленты просто нет.
    logSwallowedFailure('recent-views', 'запись недавно просмотренных', err);
  }
  try { window.dispatchEvent(new Event(EVENT)); } catch (err) { logSwallowedFailure('recent-views', 'оповещение ленты', err); }
}

const same = (a: RecentView, b: Pick<RecentView, 'kind' | 'id'>) => a.kind === b.kind && a.id === b.id;

export function addRecentView(view: Omit<RecentView, 'at'>, now: Date = new Date()): void {
  const next: RecentView = { ...view, at: now.toISOString() };
  if (!valid(next)) return;
  write([next, ...readRecentViews().filter((r) => !same(r, next))]);
}

export function removeRecentView(kind: RecentView['kind'], id: string): void {
  write(readRecentViews().filter((r) => !same(r, { kind, id })));
}

export function clearRecentViews(): void {
  write([]);
}

export function subscribeRecentViews(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === RECENT_VIEWS_KEY) listener(); };
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}
