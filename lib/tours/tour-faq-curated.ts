/**
 * Подготовленные ответы для FAQ карточки тура (Связной, 12.12.2026; слово
 * владельца: макет карточки тура v2 «Эскиза» утверждён, FAQ — в тот же блок
 * и тот же FAQPage).
 *
 * Только сервер: JSON (около 70 КБ) читает `page.tsx` и передаёт карточке
 * готовые вопросы-ответы выбранного тура. В клиентский пакет файл не идёт —
 * `lib/tours/tour-faq` берёт отсюда только тип.
 *
 * Тур находится по slug; если у записи есть id и он не совпал с id тура — ответов
 * нет вовсе (slug мог уйти другому туру, а чужой ответ хуже пустого).
 * Вопроса про заявку и отмену в файле нет намеренно: см. `lib/tours/tour-faq`.
 *
 * Сторож: tests/unit/tour-faq-curated.test.ts.
 */

import data from '@/content/tour-faq/curated-2026-12.json';
import type { CuratedTourFaq } from '@/lib/tours/tour-faq';
import type { FaqItem } from '@/lib/seo/faq';

type Entry = { id?: number } & { [K in keyof CuratedTourFaq]?: FaqItem };
const TOURS = (data as { tours: Record<string, Entry> }).tours;

/** Дата снимка данных, из которых написаны ответы (для сторожа и отчётов). */
export const CURATED_FAQ_FILE_DATE = (data as { asOf: string }).asOf;

export function curatedTourFaq(tour: { id?: string | number | null; slug?: string | null }): CuratedTourFaq | null {
  const slug = (tour.slug ?? '').trim();
  const entry = slug ? TOURS[slug] : undefined;
  if (!entry) return null;
  if (entry.id != null && tour.id != null && String(entry.id) !== String(tour.id)) return null;
  const { duration, includes, children, safety } = entry;
  const out: CuratedTourFaq = {
    ...(duration ? { duration } : {}),
    ...(includes ? { includes } : {}),
    ...(children ? { children } : {}),
    ...(safety ? { safety } : {}),
  };
  return Object.keys(out).length > 0 ? out : null;
}
