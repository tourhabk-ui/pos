-- 1617: «Ручей Черемшанка» — одна карточка: парк, набор, точка; двойник слит.
--
-- Слово владельца 28.12: «да» — на «исправить „Ручей Черемшанка“ (парк
-- „Быстринский“, подъём 350 м, начальная точка) и убрать вторую карточку той же
-- тропы, „Эко-тропа Черемшанка“, с переходом на первую».
--
-- Одна тропа, два адреса. Паспорт № 36 «по территории Природного парка
-- „Быстринский“»: от беседки «Начальная» (55 55.473, 158 43.020) до беседки
-- «Черемшанка» (55 54.107, 158 45.409), 6,5 км в одну сторону, подъём с 500 до
-- 850 м. Точка двойника — 55,902 / 158,757 — та же вторая беседка, трек парка у
-- обеих записей один (282 точки), и 1468 связала обе с одним маршрутом парка.
--
-- Остаётся visitkamchatka-cheremshanka: у неё описание по паспорту (1606),
-- длина, сезон и регистрация. У двойника текст без источника и набор 15 м —
-- они не переносятся. Переезжают туры и связи с местами (образец — 1492),
-- старый адрес ведёт на оставшуюся через merged_into_id.
--
-- Каждая правка — только в пустое поле или поверх известного значения; повтор
-- ничего не меняет.

BEGIN;

-- ── Парк: «Вулканы Камчатки» — имя учреждения над всеми парками сети ────
UPDATE kamchatka_routes
   SET park_name = 'Природный парк «Быстринский»', updated_at = NOW()
 WHERE slug = 'visitkamchatka-cheremshanka' AND merged_into_id IS NULL
   AND (NULLIF(btrim(park_name), '') IS NULL OR park_name ILIKE '%Вулканы Камчатки%');

-- ── Набор: паспорт, п. 4.3 — «подъем до высоты 850 м с 500м» ────────────
UPDATE kamchatka_routes
   SET elevation_gain_m = 350, updated_at = NOW()
 WHERE slug = 'visitkamchatka-cheremshanka' AND merged_into_id IS NULL
   AND elevation_gain_m IS NULL;

-- ── Точка: начало трека парка, и только если оно в Эссо ─────────────────
UPDATE kamchatka_routes
   SET lat = (geometry->'coordinates'->0->>1)::numeric,
       lng = (geometry->'coordinates'->0->>0)::numeric,
       updated_at = NOW()
 WHERE slug = 'visitkamchatka-cheremshanka' AND merged_into_id IS NULL
   AND lat IS NULL AND lng IS NULL
   AND geometry->>'type' = 'LineString'
   AND geometry->>'source' = 'gpx'
   AND jsonb_typeof(geometry->'coordinates'->0->0) = 'number'
   AND jsonb_typeof(geometry->'coordinates'->0->1) = 'number'
   AND (geometry->'coordinates'->0->>1)::numeric BETWEEN 55.88 AND 55.98
   AND (geometry->'coordinates'->0->>0)::numeric BETWEEN 158.60 AND 158.78;

-- ── Слияние: связи с местами, туры, затем сама запись ───────────────────
INSERT INTO route_waypoints (route_id, place_id, position, link_kind, link_kind_at)
SELECT l.id, rw.place_id,
       COALESCE((SELECT MAX(x.position) FROM route_waypoints x WHERE x.route_id::text = l.id::text), 0)
         + ROW_NUMBER() OVER (ORDER BY rw.position),
       rw.link_kind, rw.link_kind_at
  FROM kamchatka_routes h
  JOIN kamchatka_routes l ON l.slug = 'visitkamchatka-cheremshanka'
                         AND l.merged_into_id IS NULL AND l.is_visible = TRUE
  JOIN route_waypoints rw ON rw.route_id::text = h.id::text
 WHERE h.slug = 'eko-tropa-cheremshanka' AND h.merged_into_id IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM route_waypoints x
      WHERE x.route_id::text = l.id::text AND x.place_id::text = rw.place_id::text)
ON CONFLICT (route_id, place_id) DO NOTHING;

UPDATE operator_tours t
   SET route_id = l.id
  FROM kamchatka_routes h, kamchatka_routes l
 WHERE h.slug = 'eko-tropa-cheremshanka' AND h.merged_into_id IS NULL
   AND l.slug = 'visitkamchatka-cheremshanka' AND l.merged_into_id IS NULL AND l.is_visible = TRUE
   AND t.route_id::text = h.id::text;

UPDATE kamchatka_routes h
   SET is_visible = FALSE,
       merged_into_id = l.id::text,
       merged_at = NOW(),
       updated_at = NOW()
  FROM kamchatka_routes l
 WHERE h.slug = 'eko-tropa-cheremshanka' AND h.merged_into_id IS NULL
   AND l.slug = 'visitkamchatka-cheremshanka' AND l.merged_into_id IS NULL AND l.is_visible = TRUE;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
  v_merged boolean;
BEGIN
  SELECT id, park_name, elevation_gain_m, lat, lng, is_visible INTO r
    FROM kamchatka_routes
   WHERE slug = 'visitkamchatka-cheremshanka' AND merged_into_id IS NULL;
  IF NOT FOUND THEN
    RAISE WARNING '[1617] маршрута visitkamchatka-cheremshanka нет';
    RETURN;
  END IF;
  IF r.park_name IS DISTINCT FROM 'Природный парк «Быстринский»' THEN RAISE WARNING '[1617] парк: %', r.park_name; END IF;
  IF r.elevation_gain_m IS DISTINCT FROM 350 THEN RAISE WARNING '[1617] набор: %', r.elevation_gain_m; END IF;
  IF r.lat IS NULL THEN RAISE WARNING '[1617] точка не поставлена: трека парка у маршрута нет или он не в Эссо'; END IF;
  SELECT merged_into_id::text = r.id::text AND is_visible = FALSE INTO v_merged
    FROM kamchatka_routes WHERE slug = 'eko-tropa-cheremshanka';
  IF v_merged IS NOT TRUE THEN RAISE WARNING '[1617] eko-tropa-cheremshanka не слита — записи нет или оставшаяся скрыта'; END IF;
  RAISE NOTICE '[1617] парк %, набор %, точка %, %, двойник слит: %', r.park_name, r.elevation_gain_m, r.lat, r.lng, v_merged;
END $$;

COMMIT;
