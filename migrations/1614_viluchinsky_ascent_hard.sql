-- 1614: восхождение на Вилючинский вулкан — «сложный», а не «средний».
--
-- Слово владельца 28.12: «да, поменяй Вилючинский на „сложный“». Паспорт парка
-- № 25 (viluch_volcano.pdf, прочитан 28.12) относит маршрут к категории 1Б летом
-- и 2А зимой: группу выпускают только с инструктором-проводником, с октября до
-- середины мая нужны кошки, ледоруб и верёвка.
--
-- Сложность записана дважды — колонкой и в metadata, карточка читает metadata.
-- Источник — 'owner-decision', как в 1493 и 1602: шкала по длине и набору такую
-- запись не пересчитывает. Меняется только прежний «средний»; повтор ничего не
-- меняет.

UPDATE kamchatka_routes
   SET difficulty = 'hard',
       difficulty_source = 'owner-decision',
       metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{difficulty}', to_jsonb('hard'::text)),
       updated_at = NOW()
 WHERE slug = 'visitkamchatka-viluch-volcano'
   AND merged_into_id IS NULL
   AND COALESCE(lower(btrim(difficulty)), '') IN ('', 'medium', 'moderate', 'средний', 'средней сложности')
   AND COALESCE(lower(btrim(metadata->>'difficulty')), '') IN ('', 'medium', 'moderate', 'средний', 'средней сложности');

DO $$
DECLARE
  v_col text;
  v_meta text;
BEGIN
  SELECT difficulty, metadata->>'difficulty' INTO v_col, v_meta FROM kamchatka_routes
   WHERE slug = 'visitkamchatka-viluch-volcano' AND merged_into_id IS NULL LIMIT 1;
  IF NOT FOUND THEN
    RAISE WARNING '[1614] маршрута visitkamchatka-viluch-volcano нет';
  ELSIF v_col IS DISTINCT FROM 'hard' OR v_meta IS DISTINCT FROM 'hard' THEN
    RAISE WARNING '[1614] сложность Вилючинского не «сложный»: в колонке «%», в metadata «%»',
      COALESCE(v_col, 'пусто'), COALESCE(v_meta, 'пусто');
  END IF;
END $$;
