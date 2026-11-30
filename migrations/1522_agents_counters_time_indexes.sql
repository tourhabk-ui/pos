-- Migration 1522: индексы по времени под счётчики агентов (#3970, отдельный PR)
-- Created: 2026-11-30
--
-- Счётчики «AI и автоматизации» (lib/agents/agents-outreach-counters.ts)
-- читают отправки за 30 дней по колонке времени. Ревью свежим взглядом #3970
-- (п. 5) нашло: у семи источников индекса по этой колонке нет, и каждый
-- запрос — полный скан таблицы под таймаутом 3 с. Сверено с origin/main
-- (baseline и все миграции): ни одного из индексов ниже ещё нет, есть только
-- индексы с другой ведущей колонкой (user_id, recipient_kind, registration_id)
-- или частичный с обратным условием (idx_engagement_unpushed — pushed_at IS NULL).
--
-- Условия частичных индексов совпадают с условиями запросов счётчика, иначе
-- Postgres индекс не возьмёт. Сторож — tests/unit/agents-counters-indexes.test.ts.
--
-- CONCURRENTLY: раннер применяет такой файл вне транзакции, по выражению
-- (scripts/migrate-standalone.js, isNonTransactional), без блокировки записи.
-- IF NOT EXISTS — повтор безопасен. В комментариях не ставить точку с запятой:
-- раннер режет файл по ней (урок 843).

-- smart-notify: channel = 'telegram' AND created_at > окно
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_smart_notify_telegram_created
  ON smart_notifications_log (created_at)
  WHERE channel = 'telegram';

-- trip-reminders: outcome = 'sent' AND created_at > окно
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_trip_situation_notices_sent_created
  ON trip_situation_notices (created_at)
  WHERE outcome = 'sent';

-- crm-reminders, входящие: sent_at > окно (строки без отправки не пишутся)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_crm_inbox_reminders_sent_at
  ON crm_inbox_reminders (sent_at);

-- crm-reminders, задачи: reminded_at > окно (строгое сравнение влечёт NOT NULL)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_crm_tasks_reminded_at
  ON crm_tasks (reminded_at)
  WHERE reminded_at IS NOT NULL;

-- checkin-watchdog: status = 'sent' AND sent_at > окно
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_route_reg_notifications_sent_at
  ON route_registration_notifications (sent_at)
  WHERE status = 'sent';

-- engagement: pushed_at IS NOT NULL AND pushed_at > окно
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_engagement_pushed_at
  ON kuzmich_engagement_signals (pushed_at)
  WHERE pushed_at IS NOT NULL;

-- tour-review-request: review_requested_at IS NOT NULL AND review_requested_at > окно
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_operator_bookings_review_requested_at
  ON operator_bookings (review_requested_at)
  WHERE review_requested_at IS NOT NULL;

-- Rollback (каждое выражение отдельно, вне транзакции):
-- DROP INDEX CONCURRENTLY IF EXISTS idx_smart_notify_telegram_created
-- DROP INDEX CONCURRENTLY IF EXISTS idx_trip_situation_notices_sent_created
-- DROP INDEX CONCURRENTLY IF EXISTS idx_crm_inbox_reminders_sent_at
-- DROP INDEX CONCURRENTLY IF EXISTS idx_crm_tasks_reminded_at
-- DROP INDEX CONCURRENTLY IF EXISTS idx_route_reg_notifications_sent_at
-- DROP INDEX CONCURRENTLY IF EXISTS idx_engagement_pushed_at
-- DROP INDEX CONCURRENTLY IF EXISTS idx_operator_bookings_review_requested_at
