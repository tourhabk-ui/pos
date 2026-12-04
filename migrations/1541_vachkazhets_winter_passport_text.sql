-- 1541: зимние маршруты Вачкажца — описание, сторона длины и сложность
-- лыжного по официальным паспортам вместо текста модели.
--
-- ── Почему ────────────────────────────────────────────────────────────────
--
-- На проде (04.12) у лыжного и снегоходного маршрутов к Вачкажцу шапка и
-- карточка места-старта говорят одно, а абзац описания — другое:
--   лыжный: шапка «16 км», карточка старта «16 км, около 4 ч, лёгкий»,
--     в тексте «расположенное в 80 км», «6-8 часов», «уровень подготовки —
--     средний и выше»;
--   снегоходный: шапка «32 км», карточка старта «32 км, около 3 ч, лёгкий»,
--     в тексте «6-8 часов с учетом дороги и остановок», «Сложность средняя».
-- «80 км» в лыжном тексте читается как длина маршрута и спорит с «55 км
-- по прямой» на карточке старта. Это разные величины, и обе могут быть
-- верны: 55 км — расстояние от Петропавловска до точки старта по прямой
-- (координаты карточки совпадают с п. 1.8 паспорта, формула
-- lib/places/distance-to-city и подпись «по прямой» в
-- lib/places/access-text.ts); около 80 км — ориентир по автодороге
-- (паспорт, п. 1.13 / 2.2: старт лыжного на 81 км трассы
-- Петропавловск–Мильково, снегоходного — на 73 км). Подписи у числа в
-- описании не было. «6-8 часов» и «средняя» у снегоходного в паспортах
-- нет: это текст модели. «около 3 ч» / «около 4 ч» на карточке места —
-- не оценка по прямой и не общая формула времени, а
-- kamchatka_routes.duration_hours (4 и 3), которые уже совпадают с п. 1.11
-- паспортов; access-text только пишет «около N ч». Формулу не трогаем.
--
-- ── Источник ──────────────────────────────────────────────────────────────
--
-- 1. Паспорт «лыжный маршрут Горный массив Вачкажец»:
--    https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf
--    (скан, прочитан 04.12). Из него:
--    1.4 декабрь - май, 1.5 радиальный, 1.6 лыжный, 1.8 «16 км (в обе
--    стороны)», начало и окончание 53°06'36"N 157°50'49"E, 1.9 сложность
--    «2» — «Маршрут доступен для туристов без проблем со здоровьем, со
--    средней физической формой для своего возраста» (шкала 1–4), 1.10
--    не рекомендуется людям с ОВЗ, 1.11 «4 ч.», 1.12 на лыжах, на
--    снегоступах, 1.13 / 2.2 старт на 81 км автодороги
--    Петропавловск–Мильково, участок 1 — переход 6 км до озера Тахколоч,
--    участок 2 — переход 2 км до вида на гору Вачкажицы, возвращение по
--    пути подхода, 2.1 озеро Тахколоч, горный массив Вачкажец, Летняя
--    Поперечная, 2.4 GPS-трека нет, 3.1 беседки и стенды у озера Тахколоч,
--    3.2 свой запас питьевой воды, 3.3 связь отсутствует на всём
--    протяжении, 4.2 регистрация группы в МЧС — да, 4.3 лавиноопасные
--    склоны с декабря по май, камнепады, рядом с лыжной тропой могут
--    проезжать снегоходы, 5.1 инструктор-проводник, группа до 10 человек,
--    один проводник на группу до 5 человек.
-- 2. Паспорт «снегоходный маршрут Горный массив Вачкажец»:
--    https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf
--    (скан, прочитан 04.12). Из него:
--    1.4 декабрь - май, 1.5 радиальный, 1.6 на средствах передвижения,
--    1.8 «32 км (в обе стороны)», начало и окончание N53°10.51' E157°54.74'
--    / в п. 2.3 съезд 53°10'32"N 157°54'41"E, 1.9 сложность «1» —
--    «Маршрут доступен для всех туристов», 1.10 не рекомендуется людям с
--    ОВЗ, 1.11 «3 ч.», 1.12 на снегоходе, 2.2 съезд налево на 73 км
--    автодороги Петропавловск–Мильково, участок 1 — 10 км / 40 мин,
--    участок 2 — 4 км / 1 час, участок 3 — 2 км / 20 мин до вида на
--    Двузубку (Вачкажец), возвращение по пути подхода, 2.1 те же
--    достопримечательности, 2.4 GPS-трека нет, 3.1–3.3 как у лыжного,
--    4.2 регистрация в МЧС — да, 4.3 лавиноопасные склоны с декабря по
--    май, камнепады, на пути другие участники, в т.ч. лыжники и люди на
--    снегоступах, 5.1 инструктор-проводник, группа до 25 человек, один
--    проводник на группу до 10 человек.
--
-- Телефонов в описании нет: номер для регистрации карточка берёт из своей
-- колонки, экстренный — 112. Слов «трек» и «GPS» в описании тоже нет:
-- перепись описаний (route-desc-census, claimsTrack) считает их обещанием
-- трека. Цены и слово «бесплатный» (п. 1.14) в текст не входят.
--
-- Журнал происхождения (911): писатель 'fact-correction' — существующий
-- тип правки по названному источнику, когда точный текст владелец не
-- утверждал (как в 1110 у Ксудача). Не 'owner-decision': владелец
-- утвердил передачу PR, не эту формулировку. Источник фактов — паспорта
-- Visit Kamchatka. Editor это описание не перепишет: очередь берёт
-- только пустые карточки или короткий собственный текст модели
-- (editorQueueWhereSql, descriptionWrittenByModelSql); последняя запись
-- fact-correction — не модель. Ключ — COALESCE(ark_id, id).
--
-- Сложность лыжного в карточке сейчас «лёгкий», а в паспорте — «2» (средняя
-- физическая форма). Пишем 'medium' в колонку и в metadata.difficulty,
-- только если там ещё easy / лёгкий / легкий. Снегоходный «лёгкий»
-- совпадает с паспортом («1» — доступен для всех) и не трогается.
-- Пометку стороны длины — «в обе стороны» — ставим, как в 1472 у других
-- паспортов партии 1: на проде у этих двух маршрутов её не было.
-- duration_hours (4 и 3) уже совпадает с паспортами; не переписываем,
-- если человек уже поставил другое число.
--
-- Замена описания — только если на месте ещё текст модели (начало, как на
-- проде 04.12). Чужую правку миграция не перетирает и говорит об этом.
--
-- IDEMPOTENT

BEGIN;

-- ── 1. Лыжный: описание по паспорту ───────────────────────────────────────
WITH r AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'visitkamchatka-vachkazhets-mountain-range-ski'
     AND kr.merged_into_id IS NULL
     AND kr.description LIKE 'Горный массив Вачкажец — одно из самых популярных мест для лыжного туризма%'
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description = 'Лыжный радиальный маршрут «Горный массив Вачкажец» в Елизовском районе, на Южно-Быстринском хребте. Сезон — с декабря по май. Весь маршрут — 16 км в обе стороны, предполагаемое время прохождения — 4 часа. Старт и финиш — у съезда с автодороги Петропавловск–Мильково (отметка 81-й километр, координаты 53°06''36"N 157°50''49"E). Дальше идут на лыжах или снегоступах. По паспорту первый участок — переход 6 км до озера Тахколоч, второй — переход 2 км до смотровой с видом на гору Вачкажицы, возвращение по пути подхода. У озера Тахколоч есть беседки и информационные стенды; запас питьевой воды нужно нести с собой. На всём пути нет телефонной связи. Среди достопримечательностей паспорт называет озеро Тахколоч, горный массив Вачкажец и Летнюю Поперечную. Сложность — 2 из 4: для туристов без проблем со здоровьем и со средней физической формой для своего возраста; людям с ОВЗ маршрут не рекомендуется. Опасности, которые называет паспорт: лавиноопасные склоны с декабря по май, камнепады, рядом с лыжной тропой могут проезжать снегоходы — нужна повышенная внимательность. Записанной линии пути в паспорте нет. Группу нужно зарегистрировать в МЧС. Паспорт рекомендует идти с инструктором-проводником. Массив — памятник природы регионального значения: держаться утверждённого маршрута и установленных стоянок. Прокладка новых троп и маршрутов запрещена.

Источник: паспорт туристского маршрута «лыжный маршрут Горный массив Вачкажец», Visit Kamchatka, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf

На маршруте встречаются участки с лавинной опасностью, особенно в марте–апреле. Нужно лавинное снаряжение: бипер, лопата и щуп.',
         updated_at = NOW()
    FROM r
   WHERE kr.id::text = r.id::text
  RETURNING r.entity_id, kr.title, kr.description, r.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count,
   chars, previous_chars)
SELECT
  upd.entity_id,
  'route',
  upd.title,
  'fact-correction',
  '["лыжный радиальный, Елизовский район, Южно-Быстринский хребет (паспорт, п. 1.2, 1.3, 1.5, 1.6, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","сезон декабрь–май (паспорт, п. 1.4, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","старт и финиш у съезда на 81 км автодороги Петропавловск–Мильково, 53°06''36\"N 157°50''49\"E, далее на лыжах или снегоступах (паспорт, п. 1.8, 1.12, 1.13, 2.2, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","16 км в обе стороны, 4 ч (паспорт, п. 1.8, 1.11, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","участок 1 — переход 6 км до озера Тахколоч, участок 2 — переход 2 км до вида на гору Вачкажицы, возвращение по пути подхода (паспорт, п. 2.2, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","беседки и стенды у озера Тахколоч, свой запас питьевой воды, связи нет (паспорт, п. 3.1, 3.2, 3.3, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","достопримечательности: озеро Тахколоч, горный массив Вачкажец, Летняя Поперечная (паспорт, п. 2.1, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","сложность 2 из 4, не рекомендуется людям с ОВЗ (паспорт, п. 1.9, 1.10, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","лавиноопасные склоны с декабря по май, камнепады, снегоходы у лыжной тропы (паспорт, п. 4.3, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","GPS-трека нет (паспорт, п. 2.4, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","регистрация группы в МЧС обязательна (паспорт, п. 4.2, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","инструктор-проводник (паспорт, п. 5.1, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)","памятник природы регионального значения, держаться утверждённого маршрута и стоянок; прокладка новых троп и маршрутов запрещена (паспорт, п. 5.1, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf)"]'::jsonb,
  13,
  LENGTH(upd.description),
  upd.prev_chars
FROM upd;

-- ── 2. Снегоходный: описание по паспорту ──────────────────────────────────
WITH r AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'visitkamchatka-vachkazhets-mountain-range-snowmobile'
     AND kr.merged_into_id IS NULL
     AND kr.description LIKE 'Маршрут на снегоходе к горному массиву Вачкажец — один из самых зрелищных зимних треков%'
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description = 'Снегоходный радиальный маршрут «Горный массив Вачкажец» в Елизовском районе, на Южно-Быстринском хребте. Сезон — с декабря по май. Весь маршрут — 32 км в обе стороны, предполагаемое время прохождения — 3 часа. Съезд — налево с автодороги Петропавловск–Мильково (отметка 73-й километр, координаты 53°10''32"N 157°54''41"E). По паспорту: технологический проезд вдоль газопровода до поворота на лесную дорогу — 10 км, около 40 минут; далее 4 км через лес до озера Тахколоч, около 1 часа; затем 2 км до смотровой с видом на Двузубку (Вачкажец), около 20 минут; возвращение по пути подхода. У озера Тахколоч есть беседки и информационные стенды; запас питьевой воды нужно нести с собой. На всём пути нет телефонной связи. Среди достопримечательностей паспорт называет озеро Тахколоч, горный массив Вачкажец и Летнюю Поперечную. Сложность — 1 из 4: маршрут доступен для всех туристов; людям с ОВЗ не рекомендуется. Опасности, которые называет паспорт: лавиноопасные склоны с декабря по май, камнепады, на пути могут быть другие участники, в том числе лыжники и люди на снегоступах — нужна повышенная внимательность. Записанной линии пути в паспорте нет. Группу нужно зарегистрировать в МЧС. Паспорт рекомендует сопровождение инструктора-проводника. Массив — памятник природы регионального значения: держаться утверждённого маршрута и установленных стоянок. Прокладка новых троп и маршрутов запрещена.

Источник: паспорт туристского маршрута «снегоходный маршрут Горный массив Вачкажец», Visit Kamchatka, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf',
         updated_at = NOW()
    FROM r
   WHERE kr.id::text = r.id::text
  RETURNING r.entity_id, kr.title, kr.description, r.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count,
   chars, previous_chars)
SELECT
  upd.entity_id,
  'route',
  upd.title,
  'fact-correction',
  '["снегоходный радиальный, Елизовский район, Южно-Быстринский хребет (паспорт, п. 1.2, 1.3, 1.5, 1.6, 1.12, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","сезон декабрь–май (паспорт, п. 1.4, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","съезд налево на 73 км автодороги Петропавловск–Мильково, 53°10''32\"N 157°54''41\"E (паспорт, п. 2.2, 2.3, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","32 км в обе стороны, 3 ч (паспорт, п. 1.8, 1.11, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","участок 1 — 10 км, 40 мин; участок 2 — 4 км, 1 час до озера Тахколоч; участок 3 — 2 км, 20 мин до вида на Двузубку (Вачкажец); возвращение по пути подхода (паспорт, п. 2.2, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","беседки и стенды у озера Тахколоч, свой запас питьевой воды, связи нет (паспорт, п. 3.1, 3.2, 3.3, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","достопримечательности: озеро Тахколоч, горный массив Вачкажец, Летняя Поперечная (паспорт, п. 2.1, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","сложность 1 из 4, не рекомендуется людям с ОВЗ (паспорт, п. 1.9, 1.10, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","лавиноопасные склоны с декабря по май, камнепады, на пути другие участники, в т.ч. лыжники и люди на снегоступах (паспорт, п. 4.3, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","GPS-трека нет (паспорт, п. 2.4, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","регистрация группы в МЧС обязательна (паспорт, п. 4.2, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","инструктор-проводник (паспорт, п. 5.1, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)","памятник природы регионального значения, держаться утверждённого маршрута и стоянок; прокладка новых троп и маршрутов запрещена (паспорт, п. 5.1, https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf)"]'::jsonb,
  13,
  LENGTH(upd.description),
  upd.prev_chars
FROM upd;

-- ── 3. Пометка стороны длины — словами паспорта, как в 1472 ──────────────
UPDATE kamchatka_routes
   SET distance_note = 'в обе стороны',
       updated_at = NOW()
 WHERE slug IN (
         'visitkamchatka-vachkazhets-mountain-range-ski',
         'visitkamchatka-vachkazhets-mountain-range-snowmobile'
       )
   AND merged_into_id IS NULL
   AND distance_note IS DISTINCT FROM 'в обе стороны';

-- ── 4. Сложность лыжного: «2» паспорта — medium, не easy ─────────────────
UPDATE kamchatka_routes
   SET difficulty = 'medium',
       metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{difficulty}', to_jsonb('medium'::text)),
       updated_at = NOW()
 WHERE slug = 'visitkamchatka-vachkazhets-mountain-range-ski'
   AND merged_into_id IS NULL
   AND (
         lower(replace(coalesce(difficulty, ''), 'ё', 'е')) IN ('easy', 'легкий')
      OR lower(replace(coalesce(metadata->>'difficulty', ''), 'ё', 'е')) IN ('easy', 'легкий')
   );

-- ── Исход называется вслух ────────────────────────────────────────────────
DO $$
DECLARE
  v_ski text;
  v_snow text;
  v_ski_diff text;
  v_ski_note text;
  v_snow_note text;
BEGIN
  SELECT description, difficulty, distance_note
    INTO v_ski, v_ski_diff, v_ski_note
    FROM kamchatka_routes
   WHERE slug = 'visitkamchatka-vachkazhets-mountain-range-ski'
     AND merged_into_id IS NULL
   LIMIT 1;
  SELECT description, distance_note
    INTO v_snow, v_snow_note
    FROM kamchatka_routes
   WHERE slug = 'visitkamchatka-vachkazhets-mountain-range-snowmobile'
     AND merged_into_id IS NULL
   LIMIT 1;

  IF v_ski IS NULL THEN
    RAISE WARNING '[1541] лыжного маршрута visitkamchatka-vachkazhets-mountain-range-ski нет — описание не правлено';
  ELSIF COALESCE(v_ski, '') NOT LIKE 'Лыжный радиальный маршрут «Горный массив Вачкажец»%' THEN
    RAISE WARNING '[1541] описание лыжного маршрута не заменено: на месте не текст модели, а «%…» — правка не перетирается', left(COALESCE(v_ski, ''), 60);
  END IF;

  IF v_snow IS NULL THEN
    RAISE WARNING '[1541] снегоходного маршрута visitkamchatka-vachkazhets-mountain-range-snowmobile нет — описание не правлено';
  ELSIF COALESCE(v_snow, '') NOT LIKE 'Снегоходный радиальный маршрут «Горный массив Вачкажец»%' THEN
    RAISE WARNING '[1541] описание снегоходного маршрута не заменено: на месте не текст модели, а «%…» — правка не перетирается', left(COALESCE(v_snow, ''), 60);
  END IF;

  IF v_ski IS NOT NULL AND COALESCE(v_ski_diff, '') IS DISTINCT FROM 'medium' THEN
    RAISE WARNING '[1541] сложность лыжного маршрута осталась «%», а не medium (было не easy/лёгкий?)', v_ski_diff;
  END IF;

  IF v_ski IS NOT NULL AND COALESCE(v_ski_note, '') IS DISTINCT FROM 'в обе стороны' THEN
    RAISE WARNING '[1541] у лыжного маршрута distance_note не «в обе стороны»';
  END IF;
  IF v_snow IS NOT NULL AND COALESCE(v_snow_note, '') IS DISTINCT FROM 'в обе стороны' THEN
    RAISE WARNING '[1541] у снегоходного маршрута distance_note не «в обе стороны»';
  END IF;
END $$;

COMMIT;
