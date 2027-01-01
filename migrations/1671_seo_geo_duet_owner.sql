-- 1671: очередь SEO/GEO — исполнитель Duet и комментарии его issue в задаче.
--
-- Задача с исполнителем duet уходит issue с меткой duet в tourhabk-ui/pos,
-- без упоминания руки: Claude Code её не берёт, её берёт Claude Duet.
-- Комментарии этого issue сервер переносит в task_comments: один комментарий
-- GitHub — одна строка, правка на GitHub меняет текст.
-- Идёт после 1664 (там таблица task_comments и столбцы GitHub).
-- Идемпотентна, без BEGIN/COMMIT. Строки не удаляются и не меняются.

ALTER TABLE seo_geo_tasks DROP CONSTRAINT IF EXISTS seo_geo_tasks_owner_check;
ALTER TABLE seo_geo_tasks ADD CONSTRAINT seo_geo_tasks_owner_check
  CHECK (owner IN ('syschik', 'flo', 'glo', 'eskiz', 'claude', 'duet'));

ALTER TABLE task_comments DROP CONSTRAINT IF EXISTS task_comments_author_check;
ALTER TABLE task_comments ADD CONSTRAINT task_comments_author_check
  CHECK (author IN ('syschik', 'flo', 'glo', 'eskiz', 'claude', 'duet'));

ALTER TABLE task_comments ADD COLUMN IF NOT EXISTS github_comment_id BIGINT;
ALTER TABLE task_comments ADD COLUMN IF NOT EXISTS github_login TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_task_comments_github_comment
  ON task_comments (github_comment_id)
  WHERE github_comment_id IS NOT NULL;

COMMENT ON COLUMN task_comments.github_comment_id IS
  'Комментарий issue на GitHub, из которого перенесена строка. NULL — комментарий написан в админке.';
COMMENT ON COLUMN task_comments.github_login IS
  'Логин автора комментария на GitHub. Только для строк, перенесённых из issue.';
