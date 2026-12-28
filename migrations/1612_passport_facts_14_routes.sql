-- 1612: сезон, длина, сложность и ссылка на паспорт — по официальным паспортам
-- четырнадцати маршрутов, чьи описания положила 1610.
--
-- Слово владельца 28.12: «1» — на вопрос «исправить на карточках этих 14
-- маршрутов сезон, длину, сложность и ссылки по паспортам?». Паспорта прочитаны
-- целиком 28.12 (прогон Actions 52217383974), цифры сканов сверены по страницам.
--
-- Сезон. У шести стоял код импорта `all`: оценка дня читает его как «круглый
-- год», и 28 декабря летние «Авачинский — Центральный» и «Таловские источники»
-- числились «в своём сезоне». У «Вулкана Горелого» сезона не было.
-- `visitkamchatka-sem-liman-geyzers` не тронут: в опубликованном файле нет
-- страницы с сезоном и длиной.
--
-- Длина. «46 км (23 км в одну сторону)» вместо 11,11 у Таловских источников,
-- «5 км (в одну сторону)» вместо 6,1 у Горелого; у «5 стройки» (41) и
-- «Радыгино — Центральный» (110) длины не было. Трём верным числам дописана
-- сторона из паспорта: «12 км» к Плоскому Толбачику — это путь только туда.
--
-- Сложность. «Лёгкий» у «Авачинский — Центральный» снят: паспорт оценки не даёт,
-- а называет 37 км, перевал 1А и отсутствие тропы. Своей ступени не ставим.
-- У водопада Спокойного паспорт ставит 2 («со средней физической формой») —
-- «средний» вместо «лёгкого». Озеро Толмачёва не тронуто: паспорт ставит 1, на
-- карточке «средний», а понижать сложность владельцу не предлагали.
--
-- Ссылка. radyg_centre.pdf и talov_ist.pdf на visitkamchatka.ru отвечают 404 —
-- стоит паспорт того же маршрута с сайта парка (связь — 1468). Ещё у трёх
-- паспорт открылся и прочитан: ссылка отмечается сверенной, как в 1476 и 1477.
--
-- Меняется только сверенное прежнее значение; правку человека миграция не
-- трогает и называет вслух. Сезон и сложность записаны дважды — колонкой и в
-- metadata, карточка читает metadata. Повтор ничего не меняет.

BEGIN;

-- ── Сезон ───────────────────────────────────────────────────────────────
CREATE TEMP TABLE _season_1612 (slug text, season text) ON COMMIT DROP;
INSERT INTO _season_1612 VALUES
  ('visitkamchatka-avachin-centre',    'лето - осень; июнь - октябрь'),
  ('visitkamchatka-tolbachik-around',  'лето - осень; июнь - сентябрь'),
  ('visitkamchatka-sem-gluh-uzon',     '15 июля - 30 сентября'),
  ('visitkamchatka-volcano-dygeren',   'зима-весна; декабрь - апрель'),
  ('visitkamchatka-radyg-centre',      'лето - осень; июль - октябрь'),
  ('visitkamchatka-talov-ist',         'лето - осень; июнь - октябрь'),
  ('vulkan-gorelyy-3d0e808c',          'лето - осень; июнь - октябрь');

UPDATE kamchatka_routes kr
   SET season = s.season,
       metadata = jsonb_set(COALESCE(kr.metadata, '{}'::jsonb), '{season}', to_jsonb(s.season)),
       updated_at = NOW()
  FROM _season_1612 s
 WHERE kr.slug = s.slug
   AND kr.merged_into_id IS NULL
   AND COALESCE(btrim(lower(kr.season)), '') IN ('', 'all', 'summer', 'winter', 'лето', 'зима')
   AND COALESCE(btrim(lower(kr.metadata->>'season')), '') IN ('', 'all', 'summer', 'winter', 'лето', 'зима');

-- ── Длина и её сторона ──────────────────────────────────────────────────
CREATE TEMP TABLE _length_1612 (slug text, was numeric, km numeric, note text) ON COMMIT DROP;
INSERT INTO _length_1612 VALUES
  ('visitkamchatka-5-stroyka',      NULL,  41,  NULL),
  ('visitkamchatka-radyg-centre',   NULL,  110, NULL),
  ('visitkamchatka-talov-ist',      11.11, 46,  'в обе стороны'),
  ('vulkan-gorelyy-3d0e808c',       6.1,   5,   'в одну сторону'),
  ('visitkamchatka-tolbachik',      12,    12,  'в одну сторону'),
  ('visitkamchatka-calm-waterfall', 7,     7,   'в обе стороны'),
  ('visitkamchatka-petropavlovsky-light-house-vertical-cape', 5.3, 5.3, 'в обе стороны');

UPDATE kamchatka_routes kr
   SET distance_km = l.km,
       distance_note = l.note,
       updated_at = NOW()
  FROM _length_1612 l
 WHERE kr.slug = l.slug
   AND kr.merged_into_id IS NULL
   AND kr.distance_km IS NOT DISTINCT FROM l.was
   AND COALESCE(btrim(kr.distance_note), '') = '';

-- ── Сложность ───────────────────────────────────────────────────────────
CREATE TEMP TABLE _difficulty_1612 (slug text, was text[], now_code text) ON COMMIT DROP;
INSERT INTO _difficulty_1612 VALUES
  ('visitkamchatka-avachin-centre', ARRAY['easy', 'легкий'], NULL),
  ('visitkamchatka-calm-waterfall', ARRAY['easy', 'легкий'], 'medium');

UPDATE kamchatka_routes kr
   SET difficulty = d.now_code,
       difficulty_source = CASE WHEN d.now_code IS NULL THEN NULL ELSE 'passport' END,
       metadata = CASE
         WHEN d.now_code IS NULL THEN COALESCE(kr.metadata, '{}'::jsonb) - 'difficulty'
         ELSE jsonb_set(COALESCE(kr.metadata, '{}'::jsonb), '{difficulty}', to_jsonb(d.now_code)) END,
       updated_at = NOW()
  FROM _difficulty_1612 d
 WHERE kr.slug = d.slug
   AND kr.merged_into_id IS NULL
   AND kr.difficulty_source IS DISTINCT FROM 'owner-decision'
   -- Обе записи — прежнее значение или пусто, и хотя бы одна из них прежняя.
   AND (NULLIF(btrim(kr.difficulty), '') IS NULL
        OR replace(lower(btrim(kr.difficulty)), 'ё', 'е') = ANY (d.was))
   AND (NULLIF(btrim(kr.metadata->>'difficulty'), '') IS NULL
        OR replace(lower(btrim(kr.metadata->>'difficulty')), 'ё', 'е') = ANY (d.was))
   AND (NULLIF(btrim(kr.difficulty), '') IS NOT NULL
        OR NULLIF(btrim(kr.metadata->>'difficulty'), '') IS NOT NULL);

-- ── Ссылка на паспорт ───────────────────────────────────────────────────
-- dead — ссылка, которая отвечает 404: заменяется только она или пустая.
CREATE TEMP TABLE _passport_1612 (slug text, url text, dead text) ON COMMIT DROP;
INSERT INTO _passport_1612 VALUES
  ('visitkamchatka-radyg-centre',     'https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_4_radygino_-_central_nyj.pdf',
                                      'https://visitkamchatka.ru/upload/route_passports/radyg_centre.pdf'),
  ('visitkamchatka-talov-ist',        'https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_3_central_nyj_-_talovskie_ist_-_dzendzur.pdf',
                                      'https://visitkamchatka.ru/upload/route_passports/talov_ist.pdf'),
  ('visitkamchatka-avachin-centre',   'https://visitkamchatka.ru/upload/route_passports/avachin_centre.pdf',   NULL),
  ('visitkamchatka-tolbachik-around', 'https://visitkamchatka.ru/upload/route_passports/tolbachik_around.pdf', NULL),
  ('visitkamchatka-sem-gluh-uzon',    'https://visitkamchatka.ru/upload/route_passports/sem_gluh_uzon.pdf',    NULL);

UPDATE kamchatka_routes kr
   SET official_passport_url = p.url,
       pdf_url = CASE
         WHEN NULLIF(btrim(kr.pdf_url), '') IS NULL OR btrim(kr.pdf_url) = p.dead THEN p.url
         ELSE kr.pdf_url END,
       passport_verified_at = TIMESTAMPTZ '2026-12-28 03:30:00+00',
       updated_at = NOW()
  FROM _passport_1612 p
 WHERE kr.slug = p.slug
   AND kr.merged_into_id IS NULL
   AND (NULLIF(btrim(kr.official_passport_url), '') IS NULL OR btrim(kr.official_passport_url) = p.dead);

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.slug, s.season AS want, kr.slug AS found, kr.season AS have, kr.metadata->>'season' AS have_meta
      FROM _season_1612 s
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
     WHERE kr.season IS DISTINCT FROM s.season OR kr.metadata->>'season' IS DISTINCT FROM s.season
  LOOP
    RAISE WARNING '[1612] сезон %: в паспорте «%», в колонке «%», в metadata «%»', r.slug, r.want,
      CASE WHEN r.found IS NULL THEN 'маршрута нет' ELSE COALESCE(r.have, 'пусто') END, COALESCE(r.have_meta, 'пусто');
  END LOOP;
  FOR r IN
    SELECT l.slug, l.km, l.note, kr.slug AS found, kr.distance_km AS have, kr.distance_note AS have_note
      FROM _length_1612 l
      LEFT JOIN kamchatka_routes kr ON kr.slug = l.slug AND kr.merged_into_id IS NULL
     WHERE kr.distance_km IS DISTINCT FROM l.km OR kr.distance_note IS DISTINCT FROM l.note
  LOOP
    RAISE WARNING '[1612] длина %: в паспорте % км (%), на карточке % (%)', r.slug, r.km, COALESCE(r.note, 'сторона не названа'),
      CASE WHEN r.found IS NULL THEN 'маршрута нет' ELSE COALESCE(r.have::text, 'пусто') END, COALESCE(r.have_note, 'сторона не записана');
  END LOOP;
  FOR r IN
    SELECT d.slug, d.now_code, kr.slug AS found, kr.difficulty AS have, kr.metadata->>'difficulty' AS have_meta
      FROM _difficulty_1612 d
      LEFT JOIN kamchatka_routes kr ON kr.slug = d.slug AND kr.merged_into_id IS NULL
     WHERE kr.slug IS NULL OR kr.difficulty IS DISTINCT FROM d.now_code
        OR kr.metadata->>'difficulty' IS DISTINCT FROM d.now_code
  LOOP
    RAISE WARNING '[1612] сложность %: ждали «%», в колонке «%», в metadata «%»', r.slug, COALESCE(r.now_code, 'не записана'),
      CASE WHEN r.found IS NULL THEN 'маршрута нет' ELSE COALESCE(r.have, 'пусто') END, COALESCE(r.have_meta, 'пусто');
  END LOOP;
  FOR r IN
    SELECT p.slug, p.url, kr.slug AS found, kr.official_passport_url AS have
      FROM _passport_1612 p
      LEFT JOIN kamchatka_routes kr ON kr.slug = p.slug AND kr.merged_into_id IS NULL
     WHERE kr.official_passport_url IS DISTINCT FROM p.url
  LOOP
    RAISE WARNING '[1612] паспорт %: стоит %', r.slug,
      CASE WHEN r.found IS NULL THEN 'маршрута нет' ELSE COALESCE(r.have, 'пусто') END;
  END LOOP;
END $$;

COMMIT;
