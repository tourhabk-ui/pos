-- 1639: у трёх маршрутов сняты «точки пути», до которых маршрут не достаёт, у
-- карточки «Природный парк Налычево» — линия, которая не касается ни одной её точки.
--
-- Правило то же, что в 1460 (п.3): место, стоящее от маршрута дальше, чем вся
-- его длина, точкой пути быть не может. Сверка 30.12 всех карточек со связями.
--   ozero-prilivnoe-khalaktyrskiy-plyazh, 11,3 км: Долина гейзеров (190 км) и
--     Карымшинские источники (46 км);
--   dolina-geyzerov-385d1c98, 1,1 км: вулкан Кроноцкий (43 км), Кроноцкое
--     озеро (42 км), кальдера Узон (16 км);
--   verkhne-paratunskie-istochniki, 3,3 км: смотровая на вулкан Мутновский (16 км).
-- Род у всех шести — «не установлено» (874), но карточка ставит их в точки пути.
--
-- prirodnyy-park-nalychevo: линия 21,1 км подобрана по OSM у метки парка на
-- берегу океана; Налычевская долина, источники и нарзаны стоят от неё в 34–44 км.
-- Линия, её длина и набор сняты (порядок 1636 и 1637), точка — от своего места
-- «Природный парк „Налычево“». Прежнюю линию триггер 901 кладёт в архив.
--
-- Идемпотентна: связь — по паре, линия — по крайним точкам, точка — по прежнему значению.

BEGIN;

DELETE FROM route_waypoints rw
 USING kamchatka_routes kr
 WHERE rw.route_id::text = kr.id::text
   AND kr.merged_into_id IS NULL
   AND COALESCE(rw.link_kind, 'unknown') = 'unknown'
   AND (kr.slug, rw.place_id::text) IN (
     ('ozero-prilivnoe-khalaktyrskiy-plyazh', '796c18b3-e199-4ac6-bbd6-de50d560ff40'),  -- Долина гейзеров
     ('ozero-prilivnoe-khalaktyrskiy-plyazh', '70f73765-2f2e-40de-846f-62cb6b02252f'),  -- Карымшинские источники
     ('dolina-geyzerov-385d1c98',             '44be8f5a-809d-47aa-bfa9-858e65cdfe77'),  -- Вулкан Кроноцкий
     ('dolina-geyzerov-385d1c98',             'a3ffa47b-2d9c-4d0e-a9f8-7c594b4f4041'),  -- Кроноцкое озеро
     ('dolina-geyzerov-385d1c98',             '5694d055-9713-44af-8bcb-670ff63bb3e9'),  -- Узон
     ('verkhne-paratunskie-istochniki',       '1dbd7a40-e33e-44a8-87f1-9a8a387e7c20')); -- Смотровая на Мутновский

UPDATE kamchatka_routes kr
   SET geometry = NULL,
       distance_km = CASE WHEN abs(kr.distance_km - 21.1) < 0.5 AND COALESCE(btrim(kr.distance_note), '') = ''
                          THEN NULL ELSE kr.distance_km END,
       elevation_gain_m = NULL,
       elevation_loss_m = NULL,
       elevation_min_m = NULL,
       elevation_max_m = NULL,
       metadata = (COALESCE(kr.metadata, '{}'::jsonb) - 'geometry' - 'track')
                  || jsonb_build_object('line_source', 'owner-decision', 'distance_source', 'owner-decision')
                  || CASE WHEN kr.metadata ?| ARRAY['geometry', 'track']
                          THEN jsonb_build_object('withdrawn_line', jsonb_strip_nulls(jsonb_build_object(
                                 'geometry', kr.metadata->'geometry', 'track', kr.metadata->'track')))
                          ELSE '{}'::jsonb END,
       updated_at = NOW()
 WHERE kr.slug = 'prirodnyy-park-nalychevo'
   AND kr.merged_into_id IS NULL
   AND kr.geometry->>'type' = 'LineString'
   AND abs((kr.geometry->'coordinates'->0->>0)::numeric - 159.2700474) < 0.0001
   AND abs((kr.geometry->'coordinates'->0->>1)::numeric - 53.1899567) < 0.0001
   AND abs((kr.geometry->'coordinates'->-1->>0)::numeric - 159.440613) < 0.0001
   AND abs((kr.geometry->'coordinates'->-1->>1)::numeric - 53.2758824) < 0.0001;

UPDATE kamchatka_routes
   SET lat = 53.4571927, lng = 158.8887989, updated_at = NOW()
 WHERE slug = 'prirodnyy-park-nalychevo' AND merged_into_id IS NULL
   AND abs(lat::numeric - 53.214421) < 0.0001 AND abs(lng::numeric - 159.247224) < 0.0001;

-- Исход называется вслух.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM kamchatka_routes
                  WHERE slug = 'prirodnyy-park-nalychevo' AND merged_into_id IS NULL
                    AND geometry IS NULL AND abs(lat::numeric - 53.4571927) < 0.0001) THEN
    RAISE WARNING '[1639] карточка «Природный парк Налычево» не исправлена: нет записи либо линия или точка уже другая';
  END IF;
END $$;

COMMIT;
