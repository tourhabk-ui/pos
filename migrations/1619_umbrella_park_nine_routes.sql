-- 1619: настоящий парк у девяти маршрутов вместо «Вулканов Камчатки» и три
-- расхождения с паспортами, найденные при той же сверке.
--
-- Слово владельца 29.12: «да» — на вопрос «исправить на сайте парк у девяти
-- маршрутов, район у двух толбачинских, подъём у озера Зелёного и длину у
-- Каньона Сноубордистов: да или нет?».
--
-- Парк. «Вулканы Камчатки» — имя краевого учреждения, которое утверждает
-- паспорта; сам парк назван в паспорте строкой «по территории Природного парка
-- „…“». Семь прочитаны: № 9, 10, 11 — «Налычево», № 24 — «Вилючинский», № 7 —
-- «Южно-Камчатский», № 30, 32 — «Ключевской». Димшиканский кордон и Каньон
-- сноубордистов — «Быстринский» по списку утверждённых маршрутов парка (1468);
-- летние паспорта ведут оба от Эссо (прогон Actions 52422474068), зимние сайт
-- парка не отдаёт (500). Перепись 29.12: таких маршрутов девять, других нет.
-- Цена имени: по нему карточка выбирает слова о разрешении, а «Ключевской» и
-- «Южно-Камчатский» ушли в национальный парк со своим порядком (FEDERALIZED_PARKS).
--
-- Район. `zone` — адрес тревоги. Сам Толбачик — northern (1294), а два маршрута
-- по нему стояли avachinsky: на них ложились петропавловские предупреждения.
--
-- Подъём у озера Зелёного. 560 м — высота перевала (п. 2.2 и 4.3 паспорта № 24);
-- набора паспорт не называет, поэтому поле пустеет, а перевал остаётся в опасностях.
--
-- Длина Каньона Сноубордистов. 9 км — путь до домика, а подъём 1100 м — до
-- вершины горы Левой (с 500 до 1600 м, п. 4.3). До вершины — 12 км (п. 1.5).
--
-- Каждая правка — только поверх сверенного прежнего значения: записанное
-- человеком остаётся и называется вслух. Повтор ничего не меняет.

BEGIN;

CREATE TEMP TABLE _park_1619 (slug text, park text) ON COMMIT DROP;
INSERT INTO _park_1619 VALUES
  ('visitkamchatka-5-stroyka',              'Природный парк «Налычево»'),
  ('visitkamchatka-aagskiye',               'Природный парк «Налычево»'),
  ('visitkamchatka-talovsk-centre',         'Природный парк «Налычево»'),
  ('visitkamchatka-green-lake-winter',      'Природный парк «Вилючинский»'),
  ('visitkamchatka-k-dachnym',              'Природный парк «Южно-Камчатский»'),
  ('visitkamchatka-tolbachik-around',       'Природный парк «Ключевской»'),
  ('visitkamchatka-po-sledam-izverzheniy',  'Природный парк «Ключевской»'),
  ('dimshikanskij-kordon-marshrut',         'Природный парк «Быстринский»'),
  ('kanon-snoubordistov-marshrut',          'Природный парк «Быстринский»');

UPDATE kamchatka_routes kr
   SET park_name = p.park, updated_at = NOW()
  FROM _park_1619 p
 WHERE kr.slug = p.slug AND kr.merged_into_id IS NULL
   AND btrim(kr.park_name) = 'Природный парк «Вулканы Камчатки»';

UPDATE kamchatka_routes
   SET zone = 'northern', updated_at = NOW()
 WHERE slug IN ('visitkamchatka-tolbachik-around', 'visitkamchatka-po-sledam-izverzheniy')
   AND merged_into_id IS NULL
   AND zone = 'avachinsky';

UPDATE kamchatka_routes
   SET elevation_gain_m = NULL, updated_at = NOW()
 WHERE slug = 'visitkamchatka-green-lake-winter' AND merged_into_id IS NULL
   AND elevation_gain_m = 560;

UPDATE kamchatka_routes
   SET distance_km = 12, distance_note = 'в одну сторону, до вершины горы Левой', updated_at = NOW()
 WHERE slug = 'kanon-snoubordistov-marshrut' AND merged_into_id IS NULL
   AND distance_km = 9.03
   AND COALESCE(btrim(distance_note), '') = '';

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.slug, p.park, kr.id, kr.park_name, kr.zone, kr.elevation_gain_m AS gain,
           kr.distance_km AS km, kr.distance_note AS note
      FROM _park_1619 p
      LEFT JOIN kamchatka_routes kr ON kr.slug = p.slug AND kr.merged_into_id IS NULL
  LOOP
    IF r.id IS NULL THEN RAISE WARNING '[1619] маршрута % нет', r.slug; CONTINUE; END IF;
    IF r.park_name IS DISTINCT FROM r.park THEN
      RAISE WARNING '[1619] %: парк записан иначе — «%», не тронут', r.slug, r.park_name;
    END IF;
    RAISE NOTICE '[1619] %: парк %, район %, набор %, длина % км (%)',
      r.slug, r.park_name, r.zone, r.gain, r.km, r.note;
  END LOOP;
END $$;

COMMIT;
