-- Migration 1567: срок ответа хозяина жилья (#4479)
-- Created: 2026-12-22
--
-- Заявка на жильё без ответа хозяина висела без срока: гость не узнавал, что
-- ответа нет, и другого жилья ему не называли. Срок (lib/stay/owner-silence):
-- 48 часов, а при скором заезде — до полудня дня перед заездом, но не раньше
-- чем через 3 часа. Сам срок не хранится — его считает одно выражение SQL.
--
-- Хранится только сделанное: когда Ведар взялся сообщить гостю и чем кончилось.
--   no_answer_at   — взято в отправку (захват: второй прогон ту же строку не берёт);
--   no_answer_told — max: сообщение принял MAX гостя; page: чата нет или он не
--                    принял, гость увидит на странице заявки; NULL при
--                    заполненном no_answer_at — прогон оборвался (строка
--                    берётся снова через час) или хозяин успел ответить.
-- Ответ хозяина после срока записывается как обычно и главнее этих колонок.

BEGIN;

ALTER TABLE stay_requests
  ADD COLUMN IF NOT EXISTS no_answer_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS no_answer_told TEXT;

ALTER TABLE stay_requests DROP CONSTRAINT IF EXISTS stay_requests_no_answer_told_check;
ALTER TABLE stay_requests ADD CONSTRAINT stay_requests_no_answer_told_check
  CHECK (no_answer_told IS NULL OR (no_answer_told IN ('max', 'page') AND no_answer_at IS NOT NULL));

COMMENT ON COLUMN stay_requests.no_answer_at IS 'Когда Ведар взялся сообщить гостю, что ответа хозяина в срок нет (lib/stay/owner-silence-notice).';
COMMENT ON COLUMN stay_requests.no_answer_told IS 'Чем кончилось: max — сообщение принял MAX гостя, page — гость увидит на странице заявки. NULL при заполненном no_answer_at — отправка оборвалась или хозяин успел ответить.';

COMMIT;

-- Rollback:
-- ALTER TABLE stay_requests DROP CONSTRAINT IF EXISTS stay_requests_no_answer_told_check;
-- ALTER TABLE stay_requests DROP COLUMN IF EXISTS no_answer_told, DROP COLUMN IF EXISTS no_answer_at;
