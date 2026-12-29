/**
 * Пульс журнала решений: «источник прочитан», «не прочитался», «обстановка
 * пересчитана». Сбор идёт каждые пять минут, и каждая строка повторяла
 * предыдущую — около двух тысяч строк в сутки без единой новости (слово
 * владельца 30.12 «нужно чистить»).
 *
 * Пишется, когда есть что сказать: состояние сменилось (новый пост, другой
 * отказ, источник ожил) или прошёл час. Час — чтобы по журналу было видно, что
 * сбор жив; живость источников точнее держит таблица здоровья источников.
 * Память — в процессе: после перезапуска первая запись идёт сразу.
 */
export const PULSE_EVERY_MS = 60 * 60 * 1000;

const last = new Map<string, { state: string; at: number }>();

/** Пора ли писать строку пульса; «да» сразу запоминается. */
export function pulseDue(key: string, state: string, now: number = Date.now()): boolean {
  const prev = last.get(key);
  if (prev && prev.state === state && now - prev.at < PULSE_EVERY_MS) return false;
  last.set(key, { state, at: now });
  return true;
}

/** Забыть отметку: отказ кончился (следующий такой же — уже новый) или журнал её не записал. */
export function pulseOver(key: string): void {
  last.delete(key);
}

export function resetPulseForTests(): void {
  last.clear();
}
