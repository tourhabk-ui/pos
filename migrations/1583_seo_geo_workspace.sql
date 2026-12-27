-- Migration 1583: рабочее место Сыщика — журнал замеров SEO/GEO и задачи.
-- Created: 2026-12-26
--
-- Слово владельца 26.12 («Берём Вариант 1»), docs/agents/SEO_GEO_WORKSPACE.md §4.2.
-- Номера 1581 и 1582 заняты открытыми PR #4634 и #4645.
--
-- Замер: одна строка на (движок, день, язык, хэш набора вопросов). «Не
-- измерено» — статус с причиной, а не нули: CHECK не пускает числа в такую строку.
-- Задача: одна открытая на причину, движок и цель. «Готово» — только с замером, кроме
-- not_crawled: её проверяет журнал обхода ai_crawler_hits_daily.

BEGIN;

CREATE TABLE IF NOT EXISTS seo_geo_measurements (
  id                  SERIAL PRIMARY KEY,
  kind                TEXT NOT NULL CHECK (kind IN ('search', 'ai')),
  measured_on         DATE NOT NULL,
  engine              TEXT NOT NULL,
  lang                TEXT CHECK (lang IN ('ru', 'en', 'zh')),
  question_set_sha256 TEXT,
  capture_path        TEXT NOT NULL,
  repeats             INTEGER CHECK (repeats > 0),
  web_search          BOOLEAN,
  model               TEXT,
  location_note       TEXT,
  window_days         INTEGER CHECK (window_days > 0),
  status              TEXT NOT NULL CHECK (status IN ('measured', 'not_measured')),
  status_reason       TEXT,
  impressions         INTEGER,
  clicks              INTEGER,
  avg_position        DOUBLE PRECISION,
  answers_total       INTEGER,
  cited_domain        INTEGER,
  cited_link          INTEGER,
  brand_name_only     INTEGER,
  questions_total     INTEGER,
  questions_any       INTEGER,
  questions_all       INTEGER,
  wilson_low          DOUBLE PRECISION,
  wilson_high         DOUBLE PRECISION,
  items               JSONB,
  source_routine      TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT seo_geo_measurements_not_measured_has_no_numbers CHECK (
    status = 'measured'
    OR (status_reason IS NOT NULL AND impressions IS NULL AND clicks IS NULL AND answers_total IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_seo_geo_measurements_key
  ON seo_geo_measurements (engine, measured_on, COALESCE(lang, ''), COALESCE(question_set_sha256, ''));

COMMENT ON TABLE seo_geo_measurements IS
  'Замеры видимости Ведара в поиске и ответах ИИ. Пишут рутины через POST /api/admin/seo-geo/measurements; счёт по ответам делает сервер.';
COMMENT ON COLUMN seo_geo_measurements.web_search IS
  'Искал ли ИИ в интернете. FALSE — отвечал по памяти, отсутствие Ведара там не промах; NULL — неизвестно или замер поиска.';
COMMENT ON COLUMN seo_geo_measurements.items IS
  'Сырьё: {pages, queries} у поиска, {answers} у ИИ. Телефоны и почты закрыты redactPII.';

CREATE TABLE IF NOT EXISTS seo_geo_tasks (
  id                       SERIAL PRIMARY KEY,
  measurement_id           INTEGER REFERENCES seo_geo_measurements(id) ON DELETE SET NULL,
  engine                   TEXT,
  target_url               TEXT,
  target_query             TEXT,
  reason                   TEXT NOT NULL CHECK (reason IN ('low_ctr', 'not_crawled', 'ai_miss', 'other')),
  details                  JSONB NOT NULL DEFAULT '{}'::jsonb,
  owner                    TEXT NOT NULL DEFAULT 'syschik' CHECK (owner IN ('syschik', 'flo', 'glo', 'eskiz')),
  status                   TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'unchecked')),
  check_after              DATE,
  closed_by_measurement_id INTEGER REFERENCES seo_geo_measurements(id) ON DELETE RESTRICT,
  notes                    TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT seo_geo_tasks_has_target CHECK (target_url IS NOT NULL OR target_query IS NOT NULL),
  CONSTRAINT seo_geo_tasks_done_is_checked CHECK (
    status <> 'done' OR reason = 'not_crawled' OR closed_by_measurement_id IS NOT NULL
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_seo_geo_tasks_open
  ON seo_geo_tasks (reason, COALESCE(engine, ''), COALESCE(target_url, ''), COALESCE(target_query, ''))
  WHERE status = 'open';

COMMENT ON TABLE seo_geo_tasks IS
  'Очередь задач Сыщика: заводит сервер при записи замера либо человек/рутина через POST /api/admin/seo-geo/tasks.';

COMMIT;

-- Rollback:
-- DROP TABLE IF EXISTS seo_geo_tasks;
-- DROP TABLE IF EXISTS seo_geo_measurements;
