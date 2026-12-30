-- 1616: «Ручей Черемшанка» и «Тупикин ключ» — район по Быстринскому округу.
--
-- Слово владельца 28.12: «район у Черемшанки и Тупикина исправь». Оба маршрута —
-- тропы парка «Быстринский» у Эссо (связь с реестром парка — 1468), а своя зона
-- у них «avachinsky». `zone` — адрес тревоги: на маршруты ложились
-- предупреждения Петропавловска и Елизова. Быстринский округ — western
-- (MCHS_DISTRICT_ZONES), как у их двойников «Эко-тропа Черемшанка» и соседей в
-- 1296; та миграция судила по точке маршрута, а точки у этих двух нет.
--
-- Только поверх прежнего значения; повтор ничего не меняет.

UPDATE kamchatka_routes
   SET zone = 'western', updated_at = NOW()
 WHERE slug IN ('visitkamchatka-cheremshanka', 'visitkamchatka-tupikin')
   AND merged_into_id IS NULL
   AND zone = 'avachinsky';

DO $$
DECLARE
  n int;
BEGIN
  SELECT count(*) INTO n FROM kamchatka_routes
   WHERE slug IN ('visitkamchatka-cheremshanka', 'visitkamchatka-tupikin')
     AND merged_into_id IS NULL AND zone = 'western';
  IF n <> 2 THEN RAISE WARNING '[1616] район western стоит у % маршрутов из 2', n; END IF;
  RAISE NOTICE '[1616] район western: % из 2', n;
END $$;
