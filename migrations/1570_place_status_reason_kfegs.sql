-- Migration 1570: причина цвета места volcano_kfegs — уровень дала сводка КФ ЕГС
-- Created: 2026-12-24
--
-- #4542, слово владельца 24.12 («взять»): пересчёт safety-ingest берёт
-- больший уровень из двух шкал (KVERT и КФ ЕГС) и писал на обе одну причину
-- volcano_kvert. Горелый и Карымская сопка были жёлтыми «по KVERT» при зелёном
-- KVERT. Цвет не меняется, меняется имя шкалы; строки перепишет ближайший
-- пересчёт.

ALTER TABLE location_real_time_status
  DROP CONSTRAINT IF EXISTS location_real_time_status_reason_check;

ALTER TABLE location_real_time_status
  ADD CONSTRAINT location_real_time_status_reason_check
  CHECK (status_reason IS NULL OR status_reason IN (
    'place_alert',
    'regional_critical',
    'volcano_kvert',
    'volcano_kfegs',
    'regional_ban',
    'capacity',
    'regional_mchs',
    'park_season',
    'park_unknown'
  ));

COMMENT ON COLUMN location_real_time_status.status_reason IS
  'Причина цвета, записанная пересчётом safety-ingest: place_alert, regional_critical, volcano_kvert, volcano_kfegs, regional_ban, capacity, regional_mchs, park_season, park_unknown. NULL — только для green.';

-- Rollback:
-- UPDATE location_real_time_status SET status_reason = 'volcano_kvert' WHERE status_reason = 'volcano_kfegs';
-- затем ограничение и комментарий из 1561.
