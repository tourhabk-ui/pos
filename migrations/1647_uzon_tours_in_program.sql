-- 1647: туры, у которых кальдера Узон — остановка программы, встают на её карточку
--
-- 30.12: карточка «Узон» говорила «К самому этому месту туров на Ведаре пока нет»,
-- хотя три тура витрины там высаживаются. Главное место у них другое (Долина
-- гейзеров, 1344), а в местах программы (operator_tour_places, 1578) Узона не было.
--
-- Правило записи — из 1578: программа или описание тура говорит, что группа бывает
-- в этом месте. Просмотрены все 77 туров карты сайта. Не взяты туры «Лагуны
-- Экспедиция», где об Узоне рассказывают в музее: туда не летят.
--
-- Идемпотентна: ON CONFLICT DO NOTHING. Без BEGIN/COMMIT.

WITH wanted(tour_slug, reason) AS (
  VALUES
    ('volcanoesland-dolina-geyzerov-kaldera-uzon', 'название тура; программа 13:30–14:30: кальдера Узон'),
    ('mestechko-dolina-geyzerov', 'программа: перелёт в кальдеру Узон и экскурсия 1 час'),
    ('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', 'программа: перелёт в кальдеру Узон и осмотр её геотермальных проявлений')
)
INSERT INTO operator_tour_places (tour_id, place_id, reason)
SELECT t.id, p.id, w.reason
  FROM wanted w
  JOIN operator_tours t ON t.slug = w.tour_slug AND t.deleted_at IS NULL
  JOIN places p ON p.slug = 'uzon' AND p.is_visible = TRUE AND p.merged_into_id IS NULL
ON CONFLICT (tour_id, place_id) DO NOTHING;

DO $$
DECLARE
  v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n
    FROM operator_tour_places tp
    JOIN places p ON p.id::text = tp.place_id::text
   WHERE p.slug = 'uzon';
  IF v_n < 3 THEN
    RAISE WARNING '[1647] связано % из 3: тур или место не найдены (удалены, скрыты или сменили адрес)', v_n;
  ELSE
    RAISE NOTICE '[1647] связано % из 3', v_n;
  END IF;
END $$;

-- Rollback:
-- DELETE FROM operator_tour_places WHERE place_id = (SELECT id FROM places WHERE slug = 'uzon');
