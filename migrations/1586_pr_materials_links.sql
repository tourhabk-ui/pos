-- 1586: PR-студия — привязка материала к карточкам и честное умолчание линтера.
--
-- 1. is_partner_material: слово «бесплатно» линтер судит только в материалах
--    для партнёров, а признака в строке не было — при одобрении правило нечем
--    было исполнить.
-- 2. linked_tour_ids, linked_place_ids: карточки туров и мест, по которым
--    собраны факты материала. Без них «Поправить» открывал бы текст без его
--    источников.
-- 3. У lint_result снято умолчание «ok: true»: непроверенная строка читалась
--    как чистая (ревью #4645). Результат линтера теперь обязан записать тот,
--    кто пишет строку. Строк в таблице до этого дня код не создавал.
--
-- Повтор ничего не меняет.
-- Номер 1586: 1585 занят открытым PR с текстами мест (#4665).

BEGIN;

ALTER TABLE pr_materials ADD COLUMN IF NOT EXISTS is_partner_material BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pr_materials ADD COLUMN IF NOT EXISTS linked_tour_ids BIGINT[] NOT NULL DEFAULT '{}';
ALTER TABLE pr_materials ADD COLUMN IF NOT EXISTS linked_place_ids TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE pr_materials ALTER COLUMN lint_result DROP DEFAULT;

COMMENT ON COLUMN pr_materials.is_partner_material IS
  'Материал для партнёров: линтер запрещает в нём слово «бесплатно» (1586)';
COMMENT ON COLUMN pr_materials.linked_tour_ids IS
  'Карточки туров, по которым собраны факты материала (1586)';
COMMENT ON COLUMN pr_materials.linked_place_ids IS
  'Карточки мест (ark_id), по которым собраны факты материала (1586)';

COMMIT;
