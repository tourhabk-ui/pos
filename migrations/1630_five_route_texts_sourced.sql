-- 1630: пять выдуманных описаний маршрутов сняты, четыре написаны по источникам.
--
-- Слово владельца 29.12: на очевидное не переспрашивать. Правило прежнее (0 и 4.0
-- CLAUDE.md): текст без источника с карточки снимается, проверенный ставится.
--
-- Что было не так. У Кайнырана — «объект, вероятно, расположен в удалённой зоне»,
-- хотя он у посёлка Раздольный. У Ходуткинских источников — «многодневный поход»
-- без опоры на что-либо. У маяка Большерецкого — «может быть как действующим, так
-- и историческим». Никольская сопка в центре Петропавловска описана как «природное
-- возвышение в Камчатском крае». У мыса Жупанова — одни общие слова.
--
-- Источники прочитаны 29.12: Википедия — «Большерецкий маяк», «Никольская сопка»,
-- «Ходутка», «Ходуткинские горячие источники». В последней текст говорит
-- «охраняются», а карточка статьи — «статус: реорганизован, 26 мая 2020»: поэтому
-- здесь только «объявили в 1981 году». Кайныран — страница портала
-- visitkamchatka.ru, прочитанная 04.10 (1159); к 29.12 портал её удалил (отдаёт
-- «такой страницы не существует» с кодом 200), поэтому взяты место, название и
-- вид, а программа приёма гостей не обещана. Для мыса Жупанова источника нет:
-- описание снято, нового нет.
--
-- Приём 1609/1625: прежний текст — в description_withdrawn с причиной, новый — с
-- записью в журнале происхождения. Снимается только прочитанный текст (по началу);
-- переписанное человеком и решение владельца не трогаются. Повтор ничего не меняет.

BEGIN;

CREATE TEMP TABLE _texts_1630 (
  slug      text PRIMARY KEY,
  old_start text NOT NULL,
  new_text  text,
  facts     jsonb
) ON COMMIT DROP;

INSERT INTO _texts_1630 (slug, old_start, new_text, facts) VALUES
  ('hodutkinskie-termalnye-istochniki-marshrut',
   'Ходуткинские термальные источники представляют собой группу естественных горячих ключей',
   'Ходуткинские горячие источники лежат в верховьях реки Правая Ходутка, к северо-западу от вулканов Ходутка и Приёмыш. Это юг полуострова, Елизовский район. На площади 0,3 км² здесь около двадцати источников.

Вода в некоторых источниках нагрета до 88 °C, о неё можно обжечься. В 1981 году источники объявили памятником природы.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://ru.wikipedia.org/wiki/Ходуткинские_горячие_источники", "https://ru.wikipedia.org/wiki/Ходутка_(вулкан)"]'::jsonb),
  ('etnicheskoe-stojbishche-kajnyran-marshrut',
   'Треккинг к этническому стойбищу Кайныран — это возможность совместить',
   'Кайныран — частное этническое стойбище у посёлка Раздольный, посвящённое обычаям и быту коряков. В переводе с корякского название значит «Медвежий угол». Стойбище стоит на поляне у небольшого озера, отсюда видны Корякский и Авачинский вулканы.

Приезд, программу и цену уточняйте у самого стойбища: свежего расписания у Ведара нет.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://visitkamchatka.ru/camps/etnokulturnyy-kompleks-kaynyran/"]'::jsonb),
  ('mayak-bolsheretskij-marshrut',
   'Треккинг к Маяку Большерецкому представляет собой путешествие',
   'Большерецкий маяк стоит на западном побережье Камчатки, на левом берегу реки Большой, в восточной части села Зуйково. До берега Охотского моря отсюда около 800 м, до реки — около 150 м.

Первый навигационный знак поставили здесь в 1908 году. Маяк с деревянной башней заработал в феврале 1944 года, нынешний — в октябре 1956 года. Это чугунная башня высотой 25,3 м в белых и чёрных кольцах. По данным Википедии, маяк действует.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://ru.wikipedia.org/wiki/Большерецкий_маяк"]'::jsonb),
  ('sopka-nikolskaya-2',
   'Сопка Никольская — природное возвышение в Камчатском крае',
   'Никольская сопка стоит в историческом центре Петропавловска-Камчатского, над Авачинской бухтой. В 1854 году на её склонах и рядом с ней шли главные бои Петропавловской обороны. В память о защитниках города здесь стоят часовня 1912 года у братских могил и памятник «Слава». На склонах растёт лес из каменной берёзы. С 1983 года сопка — памятник природы.

К вершине ведёт дорога. От центральной площади можно пройти и низом, по узкому каменистому пляжу под западными склонами, до лестницы к перешейку между сопкой и мысом Сигнальным. Склоны над пляжем крутые и скалистые.',
   '["https://ru.wikipedia.org/wiki/Никольская_сопка"]'::jsonb),
  ('mys-zhupanova',
   'Мыс Жупанова — это треккинговый маршрут на Камчатке, который проходит',
   NULL, NULL);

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
  FROM upd
 WHERE upd.chars IS NOT NULL;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.slug, kr.id, kr.description IS NOT DISTINCT FROM s.new_text AS done
      FROM _texts_1630 s
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
  LOOP
    IF r.id IS NULL THEN RAISE WARNING '[1630] % — маршрута нет', r.slug;
    ELSIF r.done THEN RAISE NOTICE '[1630] % — готово', r.slug;
    ELSE RAISE WARNING '[1630] % — текст другой, не тронут', r.slug;
    END IF;
  END LOOP;
END $$;

COMMIT;
