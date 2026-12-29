/**
 * «Длину не указывать» — решение, а не дыра (слово владельца 29.12).
 *
 * У «Кальдеры Узон — Долины гейзеров» записанная линия — 1,1 км по самой
 * кальдере, а не переход между двумя местами. Длина снята миграцией 1624, и без
 * отметки пересчёт по линии вернул бы те же 1,1 км. Отметка живёт в
 * `metadata.distance_source`; длина из источника ложится миграцией вместе с ним.
 *
 * Условие ставят оба пересчёта, которые меряют длину по линии:
 * `route-fields-backfill` и `route-twins-enrich`.
 */
export const DISTANCE_WITHHELD = 'owner-decision';

export function distanceNotWithheldSql(alias = ''): string {
  const col = alias ? `${alias}.metadata` : 'metadata';
  return `${col}->>'distance_source' IS DISTINCT FROM '${DISTANCE_WITHHELD}'`;
}

/**
 * «Линию не показывать» — то же решение о самой линии (слово владельца 29.12
 * «убрать»). Отметка — `metadata.line_source`, ставит её миграция 1624.
 *
 * Без отметки карточка и выгрузка GPX подставили бы на пустое место линию другой
 * записи с тем же источником. Записать маршруту новый настоящий трек отметка не
 * мешает: она запрещает только чужую линию.
 */
export const LINE_WITHHELD = 'owner-decision';

/** `column` — metadata маршрута; у VIEW agent_route_knowledge это `payload`. */
export function lineNotWithheldSql(column = 'metadata'): string {
  return `${column}->>'line_source' IS DISTINCT FROM '${LINE_WITHHELD}'`;
}
