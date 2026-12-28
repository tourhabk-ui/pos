-- Migration 1608: дату тура открыла или подтвердила сама компания — и через какую дверь
-- Created: 2026-12-28
--
-- Цель «к 1 февраля» (ответ владельца 06.12 на вопрос 19) — летние даты,
-- открытые компанией или с её слов. Перепись готовности сезона искала это в
-- журналах: чат («операторские предложения дат»), MAX администратора, миграции.
-- Кабинет на сайте, помощник кабинета, «Календарь» и стоп-продажи в чате,
-- кнопка «Даты» у тура гида и мини-приложение такой записи не вели, и дата,
-- открытая самой компанией, читалась как «кто открыл, не записано». Слово
-- владельца 28.12: «да, начни со списка маршрутов и записи дат».
--
-- company_opened_via — дверь, через которую компания последний раз открыла или
-- подтвердила эту дату:
--   cabinet   — кабинет на сайте (календарь, массовое открытие, даты в карточке
--               тура, «Свои туры» гида);
--   assistant — помощник кабинета («открой даты»);
--   chat      — кнопки чата кабинета («Календарь», «Даты», снятие стоп-продажи);
--   miniapp   — мини-приложение партнёра.
-- NULL — такой записи нет: дату открыли до этой миграции, её открыл чат
-- фразой или администратор (у них свои журналы), импорт или сам Ведар.
--
-- Запись говорит о прошедшем: «компания эту дату открывала или
-- подтверждала». Поэтому поздняя правка другой рукой её не стирает и
-- триггера, в отличие от 1435 и 1543, нет. Кто именно из команды нажал, не
-- пишется: для цели важно, что это компания, а имя сотрудника — лишние
-- данные о человеке.
--
-- Прошлые даты не заполняются: кто их открыл, установить нечем.
--
-- Идемпотентна: IF NOT EXISTS.

BEGIN;

ALTER TABLE tour_availability ADD COLUMN IF NOT EXISTS company_opened_via TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tour_availability_company_opened_via_check') THEN
    ALTER TABLE tour_availability
      ADD CONSTRAINT tour_availability_company_opened_via_check
      CHECK (company_opened_via IS NULL OR company_opened_via IN ('cabinet', 'assistant', 'chat', 'miniapp'));
  END IF;
END $$;

COMMENT ON COLUMN tour_availability.company_opened_via IS
  'Через какую дверь компания последний раз открыла или подтвердила дату: cabinet, assistant, chat, miniapp. NULL — не записано (до 1608, чат фразой и MAX администратора со своими журналами, импорт, Ведар). Поздняя правка запись не стирает.';

COMMIT;

-- Rollback:
-- BEGIN;
-- ALTER TABLE tour_availability DROP CONSTRAINT IF EXISTS tour_availability_company_opened_via_check;
-- ALTER TABLE tour_availability DROP COLUMN IF EXISTS company_opened_via;
-- COMMIT;
