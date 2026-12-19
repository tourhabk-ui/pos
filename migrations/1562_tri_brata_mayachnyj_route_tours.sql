-- 1562: «Скалы Три Брата» и «Смотровая площадка на Три Брата» — точки пути
-- маршрута «Мыс Маячный» (слово владельца 19.12: «на три брата смотровую нет
-- туров это как раз по маршруту мыс маячный»).
-- Created: 2026-12-19
--
-- Почему на /places/skaly-tri-brata (e265d0f0-8187-4d7a-b0e4-fe9be5a2d9e0) и
-- /places/smotrovaya (60b06659-f636-43b7-8b18-0601d8744739) было 0 туров:
--   1. Четыре живых тура на Мыс Маячный (mestechko-mys-mayachnyy,
--      mestechko-snegohod-mys-mayachnyy, lagexp-na-kraj-sveta-mys-mayachnyj,
--      lagexp-mys-mayachnyj) связаны с местом «Мыс Маячный»
--      (3268583a-05e0-4f59-8d2c-a87a69be14a6) через operator_tours.main_place_id
--      (миграция 1344), но их operator_tours.route_id был NULL.
--   2. У маршрута «Мыс Маячный» (kamchatka_routes.slug = 'mys-mayachnyy')
--      место «Скалы Три Брата» отсутствовало в route_waypoints, а «Смотровая
--      площадка на Три Брата» стояла с link_kind = 'nearby' (§4.1: «рядом» не
--      попадает в блок туров lib/places/place-tours.ts).
--
-- Что делает миграция:
--   1. Записывает оба места (e265d0f0 — Скалы Три Брата, 60b06659 — Смотровая
--      площадка на Три Брата) в route_waypoints маршрута mys-mayachnyy с родом
--      связи link_kind = 'waypoint' (не 'nearby').
--   2. Проставляет operator_tours.route_id = id маршрута mys-mayachnyy для
--      активных туров с main_place_id = Мыс Маячный, где route_id ещё пуст.
--      Поле main_place_id НЕ меняется — туры на /places/mys-mayachnyj остаются
--      на месте (DISTINCT ON выбирает main_place первым).
--
-- Идемпотентна: ON CONFLICT (route_id, place_id) DO UPDATE только если
-- link_kind <> 'waypoint'; UPDATE operator_tours только где route_id IS NULL.
-- Без BEGIN/COMMIT: транзакцию даёт раннер миграций.

INSERT INTO route_waypoints (route_id, place_id, "position", link_kind, link_kind_at)
SELECT r.id,
       p.id,
       COALESCE((SELECT max(w."position") FROM route_waypoints w WHERE w.route_id::text = r.id::text), 0)
         + ROW_NUMBER() OVER (ORDER BY p.id::text),
       'waypoint',
       NOW()
  FROM kamchatka_routes r
  JOIN places p ON p.id::text IN (
    'e265d0f0-8187-4d7a-b0e4-fe9be5a2d9e0', -- Скалы Три Брата (/places/skaly-tri-brata)
    '60b06659-f636-43b7-8b18-0601d8744739'  -- Смотровая площадка на Три Брата (/places/smotrovaya)
  )
 WHERE r.slug = 'mys-mayachnyy'
   AND r.merged_into_id IS NULL
   AND p.is_visible = TRUE
   AND p.merged_into_id IS NULL
ON CONFLICT (route_id, place_id) DO UPDATE
   SET link_kind    = 'waypoint',
       link_kind_at = NOW()
 WHERE route_waypoints.link_kind IS DISTINCT FROM 'waypoint';

UPDATE operator_tours t
   SET route_id   = r.id,
       updated_at = NOW()
  FROM kamchatka_routes r
 WHERE r.slug = 'mys-mayachnyy'
   AND r.merged_into_id IS NULL
   AND t.main_place_id::text = '3268583a-05e0-4f59-8d2c-a87a69be14a6'
   AND t.route_id IS NULL
   AND t.deleted_at IS NULL;

-- Rollback:
-- UPDATE operator_tours t
--    SET route_id = NULL, updated_at = NOW()
--   FROM kamchatka_routes r
--  WHERE r.slug = 'mys-mayachnyy' AND r.merged_into_id IS NULL
--    AND t.route_id::text = r.id::text
--    AND t.main_place_id::text = '3268583a-05e0-4f59-8d2c-a87a69be14a6';
-- DELETE FROM route_waypoints rw
--  USING kamchatka_routes r
--  WHERE r.slug = 'mys-mayachnyy' AND r.merged_into_id IS NULL
--    AND rw.route_id::text = r.id::text
--    AND rw.place_id::text = 'e265d0f0-8187-4d7a-b0e4-fe9be5a2d9e0';
-- UPDATE route_waypoints rw
--    SET link_kind = 'nearby', link_kind_at = NOW()
--   FROM kamchatka_routes r
--  WHERE r.slug = 'mys-mayachnyy' AND r.merged_into_id IS NULL
--    AND rw.route_id::text = r.id::text
--    AND rw.place_id::text = '60b06659-f636-43b7-8b18-0601d8744739';
