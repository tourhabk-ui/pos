-- 1660: чем едут и к чему относятся часы — по официальным паспортам маршрутов.
--
-- «Центральный–Таловские источники» показывал «12 км в одну сторону · 1 ч» и
-- стоял в фильтре «Треккинг». В паспорте строка «время» — «1-2 (снегоход)»:
-- импорт потерял слово в скобках, а на лыжах тот же путь занимает целый день.
-- Турист, который планирует выход по этой цифре, останется на маршруте ночью.
--
-- Часы. Четыре паспорта называют время только для снегохода, а способ — ещё и
-- лыжи или снегоступы. Число без оговорки снято; обе цифры остаются в описании
-- карточки («на снегоходе 1–2 часа, на лыжах — целый день»).
--
-- Способ. Там, где паспорт знает один способ и это не ходьба, он дописан к длине
-- («80 км в обе стороны, на машине») — как уже стоит у Малкинских источников и
-- мыса Маячного (1633, 1635). Пометку читают плитка, карточка, Кузьмич и MCP.
--
-- Занятие. «Треккинг» у этих маршрутов — умолчание импорта. Ставится только то,
-- что говорит строка «способ передвижения»; подходящего рода в каталоге нет
-- (обычная машина, лодка по озеру) — NULL, «не записано».
--
-- Источник — https://visitkamchatka.ru/upload/route_passports/<файл>, строки
-- «Протяженность», «Предполагаемое время», «Способ передвижения»:
-- talovsk_centre, aagskiye, green_lake_winter, lake_topolov_winter,
-- kozel_volcano_summer, teploe_lake_summer, bezymyanniy_summer, UKP_tranzit,
-- pescher_gor, bear_watching, kuril_lake, kuril_river, olga, po_sledam_ber,
-- nalychevo_tranzit. У «Радыгино — Центральный» — паспорт парка, прочитанный
-- для 1610: внедорожник, последние полтора километра пешком.
--
-- Не тронуты: «К дачным горячим источникам» и «Каньон Опасный» — паспорт даёт
-- одно время на все способы. Меняется только сверенное прежнее значение; повтор
-- ничего не меняет.

BEGIN;

CREATE TEMP TABLE _hours_1660 (slug text, was numeric) ON COMMIT DROP;
INSERT INTO _hours_1660 VALUES
  ('visitkamchatka-talovsk-centre',      1),
  ('visitkamchatka-aagskiye',            2.5),
  ('visitkamchatka-green-lake-winter',   1),
  ('visitkamchatka-lake-topolov-winter', 3);

UPDATE kamchatka_routes kr
   SET duration_hours = NULL, updated_at = NOW()
  FROM _hours_1660 h
 WHERE kr.slug = h.slug AND kr.merged_into_id IS NULL
   AND kr.duration_hours = h.was
   AND btrim(kr.distance_note) = 'в одну сторону';

CREATE TEMP TABLE _mode_1660 (slug text, km numeric, was text, note text) ON COMMIT DROP;
INSERT INTO _mode_1660 VALUES
  ('visitkamchatka-kozel-volcano-summer', 80,  '',               'в обе стороны, на машине'),
  ('visitkamchatka-teploe-lake-summer',   44,  '',               'в обе стороны, на машине'),
  ('visitkamchatka-bezymyanniy-summer',   15,  '',               'в обе стороны, на машине'),
  ('visitkamchatka-ukp-tranzit',          37,  'в одну сторону', 'в одну сторону, на машине'),
  ('visitkamchatka-pescher-gor',          10,  'в одну сторону', 'в одну сторону, на машине и пешком'),
  ('visitkamchatka-radyg-centre',         110, '',               'на внедорожнике'),
  ('visitkamchatka-bear-watching',        50,  '',               'на моторной лодке'),
  ('visitkamchatka-kuril-lake',           50,  '',               'на моторной лодке'),
  ('visitkamchatka-kuril-river',          8,   'в одну сторону', 'в одну сторону, на моторной лодке'),
  ('visitkamchatka-olga',                 45,  'в одну сторону', 'в одну сторону, по морю'),
  ('visitkamchatka-po-sledam-ber',        170, '',               'на снегоходе'),
  ('visitkamchatka-nalychevo-tranzit',    23,  '',               'на снегоходе');

UPDATE kamchatka_routes kr
   SET distance_note = m.note, updated_at = NOW()
  FROM _mode_1660 m
 WHERE kr.slug = m.slug AND kr.merged_into_id IS NULL
   AND kr.distance_km = m.km
   AND COALESCE(btrim(kr.distance_note), '') = m.was;

CREATE TEMP TABLE _activity_1660 (slug text, activity text) ON COMMIT DROP;
INSERT INTO _activity_1660 VALUES
  ('visitkamchatka-po-sledam-ber',        'snowmobile'),
  ('visitkamchatka-nalychevo-tranzit',    'snowmobile'),
  ('visitkamchatka-radyg-centre',         'jeep'),
  ('visitkamchatka-olga',                 'boat_trip'),
  ('visitkamchatka-bear-watching',        'bear_watching'),
  ('visitkamchatka-kuril-lake',           NULL),
  ('visitkamchatka-kuril-river',          NULL),
  ('visitkamchatka-kozel-volcano-summer', NULL),
  ('visitkamchatka-teploe-lake-summer',   NULL),
  ('visitkamchatka-bezymyanniy-summer',   NULL),
  ('visitkamchatka-ukp-tranzit',          NULL);

UPDATE kamchatka_routes kr
   SET activity_type = a.activity, updated_at = NOW()
  FROM _activity_1660 a
 WHERE kr.slug = a.slug AND kr.merged_into_id IS NULL
   AND kr.activity_type = 'trekking';

-- Что не легло — назвать, а не промолчать (§4.0).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT h.slug, 'часы ' || COALESCE(kr.duration_hours::text, 'строки нет') AS state
      FROM _hours_1660 h LEFT JOIN kamchatka_routes kr ON kr.slug = h.slug AND kr.merged_into_id IS NULL
     WHERE kr.id IS NULL OR kr.duration_hours IS NOT NULL
    UNION ALL
    SELECT m.slug, COALESCE(kr.distance_km::text || ' км, пометка «' || COALESCE(kr.distance_note, '') || '»', 'строки нет')
      FROM _mode_1660 m LEFT JOIN kamchatka_routes kr ON kr.slug = m.slug AND kr.merged_into_id IS NULL
     WHERE kr.id IS NULL OR kr.distance_note IS DISTINCT FROM m.note
  LOOP
    RAISE WARNING '1660: % не изменён — %', r.slug, r.state;
  END LOOP;
END $$;

COMMIT;
