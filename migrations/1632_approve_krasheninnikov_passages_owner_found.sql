-- 1632: одобрить 16 отрывков Крашенинникова — то, чего не сделала 1629 (#4781).
--
-- 1629 искала учётку владельца по записи миграции 1530 в журнале и не одобрила
-- ничего (сверено 29.12 после выката: 0 из 16 на карточках). Вероятная причина —
-- записи нет: после выката 1530 владелец оставался туристом, а роль вернулась,
-- когда он открыл /hub/admin (уроки 01.12 в .claude/MEMORY.md). Сам журнал прода
-- не читали, предупреждение 1629 тоже.
--
-- Основание то же — слово владельца 29.12 «одобрить». Условия к отрывкам те же:
-- ждёт решения, не меньше двух признаков разного рода; решённое не трогается.
--
-- ── Чья учётка ───────────────────────────────────────────────────────────
-- Владелец — тот, кто послал пробные SOS, которые сам назвал своими: 14.12 «это я
-- тестил» (1552, сигнал известен по номеру) и 24.12 «это мой тест» (1571, окно в
-- три минуты). Оба следа обязаны указать на одного человека с ролью администратора,
-- действующей или в списке своих ролей. Следов SOS нет — смотрим, кто 01–02.12
-- (по Камчатке) вернулся переключателем в администратора после выката 1530; тоже
-- ровно один. Иначе миграция не меняет ничего и говорит об этом WARNING.
-- Таблица SOS только читается.
--
-- Повтор ничего не меняет.
-- Created: 2026-12-29

DO $$
DECLARE
  v_ids uuid[];
  v_how text := 'пробные SOS';
  v_done int;
BEGIN
  SELECT array_agg(DISTINCT u.id::text::uuid) INTO v_ids
    FROM sos_events s
    JOIN users u ON u.id::text = s.user_id::text
   WHERE (s.id::text = 'dd380dad-0cb0-44c4-8cc6-07fe5e67acfc'
          OR (s.created_at >= TIMESTAMPTZ '2026-12-24 00:30:00+00'
              AND s.created_at < TIMESTAMPTZ '2026-12-24 00:33:00+00'
              AND s.origin_class = 'authenticated'))
     AND (u.role = 'admin' OR COALESCE(u.preferences->'roles' @> '["admin"]'::jsonb, FALSE));

  IF v_ids IS NULL THEN
    v_how := 'переключение роли 01–02.12';
    SELECT array_agg(DISTINCT u.id::text::uuid) INTO v_ids
      FROM audit_log al
      JOIN users u ON u.id::text = al.entity_id::text
     WHERE al.entity_type = 'user' AND al.action = 'role_switch' AND al.data->>'to' = 'admin'
       AND al.created_at >= TIMESTAMPTZ '2026-12-01 13:45:00+00'
       AND al.created_at <  TIMESTAMPTZ '2026-12-02 12:00:00+00'
       AND (u.role = 'admin' OR COALESCE(u.preferences->'roles' @> '["admin"]'::jsonb, FALSE));
  END IF;

  IF COALESCE(cardinality(v_ids), 0) <> 1 THEN
    RAISE WARNING '1632: учётка владельца не найдена однозначно (%: %), отрывки не одобрены', v_how, COALESCE(cardinality(v_ids), 0);
    RETURN;
  END IF;

  WITH done AS (
    UPDATE place_history_attestations a
       SET status = 'approved', reviewed_by = v_ids[1], reviewed_at = NOW()
     WHERE a.source_key = 'krasheninnikov-1755'
       AND a.source_version = 'текст 1755 года по изданию 1949 года, Викитека, прочитано 29.12.2026'
       AND a.status = 'pending'
       AND (SELECT COUNT(DISTINCT s->>'kind') FROM jsonb_array_elements(a.match_signals) s) >= 2
    RETURNING a.id
  ), logged AS (
    INSERT INTO audit_log (entity_type, entity_id, action, data, created_at)
    SELECT 'user', v_ids[1], 'history_passages_approved',
           jsonb_build_object('changedBy', 'migration 1632', 'reason', 'слово владельца 29.12 «одобрить»',
                              'ownerFoundBy', v_how, 'ids', (SELECT jsonb_agg(id ORDER BY id) FROM done)),
           NOW()
     WHERE EXISTS (SELECT 1 FROM done)
  )
  SELECT COUNT(*) INTO v_done FROM done;
  RAISE WARNING '1632: одобрено отрывков — % (учётка: %)', v_done, v_how;
END $$;
