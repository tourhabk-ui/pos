-- 1676: отметки состояния пути в наблюдениях туристов (#5040, часть 2).
--
-- Снег на тропе (нет / местами / сплошной), брод (по щиколотку / по колено /
-- не перейти), дорога (проходит легковая / только 4x4 / не проехать) — новые
-- значения report_type в той же таблице trail_reports, не новая таблица.
-- Модерация та же: наружу идёт только status = 'approved'.
--
-- Старые значения остаются все (радар, медвежьи зоны, записи 708 и 917).
-- Идемпотентна: CHECK пересоздаётся, только если в нём ещё нет новых значений.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'trail_reports_report_type_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%snow_none%'
  ) THEN
    ALTER TABLE trail_reports DROP CONSTRAINT trail_reports_report_type_check;
    ALTER TABLE trail_reports ADD CONSTRAINT trail_reports_report_type_check
      CHECK (report_type IN (
        'bear', 'rockfall', 'weather', 'other',
        'animal', 'plant', 'hazard', 'trail',
        'snow_none', 'snow_patchy', 'snow_full',
        'ford_ankle', 'ford_knee', 'ford_no',
        'road_car', 'road_4x4', 'road_no'
      ));
  END IF;
END $$;
