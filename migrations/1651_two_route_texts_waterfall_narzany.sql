-- 1651: описания двух маршрутов без текста — по topkam.ru
--
-- «Вилючинский водопад» и «Чистинские (Аагские) нарзаны»: у первого нет своего места
-- в каталоге, у второго имя с именем места не совпадает, поэтому текст «О месте»
-- (lib/routes/goal-place) до их карточек не доходит. Точки маршрутов сверены с
-- источником: водопад — к северо-западу от вершины Вилючинского. Прочитано 30.12.
--
-- Правила 1630: пишется только в пустое описание (короче 40 знаков), решение
-- владельца не трогается, источник — в facts_given журнала, повтор — no-op.

WITH src(slug, txt, sources) AS (VALUES
  ('vilyuchinskij-vodopad',
   'Вилючинский водопад падает с высоты 40 м на северо-западном склоне вулкана Вилючинский. Летом его питает талая вода ледников, которые лежат на склонах. Внизу вода уходит под снежник.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.',
   '["https://www.topkam.ru/attractions/waterfalls/viluchinskii_vodopad.html"]'::jsonb),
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
