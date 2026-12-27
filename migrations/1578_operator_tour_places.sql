-- 1578: место в программе тура — вторая, добавочная связь «тур — место»
-- Created: 2026-12-25
--
-- Слово владельца 25.12 (задача #4588): «нужно делать». Из 17 карточек
-- «Топ-16 МЧС» у пяти стояло 0 туров, хотя к четырём местам туры есть:
-- Вулкан Толбачик, Экструзия Верблюд, Авачинская бухта, Мёртвый лес.
--
-- Почему новая таблица, а не прежние две связи:
--   - operator_tours.main_place_id (1286, 1344) вмещает одно место. У
--     толбачинских туров это «Плоский Толбачик» или «Северный прорыв», у
--     «Верблюда» — «Авачинский перевал», и снимать их владелец не велел.
--   - operator_tours.route_id + route_waypoints: маршрут каталога стал бы
--     выдавать чужую цену и чужие туры, а точка пути меняет сверку его линии.
--
-- Правило записи: программа или описание тура говорит, что группа бывает в
-- этом месте. Похожесть имён и близость координат связью не считаются (§4.1).
-- У каждой строки — основание словами, сверенное с карточкой тура 25.12
-- (get_tour_details, все одиннадцать туров на витрине).
--
-- Читает связь одна функция — placeTourLinksSql (lib/places/place-tours);
-- шлюз витрины у неё общий, снятый тур на карточку не попадёт.
--
-- «Голубые озёра» не связаны: туров к ним в каталоге нет.
--
-- Идемпотентна: IF NOT EXISTS и ON CONFLICT DO NOTHING. Без BEGIN/COMMIT.

CREATE TABLE IF NOT EXISTS operator_tour_places (
  tour_id    BIGINT NOT NULL REFERENCES operator_tours(id) ON DELETE CASCADE,
  place_id   TEXT   NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  reason     TEXT   NOT NULL CHECK (btrim(reason) <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tour_id, place_id)
);

CREATE INDEX IF NOT EXISTS idx_operator_tour_places_place
  ON operator_tour_places (place_id);

COMMENT ON TABLE operator_tour_places IS
  'Место в программе тура (places.id): добавочная связь рядом с operator_tours.main_place_id. reason — основание из программы или описания тура.';

WITH wanted(tour_slug, place_slug, reason) AS (
  VALUES
    -- Вулкан Толбачик
    ('volcanoesland-ploskiy-tolbachik', 'vulkan-tolbachik', 'день 3: подъём к кратеру Плоского Толбачика'),
    ('volcanoesland-treking-vokrug-ploskogo-tolbachika', 'vulkan-tolbachik', 'день 4: подъём к кратеру Плоского Толбачика'),
    ('zaporozhets-tolbachik-4-dnya', 'vulkan-tolbachik', 'день 3: восхождение на Плоский Толбачик'),
    ('mestechko-vertolet-tolbachik', 'vulkan-tolbachik', 'название тура; облёт вулкана и посадка у Северного прорыва'),
    ('mestechko-tolbachik-standard', 'vulkan-tolbachik', 'название тура; Толбачинский дол и Северный прорыв'),
    -- Экструзия Верблюд
    ('zaporozhets-avachinskiy-pereval-verblyud', 'ekstruziya-verblyud', 'программа: восхождение на гору Верблюд'),
    ('mestechko-avachinskiy-pereval', 'ekstruziya-verblyud', 'описание: подъём на экструзию Верблюд'),
    ('zaporozhets-verblyud-plyazh', 'ekstruziya-verblyud', 'программа: восхождение на гору Верблюд'),
    -- Авачинская бухта
    ('lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki', 'avachinskaya-buhta', 'название тура: облёт Авачинской бухты'),
    ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'avachinskaya-buhta', 'описание: морская прогулка по Авачинской бухте; день 2 — катер мимо Трёх Братьев'),
    -- Мёртвый лес
    ('volcanoesland-ploskiy-tolbachik', 'mertvyj-les', 'день 2: осмотр Мёртвого леса, база в нём'),
    ('volcanoesland-treking-vokrug-ploskogo-tolbachika', 'mertvyj-les', 'день 3: база в Мёртвом лесу'),
    ('volcanoesland-treking-podnozhie-klyuchevskoy', 'mertvyj-les', 'день 3: осмотр Мёртвого леса, база в нём'),
    ('zaporozhets-tolbachik-4-dnya', 'mertvyj-les', 'день 2: прогулка в Мёртвом лесу'),
    ('mestechko-vertolet-tolbachik', 'mertvyj-les', 'программа: посадка в эко-лагере в Мёртвом лесу'),
    ('mestechko-tolbachik-standard', 'mertvyj-les', 'описание: ночёвки в лагере в Мёртвом лесу')
)
INSERT INTO operator_tour_places (tour_id, place_id, reason)
SELECT t.id, p.id, w.reason
  FROM wanted w
  JOIN operator_tours t ON t.slug = w.tour_slug AND t.deleted_at IS NULL
  JOIN places p ON p.slug = w.place_slug AND p.is_visible = TRUE AND p.merged_into_id IS NULL
ON CONFLICT (tour_id, place_id) DO NOTHING;

DO $$
DECLARE
  v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n
    FROM operator_tour_places tp
    JOIN places p ON p.id::text = tp.place_id::text
   WHERE p.slug IN ('vulkan-tolbachik', 'ekstruziya-verblyud', 'avachinskaya-buhta', 'mertvyj-les');
  IF v_n < 16 THEN
    RAISE WARNING '[1578] связано % из 16: тур или место не найдены (удалены, скрыты или сменили адрес)', v_n;
  ELSE
    RAISE NOTICE '[1578] связано % из 16', v_n;
  END IF;
END $$;

-- Rollback:
-- DROP TABLE IF EXISTS operator_tour_places;
