-- 1558: жильё Суточно.ру по Камчатке из открытых фидов Travelpayouts.
--
-- Фаза 1 «актуальные данные о жилье для планера и мест размещения».
-- Только хранение: ни один экран эти таблицы не читает.
--
-- Источник: фид объектов (yrl_searchapp.xml) и фид отелей (hotels.xml)
-- Суточно.ру. Скачивает и разбирает их раннер GitHub Actions
-- (cron-sutochno-lodging.yml), на прод приходит маленький JSON по Камчатке
-- через POST /api/cron/sutochno-lodging.
--
-- Персональные данные не хранятся: блок <sales-agent> (имя арендодателя,
-- agency-id) не читается, телефоны и почта вычищаются из текстов.
-- Фото — только ссылки на CDN Суточно, файлы к себе не копируются.
-- Ссылки — прямые на sutochno.ru, без партнёрской метки (erid пока нет).
--
-- Цена — за сутки при заезде «завтра» от даты сборки фида; хранится вместе
-- с датой фида (price_as_of).
--
-- Запись, пропавшая из свежего фида, не удаляется, а помечается
-- is_active = false (inactive_since).

CREATE TABLE IF NOT EXISTS sutochno_lodging (
  id               BIGSERIAL PRIMARY KEY,
  source           TEXT NOT NULL CHECK (source IN ('objects', 'hotels')),
  external_id      TEXT NOT NULL,
  kind             TEXT,
  title            TEXT,
  stars            SMALLINT,
  town             TEXT,
  feed_city        TEXT,
  region           TEXT,
  address          TEXT,
  lat              DOUBLE PRECISION NOT NULL,
  lng              DOUBLE PRECISION NOT NULL,
  price_per_night  NUMERIC(12, 2),
  currency         TEXT NOT NULL DEFAULT 'RUB',
  price_as_of      DATE NOT NULL,
  rooms_count      INTEGER,
  max_guests       INTEGER,
  area_m2          NUMERIC(8, 1),
  booking_now      BOOLEAN,
  photos           JSONB NOT NULL DEFAULT '[]'::jsonb,
  photos_count     INTEGER NOT NULL DEFAULT 0,
  description      TEXT,
  rooms            JSONB,
  url              TEXT NOT NULL,
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  inactive_since   TIMESTAMPTZ,
  first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_sutochno_lodging_active_town ON sutochno_lodging (is_active, town);
CREATE INDEX IF NOT EXISTS idx_sutochno_lodging_coords ON sutochno_lodging (lat, lng);

COMMENT ON TABLE sutochno_lodging IS
  'Жильё Суточно.ру по Камчатке из открытых фидов (объекты и отели). Без ПД арендодателей. На сайте пока не показывается.';
COMMENT ON COLUMN sutochno_lodging.price_per_night IS
  'Цена за сутки при заезде «завтра» от даты сборки фида (price_as_of). Не цена на даты поездки.';
COMMENT ON COLUMN sutochno_lodging.price_as_of IS
  'Дата сборки фида, из которого взята цена.';
COMMENT ON COLUMN sutochno_lodging.photos IS
  'Ссылки на фото на CDN Суточно (до 10). Файлы не копируются.';

CREATE TABLE IF NOT EXISTS sutochno_feed_runs (
  id               BIGSERIAL PRIMARY KEY,
  feed             TEXT NOT NULL CHECK (feed IN ('objects', 'hotels')),
  status           TEXT NOT NULL CHECK (status IN ('applied', 'skipped')),
  reason           TEXT,
  http_status      INTEGER,
  bytes            BIGINT,
  last_modified    TIMESTAMPTZ,
  generation_date  TEXT,
  feed_date        DATE,
  rows_total       INTEGER,
  rows_kept        INTEGER,
  upserted         INTEGER,
  deactivated      INTEGER,
  dedupe_removed   INTEGER,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sutochno_feed_runs_feed ON sutochno_feed_runs (feed, created_at DESC);

COMMENT ON TABLE sutochno_feed_runs IS
  'Журнал импортов фидов Суточно.ру: применён или пропущен и почему (неполон, резко уменьшился).';
