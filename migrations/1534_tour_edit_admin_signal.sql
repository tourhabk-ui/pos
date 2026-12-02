-- Migration 1534: какая версия правки тура уже названа администратору
-- Created: 2026-12-01
--
-- #3959, шаг 2 плана #3957, третий PR. О новой правке тура на проверку
-- администратор не узнавал: очередь открывали «когда вспомнят». Теперь раз в
-- час на оператора уходит одно сообщение о новых правках
-- (lib/tours/edit-signal.ts, /api/cron/tour-edit-signal).
--
-- operator_tour_edits.admin_signalled_at — `updated_at` той версии правки,
-- о которой администратору сообщено. NULL — не сообщалось. Правка, которую
-- владелец дописал после сообщения (`updated_at > admin_signalled_at`),
-- попадёт в следующее сообщение.
--
-- Правки, которые ждут проверки на день выката, помечаются названными:
-- администратор видит их в очереди, и сообщение о них было бы не новостью.
-- Миграция применяется один раз (журнал _migrations), пометка — тоже.
--
-- Обратный SQL:
--   ALTER TABLE operator_tour_edits DROP COLUMN IF EXISTS admin_signalled_at;
--
-- Идемпотентно.

BEGIN;

ALTER TABLE operator_tour_edits ADD COLUMN IF NOT EXISTS admin_signalled_at TIMESTAMPTZ;

UPDATE operator_tour_edits
   SET admin_signalled_at = updated_at
 WHERE admin_signalled_at IS NULL
   AND moderation_status = 'pending';

COMMENT ON COLUMN operator_tour_edits.admin_signalled_at IS
  'updated_at версии правки, о которой сообщено администратору; NULL — не сообщалось (#3959)';

COMMIT;
