-- 1624: Долина гейзеров, Узон и Плоский Толбачик — по найденным паспортам;
-- по одной карточке на Узон и на Толбачик; два «лёгких» без источника сняты.
--
-- Слово владельца 29.12: «да» — на правку по пяти пунктам: Долина гейзеров —
-- 1,1 км и паспорт 2025 года, «лёгкий» остаётся; «Парящая земля Узона» — 2,2 км
-- по паспорту 2025 года; у «Кальдеры Узон — Долины гейзеров» убрать «лёгкий» и
-- неверную длину; у озера Карымского убрать «лёгкий»; карточки «Кальдера
-- вулкана Узон» и «Вулкан Плоский Толбачик» скрыть, старые ссылки повести на
-- карточки с паспортами.
--
-- Паспорта прочитаны 29.12, оба — Кроноцкий заповедник, 16.06.2025:
--   «Гейзеры Кроноцкого заповедника», п. 2.5 — 1,1 км, п. 2.6 — 1,5–2,5 часа;
--   «Парящая земля Узона», п. 2.5 — 2,2 км, п. 2.6 — 1,5 часа, п. 1.7 — кому
--     доступна тропа, п. 3.4 — 25 человек, п. 4.1–4.2 — ожоги и испарения.
-- Прежний паспорт Узона (2023) называл 1,25 км и 2,5 часа и не советовал тропу
-- людям с ограничениями здоровья; новый говорит обратное, поэтому вместе с
-- длиной и ссылкой меняются время и описание.
--
-- «Кальдера Узон — Долина гейзеров»: между местами около 9 км, а записанная
-- линия — 1,1 км по самой кальдере. Отметка `metadata.distance_source` не даёт
-- пересчётам вернуть длину по этой линии (lib/routes/distance-decision).
-- Вторым словом владельца 29.12 («убрать») с карточки сняты и сама линия, профиль
-- высот и набор +6 м: всё это посчитано по той же короткой линии. Линию триггер 901
-- кладёт в route_geometry_archive; отметка `metadata.line_source` не даёт карточке
-- и выгрузке GPX подставить на её место линию другой записи.
--
-- Каждая правка — только поверх известного значения; повтор ничего не меняет.

BEGIN;

-- ── Долина гейзеров ─────────────────────────────────────────────────────
UPDATE kamchatka_routes
   SET distance_km = 1.1, updated_at = NOW()
 WHERE slug = 'dolina-geyzerov-385d1c98' AND merged_into_id IS NULL
   AND distance_km = 1 AND distance_note = 'по настилам';

-- ── Ссылки на паспорта 2025 года ────────────────────────────────────────
CREATE TEMP TABLE _passport_1624 (slug text, url text, was text) ON COMMIT DROP;
INSERT INTO _passport_1624 VALUES
  ('dolina-geyzerov-385d1c98', 'https://kronoki.ru/upload/iblock/46d/hd0ypun0eila015ykwtfh7hv76n3ygyc.PDF',
                               'https://visitkamchatka.ru/upload/route_passports/geyzers_kron.pdf'),
  ('visitkamchatka-uzon-land', 'https://kronoki.ru/upload/iblock/f3f/ov274nvrp9azdy6x6qvzdx1aohpp4hup.PDF',
                               'https://visitkamchatka.ru/upload/route_passports/uzon_land.pdf');

UPDATE kamchatka_routes kr
   SET official_passport_url = p.url,
       pdf_url = p.url,
       passport_verified_at = TIMESTAMPTZ '2026-12-29 08:10:00+00',
       updated_at = NOW()
  FROM _passport_1624 p
 WHERE kr.slug = p.slug AND kr.merged_into_id IS NULL
   AND COALESCE(NULLIF(btrim(kr.official_passport_url), ''), p.was) = p.was
   AND COALESCE(NULLIF(btrim(kr.pdf_url), ''), p.was) = p.was;

-- ── «Парящая земля Узона»: длина, время, описание ───────────────────────
UPDATE kamchatka_routes
   SET distance_km = 2.2, updated_at = NOW()
 WHERE slug = 'visitkamchatka-uzon-land' AND merged_into_id IS NULL AND distance_km = 1.25;

UPDATE kamchatka_routes
   SET duration_hours = 1.5, updated_at = NOW()
 WHERE slug = 'visitkamchatka-uzon-land' AND merged_into_id IS NULL AND duration_hours = 2.5;

WITH old AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'visitkamchatka-uzon-land' AND kr.merged_into_id IS NULL
     AND starts_with(kr.description, 'Пешая экскурсия по кальдере вулкана Узон в Кроноцком заповеднике. До кальдеры летят на вертолёте, дальше идут пешком 1,25 км.')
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
           'написано по паспорту 2023 года; заменено по паспорту 2025 года, слово владельца 29.12 — миграция 1624'),
         description_withdrawn_at = NOW(),
         description = 'Экологическая тропа по кальдере вулкана Узон в Кроноцком заповеднике. До кордона «Узон» летят на вертолёте, дальше идут пешком 2,2 км по деревянному настилу. Прогулка занимает около полутора часов.

На пути — Восточное термальное поле: озёра Банное, Серное, Хлоридное и Восьмёрка, гейзер Мутный, грязевые котлы и вулканчики. Со смотровой вышки видно озеро Центральное.

Тропа проходит по горячей земле, а вода во многих источниках кислая: сойти с настила — значит рисковать ожогом. Термальные испарения могут плохо повлиять на дыхание. Мобильной связи на маршруте нет.

В группе рекомендуют не больше 25 человек. Паспорт маршрута называет тропу доступной людям от 14 лет, а с сопровождением — и людям на инвалидных колясках, с нарушением зрения или слуха. Для посещения нужно разрешение заповедника.',
         updated_at = NOW()
    FROM old
   WHERE kr.id::text = old.id::text
  RETURNING old.entity_id, old.title, LENGTH(kr.description) AS chars, old.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction',
       '["https://kronoki.ru/upload/iblock/f3f/ov274nvrp9azdy6x6qvzdx1aohpp4hup.PDF"]'::jsonb, 1, upd.chars, upd.prev_chars
  FROM upd;

-- ── «Кальдера Узон — Долина гейзеров»: линия, профиль и набор ───────────
-- Раньше длины: в архив линия ложится вместе со своей длиной. Узнаётся по
-- координатам концов; заменённую линию миграция не трогает. Копия линии в
-- metadata, если она есть, переезжает в metadata.withdrawn_line: карточка
-- читает линию и оттуда.
UPDATE kamchatka_routes
   SET geometry = NULL,
       elevation_gain_m = NULL,
       elevation_loss_m = NULL,
       elevation_min_m = NULL,
       elevation_max_m = NULL,
       metadata = (COALESCE(metadata, '{}'::jsonb) - 'geometry' - 'track')
                  || jsonb_build_object('line_source', 'owner-decision')
                  || CASE WHEN metadata ?| ARRAY['geometry', 'track']
                          THEN jsonb_build_object('withdrawn_line', jsonb_strip_nulls(jsonb_build_object(
                                 'geometry', metadata->'geometry', 'track', metadata->'track')))
                          ELSE '{}'::jsonb END,
       updated_at = NOW()
 WHERE slug = 'kaldera-uzon-dolina-gejzerov' AND merged_into_id IS NULL
   AND geometry->>'type' = 'LineString'
   AND geometry::text LIKE '%160.019109%'
   AND geometry::text LIKE '%160.00381%';

-- ── «Кальдера Узон — Долина гейзеров»: длина не указана ─────────────────
UPDATE kamchatka_routes
   SET distance_km = NULL,
       metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{distance_source}', to_jsonb('owner-decision'::text)),
       updated_at = NOW()
 WHERE slug = 'kaldera-uzon-dolina-gejzerov' AND merged_into_id IS NULL
   AND distance_km = 1.1 AND COALESCE(btrim(distance_note), '') = '';

-- ── «Лёгкий» без источника — как в 1623 ─────────────────────────────────
UPDATE kamchatka_routes kr
   SET difficulty = NULL,
       difficulty_source = 'owner-decision',
       metadata = COALESCE(kr.metadata, '{}'::jsonb) - 'difficulty',
       updated_at = NOW()
 WHERE kr.slug IN ('kaldera-uzon-dolina-gejzerov', 'ozero-karymskoe-vulkana-akademii-nauk')
   AND kr.merged_into_id IS NULL
   AND COALESCE(kr.difficulty_source, 'computed_v1') = 'computed_v1'
   AND replace(COALESCE(lower(btrim(kr.difficulty)), ''), 'ё', 'е') IN ('', 'easy', 'легкий', 'легкая')
   AND replace(COALESCE(lower(btrim(kr.metadata->>'difficulty')), ''), 'ё', 'е') IN ('', 'easy', 'легкий', 'легкая')
   AND COALESCE(NULLIF(btrim(kr.difficulty), ''), NULLIF(btrim(kr.metadata->>'difficulty'), '')) IS NOT NULL;

-- ── Двойники: связи с местами, туры, затем сами записи — как в 1618 ─────
CREATE TEMP TABLE _pairs_1624 ON COMMIT DROP AS
SELECT h.id AS twin_id, l.id AS keep_id
  FROM (VALUES ('kaldera-vulkana-uzon', 'visitkamchatka-uzon-land'),
               ('vulkan-ploskij-tolbachik-2', 'visitkamchatka-tolbachik')) AS v(twin, keep)
  JOIN kamchatka_routes h ON h.slug = v.twin AND h.merged_into_id IS NULL
  JOIN kamchatka_routes l ON l.slug = v.keep AND l.merged_into_id IS NULL AND l.is_visible = TRUE;

INSERT INTO route_waypoints (route_id, place_id, position, link_kind, link_kind_at)
SELECT p.keep_id, rw.place_id,
       COALESCE((SELECT MAX(x.position) FROM route_waypoints x WHERE x.route_id::text = p.keep_id::text), 0)
         + ROW_NUMBER() OVER (PARTITION BY p.keep_id ORDER BY rw.position),
       rw.link_kind, rw.link_kind_at
  FROM _pairs_1624 p
  JOIN route_waypoints rw ON rw.route_id::text = p.twin_id::text
 WHERE NOT EXISTS (
     SELECT 1 FROM route_waypoints x
      WHERE x.route_id::text = p.keep_id::text AND x.place_id::text = rw.place_id::text)
ON CONFLICT (route_id, place_id) DO NOTHING;

UPDATE operator_tours t
   SET route_id = p.keep_id
  FROM _pairs_1624 p
 WHERE t.route_id::text = p.twin_id::text;

UPDATE kamchatka_routes h
   SET is_visible = FALSE,
       merged_into_id = p.keep_id::text,
       merged_at = NOW(),
       updated_at = NOW()
  FROM _pairs_1624 p
 WHERE h.id::text = p.twin_id::text;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.slug, kr.id, kr.distance_km AS km, kr.duration_hours AS hours, kr.difficulty,
           kr.elevation_gain_m AS gain, (kr.geometry IS NOT NULL) AS line, kr.official_passport_url AS passport, left(kr.description, 40) AS starts
      FROM unnest(ARRAY['dolina-geyzerov-385d1c98', 'visitkamchatka-uzon-land', 'visitkamchatka-tolbachik',
                        'kaldera-uzon-dolina-gejzerov', 'ozero-karymskoe-vulkana-akademii-nauk']) AS s(slug)
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
  LOOP
    IF r.id IS NULL THEN RAISE WARNING '[1624] маршрута % нет', r.slug; CONTINUE; END IF;
    RAISE NOTICE '[1624] %: % км, % ч, набор %, линия %, сложность %, паспорт %, текст «%…»',
      r.slug, r.km, r.hours, r.gain, r.line, r.difficulty, r.passport, r.starts;
    IF r.slug = 'kaldera-uzon-dolina-gejzerov' AND (r.line OR r.km IS NOT NULL OR r.gain IS NOT NULL) THEN
      RAISE WARNING '[1624] у % остались линия, длина или набор', r.slug;
    END IF;
  END LOOP;
  FOR r IN
    SELECT v.twin, (h.is_visible = FALSE AND h.merged_into_id::text = k.id::text) AS merged
      FROM (VALUES ('kaldera-vulkana-uzon', 'visitkamchatka-uzon-land'),
                   ('vulkan-ploskij-tolbachik-2', 'visitkamchatka-tolbachik')) AS v(twin, keep)
      LEFT JOIN kamchatka_routes k ON k.slug = v.keep AND k.merged_into_id IS NULL
      LEFT JOIN kamchatka_routes h ON h.slug = v.twin
  LOOP
    IF r.merged IS NOT TRUE THEN RAISE WARNING '[1624] % не слита — записи нет или оставшаяся скрыта', r.twin;
    ELSE RAISE NOTICE '[1624] % слита', r.twin; END IF;
  END LOOP;
END $$;

COMMIT;
