-- 1643: Дранкинские источники — на своё место; маршруты с названиями-лозунгами
--       сведены, скрыты или названы по пути.
-- Created: 2026-12-30
--
-- ── Точка в 216 км от источников ──────────────────────────────────────────
--
-- Место «Дранкинские термальные источники» стояло в 56.9169 / 162.0553
-- (миграция 761). Собственное описание места называет другое: 45 км от Ивашки
-- и 86 км от Оссоры — от записанной точки до них 183 и 266 км. Новая точка —
-- 58.8621 / 161.7447 (Википедия, «Дранкинские источники»). Её подтверждает
-- независимая линия маршрута к источникам: она кончается в 0,3 км, а от её
-- конца до Ивашки 47 км, до Оссоры 87. Маршрут связан с местом как с точкой пути.
--
-- ── Названия, по которым не понять, куда путь ─────────────────────────────
--
-- Стандарт имени (решение владельца 20.08): имя называет объект или путь. У
-- этих карточек нет ни описания, ни туров, ни снимков, ни отзывов; куда ведёт
-- линия, прочитано по самой линии (сверка с местами каталога 30.12).
--
--   сведены — путь тот же, что у карточки, где о нём рассказано:
--     «Налычевское кольцо» — не кольцо, а южная половина паспортного пути
--     «Авачинский–Центральный» (отход не больше 0,33 км); «Путешествие на
--     Камчатку» и «Прорыв имени Меняйлова» кончаются на вершине Плоского
--     Толбачика; «Парящая долина» — линия Верхне-Семячикских источников;
--     «Путешествие к небесным озерам» — линия Голубых озёр с дорогой до
--     Елизова; «Мир медведей» — Паужетка — Курильское озеро; «До Мутновской
--     ГеоТЭС» — дорога к Мутновской ГеоЭС; «Лавовые пещеры вулкана Горелый» —
--     паспортный маршрут к ним; «Снежная долина» — 400 м в той же долине;
--   линия не о том: у «Мутновско-Гореловской группы» зимняя лежит в Снежной
--     долине (14 км от вулканов), летняя — у бухты Русской (15 км). Обе сведены
--     с маршрутом на Мутновский;
--   скрыты — цели у линии нет: «Камчатка» — отрезок гонки «Берингия», «Волшебный
--     мир зимы» — 17 км у Начик мимо всех мест каталога, «Здесь начинается Россия» — 3,4 км по
--     Елизову до памятника (у него своя карточка места), «Пеший тур по
--     Камчатке» — 463 км одной чертой, с заходом в море;
--   названы по пути — остальные восемь.
--
-- Записи не удаляются: адрес сведённой ведёт на главную, скрытую можно вернуть.
-- Переименование — только со старого имени: правку человека не перетирает.
-- Повтор ничего не меняет.

UPDATE places
   SET lat = 58.8621, lng = 161.7447, updated_at = NOW()
 WHERE id::text = 'ba171170-b1ba-4c2a-9d06-efcf6a8534cd'
   AND abs(lat - 56.9169) < 0.001 AND abs(lng - 162.0553) < 0.001;

INSERT INTO route_waypoints (route_id, place_id, position, link_kind, link_kind_at)
SELECT kr.id, pl.id, 0, 'waypoint', NOW()
  FROM kamchatka_routes kr, places pl
 WHERE kr.slug = 'drankinskie-termalnye-istochniki-marshrut' AND kr.merged_into_id IS NULL
   AND pl.id::text = 'ba171170-b1ba-4c2a-9d06-efcf6a8534cd' AND pl.merged_into_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM route_waypoints rw
                    WHERE rw.route_id::text = kr.id::text AND rw.place_id::text = pl.id::text);

CREATE TEMP TABLE _twins_1643 (twin text PRIMARY KEY, keep text NOT NULL) ON COMMIT DROP;
INSERT INTO _twins_1643 (twin, keep) VALUES
  ('nalychevskoe-koltso',                        'visitkamchatka-avachin-centre'),
  ('puteshestvie-na-kamchatku',                  'visitkamchatka-tolbachik'),
  ('proryv-imeni-menyajlova',                    'visitkamchatka-tolbachik'),
  ('paryashchaya-dolina-2',                      'verhne-semyachikskie-termalnye-istochniki-marshrut'),
  ('puteshestvie-k-nebesnym-ozeram',             'golubye-ozyora-marshrut'),
  ('mir-medvedej',                               'kurilskoe-ozero-marshrut'),
  ('do-mutnovskoj-geotes',                       'mutnovskaya-geoes-marshrut'),
  ('lavovye-peshchery-vulkana-gorelyj-marshrut', 'visitkamchatka-pescher-gor'),
  ('snezhnaya-dolina-2',                         'progulka-po-lesu-snezhnaya-dolina'),
  ('mutnovsko-gorelovskaya-gruppa-zimnij',       'vulkan-mutnovskiy-874283be'),
  ('kamchatka-riskni-pokorit-2',                 'vulkan-mutnovskiy-874283be');

CREATE TEMP TABLE _pairs_1643 ON COMMIT DROP AS
SELECT h.id AS twin_id, l.id AS keep_id
  FROM _twins_1643 v
  JOIN kamchatka_routes h ON h.slug = v.twin AND h.merged_into_id IS NULL
  JOIN kamchatka_routes l ON l.slug = v.keep AND l.merged_into_id IS NULL AND l.is_visible = TRUE;

UPDATE operator_tours t
   SET route_id = p.keep_id
  FROM _pairs_1643 p
 WHERE t.route_id::text = p.twin_id::text;

-- Три места держались за маршрут только через двойника: Парящая долина (0,5 км
-- от линии Верхне-Семячикских), Лавовые пещеры Горелого (цель паспортного
-- маршрута) и Снежная долина (0,6 км от петли по лесу). Связь переезжает.
INSERT INTO route_waypoints (route_id, place_id, position, link_kind, link_kind_at)
SELECT k.id, rw.place_id,
       (SELECT COALESCE(MAX(x.position), -1) + 1 FROM route_waypoints x WHERE x.route_id::text = k.id::text),
       'waypoint', NOW()
  FROM _pairs_1643 p
  JOIN kamchatka_routes k ON k.id::text = p.keep_id::text
  JOIN kamchatka_routes h ON h.id::text = p.twin_id::text
       AND h.slug IN ('paryashchaya-dolina-2', 'lavovye-peshchery-vulkana-gorelyj-marshrut', 'snezhnaya-dolina-2')
  JOIN route_waypoints rw ON rw.route_id::text = h.id::text AND rw.link_kind = 'waypoint'
 WHERE NOT EXISTS (SELECT 1 FROM route_waypoints y
                    WHERE y.route_id::text = k.id::text AND y.place_id::text = rw.place_id::text);

UPDATE kamchatka_routes h
   SET is_visible = FALSE,
       merged_into_id = p.keep_id::text,
       merged_at = NOW(),
       updated_at = NOW()
  FROM _pairs_1643 p
 WHERE h.id::text = p.twin_id::text;

-- Скрываются только пустые: появился текст или тур — карточка остаётся.
UPDATE kamchatka_routes kr
   SET is_visible = FALSE, updated_at = NOW()
 WHERE kr.slug IN ('kamchatka-marshrut', 'volshebnyj-mir-zimy',
                   'zdes-nachinaetsya-rossiya-marshrut', 'peshij-tur-po-kamchatke-marshrut')
   AND kr.merged_into_id IS NULL AND kr.is_visible = TRUE
   AND COALESCE(btrim(kr.description), '') = ''
   AND NOT EXISTS (SELECT 1 FROM operator_tours t WHERE t.route_id::text = kr.id::text);

CREATE TEMP TABLE _names_1643 (slug text PRIMARY KEY, was text NOT NULL, title text NOT NULL) ON COMMIT DROP;
INSERT INTO _names_1643 (slug, was, title) VALUES
  ('poka-dremlyut-vulkany-marshrut',                   'Пока дремлют вулканы',                             'Водопад Фобос — Толбачик — кратер Звезда'),
  ('puteshestvie-po-doline-velikanov',                 'Путешествие по Долине Великанов',                  'Гора Копыто — Долина Великанов (кольцо)'),
  ('dolina-velikanov-marshrut',                        'Долина великанов',                                 'Толбачик — озеро Державина'),
  ('tihookeanskoe-koltso',                             'Тихоокеанское кольцо',                             'Горелый — Войновские источники — водопад Спокойный'),
  ('sportivnyj-lyzhnyj-pohod',                         'Спортивный лыжный поход',                          'Паужетка — Паратунка (лыжный)'),
  ('zabeg-na-aagskie-chistinskie-istochniki-marshrut', 'Забег на Аагские (Чистинские) источники',          'Авачинский — Аагские нарзаны'),
  ('tri-mysa-i-sekretnyj-plyazh',                      'Три мыса и секретный пляж',                        'Мыс Ильи и Надежды — мыс Вертикальный'),
  ('puteshestvie-vokrug-okrestnostej-vulkana-bakening', 'Путешествие вокруг окрестностей Вулкана Бакенинг', 'Вокруг вулкана Бакенинг');

UPDATE kamchatka_routes kr
   SET title = n.title, updated_at = NOW()
  FROM _names_1643 n
 WHERE kr.slug = n.slug AND kr.title = n.was AND kr.merged_into_id IS NULL;

-- Исход называется вслух.
DO $$
DECLARE
  v_left text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM places
                  WHERE id::text = 'ba171170-b1ba-4c2a-9d06-efcf6a8534cd'
                    AND abs(lat - 58.8621) < 0.001 AND abs(lng - 161.7447) < 0.001) THEN
    RAISE WARNING '[1643] точка Дранкинских источников не поправлена: нет записи либо координата уже другая';
  END IF;
  SELECT string_agg(v.twin, ', ' ORDER BY v.twin) INTO v_left
    FROM _twins_1643 v
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes h JOIN kamchatka_routes l ON l.id::text = h.merged_into_id::text
      WHERE h.slug = v.twin AND h.is_visible = FALSE AND l.slug = v.keep);
  IF v_left IS NULL THEN
    RAISE NOTICE '[1643] все двойники сведены';
  ELSE
    RAISE WARNING '[1643] не сведены (нет записи либо главная скрыта или слита): %', v_left;
  END IF;
  SELECT string_agg(kr.slug, ', ' ORDER BY kr.slug) INTO v_left
    FROM kamchatka_routes kr
   WHERE kr.is_visible = TRUE
     AND kr.slug IN ('kamchatka-marshrut', 'volshebnyj-mir-zimy',
                     'zdes-nachinaetsya-rossiya-marshrut', 'peshij-tur-po-kamchatke-marshrut');
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1643] не скрыты (есть текст или тур): %', v_left;
  END IF;
  SELECT string_agg(n.slug, ', ' ORDER BY n.slug) INTO v_left
    FROM _names_1643 n
   WHERE NOT EXISTS (SELECT 1 FROM kamchatka_routes kr WHERE kr.slug = n.slug AND kr.title = n.title);
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1643] не переименованы (нет записи либо имя уже другое): %', v_left;
  END IF;
END $$;
