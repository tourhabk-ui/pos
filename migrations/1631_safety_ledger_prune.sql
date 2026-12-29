-- 1631: уборка служебных строк журнала решений по безопасности (слово владельца 30.12 «нужно чистить»).
--
-- Замер 26.12: safety_decision_events — 460 МБ из 839 МБ базы. Почти весь вес —
-- не история предупреждений, а две служебные вещи:
--   1) пульс: «источник прочитан», «не прочитался», «обстановка пересчитана» на
--      каждый прогон, то есть каждые пять минут;
--   2) повторы 30.08–09.09: до #1745 цепочка писалась заново на каждое
--      перечитывание того же поста (595 тысяч строк за десять дней).
--
-- Что можно удалить, решает ОДНА функция; ею пользуются и уборка сроков
-- (lib/legal/retention-purge.ts), и триггер, который всё остальное по-прежнему
-- не даёт ни удалить, ни изменить. Удаляется только строка старше 90 дней, и
-- только если она:
--   пульс — без предупреждения и без отпечатка поста (запись PTWC отпечаток
--           несёт и остаётся) и не первая у своего источника: по первой видно,
--           что звено вообще записывалось;
--   повтор — СОСЕДНЯЯ предыдущая строка того же звена и поста говорит то же:
--           то же предупреждение, причина и подробности (сдвиг срока различием
--           не считается). Не «любая прежняя»: разряд, который подняли, опустили
--           и подняли снова, — три перемены, а не повтор.
-- Первая запись каждого звена, каждая перемена разряда, зон или парков,
-- «опубликовано» и «сообщено людям» остаются навсегда.

-- Ссылка «предыдущее событие» индекса не имела: каждое удаление искало бы
-- потомков по всей таблице.
CREATE INDEX IF NOT EXISTS idx_safety_decision_events_prior
  ON safety_decision_events(prior_event_id)
  WHERE prior_event_id IS NOT NULL;

-- Условие уборки сверяет идентификаторы текстом (правило миграций), ему нужен свой индекс.
CREATE INDEX IF NOT EXISTS idx_safety_decision_events_prior_text
  ON safety_decision_events((prior_event_id::text))
  WHERE prior_event_id IS NOT NULL;

-- Поиск более ранней такой же строки. Прежний индекс по одному отпечатку вёл к
-- разбору тысяч строк на каждую: замер на 776 тысячах строк — пачка из 5000
-- удалялась 57 секунд, с этим индексом — доли секунды. Начало у индексов общее,
-- поэтому прежний не нужен.
CREATE INDEX IF NOT EXISTS idx_safety_decision_events_hash_type
  ON safety_decision_events(payload_hash, event_type, id)
  WHERE payload_hash IS NOT NULL;
DROP INDEX IF EXISTS idx_safety_decision_events_hash;

-- Есть ли у источника более ранняя отметка пульса.
CREATE INDEX IF NOT EXISTS idx_safety_decision_events_pulse
  ON safety_decision_events(event_type, actor_id, id)
  WHERE payload_hash IS NULL AND entity_id IS NULL;

CREATE OR REPLACE FUNCTION safety_decision_event_prunable(t safety_decision_events) RETURNS boolean AS $$
  SELECT CASE
    WHEN t.created_at >= NOW() - INTERVAL '90 days' THEN FALSE
    WHEN t.event_type IN ('source_observed', 'fetch_failed', 'route_or_tour_impact_calculated')
      THEN t.entity_id IS NULL AND t.payload_hash IS NULL
       AND EXISTS (
             SELECT 1 FROM safety_decision_events e
              WHERE e.payload_hash IS NULL AND e.entity_id IS NULL
                AND e.event_type = t.event_type
                AND e.actor_id = t.actor_id
                AND e.id < t.id
           )
    WHEN t.event_type IN ('signal_normalized', 'risk_classified', 'geo_matched', 'geo_unmatched', 'dedup_skipped')
         AND t.payload_hash IS NOT NULL
      THEN COALESCE((
             SELECT e.entity_id IS NOT DISTINCT FROM t.entity_id
                AND e.decision_reason IS NOT DISTINCT FROM t.decision_reason
                AND (e.details - 'extended_expires_at') = (t.details - 'extended_expires_at')
               FROM safety_decision_events e
              WHERE e.payload_hash = t.payload_hash
                AND e.event_type = t.event_type
                AND e.id < t.id
              ORDER BY e.id DESC
              LIMIT 1
           ), FALSE)
       -- На строку ссылается потомок — сперва уходит он, иначе ссылка повиснет.
       AND NOT EXISTS (SELECT 1 FROM safety_decision_events c WHERE c.prior_event_id::text = t.id::text)
    ELSE FALSE
  END;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION safety_decision_events_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND safety_decision_event_prunable(OLD) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'safety_decision_events append-only: % запрещён', TG_OP;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION safety_decision_event_prunable(safety_decision_events) IS
  'Строку журнала можно удалить: старше 90 дней и служебная (пульс источника или дословный повтор). Единственное правило для уборки и для триггера';
