-- 1525: «Лавовая падь» — новое место, три снимка Алины Гусаковой и описание по двум источникам
-- Created: 2026-12-01
--
-- ── Почему новое место ────────────────────────────────────────────────────
--
-- Владелец 01.12 прислал четыре снимка Лавовой пади (автор Алина Гусакова),
-- два текста о ней и координату. Места с таким именем в справочнике нет: MCP
-- get_place_info «Лавовая падь» отвечает, что места нет, есть только маршрут
-- каталога «Лавовая падь» (адрес lavovaya-pad, из перечня маршрутов
-- Минтуризма Камчатского края, kamchatka-routes-official.json).
--
-- ── Откуда координата ─────────────────────────────────────────────────────
--
-- Из паспорта туристского маршрута «Лавовая падь» (зимний, лыжный),
-- Министерство туризма Камчатского края, 2023, пункт 2.3 «Стоянки»:
--
--   «Лавовая падь» 53°13'13"N 158°48'47"E  →  53.220278, 158.813056
--   https://visitkamchatka.ru/upload/route_passports/lavovaya_pad_winter.PDF
--
-- Трека в паспорте нет (п. 2.4 «Наличие GPS-трека — Нет»), и его «18 км до
-- пади» (п. 2.2) не совпадает с прямой от начала маршрута до этой точки
-- (18,7 км): падь — протяжённая долина, а точка паспорта — её верх. Описание
-- называет 18 км словами паспорта и не привязывает их к точке.
--
-- Свидетель — OpenStreetMap: точка «Лавовая падь наш подъем» (node
-- 10778884005, 53.2204731 / 158.8122784) в 60 метрах, а участок «Падь
-- Лавовая» (relation 11788799, natural=bare_rock) тянется от неё вниз по
-- склону на юго-юго-запад, 4–10 км от вершины Авачинского вулкана.
--
-- Координату, присланную владельцем (53.13949, 158.69414), место НЕ берёт:
-- это безымянные грунтовки в холмах к северу от города, в 12 км от точки
-- пади по паспорту и в 6,7 км от края участка на OSM. По тому же паспорту
-- она лежит на пути к пади, примерно в 1,6 км от родника (53°07'34"N
-- 158°42'11"E), а начало лыжного маршрута — в районе Северо-Восток
-- (53°04'53"N 158°39'21"E). `coord_source` = 'external'.
--
-- ── Что в описании и почему только это ────────────────────────────────────
--
-- Описание собрано из двух источников, каждая фраза — из них:
--   1. Л.И. Базанова, О.А. Брайцева, И.В. Мелекесцев, М.Ю. Пузанков.
--      «Потенциальная опасность от извержений Авачинского вулкана». Сборник
--      «Геодинамика и вулканизм Курило-Камчатской островодужной системы»,
--      ИВГиГ ДВО РАН, 2001. http://repo.kscnet.ru/1147/1/avacha_hazard.pdf
--      Дословно: «Во время извержения 1827 года крупноглыбовый
--      пирокластический поток прошел около 10 км, заполнив долину пади
--      Лавовая (левого истока р.Сухая Халактырская) (рис.4А) вплоть до ее
--      устья [13]. Мощность отложений потока - 5-10м», «Зоны опасности от
--      лахаров приурочены к долинам всех рек южного и юго-западного подножия
--      вулкана - Сухая Халактырская, Сухая Елизовская, Желтуха», «Неровная поверхность
--      пирокластического потока 1827 года с холмами и продольными грядами,
--      наличие угловатых блоков лавы размером до 5-6 м вблизи подножия
--      конуса», «По долинам рек Сухая Халактырская, Желтуха и Сухая
--      Елизовская за последние 2000 лет прошли, соответственно, не менее 16,
--      17 и 13 лахаров», «В 1938 г. такой лахар прошел по долине р.Сухая
--      Халактырская», «Видимая мощность отложений лахара в долине р.Сухая
--      Халактырская составляет сейчас 5-6 м».
--   2. Паспорт маршрута (выше): п. 1.4 «Зима, Весна / Декабрь-Апрель»,
--      п. 1.5 «радиальный», п. 1.6 «лыжный», п. 1.8 «36 км (в обе стороны)»,
--      п. 2.2 «движемся до Лавовой пади 18 км. Маршрут преимущественно
--      лесной, ближе к Лавовой пади проходит по руслу Халактырской сухой
--      речки».
--
-- Тексты, присланные владельцем, в описание НЕ взяты:
--   - «извержения 1935 года» не было: в каталоге ИВиС ДВО РАН
--     (geoportal.kscnet.ru/volcanoes/eruptions) и в базе Global Volcanism
--     Program (вулкан 300100) между 1926 и 1938 годами извержений нет.
--   - «обширное поле застывшей лавы» источник для самой пади не
--     подтверждает: долину заполнил пирокластический поток 1827 года.
--     Лавовые потоки около 700 и 1000 лет назад спускались в истоки Сухой
--     Халактырской и Желтухи, но лежат ли они в пади, работа не говорит.
--   - «сухая речка — русло лахара»: какую сухую речку имеет в виду текст,
--     из него не понять. Падь, по работе ИВиС, — исток Сухой Халактырской,
--     и описание называет эту реку.
-- Паспорт называет среди достопримечательностей маршрута «вулканы
-- Авачинский, Козельский, берег Тихого океана, гора Угловая», но не говорит,
-- откуда они видны, — в описание места это не взято.
--
-- Журнал происхождения (911): писатель 'owner-decision' — текст положен по
-- просьбе владельца поставить место, и машины его не переписывают
-- (lib/places/owner-decided.ts). Источники — в facts_given.
--
-- Тип — 'valley': падь — долина, отдельного типа для лавового поля в данных
-- нет (lib/places/location-types.ts). Зона НЕ заполняется (как в 1115).
--
-- ── Адрес ─────────────────────────────────────────────────────────────────
--
-- translit_ru_slug('Лавовая падь') = 'lavovaya-pad' — адрес держит маршрут.
-- По правилу владельца 29.09 (миграции 1112, 1239) имя принадлежит месту:
-- маршрут переезжает на 'lavovaya-pad-marshrut', место берёт 'lavovaya-pad'.
-- Переезд — только вместе с местом и только если суффиксный адрес свободен
-- везде. Старая ссылка /routes/lavovaya-pad откроет место (308), маршрут
-- остаётся в разделе «Маршруты» карточки места через route_waypoints.
--
-- ── Кадры и права ─────────────────────────────────────────────────────────
--
-- Автор — Алина Гусакова. Разрешение на публикацию её снимков — слово
-- владельца 30.09 (миграция 1115). `license` не ставится: разрешение на
-- публикацию — не лицензия. `partner_id` пуст: она не партнёр.
--
-- Объекты заливает PR #3991 (media-to-s3, прогон 31). Эта миграция вливается
-- только после того, как заливка на main прочитала их обратно: сайт не
-- переключается на объекты в том же выкате, в котором они впервые
-- заливаются. Размеры — самих файлов. Герой — два пика в солнечный день (963x540, машина
-- с номером убрана обрезкой до 16:9), галерея — два кадра целиком (963x1280).
-- Подписи называют только то, что видно на кадре.
--
-- ── Связь с маршрутом ─────────────────────────────────────────────────────
--
-- Маршрут «Лавовая падь» связывается с местом родом 'waypoint': паспорт
-- маршрута называет падь его стоянкой (пункт 2.3). Позиция — после уже
-- записанных точек маршрута (падь — его цель). Связь уже есть — не
-- дублируется. Снимки места маршрут получает через эту связь, если своих
-- снимков у него нет (lib/routes/waypoint-photos.ts).
--
-- Связь НЕ ставится, если у маршрута ровно одна точка пути (не «рядом»).
-- Падь — протяжённый объект (valley): с линией её не сверяют
-- (isExtendedObject), а в число точек пути она идёт. Вторая точка сняла бы
-- отказ «путевых точек меньше двух», и маршрут с линией неизвестного
-- происхождения получил бы «Открыть навигатор» без сверки (lib/routes/
-- navigability.ts, независимая проверка 01.12). Трека у маршрута по паспорту
-- нет. При нуле или двух и больше точках счёт порога не меняется.
--
-- ПОСЛЕ ВЫКАТА — перезалив пакетов карты (`map-places-build.yml`,
-- upload:true): полевая карта читает статичные пакеты (§4.1).
--
-- IDEMPOTENT

BEGIN;

-- ── 1. Место ──────────────────────────────────────────────────────────────
-- Не заводится, если живое место с этим именем уже появилось другим путём.
INSERT INTO places (id, name, ark_id, lat, lng, location_type,
                    is_visible, coord_source, coord_source_at,
                    source_name, source_url, created_at, updated_at)
SELECT '3f09be81-f2f9-4a9e-86b2-5f140d85635b',
       'Лавовая падь',
       'ccb77c72-7826-4e03-b46d-67736933fe52',
       53.220278, 158.813056,
       'valley',
       TRUE,
       'external', NOW(),
       'Минтуризма Камчатского края: паспорт маршрута «Лавовая падь»',
       'https://visitkamchatka.ru/upload/route_passports/lavovaya_pad_winter.PDF',
       NOW(), NOW()
 WHERE NOT EXISTS (
         SELECT 1 FROM places q
          WHERE q.id::text <> '3f09be81-f2f9-4a9e-86b2-5f140d85635b'
            AND q.merged_into_id IS NULL
            AND q.is_visible
            AND (q.name ILIKE 'Лавовая падь%' OR q.name ILIKE 'Падь Лавовая%')
       )
ON CONFLICT (id) DO NOTHING;

-- ── 2. Описание и журнал происхождения (911) — одним оператором ──────────
WITH upd AS (
  UPDATE places p
     SET description = 'Лавовая падь — долина, левый исток Сухой Халактырской, одной из рек южного и юго-западного подножия Авачинского вулкана. При извержении 1827 года крупноглыбовый пирокластический поток прошёл около 10 км и заполнил долину до устья. Толщина его отложений — 5–10 м. Поверхность неровная, с холмами и продольными грядами, у подножия конуса вулкана лежат угловатые глыбы лавы размером до 5–6 м. По долине Сухой Халактырской за последние 2000 лет прошло не меньше 16 лахаров — вулканических грязевых потоков. Мощный лахар сошёл по ней и при извержении 1938 года, видимая толщина его отложений в долине — 5–6 м (по данным 2001 года). С декабря по апрель к пади ведёт паспортизированный лыжный маршрут: 18 км до пади, 36 км туда и обратно. Ближе к пади он идёт по руслу Сухой Халактырской (в паспорте маршрута — «Халактырская сухая речка»).

Источники: Л. И. Базанова и др., «Потенциальная опасность от извержений Авачинского вулкана» (ИВГиГ ДВО РАН, 2001), паспорт маршрута «Лавовая падь» (Министерство туризма Камчатского края, 2023).',
         updated_at = NOW()
   WHERE p.id::text = '3f09be81-f2f9-4a9e-86b2-5f140d85635b'
     AND p.description IS NULL
  RETURNING p.ark_id, p.name, p.description
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count,
   chars, previous_chars)
SELECT
  upd.ark_id,
  'place',
  upd.name,
  'owner-decision',
  '["левый исток Сухой Халактырской (Базанова и др., 2001, http://repo.kscnet.ru/1147/1/avacha_hazard.pdf)","зоны лахаров — долины рек южного и юго-западного подножия вулкана, среди них Сухая Халактырская (там же)","пирокластический поток 1827 года прошёл около 10 км и заполнил долину пади до устья, отложения 5–10 м (там же)","неровная поверхность потока с холмами и продольными грядами, угловатые глыбы лавы до 5–6 м у подножия конуса (там же)","по долине Сухой Халактырской за 2000 лет не менее 16 лахаров (там же)","лахар 1938 года прошёл по долине Сухой Халактырской, видимая мощность отложений сейчас 5–6 м (там же)","маршрут лыжный, радиальный, декабрь–апрель, 36 км в обе стороны (паспорт маршрута Минтуризма Камчатского края, п. 1.4–1.8, https://visitkamchatka.ru/upload/route_passports/lavovaya_pad_winter.PDF)","до Лавовой пади 18 км, ближе к пади по руслу Халактырской сухой речки (паспорт маршрута, п. 2.2, https://visitkamchatka.ru/upload/route_passports/lavovaya_pad_winter.PDF)"]'::jsonb,
  8,
  LENGTH(upd.description),
  NULL
FROM upd
WHERE upd.ark_id IS NOT NULL;

-- ── 3. Адрес: маршрут переезжает на суффикс, место берёт имя ─────────────
-- Только если место заведено этой миграцией (у него нет адреса), адрес
-- держит маршрут, а суффиксный адрес свободен и среди мест, и среди маршрутов.
WITH movable AS (
  SELECT r.id::text AS route_id
    FROM kamchatka_routes r
   WHERE r.slug = 'lavovaya-pad'
     AND EXISTS (SELECT 1 FROM places p
                  WHERE p.id::text = '3f09be81-f2f9-4a9e-86b2-5f140d85635b'
                    AND p.is_visible AND p.merged_into_id IS NULL
                    AND (p.slug IS NULL OR p.slug = ''))
     AND NOT EXISTS (SELECT 1 FROM places x WHERE x.slug = 'lavovaya-pad')
     AND NOT EXISTS (SELECT 1 FROM kamchatka_routes r2 WHERE r2.slug = 'lavovaya-pad-marshrut')
     AND NOT EXISTS (SELECT 1 FROM places x2 WHERE x2.slug = 'lavovaya-pad-marshrut')
),
routes_moved AS (
  UPDATE kamchatka_routes r
     SET slug = 'lavovaya-pad-marshrut',
         updated_at = NOW()
    FROM movable m
   WHERE r.id::text = m.route_id::text
     AND r.slug = 'lavovaya-pad'
  RETURNING r.id
)
UPDATE places p
   SET slug = 'lavovaya-pad'
 WHERE p.id::text = '3f09be81-f2f9-4a9e-86b2-5f140d85635b'
   AND (p.slug IS NULL OR p.slug = '')
   AND (EXISTS (SELECT 1 FROM routes_moved)
        OR (NOT EXISTS (SELECT 1 FROM kamchatka_routes r WHERE r.slug = 'lavovaya-pad')
            AND NOT EXISTS (SELECT 1 FROM places x WHERE x.slug = 'lavovaya-pad')));

-- ── 4. Герой ──────────────────────────────────────────────────────────────
INSERT INTO ai_route_images (route_id, image_data, mime_type, prompt, model, width, height, author, s3_key)
SELECT p.ark_id,
       NULL::bytea,
       'image/jpeg',
       'снимок Алины Гусаковой: два заснеженных пика в солнечный день (миграция 1525)',
       'manual-upload',
       963,
       540,
       'Алина Гусакова',
       'photos/lavovaya-pad/gusakova-dve-vershiny.jpg'
  FROM places p
 WHERE p.id::text = '3f09be81-f2f9-4a9e-86b2-5f140d85635b'
   AND p.ark_id IS NOT NULL
 LIMIT 1
ON CONFLICT (route_id) DO UPDATE
   SET image_data = EXCLUDED.image_data,
       mime_type  = EXCLUDED.mime_type,
       prompt     = EXCLUDED.prompt,
       model      = EXCLUDED.model,
       width      = EXCLUDED.width,
       height     = EXCLUDED.height,
       author     = EXCLUDED.author,
       license    = NULL,
       license_url = NULL,
       source_url = NULL,
       s3_url     = NULL,
       s3_key     = EXCLUDED.s3_key,
       created_at = NOW()
 WHERE ai_route_images.model NOT IN ('wikimedia', 'manual-upload')
    OR ai_route_images.prompt = EXCLUDED.prompt;

-- ── 5. Галерея ────────────────────────────────────────────────────────────
-- Позиция — после уже лежащих кадров места. Кадр с тем же ключом уже есть —
-- строки нет.
WITH shots(ord, width, height, caption, s3_key) AS (VALUES
  (1, 963, 1280, 'Заснеженные вершины в облаках над снежным полем с камнями',
   'photos/lavovaya-pad/gusakova-vulkany-v-oblakah.jpg'),
  (2, 963, 1280, 'Заснеженный уступ из тёмных глыб над снежным полем',
   'photos/lavovaya-pad/gusakova-kamennyj-ustup.jpg')
)
INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height,
                                  caption, author, license, license_url, source_url, s3_key, partner_id)
SELECT p.ark_id,
       COALESCE((SELECT max(g.position) FROM place_gallery_photos g WHERE g.ark_id = p.ark_id), 0) + s.ord,
       NULL::bytea, 'image/jpeg', s.width, s.height,
       s.caption, 'Алина Гусакова', NULL::text, NULL::text, NULL::text,
       s.s3_key, NULL
  FROM places p
  CROSS JOIN shots s
 WHERE p.id::text = '3f09be81-f2f9-4a9e-86b2-5f140d85635b'
   AND p.ark_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM place_gallery_photos g
                    WHERE g.ark_id = p.ark_id AND g.s3_key = s.s3_key)
ON CONFLICT (ark_id, position) DO NOTHING;

-- ── 6. Маршрут «Лавовая падь» ← место, род 'waypoint' ────────────────────
-- ::text с обеих сторон сравнения id (tests/unit/migration-id-type-domain.test.ts).
INSERT INTO route_waypoints (route_id, place_id, "position", link_kind, link_kind_at)
SELECT r.id,
       p.id,
       COALESCE((SELECT max(w."position") + 1 FROM route_waypoints w WHERE w.route_id::text = r.id::text), 0),
       'waypoint',
       NOW()
  FROM kamchatka_routes r, places p
 WHERE r.slug IN ('lavovaya-pad-marshrut', 'lavovaya-pad')
   AND r.title = 'Лавовая падь'
   AND r.is_visible = TRUE AND r.merged_into_id IS NULL
   AND p.id::text = '3f09be81-f2f9-4a9e-86b2-5f140d85635b'
   AND p.is_visible AND p.merged_into_id IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM route_waypoints rw
      WHERE rw.route_id::text = r.id::text AND rw.place_id::text = p.id::text
   )
   -- Ровно одна точка пути — связь не ставится (см. шапку, «Связь с маршрутом»).
   AND (SELECT count(*) FROM route_waypoints w
         WHERE w.route_id::text = r.id::text
           AND COALESCE(w.link_kind, 'unknown') <> 'nearby') <> 1;

-- ── Исход называется вслух ────────────────────────────────────────────────
DO $$
DECLARE
  v_ark    uuid;
  v_slug   text;
  v_desc   text;
  v_author text;
  v_count  int;
  v_routes int;
BEGIN
  SELECT ark_id, slug, description INTO v_ark, v_slug, v_desc FROM places
   WHERE id::text = '3f09be81-f2f9-4a9e-86b2-5f140d85635b' AND is_visible AND merged_into_id IS NULL;

  IF v_ark IS NULL THEN
    RAISE WARNING '[1525] «Лавовая падь» не заведена (живое место с этим именем уже есть?) — снимки и описание не легли';
    RETURN;
  END IF;

  IF v_slug IS DISTINCT FROM 'lavovaya-pad' THEN
    RAISE WARNING '[1525] адрес места — %, а не lavovaya-pad (маршрут не переехал?)', COALESCE(v_slug, 'нет адреса');
  END IF;

  IF v_desc IS NULL OR NOT EXISTS (SELECT 1 FROM description_provenance d
                                    WHERE d.entity_id = v_ark AND d.written_by = 'owner-decision') THEN
    RAISE WARNING '[1525] описание или его запись в журнале происхождения не легли';
  END IF;

  SELECT author INTO v_author FROM ai_route_images WHERE route_id = v_ark;
  IF v_author IS DISTINCT FROM 'Алина Гусакова' THEN
    RAISE WARNING '[1525] герой «Лавовой пади» НЕ встал: там %', COALESCE('автор «' || v_author || '»', 'строки снимка нет');
  END IF;

  SELECT count(*) INTO v_count FROM place_gallery_photos
   WHERE ark_id = v_ark AND s3_key LIKE 'photos/lavovaya-pad/gusakova-%';
  IF v_count <> 2 THEN
    RAISE WARNING '[1525] галерея «Лавовой пади»: легло % кадров из 2', v_count;
  END IF;

  SELECT count(*) INTO v_routes FROM route_waypoints rw
   WHERE rw.place_id::text = '3f09be81-f2f9-4a9e-86b2-5f140d85635b';
  IF v_routes = 0 THEN
    IF EXISTS (SELECT 1 FROM kamchatka_routes r
                WHERE r.slug IN ('lavovaya-pad-marshrut', 'lavovaya-pad') AND r.title = 'Лавовая падь'
                  AND r.is_visible AND r.merged_into_id IS NULL
                  AND (SELECT count(*) FROM route_waypoints w
                        WHERE w.route_id::text = r.id::text
                          AND COALESCE(w.link_kind, 'unknown') <> 'nearby') = 1) THEN
      RAISE WARNING '[1525] маршрут «Лавовая падь» с местом не связан: у маршрута одна точка пути, вторая открыла бы навигатор без сверки с линией';
    ELSE
      RAISE WARNING '[1525] маршрут «Лавовая падь» с местом не связан (маршрута нет или он скрыт)';
    END IF;
  END IF;
END $$;

COMMIT;
