-- 1618: «Тупикин ключ» и «Чёрный замок» — по одной карточке; у «Чёрного замка»
-- верные район, парк, набор и сложность.
--
-- Слово владельца 28.12: «да, убери вторые карточки и исправь Чёрный замок» — на
-- «убрать „Эко-тропу Тупикин ключ“ и „Скалу Черный замок“ с переходом на
-- „Тупикин ключ“ и „Чёрный замок“, записать „Тупикину ключу“ подъём 250 м, а
-- „Чёрному замку“ исправить район и парк, записать подъём 375 м и сложность
-- „средней сложности“».
--
-- Пары — те же, что в 1617: одна тропа у Эссо, один трек парка и один
-- утверждённый маршрут парка (1468) на две записи. Остаются записи с описанием
-- по паспорту; тексты и цифры двойников не переносятся, переезжают туры и связи
-- с местами, старые адреса ведут на оставшиеся через merged_into_id.
--
-- Факты — паспорта парка «по территории Природного парка „Быстринский“»:
--   № 35 «Тупикин ключ», п. 4.3 — «подъем до высоты 750 м с 500 м (с. Эссо)»;
--   № 38 «Чёрный замок», п. 4.3 — подъём с 500 до 600 м за «Летним станом» и на
--     скалу с 600 до 875 м.
-- Район «Чёрного замка» — western, как у соседей (1296, 1616): `zone` — адрес
-- тревоги, и на маршрут в Эссо ложилось предупреждение о лавинах юга края.
-- Сложность паспорт не называет («некатегорийный»): «средней сложности» — слово
-- владельца, источник 'owner-decision', колонкой и в metadata, как в 1614.
--
-- Каждая правка — только в пустое поле или поверх известного значения; повтор
-- ничего не меняет.

BEGIN;

UPDATE kamchatka_routes kr
   SET elevation_gain_m = v.gain, updated_at = NOW()
  FROM (VALUES ('visitkamchatka-tupikin', 250), ('visitkamchatka-chernyi-zamok', 375)) AS v(slug, gain)
 WHERE kr.slug = v.slug AND kr.merged_into_id IS NULL
   AND kr.elevation_gain_m IS NULL;

UPDATE kamchatka_routes
   SET zone = 'western', updated_at = NOW()
 WHERE slug = 'visitkamchatka-chernyi-zamok' AND merged_into_id IS NULL
   AND (zone IS NULL OR zone = 'avachinsky');

-- «Вулканы Камчатки» — имя учреждения над всеми парками сети.
UPDATE kamchatka_routes
   SET park_name = 'Природный парк «Быстринский»', updated_at = NOW()
 WHERE slug = 'visitkamchatka-chernyi-zamok' AND merged_into_id IS NULL
   AND (NULLIF(btrim(park_name), '') IS NULL OR park_name ILIKE '%Вулканы Камчатки%');

UPDATE kamchatka_routes
   SET difficulty = 'medium',
       difficulty_source = 'owner-decision',
       metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{difficulty}', to_jsonb('medium'::text)),
       updated_at = NOW()
 WHERE slug = 'visitkamchatka-chernyi-zamok' AND merged_into_id IS NULL
   AND COALESCE(lower(btrim(difficulty)), '') IN ('', 'easy', 'лёгкий', 'легкий')
   AND COALESCE(lower(btrim(metadata->>'difficulty')), '') IN ('', 'easy', 'лёгкий', 'легкий');

-- ── Слияние: связи с местами, туры, затем сами записи ───────────────────
CREATE TEMP TABLE _pairs_1618 ON COMMIT DROP AS
SELECT h.id AS twin_id, l.id AS keep_id
  FROM (VALUES ('eko-tropa-tupikin-klyuch-2', 'visitkamchatka-tupikin'),
               ('skala-chernyj-zamok-marshrut', 'visitkamchatka-chernyi-zamok')) AS v(twin, keep)
  JOIN kamchatka_routes h ON h.slug = v.twin AND h.merged_into_id IS NULL
  JOIN kamchatka_routes l ON l.slug = v.keep AND l.merged_into_id IS NULL AND l.is_visible = TRUE;

INSERT INTO route_waypoints (route_id, place_id, position, link_kind, link_kind_at)
SELECT p.keep_id, rw.place_id,
       COALESCE((SELECT MAX(x.position) FROM route_waypoints x WHERE x.route_id::text = p.keep_id::text), 0)
         + ROW_NUMBER() OVER (PARTITION BY p.keep_id ORDER BY rw.position),
       rw.link_kind, rw.link_kind_at
  FROM _pairs_1618 p
  JOIN route_waypoints rw ON rw.route_id::text = p.twin_id::text
 WHERE NOT EXISTS (
     SELECT 1 FROM route_waypoints x
      WHERE x.route_id::text = p.keep_id::text AND x.place_id::text = rw.place_id::text)
ON CONFLICT (route_id, place_id) DO NOTHING;

UPDATE operator_tours t
   SET route_id = p.keep_id
  FROM _pairs_1618 p
 WHERE t.route_id::text = p.twin_id::text;

UPDATE kamchatka_routes h
   SET is_visible = FALSE,
       merged_into_id = p.keep_id::text,
       merged_at = NOW(),
       updated_at = NOW()
  FROM _pairs_1618 p
 WHERE h.id::text = p.twin_id::text;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT v.twin, v.keep, k.id AS keep_id, k.zone, k.park_name, k.elevation_gain_m AS gain,
           k.difficulty, k.metadata->>'difficulty' AS meta,
           (h.is_visible = FALSE AND h.merged_into_id::text = k.id::text) AS merged
      FROM (VALUES ('eko-tropa-tupikin-klyuch-2', 'visitkamchatka-tupikin'),
                   ('skala-chernyj-zamok-marshrut', 'visitkamchatka-chernyi-zamok')) AS v(twin, keep)
      LEFT JOIN kamchatka_routes k ON k.slug = v.keep AND k.merged_into_id IS NULL
      LEFT JOIN kamchatka_routes h ON h.slug = v.twin
  LOOP
    IF r.keep_id IS NULL THEN RAISE WARNING '[1618] маршрута % нет', r.keep; CONTINUE; END IF;
    IF r.merged IS NOT TRUE THEN RAISE WARNING '[1618] % не слита — записи нет или оставшаяся скрыта', r.twin; END IF;
    RAISE NOTICE '[1618] %: район %, парк %, набор %, сложность % / %, двойник слит: %',
      r.keep, r.zone, r.park_name, r.gain, r.difficulty, r.meta, r.merged;
  END LOOP;
END $$;

COMMIT;
