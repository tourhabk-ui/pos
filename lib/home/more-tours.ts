/**
 * «Ещё туры» на десктопной главной (слово владельца 07.12 «Да, делаем … «Ещё
 * туры» как у Эскиза»; разбор Эскиза 07.12, вариант A + C) — чистые функции.
 *
 * Список — туры витрины с индексами 4–7 из уже загруженных `plates`
 * (`fetchPlates`, правило 1в): «Можно поехать» показывает первые четыре,
 * остальные загружались и не рисовались. Новых запросов нет, порядок тот же.
 *
 * Ряд видов — только виды, у которых сейчас есть живые туры: из сводки
 * каталога (`queryCatalogSummaryForPage().byActivity`), которую главная уже
 * читает ради счётчика «Все туры (N)». Синонимы сводятся к каноническому
 * ключу, неизвестный словарю вид не показывается (сырое служебное слово —
 * не подпись). Подпись короткая (`knownActivityLabel(key, true)`): полные
 * названия тринадцати видов на 360 растягивали ряд примерно до 761 px
 * (заметка Эскиза 07.12). Ссылка — существующий фильтр каталога
 * `/catalog?activity_type=`.
 */
import { activityLabel, canonicalActivity, knownActivityLabel } from '@/lib/tours/labels';

/** Сколько туров «Можно поехать» уже показывает: «Ещё туры» начинаются после них. */
export const DESK_TOURS_SHOWN = 4;
/** Сколько строк в «Ещё туры»: индексы 4–7 из витрины в 8 туров (Эскиз: 8, не 12). */
export const MORE_TOURS_COUNT = 4;

export interface MoreTourInput {
  id: string;
  slug: string | null;
  kind: string;
  title: string;
  category: string;
  operatorName?: string | null;
}

/** Туры витрины после показанных в «Можно поехать»; только туры. */
export function moreTourPlates<T extends MoreTourInput>(plates: readonly T[]): T[] {
  return plates.slice(DESK_TOURS_SHOWN, DESK_TOURS_SHOWN + MORE_TOURS_COUNT).filter((p) => p.kind === 'tour');
}

function lowerFirst(s: string): string {
  if (s.length < 2) return s.toLowerCase();
  return s[1] === s[1].toLowerCase() ? s[0].toLowerCase() + s.slice(1) : s;
}

/** Вторая строка: «оператор · вид»; пустые части пропускаются. Без цены. */
export function moreTourMeta(p: MoreTourInput): string {
  const op = (p.operatorName ?? '').trim();
  const kind = p.category && p.category !== 'tour' ? lowerFirst(activityLabel(p.category)) : '';
  return [op, kind].filter(Boolean).join(' · ');
}

export interface ActivityLink {
  key: string;
  label: string;
  href: string;
}

/**
 * Ряд ссылок по видам: только виды с живыми турами (count > 0), неизвестные
 * словарю — без ссылки. Фильтр каталога сравнивает `activity_type` точно
 * (lib/search/tour-search), поэтому ссылка несёт то написание, которое
 * записано у туров; если у вида два написания (синоним), ссылка — на то, у
 * которого туров больше, а подпись одна. Порядок — по числу туров, затем по
 * подписи.
 */
export function liveActivityLinks(byActivity: readonly { activity_type: string; count: number }[] | null | undefined): ActivityLink[] {
  if (!byActivity) return [];
  const groups = new Map<string, { total: number; best: string; bestN: number }>();
  for (const a of byActivity) {
    const raw = (a.activity_type ?? '').trim();
    const n = Number(a.count) || 0;
    if (!raw || n <= 0) continue;
    const key = canonicalActivity(raw);
    if (!knownActivityLabel(key)) continue;
    const g = groups.get(key);
    if (!g) groups.set(key, { total: n, best: raw, bestN: n });
    else {
      g.total += n;
      if (n > g.bestN) { g.best = raw; g.bestN = n; }
    }
  }
  return [...groups.entries()]
    .map(([key, g]) => ({ key, n: g.total, raw: g.best, label: knownActivityLabel(key, true) as string }))
    .sort((a, b) => (b.n - a.n) || a.label.localeCompare(b.label, 'ru'))
    .map(({ key, raw, label }) => ({ key, label, href: `/catalog?activity_type=${encodeURIComponent(raw)}` }));
}
