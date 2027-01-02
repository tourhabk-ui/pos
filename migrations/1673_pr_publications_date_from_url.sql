-- 1673: PR-студия — дата у старых записей, где её называет сам адрес (#5056).
-- Created: 2027-01-02
--
-- У 148 записей реестра нет даты, и аналитика держит их как «без даты».
-- Дата ставится только там, где адрес называет её однозначно:
--   * пост X: старшие биты номера — миллисекунды публикации, их ставит сам X;
--   * WordPress: день стоит в пути, /2026/11/15/ (только настоящие дни: 31 февраля
--     уронило бы приведение к дате).
-- Правило то же, что у записи новых публикаций, — dateFromUrl
-- (lib/pr-studio/publications-import.ts). Остальные записи остаются без даты.
--
-- Не трогаются неопубликованные записи, записи с датой и те, где дата в снимке
-- загрузки была, а в записи её нет: её убрал человек.
--
-- IDEMPOTENT: у заполненной записи дата уже есть, повтор ничего не меняет.

BEGIN;

WITH from_url AS (
  SELECT id,
         CASE
           WHEN url ~* '^https?://(www\.|mobile\.)?(x|twitter)\.com/[^/?#]+(/[^/?#]+)?/status/[12][0-9]{18}([^0-9]|$)'
             THEN (to_timestamp(((substring(url FROM '/status/([12][0-9]{18})')::bigint >> 22) + 1288834974657) / 1000.0)
                   AT TIME ZONE 'Asia/Kamchatka')::date
           WHEN url ~ '/20[0-9]{2}/((0[1-9]|1[0-2])/(0[1-9]|1[0-9]|2[0-8])|(0[13-9]|1[0-2])/(29|30)|(0[13578]|1[02])/31)/'
             -- Тем же образцом, что и проверка: первый похожий отрезок мог быть 31 февраля.
             THEN replace(substring(url FROM '/(20[0-9]{2}/(?:(?:0[1-9]|1[0-2])/(?:0[1-9]|1[0-9]|2[0-8])|(?:0[13-9]|1[0-2])/(?:29|30)|(?:0[13578]|1[02])/31))/'), '/', '-')::date
         END AS day
    FROM pr_publications
   WHERE status = 'published'
     AND published_at IS NULL
     AND planned_at IS NULL
     AND url IS NOT NULL
     AND (import_snapshot IS NULL OR import_snapshot->>'date' IS NULL)
)
UPDATE pr_publications p
   SET published_at = f.day::timestamp AT TIME ZONE 'Asia/Kamchatka',
       import_snapshot = CASE WHEN p.import_snapshot IS NULL THEN NULL
                              ELSE jsonb_set(p.import_snapshot, '{date}', to_jsonb(f.day::text)) END,
       updated_at = NOW()
  FROM from_url f
 WHERE f.id::text = p.id::text
   AND f.day BETWEEN DATE '2025-01-01' AND (NOW() AT TIME ZONE 'Asia/Kamchatka')::date;

COMMIT;
