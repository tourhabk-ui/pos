-- 1678: календарь занятости (#5013, раздел 4). Партнёр закрывает даты своих
-- туров одним действием — день, период или повтор по дням недели — и с причиной
-- для себя. Закрытие хранится правилом: что закрыл, где и какие даты изменил,
-- чтобы «Открыть снова» сняло только его.
--
-- tour_availability остаётся единственным ответом «закрыта ли дата»: правило лишь
-- помнит, чья это запись. Дату, закрытую Ведаром (closed_by = 'platform'),
-- правило не трогает и в свои не берёт.
--
-- Новая заявка на дату, закрытую партнёром, не записывается ни одной дверью:
-- это держат триггеры на tour_seat_requests и leads. Бронь судит её собственная
-- проверка под замком тура (lib/bookings/reserve, DATE_BLOCKED).
--
-- Идемпотентно: повторный прогон ничего не меняет.

CREATE TABLE IF NOT EXISTS tour_closures (
  -- Номер назначает вызывающий: повтор того же нажатия приходит с тем же номером.
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id   UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  -- draft — выбор в чате, ещё ничего не закрыто; applied — закрыто; cancelled — «Не закрывать».
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applied', 'cancelled')),
  -- all — все туры партнёра на момент закрытия; какие именно — в tour_closure_days.
  scope        TEXT NOT NULL CHECK (scope IN ('all', 'selected')),
  tour_ids     BIGINT[] NOT NULL DEFAULT '{}',
  mode         TEXT NOT NULL CHECK (mode IN ('day', 'period', 'weekly')),
  date_from    DATE,
  date_to      DATE,
  -- 1 — понедельник … 7 — воскресенье.
  weekdays     SMALLINT[] NOT NULL DEFAULT '{}',
  reason       TEXT CHECK (reason IS NULL OR reason IN ('no_seats', 'not_working', 'weather')),
  -- Отпечаток списка заявок, который партнёр видел перед закрытием (чат).
  seen         TEXT,
  created_via  TEXT NOT NULL CHECK (created_via IN ('max', 'telegram', 'miniapp')),
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_at   TIMESTAMPTZ,
  reopened_at  TIMESTAMPTZ,
  CONSTRAINT tour_closures_range CHECK (date_from IS NULL OR date_to IS NULL OR date_to BETWEEN date_from AND date_from + 366),
  CONSTRAINT tour_closures_weekdays CHECK (weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  CONSTRAINT tour_closures_whole CHECK (
    status <> 'applied'
    OR (date_from IS NOT NULL AND date_to IS NOT NULL AND reason IS NOT NULL AND applied_at IS NOT NULL
        AND (mode <> 'weekly' OR cardinality(weekdays) > 0))
  )
);
CREATE INDEX IF NOT EXISTS tour_closures_partner ON tour_closures (partner_id, date_to) WHERE status = 'applied';

CREATE TABLE IF NOT EXISTS tour_closure_days (
  closure_id   UUID NOT NULL REFERENCES tour_closures(id) ON DELETE CASCADE,
  tour_id      BIGINT NOT NULL REFERENCES operator_tours(id) ON DELETE CASCADE,
  date         DATE NOT NULL,
  -- TRUE — дату закрыло это правило; FALSE — она уже была закрыта, и «Открыть снова» её не откроет.
  wrote        BOOLEAN NOT NULL,
  released_at  TIMESTAMPTZ,
  PRIMARY KEY (closure_id, tour_id, date)
);
CREATE INDEX IF NOT EXISTS tour_closure_days_active ON tour_closure_days (tour_id, date) WHERE released_at IS NULL;

-- Дату открыли другой дверью (кабинет, чат, помощник) — правило её больше не держит.
CREATE OR REPLACE FUNCTION tour_closure_days_follow_open() RETURNS trigger AS $$
BEGIN
  UPDATE tour_closure_days SET released_at = NOW()
   WHERE tour_id = OLD.operator_tour_id AND date = OLD.date AND released_at IS NULL;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_tour_closure_days_opened ON tour_availability;
CREATE TRIGGER trigger_tour_closure_days_opened
  AFTER UPDATE OF is_cancelled ON tour_availability
  FOR EACH ROW WHEN (OLD.is_cancelled IS TRUE AND NEW.is_cancelled IS NOT TRUE)
  EXECUTE FUNCTION tour_closure_days_follow_open();
DROP TRIGGER IF EXISTS trigger_tour_closure_days_removed ON tour_availability;
CREATE TRIGGER trigger_tour_closure_days_removed
  AFTER DELETE ON tour_availability
  FOR EACH ROW WHEN (OLD.is_cancelled IS TRUE)
  EXECUTE FUNCTION tour_closure_days_follow_open();

-- Задевает ли поездка с p_start день, закрытый партнёром. Длина поездки — то же
-- правило, что tourDurationDays (lib/bookings/duration). Замок строки тура ждёт
-- закрытие, которое идёт сейчас: после ожидания читается уже новый календарь.
CREATE OR REPLACE FUNCTION tour_trip_hits_partner_closure(p_tour BIGINT, p_start DATE) RETURNS BOOLEAN AS $$
DECLARE
  v_days INTEGER;
BEGIN
  SELECT CASE WHEN ot.multi_day_count > 1 THEN ot.multi_day_count
              WHEN ot.duration_hours >= 24 THEN CEIL(ot.duration_hours / 24.0)::int
              ELSE 1 END
    INTO v_days
    FROM operator_tours ot WHERE ot.id::text = p_tour::text FOR KEY SHARE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  RETURN EXISTS (
    SELECT 1 FROM tour_availability ta
     WHERE ta.operator_tour_id = p_tour AND ta.date BETWEEN p_start AND p_start + (v_days - 1)
       AND ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE AND ta.closed_by IS DISTINCT FROM 'platform');
END;
$$ LANGUAGE plpgsql VOLATILE;

CREATE OR REPLACE FUNCTION tour_seat_requests_closed_date() RETURNS trigger AS $$
BEGIN
  IF tour_trip_hits_partner_closure(NEW.tour_id, NEW.tour_date) THEN
    RAISE EXCEPTION 'дата тура закрыта партнёром' USING ERRCODE = 'TD001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_tour_seat_requests_closed_date ON tour_seat_requests;
CREATE TRIGGER trigger_tour_seat_requests_closed_date
  BEFORE INSERT ON tour_seat_requests
  FOR EACH ROW EXECUTE FUNCTION tour_seat_requests_closed_date();

-- У заявки тур и дата лежат в source_data; испорченное значение — не дата тура, и судить нечего.
CREATE OR REPLACE FUNCTION leads_tour_closed_date() RETURNS trigger AS $$
DECLARE
  v_date DATE;
BEGIN
  BEGIN
    v_date := (NEW.source_data->>'date')::date;
  EXCEPTION WHEN data_exception THEN
    RETURN NEW;
  END;
  IF tour_trip_hits_partner_closure((NEW.source_data->>'tour_id')::bigint, v_date) THEN
    RAISE EXCEPTION 'дата тура закрыта партнёром' USING ERRCODE = 'TD001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_leads_tour_closed_date ON leads;
CREATE TRIGGER trigger_leads_tour_closed_date
  BEFORE INSERT ON leads
  FOR EACH ROW WHEN (
    NEW.source_data->>'tour_id' ~ '^[0-9]{1,18}$'
    AND NEW.source_data->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  )
  EXECUTE FUNCTION leads_tour_closed_date();

-- Бот ждёт даты закрытия текстом («с 12 по 15 января») — то же ожидание, что у поиска и переноса.
ALTER TABLE chat_cabinet_waits DROP CONSTRAINT IF EXISTS chat_cabinet_waits_purpose_check;
ALTER TABLE chat_cabinet_waits ADD CONSTRAINT chat_cabinet_waits_purpose_check
  CHECK (purpose IN ('client_search', 'reschedule_dates', 'closure_dates'));
ALTER TABLE chat_cabinet_waits ADD COLUMN IF NOT EXISTS closure_id UUID
  REFERENCES tour_closures(id) ON DELETE CASCADE;
