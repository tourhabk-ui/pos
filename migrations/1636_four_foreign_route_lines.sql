-- 1636: у четырёх маршрутов снята линия другого маршрута.
--
-- Сверка 29.12 всех прочитанных карточек: у каждой из четырёх линия совпадает
-- с линией другой карточки, а цели у них разные.
--   paratunka — дорога из Паратунки к Мутновской ГеоЭС (mutnovskaya-geoes-marshrut);
--   kamchatka-na-dalnih-beregah «К острову Старичков» — морской путь, который
--     проходит остров и идёт ещё 37 км к мысу Кекурному (mys-kekurnyj-marshrut);
--   ozero-nachikinskoe-16202bef — путь к Большим Банным источникам
--     (bolshie-bannye-termalnye-istochniki-marshrut), озеро — его начало;
--   ozero-prilivnoe-khalaktyrskiy-plyazh — тропа к Дембельскому камню в
--     Петропавловске (dembelskij-kamen-marshrut), до озера 8 км.
-- Хозяева линий своё сохраняют.
--
-- Приём 1627: набор и профиль посчитаны по снятой линии и уходят с ней, длина —
-- только та, что по ней посчитана. У Приливного 11,3 км с линией в 2 км не
-- связаны и остаются. Прежнюю линию триггер 901 кладёт в route_geometry_archive.
-- Отметки `line_source` и `distance_source` — lib/routes/distance-decision.
--
-- Идемпотентна: линия узнаётся по крайним точкам, исправленное человеком не
-- трогается.

BEGIN;

CREATE TEMP TABLE _foreign_1636 (
  slug text PRIMARY KEY,
  lng1 numeric NOT NULL, lat1 numeric NOT NULL,
  lng2 numeric NOT NULL, lat2 numeric NOT NULL,
  line_km numeric            -- длина, посчитанная по этой линии; NULL — длина не от неё
) ON COMMIT DROP;
INSERT INTO _foreign_1636 VALUES
  ('paratunka',                            158.234111, 52.945369, 158.201138, 52.540342, 59),
  ('kamchatka-na-dalnih-beregah',          158.647385, 53.013286, 158.554945, 52.414304, 68.6),
  ('ozero-nachikinskoe-16202bef',          157.794528, 53.020411, 157.837282, 52.861921, 28.1),
  ('ozero-prilivnoe-khalaktyrskiy-plyazh', 158.714188, 53.015784, 158.697085, 53.010153, NULL);

UPDATE kamchatka_routes kr
   SET geometry = NULL,
       distance_km = CASE WHEN x.drop_km THEN NULL ELSE kr.distance_km END,
       elevation_gain_m = NULL,
       elevation_loss_m = NULL,
       elevation_min_m = NULL,
       elevation_max_m = NULL,
       metadata = (COALESCE(kr.metadata, '{}'::jsonb) - 'geometry' - 'track')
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
             AND COALESCE(abs(r.distance_km - f.line_km) < 0.5, FALSE) AS drop_km
      FROM kamchatka_routes r
      JOIN _foreign_1636 f ON f.slug = r.slug
     WHERE r.merged_into_id IS NULL
       AND r.geometry->>'type' = 'LineString'
       AND abs((r.geometry->'coordinates'->0->>0)::numeric - f.lng1) < 0.0001
       AND abs((r.geometry->'coordinates'->0->>1)::numeric - f.lat1) < 0.0001
       AND abs((r.geometry->'coordinates'->-1->>0)::numeric - f.lng2) < 0.0001
       AND abs((r.geometry->'coordinates'->-1->>1)::numeric - f.lat2) < 0.0001
  ) x
 WHERE kr.id::text = x.id::text;

-- Исход называется вслух.
DO $$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(f.slug, ', ' ORDER BY f.slug) INTO v_left
    FROM _foreign_1636 f
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = f.slug AND kr.merged_into_id IS NULL AND kr.geometry IS NULL);
  IF v_left IS NULL THEN
    RAISE NOTICE '[1636] чужая линия снята у всех четырёх маршрутов';
  ELSE
    RAISE WARNING '[1636] линия не снята (нет записи или линия уже другая): %', v_left;
  END IF;
END $$;

COMMIT;
