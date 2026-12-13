/**
 * Временная защита выдачи /catalog с query (07.12, Эскиз / Сыщик).
 *
 * Сервер списка не читает `searchParams` при рендере страницы (аудит 02.10):
 * любой адрес `/catalog?…` отдаёт тот же первый HTML, что голый `/catalog` —
 * все туры, тот же title и каноникал `https://vedarai.ru/catalog`. Фильтр
 * применяет клиент после монтирования. Пока нет серверного фильтра по виду,
 * такие адреса не самостоятельные страницы: им `noindex, follow`. Follow
 * нужен, чтобы ссылки на карточки туров остались в обходе. Голый `/catalog`
 * индексируется. Карточки `/catalog/tours/…` это правило не трогает.
 *
 * Ставится через `generateMetadata` страницы (robots), а не заголовком в
 * middleware: middleware — зона §7 (Edge-гвард), слова владельца на неё нет.
 * `searchParams` читает только `generateMetadata`; сам `CatalogPage` их не
 * ждёт, поэтому тело страницы по-прежнему рендерится целиком в первом HTML
 * (tests/unit/list-pages-not-streamed.test.ts). Метаданные блокирующие для
 * любого UA (`htmlLimitedBots` в next.config.js), так что meta robots
 * лежит в `<head>`.
 */
import type { Metadata } from 'next';

export const CATALOG_QUERY_ROBOTS: NonNullable<Metadata['robots']> = { index: false, follow: true };

type RawSearchParams = Record<string, string | string[] | undefined>;

/**
 * Номер страницы пагинации в адресе — `?page=2` и дальше (шаг 5 Эскиза, 13.12).
 * Страницы каталога — не варианты фильтра, а продолжение списка: у каждой свой
 * canonical и свои туры, и закрывать их от индекса нельзя — тогда туры с 25-го
 * места остались бы без ссылок для поисковика. Первая страница голым адресом.
 */
export function catalogPageParam(searchParams: RawSearchParams | null | undefined): number | null {
  const raw = searchParams?.page;
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (typeof v !== 'string' || !/^\d{1,4}$/.test(v)) return null;
  const n = parseInt(v, 10);
  return n >= 1 ? n : null;
}

/**
 * Есть ли в адресе хоть один параметр (в том числе `?utm_source=…`).
 * Исключение — одинокий номер страницы: `/catalog?page=2` индексируется.
 */
export function hasCatalogQuery(searchParams: RawSearchParams | null | undefined): boolean {
  if (!searchParams) return false;
  const keys = Object.keys(searchParams);
  if (keys.length === 1 && keys[0] === 'page' && catalogPageParam(searchParams) !== null) return false;
  return keys.length > 0;
}

/** `robots: noindex, follow` для /catalog с query; иначе пустой объект — метаданные голого каталога не меняются. */
export function catalogQueryRobotsMeta(
  searchParams: RawSearchParams | null | undefined,
): Pick<Metadata, 'robots'> {
  return hasCatalogQuery(searchParams) ? { robots: CATALOG_QUERY_ROBOTS } : {};
}
