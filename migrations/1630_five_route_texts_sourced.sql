-- 1630: пять выдуманных описаний маршрутов заменены текстами по камчатским источникам.
--
-- Слова владельца 29.12: на очевидное не переспрашивать; «нужно искать на
-- Камчатских источниках». Правило прежнее (0 и 4.0 CLAUDE.md): текст без источника
-- с карточки снимается, проверенный ставится.
--
-- Что было не так. У Кайнырана — «объект, вероятно, расположен в удалённой зоне»,
-- хотя он у посёлка Раздольный. У Ходуткинских источников — «многодневный поход»
-- без опоры на что-либо. У маяка Большерецкого — «может быть как действующим, так
-- и историческим». Никольская сопка в центре Петропавловска описана как «природное
-- возвышение в Камчатском крае». У мыса Жупанова — одни общие слова.
--
-- Источники прочитаны 29.12:
--   Ходуткинские источники — topkam.ru (по книге Илюшкиной и Завадской «Памятники
--     природы Камчатки», 2008) и статья Т. П. Кирсановой на kamchatsky-krai.ru.
--     Вода в реке: 37–49 °C у первого, 34–40 °C у второй — взяты крайние;
--     в отдельных источниках — до 85–100 °C (Кирсанова);
--   Кайныран — сайт самого стойбища kainyran.ru и страница краевого портала,
--     прочитанная 04.10 (1159), к 29.12 портал её удалил;
--   мыс Жупанова — справка о заказнике «Жупановский лиман» на kamchatsky-krai.ru
--     (по справочнику Минприроды края, 2013); точка маршрута — в 4 км от устья
--     реки Жупановой;
--   Никольская сопка — урок Минприроды края о памятнике природы, новость сети
--     парков «Вулканы Камчатки» от 31.07.2025; дорога к вершине — Википедия;
--   маяк Большерецкий — Википедия: камчатского источника не нашлось.
--
-- Безопасность. Карточки МЕСТ «Сопка Никольская» и мемориала на ней (обе — 1256)
-- звали пройти по каменистому пляжу под западными склонами. Парк ограничил доступ
-- именно туда из-за риска камнепада; сообщения о снятии 29.12 не нашлось. Совет
-- заменён предупреждением. SUP-маршрут вдоль сопки (1606, по паспорту) идёт под
-- теми же скалами: к его тексту предупреждение дописано, остальное не тронуто.
-- Линия пешего маршрута на сопку идёт по гребню (высоты 41–91 м), не по пляжу.
--
-- Приём 1609/1625: прежний текст — в description_withdrawn с причиной, новый — с
-- записью в журнале происхождения. Снимается только прочитанный текст (по началу);
-- переписанное человеком и решение владельца не трогаются. Повтор ничего не меняет.

BEGIN;

CREATE TEMP TABLE _texts_1630 (
  slug      text PRIMARY KEY,
  old_start text NOT NULL,
  new_text  text NOT NULL,
  facts     jsonb NOT NULL
) ON COMMIT DROP;

INSERT INTO _texts_1630 (slug, old_start, new_text, facts) VALUES
  ('hodutkinskie-termalnye-istochniki-marshrut',
   'Ходуткинские термальные источники представляют собой группу естественных горячих ключей',
   'Ходуткинские горячие источники лежат на юге полуострова, в долине реки Правая Ходутка, в 4 км к северо-западу от вулканов Ходутка и Приёмыш. Больше двадцати выходов термальной воды образуют горячую реку длиной около километра. Её ширина — 15–20 м, глубина — до полутора метров.

Вода в самой реке нагрета до 34–49 °C, а в отдельных источниках — до 85–100 °C: ею можно сильно обжечься. Земля рядом с рекой местами тоже горячая.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://www.topkam.ru/attractions/mineral_springs/mineralnye_istochniki_hodutkinskie.html", "https://www.kamchatsky-krai.ru/geography/article/kirsanova-istochniki.htm"]'::jsonb),
  ('etnicheskoe-stojbishche-kajnyran-marshrut',
   'Треккинг к этническому стойбищу Кайныран — это возможность совместить',
   'Кайныран — частное этническое стойбище у посёлка Раздольный в Елизовском районе, посвящённое обычаям и быту коряков. В переводе с корякского название значит «Медвежий угол». Стойбище стоит на поляне у небольшого озера, отсюда видны Корякский и Авачинский вулканы.

На своём сайте стойбище пишет, что работает круглый год. Гостям показывают концерт с игрой на варгане, в яранге угощают корякским травяным чаем. Можно покататься на лошади, а зимой — на снегоходе и собачьей упряжке. День приезда и цену уточните у стойбища заранее.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://kainyran.ru/kainyran", "https://visitkamchatka.ru/camps/etnokulturnyy-kompleks-kaynyran/"]'::jsonb),
  ('mayak-bolsheretskij-marshrut',
   'Треккинг к Маяку Большерецкому представляет собой путешествие',
   'Большерецкий маяк стоит на западном побережье Камчатки, на левом берегу реки Большой, в восточной части села Зуйково. До берега Охотского моря отсюда около 800 м, до реки — около 150 м.

Первый навигационный знак поставили здесь в 1908 году. Маяк с деревянной башней заработал в феврале 1944 года, нынешний — в октябре 1956 года. Это чугунная башня высотой 25,3 м в белых и чёрных кольцах. По данным Википедии, маяк действует.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://ru.wikipedia.org/wiki/Большерецкий_маяк"]'::jsonb),
  ('sopka-nikolskaya-2',
   'Сопка Никольская — природное возвышение в Камчатском крае',
   'Никольская сопка — невысокий хребет в историческом центре Петропавловска-Камчатского, на полуострове Сигнальный. Её высота — около 104 м, к вершине ведёт дорога. На вершине и северных склонах растёт парковый лес из каменной берёзы. С 1983 года сопка — памятник природы.

В августе 1854 года здесь отбили нападение англо-французской эскадры. У подножия с восточной стороны — братские могилы 35 защитников города и 38 английских и французских моряков, рядом часовня 1912 года. На склоне стоит обелиск «Слава» 1882 года, перенесённый сюда с косы у гавани.

Под западные скалы, со стороны Авачинской бухты, не ходите: там возможен камнепад. В июле 2025 года сеть парков «Вулканы Камчатки» ограничила туда доступ. Сообщения о снятии ограничения мы не нашли.',
   '["https://minprir.kamgov.ru/document/file/download?id=55420", "https://www.vulcanikamchatki.ru/novosti/vremennoe_ogranichenie_dostupa_k_chasti_territorii_pamyatnika_prirody_nikolskaya_sopka/", "https://ru.wikipedia.org/wiki/Никольская_сопка"]'::jsonb),
  ('mys-zhupanova',
   'Мыс Жупанова — это треккинговый маршрут на Камчатке, который проходит',
   'Мыс Жупанова — на побережье Кроноцкого залива, недалеко от устья реки Жупановой. Южнее мыса и устья лежит заказник «Жупановский лиман». В сентябре и октябре здесь останавливаются на отдых лебеди-кликуны, тысячи гусей и десятки тысяч уток. Охота на птиц в заказнике запрещена.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://www.kamchatsky-krai.ru/geography/oopt/preserves/zhupanovskiy-liman.htm"]'::jsonb);

WITH old AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars,
         s.new_text, s.facts
    FROM kamchatka_routes kr
    JOIN _texts_1630 s ON s.slug = kr.slug
   WHERE kr.merged_into_id IS NULL
     AND starts_with(btrim(kr.description), s.old_start)
     AND NOT EXISTS (
       SELECT 1 FROM description_provenance dp
        WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
          AND dp.written_by = 'owner-decision')
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description_withdrawn = CASE
           WHEN btrim(COALESCE(kr.description_withdrawn, '')) = '' THEN kr.description
           ELSE kr.description_withdrawn || E'\n\n' || kr.description END,
         description_withdrawn_reason = concat_ws('; ', kr.description_withdrawn_reason,
           'источник не записан, о самом месте — общие слова и догадки — миграция 1630'),
         description_withdrawn_at = NOW(),
         description = old.new_text,
         updated_at = NOW()
    FROM old
   WHERE kr.id::text = old.id::text
  RETURNING old.entity_id, old.title, old.facts, LENGTH(kr.description) AS chars, old.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction', upd.facts, jsonb_array_length(upd.facts), upd.chars, upd.prev_chars
  FROM upd;

-- Место «Сопка Никольская»: совет идти под скалы заменён предупреждением парка.
UPDATE places
   SET access_info = replace(access_info,
         'От площади по узкой полосе каменистого пляжа под западными склонами можно пройти до лестницы, которая поднимается к перешейку между сопкой и мысом Сигнальным.',
         'Под западные скалы, со стороны Авачинской бухты, не ходите: там возможен камнепад. В июле 2025 года сеть парков «Вулканы Камчатки» ограничила туда доступ, сообщения о снятии ограничения мы не нашли.'),
       updated_at = NOW()
 WHERE id::text = '51598b80-6b92-48d9-beb4-019f824524c9'
   AND access_info LIKE '%От площади по узкой полосе каменистого пляжа под западными склонами можно пройти до лестницы, которая поднимается к перешейку между сопкой и мысом Сигнальным.%';

-- Мемориал на той же сопке: тот же совет другими словами.
UPDATE places
   SET access_info = replace(access_info,
         'К перешейку можно пройти и от центральной площади — по каменистому пляжу под западными склонами до лестницы, которая поднимается к нему.',
         'Под западные скалы, со стороны Авачинской бухты, не ходите: там возможен камнепад. В июле 2025 года сеть парков «Вулканы Камчатки» ограничила туда доступ, сообщения о снятии ограничения мы не нашли.'),
       updated_at = NOW()
 WHERE id::text = 'f1a2b3c4-d5e6-4789-abcd-ef0123456789'
   AND access_info LIKE '%К перешейку можно пройти и от центральной площади — по каменистому пляжу под западными склонами до лестницы, которая поднимается к нему.%';

-- SUP-маршрут вдоль сопки: предупреждение дописано к тексту по паспорту.
WITH old AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'visitkamchatka-sup-nikolskaya' AND kr.merged_into_id IS NULL
     AND starts_with(kr.description, 'Прогулка на сапбордах по Авачинской бухте вдоль Никольской сопки')
     AND kr.description NOT LIKE '%камнепад%'
     AND NOT EXISTS (
       SELECT 1 FROM description_provenance dp
        WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
          AND dp.written_by = 'owner-decision')
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description = kr.description || E'\n\n' ||
           'Близко к скалам не подходите: там возможен камнепад. В июле 2025 года сеть парков «Вулканы Камчатки» ограничила доступ к сопке со стороны бухты. Сообщения о снятии ограничения мы не нашли, поэтому перед выходом уточните в дирекции парка.',
         updated_at = NOW()
    FROM old
   WHERE kr.id::text = old.id::text
  RETURNING old.entity_id, old.title, LENGTH(kr.description) AS chars, old.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction',
       '["https://visitkamchatka.ru/upload/route_passports/SUP-Nikolskaya.pdf", "https://www.vulcanikamchatki.ru/novosti/vremennoe_ogranichenie_dostupa_k_chasti_territorii_pamyatnika_prirody_nikolskaya_sopka/"]'::jsonb,
       2, upd.chars, upd.prev_chars
  FROM upd;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.slug, kr.id, (kr.description = s.new_text) IS TRUE AS done
      FROM _texts_1630 s
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
  LOOP
    IF r.id IS NULL THEN RAISE WARNING '[1630] % — маршрута нет', r.slug;
    ELSIF r.done THEN RAISE NOTICE '[1630] % — готово', r.slug;
    ELSE RAISE WARNING '[1630] % — текст другой, не тронут', r.slug;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM places WHERE id::text IN ('51598b80-6b92-48d9-beb4-019f824524c9', 'f1a2b3c4-d5e6-4789-abcd-ef0123456789')
                AND access_info ~ 'каменист(ого|ому) пляж') THEN
    RAISE WARNING '[1630] карточка места всё ещё зовёт на пляж под скалами Никольской сопки';
  END IF;
END $$;

COMMIT;
