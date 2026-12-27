-- 1602: зимний маршрут «К озеру Тополовому» — не у Авачинского; «Северный прорыв» — не «лёгкий».
-- Created: 2026-12-28
--
-- Слово владельца 28.12: «1 исправить 2 сменить».
--
-- 1. Описание карточки visitkamchatka-lake-topolov-winter не имело источника
--    и говорило о другом месте: «развилка у подножия вулкана Авачинский»,
--    «кар на южном склоне вулкана», «лучшее время — с июля по сентябрь». Озеро
--    лежит в парке «Вилючинский», а маршрут у парка зимний (1468). Одной фразой
--    это не чинится, текст заменён целиком.
--    Источники (прочитаны 27.12, проба probe-url 1038): kamchatka.live/n/3341,
--    две программы realkamchatka.com. Перечень маршрутов парка — запись 1468.
--    Паспорт маршрута — скан; распознанного текста в route_passport_ocr нет
--    (проба 1039), поэтому место старта не названо, а дана отсылка к паспорту.
-- 2. «Северный прорыв вулкана Толбачик»: «лёгкий» отвечает числам записи (1,1 км,
--    204 м), а паспорт парка «По следам недавних извержений» называет подъём на
--    эти конусы сложным и опасным участком. Ступень medium назначил владелец.
--
-- IDEMPOTENT: каждая правка — только пока на месте прежнее значение.

BEGIN;

WITH r AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'visitkamchatka-lake-topolov-winter'
     AND kr.merged_into_id IS NULL
     AND starts_with(kr.description, 'Маршрут к озеру Тополовому — это однодневная пешая прогулка')
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description = 'Зимний маршрут природного парка «Вилючинский». За один день к озеру и обратно идут на снегоходе, лыжах или снегоступах. По перечню парка сезон — с декабря по май. На колёсной технике выезжать на маршрут запрещено.

Снегоходная поездка к озеру может начинаться в посёлке Термальный. Оттуда путь идёт долинами рек Паратунки и Карымшины, с маршрута виден Вилючинский вулкан. Точное место старта и линию смотрите в паспорте маршрута и GPS-треке на сайте парка.

Озеро Тополовое — памятник природы в распадке недалеко от сопки Бархатной. Его западный берег сложен древним лавовым потоком, а сопки вокруг закрывают озеро от ветра. На снегу встречаются следы зайца, лисы и росомахи.',
         updated_at = NOW()
    FROM r
   WHERE kr.id::text = r.id::text
  RETURNING r.entity_id, kr.title, kr.description, r.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction',
       '["https://kamchatka.live/n/3341", "https://realkamchatka.com/tours/oneday/topolovoye-fishing/", "https://realkamchatka.com/tours/oneday/barhatnaya/", "https://vulcanikamchatki.ru/v_pomow_gostyu/nomera_marshrutov/"]'::jsonb,
       4, LENGTH(upd.description), upd.prev_chars
  FROM upd;

UPDATE kamchatka_routes
   SET difficulty = 'medium',
       difficulty_source = 'owner-decision',
       metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{difficulty}', to_jsonb('medium'::text)),
       updated_at = NOW()
 WHERE slug = 'severnyj-proryv-vulkana-tolbachik-marshrut'
   AND merged_into_id IS NULL
   AND (lower(replace(COALESCE(difficulty, ''), 'ё', 'е')) IN ('easy', 'легкий')
     OR lower(replace(COALESCE(metadata->>'difficulty', ''), 'ё', 'е')) IN ('easy', 'легкий'));

DO $$
DECLARE
  v_desc text;
  v_diff text;
BEGIN
  SELECT description INTO v_desc FROM kamchatka_routes
   WHERE slug = 'visitkamchatka-lake-topolov-winter' AND merged_into_id IS NULL LIMIT 1;
  IF v_desc IS NULL THEN
    RAISE WARNING '[1602] маршрута visitkamchatka-lake-topolov-winter или его описания нет';
  ELSIF v_desc NOT LIKE 'Зимний маршрут природного парка «Вилючинский»%' THEN
    RAISE WARNING '[1602] описание озера Тополового не заменено: «%…»', left(v_desc, 60);
  END IF;
  SELECT difficulty INTO v_diff FROM kamchatka_routes
   WHERE slug = 'severnyj-proryv-vulkana-tolbachik-marshrut' AND merged_into_id IS NULL LIMIT 1;
  IF v_diff IS DISTINCT FROM 'medium' THEN
    RAISE WARNING '[1602] сложность «Северного прорыва» не medium, а «%»', COALESCE(v_diff, 'не записана');
  END IF;
END $$;

COMMIT;
