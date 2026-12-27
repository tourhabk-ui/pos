/**
 * Хост страницы-источника из referrer: только имя, без www, пути и параметров.
 *
 * Отдельный модуль без базы и без node: его читают журнал визитов и аналитика
 * PR-студии. Разбор хоста не должен тянуть воронку: клиентский экран студии
 * берёт тип ответа аналитики, а сборка для браузера падает на node:*.
 */

export function referrerHost(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(referrer.trim());
  return m ? m[1].toLowerCase().replace(/^www\./, '') : null;
}
