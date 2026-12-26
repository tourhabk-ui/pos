-- 1593: PR-студия — исправление записей реестра повторной загрузкой списка.
-- Created: 2026-12-26
--
-- Слово владельца 26.12: «Доработай PR-студию…» — разбор publications-list.md
-- ошибся в метках, площадках и заголовках, а повторная загрузка записи не меняла.
--
-- utm_sets        — все наборы меток публикации. Колонки utm_source, utm_medium и
--                   utm_campaign вмещали один набор; они остаются как были в 1582,
--                   но студия их больше не пишет и не читает.
-- platform_label  — как площадка названа в списке: имя каталога, пояснение в скобках.
-- import_snapshot — что в запись положила последняя загрузка списка. Поле, которое
--                   с тех пор стало другим, правил человек: загрузка его не трогает.
-- title NULL      — заголовка в списке нет. Раньше сюда попадало имя площадки.
-- status          — «на модерации» и «запланировано» отдельно от «ждёт одобрения»:
--                   одобрения ждут у нас, а модерации — на чужой площадке.
--
-- У записей, которых после первой загрузки никто не менял (updated_at = created_at),
-- снимок — их нынешние значения. Остальным снимок не ставится: что в них правлено
-- руками, неизвестно, и загрузка их не изменит.
--
-- IDEMPOTENT: повторный прогон ничего не меняет.

BEGIN;

ALTER TABLE pr_publications
  ADD COLUMN IF NOT EXISTS utm_sets JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS platform_label TEXT,
  ADD COLUMN IF NOT EXISTS import_snapshot JSONB;

ALTER TABLE pr_publications ALTER COLUMN title DROP NOT NULL;

ALTER TABLE pr_publications DROP CONSTRAINT IF EXISTS pr_publications_utm_sets_is_array;
ALTER TABLE pr_publications ADD CONSTRAINT pr_publications_utm_sets_is_array
  CHECK (jsonb_typeof(utm_sets) = 'array');

ALTER TABLE pr_publications DROP CONSTRAINT IF EXISTS pr_publications_status_check;
ALTER TABLE pr_publications ADD CONSTRAINT pr_publications_status_check
  CHECK (status IN ('idea', 'draft', 'pending_approval', 'approved', 'scheduled', 'moderation', 'published', 'archived'));

UPDATE pr_publications
   SET utm_sets = jsonb_build_array(jsonb_build_object('source', utm_source, 'medium', utm_medium, 'campaign', utm_campaign))
 WHERE utm_sets = '[]'::jsonb
   AND import_snapshot IS NULL
   AND (utm_source IS NOT NULL OR utm_campaign IS NOT NULL);

UPDATE pr_publications
   SET import_snapshot = jsonb_build_object(
         'title', title, 'platform', platform, 'status', status,
         'date', to_char(COALESCE(published_at, planned_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD'),
         'url', url, 'canonicalUrl', canonical_url, 'utmSets', utm_sets)
 WHERE import_snapshot IS NULL
   AND source_key LIKE 'publications-list:%'
   AND updated_at = created_at;

COMMENT ON COLUMN pr_publications.utm_sets IS
  'Все наборы меток публикации: [{source, medium, campaign}]. NULL в поле — метка в списке не записана (1593)';
COMMENT ON COLUMN pr_publications.utm_source IS 'Прежний единственный набор меток (1582). Не пишется и не читается с 1593 — см. utm_sets';
COMMENT ON COLUMN pr_publications.utm_medium IS 'Прежний единственный набор меток (1582). Не пишется и не читается с 1593 — см. utm_sets';
COMMENT ON COLUMN pr_publications.utm_campaign IS 'Прежний единственный набор меток (1582). Не пишется и не читается с 1593 — см. utm_sets';
COMMENT ON COLUMN pr_publications.platform_label IS 'Как площадка названа в списке публикаций (1593)';
COMMENT ON COLUMN pr_publications.import_snapshot IS
  'Значения, которые в запись положила последняя загрузка списка; отличие от них — ручная правка (1593)';
COMMENT ON COLUMN pr_publications.planned_at IS
  'Дата неопубликованной записи: план выхода или день подачи на модерацию (1593)';

COMMIT;
