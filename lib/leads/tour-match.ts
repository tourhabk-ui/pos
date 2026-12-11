/**
 * Балл совпадения тура с заявкой и отсев «совпадений» без совпадения.
 *
 * Разбор 11.12: заявка «напишите мне в Ватсапп» — без дат, интересов и
 * бюджета — получала нулевой балл у каждого тура каталога, и в уведомление
 * шёл просто первый по порядку («Зеленовские озерки»). Ноль совпадений — это
 * «тур не подобран», а не первый тур витрины (§4.0: ноль результатов при
 * нулевом входе — отказ, а не успех).
 *
 * Исключение — заявка конкретному оператору: она адресована ему, и его туры
 * подходят по адресату, даже если запрос пуст.
 *
 * Чистый модуль: без базы.
 */

export interface TourMatchIntent {
  activity_types: string[];
  budget_rub: number | null;
  duration_days: number | null;
  interests: string[];
}

export interface TourMatchRow {
  title: string;
  activity_type: string | null;
  price: number;
  days: number;
}

/** Баллы — как были (активность 30, бюджет 20, длина 15, интерес 10), плюс тур страницы. */
export function leadTourScore(t: TourMatchRow, intent: TourMatchIntent, routeTitle: string | null = null): number {
  let score = 0;
  if (intent.activity_types.includes(t.activity_type ?? '')) score += 30;
  if (intent.budget_rub && t.price <= intent.budget_rub) score += 20;
  if (intent.duration_days && t.days === intent.duration_days) score += 15;
  const titleLower = t.title.toLowerCase();
  for (const interest of intent.interests) {
    if (interest && titleLower.includes(interest.toLowerCase())) score += 10;
  }
  // Заявка со страницы маршрута или тура: его название в названии тура —
  // прямое совпадение, а не догадка.
  const route = routeTitle?.trim().toLowerCase();
  if (route && route.length >= 3 && titleLower.includes(route)) score += 25;
  return score;
}

/** Только туры с ненулевым баллом; заявке оператору — его туры как есть. */
export function realTourMatches<T extends { score: number }>(scored: T[], operatorScoped: boolean): T[] {
  return operatorScoped ? scored : scored.filter((t) => t.score > 0);
}
