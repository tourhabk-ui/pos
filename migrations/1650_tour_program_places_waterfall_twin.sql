-- 1650: туры встают на карточки мест из своих программ; «Снежный барс» и «Спокойный» — один водопад
--
-- 1. Двойник. «Водопад Снежный барс» стоял в 19 км к западу от водопада и вёл туда по
--    компасу. Это тот же водопад: гид Андрей Запорожец в программе тура пишет «Снежный
--    барс (ранее — Спокойный)» на ручье Спокойном, маршрут каталога назван «Водопад
--    Спокойный (Снежный Барс)», снимки «Снежного барса» по слову владельца 01.10 лежат
--    на «Спокойном» (1128 оставила двойника «на отдельный разбор»). Остаётся карточка со
--    снимками, текстом и маршрутом, оба имени — в её названии; старый адрес отвечает
--    переадресацией. Порядок слияния — из 1648.
-- 2. Статья «Водопады Камчатки» считала их двумя водопадами: 14 — стало 13, две строки
--    таблицы — одна.
-- 3. Туры. 30.12 карточки мест сверены с программами всех 77 туров карты сайта: 40 мест
--    стояли без туров или без части туров, которые туда ездят, и часть из них говорила
--    «К самому этому месту туров на Ведаре пока нет». Правило записи — из 1578: программа
--    или описание тура говорит, что группа бывает в этом месте; облёт считается (так же,
--    как у Авачинской бухты в 1578). Не взяты остановки «на выбор», «по желанию», «за
--    доплату», «возможна замена» и места, которые только видно издали.
--
-- Идемпотентна: слияние — только живого двойника, связи — ON CONFLICT DO NOTHING.

BEGIN;

CREATE TEMP TABLE _twins_1650 ON COMMIT DROP AS
SELECT t.id::text AS twin_id, k.id::text AS keep_id,
       CAST('a532f015-d208-48d7-8a26-01345a0e1edc' AS uuid) AS keep,
       t.name AS twin_name, t.source_name AS twin_source
  FROM places t
  JOIN places k ON k.id::text = 'a532f015-d208-48d7-8a26-01345a0e1edc' AND k.merged_into_id IS NULL AND k.is_visible = TRUE
 WHERE t.slug = 'vodopad-snezhnyj-bars' AND t.merged_into_id IS NULL;

-- У маршрута уже есть связь с оставшимся местом: сильнее из двух остаётся точка пути.
UPDATE route_waypoints k
   SET link_kind = 'waypoint', link_kind_at = NOW()
  FROM _twins_1650 v
  JOIN route_waypoints t ON t.place_id::text = v.twin_id::text AND t.link_kind = 'waypoint'
 WHERE k.place_id::text = v.keep_id::text AND k.route_id::text = t.route_id::text
   AND k.link_kind IS DISTINCT FROM 'waypoint';

DELETE FROM route_waypoints t
 USING _twins_1650 v
 WHERE t.place_id::text = v.twin_id::text
   AND EXISTS (SELECT 1 FROM route_waypoints k
                WHERE k.place_id::text = v.keep_id::text AND k.route_id::text = t.route_id::text);

UPDATE route_waypoints t
   SET place_id = v.keep_id
  FROM _twins_1650 v
 WHERE t.place_id::text = v.twin_id::text;

UPDATE operator_tours o
   SET main_place_id = v.keep_id
  FROM _twins_1650 v
 WHERE o.main_place_id::text = v.twin_id::text;

INSERT INTO operator_tour_places (tour_id, place_id, reason)
SELECT tp.tour_id, v.keep_id, tp.reason
  FROM _twins_1650 v
  JOIN operator_tour_places tp ON tp.place_id::text = v.twin_id::text
ON CONFLICT (tour_id, place_id) DO NOTHING;

DELETE FROM operator_tour_places tp USING _twins_1650 v WHERE tp.place_id::text = v.twin_id::text;

INSERT INTO place_aliases (place_id, alias, source_name)
SELECT v.keep_id, v.twin_name, v.twin_source FROM _twins_1650 v
ON CONFLICT DO NOTHING;

UPDATE places p
   SET is_visible = FALSE, merged_into_id = v.keep, merged_at = NOW(), updated_at = NOW()
  FROM _twins_1650 v
 WHERE p.id::text = v.twin_id::text;

INSERT INTO place_aliases (place_id, alias, source_name)
SELECT p.id::text, p.name, p.source_name
  FROM places p
 WHERE p.slug = 'vodopad-spokojnyj' AND p.name = 'Водопад Спокойный' AND p.merged_into_id IS NULL
ON CONFLICT DO NOTHING;

UPDATE places
   SET name = 'Водопад Спокойный (Снежный барс)', updated_at = NOW()
 WHERE slug = 'vodopad-spokojnyj' AND name = 'Водопад Спокойный' AND merged_into_id IS NULL;

UPDATE articles
   SET body = replace(replace(replace(replace(replace(replace(body,
         '«Водопады Камчатки» — 14 мест', '«Водопады Камчатки» — 13 мест'),
         'В подборке Ведара 14 водопадов', 'В подборке Ведара 13 водопадов'),
         'Снежный барс, Спокойный, Тахколоч', 'Снежный барс (Спокойный), Тахколоч'),
         'Тахколоч (48 км), Спокойный и водопад', 'Тахколоч (48 км), Снежный барс и водопад'),
         '| [Спокойный](https://vedarai.ru/places/vodopad-spokojnyj)', '| [Снежный барс (Спокойный)](https://vedarai.ru/places/vodopad-spokojnyj)'),
         E'| [Снежный барс](https://vedarai.ru/places/vodopad-snezhnyj-bars) | 64 км, к юго-западу [2] | — |\n', ''),
       updated_at = NOW()
 WHERE slug = 'vodopady'
   AND (body LIKE '%vodopad-snezhnyj-bars%' OR body LIKE '%Ведара 14 водопадов%');

CREATE TEMP TABLE _links_1650 (tour_slug text NOT NULL, place_slug text NOT NULL, reason text NOT NULL,
                               PRIMARY KEY (tour_slug, place_slug)) ON COMMIT DROP;
INSERT INTO _links_1650 (tour_slug, place_slug, reason) VALUES
  -- Халактырский пляж
  ('lagexp-kamchatka-na-maksimum-letnij-marshrut', 'halaktyrskij-plyazh', 'день 2: Халактырский пляж'),
  ('lagexp-kamchatka-na-maksimum-zimnij-marshrut', 'halaktyrskij-plyazh', 'день 2: Халактырский пляж'),
  ('lagexp-novogodnie-vulkany-kamchatki-laguna-4', 'halaktyrskij-plyazh', 'день 2: Халактырский пляж'),
  ('lagexp-novogodnie-vulkany-kamchatki-sanatorij-zhemchuzhina-kamchatki', 'halaktyrskij-plyazh', 'день 2: Халактырский пляж'),
  ('lagexp-vulkany-kamchatki-4-dnya-novogodnie-prazdniki', 'halaktyrskij-plyazh', 'день 2: Халактырский пляж'),
  ('lagexp-vulkany-kamchatki-4-dnya', 'halaktyrskij-plyazh', 'день 2: Халактырский пляж'),
  ('lagexp-vulkany-kamchatki-5-dnej', 'halaktyrskij-plyazh', 'день 2: Халактырский пляж'),
  ('lagexp-siti-tur-tuda-gde-vstaet-solntse', 'halaktyrskij-plyazh', 'программа: Халактырский пляж, пикник на пляже'),
  ('lagexp-mys-mayachnyj-khalaktyrskij-plyazh', 'halaktyrskij-plyazh', 'название тура; программа: прогулка по пляжу'),
  ('mys-mayachnyj-i-halaktyrskij-plyazh', 'halaktyrskij-plyazh', 'название тура; программа: прогулка по чёрному песку'),
  ('zaporozhets-verblyud-plyazh', 'halaktyrskij-plyazh', 'программа: переезд на пляж и прогулка'),
  -- Вилючинский перевал
  ('lagexp-kamchatka-letnij-ekspress', 'vilyuchinskij-pereval', 'день 3: подъём на перевал'),
  ('lagexp-kamchatka-na-maksimum-letnij-marshrut', 'vilyuchinskij-pereval', 'день 3: подъём на перевал'),
  ('lagexp-novogodnie-vulkany-kamchatki-laguna-4', 'vilyuchinskij-pereval', 'день 3: к вулканам на перевал'),
  ('lagexp-novogodnie-vulkany-kamchatki-sanatorij-zhemchuzhina-kamchatki', 'vilyuchinskij-pereval', 'день 3: к вулканам на перевал'),
  ('lagexp-vulkany-kamchatki-4-dnya-novogodnie-prazdniki', 'vilyuchinskij-pereval', 'программа: подъём на перевал'),
  ('lagexp-vulkany-kamchatki-4-dnya', 'vilyuchinskij-pereval', 'программа: подъём на перевал'),
  ('lagexp-vulkany-kamchatki-5-dnej', 'vilyuchinskij-pereval', 'программа: подъём на перевал'),
  ('mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy', 'vilyuchinskij-pereval', 'программа: посадка на перевале'),
  ('mestechko-vulkan-gorelyy', 'vilyuchinskij-pereval', 'описание: подъём на перевал с остановками на смотровых'),
  ('zaporozhets-dachnye-spokoynyy', 'vilyuchinskij-pereval', 'программа: обзорная площадка перевала'),
  ('zaporozhets-kanyon-opasnyy-dachnye', 'vilyuchinskij-pereval', 'программа: остановка на перевале'),
  ('zaporozhets-vulkan-gorelyy', 'vilyuchinskij-pereval', 'программа: остановка на перевале'),
  -- Авачинский перевал
  ('zaporozhets-verblyud-plyazh', 'avachinskij-pereval', 'программа: выезд к перевалу'),
  ('zaporozhets-avacha-voskhozhdenie', 'avachinskij-pereval', 'программа: выезд к перевалу'),
  ('volcanoesland-treking-karymskiy-malyy-semyachik-nalychevo', 'avachinskij-pereval', 'день 10: переход через перевал'),
  -- Экструзия Верблюд
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'ekstruziya-verblyud', 'день 7: гора Верблюд'),
  ('volcanoesland-splav-bystraya-gorelyy-avachinskiy', 'ekstruziya-verblyud', 'день 6: прогулка на гору Верблюд'),
  -- Вулкан Горелый
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'vulkan-gorelyj', 'день 5: вулкан Горелый'),
  ('volcanoesland-splav-bystraya-gorelyy-avachinskiy', 'vulkan-gorelyj', 'день 5: вулкан Горелый'),
  ('lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya', 'vulkan-gorelyj', 'название тура: облёт вулкана'),
  ('mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy', 'vulkan-gorelyj', 'программа: облёт вулкана'),
  -- Вулкан Авачинский
  ('lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki', 'vulkan-avachinskij', 'название тура: облёт вулкана'),
  ('mestechko-oblet-koryakskiy-avachinskiy', 'vulkan-avachinskij', 'программа: облёт вулкана'),
  -- Корякская сопка
  ('mestechko-oblet-koryakskiy-avachinskiy', 'koryakskaya-sopka', 'программа: облёт вулкана'),
  -- Вулкан Вилючинский
  ('lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya', 'vulkan-vilyuchinskij', 'программа: облёт вулкана'),
  ('mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy', 'vulkan-vilyuchinskij', 'программа: облёт вулкана'),
  -- Вулкан Мутновский
  ('lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya', 'vulkan-mutnovskij', 'название тура: облёт вулкана'),
  ('mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy', 'vulkan-mutnovskij', 'программа: облёт вулкана'),
  -- Каньон Опасный
  ('zaporozhets-kanyon-opasnyy-dachnye', 'kanon-opasnyj', 'название тура; программа: каньон и водопад'),
  -- Водопад Опасный: 80-метровый водопад реки Вулканной в каньоне
  ('zaporozhets-kanyon-opasnyy-dachnye', 'vodopad-opasnyj-mutnovskij', 'программа: водопад реки Вулканной со смотровой площадки'),
  ('lagexp-kanon-opasnyj', 'vodopad-opasnyj-mutnovskij', 'описание: 80-метровый водопад реки Вулканной'),
  -- Водопад Спокойный (Снежный барс)
  ('zaporozhets-dachnye-spokoynyy', 'vodopad-spokojnyj', 'название тура; программа: водопад на ручье Спокойном'),
  ('mestechko-dachnye-istochniki', 'vodopad-spokojnyj', 'программа: водопад Спокойный'),
  -- Лавовые пещеры вулкана Горелый
  ('zaporozhets-vulkan-gorelyy', 'lavovye-peshchery-vulkana-gorelyj', 'программа: лавовые пещеры кальдеры'),
  ('mestechko-vulkan-gorelyy', 'lavovye-peshchery-vulkana-gorelyj', 'описание: лавовые пещеры на обратном пути'),
  -- Долина гейзеров
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'dolina-gejzerov', 'день 3: Долина гейзеров'),
  -- Карымская сопка
  ('volcanoesland-treking-karymskiy-malyy-semyachik-nalychevo', 'vulkan-karymskaya-sopka', 'дни 3–5: лагерь у подножия Карымского'),
  ('volcanoesland-dolina-geyzerov-kaldera-uzon', 'vulkan-karymskaya-sopka', 'программа: облёт вулкана'),
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'vulkan-karymskaya-sopka', 'день 3: осмотр вулкана с вертолёта'),
  -- Кальдера Академии Наук
  ('volcanoesland-treking-karymskiy-malyy-semyachik-nalychevo', 'vulkan-akademii-nauk', 'дни 5–6: Карымское озеро и источники Академии Наук'),
  -- Налычевская долина
  ('mestechko-dolina-geyzerov', 'nalychevskaya-dolina', 'программа: Налычевская долина'),
  ('mestechko-oblet-koryakskiy-avachinskiy', 'nalychevskaya-dolina', 'программа: посадка в долине'),
  ('volcanoesland-dolina-geyzerov-kaldera-uzon', 'nalychevskaya-dolina', 'программа: стоянка в долине'),
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'nalychevskaya-dolina', 'день 3: перелёт в долину'),
  ('volcanoesland-treking-karymskiy-malyy-semyachik-nalychevo', 'nalychevskaya-dolina', 'дни 7–8: турбаза Налычево'),
  -- Налычевские термальные источники
  ('mestechko-dolina-geyzerov', 'nalychevskie-termalnye-istochniki', 'программа: купание в источниках'),
  ('mestechko-oblet-koryakskiy-avachinskiy', 'nalychevskie-termalnye-istochniki', 'название тура; программа: купание в источниках'),
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'nalychevskie-termalnye-istochniki', 'день 3: отдых в горячих источниках долины'),
  -- Горячереченские источники
  ('volcanoesland-treking-karymskiy-malyy-semyachik-nalychevo', 'goryacherechenskie-termalnye-istochniki', 'день 7: отдых на источниках'),
  -- Ходуткинские горячие источники
  ('lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya', 'hodutkinskie-goryachie-istochniki', 'название тура; программа: посадка на источниках'),
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'hodutkinskie-goryachie-istochniki', 'день 4: перелёт на источники, отдых'),
  -- Вулкан Ксудач
  ('mestechko-kurilskoe-ozero', 'vulkan-ksudach', 'программа: посадка в кальдере'),
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'vulkan-ksudach', 'день 4: перелёт в кальдеру и осмотр'),
  -- Бухта Русская
  ('lagexp-kamchatka-na-maksimum-letnij-marshrut', 'buhta-russkaya', 'день 5: морская прогулка до бухты'),
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'buhta-russkaya', 'день 2: морская прогулка в бухту'),
  -- Мыс Кекурный
  ('mestechko-buhta-russkaya', 'mys-kekurnyj', 'описание: лежбище сивучей у мыса'),
  ('zaporozhets-bukhta-russkaya', 'mys-kekurnyj', 'программа: крайняя точка маршрута'),
  ('lagexp-kamchatka-na-maksimum-letnij-marshrut', 'mys-kekurnyj', 'день 5: дальняя точка прогулки'),
  -- Остров Старичков: подходят на судне
  ('lagexp-kamchatka-letnij-ekspress', 'ostrov-starichkov', 'день 2: морская прогулка до острова'),
  ('lagexp-kamchatka-na-maksimum-letnij-marshrut', 'ostrov-starichkov', 'день 5: морская прогулка мимо острова'),
  ('mestechko-buhta-russkaya', 'ostrov-starichkov', 'описание: проход мимо острова'),
  ('zaporozhets-bukhta-russkaya', 'ostrov-starichkov', 'программа: проход мимо острова'),
  -- Мыс Маячный
  ('lagexp-mys-mayachnyj-khalaktyrskij-plyazh', 'mys-mayachnyj', 'название тура; описание: смотровая на мысе'),
  ('mys-mayachnyj-i-halaktyrskij-plyazh', 'mys-mayachnyj', 'название тура; программа: мыс и маяк'),
  -- Зеленовские озерки
  ('lagexp-kamchatka-termalnyj-marshrut', 'zelenovskie-ozerki', 'день 3: Зеленовские озерки'),
  ('zaporozhets-vachkazhets-ozerki', 'zelenovskie-ozerki', 'программа: термальный комплекс на обратном пути'),
  -- Малкинские горячие источники
  ('lagexp-kamchatka-termalnyj-marshrut', 'malkinskie-goryachie-istochniki', 'день 2: Малкинские источники'),
  ('splav-bystraya', 'malkinskie-goryachie-istochniki', 'программа: купание в источниках'),
  -- Озеро Толмачёва
  ('lagexp-kamchatka-letnij-ekspress', 'ozero-tolmacheva-i-ozero-maar', 'день 5: озеро Толмачёва и Медвежья чаша'),
  ('lagexp-kamchatka-na-maksimum-letnij-marshrut', 'ozero-tolmacheva-i-ozero-maar', 'день 6: озеро Толмачёва и Медвежья чаша'),
  -- 300-летняя берёза
  ('zaporozhets-tolmachevo', '300-letnyaya-beryoza', 'программа: остановка у берёзы'),
  -- Апачинские источники
  ('zaporozhets-tolmachevo', 'apachinskij-termalnye-istochniki', 'программа: купание в источниках'),
  -- Озеро Тахколоч
  ('mestechko-vachkazhets', 'ozero-tahkoloch', 'описание: привал на берегу озера'),
  ('zaporozhets-vachkazhets-ozerki', 'ozero-tahkoloch', 'программа: пешком до озера'),
  -- Северный прорыв
  ('volcanoesland-ploskiy-tolbachik', 'severnyj-proryv', 'день 2: Северный прорыв'),
  ('volcanoesland-treking-vokrug-ploskogo-tolbachika', 'severnyj-proryv', 'день 5: Северный прорыв'),
  ('volcanoesland-treking-podnozhie-klyuchevskoy', 'severnyj-proryv', 'день 3: Северный прорыв'),
  ('zaporozhets-tolbachik-4-dnya', 'severnyj-proryv', 'программа: подъём на конус Северного прорыва'),
  -- Вулкан Безымянный
  ('volcanoesland-treking-podnozhie-klyuchevskoy', 'bezymyannyj', 'день 8: подъём на борт Безымянного'),
  -- Камень Амбон
  ('volcanoesland-treking-podnozhie-klyuchevskoy', 'kamen-ambon', 'день 9: выход к камню'),
  -- Скала Поленница
  ('volcanoesland-treking-podnozhie-klyuchevskoy', 'skala-polennitsa', 'день 7: по пути к базе Плотина'),
  ('volcanoesland-treking-vokrug-ploskogo-tolbachika', 'skala-polennitsa', 'день 9: по пути к базе Плотина'),
  -- Каньон реки Студёной
  ('volcanoesland-treking-vokrug-ploskogo-tolbachika', 'kanon-reki-studenoj', 'день 10: осмотр каньона'),
  -- Кутхины баты
  ('volcanoesland-avtotur-kurilskoe-ozero', 'kuthiny-baty', 'день 3: экскурсия к Кутхиным батам'),
  ('zaporozhets-kurilskoe-ozero-3-dnya', 'kuthiny-baty', 'день 2: Кутхины Баты'),
  ('zaporozhets-kurilskoe-ozero-4-dnya', 'kuthiny-baty', 'день 2: Кутхины Баты'),
  -- Каменный городок
  ('zaporozhets-kurilskoe-ozero-4-dnya', 'kamennyj-gorodok', 'день 3: Каменный городок'),
  -- Паужетские источники
  ('volcanoesland-avtotur-kurilskoe-ozero', 'pauzhetskie-termalnye-istochniki', 'день 5: отдых в термальных источниках'),
  ('zaporozhets-kurilskoe-ozero-4-dnya', 'pauzhetskie-termalnye-istochniki', 'день 3: фумарольные поля и горячая река у Паужетки'),
  -- Кальдера, в которой лежит Курильское озеро
  ('zaporozhets-kurilskoe-ozero-3-dnya', 'kaldera-kurilskoe-ozero', 'день 2: Курильское озеро'),
  ('zaporozhets-kurilskoe-ozero-4-dnya', 'kaldera-kurilskoe-ozero', 'день 2: Курильское озеро'),
  ('volcanoesland-avtotur-kurilskoe-ozero', 'kaldera-kurilskoe-ozero', 'дни 3–5: Курильское озеро'),
  ('mestechko-kurilskoe-ozero', 'kaldera-kurilskoe-ozero', 'название тура: Курильское озеро'),
  ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'kaldera-kurilskoe-ozero', 'день 4: Курильское озеро');

INSERT INTO operator_tour_places (tour_id, place_id, reason)
SELECT t.id, p.id, w.reason
  FROM _links_1650 w
  JOIN operator_tours t ON t.slug = w.tour_slug AND t.deleted_at IS NULL
  JOIN places p ON p.slug = w.place_slug AND p.is_visible = TRUE AND p.merged_into_id IS NULL
ON CONFLICT (tour_id, place_id) DO NOTHING;

DO $$
DECLARE
  v_n int;
  v_lost text;
BEGIN
  SELECT COUNT(tp.tour_id), string_agg(w.tour_slug || ' -> ' || w.place_slug, ', ') FILTER (WHERE tp.tour_id IS NULL)
    INTO v_n, v_lost
    FROM _links_1650 w
    LEFT JOIN operator_tours t ON t.slug = w.tour_slug AND t.deleted_at IS NULL
    LEFT JOIN places p ON p.slug = w.place_slug AND p.is_visible = TRUE AND p.merged_into_id IS NULL
    LEFT JOIN operator_tour_places tp ON tp.tour_id::text = t.id::text AND tp.place_id::text = p.id::text;
  IF v_lost IS NOT NULL THEN
    RAISE WARNING '[1650] связано % из 105; тур или место не найдены: %', v_n, v_lost;
  ELSE
    RAISE NOTICE '[1650] связано % из 105', v_n;
  END IF;
END $$;

COMMIT;
