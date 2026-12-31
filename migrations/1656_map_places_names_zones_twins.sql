-- 1656: места карты — два двойника, имена, роды, районы и пять описаний (#4918, #4919)
--
-- 1. Двойники. Порядок слияния — из 1648 и 1650: связи и туры едут на оставшуюся
--    карточку, имя становится псевдонимом, старый адрес отвечает переадресацией.
--    • «Малые Киреунские» → «Нижнекиреунские источники». Оба текста с источниками (1484 —
--      Википедия, 1645 — «Топкам») называют их одним именем: Нижне-Киреунские, они же
--      Малый Ключ. Верхняя группа, по «Топкаму», в 20 км выше по течению: от оставшейся
--      точки до неё 17 км по прямой, от снятой — 8. Факты «Топкама» дописаны.
--    • «Водопад, горный массив Вачкажец» → «Водопад Тахколоч». Тексты обеих карточек — о
--      водопаде на реке Тахколоч, а координату первой 749 взяла «с точностью до долины».
-- 2. Не слиты: в черновике задачи они стояли двойниками, но это разные места.
--    • Краеведческие и Таловские источники: паспорт маршрута (1610) проходит Краеведческие на
--      седьмом километре, Таловские — на двенадцатом. 1645 положила на Таловские текст о
--      Краеведческих (у «Топкама» они на одной странице) — здесь текст по паспорту и парку.
--    • Мыс Маячный и маяк на нём — решение 976. Два музея в одном доме, озеро и кальдера
--      вокруг него, каньон Студёной и водопады в нём — разные объекты.
-- 3. Скрыты: нет текста и источника, а имя или точка неверны (правило 947, 948). Вернуть —
--    is_visible = TRUE.
--    • «Водопад у Мутновского (вид 1)» — стоит в 23 км от Мутновского, что это за водопад,
--      неизвестно;
--    • «Ительменская деревня — этнотуризм» — точка 52.65, 157.8 круглая, деревни там не нашли.
-- 4. Имена: грамматика, служебные пометки, безликие имена. Адреса страниц прежние.
-- 5. Роды: два перевала стояли горами, мост — скалой, скульптура — смотровой.
-- 6. Районы. Кроноцкий, Крашенинникова и Нижне-Чажминские — в Кроноцком заповеднике и у него,
--    вулкан Академии Наук — рядом с Карымским: восточная зона, как у соседей и как адресует
--    сводки приём (seismic-parser: кроноцкий, крашенинникова, карымский → eastern). С
--    «avachinsky» на них ложились елизовские сводки. Лавовая падь — у Авачинского.
-- 7. Описания — только в пустое, своими словами, источники в facts_given (как 1645, 1648).
--
-- Каждая правка проверяет прежнее значение: повтор и выправленное руками не трогаются.

BEGIN;

CREATE TEMP TABLE _twins_1656 ON COMMIT DROP AS
SELECT t.id::text AS twin_id, k.id::text AS keep_id, v.keep, t.name AS twin_name, t.source_name AS twin_source
  FROM (VALUES
    ('malye-kireunskie-istochniki',       CAST('665b0ff6-b1e0-45c8-ac6d-f62045e1f9c7' AS uuid)),  -- Нижнекиреунские источники
    ('vodopad-gornyj-massiv-vachkazhets', CAST('6967fa4e-3c56-414c-9b60-a077b663e481' AS uuid))   -- Водопад Тахколоч
  ) AS v(twin, keep)
  JOIN places t ON t.slug = v.twin AND t.merged_into_id IS NULL
  JOIN places k ON k.id::text = v.keep::text AND k.merged_into_id IS NULL AND k.is_visible = TRUE;

-- У маршрута уже есть связь с оставшимся местом: сильнее из двух остаётся точка пути.
UPDATE route_waypoints k
   SET link_kind = 'waypoint', link_kind_at = NOW()
  FROM _twins_1656 v
  JOIN route_waypoints t ON t.place_id::text = v.twin_id::text AND t.link_kind = 'waypoint'
 WHERE k.place_id::text = v.keep_id::text AND k.route_id::text = t.route_id::text
   AND k.link_kind IS DISTINCT FROM 'waypoint';

DELETE FROM route_waypoints t
 USING _twins_1656 v
 WHERE t.place_id::text = v.twin_id::text
   AND EXISTS (SELECT 1 FROM route_waypoints k
                WHERE k.place_id::text = v.keep_id::text AND k.route_id::text = t.route_id::text);

UPDATE route_waypoints t
   SET place_id = v.keep_id
  FROM _twins_1656 v
 WHERE t.place_id::text = v.twin_id::text;

UPDATE operator_tours o
   SET main_place_id = v.keep_id
  FROM _twins_1656 v
 WHERE o.main_place_id::text = v.twin_id::text;

INSERT INTO operator_tour_places (tour_id, place_id, reason)
SELECT tp.tour_id, v.keep_id, tp.reason
  FROM _twins_1656 v
  JOIN operator_tour_places tp ON tp.place_id::text = v.twin_id::text
ON CONFLICT (tour_id, place_id) DO NOTHING;

DELETE FROM operator_tour_places tp USING _twins_1656 v WHERE tp.place_id::text = v.twin_id::text;

INSERT INTO place_aliases (place_id, alias, source_name)
SELECT v.keep_id, v.twin_name, v.twin_source FROM _twins_1656 v
ON CONFLICT DO NOTHING;

UPDATE places p
   SET is_visible = FALSE, merged_into_id = v.keep, merged_at = NOW(), updated_at = NOW()
  FROM _twins_1656 v
 WHERE p.id::text = v.twin_id::text;

UPDATE places
   SET is_visible = FALSE, updated_at = NOW()
 WHERE is_visible = TRUE AND merged_into_id IS NULL
   AND char_length(COALESCE(btrim(description), '')) < 40
   AND ((slug = 'vodopad-u-mutnovskogo-vid-1' AND name = 'Водопад у Мутновского (вид 1)')
     OR (slug = 'itelmenskaya-derevnya-etnoturizm' AND lat = 52.65 AND lng = 157.8));

CREATE TEMP TABLE _names_1656 (slug text PRIMARY KEY, was text NOT NULL, now text NOT NULL) ON COMMIT DROP;
INSERT INTO _names_1656 (slug, was, now) VALUES
  ('apachinskij-termalnye-istochniki', 'Апачинский термальные источники', 'Апачинские термальные источники'),
  ('timonovskie', 'Тимоновские', 'Тимоновские источники'),
  ('nizhne-vilyuchinskie', 'Нижне-Вилючинские', 'Нижне-Вилючинские источники'),
  ('nizhne-paratunskie', 'Нижне-Паратунские', 'Нижне-Паратунские источники'),
  ('ganalskie-vostryaki', 'Ганальские востряки', 'Ганальские Востряки'),
  ('smotrovaya-na-mutnovskij-vulkan-tochka-a', 'Смотровая на Мутновский вулкан (точка А)', 'Смотровая на Мутновский вулкан'),
  ('kanon-reki-studenoj', 'Каньон реки Студеной', 'Каньон реки Студёной'),
  ('vodopady-kanona-studyonyj', 'Водопады каньона Студёный', 'Водопады каньона реки Студёной'),
  ('kraevedcheskij-muzej', 'Краеведческий музей', 'Краеведческий музей в Соболеве'),
  ('fumarola', 'Фумарола', 'Фумарола вулкана Мутновский'),
  ('fumarola-vulkana-dzendzur', 'Фумарола вулкана Дзендзур', 'Фумарола вулкана Дзензур'),
  ('reka-kamchatka-rybalka', 'Река Камчатка — рыбалка', 'Река Камчатка');

INSERT INTO place_aliases (place_id, alias, source_name)
SELECT p.id::text, n.was, p.source_name
  FROM _names_1656 n
  JOIN places p ON p.slug = n.slug AND p.name = n.was AND p.merged_into_id IS NULL
 WHERE LOWER(n.was) <> LOWER(n.now)
   -- Родовые слова псевдонимом не становятся: ими нашлось бы любое такое место.
   AND n.was NOT IN ('Фумарола', 'Краеведческий музей')
ON CONFLICT DO NOTHING;

UPDATE places p
   SET name = n.now, updated_at = NOW()
  FROM _names_1656 n
 WHERE p.slug = n.slug AND p.name = n.was AND p.merged_into_id IS NULL;

UPDATE places p
   SET location_type = v.now, updated_at = NOW()
  FROM (VALUES
    ('vilyuchinskij-pereval', 'mountain', 'pass'),
    ('avachinskij-pereval', 'mountain', 'pass'),
    ('yaponskij-most', 'rock', 'historical'),
    ('kamchatskij-medved-zdes-nachinaetsya-rossiya', 'viewpoint', 'monument')
  ) AS v(slug, was, now)
 WHERE p.slug = v.slug AND p.location_type = v.was AND p.merged_into_id IS NULL;

UPDATE places p
   SET zone = v.now, updated_at = NOW()
  FROM (VALUES
    ('vulkan-kronotskij-kronotskaya-sopka', 'avachinsky', 'eastern'),
    ('vulkan-krashennikova', 'avachinsky', 'eastern'),
    ('nizhne-chazhminskie-termalnye-istochniki', 'avachinsky', 'eastern'),
    ('vulkan-akademii-nauk', 'avachinsky', 'eastern'),
    ('lavovaya-pad', NULL, 'avachinsky')
  ) AS v(slug, was, now)
 WHERE p.slug = v.slug AND p.zone IS NOT DISTINCT FROM v.was AND p.merged_into_id IS NULL;

-- replaces — начало текста, который можно заменить; NULL — пишем только в пустое.
WITH src(slug, replaces, txt, sources) AS (VALUES
  ('nizhnekireunskie-istochniki',
   'Нижнекиреунские источники, или Малый Ключ, — одна из пяти групп',
   'Нижнекиреунские источники, или Малый Ключ, — одна из пяти групп Киреунских горячих источников в долине реки Киревны, в восточных предгорьях Срединного хребта, в 60 км от посёлка Ключи. Все пять групп растянулись по долине на 20 км.
Горячая вода выходит в пойме и на склоне правого берега, на протяжении 200 метров. Её температура — 63–67 °C, прямо у выхода купаться нельзя. По данным портала «Топкам», на источниках есть ванна и небольшой домик. Источники называют ещё Малыми Киреунскими.
Верхне-Киреунские источники с кипящими котлами лежат в 20 км выше по течению.',
   '["https://ru.wikipedia.org/wiki/Киреунские_источники", "https://www.topkam.ru/attractions/mineral_springs/mineralnye_istochniki_kireunskie_kirevninskie_kluchi.html"]'::jsonb),
  ('talovskie-goryachie-istochniki',
   'Таловские источники называют ещё Краеведческими',
   'Таловские источники — термальные источники природного парка «Налычево», у кордона «Таловский». На кордоне стоят гостевые домики.
Пешком сюда идут от кордона «Центральный»: это 12 км мимо озера Бабьего и через перевал Малыш. На седьмом километре тропа проходит Краеведческие источники — это другое место. По паспорту маршрута, здесь заканчивается первый день трёхдневного похода к вулкану Дзендзур.
Связи на пути нет. Сезон маршрута — с июня по октябрь.',
   '["https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_3_central_nyj_-_talovskie_ist_-_dzendzur.pdf", "https://vulcanikamchatki.ru/territoriya/klaster_nalychevskij/termalnye_i_mineralnye_istochniki/"]'::jsonb),
  ('ozero-tahkoloch', NULL,
   'Озеро Тахколоч лежит в горном массиве Вачкажец, на высоте 570 м. Его запрудил моренный вал: этот камень оставил ледник, когда отступал.
От стоянки до озера около 1,5 км, примерно час пешком. Дальше две тропы ведут в ледниковый цирк горы Летняя Поперечная, а из него спускаются к водопаду на реке Тахколоч. На спуске есть крутые и скользкие участки, реку переходят вброд.
Озеро входит в охранную зону памятника природы «Вачкажец»: машины оставляют на её границе. Сезон маршрута по паспорту — с июня по октябрь.',
   '["https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/", "https://ru.wikipedia.org/wiki/Вачкажец"]'::jsonb),
  ('300-letnyaya-beryoza', NULL,
   'Трёхсотлетняя берёза Эрмана растёт у дороги к озеру Толмачёва, на Толмачёвском долу в Усть-Большерецком районе. Паспорт маршрута к озеру называет её среди достопримечательностей пути.
Дорога грунтовая: от поворота с трассы Петропавловск-Камчатский — Усть-Большерецк до озера 60 км, на них отводят 3 часа. По пути видны вулкан Опала и гора Седло, недалеко — маар «Медвежья чаша».
В плохую погоду дорога местами скользкая, можно встретить медведя, связь нестабильна. Сезон маршрута — с июня по октябрь.',
   '["https://visitkamchatka.ru/upload/route_passports/lake_tolmachevo.pdf"]'::jsonb),
  ('lavovye-peshchery-vulkana-gorelyj', NULL,
   'Лавовые пещеры у вулкана Горелый — две пещеры рядом. От стоянки до первой 250 метров пешком, до второй — ещё 250.
У входа в первую пещеру — ледяная ступень высотой около полутора метров, это самое трудное место. Нужны налобный фонарь и обувь с хорошим протектором.
Сюда приезжают на машине: дорога от Елизова идёт через Вилючинский перевал. Сезон маршрута по паспорту — с июня по октябрь. Воды и связи нет, детям до 10 лет маршрут не рекомендуют.',
   '["https://visitkamchatka.ru/upload/route_passports/pescher_gor.pdf"]'::jsonb),
  ('mys-kekurnyj', NULL,
   'Мыс Кекурный — скалистый мыс у входа в бухту Русскую. На его скалах и кекурах — каменных столбах у берега — лежбище сивучей. Оператор «Местечко Камчатка» пишет, что они держатся здесь круглый год.
Сивуч, или морской лев Стеллера, занесён в Красную книгу России. Вдоль берегов по пути видят кайр, моевок и орланов.
Сюда ходят на катере или яхте из Петропавловска-Камчатского, прогулка занимает около 10 часов. Лежбище смотрят с воды.',
   '["https://mestechkokam.ru/ekskursii/morskie-progulki/buhta-russkaya/"]'::jsonb),
  ('vilyuchinskij-pereval', NULL,
   'Вилючинский перевал лежит у подножия Вилючинского вулкана, на дороге от посёлка Термальный к Мутновской ГеоЭС. Через него едут к вулканам Горелый и Мутновский.
В хорошую погоду с перевала видны сразу несколько вулканов, среди них Мутновский и Горелый, а с другой стороны открывается долина реки Паратунки.
Дорогу от Термального к перевалу строят, проезд по ней — по пропускам подрядчика «Устой-М». Действует ли это правило сейчас, уточните перед выездом.',
   '["https://www.ustoym.ru/ustoy-m", "https://visitkamchatka.ru/upload/route_passports/vilyuchinsky_pereval_avto.pdf", "https://ru.wikipedia.org/wiki/Горелый_(вулкан)"]'::jsonb)
),
old AS (
  SELECT t.id, t.ark_id AS entity_id, t.name AS title,
         COALESCE(LENGTH(t.description), 0) AS prev_chars, s.txt, s.sources
    FROM places t
    JOIN src s ON s.slug = t.slug
   WHERE t.merged_into_id IS NULL
     AND t.description IS DISTINCT FROM s.txt
     AND (char_length(COALESCE(btrim(t.description), '')) < 40
          OR (s.replaces IS NOT NULL AND starts_with(t.description, s.replaces)))
     AND NOT EXISTS (
           SELECT 1 FROM description_provenance dp_owner
            WHERE dp_owner.entity_id = t.ark_id
              AND dp_owner.written_by = 'owner-decision')
),
upd AS (
  UPDATE places t
     SET description = old.txt, updated_at = NOW()
    FROM old
   WHERE t.id::text = old.id::text
  RETURNING old.entity_id, old.title, LENGTH(t.description) AS chars, old.prev_chars, old.sources
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'place', upd.title, 'fact-correction', upd.sources,
       jsonb_array_length(upd.sources), upd.chars, upd.prev_chars
  FROM upd
 WHERE upd.entity_id IS NOT NULL;

-- Статья «Водопады Камчатки»: 13 — стало 11, строк о снятых карточках нет.
UPDATE articles
   SET body = replace(replace(replace(replace(replace(replace(replace(replace(body,
         '«Водопады Камчатки» — 13 мест', '«Водопады Камчатки» — 11 мест'),
         'В подборке Ведара 13 водопадов', 'В подборке Ведара 11 водопадов'),
         ' водопад у Мутновского, водопад горного массива Вачкажец,', ''),
         'каньона Студёный', 'каньона реки Студёной'),
         'Снежный барс и водопад Вачкажца (по 49 км)', 'Снежный барс (49 км)'),
         '| [Тахколоч](https://vedarai.ru/places/vodopad-tahkoloch) | 48 км, к западу [2] | — |',
         '| [Тахколоч](https://vedarai.ru/places/vodopad-tahkoloch) | 48 км, к западу [2] | есть [2] |'),
         E'| [Вачкажец](https://vedarai.ru/places/vodopad-gornyj-massiv-vachkazhets) | 49 км, к западу [2] | есть [2] |\n', ''),
         ' В подборке есть и отдельная точка «Водопад у Мутновского (вид 1)» [1].', ''),
       updated_at = NOW()
 WHERE slug = 'vodopady'
   AND (body LIKE '%vodopad-gornyj-massiv-vachkazhets%' OR body LIKE '%вид 1%' OR body LIKE '%Ведара 13 водопадов%');

COMMIT;
