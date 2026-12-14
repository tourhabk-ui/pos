-- 1557: 235-ФЗ — сведения гида / инструктора-проводника из единого федерального реестра.
--
-- С 01.03.2027 (235-ФЗ от 04.07.2026, ст. 1 — новые части ст. 4.5 и ст. 4.6
-- 132-ФЗ) любое размещение в интернете информации об услугах экскурсовода
-- (гида), гида-переводчика или инструктора-проводника, в том числе на
-- агрегаторах, обязано содержать ФИО, уникальный номер записи в едином
-- федеральном реестре и ссылку на эту запись; для инструктора-проводника —
-- ещё вид и категорию сложности маршрута, по которому он аттестован.
-- Владелец агрегатора проверяет наличие ссылки и совпадение сведений и
-- прекращает показ при несоответствии.
--
-- Миграция только ДОБАВЛЯЕТ пустые колонки: ни одна существующая карточка
-- партнёра, цена или текст не меняется. Пусто — значит пусто (номеров не
-- выдумываем). Логика показа — lib/guides/registry-235fz.ts.
--
--   guide_reg_kind            — 'guide' (реестр экскурсоводов (гидов) и
--                              гидов-переводчиков) | 'instructor' (реестр
--                              инструкторов-проводников); NULL — не указано;
--   guide_reg_number          — уникальный номер записи в реестре;
--   guide_reg_url             — ссылка на запись (https);
--   guide_reg_route_kind      — вид туристского маршрута (только инструктор);
--   guide_reg_route_category  — категория сложности маршрута (только инструктор);
--   guide_reg_verified        — администратор сверил сведения с реестром
--                              («проверено в реестре»);
--   guide_reg_checked_at / guide_reg_checked_by — когда и кто сверил.
--
-- Идемпотентна: ADD COLUMN IF NOT EXISTS, CHECK через pg_constraint.

ALTER TABLE partners ADD COLUMN IF NOT EXISTS guide_reg_kind           TEXT;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS guide_reg_number         TEXT;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS guide_reg_url            TEXT;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS guide_reg_route_kind     TEXT;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS guide_reg_route_category TEXT;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS guide_reg_verified       BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS guide_reg_checked_at     TIMESTAMPTZ;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS guide_reg_checked_by     UUID REFERENCES users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'partners_registry_kind_check'
  ) THEN
    ALTER TABLE partners
      ADD CONSTRAINT partners_registry_kind_check
      CHECK (guide_reg_kind IS NULL OR guide_reg_kind IN ('guide', 'instructor'));
  END IF;
END $$;

COMMENT ON COLUMN partners.guide_reg_kind IS
  '235-ФЗ: какой федеральный реестр — guide (экскурсоводы/гиды и гиды-переводчики) или instructor (инструкторы-проводники). NULL — не указано.';
COMMENT ON COLUMN partners.guide_reg_number IS
  '235-ФЗ: уникальный номер записи в едином федеральном реестре. NULL — не указан.';
COMMENT ON COLUMN partners.guide_reg_url IS
  '235-ФЗ: ссылка на запись в едином федеральном реестре (https). NULL — не указана.';
COMMENT ON COLUMN partners.guide_reg_route_kind IS
  '235-ФЗ: вид туристского маршрута, по которому аттестован инструктор-проводник.';
COMMENT ON COLUMN partners.guide_reg_route_category IS
  '235-ФЗ: категория сложности туристского маршрута инструктора-проводника.';
COMMENT ON COLUMN partners.guide_reg_verified IS
  '235-ФЗ: администратор Ведара сверил сведения с записью реестра («проверено в реестре»).';
COMMENT ON COLUMN partners.guide_reg_checked_at IS
  '235-ФЗ: когда администратор последний раз сверил сведения с реестром.';
