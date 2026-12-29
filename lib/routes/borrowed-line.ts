/**
 * Чью линию карточка вправе показать, когда своей нет.
 *
 * Трек места может жить отдельной строкой `kamchatka_routes` («Гора Замок» —
 * точка, её трек — маршрут). Связей две: явная (`metadata.place_ark_id`) и
 * общий адрес источника.
 *
 * Общий адрес — улика, только когда он называет ОДНУ страницу об одном
 * объекте. Случай 29.12: у восьми маршрутов источником записана главная
 * страница портала, и «Мыс Маячный» показывал снятым треком тропу в Налычеве
 * за 60 км — первую попавшуюся строку с тем же адресом. Поэтому:
 *   — главная страница сайта не связывает никого;
 *   — под одним адресом лежат разные линии — чья это линия, неизвестно, и
 *     карточка не показывает ни одной (§4.0);
 *   — слитая запись линию не отдаёт: свою она уже передала главной.
 *
 * Фрагмент один на карточку и на выгрузку GPX. Ждёт в запросе `ark`
 * (agent_route_knowledge) и `kr` (своя строка маршрута, может не найтись).
 */
import { lineNotWithheldSql } from '@/lib/routes/distance-decision';

/**
 * Своя строка маршрута — та, из которой VIEW собрал эту карточку: живая, с
 * номером `COALESCE(ark_id, id)`. Сравнение «id ИЛИ ark_id» цепляло и слитую
 * копию с тем же номером, и карточка с GPX брали первую из двух.
 */
export const OWN_ROUTE_JOIN_SQL = `
     LEFT JOIN kamchatka_routes kr
            ON COALESCE(kr.ark_id, kr.id) = ark.id AND kr.merged_into_id IS NULL`;

export const BORROWED_LINE_JOIN_SQL = `
     LEFT JOIN LATERAL (
       SELECT donor.geometry FROM (
         (SELECT 1 AS rank, k2.geometry
            FROM kamchatka_routes k2
           WHERE k2.geometry IS NOT NULL
             AND k2.id <> ark.id
             AND k2.id IS DISTINCT FROM kr.id
             AND k2.metadata->>'place_ark_id' = ark.id::text
           ORDER BY k2.id
           LIMIT 1)
         UNION ALL
         (SELECT 2 AS rank, (array_agg(k2.geometry))[1] AS geometry
            FROM kamchatka_routes k2
           WHERE k2.geometry IS NOT NULL
             AND k2.merged_into_id IS NULL
             AND k2.id <> ark.id
             AND k2.id IS DISTINCT FROM kr.id
             AND k2.source_url = ark.source_url
             AND ark.source_url ~ '^https?://[^/]+/[^/?#]'
          HAVING count(DISTINCT k2.geometry) = 1)
       ) donor
       WHERE ${lineNotWithheldSql('ark.payload')}
       ORDER BY donor.rank
       LIMIT 1
     ) krs ON TRUE`;
