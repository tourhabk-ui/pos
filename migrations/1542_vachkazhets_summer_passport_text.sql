-- 1542: летний маршрут Вачкажца — описание и пустые поля по паспорту
-- и странице портала вместо текста модели.
--
-- ── Почему ────────────────────────────────────────────────────────────────
--
-- На проде (04.12, /routes/gornyy-massiv-vachkazhets-e9ed7989) шапка говорит
-- «12,2 км», «набор 791 м», «сложность средняя», а абзац описания — другое:
-- «в 80 км к юго-западу», «10-12 км в одну сторону», «набор высоты около
-- 700 метров», «координаты начала тропы: 52.911, 158.173», «озеро Вачкажец».
-- Времени в шапке нет (duration_hours пуст). Сложность в колонке не записана
-- (на карточке «средняя» считается из 791 м и 12,2 км, lib/routes/difficulty-scale).
--
-- 12,2 км — длина официального GPX портала (трек 25.07.2024, 12,23 км,
-- старт 53.0892667, 157.87466). Импорт: lib/services/ingest/visitkamchatka-gpx-importer.ts,
-- ключ gornyy-massiv-vachkazhets, geometrySource=visitkamchatka. Паспорт,
-- п. 1.8, говорит «12 км (в обе стороны)». Разница 0,2 км — измерение линии
-- против округления паспорта, не путаница «в одну сторону». 12,2 не
-- переписываю; ставлю только distance_note «в обе стороны».
--
-- 791 м — суммарный набор, посчитанный платформой по тому же GPX
-- (scripts/compute-elevation-profile.ts / lib/import/elevation-profile.ts,
-- порог шума 3 м, accumulateRelief в lib/routes/relief.ts даёт тот же набор).
-- На профиле живьём: минимум 490 м, максимум 792 м, размах 301 м.
-- Страница портала называет «перепад высот 262 м». Это другая величина,
-- не сумма подъёмов по GPS. В паспорте набор и перепад не указаны. Общую
-- формулу набора и поле 791 не трогаю.
--
-- 52.911, 158.173 в тексте модели — 28 км от пункта начала в паспорте.
-- lat/lng записи маршрута — 53.059728, 157.922027, источник extraguide.ru
-- (точка массива, не старт тропы): 4,6 км от п. 1.8 паспорта. Линия на
-- карте уже начинается в пункте паспорта (GPX). Координаты записи, геометрию
-- и связанные места не меняю: это не та же точка, и перенос сдвинул бы
-- маркер, расстояние «от Петропавловска» и расчёты «рядом», не саму линию.
--
-- ── Источники ─────────────────────────────────────────────────────────────
--
-- 1. Паспорт «Горный массив Вачкажец»:
--    https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf
--    (скан, прочитан 04–05.12). Из него: 1.4 июнь-октябрь, 1.5 радиальный,
--    1.6 пешеходный, 1.8 «12 км (в обе стороны)», начало и окончание
--    53°05'21"N 157°52'26"E, 1.9 сложность «2», 1.10 не рекомендуется
--    людям с ОВЗ, 1.11 «4 ч.», 1.13 / 2.2 подъезд с 73 км автодороги
--    Петропавловск–Мильково, 11 км газопровода, 2,5 км / 30 мин до
--    автостоянки (или 1 час пешком), далее 1,5 км / 1 ч до озера Тахколоч,
--    в цирк 1 км / 40 мин или 1,5 км / 1 ч, к водопаду 1 км / 30 мин,
--    возвращение по пути подхода, 2.3 автостоянка / начало тропы
--    53°05'00.92"N 157°54'07.77"E, 2.4 GPS-трека нет, 3.1–3.3 стоянка
--    у озера, запас воды, связи нет, 4.2 регистрация в МЧС — да, 4.3
--    опасности, 5.1 инструктор-проводник, группа до 25, один проводник
--    на группу до 10.
-- 2. Страница портала «Горный массив Вачкажец»:
--    https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/
--    (прочитана 04.12): 12 км, перепад высот 262 м, 4–5 часов, «для
--    туристов в хорошей физической форме», в подъезде указан 72 км трассы.
--
-- Телефонов, цен, слов «трек» и «GPS» в описании нет. Журнал происхождения
-- (911): писатель 'fact-correction' — существующий тип правки по названному
-- источнику, когда точный текст владелец не утверждал (как в 1110). Не
-- 'owner-decision'. Источник фактов — паспорт и страница портала Visit
-- Kamchatka. Editor не перепишет: очередь берёт только пустые карточки
-- или короткий собственный текст модели (editorQueueWhereSql). Ключ —
-- COALESCE(ark_id, id).
-- Описание заменяется, только если на месте ещё текст модели (прод 04.12).
-- 12,2 км, 791 м, lat/lng и геометрию не трогаю.
--
-- IDEMPOTENT

BEGIN;

WITH r AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'gornyy-massiv-vachkazhets-e9ed7989'
     AND kr.merged_into_id IS NULL
     AND kr.description LIKE 'Горный массив Вачкажец — один из самых доступных и живописных треккинговых маршрутов%'
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description = 'Пешеходный радиальный маршрут «Горный массив Вачкажец» в Елизовском районе, на Южно-Быстринском хребте. Сезон — с июня по октябрь. Весь маршрут — 12 км в обе стороны, предполагаемое время прохождения по паспорту — 4 часа; на странице портала Visit Kamchatka указано 4–5 часов. По паспорту пункт начала и окончания — 53°05''21"N 157°52''26"E. Подъезд: поворот с автодороги Петропавловск–Мильково (в паспорте — 73-й километр, на странице портала — 72-й), далее технологический проезд вдоль газопровода; на 11-м километре газопровода поворот на лесную дорогу. До автостоянки на границе охранной зоны — 2,5 км, около 30 минут на подготовленном автомобиле; если машина не подходит для бездорожья, этот участок можно пройти пешком за 1 час. Начало пешей тропы у автостоянки — 53°05''00.92"N 157°54''07.77"E. Дальше: 1,5 км и около 1 часа до озера Тахколоч; от озера в ледниковый цирк горы Летняя Поперечная — 1 км (около 40 минут) или 1,5 км (около 1 часа), в зависимости от стороны обхода; от цирка 1 км и около 30 минут к водопаду на реке Тахколоч; возвращение по пути подхода. Среди достопримечательностей паспорт называет озеро Тахколоч, горный массив Вачкажец, Летнюю Поперечную и водопад на реке Тахколоч. На странице портала указан перепад высот 262 м; в самом паспорте набор и перепад не названы. Сложность — 2 из 4: для туристов без проблем со здоровьем и со средней физической формой для своего возраста; людям с ОВЗ маршрут не рекомендуется. На странице портала маршрут отнесён к выходам для туристов в хорошей физической форме. Опасности, которые называет паспорт: скользкая лесная тропа, переходы через реки и ручьи, крутой спуск к водопаду на реке Тахколоч, встреча с дикими животными, в том числе с медведем, ядовитые растения. Связи на всём пути нет. Запас питьевой воды нужно нести с собой; пресная вода есть у озера Тахколоч и на реке Тахколоч. У озера — стоянка с беседками, костровищем, санитарными пунктами и стендами. Записанной линии пути в паспорте нет. Группу нужно зарегистрировать в МЧС. Паспорт рекомендует сопровождение инструктора-проводника. Массив — памятник природы регионального значения: держаться утверждённого маршрута и установленных стоянок. Прокладка новых троп и маршрутов запрещена.

Источник: паспорт туристского маршрута «Горный массив Вачкажец», Visit Kamchatka, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf; страница портала «Горный массив Вачкажец», https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/.

Погода на массиве переменчива: солнце может смениться туманом и ветром за 15 минут. Нужны дождевик, тёплая одежда, запас еды и треккинговая обувь.',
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
  '["пешеходный радиальный, Елизовский район, Южно-Быстринский хребет (паспорт, п. 1.2, 1.3, 1.5, 1.6, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "сезон июнь–октябрь (паспорт, п. 1.4, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "12 км в обе стороны, 4 ч (паспорт, п. 1.8, 1.11, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "на странице портала время 4–5 часов (страница портала, https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/)", "пункт начала и окончания 53°05''21\"N 157°52''26\"E (паспорт, п. 1.8, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "подъезд: 73-й километр автодороги Петропавловск–Мильково, проезд вдоль газопровода, 11-й километр, 2,5 км до автостоянки, 30 мин на машине или 1 час пешком (паспорт, п. 1.13, 2.2, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "на странице портала указан 72-й километр трассы (страница портала, https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/)", "начало пешей тропы у автостоянки 53°05''00.92\"N 157°54''07.77\"E (паспорт, п. 2.3, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "участки: 1,5 км / 1 ч до озера Тахколоч; в цирк Летней Поперечной 1 км / 40 мин или 1,5 км / 1 ч; к водопаду 1 км / 30 мин; возвращение по пути подхода (паспорт, п. 2.2, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "достопримечательности: озеро Тахколоч, горный массив Вачкажец, Летняя Поперечная, водопад на реке Тахколоч (паспорт, п. 2.1, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "перепад высот 262 м назван на странице портала; в паспорте набор и перепад не указаны (страница портала, https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/)", "сложность 2 из 4, не рекомендуется людям с ОВЗ (паспорт, п. 1.9, 1.10, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "на странице портала — для туристов в хорошей физической форме (страница портала, https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/)", "опасности: скользкая тропа, броды, крутой спуск к водопаду, дикие животные в том числе медведь, ядовитые растения (паспорт, п. 4.3, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "связи нет, запас воды нужен, у озера стоянка с беседками и стендами (паспорт, п. 3.1, 3.2, 3.3, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "GPS-трека в паспорте нет (паспорт, п. 2.4, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "регистрация группы в МЧС обязательна (паспорт, п. 4.2, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "инструктор-проводник (паспорт, п. 5.1, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)", "памятник природы регионального значения, держаться утверждённого маршрута и стоянок; прокладка новых троп и маршрутов запрещена (паспорт, п. 5.1, https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf)"]'::jsonb,
  19,
  LENGTH(upd.description),
  upd.prev_chars
FROM upd;

-- Пометка стороны длины — словами паспорта, как в 1472. Саму 12,2 км не переписываю.
UPDATE kamchatka_routes
   SET distance_note = 'в обе стороны',
       updated_at = NOW()
 WHERE slug = 'gornyy-massiv-vachkazhets-e9ed7989'
   AND merged_into_id IS NULL
   AND distance_note IS DISTINCT FROM 'в обе стороны';

-- Пустые поля — только из паспорта, чужую правку не трогаю.
UPDATE kamchatka_routes
   SET duration_hours = 4,
       updated_at = NOW()
 WHERE slug = 'gornyy-massiv-vachkazhets-e9ed7989'
   AND merged_into_id IS NULL
   AND duration_hours IS NULL;

UPDATE kamchatka_routes
   SET difficulty = 'medium',
       metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{difficulty}', to_jsonb('medium'::text)),
       updated_at = NOW()
 WHERE slug = 'gornyy-massiv-vachkazhets-e9ed7989'
   AND merged_into_id IS NULL
   AND (difficulty IS NULL OR btrim(difficulty) = '');

UPDATE kamchatka_routes
   SET season = 'июнь-октябрь',
       metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{season}', to_jsonb('июнь-октябрь'::text)),
       updated_at = NOW()
 WHERE slug = 'gornyy-massiv-vachkazhets-e9ed7989'
   AND merged_into_id IS NULL
   AND (season IS NULL OR btrim(season) = '');

UPDATE kamchatka_routes
   SET official_passport_url = 'https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf',
       pdf_url = COALESCE(NULLIF(btrim(pdf_url), ''), 'https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf'),
       passport_verified_at = COALESCE(passport_verified_at, TIMESTAMPTZ '2026-12-04 12:00:00+00'),
       updated_at = NOW()
 WHERE slug = 'gornyy-massiv-vachkazhets-e9ed7989'
   AND merged_into_id IS NULL
   AND official_passport_url IS DISTINCT FROM 'https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf';

UPDATE kamchatka_routes
   SET mchs_registration_required = TRUE,
       updated_at = NOW()
 WHERE slug = 'gornyy-massiv-vachkazhets-e9ed7989'
   AND merged_into_id IS NULL
   AND mchs_registration_required IS DISTINCT FROM TRUE;

DO $$
DECLARE
  v_desc text;
  v_note text;
  v_hours numeric;
  v_diff text;
  v_url text;
  v_mchs boolean;
BEGIN
  SELECT description, distance_note, duration_hours, difficulty, official_passport_url, mchs_registration_required
    INTO v_desc, v_note, v_hours, v_diff, v_url, v_mchs
    FROM kamchatka_routes
   WHERE slug = 'gornyy-massiv-vachkazhets-e9ed7989'
     AND merged_into_id IS NULL
   LIMIT 1;
  IF v_desc IS NULL AND NOT FOUND THEN
    RAISE WARNING '[1542] маршрута gornyy-massiv-vachkazhets-e9ed7989 нет — описание не правлено';
    RETURN;
  END IF;
  IF COALESCE(v_desc, '') NOT LIKE 'Пешеходный радиальный маршрут «Горный массив Вачкажец»%' THEN
    RAISE WARNING '[1542] описание не заменено: на месте не текст модели, а «%…» — правка не перетирается', left(COALESCE(v_desc, ''), 60);
  END IF;
  IF COALESCE(v_note, '') IS DISTINCT FROM 'в обе стороны' THEN
    RAISE WARNING '[1542] distance_note не «в обе стороны»';
  END IF;
  IF v_hours IS DISTINCT FROM 4 THEN
    RAISE WARNING '[1542] duration_hours остался %, а не 4 (было не пусто?)', v_hours;
  END IF;
  IF COALESCE(v_diff, '') IS DISTINCT FROM 'medium' THEN
    RAISE WARNING '[1542] сложность осталась «%», а не medium (колонка была не пустая?)', v_diff;
  END IF;
  IF COALESCE(v_url, '') IS DISTINCT FROM 'https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf' THEN
    RAISE WARNING '[1542] official_passport_url не записан';
  END IF;
  IF v_mchs IS DISTINCT FROM TRUE THEN
    RAISE WARNING '[1542] регистрация в МЧС не выставлена';
  END IF;
END $$;

COMMIT;
