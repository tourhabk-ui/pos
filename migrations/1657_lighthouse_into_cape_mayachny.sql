-- 1657: «Маяк Петропавловский» — в «Мыс Маячный» (#4918)
--
-- Владелец, 31.12: «это одно и тоже место», главное имя — «Мыс Маячный». Слова записаны
-- в задаче #4918. Решение 976 («мыс и башня — разные объекты») этим отменено: координаты
-- двух карточек совпадают до знака, а на карточке мыса и так рассказано о маяке.
--
-- Порядок — из 1656: связи, туры, отзывы и снимки туристов едут на оставшуюся карточку,
-- имя становится псевдонимом, старый адрес отвечает переадресацией.
--
-- Снимки владельца с карточки маяка (977). Башня крупно и кекур с чайками переезжают в
-- галерею мыса. «Маяк в своём ландшафте» остаётся у снятой карточки: это тот же вид, что
-- на обложке мыса (962).
--
-- Повтор ничего не делает: карточка маяка уже слита, и список пуст.

BEGIN;

CREATE TEMP TABLE _twin_1657 ON COMMIT DROP AS
SELECT t.id::text AS twin_id, t.ark_id AS twin_ark, t.name AS twin_name, t.source_name AS twin_source,
       k.id::text AS keep_id, k.ark_id AS keep_ark,
       CAST('3268583a-05e0-4f59-8d2c-a87a69be14a6' AS uuid) AS keep
  FROM places t
  JOIN places k ON k.id::text = '3268583a-05e0-4f59-8d2c-a87a69be14a6'
               AND k.merged_into_id IS NULL AND k.is_visible = TRUE
 WHERE t.id::text = '0aa97c3c-c4d7-496d-a879-7fa065d7f8de' AND t.merged_into_id IS NULL;

-- У маршрута уже есть связь с мысом: сильнее из двух остаётся точка пути.
UPDATE route_waypoints k
   SET link_kind = 'waypoint', link_kind_at = NOW()
  FROM _twin_1657 v
  JOIN route_waypoints t ON t.place_id::text = v.twin_id::text AND t.link_kind = 'waypoint'
 WHERE k.place_id::text = v.keep_id::text AND k.route_id::text = t.route_id::text
   AND k.link_kind IS DISTINCT FROM 'waypoint';

DELETE FROM route_waypoints t
 USING _twin_1657 v
 WHERE t.place_id::text = v.twin_id::text
   AND EXISTS (SELECT 1 FROM route_waypoints k
                WHERE k.place_id::text = v.keep_id::text AND k.route_id::text = t.route_id::text);

UPDATE route_waypoints t SET place_id = v.keep_id FROM _twin_1657 v WHERE t.place_id::text = v.twin_id::text;

UPDATE operator_tours o SET main_place_id = v.keep_id FROM _twin_1657 v WHERE o.main_place_id::text = v.twin_id::text;

INSERT INTO operator_tour_places (tour_id, place_id, reason)
SELECT tp.tour_id, v.keep_id, tp.reason
  FROM _twin_1657 v
  JOIN operator_tour_places tp ON tp.place_id::text = v.twin_id::text
ON CONFLICT (tour_id, place_id) DO NOTHING;

DELETE FROM operator_tour_places tp USING _twin_1657 v WHERE tp.place_id::text = v.twin_id::text;

-- Отзыв ссылается на places.ark_id, а не на id (162).
UPDATE reviews r SET place_id = v.keep_ark FROM _twin_1657 v WHERE r.place_id::text = v.twin_ark::text;
UPDATE user_place_photos u SET place_id = v.keep_id FROM _twin_1657 v WHERE u.place_id::text = v.twin_id::text;

INSERT INTO place_aliases (place_id, alias, source_name)
SELECT v.keep_id, v.twin_name, v.twin_source FROM _twin_1657 v
UNION ALL
SELECT v.keep_id, a.alias, a.source_name FROM _twin_1657 v JOIN place_aliases a ON a.place_id::text = v.twin_id::text
ON CONFLICT DO NOTHING;

-- Обложка маяка — в конец галереи мыса. Ключ объекта не копируется, если есть адрес (976).
INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height, caption, author,
                                  license, license_url, source_url, s3_url, s3_key)
SELECT v.keep_ark,
       (SELECT COALESCE(MAX(g.position), 0) + 1 FROM place_gallery_photos g WHERE g.ark_id = v.keep_ark),
       i.image_data, i.mime_type, i.width, i.height, 'Башня маяка крупно, горит огонь'::text, i.author,
       i.license, i.license_url, i.source_url, i.s3_url, CASE WHEN i.s3_url IS NULL THEN i.s3_key END
  FROM _twin_1657 v
  JOIN ai_route_images i ON i.route_id::text = v.twin_ark::text
 WHERE i.prompt LIKE '%миграция 977%';

UPDATE place_gallery_photos p
   SET ark_id = v.keep_ark,
       position = (SELECT COALESCE(MAX(g.position), 0) + 1 FROM place_gallery_photos g WHERE g.ark_id = v.keep_ark)
  FROM _twin_1657 v
 WHERE p.ark_id = v.twin_ark AND p.caption = 'Обрыв мыса и кекур с чайками';

-- Слитое когда-то в маяк — сразу на мыс, чтобы адрес не шёл через снятую карточку.
UPDATE places p SET merged_into_id = v.keep, updated_at = NOW()
  FROM _twin_1657 v WHERE p.merged_into_id::text = v.twin_id::text;

UPDATE places p
   SET is_visible = FALSE, merged_into_id = v.keep, merged_at = NOW(), updated_at = NOW()
  FROM _twin_1657 v
 WHERE p.id::text = v.twin_id::text;

COMMIT;
