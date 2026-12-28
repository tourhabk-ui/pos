-- 1609: пять описаний маршрутов, которые ничего о маршруте не говорят, сняты
-- с карточек. Слово владельца 28.12: «скрой 5 текстов ни о чём».
--
-- Повод — перепись описаний без записанного источника (route-text-source-census,
-- 28.12). Тексты прочитаны целиком на проде 28.12: общие слова о Камчатке,
-- догадка по названию («может относиться к скальному утёсу…») или пересказ
-- записи базы («содержит минимум: тип — треккинговый маршрут…»). Ни куда идти,
-- ни что увидеть в них нет.
--
-- Приём 1261: текст переезжает в description_withdrawn с причиной и временем,
-- карточка говорит словами, что описание убрано. Длина, сложность, сезон,
-- опасности и линия на карте не трогаются. Снимается только тот текст, который
-- прочитан: началось иначе — его уже переписали, и он остаётся. Правка
-- владельца не трогается. Повтор ничего не меняет.

BEGIN;

CREATE TEMP TABLE _empty_texts_1609 (
  slug      text PRIMARY KEY,
  old_start text NOT NULL
) ON COMMIT DROP;

INSERT INTO _empty_texts_1609 (slug, old_start) VALUES
  ('bystrinskie-termalnye-istochniki-47-j-km-marshrut', 'Запись о Быстринских термальных источниках (47-й км) содержит минимум'),
  ('zdes-nachinaetsya-rossiya-marshrut',                'Треккинговый выход под названием «Здесь начинается Россия»'),
  ('kamchatskij-kamen-marshrut',                        'Название «Камчатский камень» может относиться к скальному утёсу'),
  ('puteshestvie-na-kamchatku',                         'Камчатка как объект треккинга представляет собой'),
  ('tri-mysa-i-sekretnyj-plyazh',                       'Местность у мысов и пляжа на Камчатке представляет собой');

UPDATE kamchatka_routes kr
   SET description_withdrawn = CASE
         WHEN btrim(COALESCE(kr.description_withdrawn, '')) = '' THEN kr.description
         ELSE kr.description_withdrawn || E'\n\n' || kr.description END,
       description_withdrawn_reason = concat_ws('; ', kr.description_withdrawn_reason,
         'о самом маршруте ничего не говорит, источника нет; снято словом владельца 28.12 — миграция 1609'),
       description_withdrawn_at = NOW(),
       description = NULL,
       updated_at = NOW()
  FROM _empty_texts_1609 s
 WHERE kr.slug = s.slug
   AND kr.merged_into_id IS NULL
   AND starts_with(btrim(kr.description), s.old_start)
   AND NOT EXISTS (
     SELECT 1 FROM description_provenance dp
      WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
        AND dp.written_by = 'owner-decision');

-- Исход называется вслух.
DO $$
DECLARE
  r record;
  n int := 0;
BEGIN
  FOR r IN
    SELECT s.slug, kr.id, kr.description
      FROM _empty_texts_1609 s
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
  LOOP
    IF r.id IS NULL THEN
      RAISE WARNING '[1609] маршрута % нет', r.slug;
    ELSIF btrim(COALESCE(r.description, '')) <> '' THEN
      RAISE WARNING '[1609] у маршрута % стоит текст, он не тронут: «%…»', r.slug, left(r.description, 60);
    ELSE
      n := n + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '[1609] без описания: % из 5', n;
END $$;

COMMIT;

-- Вернуть:
-- UPDATE kamchatka_routes
--    SET description = description_withdrawn, description_withdrawn = NULL,
--        description_withdrawn_reason = NULL, description_withdrawn_at = NULL, updated_at = NOW()
--  WHERE description IS NULL AND description_withdrawn_reason LIKE '%миграция 1609';
