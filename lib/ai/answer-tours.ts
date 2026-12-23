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
import { parseTourLines } from '@/lib/agents/eval/commercial-checks';
import { linkNamedTours, stillNamed, toursNamedInAnswer, type NamedTourRef } from '@/lib/kuzmich/answer-tour-cards';
import type { OfferTour } from '@/lib/kuzmich/offer-scope';
import type { TourPrice } from '@/lib/kuzmich/tour-price';
import { tourPath } from '@/lib/tours/tour-url';

/** Каталог витрины этого хода: по нему узнаются названия туров, из него их цены. */
export interface AnswerCatalog {
  text: string;
  entries: ReadonlyMap<string, { price: TourPrice | null }>;
}

export interface AnswerTours {
  named: NamedTourRef[];
  cards: TourSuggestion[];
  /**
   * Названный тур и его цена, как её видит модель в каталоге. Ею обоснована
   * цена ЭТОГО тура в ответе без инструментов (lib/kuzmich/offer-scope): цена
   * соседнего названного тура его не подтверждает, а о местах такой ответ не
   * подтверждает ничего.
   */
  offerTours: OfferTour[];
}

export const NO_ANSWER_TOURS: AnswerTours = { named: [], cards: [], offerTours: [] };

/** Туры, названные в ответе. Каталог не прочитан (null) — туров нет, а не «любые». */
export async function answerTours(answer: string, catalog: AnswerCatalog | null): Promise<AnswerTours> {
  if (!catalog || !answer.trim()) return NO_ANSWER_TOURS;
  const named = toursNamedInAnswer(answer, parseTourLines(catalog.text));
  if (named.length === 0) return NO_ANSWER_TOURS;
  const cards = (await findToursByIds(named.map((t) => t.id))).filter((t) => Number(t.base_price) > 0);
  const offerTours = named.map((t) => ({ ...t, price: catalog.entries.get(t.id)?.price ?? null }));
  return { named, cards, offerTours };
}

/**
 * Только туры, которые в тексте остались. Сверка цен убирает строку целиком, и
 * карточка тура, названного лишь в ней, стояла бы под ответом сама по себе.
 */
export function keepNamed(answer: string, tours: AnswerTours): AnswerTours {
  const named = stillNamed(answer, tours.named);
  if (named.length === tours.named.length) return tours;
  const ids = new Set(named.map((t) => t.id));
  return { named, cards: tours.cards.filter((c) => ids.has(String(c.id))), offerTours: tours.offerTours.filter((t) => ids.has(t.id)) };
}

/** Названные туры — ссылками на свои страницы. Зовётся после сторожей: они правят текст. */
export function withTourLinks(answer: string, tours: Pick<AnswerTours, 'named' | 'cards'>): string {
  const byId = new Map(tours.cards.map((t) => [String(t.id), t]));
  return linkNamedTours(answer, tours.named.flatMap((t) => {
    const card = byId.get(t.id);
    return card ? [{ ...t, href: tourPath(card) }] : [];
  }));
}
