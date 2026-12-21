-- Migration 1565: журнал заходов — метки ссылки, целевой шаг визита и
-- серверный срез ИИ-краулеров без JS.
-- Created: 2026-12-21
--
-- Сводное ТЗ команды (Сыщик, Гло, Эскиз) 21.12:
--   utm_source / utm_medium / utm_campaign — первые метки визита (first-touch),
--     очищенные lib/analytics/utm; произвольный query в path не пишется.
--   target_step — вид целевого шага этого просмотра: tour / request / kuzmich /
--     max (клик по ссылке в MAX). По визиту видно, дошёл ли переход до цели.
--   ai_crawler_hits_daily — серверный агрегат запросов ИИ-краулеров, которые не
--     исполняют JS и в page_views не попадают: камчатские сутки × семейство ×
--     путь × код ответа × число. Сырые IP и User-Agent не хранятся (152-ФЗ).

BEGIN;

ALTER TABLE page_views ADD COLUMN IF NOT EXISTS utm_source TEXT;
ALTER TABLE page_views ADD COLUMN IF NOT EXISTS utm_medium TEXT;
ALTER TABLE page_views ADD COLUMN IF NOT EXISTS utm_campaign TEXT;
ALTER TABLE page_views ADD COLUMN IF NOT EXISTS target_step TEXT;

COMMENT ON COLUMN page_views.utm_source IS
  'utm_source первого захода визита, очищенный (lib/analytics/utm). NULL — метки не было или строка старше колонки.';
COMMENT ON COLUMN page_views.target_step IS
  'Целевой шаг этого просмотра: tour, request, kuzmich, max. NULL — не целевой.';

CREATE TABLE IF NOT EXISTS ai_crawler_hits_daily (
  day         DATE    NOT NULL,
  ua_family   TEXT    NOT NULL,
  path        TEXT    NOT NULL,
  status_code INTEGER NOT NULL,
  hits        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, ua_family, path, status_code)
);

COMMENT ON TABLE ai_crawler_hits_daily IS
  'Запросы ИИ-краулеров (isAiFamily) по серверному ответу: сутки Камчатки, семейство, путь без параметров, код ответа, число. Без IP и User-Agent (152-ФЗ).';

INSERT INTO _migrations (name)
VALUES ('1565_visit_log_utm_ai_crawlers.sql')
ON CONFLICT (name) DO NOTHING;

COMMIT;

-- Rollback:
-- BEGIN;
-- DROP TABLE IF EXISTS ai_crawler_hits_daily;
-- ALTER TABLE page_views DROP COLUMN IF EXISTS target_step;
-- ALTER TABLE page_views DROP COLUMN IF EXISTS utm_campaign;
-- ALTER TABLE page_views DROP COLUMN IF EXISTS utm_medium;
-- ALTER TABLE page_views DROP COLUMN IF EXISTS utm_source;
-- COMMIT;
