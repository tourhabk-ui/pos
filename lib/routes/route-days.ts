/**
 * Срок маршрута в днях — одно правило на карточку, каталог и разметку (30.12).
 *
 * Записан он в двух местах: у старых записей — в metadata (payload вьюхи), у маршрутов по
 * паспортам — в колонке kamchatka_routes.duration_days. Карточка и каталог
 * читали только payload, и «2 дня» из паспорта видела одна разметка для
 * поисковиков, а человек — нет.
 *
 * «1 день» из колонки уступает записанным часам: «7 ч» точнее.
 */
export function routeDurationDays(payloadDays: unknown, columnDays: unknown, hours: unknown): number | null {
  const own = positive(payloadDays);
  if (own !== null) return own;
  const days = positive(columnDays);
  if (days === null) return null;
  return days <= 1 && positive(hours) !== null ? null : days;
}

function positive(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}
