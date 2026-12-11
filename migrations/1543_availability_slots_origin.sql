-- Migration 1543: метка «число мест назвал Ведар» на дате тура (план броней, пункт 0.8)
-- Created: 2026-12-06
--
-- 1420 по слову владельца 11.11 («Лагуне открой все даты», на вопрос о местах —
-- «Вместимость тура») открыла «Лагуне Экспедиции» каждый день в сезоне тура
-- на год вперёд, и число мест на каждой дате — вместимость тура. Компания этих
-- чисел не называла, а в данных такая дата не отличалась от даты, которую
-- открыл оператор: карточка тура, форма брони и ответы ИИ-агентам говорили о
-- местах Ведара как о местах оператора. Решение владельца 06.12 (вопрос 3,
-- вариант 1): пометить «число мест назвал Ведар», туристу — слова без числа.
--
-- slots_origin = 'platform_capacity' — число мест на дате поставил Ведар,
-- равным вместимости тура; оператор его не подтверждал. NULL — Ведар число не
-- ставил: его назвал оператор, гид, администратор с их слов, импорт с сайта
-- компании, либо дата заведена до этой метки. Других значений нет: у них нет
-- производителя.
--
-- Метку держит база, а не каждый писатель (план броней, раздел 5, правило 2):
-- места на дате пишут календарь оператора, кнопки дат в чате, MAX
-- администратора со слов оператора, помощник кабинета и импорт с сайтов, и ни
-- один о колонке не знает. Триггер: правка числа мест,
-- которая сама не меняет метку, её стирает — число назвал уже не Ведар.
-- Закрытие и открытие даты, правка цены и счётчик оплаченных мест метку не
-- трогают: число на дате остаётся тем, что поставил Ведар. Снятие метки
-- нажатием оператора без смены числа («всё верно») — пункт 2.1 плана.
--
-- Заполнение — только будущие открытые даты 1420: тур «Лагуны Экспедиции»,
-- строка создана самой 1420 (время создания в окне её применения по
-- `_migrations`, как в переписи готовности сезона), строку с тех пор не
-- правили (время правки не позже создания больше чем на минуту — правило
-- 1421), и мест на ней ровно вместимость тура. Дата, которую компания
-- открыла сама или поправила, метки не получает.
--
-- Время правки заполнение не сдвигает: триггер времени на эту одну запись
-- выключен. Иначе перепись готовности сезона (lib/bookings/season-readiness-census.ts)
-- сочла бы даты 1420 правлеными и записала бы их в «не записано»: правкой
-- мест метка не является.
--
-- Гейт брони, автоподтверждение и порядок витрины метку не читают (вопросы 3
-- и 4: порядок не меняется; автоподтверждение по меткам — пункт 2.2 плана).
--
-- Идемпотентна: IF NOT EXISTS, CREATE OR REPLACE, повтор заполнения ничего не
-- меняет — помеченные строки в отбор не входят.

BEGIN;

ALTER TABLE tour_availability ADD COLUMN IF NOT EXISTS slots_origin TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tour_availability_slots_origin_check') THEN
    ALTER TABLE tour_availability
      ADD CONSTRAINT tour_availability_slots_origin_check CHECK (slots_origin IS NULL OR slots_origin = 'platform_capacity');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION tour_availability_slots_origin_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.slots_origin IS NOT DISTINCT FROM OLD.slots_origin
     AND NEW.available_slots IS DISTINCT FROM OLD.available_slots THEN
    NEW.slots_origin := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_tour_availability_slots_origin ON tour_availability;
CREATE TRIGGER trigger_tour_availability_slots_origin
  BEFORE UPDATE ON tour_availability
  FOR EACH ROW EXECUTE FUNCTION tour_availability_slots_origin_guard();

-- Заполнение без сдвига времени правки: выключатель действует до конца
-- транзакции, ошибка откатывает и его.
ALTER TABLE tour_availability DISABLE TRIGGER trigger_tour_availability_timestamp;

UPDATE tour_availability ta
   SET slots_origin = 'platform_capacity'
  FROM operator_tours t
  JOIN partners p ON p.id::text = t.operator_id::text AND p.slug = 'laguna-expedition'
 WHERE t.id::text = ta.operator_tour_id::text
   AND t.deleted_at IS NULL
   AND ta.slots_origin IS NULL
   AND ta.deleted_at IS NULL
   AND NOT COALESCE(ta.is_cancelled, FALSE)
   AND ta.date >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date
   AND ta.available_slots = t.max_participants
   AND ta.created_at IS NOT NULL AND ta.updated_at IS NOT NULL
   AND ta.updated_at <= ta.created_at + INTERVAL '1 minute'
   AND EXISTS (
     SELECT 1 FROM _migrations m
      WHERE m.name = '1420_laguna_expedition_open_dates.sql'
        AND ta.created_at BETWEEN m.applied_at - INTERVAL '10 minutes' AND m.applied_at);

ALTER TABLE tour_availability ENABLE TRIGGER trigger_tour_availability_timestamp;

COMMENT ON COLUMN tour_availability.slots_origin IS
  'Кто назвал число мест: platform_capacity — Ведар, равным вместимости тура (оператор не подтверждал); NULL — Ведар число не ставил. Правка числа мест без новой метки её стирает (триггер).';

COMMIT;

-- Rollback (план броней, раздел 10: миграция снятия готова заранее):
-- BEGIN;
-- DROP TRIGGER IF EXISTS trigger_tour_availability_slots_origin ON tour_availability;
-- DROP FUNCTION IF EXISTS tour_availability_slots_origin_guard();
-- ALTER TABLE tour_availability DROP CONSTRAINT IF EXISTS tour_availability_slots_origin_check;
-- ALTER TABLE tour_availability DROP COLUMN IF EXISTS slots_origin;
-- COMMIT;
