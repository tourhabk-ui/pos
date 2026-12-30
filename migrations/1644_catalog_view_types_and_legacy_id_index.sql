-- 1644_catalog_view_types_and_legacy_id_index.sql
--
-- Списки маршрутов и мест отвечали медленно и после 1640 и 1642. План с прода
-- (catalog-diag, 30.12) показал две причины.
--
-- 1. Представление agent_route_knowledge склеивает места и маршруты. У колонки
--    source_name типы в половинах разные: у мест varchar, у маршрутов text.
--    При разных типах база не раскрывает половины, а собирает каждую строку
--    целиком, вместе с search_text (разбор всего описания), даже когда нужен
--    один номер. На проде это 42 мс из 138 на один счёт маршрутов. Приведение
--    типа у маршрутов снимает лишнюю работу. Тип колонки представления прежний
--    (varchar), значения те же; остальной текст — копия 942.
--
-- 2. У таблицы _agent_route_knowledge_legacy нет индекса по id, и на каждый
--    маршрут списка она читалась целиком: ещё 80 мс. Индекс работает вместе с
--    условием routeToursKeySql (lib/routes/route-tour-price-sql.ts).
--    Не UNIQUE: повторов номера никто не запрещал, а чистить их здесь незачем.
--
-- Таблица — около тысячи строк, запись блокируется на миллисекунды.

CREATE INDEX IF NOT EXISTS idx_agent_route_knowledge_legacy_id
  ON _agent_route_knowledge_legacy (id);

CREATE OR REPLACE VIEW agent_route_knowledge AS
  SELECT
    p.ark_id                          AS id,
    NULL::text                        AS route_dedupe_key,
    NULL::uuid                        AS route_id,
    p.category,
    p.name                            AS title,
    p.description,
    p.lat,
    p.lng,
    p.source_url,
    p.source_name,
    to_tsvector('russian',
      COALESCE(p.name, '')::text || ' ' ||
      COALESCE(p.description, '')::text || ' ' ||
      COALESCE(p.location_type, '')::text || ' ' ||
      COALESCE(p.activity_type, '')::text)  AS search_text,
    '{}'::jsonb                       AS payload,
    NULL::text                        AS source_hash,
    NULL::timestamptz                 AS source_updated_at,
    NULL::timestamptz                 AS last_synced_at,
    p.created_at,
    p.updated_at,
    p.is_visible,
    p.location_type,
    p.activity_type,
    NULL::text                        AS kuzmich_review,
    p.zone,
    'place'::text                     AS kind,
    p.search_count,
    p.embedding
  FROM places p
  WHERE p.merged_into_id IS NULL
UNION ALL
  SELECT
    COALESCE(r.ark_id, r.id)          AS id,
    r.dedupe_key                      AS route_dedupe_key,
    NULL::uuid                        AS route_id,
    r.category,
    r.title,
    r.description,
    r.lat,
    r.lng,
    r.source_url,
    r.source_name::character varying  AS source_name,
    to_tsvector('russian',
      COALESCE(r.title, '')::text || ' ' ||
      COALESCE(r.description, '')::text || ' ' ||
      COALESCE(r.activity_type, '')::text)  AS search_text,
    COALESCE(r.metadata, '{}'::jsonb) AS payload,
    NULL::text                        AS source_hash,
    NULL::timestamptz                 AS source_updated_at,
    NULL::timestamptz                 AS last_synced_at,
    r.created_at,
    r.updated_at,
    r.is_visible,
    NULL::character varying           AS location_type,
    r.activity_type,
    NULL::text                        AS kuzmich_review,
    r.zone,
    'route'::text                     AS kind,
    r.search_count,
    r.embedding
  FROM kamchatka_routes r
  WHERE r.merged_into_id IS NULL;
