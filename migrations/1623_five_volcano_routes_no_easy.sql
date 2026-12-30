-- 1623: у пяти маршрутов к вулканам снята сложность «лёгкий».
--
-- Слово владельца 29.12: «делай» — на вопрос «Убрать пометку „лёгкий“ с пяти
-- карточек без паспорта (Карымский, Толбачик, Плоский Толбачик, Мутновский,
-- кальдера Узон)».
--
-- Паспорта нет ни у одного. Длина и набор высоты на карточках — от короткой
-- линии (Карымский — 0,6 км и 9 м), и счёт по ним называет лёгким подход к
-- действующему вулкану. Чего не знаем, того не говорим (CLAUDE.md §4.0):
-- сложность не указана, пока не найдётся источник.
--
-- Источник 'owner-decision' при пустой сложности — запись о решении: пересчёт
-- route-fields-backfill такую строку не заполняет. Паспорт заполнить её может.
-- Сложность, которую за это время записал человек или паспорт, не тронута.
-- Повтор ничего не меняет.

BEGIN;

UPDATE kamchatka_routes kr
   SET difficulty = NULL,
       difficulty_source = 'owner-decision',
       metadata = COALESCE(kr.metadata, '{}'::jsonb) - 'difficulty',
       updated_at = NOW()
 WHERE kr.slug IN ('vulkan-karymskiy', 'vulkan-tolbachik-marshrut', 'vulkan-ploskij-tolbachik-2',
                   'vulkan-mutnovskiy-874283be', 'kaldera-vulkana-uzon')
   AND kr.merged_into_id IS NULL
   AND COALESCE(kr.difficulty_source, 'computed_v1') = 'computed_v1'
   -- В обеих записях «лёгкий» или пусто, и хотя бы в одной — «лёгкий».
   AND replace(COALESCE(lower(btrim(kr.difficulty)), ''), 'ё', 'е') IN ('', 'easy', 'легкий', 'легкая')
   AND replace(COALESCE(lower(btrim(kr.metadata->>'difficulty')), ''), 'ё', 'е') IN ('', 'easy', 'легкий', 'легкая')
   AND COALESCE(NULLIF(btrim(kr.difficulty), ''), NULLIF(btrim(kr.metadata->>'difficulty'), '')) IS NOT NULL;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.slug, kr.id, COALESCE(NULLIF(btrim(kr.difficulty), ''), NULLIF(btrim(kr.metadata->>'difficulty'), '')) AS level
      FROM unnest(ARRAY['vulkan-karymskiy', 'vulkan-tolbachik-marshrut', 'vulkan-ploskij-tolbachik-2',
                        'vulkan-mutnovskiy-874283be', 'kaldera-vulkana-uzon']) AS s(slug)
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
  LOOP
    IF r.id IS NULL THEN
      RAISE WARNING '[1623] маршрута % нет', r.slug;
    ELSIF r.level IS NOT NULL THEN
      RAISE WARNING '[1623] у маршрута % стоит сложность «%» — не тронута', r.slug, r.level;
    ELSE
      RAISE NOTICE '[1623] у маршрута % сложность не указана', r.slug;
    END IF;
  END LOOP;
END $$;

COMMIT;
