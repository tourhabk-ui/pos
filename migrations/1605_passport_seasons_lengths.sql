-- 1605: сезон двадцати двух маршрутов и длина семи — по их официальным паспортам.
-- Created: 2026-12-28
--
-- Слово владельца 28.12: «проверим все паспорта и маршруты в таком случае» и
-- «покажи расхождения с паспортами». Карточки сверены с 63 распознанными
-- паспортами visitkamchatka.ru (пробы probe-url 1043 и 1045); расхождения
-- названы владельцу списком в тот же день.
--
-- Сезон. У девяти маршрутов стоял код `all`: его ставил импорт, когда не знал
-- сезона. Карточка сезон не показывала, а оценка дня (isInSeason) читает `all`
-- как «круглый год» — зимний маршрут считался в сезоне в июле. У остальных
-- стояло «лето» или «зима», а паспорт называет месяцы.
--
-- Длина. Чёрный замок и Тупикин ключ расходились с паспортом: 12,62 против
-- 12,5 (в одну сторону) и 4,43 против 9 по кольцу. У пяти маршрутов длины не было.
-- Южно-Камчатский транзит — 37 км в одну сторону: между точками начала и конца
-- из паспорта 22 км по прямой, «возвращение по тому же пути» в 37 не уложить.
--
-- Меняется только то значение, которое сверено: сезон — пока в нём код импорта,
-- длина — пока в ней прежнее число или пусто. Правку человека миграция не трогает
-- и называет вслух. Сезон записан дважды — колонкой и в metadata; карточка читает
-- metadata первой, поэтому код импорта должен стоять в обоих местах.
--
-- IDEMPOTENT.

BEGIN;

CREATE TEMP TABLE _season_1605 (slug text, season text) ON COMMIT DROP;
INSERT INTO _season_1605 VALUES
  ('visitkamchatka-k-dachnym',            'зима-весна; декабрь - май'),
  ('visitkamchatka-kanyon-opasnyi',       'зима-весна; декабрь - май'),
  ('visitkamchatka-nalychevo-tranzit',    'зима-весна; декабрь - май'),
  ('visitkamchatka-aagskiye',             'зима-весна; декабрь - май'),
  ('visitkamchatka-green-lake-winter',    'зима-весна; декабрь - май'),
  ('visitkamchatka-lake-topolov-winter',  'зима-весна; декабрь - май'),
  ('visitkamchatka-po-sledam-izverzheniy','лето - осень; июнь - сентябрь'),
  ('visitkamchatka-cheremshanka',         'лето - осень; июнь - октябрь'),
  ('visitkamchatka-tupikin',              'лето - осень; июнь - октябрь'),
  ('visitkamchatka-ipuin',                '1 июля - 31 октября'),
  ('visitkamchatka-uzon-valley-death',    '15 июля - 15 октября'),
  ('visitkamchatka-pioner-summer',        'лето - начало осени; июнь - сентябрь'),
  ('visitkamchatka-teploe-lake-summer',   'лето - осень; июнь - сентябрь'),
  ('visitkamchatka-dach-summer',          'лето - осень; июль - октябрь'),
  ('visitkamchatka-zaykin-summer',        'лето - осень; июль - октябрь'),
  ('visitkamchatka-kozel-volcano-summer', 'лето - осень; июль - октябрь'),
  ('visitkamchatka-bezymyanniy-summer',   'лето - осень; июнь - октябрь'),
  ('visitkamchatka-mishen-summer',        'лето - осень; июнь - октябрь'),
  ('visitkamchatka-tolstiy-mys-summer',   'лето - осень; июнь - октябрь'),
  ('visitkamchatka-sup-zavoiko',          'лето - осень; июнь - октябрь'),
  ('visitkamchatka-sup-nikolskaya',       'лето - осень; июнь - октябрь'),
  ('visitkamchatka-sup-pinachevskaya',    'лето - осень; июнь - октябрь');

UPDATE kamchatka_routes kr
   SET season = s.season,
       metadata = jsonb_set(COALESCE(kr.metadata, '{}'::jsonb), '{season}', to_jsonb(s.season)),
       updated_at = NOW()
  FROM _season_1605 s
 WHERE kr.slug = s.slug
   AND kr.merged_into_id IS NULL
   AND COALESCE(btrim(lower(kr.season)), '') IN ('', 'all', 'summer', 'winter', 'лето', 'зима')
   AND COALESCE(btrim(lower(kr.metadata->>'season')), '') IN ('', 'all', 'summer', 'winter', 'лето', 'зима');

CREATE TEMP TABLE _length_1605 (slug text, was numeric, km numeric, note text) ON COMMIT DROP;
INSERT INTO _length_1605 VALUES
  ('visitkamchatka-chernyi-zamok', 12.62, 12.5, 'в одну сторону'),
  ('visitkamchatka-tupikin',       4.43,  9,    NULL),
  ('visitkamchatka-ukp-tranzit',   NULL,  37,   'в одну сторону'),
  ('visitkamchatka-po-sledam-ber', NULL,  170,  NULL),
  ('visitkamchatka-ipuin',         NULL,  37,   NULL),
  ('visitkamchatka-poperech',      NULL,  39,   NULL),
  ('visitkamchatka-pihta',         NULL,  12,   'в обе стороны');

UPDATE kamchatka_routes kr
   SET distance_km = l.km,
       distance_note = l.note,
       updated_at = NOW()
  FROM _length_1605 l
 WHERE kr.slug = l.slug
   AND kr.merged_into_id IS NULL
   AND kr.distance_km IS NOT DISTINCT FROM l.was
   AND COALESCE(btrim(kr.distance_note), '') = '';

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.slug, s.season AS want, kr.slug AS found, kr.season AS have, kr.metadata->>'season' AS have_meta
      FROM _season_1605 s
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
     WHERE kr.season IS DISTINCT FROM s.season OR kr.metadata->>'season' IS DISTINCT FROM s.season
  LOOP
    RAISE WARNING '[1605] сезон %: в паспорте «%», в колонке «%», в metadata «%»', r.slug, r.want,
      CASE WHEN r.found IS NULL THEN 'маршрута нет' ELSE COALESCE(r.have, 'пусто') END, COALESCE(r.have_meta, 'пусто');
  END LOOP;
  FOR r IN
    SELECT l.slug, l.km, kr.slug AS found, kr.distance_km AS have
      FROM _length_1605 l
      LEFT JOIN kamchatka_routes kr ON kr.slug = l.slug AND kr.merged_into_id IS NULL
     WHERE kr.distance_km IS DISTINCT FROM l.km OR kr.distance_note IS DISTINCT FROM l.note
  LOOP
    RAISE WARNING '[1605] длина %: в паспорте % км, на карточке %', r.slug, r.km,
      CASE WHEN r.found IS NULL THEN 'маршрута нет' ELSE COALESCE(r.have::text, 'пусто') END;
  END LOOP;
END $$;

COMMIT;
