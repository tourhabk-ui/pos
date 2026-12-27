-- Migration 1601: сколько вызовов срезал лимит MCP
-- Created: 2026-12-27
--
-- Отказ по лимиту пишется в журнал одной строкой в минуту на адрес, чтобы
-- флуд не стал записью в базу. Поэтому панель и перепись видели «один отказ»
-- и там, где за минуту было отказано сорок раз (#4722). Число срезанных
-- вызовов теперь лежит в самой строке; NULL — строка писалась до этой
-- миграции или отказ в окне был один.

BEGIN;

ALTER TABLE mcp_tool_calls ADD COLUMN IF NOT EXISTS cut_calls INT;

COMMIT;

-- Rollback:
-- BEGIN;
-- ALTER TABLE mcp_tool_calls DROP COLUMN IF EXISTS cut_calls;
-- COMMIT;
