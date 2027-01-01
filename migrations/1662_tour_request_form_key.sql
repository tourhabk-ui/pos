-- Migration 1662: ключ повтора заявки с формы тура (#5012)
-- Created: 2027-01-01
--
-- Повтор той же отправки (ответ потерялся) не должен создавать вторую заявку.
-- Ключ лежит в source_data.form_key, отпечаток полей — в form_fp. ПД в ключе нет.
-- Уникальный индекс ловит гонку двух одинаковых отправок. Идемпотентна.

CREATE UNIQUE INDEX IF NOT EXISTS leads_form_key_uq
  ON leads ((source_data->>'form_key'))
  WHERE source_data->>'form_key' IS NOT NULL;

-- Откат:
-- DROP INDEX IF EXISTS leads_form_key_uq
