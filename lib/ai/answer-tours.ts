/**
 * Туры, названные в ответе Кузьмича на сайте: карточки, ссылки и чем
 * обоснована цена (разбор ответа гостю 22.12, слово владельца 23.12 «исправь
 * ответы Кузьмича целиком»).
 *
 * Было: туры узнавались только в ответах цикла инструментов. Когда цикл
 * ответа не дал и отвечал запасной вызов, названные туры ссылками не
 * становились, а под ответом стояли карточки другого поиска. Человек видел
 * одно в тексте и другое ниже, и перейти на предложенное не мог.
 *
 * Стало: правило одно на любой ответ модели — на сайте и в стриме.
 */
import { findToursByIds, type TourSuggestion } from '@/lib/ai/booking-intent';
import type { ToolRun } from '@/lib/agents/eval/grounding';
import { parseTourLines } from '@/lib/agents/eval/commercial-checks';
import { linkNamedTours, toursNamedInAnswer, type NamedTourRef } from '@/lib/kuzmich/answer-tour-cards';
import { catalogToolRuns } from '@/lib/kuzmich/offer-claim-guard';
import { tourPath } from '@/lib/tours/tour-url';

/** Каталог витрины этого хода: общий текст и строка каждого тура. */
export interface AnswerCatalog {
  text: string;
  entries: ReadonlyMap<string, { line: string }>;
}

export interface AnswerTours {
  named: NamedTourRef[];
  cards: TourSuggestion[];
  /**
   * Строки каталога ТОЛЬКО названных туров. Ими обоснованы цена и места в
   * ответе без инструментов: цена чужого тура названному не подойдёт.
   */
  offerRuns: ToolRun[];
}

export const NO_ANSWER_TOURS: AnswerTours = { named: [], cards: [], offerRuns: [] };

/** Туры, названные в ответе. Каталог не прочитан (null) — туров нет, а не «любые». */
export async function answerTours(answer: string, catalog: AnswerCatalog | null): Promise<AnswerTours> {
  if (!catalog || !answer.trim()) return NO_ANSWER_TOURS;
  const named = toursNamedInAnswer(answer, parseTourLines(catalog.text));
  if (named.length === 0) return NO_ANSWER_TOURS;
  const cards = (await findToursByIds(named.map((t) => t.id))).filter((t) => Number(t.base_price) > 0);
  const offerRuns = catalogToolRuns(named.map((t) => catalog.entries.get(t.id)?.line ?? '').filter(Boolean).join('\n'));
  return { named, cards, offerRuns };
}

/** Названные туры — ссылками на свои страницы. Зовётся после сторожей: они правят текст. */
export function withTourLinks(answer: string, tours: Pick<AnswerTours, 'named' | 'cards'>): string {
  const byId = new Map(tours.cards.map((t) => [String(t.id), t]));
  return linkNamedTours(answer, tours.named.flatMap((t) => {
    const card = byId.get(t.id);
    return card ? [{ ...t, href: tourPath(card) }] : [];
  }));
}
