-- Migration 1561: полный словарь причин статуса места в location_real_time_status.status_reason
-- Created: 2026-12-19
--
-- Слово владельца 19.12 («согласен делаем»): разделить локальную опасность места
-- и краевые предупреждения МЧС, убрать заглушку «Причину пересчёт не записал».
-- Пересчёт safety-ingest теперь записывает реальный код причины во всех ветках
-- red и yellow (NULL остаётся только для green).

ALTER TABLE location_real_time_status
  DROP CONSTRAINT IF EXISTS location_real_time_status_reason_check;

ALTER TABLE location_real_time_status
  ADD CONSTRAINT location_real_time_status_reason_check
  CHECK (status_reason IS NULL OR status_reason IN (
    'place_alert',
    'regional_critical',
    'volcano_kvert',
    'regional_ban',
    'capacity',
    'regional_mchs',
    'park_season',
    'park_unknown'
  ));

COMMENT ON COLUMN location_real_time_status.status_reason IS
  'Причина цвета, записанная пересчётом safety-ingest: place_alert, regional_critical, volcano_kvert, regional_ban, capacity, regional_mchs, park_season, park_unknown. NULL — только для green.';

-- Rollback:
-- ALTER TABLE location_real_time_status DROP CONSTRAINT IF EXISTS location_real_time_status_reason_check;
-- ALTER TABLE location_real_time_status ADD CONSTRAINT location_real_time_status_reason_check CHECK (status_reason IS NULL OR status_reason = 'park_season');
