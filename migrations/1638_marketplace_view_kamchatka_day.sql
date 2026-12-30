-- 1638: «ближайший выезд» в v_route_marketplace — по камчатскому дню.
--
-- Представление (056) отбирало даты через CURRENT_DATE, то есть по поясу базы:
-- до полудня по Камчатке карточка маршрута и страница компании называли
-- ближайшим вчерашний выезд. Код уже считает «сегодня» по Камчатке
-- (lib/dates/kamchatka-today-sql); представление — читатель в самой базе.
--
-- Меняется одно условие в действующем определении: остальной текст, права и
-- комментарий представления остаются как есть. Идемпотентна: день уже
-- камчатский — ничего не делает; условия нет ни в том, ни в другом виде —
-- отказ, а не молчаливый успех.

DO $$
DECLARE
  def TEXT := pg_get_viewdef('v_route_marketplace'::regclass);
  old_day CONSTANT TEXT := 'ta.date >= CURRENT_DATE';
  new_day CONSTANT TEXT := 'ta.date >= (NOW() AT TIME ZONE ''Asia/Kamchatka'')::date';
BEGIN
  IF POSITION(old_day IN def) > 0 THEN
    EXECUTE 'CREATE OR REPLACE VIEW v_route_marketplace AS ' || REPLACE(def, old_day, new_day);
  ELSIF POSITION('Asia/Kamchatka' IN def) = 0 THEN
    RAISE EXCEPTION '1638: в v_route_marketplace не найдено условие по дате выезда';
  END IF;
END $$;
