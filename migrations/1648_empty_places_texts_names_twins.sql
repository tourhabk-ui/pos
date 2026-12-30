-- 1648: описания 14 пустых мест, имена 14 мест, три дубля и одна точка без имени
--
-- 1. Тексты — продолжение 1645 и 1646, правила те же: своими словами, источники в
--    facts_given журнала, только в пустое (короче 40 знаков) описание, решение владельца
--    не трогается, повтор — no-op. Объект сверен с источником по координатам: у
--    Плоского, Лагерного и Приходченко — по таблицам координат kamchatsky-krai.ru.
--    Температуры «96–970°С» и «490°С» у «Топкама» — потерянный знак степени, взято
--    «больше 90» и значение второго источника (45–50 °C).
-- 2. Имена: строчная первая буква, точка в конце, лишние пробелы, опечатка
--    «партунского», «Нижнесемячинские» вместо «Нижне-Семячикские» (оба источника).
--    Адреса страниц не меняются, прежнее имя — в place_aliases, где отличие не в регистре.
-- 3. Дубли — та же точка второй карточкой, без текста и без снимков: видовка на
--    Верблюде (40 м от Экструзии Верблюд), видовка на сопке Острая (30 м от Горы
--    Острая), точка В смотровой на Мутновский (420 м от точки А). Связи с маршрутами
--    переезжают, имя становится псевдонимом, старый адрес отвечает переадресацией.
-- 4. «Самое горячее место.» у Толбачика скрыто: это не название, источника нет, а род
--    «горячий источник» у точки на лавовом поле неверен. Вернуть — is_visible = TRUE.

BEGIN;

CREATE TEMP TABLE _names_1648 (slug text PRIMARY KEY, was text NOT NULL, now text NOT NULL) ON COMMIT DROP;
INSERT INTO _names_1648 (slug, was, now) VALUES
  ('nizhnesemyachinskie-goryachie-istochniki', 'Нижнесемячинские горячие источники', 'Нижне-Семячикские горячие источники'),
  ('chyornoe-ozero-black-lake', 'Чёрное озеро    ( Black Lake )', 'Чёрное озеро'),
  ('vidovaya-ploshchadka-p-klyuchi', 'Видовая площадка п. Ключи.', 'Видовая площадка в посёлке Ключи'),
  ('muzej-partunskogo-poseleniya', 'Музей партунского поселения', 'Музей Паратунского поселения'),
  ('faktoriya-kompanii-gutchinson-kool-i-ko', 'Фактория компании "Гутчинсон, Кооль и КО"', 'Фактория компании «Гутчинсон, Кооль и Ко»'),
  ('buhta-treugolka', 'бухта Треуголка', 'Бухта Треуголка'),
  ('vulkan-fussa', 'вулкан Фусса', 'Вулкан Фусса'),
  ('kladbishche-korablej', 'кладбище кораблей', 'Кладбище кораблей'),
  ('krater-kellya', 'кратер Келля', 'Кратер Келля'),
  ('krater-sosed', 'кратер Сосед', 'Кратер Сосед'),
  ('sopka-bliznets', 'сопка Близнец', 'Сопка Близнец'),
  ('proryv-im-menyajlova', 'прорыв им. Меняйлова', 'Прорыв имени Меняйлова'),
  ('smotrovaya-na-seroglazku', 'смотровая на сероглазку', 'Смотровая на Сероглазку'),
  ('stoyanka-stolik-gora-kopyto', 'стоянка «Столик» гора Копыто', 'Стоянка «Столик» у горы Копыто');

INSERT INTO place_aliases (place_id, alias, source_name)
SELECT p.id::text, btrim(regexp_replace(n.was, '\s+', ' ', 'g')), p.source_name
  FROM _names_1648 n
  JOIN places p ON p.slug = n.slug AND p.name = n.was AND p.merged_into_id IS NULL
 WHERE LOWER(n.was) <> LOWER(n.now)
ON CONFLICT DO NOTHING;

UPDATE places p
   SET name = n.now, updated_at = NOW()
  FROM _names_1648 n
 WHERE p.slug = n.slug AND p.name = n.was AND p.merged_into_id IS NULL;

CREATE TEMP TABLE _keep_1648 (twin text PRIMARY KEY, keep uuid NOT NULL) ON COMMIT DROP;
INSERT INTO _keep_1648 (twin, keep) VALUES
  ('vidovka-na-gore-verblyud',                 '32aa0d20-10d9-4fbb-a1f7-b90f327b7687'),  -- Экструзия Верблюд
  ('vidovka-na-sopke-ostraya',                 'bb31c825-ee4b-4d23-ad3e-a6de2848ae09'),  -- Гора Острая
  ('smotrovaya-na-mutnovskij-vulkan-tochka-v', 'af573b5a-3e9d-4832-aa3a-1137cd66a8f0');  -- точка А

CREATE TEMP TABLE _twins_1648 ON COMMIT DROP AS
SELECT t.id::text AS twin_id, k.id::text AS keep_id, v.keep, t.name AS twin_name, t.source_name
  FROM _keep_1648 v
  JOIN places t ON t.slug = v.twin AND t.merged_into_id IS NULL
  JOIN places k ON k.id::text = v.keep::text AND k.merged_into_id IS NULL AND k.is_visible = TRUE;

-- У маршрута уже есть связь с оставшимся местом: сильнее из двух остаётся точка пути.
UPDATE route_waypoints k
   SET link_kind = 'waypoint', link_kind_at = NOW()
  FROM _twins_1648 v
  JOIN route_waypoints t ON t.place_id::text = v.twin_id::text AND t.link_kind = 'waypoint'
 WHERE k.place_id::text = v.keep_id::text AND k.route_id::text = t.route_id::text
   AND k.link_kind IS DISTINCT FROM 'waypoint';

DELETE FROM route_waypoints t
 USING _twins_1648 v
 WHERE t.place_id::text = v.twin_id::text
   AND EXISTS (SELECT 1 FROM route_waypoints k
                WHERE k.place_id::text = v.keep_id::text AND k.route_id::text = t.route_id::text);

UPDATE route_waypoints t
   SET place_id = v.keep_id::text
  FROM _twins_1648 v
 WHERE t.place_id::text = v.twin_id::text;

UPDATE operator_tours o
   SET main_place_id = v.keep_id::text
  FROM _twins_1648 v
 WHERE o.main_place_id::text = v.twin_id::text;

-- Место из программы тура едет туда же (порядок lib/places/merge-carry).
INSERT INTO operator_tour_places (tour_id, place_id, reason)
SELECT tp.tour_id, v.keep_id, tp.reason
  FROM _twins_1648 v
  JOIN operator_tour_places tp ON tp.place_id::text = v.twin_id::text
ON CONFLICT (tour_id, place_id) DO NOTHING;

DELETE FROM operator_tour_places tp USING _twins_1648 v WHERE tp.place_id::text = v.twin_id::text;

INSERT INTO place_aliases (place_id, alias, source_name)
SELECT v.keep_id, v.twin_name, v.source_name FROM _twins_1648 v
ON CONFLICT DO NOTHING;

UPDATE places p
   SET is_visible = FALSE, merged_into_id = v.keep, merged_at = NOW(), updated_at = NOW()
  FROM _twins_1648 v
 WHERE p.id::text = v.twin_id::text;

UPDATE places
   SET is_visible = FALSE, updated_at = NOW()
 WHERE slug = 'samoe-goryachee-mesto' AND is_visible = TRUE AND merged_into_id IS NULL
   AND char_length(COALESCE(btrim(description), '')) < 40;

WITH src(slug, txt, sources) AS (VALUES
  ('krater-troitskogo',
   'Кратер Троицкого — действующий кратер вулкана Малый Семячик, глубокая воронка со средним поперечником 860 м. Стенки крутые, 45–60°, в белых, зелёных и жёлтых полосах от лав, туфов и отложений фумарол.
На дне лежит тёплое кислотное озеро светло-зелёного цвета, около 500 м в поперечнике и до 140 м глубиной. По берегам и со дна выходят горячие газы, температура воды в разные годы была от 25 до 66 °C.
Кратер назван в честь вулканолога В. Д. Троицкого: в 1946 году он исследовал кратеры вулкана и первым побывал у самого озера. Кратерное озеро — памятник природы, до него 140 км от Петропавловска-Камчатского.',
   '["https://www.kamchatsky-krai.ru/geography/oopt/monuments/semyachik.htm", "https://www.kamchatsky-krai.ru/geography/volcanoes/maly-semiachik.htm"]'::jsonb),
  ('nizhnesemyachinskie-goryachie-istochniki',
   'Нижне-Семячикские горячие источники — много тёплых выходов воды к северу от Семячикского лимана, среди каменноберёзового леса, на высоте 150–160 м. Самые мощные струи бьют в истоках ручья Горячий Ключ, вода там 45–50 °C.
Стекая, вода собирается в тёплый ручей с водопадами; в самом верховье есть водопад высотой три метра. Весной, когда соседние долины ещё под снегом, здесь уже цветут первоцветы.
Источники описал С. П. Крашенинников в XVIII веке. В советское время у них был профилакторий Жупановского рыбокомбината.',
   '["https://www.topkam.ru/attractions/mineral_springs/mineralnye_istochniki_nizhne_semyachikskie.html", "https://www.kamchatsky-krai.ru/geography/oopt/reserves/kronotsky.htm"]'::jsonb),
  ('paryashchaya-dolina',
   'Парящая долина — термальное поле на дне кратера вулкана Бурлящий, в массиве Большой Семячик, до 250 м в поперечнике. Дно окрашено в жёлто-зелёный цвет и покрыто кипящими лужицами, струйками пара и маленькими грязевыми вулканами.
Пар и грунт на поверхности нагреты больше чем до 90 °C. Рядом, на восточном склоне, есть второе поле — Верхнее, с самыми мощными паровыми струями массива.',
   '["https://www.topkam.ru/attractions/volcanos/vulkan_bolshoi_semyachik.html", "https://www.kamchatsky-krai.ru/geography/volcanoes/semiachik.htm"]'::jsonb),
  ('chyornoe-ozero-black-lake',
   'Чёрное озеро — небольшое горячее озеро на вулкане Центральный Семячик, в массиве Большой Семячик, примерно 60 на 20 м. Вода тёмно-стальная, почти чёрная, она парит и пузырится: со дна бьют струи пара.
Недалеко находится Серная пещера, свод и стены которой покрыты кристаллической серой. Из неё выходят удушливые газы.',
   '["https://www.topkam.ru/attractions/volcanos/vulkan_bolshoi_semyachik.html", "https://www.kamchatsky-krai.ru/geography/volcanoes/semiachik.htm"]'::jsonb),
  ('ganalskie-vostryaki',
   'Ганальские Востряки — горный хребет между долинами рек Авача и Плотникова. Он тянется справа от Авачи почти на всём её протяжении, высота водораздельной линии — 900–1400 м.
С северо-западных отрогов хребта берёт начало река Быстрая, исток реки Большой.',
   '["https://www.topkam.ru/attractions/rivers/reka_avacha.html", "https://www.topkam.ru/attractions/rivers/reka_plotnikova.html", "https://www.topkam.ru/attractions/rivers/reka_bolshaya.html"]'::jsonb),
  ('krater-mars',
   'Марс — один из трёх экструзивных куполов с кратерами на водоразделе между вулканами Безымянный и Зимина. Два других — Новый и Юпитер. Экструзивный купол — это застывшая вязкая лава, которую выдавило наружу.
Цепочка куполов перегораживает путь между верховьями рек Студёной и Большой Хапицы, поэтому её назвали Плотиной.',
   '["https://www.kamchatsky-krai.ru/geography/oopt/monuments/polennicy.htm"]'::jsonb),
  ('krater-yupiter',
   'Юпитер — экструзивный купол с кратером на водоразделе между вулканами Безымянный и Зимина. Со дна кратера поднимаются два низких конуса.
Вместе с куполами Новый и Марс он образует короткую цепочку — Плотину: она перегораживает путь между верховьями рек Студёной и Большой Хапицы. На склоне Плотины находятся Каменные поленницы, где застывшая магма раскололась на пятиугольные столбики.',
   '["https://www.kamchatsky-krai.ru/geography/oopt/monuments/polennicy.htm"]'::jsonb),
  ('pereval-malysh',
   'Малыш — небольшой перевал в природном парке «Налычево», его высота около 500 м. Через него идёт тропа к Таловским источникам, этот путь длиной 12 км портал «Топкам» называет самым лёгким в парке.
Тропа пересекает долины рек Жёлтой и Шайбной, а после перевала проходит мимо оранжевых куполов Краеведческих источников.',
   '["https://www.topkam.ru/attractions/nature_reserves/prirodnyi_park_nalychevo.html"]'::jsonb),
  ('buhta-shlyupochnaya',
   'Бухта Шлюпочная — в Авачинской губе, у выхода в океан, примерно в 14,5 км по прямой от центра Петропавловска-Камчатского.
В бухте, в 300 м от берега, стоят скалы Три Брата — три базальтовых столба и памятник природы с 1983 года.',
   '["https://www.kamchatsky-krai.ru/geography/oopt/monuments/skaly-tri-brata.htm"]'::jsonb),
  ('dimshikanskij-kordon',
   'Димшиканский кордон — один из двух кордонов природного парка «Быстринский», второй — Ичинский.
Кроме кордонов в парке больше десяти обустроенных стоянок: беседки, навесы от дождя с местом для костра, туалеты.',
   '["https://www.kamchatsky-krai.ru/geography/oopt/parks/bystrinskiy.htm"]'::jsonb),
  ('mutnovskaya-geoes',
   'Мутновская ГеоЭС — геотермальная электростанция на Мутновском месторождении, она работает на подземном паре. Два энергоблока общей мощностью 50 МВт пустили в 2002 году, а в 1999 году рядом заработала Верхне-Мутновская станция на 12 МВт.
Станция находится в нескольких километрах от кратера действующего вулкана, в зоне, где снежный покров достигает 15–20 м.',
   '["https://www.kamchatsky-krai.ru/geography/article/smelkova-economic.htm", "https://www.kamchatsky-krai.ru/geography/article/razvitie-energy.htm"]'::jsonb),
  ('ploskij',
   'Плоский — вулкан Козыревского хребта, на правом берегу реки Большой Кимитиной, в её среднем течении. Высота — 1236 м.
Это пологий щит 7 на 5 км с двойной вершиной: восточная сложена лавой, западная — небольшой шлаковый конус с кратером около 200 м. Склоны ступенчатые, из развалов каменных глыб.',
   '["https://www.kamchatsky-krai.ru/geography/volcanoes/kozyrevsky-rayon.htm"]'::jsonb),
  ('lagernyj',
   'Лагерный — вулкан Срединного хребта в верховьях рек Левая Ука и Правая Начики, его второе имя — гора Ныкпавкэн. Высота — 1961 м, вершина заканчивается острым гребнем.
Склоны изрезаны ледниковыми карами, основание перекрыто лавами более молодых вулканов и ледниками. У восточного подножия стоит крупный шлаковый конус с лавовым потоком.',
   '["https://www.kamchatsky-krai.ru/geography/volcanoes/severny-rayon.htm"]'::jsonb),
  ('vulkan-prihodchenko',
   'Вулкан Приходченко — потухший вулкан в долине реки Сторож, на востоке Камчатки. Высота — 1138 м.
В той же долине стоят вулканы Иульт, Конради, Сокол, Тумрок и Шмидта. Все они тоже потухшие.',
   '["https://www.kamchatsky-krai.ru/geography/volcanoes/storozh.htm"]'::jsonb)
),
old AS (
  SELECT t.id, t.ark_id AS entity_id, t.name AS title,
         COALESCE(LENGTH(t.description), 0) AS prev_chars, s.txt, s.sources
    FROM places t
    JOIN src s ON s.slug = t.slug
   WHERE t.merged_into_id IS NULL
     AND char_length(COALESCE(btrim(t.description), '')) < 40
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

COMMIT;
