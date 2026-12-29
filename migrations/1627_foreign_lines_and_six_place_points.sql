-- 1627: у трёх маршрутов снята чужая линия, шесть мест переставлены на сами объекты.
--
-- Слово владельца 29.12: «да» — разобрать 34 карточки с путём до 2 км; затем
-- «Почему ты задаешь вопрос на который сам хнаешь ответ» — на вопрос, снять ли
-- линии у трёх карточек и переставить ли отметки шести мест.
--
-- Линии сверены 29.12 с OpenStreetMap — теми слоями троп, дорог, вершин,
-- источников и воды, которые Ведар раздаёт картой (/map-packs/*.osm.*.geojson):
--   vulkan-karymskiy — тропинка 0,6 км у реки Карымской, до вершины 3,2 км;
--   skaly-tri-brata-marshrut — кусок дороги к маяку на мысе Вертикальном,
--     ближе 1,8 км к скалам не подходит; скалы стоят в воде;
--   bystrinskie-…-47-j-km-marshrut — шоссе и съезд, до источника 270 м.
-- Длина, набор, профиль и «лёгкий» посчитаны по этим же линиям и снимаются с
-- ними. Прежнюю линию триггер 901 кладёт в route_geometry_archive. Отметки
-- `distance_source` и `line_source` — как в 1624 и 1625
-- (lib/routes/distance-decision): пересчёт длину не вернёт, карточка не возьмёт
-- линию у другой записи.
--
-- Места стояли в первой точке линии одноимённого маршрута. Новые точки —
-- объекты OpenStreetMap с тем же именем: вершины «Петровская сопка» и
-- «Никольская сопка», источники «Начикинские термальные источники» и
-- «Быстринский термальный источник (47-км)». У озёр «Срединное» и «Глухое»
-- точка — на берегу, где к воде подходит дорога маршрута, а не посреди воды.
--
-- Идемпотентна: линия узнаётся по крайним координатам, место — по прежней
-- точке; исправленное человеком не трогается.

BEGIN;

WITH foreign_lines(slug, first_lng, last_lng, max_km) AS (VALUES
  ('vulkan-karymskiy',                                  '%159.47266%',  '%159.47974%',  0.7),
  ('skaly-tri-brata-marshrut',                          '%158.71465%',  '%158.73264%',  1.7),
  ('bystrinskie-termalnye-istochniki-47-j-km-marshrut', '%159.086172%', '%159.084498%', 0.6)
),
-- Посчитанная сложность — «лёгкий» без источника или с 'computed_v1', в колонке
-- или в metadata (каталог читает и её); то же условие, что в 1623.
found AS (
  SELECT kr.id, fl.*,
         COALESCE(kr.difficulty_source, 'computed_v1') = 'computed_v1'
         AND replace(COALESCE(lower(btrim(kr.difficulty)), ''), 'ё', 'е') IN ('', 'easy', 'легкий', 'легкая')
         AND replace(COALESCE(lower(btrim(kr.metadata->>'difficulty')), ''), 'ё', 'е') IN ('', 'easy', 'легкий', 'легкая')
         AND COALESCE(NULLIF(btrim(kr.difficulty), ''), NULLIF(btrim(kr.metadata->>'difficulty'), '')) IS NOT NULL AS computed
    FROM kamchatka_routes kr
    JOIN foreign_lines fl ON fl.slug = kr.slug
   WHERE kr.merged_into_id IS NULL
)
UPDATE kamchatka_routes kr
   SET geometry = NULL,
       distance_km = CASE WHEN COALESCE(btrim(kr.distance_note), '') = '' AND kr.distance_km < f.max_km THEN NULL ELSE kr.distance_km END,
       elevation_gain_m = NULL,
       elevation_loss_m = NULL,
       elevation_min_m = NULL,
       elevation_max_m = NULL,
       difficulty = CASE WHEN f.computed THEN NULL ELSE kr.difficulty END,
       difficulty_source = CASE WHEN f.computed THEN 'owner-decision' ELSE kr.difficulty_source END,
       metadata = (COALESCE(kr.metadata, '{}'::jsonb) - 'geometry' - 'track'
                    - CASE WHEN f.computed THEN 'difficulty' ELSE '' END)
                  || jsonb_build_object('line_source', 'owner-decision', 'distance_source', 'owner-decision')
                  || CASE WHEN kr.metadata ?| ARRAY['geometry', 'track']
                          THEN jsonb_build_object('withdrawn_line', jsonb_strip_nulls(jsonb_build_object(
                                 'geometry', kr.metadata->'geometry', 'track', kr.metadata->'track')))
                          ELSE '{}'::jsonb END,
       updated_at = NOW()
  FROM found f
 WHERE kr.id::text = f.id::text
   AND kr.slug = f.slug AND kr.merged_into_id IS NULL
   AND kr.geometry->>'type' = 'LineString'
   AND kr.geometry::text LIKE f.first_lng
   AND kr.geometry::text LIKE f.last_lng;

-- Точка самого маршрута к Быстринским источникам лежала на снятой линии, на шоссе.
UPDATE kamchatka_routes
   SET lat = 56.0239968, lng = 159.0882030, updated_at = NOW()
 WHERE slug = 'bystrinskie-termalnye-istochniki-47-j-km-marshrut' AND merged_into_id IS NULL
   AND geometry IS NULL
   AND abs(lat - 56.0228042) < 0.0001 AND abs(lng - 159.0824068) < 0.0001;

WITH points(slug, old_lat, old_lng, new_lat, new_lng) AS (VALUES
  ('ozero-sredinnoe',                          52.5826086, 158.1285810, 52.5698926, 158.1217157),
  ('nachikinskie-termalnye-istochniki',        53.1171098, 157.7416505, 53.1207849, 157.7491455),
  ('sopka-petrovskaya',                        53.0234190, 158.6566330, 53.0278093, 158.6544859),
  ('bystrinskie-termalnye-istochniki-47-j-km', 56.0211523, 159.0861726, 56.0239968, 159.0882030),
  ('sopka-nikolskaya',                         53.0195401, 158.6458397, 53.0205933, 158.6430938),
  ('ozero-gluhoe',                             52.9763898, 158.2432704, 52.9757376, 158.2384429)
)
UPDATE places p
   SET lat = v.new_lat, lng = v.new_lng, updated_at = NOW()
  FROM points v
 WHERE p.slug = v.slug
   AND abs(p.lat - v.old_lat) < 0.0001
   AND abs(p.lng - v.old_lng) < 0.0001;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.slug, kr.id, kr.distance_km AS km, (kr.geometry IS NOT NULL) AS line
      FROM unnest(ARRAY['vulkan-karymskiy', 'skaly-tri-brata-marshrut',
                        'bystrinskie-termalnye-istochniki-47-j-km-marshrut']) AS s(slug)
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
  LOOP
    IF r.id IS NULL THEN RAISE WARNING '[1627] маршрута % нет', r.slug;
    ELSIF r.line OR r.km IS NOT NULL THEN RAISE WARNING '[1627] маршрут %: линия %, % км — не тронуто', r.slug, r.line, r.km;
    ELSE RAISE NOTICE '[1627] маршрут %: линия и длина сняты', r.slug;
    END IF;
  END LOOP;
  FOR r IN
    SELECT s.slug, p.id, p.lat, p.lng, (abs(p.lat - s.lat) < 0.0001 AND abs(p.lng - s.lng) < 0.0001) AS moved
      FROM (VALUES ('ozero-sredinnoe', 52.5698926, 158.1217157), ('nachikinskie-termalnye-istochniki', 53.1207849, 157.7491455),
                   ('sopka-petrovskaya', 53.0278093, 158.6544859), ('bystrinskie-termalnye-istochniki-47-j-km', 56.0239968, 159.0882030),
                   ('sopka-nikolskaya', 53.0205933, 158.6430938), ('ozero-gluhoe', 52.9757376, 158.2384429)) AS s(slug, lat, lng)
      LEFT JOIN places p ON p.slug = s.slug
  LOOP
    IF r.id IS NULL THEN RAISE WARNING '[1627] места % нет', r.slug;
    ELSIF NOT r.moved THEN RAISE WARNING '[1627] место % стоит на %, % — не тронуто', r.slug, r.lat, r.lng;
    ELSE RAISE NOTICE '[1627] место % на своей точке', r.slug;
    END IF;
  END LOOP;
END $$;

COMMIT;
