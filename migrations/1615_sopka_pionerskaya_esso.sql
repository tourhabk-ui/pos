-- 1615: «Сопка Пионерская» — в Эссо, а не в Петропавловске.
--
-- Слово владельца 28.12: «переписывай» — на «переписать описание по паспорту и
-- исправить у неё район и парк». Текст карточки называл её сопкой «в черте
-- Петропавловска-Камчатского» с видом на Авачинскую бухту. Паспорт парка
-- «Быстринский» (прочитан 28.12, текстовый слой) — подъём над селом Эссо.
--
-- Текст был без источника, и по нему же 897 сняла верную точку маршрута
-- (55,93° с. ш.): «на 300 км севернее города». Район тоже остался от текста:
-- `zone` — адрес тревоги, и на сопку в Эссо ложились предупреждения юга края,
-- а предупреждения Быстринского округа (western, как у соседей в 1296) — нет.
--
-- Точка возвращается началом линии: с 20.11 у маршрута стоит GPX с сайта парка.
-- Координата беседки из паспорта (55 57.381, 158 39.174) не берётся: она в
-- четырёх километрах от села, а подъём — два. Длина, время, набор и сезон не
-- меняются. Каждая правка — только поверх прежнего значения; повтор ничего не
-- меняет.

BEGIN;

CREATE TEMP TABLE _pionerskaya_1615 ON COMMIT DROP AS
SELECT 'sopka-pionerskaya'::text AS slug,
       'Сопка Пионерская — одна из природных высот в черте Петропавловска'::text AS old_start,
       'Подъём на сопку над селом Эссо, в природном парке «Быстринский». Тропа начинается у гостиницы «Парамушир-Тур» на улице 40 лет Победы, 11. Туда можно подъехать на своей машине или на такси. На маршрут отводят 3–4 часа.

На вершину ведут два пути. Короткий — сразу вверх по тропе: 2 км в одну сторону, спускаются так же. Второй положе: километр по дороге вокруг сопки, слева, до указателя, потом километр подъёма. Спускаются в сторону Эссо, к той же гостинице, и весь круг выходит 3 км.

Подъём идёт с 500 до 870 м, паспорт называет его самым сложным участком. С вершины видны село Эссо, долина, где сливаются реки Быстрая и Уксичан, горы Козыревского хребта и вулкан Дыгерен-Оленгендэ. Наверху стоит беседка для отдыха.

На развилках есть указатели, на камнях — метки краской. Источников воды на маршруте нет, её берут с собой. Телефонная связь, по паспорту, есть на всём пути. Сезон — с июня по сентябрь. Детям младше 10 лет маршрут не рекомендован.'::text AS txt,
       '["https://www.vulcanikamchatki.ru/files/pasporta_2024/1_pasport_ppb_esso_-_pionerskaya_sopka.pdf"]'::jsonb AS sources;

-- ── Описание: прежнее — в архив, источник — в журнал (911) ──────────────
WITH old AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title,
         LENGTH(kr.description) AS prev_chars, s.txt, s.sources
    FROM kamchatka_routes kr
    JOIN _pionerskaya_1615 s ON s.slug = kr.slug
   WHERE kr.merged_into_id IS NULL
     AND (btrim(COALESCE(kr.description, '')) = '' OR starts_with(kr.description, s.old_start))
     AND NOT EXISTS (
       SELECT 1 FROM description_provenance dp
        WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
          AND dp.written_by = 'owner-decision')
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description_withdrawn = CASE
           WHEN btrim(COALESCE(kr.description, '')) = '' THEN kr.description_withdrawn
           WHEN kr.description_withdrawn IS NULL THEN kr.description
           ELSE kr.description_withdrawn || E'\n\n' || kr.description END,
         description_withdrawn_reason = CASE
           WHEN btrim(COALESCE(kr.description, '')) = '' THEN kr.description_withdrawn_reason
           ELSE concat_ws('; ', kr.description_withdrawn_reason,
             'написано без источника о другом месте: сопка стоит в Эссо, а не в Петропавловске; заменено описанием по паспорту парка; снято словом владельца 28.12 — миграция 1615') END,
         description_withdrawn_at = CASE
           WHEN btrim(COALESCE(kr.description, '')) = '' THEN kr.description_withdrawn_at
           ELSE NOW() END,
         description = old.txt,
         updated_at = NOW()
    FROM old
   WHERE kr.id::text = old.id::text
  RETURNING old.entity_id, old.title, LENGTH(kr.description) AS chars, old.prev_chars, old.sources
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction', upd.sources,
       jsonb_array_length(upd.sources), upd.chars, upd.prev_chars
  FROM upd;

-- ── Район ───────────────────────────────────────────────────────────────
UPDATE kamchatka_routes
   SET zone = 'western', updated_at = NOW()
 WHERE slug = 'sopka-pionerskaya' AND merged_into_id IS NULL
   AND (zone IS NULL OR zone = 'avachinsky');

-- ── Парк: «Вулканы Камчатки» — имя учреждения над всеми парками сети ────
UPDATE kamchatka_routes
   SET park_name = 'Природный парк «Быстринский»', updated_at = NOW()
 WHERE slug = 'sopka-pionerskaya' AND merged_into_id IS NULL
   AND (NULLIF(btrim(park_name), '') IS NULL OR park_name ILIKE '%Вулканы Камчатки%');

-- ── Точка: начало трека парка, и только если оно в Эссо ─────────────────
UPDATE kamchatka_routes
   SET lat = (geometry->'coordinates'->0->>1)::numeric,
       lng = (geometry->'coordinates'->0->>0)::numeric,
       updated_at = NOW()
 WHERE slug = 'sopka-pionerskaya' AND merged_into_id IS NULL
   AND lat IS NULL AND lng IS NULL
   AND geometry->>'type' = 'LineString'
   AND geometry->>'source' = 'gpx'
   AND jsonb_typeof(geometry->'coordinates'->0->0) = 'number'
   AND jsonb_typeof(geometry->'coordinates'->0->1) = 'number'
   AND (geometry->'coordinates'->0->>1)::numeric BETWEEN 55.88 AND 55.98
   AND (geometry->'coordinates'->0->>0)::numeric BETWEEN 158.60 AND 158.78;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  SELECT kr.description = s.txt AS text_ok, kr.zone, kr.park_name, kr.lat, kr.lng INTO r
    FROM _pionerskaya_1615 s
    JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL;
  IF NOT FOUND THEN
    RAISE WARNING '[1615] маршрута sopka-pionerskaya нет';
    RETURN;
  END IF;
  IF r.text_ok IS NOT TRUE THEN RAISE WARNING '[1615] стоит другой текст, он не тронут'; END IF;
  IF r.zone IS DISTINCT FROM 'western' THEN RAISE WARNING '[1615] район: %', r.zone; END IF;
  IF r.park_name IS DISTINCT FROM 'Природный парк «Быстринский»' THEN RAISE WARNING '[1615] парк: %', r.park_name; END IF;
  IF r.lat IS NULL THEN RAISE WARNING '[1615] точка не поставлена: трека парка у маршрута нет или он не в Эссо'; END IF;
  RAISE NOTICE '[1615] район %, парк %, точка %, %', r.zone, r.park_name, r.lat, r.lng;
END $$;

COMMIT;
