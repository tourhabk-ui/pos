-- Migration 1594: дневная статистика поиска и переходы из ИИ для сводки /hub/admin/seo-geo.
--
-- На проде нет токенов Вебмастера, Search Console и Метрики: дневные точки
-- кладут рутины, у которых токен есть, через POST /api/admin/seo-geo/daily.
-- Дневные значения хранятся отдельно от замеров seo_geo_measurements, где лежат
-- итоги за 28/90 дней, и с ними не смешиваются.
--
-- День, которого источник не отдал, не записывается: отсутствие строки — «нет
-- данных», а не ноль. Покрытие источника (coverage_from..coverage_to) хранится
-- отдельно, чтобы отличить день без показов внутри покрытия от дня вне его.

BEGIN;

CREATE TABLE IF NOT EXISTS seo_geo_search_daily (
  engine        TEXT NOT NULL CHECK (engine IN ('google', 'yandex')),
  day           DATE NOT NULL,
  impressions   INTEGER CHECK (impressions >= 0),
  clicks        INTEGER CHECK (clicks >= 0),
  avg_position  DOUBLE PRECISION CHECK (avg_position >= 0),
  source        TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (engine, day)
);

COMMENT ON TABLE seo_geo_search_daily IS
  'Дневные показы, клики и средняя позиция сайта в Google и Яндексе. Пишут рутины через POST /api/admin/seo-geo/daily.';

CREATE TABLE IF NOT EXISTS seo_geo_search_daily_items (
  engine        TEXT NOT NULL CHECK (engine IN ('google', 'yandex')),
  dimension     TEXT NOT NULL CHECK (dimension IN ('page', 'query')),
  day           DATE NOT NULL,
  item          TEXT NOT NULL,
  impressions   INTEGER CHECK (impressions >= 0),
  clicks        INTEGER CHECK (clicks >= 0),
  avg_position  DOUBLE PRECISION CHECK (avg_position >= 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (engine, dimension, day, item)
);

COMMENT ON TABLE seo_geo_search_daily_items IS
  'Дневные показы и клики по страницам и запросам — для списков растущих и падающих.';

CREATE TABLE IF NOT EXISTS seo_geo_ai_referrals_daily (
  day         DATE NOT NULL,
  source      TEXT NOT NULL,
  visits      INTEGER NOT NULL CHECK (visits >= 0),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (day, source)
);

COMMENT ON TABLE seo_geo_ai_referrals_daily IS
  'Переходы на vedarai.ru из ИИ-ассистентов по дням, счётчик Яндекс Метрики 114292233.';

CREATE TABLE IF NOT EXISTS seo_geo_daily_coverage (
  source_key     TEXT PRIMARY KEY CHECK (source_key IN ('google', 'yandex', 'google_items', 'yandex_items', 'google_pages', 'google_queries', 'yandex_pages', 'yandex_queries', 'metrika_ai')),
  coverage_from  DATE NOT NULL,
  coverage_to    DATE NOT NULL CHECK (coverage_to >= coverage_from),
  note           TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE seo_geo_daily_coverage IS
  'За какие дни источник отдал данные. Внутри покрытия день без строки у Google — день без показов; вне покрытия — нет данных.';

-- Страницы и запросы покрываются отдельно (*_pages, *_queries): если одна из выгрузок
-- не удалась, покрытие второй не выдаётся за покрытие обеих. Ключи *_items — прежние общие.
ALTER TABLE seo_geo_daily_coverage DROP CONSTRAINT IF EXISTS seo_geo_daily_coverage_source_key_check;
ALTER TABLE seo_geo_daily_coverage ADD CONSTRAINT seo_geo_daily_coverage_source_key_check
  CHECK (source_key IN ('google', 'yandex', 'google_items', 'yandex_items', 'google_pages', 'google_queries', 'yandex_pages', 'yandex_queries', 'metrika_ai'));

-- Разрывы покрытия: если новая выгрузка не пересекается с накопленной и не примыкает к ней,
-- прежние отрезки не выбрасываются и пропуск между ними не считается известным.
-- Основная строка хранит отрезок, который кончается позже; остальные отрезки — здесь.
CREATE TABLE IF NOT EXISTS seo_geo_daily_coverage_spans (
  source_key     TEXT NOT NULL,
  coverage_from  DATE NOT NULL,
  coverage_to    DATE NOT NULL CHECK (coverage_to >= coverage_from),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_key, coverage_from)
);

COMMENT ON TABLE seo_geo_daily_coverage_spans IS
  'Все известные отрезки покрытия источника, включая отделённые разрывом. Пропуск между отрезками — нет данных.';

COMMIT;

-- Rollback:
-- DROP TABLE IF EXISTS seo_geo_daily_coverage;
-- DROP TABLE IF EXISTS seo_geo_ai_referrals_daily;
-- DROP TABLE IF EXISTS seo_geo_search_daily_items;
-- DROP TABLE IF EXISTS seo_geo_search_daily;
