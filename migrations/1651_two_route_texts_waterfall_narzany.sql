-- 1651: описания двух маршрутов без текста и регистрация в МЧС у Вилючинского водопада
--
-- «Вилючинский водопад» — по двум паспортам visitkamchatka.ru, летнему и зимнему (сканы
-- прочитаны глазами 30.12). Они уже записаны у маршрута (registry_passports, 1478).
-- Пункт 4.2 обоих — «Необходимость самостоятельной регистрации в службах МЧС: Да», а в
-- базе стоял false: это DEFAULT колонки, а не чьё-то слово (тот же случай — 1620).
-- «Чистинские (Аагские) нарзаны» — по topkam.ru, паспорта этого маршрута нет.
--
-- Правила 1630: пишется только в пустое описание (короче 40 знаков), решение
-- владельца не трогается, источник — в facts_given журнала, повтор — no-op.

WITH src(slug, txt, sources) AS (VALUES
  ('vilyuchinskij-vodopad',
   'Короткий радиальный маршрут к водопаду на склоне вулкана Вилючинский, 4 км в обе стороны. Начинают от видовой площадки у поворота с дороги на Мутновскую ГеоЭС. Дальше около 2 км по тропе через ольховый стланик, 40–50 минут в одну сторону. Возвращаются тем же путём.

Вода падает с высоты около 40 м. Летом водопад питается снежником, и к концу лета струя почти исчезает. Зимой он замерзает.

Ближе 70 метров к водопаду подходить запрещено. В паспорте названы камнепады, переход по камням и снежнику, встречи с медведем. Зимой добавляются лавины с декабря по май и обрушение льда. Питьевую воду несут с собой, телефонной связи на маршруте нет.

Пешком сюда ходят с июня по октябрь, на снегоходе ездят с декабря по апрель. Нужны разрешение на посещение памятника природы и регистрация группы в МЧС.',
   '["https://visitkamchatka.ru/upload/route_passports/vilyuchinsky_waterfall_summer.pdf", "https://visitkamchatka.ru/upload/route_passports/vilyuchinsky_waterfall_winter.pdf"]'::jsonb),
  ('chistinskie-aagskie-narzany-2',
   'Маршрут к минеральным источникам в природном парке «Налычево». Здесь две группы выходов воды. Аагские, или Чистинские, источники находятся в верховьях реки Чистой, примерно в 2 км к северо-востоку от тропы, которая спускается с Пиначевского перевала. В верхней части вода холодная, 5–11 °C, в нижней — до 39 °C. Отложения железа окрасили русло и небольшие бассейны в оранжевый цвет.

Аагские нарзаны — отдельная небольшая группа в 1,2–2 км к востоку от них, в русле ручья, который впадает в реку Шумную.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://www.topkam.ru/attractions/mineral_springs/mineralnye_istochniki_aagskie_chistinskie.html"]'::jsonb)
),
old AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title,
         COALESCE(LENGTH(kr.description), 0) AS prev_chars, s.txt, s.sources
    FROM kamchatka_routes kr
    JOIN src s ON s.slug = kr.slug
   WHERE kr.merged_into_id IS NULL
     AND char_length(COALESCE(btrim(kr.description), '')) < 40
     AND NOT EXISTS (
       SELECT 1 FROM description_provenance dp
        WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
          AND dp.written_by = 'owner-decision')
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description = old.txt, updated_at = NOW()
    FROM old
   WHERE kr.id::text = old.id::text
  RETURNING old.entity_id, old.title, old.sources, LENGTH(kr.description) AS chars, old.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction', upd.sources,
       jsonb_array_length(upd.sources), upd.chars, upd.prev_chars
  FROM upd;

-- Телефон — проверенный ЦУКС, как в 1545 и 1620; записанный номер не трогается.
UPDATE kamchatka_routes
   SET mchs_registration_required = TRUE,
       mchs_phone = COALESCE(NULLIF(btrim(mchs_phone), ''), '+7 (4152) 30-10-81'),
       updated_at = NOW()
 WHERE slug = 'vilyuchinskij-vodopad' AND merged_into_id IS NULL
   AND mchs_registration_required IS DISTINCT FROM TRUE;
