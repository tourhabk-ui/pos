-- Migration 1660: суточный итог по программам ИИ-агентов (#4947)
-- Created: 2027-01-01
--
-- Имя программы из рукопожатия MCP (mcp_clients) живёт 90 суток, затем
-- уборка сроков его удаляет, и сравнить «кто возвращается» с прошлым кварталом
-- становится нечем. Здесь остаётся итог камчатских суток: программа, инструмент
-- и числа. Хэша вызывающего, адреса и текста нет.
--
-- client = '' — программа не представилась. empty_calls IS NULL — пустой ответ
-- у этого инструмента или в эти сутки не различался, это не ноль.
--
-- agent_clients_days — какие сутки посчитаны и по какому правилу отсева проверок.
-- Суток здесь нет — «не посчитано», а не «никто не приходил».
-- Идемпотентна: IF NOT EXISTS. В комментариях нет точки с запятой (урок 843).

CREATE TABLE IF NOT EXISTS agent_clients_daily (
  day         DATE        NOT NULL,
  via         TEXT        NOT NULL CHECK (via IN ('mcp', 'a2a')),
  client      VARCHAR(64) NOT NULL DEFAULT '',
  tool        VARCHAR(64) NOT NULL,
  calls       INT         NOT NULL,
  ok_calls    INT         NOT NULL,
  empty_calls INT,
  PRIMARY KEY (day, via, client, tool)
);

CREATE TABLE IF NOT EXISTS agent_clients_days (
  day        DATE        PRIMARY KEY,
  rule_id    VARCHAR(32) NOT NULL,
  counted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE agent_clients_daily IS
  'Суточный итог внешних ИИ-программ MCP и A2A (#4947): программа, инструмент, вызовы, успешные, пустые. Без хэша вызывающего и без ПД';
COMMENT ON TABLE agent_clients_days IS
  'Посчитанные камчатские сутки итога agent_clients_daily: нет строки — не посчитано, а не ноль (#4947)';

-- Rollback:
-- DROP TABLE IF EXISTS agent_clients_daily, agent_clients_days
