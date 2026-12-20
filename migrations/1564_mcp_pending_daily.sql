-- Migration 1564: суточный итог черновиков заявок ИИ-агента (#4292)
-- Created: 2026-12-20
--
-- Строки mcp_pending_requests удаляются после срока ссылки (60 минут) или
-- через сутки после отправки (SWEEP_PENDING_SQL). Без накопительной таблицы
-- перепись mcp-census не может посчитать воронку черновиков за окно 30 дней:
-- итог черновиков исчезает вместе со строками.
--
-- При каждой уборке SWEEP_PENDING_SQL удалённые строки складываются сюда
-- по (day, tool, via, is_self) — только счётчики, без ПД и без токенов.
-- Идемпотентна: IF NOT EXISTS. В комментариях нет точки с запятой (урок 843).

CREATE TABLE IF NOT EXISTS mcp_pending_daily (
  day     DATE    NOT NULL,
  tool    TEXT    NOT NULL,
  via     TEXT    NOT NULL DEFAULT 'mcp' CHECK (via IN ('mcp', 'a2a')),
  is_self BOOLEAN NOT NULL DEFAULT FALSE,
  created INT     NOT NULL DEFAULT 0,
  opened  INT     NOT NULL DEFAULT 0,
  sent    INT     NOT NULL DEFAULT 0,
  expired INT     NOT NULL DEFAULT 0,
  PRIMARY KEY (day, tool, via, is_self)
);

CREATE INDEX IF NOT EXISTS mcp_pending_daily_day_idx ON mcp_pending_daily (day DESC);

COMMENT ON TABLE mcp_pending_daily IS
  'Суточные счётчики убранных черновиков mcp_pending_requests (#4292): создано, открыто, отправлено, истекло — по инструменту, протоколу и метке свой, без ПД.';

-- Rollback:
-- DROP TABLE IF EXISTS mcp_pending_daily
