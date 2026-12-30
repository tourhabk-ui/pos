-- 1637: у семи маршрутов снята линия, которая к цели не ведёт, у семи — линия,
-- проведённая прямыми через соседние места; одиннадцать точек-заглушек заменены.
--
-- Сверка 29.12 всех 354 карточек маршрутов: линия против цели карточки и против
-- линий других карточек. Продолжение 1627 и 1636.
--   visitkamchatka-viluch-volcano — тропа к водопаду Спокойному (карточка
--     visitkamchatka-calm-waterfall), до вершины Вилючинского от неё 8 км, а
--     маршрут категорийный;
--   odnodnevnyj-pohod-k-avachinskomu-vulkanu и avachinskij-pereval-baza-3-vulkana —
--     одна и та же тропа в предгорье, до перевала от неё 12 км;
--   termalnye-istochniki-nalcheva-marshrut — средний кусок тропы Пиначево —
--     Центральный, до кордона «Центральный» не доходит 13 км;
--   vulkan-kronotskij — низина у океана (до 45 м высоты), до вершины 15 км;
--   visitkamchatka-pioner-summer — подъём к Камчатскому камню, до бухты 5 км;
--   oblet-mutnovskogo-i-gorelogo — пешая тропа на карточке вертолётного облёта.
-- Прямые между соседними местами (миграция 168) путём не были: места «рядом» —
-- не точки пути (874), а начинались они у трёх из семи в точке-заглушке.
--
-- Набор и профиль посчитаны по снятой линии и уходят с ней; длина — только та,
-- что по ней посчитана: 6 км Вилючинского, 12 км Пионерской и 36 км Лавовой
-- пади — из паспортов. Прежнюю линию триггер 901 кладёт в route_geometry_archive.
-- Отметки `line_source` и `distance_source` — lib/routes/distance-decision.
--
-- Новые точки — из самой базы: место, к которому маршрут привязан, или начало
-- собственной линии. Две связи «точка пути» сняты: место в 189 и 23 км от линии.
--
-- Место «Термальные источники Налычева» сведено с главным, «Налычевские
-- термальные источники»: это одно имя, а его точка (660) — «Налычевская долина»
-- на глаз, 12,8 км от источников; шапка 1249 уже называла её заглушкой. Старый
-- адрес ведёт на главное место, имя остаётся его псевдонимом.
--
-- Идемпотентна: линия узнаётся по крайним точкам, точка — по прежнему значению;
-- исправленное человеком не трогается.

BEGIN;

CREATE TEMP TABLE _lines_1637 (
  slug text PRIMARY KEY,
  lng1 numeric NOT NULL, lat1 numeric NOT NULL,
  lng2 numeric NOT NULL, lat2 numeric NOT NULL,
  line_km numeric            -- длина, посчитанная по этой линии; NULL — длина не от неё
) ON COMMIT DROP;
INSERT INTO _lines_1637 VALUES
  ('visitkamchatka-viluch-volcano',            158.158364, 52.661314, 158.196108, 52.654773, NULL),
  ('odnodnevnyj-pohod-k-avachinskomu-vulkanu', 158.757858, 53.170866, 158.711654, 53.138670, 5),
  ('avachinskij-pereval-baza-3-vulkana',       158.757858, 53.170866, 158.711654, 53.138670, 5),
  ('termalnye-istochniki-nalcheva-marshrut',   158.455097, 53.421137, 158.585875, 53.460342, 11.2),
  ('vulkan-kronotskij',                        160.595017, 54.532052, 160.533407, 54.615452, 14.3),
  ('visitkamchatka-pioner-summer',             158.713967, 52.965944, 158.735438, 52.974484, NULL),
  ('oblet-mutnovskogo-i-gorelogo',             158.128306, 52.501741, 158.091408, 52.575601, 11),
  ('karymshinskie-istochniki-marshrut',        158,        52.9,      158.164,    52.824,    NULL),
  ('lavovaya-pad-marshrut',                    159,        53.3,      158.836209, 53.255368, NULL),
  ('dolina-geyzerov-i-kaldera-uzon',           160.4,      54.4,      160.251721, 54.488445, NULL),
  ('vulkan-bezymyannyy',                       160.59505,  55.970729, 160.632969, 55.856154, NULL),
  ('vulkan-ksudach-marshrut',                  157.566,    51.804,    157.534573, 51.805319, NULL),
  ('vulkan-opala',                             157.339242, 52.54311,  157.513537, 52.560756, NULL),
  ('vulkan-udina',                             160.5267,   55.7583,   160.370668, 55.817147, NULL);

UPDATE kamchatka_routes kr
   SET geometry = NULL,
       distance_km = CASE WHEN x.drop_km THEN NULL ELSE kr.distance_km END,
       elevation_gain_m = NULL,
       elevation_loss_m = NULL,
       elevation_min_m = NULL,
       elevation_max_m = NULL,
       difficulty = CASE WHEN x.computed THEN NULL ELSE kr.difficulty END,
       difficulty_source = CASE WHEN x.computed THEN 'owner-decision' ELSE kr.difficulty_source END,
       metadata = (COALESCE(kr.metadata, '{}'::jsonb) - 'geometry' - 'track'
                    - CASE WHEN x.computed THEN 'difficulty' ELSE '' END)
                  || jsonb_build_object('line_source', 'owner-decision')
                  || CASE WHEN x.drop_km THEN jsonb_build_object('distance_source', 'owner-decision') ELSE '{}'::jsonb END
                  || CASE WHEN kr.metadata ?| ARRAY['geometry', 'track']
                          THEN jsonb_build_object('withdrawn_line', jsonb_strip_nulls(jsonb_build_object(
                                 'geometry', kr.metadata->'geometry', 'track', kr.metadata->'track')))
                          ELSE '{}'::jsonb END,
       updated_at = NOW()
  FROM (
    SELECT r.id,
           COALESCE(btrim(r.distance_note), '') = '' AND r.distance_km IS NOT NULL
             AND COALESCE(abs(r.distance_km - l.line_km) < 0.5, FALSE) AS drop_km,
           -- «Лёгкий», посчитанный по длине и набору снятой линии (условие 1623 и 1627).
           COALESCE(r.difficulty_source, 'computed_v1') = 'computed_v1'
             AND replace(COALESCE(lower(btrim(r.difficulty)), ''), 'ё', 'е') IN ('', 'easy', 'легкий', 'легкая')
             AND replace(COALESCE(lower(btrim(r.metadata->>'difficulty')), ''), 'ё', 'е') IN ('', 'easy', 'легкий', 'легкая')
             AND COALESCE(NULLIF(btrim(r.difficulty), ''), NULLIF(btrim(r.metadata->>'difficulty'), '')) IS NOT NULL AS computed
      FROM kamchatka_routes r
      JOIN _lines_1637 l ON l.slug = r.slug
     WHERE r.merged_into_id IS NULL
       AND r.geometry->>'type' = 'LineString'
       AND abs((r.geometry->'coordinates'->0->>0)::numeric - l.lng1) < 0.0001
       AND abs((r.geometry->'coordinates'->0->>1)::numeric - l.lat1) < 0.0001
       AND abs((r.geometry->'coordinates'->-1->>0)::numeric - l.lng2) < 0.0001
       AND abs((r.geometry->'coordinates'->-1->>1)::numeric - l.lat2) < 0.0001
  ) x
 WHERE kr.id::text = x.id::text;

CREATE TEMP TABLE _points_1637 (
  slug text PRIMARY KEY,
  was_lat numeric NOT NULL, was_lng numeric NOT NULL, lat numeric NOT NULL, lng numeric NOT NULL
) ON COMMIT DROP;
INSERT INTO _points_1637 VALUES
  ('marshrut-pinachevo-tsentralnyy-25f624cb',            53,      159.5,    53.352002,   158.388969),  -- кордон «Пиначевский», конец своей линии
  ('odnodnevnyj-pohod-k-avachinskomu-vulkanu',           53.18,   158.7,    53.25982,    158.74067),   -- начало подъёма, линия главной карточки
  ('avachinskij-pereval-baza-3-vulkana',                 53.18,   158.7,    53.2799954,  158.771387),  -- место «Авачинский перевал»
  ('termalnye-istochniki-nalcheva-marshrut',             53.4,    158.5,    53.5101314,  158.7598766), -- конец линии «Налычевские термальные источники»
  ('vulkan-kronotskij',                                  54.5083, 160.5372, 54.7528,     160.5361),    -- место «Вулкан Кроноцкий»
  ('karymshinskie-istochniki-marshrut',                  52.9,    158,      52.8107,     158.0919),    -- место «Карымшинские источники»
  ('lavovaya-pad-marshrut',                              53.3,    159,      53.220278,   158.813056),  -- место «Лавовая падь»
  ('dolina-geyzerov-i-kaldera-uzon',                     54.4,    160.4,    54.437,      160.14),      -- место «Долина гейзеров»
  ('ostrov-starichkov-morskaya-progulka',                52.8,    159.5,    52.7778814,  158.6184622), -- место «Остров Старичков»
  ('visitkamchatka-vachkazhets-mountain-range-ski',      53.3,    157.8,    53.11,       157.8469444), -- старт по паспорту
  ('visitkamchatka-vachkazhets-mountain-range-snowmobile', 53.3,  157.8,    53.1751667,  157.9123333); -- старт по паспорту

UPDATE kamchatka_routes kr
   SET lat = p.lat, lng = p.lng, updated_at = NOW()
  FROM _points_1637 p
 WHERE kr.slug = p.slug AND kr.merged_into_id IS NULL
   AND kr.lat::numeric = p.was_lat AND kr.lng::numeric = p.was_lng;

-- Верхне-Семячикские источники — в 189 км от Верхне-Паратунских; Мутновский — в 23 км от водопада Спокойного.
DELETE FROM route_waypoints rw
 USING kamchatka_routes kr
 WHERE rw.route_id::text = kr.id::text AND kr.merged_into_id IS NULL
   AND ((kr.slug = 'verhne-paratunskie-termalnye-istochniki-marshrut' AND rw.place_id::text = 'a1790195-607a-4c75-b12b-f11bdabc6ef0')
     OR (kr.slug = 'visitkamchatka-calm-waterfall' AND rw.place_id::text = 'acb8f5d3-9b44-48ec-9a81-1c8c71e451b9'));

-- Тёзка с точкой-заглушкой -> главное место: порядок тот же, что в /api/admin/places/merge.
CREATE TEMP TABLE _twin_1637 ON COMMIT DROP AS
SELECT t.id::text AS twin_id, k.id::text AS keep_id, t.name AS twin_name
  FROM places t
  JOIN places k ON k.id::text = 'c7c9f572-5e78-4d4f-a9ee-d0182eb313d6'
               AND k.is_visible AND k.merged_into_id IS NULL
 WHERE t.id::text = '4d46f8c3-c8c6-442e-8f73-02e683fd5f15'
   AND t.merged_into_id IS NULL
   AND t.lat::numeric = 53.6167 AND t.lng::numeric = 158.8333;

UPDATE route_waypoints rw
   SET place_id = 'c7c9f572-5e78-4d4f-a9ee-d0182eb313d6'
  FROM _twin_1637 t
 WHERE rw.place_id::text = t.twin_id::text
   AND NOT EXISTS (SELECT 1 FROM route_waypoints x WHERE x.route_id::text = rw.route_id::text AND x.place_id::text = t.keep_id::text);
DELETE FROM route_waypoints rw USING _twin_1637 t WHERE rw.place_id::text = t.twin_id::text;

UPDATE operator_tours ot SET main_place_id = t.keep_id, updated_at = NOW()
  FROM _twin_1637 t WHERE ot.main_place_id::text = t.twin_id::text;
INSERT INTO operator_tour_places (tour_id, place_id, reason)
SELECT tp.tour_id, t.keep_id, tp.reason FROM operator_tour_places tp JOIN _twin_1637 t ON tp.place_id::text = t.twin_id::text
ON CONFLICT (tour_id, place_id) DO NOTHING;
DELETE FROM operator_tour_places tp USING _twin_1637 t WHERE tp.place_id::text = t.twin_id::text;

INSERT INTO place_aliases (place_id, alias, source_name)
SELECT t.keep_id, pa.alias, pa.source_name FROM place_aliases pa JOIN _twin_1637 t ON pa.place_id::text = t.twin_id::text
UNION ALL
SELECT t.keep_id, t.twin_name, 'merge-1637' FROM _twin_1637 t
ON CONFLICT DO NOTHING;
DELETE FROM place_aliases pa USING _twin_1637 t WHERE pa.place_id::text = t.twin_id::text;

UPDATE places p
   SET is_visible = FALSE, merged_into_id = 'c7c9f572-5e78-4d4f-a9ee-d0182eb313d6', merged_at = NOW(), updated_at = NOW()
  FROM _twin_1637 t
 WHERE p.id::text = t.twin_id::text;

-- Исход называется вслух.
DO $$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(l.slug, ', ' ORDER BY l.slug) INTO v_left
    FROM _lines_1637 l
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = l.slug AND kr.merged_into_id IS NULL AND kr.geometry IS NULL);
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1637] линия не снята (нет записи или линия уже другая): %', v_left;
  END IF;
  SELECT string_agg(p.slug, ', ' ORDER BY p.slug) INTO v_left
    FROM _points_1637 p
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = p.slug AND kr.merged_into_id IS NULL
        AND abs(kr.lat::numeric - p.lat) < 0.0001 AND abs(kr.lng::numeric - p.lng) < 0.0001);
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1637] точка не поставлена (нет записи или точка уже другая): %', v_left;
  END IF;
  IF EXISTS (SELECT 1 FROM places WHERE id::text = '4d46f8c3-c8c6-442e-8f73-02e683fd5f15' AND merged_into_id IS NULL) THEN
    RAISE WARNING '[1637] место «Термальные источники Налычева» не сведено: главного места нет или точка уже другая';
  END IF;
END $$;

COMMIT;
