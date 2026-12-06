/**
 * Временная защита выдачи /catalog с query (07.12, Эскиз / Сыщик).
 *
 * Сервер списка не читает `searchParams` (аудит 02.10): любой адрес
 * `/catalog?…` отдаёт тот же первый HTML, что голый `/catalog` — все туры,
 * тот же title и каноникал `https://vedarai.ru/catalog`. Фильтр применяет
 * клиент после монтирования. Пока нет серверного фильтра по виду, такие
 * адреса не самостоятельные страницы: им `noindex, follow`. Follow нужен,
 * чтобы ссылки на карточки туров остались в обходе. Голый `/catalog`
 * индексируется. Карточки `/catalog/tours/…` это правило не трогает.
 *
 * Ставится заголовком `X-Robots-Tag` в middleware, а не meta на странице:
 * ждать `searchParams` в `CatalogPage` снова уведёт первый HTML в поток,
 * который робот без JS не собирает (tests/unit/list-pages-not-streamed.test.ts).
 */
export const CATALOG_QUERY_ROBOTS = 'noindex, follow';

function catalogListPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  return path === '/catalog';
}

/** `noindex, follow` для /catalog с любым query; иначе `null` (индекс не трогаем). */
export function catalogQueryRobotsTag(pathname: string, searchParams: URLSearchParams): string | null {
  if (!catalogListPath(pathname)) return null;
  return [...searchParams].length > 0 ? CATALOG_QUERY_ROBOTS : null;
}
