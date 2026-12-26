/**
 * Текст материала, который увидит читатель: заголовок, заход и тело. Линтер
 * судит всё. Модуль без базы: одной сборкой пользуются сервер и живой линтер
 * в браузере — иначе экран и одобрение судили бы разный текст.
 */
export function materialText(m: { title: string; lead?: string | null; body_text: string }): string {
  return [m.title, m.lead ?? '', m.body_text].filter((s) => s.trim().length > 0).join('\n\n');
}
