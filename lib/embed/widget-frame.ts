/**
 * Страницы-виджеты: то, что Ведар отдаёт ВНУТРЬ iframe на чужом сайте.
 *
 * `/widget/<partner>` (чат) и `/widget/lead-form/<slug>` (форма заявки)
 * рендерятся тем же корневым layout, что и сама платформа, и до 29.09 несли
 * в чужой сайт всё, что layout вешает на каждую страницу. Примерка на
 * fishingkam.ru показала цену:
 *
 * - StickyLeadButton «Подобрать тур» ложился поверх кнопки отправки в чате и
 *   поверх полей формы — отправить сообщение кликом было нельзя;
 * - наш баннер согласия на аналитику закрывал имя и телефон при первом
 *   открытии, а Метрика и хит `/api/analytics/hit` срабатывали на КАЖДЫЙ
 *   просмотр страницы партнёра: чужой визит считался визитом Ведара;
 * - каждый посетитель партнёра получал наш service worker (кэш ~1,8 МБ),
 *   хотя на Ведар он не заходил.
 *
 * Внутри виджета есть ровно одна задача — чат или форма. Всё остальное
 * глобальное обязано спрашивать `isForeignSurface` (ниже: виджет или сайт
 * партнёра) и молчать.
 */
import { isPartnerSitePath, partnerSiteForHost } from '@/lib/partner-sites/registry';

export const WIDGET_PATH_PREFIX = '/widget';

export function isWidgetPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === WIDGET_PATH_PREFIX || pathname.startsWith(`${WIDGET_PATH_PREFIX}/`);
}

/**
 * Узкий вход в карту обстановки — то, что открывает мини-приложение MAX
 * (задача владельца 27.11, docs/CHAT_MINIAPPS_PLAN.md §6.1). Та же карта
 * `/map`, не вторая. Это своя поверхность Ведара, а не чужая, поэтому
 * `isForeignSurface` её не включает: по таблице плана внутри мессенджера
 * молчат только Метрика с баннером согласия (согласие там не взято),
 * приглашение поставить приложение и фоновая запись места; service worker —
 * по итогу пробы, SOS — одна `EmergencyAction`.
 */
export const MINIAPP_MAP_PATH = '/map/compact';

/**
 * Лёгкое мини-приложение туриста (набор v2 Эскиза, 06.12): `/m` и вложенные.
 * Та же своя поверхность, что узкий вход карты: внутри мессенджера молчат
 * Метрика с баннером согласия, приглашение поставить приложение и фоновая
 * запись места.
 */
export const MINIAPP_APP_PATH = '/m';

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

export function isMiniAppPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return under(pathname, MINIAPP_MAP_PATH) || under(pathname, MINIAPP_APP_PATH);
}

/**
 * Чужая поверхность: виджет в iframe ИЛИ сайт партнёра, который Ведар отдаёт
 * на его домене (lib/partner-sites, fishingkam.ru с 22.10). Посетитель пришёл
 * к партнёру, а не к Ведару, и всё глобальное Ведара молчит так же, как в
 * виджете: ни Метрики и хита page_views (визит партнёра записался бы Ведару
 * как заход на главную — на домене партнёра путь «/»), ни баннера согласия,
 * ни service worker Ведара на чужом домене, ни приглашения поставить
 * приложение Ведара.
 *
 * На домене партнёра путь в браузере — «/» (страницу подставляет rewrite),
 * поэтому решает домен окна; на сервере его нет, и там решает только путь.
 */
export function isForeignSurface(
  pathname: string | null | undefined,
  hostname: string | null | undefined = typeof window !== 'undefined' ? window.location.hostname : null,
): boolean {
  return isWidgetPath(pathname) || isPartnerSitePath(pathname) || partnerSiteForHost(hostname) !== null;
}
