-- Migration 1569: повтор заявки ИИ-агента по idempotency_key (#4466)
-- Created: 2026-12-22
--
-- Агент, не получивший ответа, зовёт инструмент заявки заново. С ключом
-- повтор возвращает тот же черновик: токен ссылки выводится из ключа
-- (lib/mcp/idempotency), и строку находит уже существующий уникальный
-- token_hash. Нужны две колонки:
--
-- args_fingerprint — отпечаток данных заявки (HMAC с солью сервера). По нему
-- повтор отличается от другой заявки под тем же ключом. Аргументы для этого
-- не годятся: при отправке они стираются.
--
-- request_recorded — записана ли заявка после нажатия «Отправить». TRUE —
-- записана, FALSE — исполнитель отказал (мест нет, маршрут закрыт), NULL —
-- не отправляли или исход неизвестен. Без неё повтор после отказа читался бы
-- как «уже отправлено», а неизвестный исход — как отказ.
--
-- ПД не добавляются: отпечаток необратим, отметка — флаг. Строка живёт
-- столько же, сколько прежде: час от первого вызова до отправки и сутки после неё, повтор срок не двигает.
-- Идемпотентна: IF NOT EXISTS. В комментариях нет точки с запятой (урок 843).

ALTER TABLE mcp_pending_requests
  ADD COLUMN IF NOT EXISTS args_fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS request_recorded BOOLEAN;

COMMENT ON COLUMN mcp_pending_requests.args_fingerprint IS 'Отпечаток данных заявки с idempotency_key (#4466), NULL — ключа не было';
COMMENT ON COLUMN mcp_pending_requests.request_recorded IS 'Записана ли заявка после «Отправить» (#4466): TRUE — да, FALSE — отказ исполнителя, NULL — не отправляли или исход неизвестен';

-- Откат:
-- ALTER TABLE mcp_pending_requests DROP COLUMN IF EXISTS args_fingerprint, DROP COLUMN IF EXISTS request_recorded
