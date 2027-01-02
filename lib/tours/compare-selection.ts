/**
 * Туры, отмеченные для сравнения, — на устройстве человека, без входа (#5021).
 * Хранятся только номера, в порядке выбора. Хранилища нет или оно закрыто —
 * выбор живёт до перезагрузки страницы.
 */
import { COMPARE_MAX_TOURS } from '@/lib/tours/compare-input';

const KEY = 'vedar_compare_tours';
const NONE: readonly number[] = [];

let current: readonly number[] = NONE;
let loaded = false;
const listeners = new Set<() => void>();

function parse(raw: string | null): readonly number[] {
  if (!raw) return NONE;
  const ids = raw.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(ids)].slice(0, COMPARE_MAX_TOURS);
}

function read(): readonly number[] {
  try {
    return parse(window.localStorage.getItem(KEY));
  } catch {
    // Хранилище закрыто — выбор держит память страницы.
    return current;
  }
}

function write(ids: readonly number[]): boolean {
  try {
    if (ids.length > 0) window.localStorage.setItem(KEY, ids.join(','));
    else window.localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

function save(next: readonly number[]): void {
  current = next;
  // Хранилище закрыто — выбор держит память страницы.
  write(next);
  listeners.forEach((l) => l());
}

export function compareSelection(): readonly number[] {
  if (!loaded) {
    loaded = true;
    current = read();
  }
  return current;
}

export function subscribeCompareSelection(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== KEY) return;
    current = read();
    listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Отметить или снять тур. Пятый не добавляется: выбирает человек, а не мы вытесняем первый. */
export function toggleCompareTour(id: number): void {
  const ids = compareSelection();
  if (ids.includes(id)) save(ids.filter((x) => x !== id));
  else if (ids.length < COMPARE_MAX_TOURS) save([...ids, id]);
}

export function removeCompareTours(gone: readonly number[]): void {
  const ids = compareSelection();
  if (ids.some((x) => gone.includes(x))) save(ids.filter((x) => !gone.includes(x)));
}

export function clearCompareTours(): void {
  save(NONE);
}
