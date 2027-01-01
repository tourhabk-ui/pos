-- 1664: очередь SEO/GEO — исполнитель Клод, связь с GitHub и комментарии команды (#5004).
--
-- Групповые чаты ботов закрываются. Задача с исполнителем claude уходит
-- issue в tourhabk-ui/pos, когда есть место в суточном пределе руки.
-- Существующие строки не рассылаются: новых значений у них нет.
-- Идемпотентна, без BEGIN/COMMIT. Дубли не удаляются: если они есть, миграция
-- останавливается и называет число групп.

ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS github_issue_number INTEGER;
ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS github_issue_url TEXT;
ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS github_issue_created_at TIMESTAMPTZ;
ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS github_attempt_at TIMESTAMPTZ;
ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS github_dispatch_error TEXT;
ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS github_skip_comment_id BIGINT;
ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS github_nudged_skip_id BIGINT;
ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS dispatch_generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seo_geo_tasks ADD COLUMN IF NOT EXISTS closed_by_pr_url TEXT;

COMMENT ON COLUMN seo_geo_tasks.github_issue_number IS
  'Номер issue в tourhabk-ui/pos. Один на задачу за всё время. NULL — issue ещё не создан.';
COMMENT ON COLUMN seo_geo_tasks.github_issue_url IS
  'Ссылка на этот issue. Пишет сервер после ответа GitHub, клиент задать не может.';
COMMENT ON COLUMN seo_geo_tasks.github_attempt_at IS
  'Когда сервер начал отправку в GitHub. Если номер не сохранился, следующая попытка сначала ищет маркер задачи среди issue.';
COMMENT ON COLUMN seo_geo_tasks.github_dispatch_error IS
  'Почему задача ждёт, без секретов и без текста ответа GitHub. NULL — ожидания нет.';
COMMENT ON COLUMN seo_geo_tasks.github_skip_comment_id IS
  'Комментарий GitHub Actions «Рука не запущена», после которого задачу снова поставили в очередь. Чужой комментарий сюда не пишется.';
COMMENT ON COLUMN seo_geo_tasks.github_nudged_skip_id IS
  'Для какого пропуска уже отправлен один комментарий с просьбой взять задачу. Повтор того же пропуска второй комментарий не шлёт.';
COMMENT ON COLUMN seo_geo_tasks.dispatch_generation IS
  'Растёт, когда отправку отменяют до создания issue. Отправитель сверяет число перед POST.';
COMMENT ON COLUMN seo_geo_tasks.closed_by_pr_url IS
  'Слитый PR в main, которым сервер закрыл задачу. Клиент через API задать не может.';

DO $$
DECLARE
  n int;
BEGIN
  SELECT COUNT(*)::int INTO n FROM (
    SELECT 1
    FROM seo_geo_tasks
    WHERE status IN ('open', 'queued_for_claude')
    GROUP BY reason, COALESCE(engine, ''), COALESCE(target_url, ''), COALESCE(target_query, '')
    HAVING COUNT(*) > 1
  ) d;
  IF n > 0 THEN
    RAISE EXCEPTION 'seo_geo_tasks: % групп дублей среди открытых и отложенных задач. Миграция остановлена, строки не удалены.', n;
  END IF;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'seo_geo_tasks'::regclass
      AND con.contype = 'c'
      AND con.conname IN ('seo_geo_tasks_owner_check', 'seo_geo_tasks_status_check', 'seo_geo_tasks_done_is_checked')
  LOOP
    EXECUTE format('ALTER TABLE seo_geo_tasks DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE seo_geo_tasks DROP CONSTRAINT IF EXISTS seo_geo_tasks_owner_check;
ALTER TABLE seo_geo_tasks ADD CONSTRAINT seo_geo_tasks_owner_check
  CHECK (owner IN ('syschik', 'flo', 'glo', 'eskiz', 'claude'));

ALTER TABLE seo_geo_tasks DROP CONSTRAINT IF EXISTS seo_geo_tasks_status_check;
ALTER TABLE seo_geo_tasks ADD CONSTRAINT seo_geo_tasks_status_check
  CHECK (status IN ('open', 'done', 'unchecked', 'queued_for_claude'));

ALTER TABLE seo_geo_tasks DROP CONSTRAINT IF EXISTS seo_geo_tasks_done_is_checked;
ALTER TABLE seo_geo_tasks ADD CONSTRAINT seo_geo_tasks_done_is_checked CHECK (
  status <> 'done'
  OR reason = 'not_crawled'
  OR closed_by_measurement_id IS NOT NULL
  OR closed_by_pr_url IS NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_seo_geo_tasks_active
  ON seo_geo_tasks (reason, COALESCE(engine, ''), COALESCE(target_url, ''), COALESCE(target_query, ''))
  WHERE status IN ('open', 'queued_for_claude');

DROP INDEX IF EXISTS uq_seo_geo_tasks_open;

CREATE UNIQUE INDEX IF NOT EXISTS uq_seo_geo_tasks_github_issue
  ON seo_geo_tasks (github_issue_number)
  WHERE github_issue_number IS NOT NULL;

CREATE TABLE IF NOT EXISTS task_comments (
  id         SERIAL PRIMARY KEY,
  task_id    INTEGER NOT NULL REFERENCES seo_geo_tasks(id) ON DELETE CASCADE,
  author     TEXT NOT NULL CHECK (author IN ('syschik', 'flo', 'glo', 'eskiz', 'claude')),
  body       TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS task_comments_task_time_idx
  ON task_comments (task_id, created_at, id);

COMMENT ON TABLE task_comments IS
  'Комментарии команды к задаче SEO/GEO. Не вызывают модель и не пишут в GitHub. Вежливый круг и секреты сервер не сохраняет.';
