-- Migration 1523: учёт черновиков заявок ИИ-агента в воронке (#3951)
-- Created: 2026-11-30
--
-- Воронка до заявки считает шаги черновика агента: собран, открыт человеком,
-- отправлен, истёк (lib/funnel/steps, agent_draft_*). Шаг «открыт» пишется
-- один раз на черновик, а страница /confirm читает его на каждой загрузке.
-- Отметка opened_at ставится тем же запросом, что ищет черновик без неё
-- (UPDATE ... WHERE opened_at IS NULL RETURNING) — повторная загрузка второго
-- события не даёт.
--
-- is_self — черновик собран вызовом владельца (метка ?self= в MCP). Без неё
-- проверки владельца шли бы в общую цифру черновиков: и при открытии, и при
-- истечении строка уже не знает, кто её собрал.
--
-- ПД не добавляются: обе колонки — отметка времени и флаг.
-- Идемпотентна: IF NOT EXISTS. В комментариях нет точки с запятой (урок 843).

ALTER TABLE mcp_pending_requests
  ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_self   BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN mcp_pending_requests.opened_at IS 'Когда человек впервые открыл черновик на /confirm (#3951) — шаг воронки agent_draft_opened пишется один раз';
COMMENT ON COLUMN mcp_pending_requests.is_self IS 'Черновик собран вызовом владельца (?self=) — в учёте воронки отдельно от общей цифры (#3951)';

-- Откат:
-- ALTER TABLE mcp_pending_requests DROP COLUMN IF EXISTS opened_at, DROP COLUMN IF EXISTS is_self
