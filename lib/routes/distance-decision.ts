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
