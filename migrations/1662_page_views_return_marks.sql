-- Migration 1662: возврат людей без идентификатора (#4945, решение 01.01).
-- Created: 2027-01-01
--
-- Браузер сам помнит на устройстве день первого и день прошлого визита и с
-- первым просмотром визита присылает два грубых ярлыка
-- (lib/analytics/return-visit): через сколько вернулся и неделя первого визита.
-- Ни дат, ни идентификатора, ни хэша сюда не приходит: связать два визита в
-- одного человека по этим колонкам нельзя. У прочих просмотров визита — NULL.

ALTER TABLE page_views ADD COLUMN IF NOT EXISTS return_bucket VARCHAR(12);
ALTER TABLE page_views ADD COLUMN IF NOT EXISTS cohort_week VARCHAR(8);

COMMENT ON COLUMN page_views.return_bucket IS
  'Первый просмотр визита: new, same_day, d1_7, d8_30, d30_plus или unknown (хранилище браузера закрыто). NULL — не первый просмотр визита или строка старше колонки.';
COMMENT ON COLUMN page_views.cohort_week IS
  'ISO-неделя первого визита этого браузера (2027-W01), только у первого просмотра визита. Не дата и не идентификатор.';
