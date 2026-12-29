-- 1625: озеро Карымское — короткая линия и выдуманное описание сняты.
--
-- Слово владельца 29.12 «делай как лучше и правильно» — на вопрос, убрать ли у
-- озера длину 0,4 км, линию на карте и профиль высот, как у «Кальдеры Узон —
-- Долины гейзеров» (1624).
--
-- Линия — три точки стороннего источника, 0,4 км на южном берегу: не путь к
-- озеру и не обход. Длина, набор 0 м и профиль посчитаны по ней же. Линию
-- триггер 901 кладёт в route_geometry_archive. Отметки `distance_source` и
-- `line_source` те же, что в 1624 (lib/routes/distance-decision): пересчёты не
-- возвращают длину, карточка не берёт линию у другой записи.
--
-- Прежнее описание — без источника и с неверным советом: акклиматизация к
-- «разрежённому воздуху» при высоте озера 624 м. Новое — по двум статьям
-- Википедии (прочитаны 29.12): русская «Карымское (озеро)» — высота, площадь,
-- глубина, источники, река, памятник природы, кратер 1996 года; английская
-- «Karymsky Lake» — кислотность после извержения и её возврат к 2012 году.
--
-- Идемпотентна: линия узнаётся по координатам, описание — по началу и неверному
-- совету; заменённое человеком не трогается.

BEGIN;

UPDATE kamchatka_routes
   SET geometry = NULL,
       distance_km = CASE WHEN COALESCE(btrim(distance_note), '') = '' AND distance_km < 0.5 THEN NULL ELSE distance_km END,
       elevation_gain_m = NULL,
       elevation_loss_m = NULL,
       elevation_min_m = NULL,
       elevation_max_m = NULL,
       metadata = (COALESCE(metadata, '{}'::jsonb) - 'geometry' - 'track')
                  || jsonb_build_object('line_source', 'owner-decision', 'distance_source', 'owner-decision')
                  || CASE WHEN metadata ?| ARRAY['geometry', 'track']
                          THEN jsonb_build_object('withdrawn_line', jsonb_strip_nulls(jsonb_build_object(
                                 'geometry', metadata->'geometry', 'track', metadata->'track')))
                          ELSE '{}'::jsonb END,
       updated_at = NOW()
 WHERE slug = 'ozero-karymskoe-vulkana-akademii-nauk' AND merged_into_id IS NULL
   AND geometry->>'type' = 'LineString'
   AND geometry::text LIKE '%159.4884288311%'
   AND geometry::text LIKE '%159.48460936546%';

WITH old AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'ozero-karymskoe-vulkana-akademii-nauk' AND kr.merged_into_id IS NULL
     AND starts_with(kr.description, 'Озеро Карымское, спрятанное в чаше древнего вулкана Академии Наук')
     AND kr.description LIKE '%акклиматизация%'
     AND NOT EXISTS (
       SELECT 1 FROM description_provenance dp
        WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
          AND dp.written_by = 'owner-decision')
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description_withdrawn = CASE
           WHEN kr.description_withdrawn IS NULL THEN kr.description
           ELSE kr.description_withdrawn || E'\n\n' || kr.description END,
         description_withdrawn_reason = concat_ws('; ', kr.description_withdrawn_reason,
           'источник не записан, совет об акклиматизации неверен; слово владельца 29.12 — миграция 1625'),
         description_withdrawn_at = NOW(),
         description = 'Озеро Карымское лежит в кальдере вулкана Академии Наук на востоке Камчатки, южнее вулкана Карымская сопка. Высота — 624 м над уровнем моря, площадь — около 12 км², глубина доходит до 80 м. На южном берегу выходят источники Академии Наук, из озера вытекает река Карымская. С 1981 года озеро — памятник природы.

В январе 1996 года на озере произошло подводное извержение. В северной части появился кратер шириной около 600 м, вода стала кислой, и почти всё живое в озере погибло. К 2012 году кислотность вернулась к прежней, но вода осталась солонее, чем была.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
         updated_at = NOW()
    FROM old
   WHERE kr.id::text = old.id::text
  RETURNING old.entity_id, old.title, LENGTH(kr.description) AS chars, old.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction',
       '["https://ru.wikipedia.org/wiki/Карымское_(озеро)", "https://en.wikipedia.org/wiki/Karymsky_Lake"]'::jsonb, 2, upd.chars, upd.prev_chars
  FROM upd;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  SELECT kr.id, kr.distance_km AS km, kr.elevation_gain_m AS gain, (kr.geometry IS NOT NULL) AS line, left(kr.description, 40) AS starts
    INTO r FROM kamchatka_routes kr
   WHERE kr.slug = 'ozero-karymskoe-vulkana-akademii-nauk' AND kr.merged_into_id IS NULL;
  IF r.id IS NULL THEN RAISE WARNING '[1625] маршрута нет';
  ELSIF r.line OR r.km IS NOT NULL OR NOT starts_with(r.starts, 'Озеро Карымское лежит') THEN
    RAISE WARNING '[1625] сделано не всё: линия %, % км, текст «%…»', r.line, r.km, r.starts;
  ELSE RAISE NOTICE '[1625] озеро Карымское: линия, длина и прежний текст сняты';
  END IF;
END $$;

COMMIT;
