-- 1672: перенос выезда партнёром (#5013). Партнёр предлагает туристам выезда
-- две-три другие даты, турист выбирает кнопкой, и выбор приходит партнёру
-- новой заявкой «на перенос»: новая дата записывается только после его ответа.
--
-- Своих статусов у исходной заявки и брони перенос не меняет: связь с ними —
-- пара «род + номер» (source_kind, source_id), дата меняется в их строке только
-- при подтверждении партнёром.
--
-- Идемпотентно: повторный прогон ничего не меняет.

CREATE TABLE IF NOT EXISTS departure_reschedule_offers (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id       UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  tour_id          BIGINT NOT NULL REFERENCES operator_tours(id) ON DELETE CASCADE,
  original_date    DATE NOT NULL,
  -- Предложение одному туристу («Другая дата» в ответ на его заявку на перенос).
  only_source_kind TEXT CHECK (only_source_kind IS NULL OR only_source_kind IN ('booking', 'seat_request', 'lead')),
  only_source_id   TEXT,
  -- Причина словами, как её видят партнёр и турист.
  reason           TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 600),
  -- Снимок проверки обстановки на момент предложения: предупреждения с источником
  -- и что проверить не удалось (lib/trips/departure-warnings).
  warning_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  alt_dates        DATE[] NOT NULL DEFAULT '{}',
  -- Какие из предложенных дат сами под предупреждением: турист видит пометку.
  alt_warned       DATE[] NOT NULL DEFAULT '{}',
  status           TEXT NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'sending', 'sent', 'partially_sent', 'error', 'superseded', 'cancelled')),
  created_via      TEXT NOT NULL CHECK (created_via IN ('max', 'telegram', 'miniapp', 'site')),
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at          TIMESTAMPTZ,
  CONSTRAINT departure_reschedule_offers_source_pair CHECK ((only_source_kind IS NULL) = (only_source_id IS NULL)),
  CONSTRAINT departure_reschedule_offers_dates_max CHECK (cardinality(alt_dates) <= 3),
  CONSTRAINT departure_reschedule_offers_dates_sent CHECK (
    status IN ('draft', 'cancelled', 'superseded') OR cardinality(alt_dates) BETWEEN 2 AND 3
  )
);

-- Один черновик на выезд (или на одного туриста): повторное «Перенести выезд»
-- продолжает начатое, а не плодит черновики.
CREATE UNIQUE INDEX IF NOT EXISTS departure_reschedule_offers_one_draft
  ON departure_reschedule_offers (partner_id, tour_id, original_date, COALESCE(only_source_kind, ''), COALESCE(only_source_id, ''))
  WHERE status = 'draft';
CREATE INDEX IF NOT EXISTS departure_reschedule_offers_departure
  ON departure_reschedule_offers (tour_id, original_date, created_at DESC);

CREATE TABLE IF NOT EXISTS departure_reschedule_recipients (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id        UUID NOT NULL REFERENCES departure_reschedule_offers(id) ON DELETE CASCADE,
  -- Непрозрачный номер для кнопок туриста: по нему не узнать ни заявку, ни тур.
  token           UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  source_kind     TEXT NOT NULL CHECK (source_kind IN ('booking', 'seat_request', 'lead')),
  source_id       TEXT NOT NULL,
  channel         TEXT CHECK (channel IS NULL OR channel IN ('max', 'telegram')),
  chat_id         TEXT,
  delivery        TEXT NOT NULL DEFAULT 'pending' CHECK (delivery IN ('pending', 'sent', 'failed', 'no_channel')),
  attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error      TEXT,
  claimed_until   TIMESTAMPTZ,
  delivered_at    TIMESTAMPTZ,
  -- Ответ туриста: дата из предложения или «не смогу в эти даты».
  answer          TEXT CHECK (answer IS NULL OR answer IN ('date', 'cannot')),
  answer_date     DATE,
  answered_at     TIMESTAMPTZ,
  answered_via    TEXT CHECK (answered_via IS NULL OR answered_via IN ('max', 'telegram', 'page')),
  -- Предложение заменено новым: ответ на него заявки уже не создаёт.
  superseded_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT departure_reschedule_recipients_one_per_source UNIQUE (offer_id, source_kind, source_id),
  CONSTRAINT departure_reschedule_recipients_chat_pair CHECK ((channel IS NULL) = (chat_id IS NULL)),
  CONSTRAINT departure_reschedule_recipients_answer_date CHECK ((answer IS NOT DISTINCT FROM 'date') = (answer_date IS NOT NULL)),
  CONSTRAINT departure_reschedule_recipients_answered CHECK ((answer IS NULL) = (answered_at IS NULL))
);
CREATE INDEX IF NOT EXISTS departure_reschedule_recipients_source
  ON departure_reschedule_recipients (source_kind, source_id, created_at DESC);
CREATE INDEX IF NOT EXISTS departure_reschedule_recipients_due
  ON departure_reschedule_recipients (created_at) WHERE delivery IN ('pending', 'failed');

-- Новая заявка типа «перенос»: рождается ответом туриста, ждёт партнёра во «Входящих».
CREATE TABLE IF NOT EXISTS departure_reschedule_requests (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id        UUID NOT NULL UNIQUE REFERENCES departure_reschedule_recipients(id) ON DELETE CASCADE,
  partner_id          UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  tour_id             BIGINT NOT NULL REFERENCES operator_tours(id) ON DELETE CASCADE,
  source_kind         TEXT NOT NULL CHECK (source_kind IN ('booking', 'seat_request', 'lead')),
  source_id           TEXT NOT NULL,
  from_date           DATE NOT NULL,
  -- NULL — турист ответил «не смогу в эти даты»: нужен ответ партнёра.
  to_date             DATE,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'superseded')),
  decided_at          TIMESTAMPTZ,
  decided_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_via         TEXT CHECK (decided_via IS NULL OR decided_via IN ('max', 'telegram', 'miniapp', 'site')),
  partner_notified_at TIMESTAMPTZ,
  -- Сообщение туристу «дата подтверждена» — один раз, с добивкой до пяти попыток.
  tourist_notified_at TIMESTAMPTZ,
  tourist_attempts    INTEGER NOT NULL DEFAULT 0 CHECK (tourist_attempts >= 0),
  claimed_until       TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT departure_reschedule_requests_confirmed_has_date CHECK (status <> 'confirmed' OR to_date IS NOT NULL),
  CONSTRAINT departure_reschedule_requests_decided CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE INDEX IF NOT EXISTS departure_reschedule_requests_partner
  ON departure_reschedule_requests (partner_id, status, created_at DESC);

-- Бот ждёт даты текстом («6, 7 и 9 января») — то же ожидание, что у поиска клиента.
ALTER TABLE chat_cabinet_waits DROP CONSTRAINT IF EXISTS chat_cabinet_waits_purpose_check;
ALTER TABLE chat_cabinet_waits ADD CONSTRAINT chat_cabinet_waits_purpose_check
  CHECK (purpose IN ('client_search', 'reschedule_dates'));
ALTER TABLE chat_cabinet_waits ADD COLUMN IF NOT EXISTS offer_id UUID
  REFERENCES departure_reschedule_offers(id) ON DELETE CASCADE;

