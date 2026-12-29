-- 1629: одобрить 16 отрывков Крашенинникова из 1628 (#4781).
--
-- ── Основание ────────────────────────────────────────────────────────────
-- Слово владельца 29.12 «одобрить» — в ответ на просьбу одобрить 16 отрывков в
-- «Истории мест». Решил человек; миграция записывает его решение, потому что
-- нажать кнопку за него в админке сессия не может.
--
-- Условия — те же, что у кнопки (approvalBlocker, lib/history/attestations.ts):
-- отрывок ждёт решения и у него не меньше двух признаков разного рода. Право
-- на книгу проверено (lib/history/sources.ts). Отрывок, который человек уже
-- одобрил или отклонил сам, не трогается.
--
-- ── Кто одобрил ──────────────────────────────────────────────────────────
-- Без проверяющего карточка отрывок не показывает. Учётка владельца находится по
-- журналу, а не по почте: ПД в репозиторий не пишем. Это тот, кому 1530 по его
-- слову вернула роль администратора, и она у него осталась: действующей или в
-- списке своих ролей (switch-role меняет только действующую). Такой не ровно
-- один — миграция не меняет ничего и говорит об этом WARNING.
--
-- Повтор ничего не меняет.
-- Created: 2026-12-29

DO $$
DECLARE
  v_owner uuid;
  v_owners int;
  v_done int;
BEGIN
  SELECT COUNT(DISTINCT u.id), MIN(u.id::text)::uuid INTO v_owners, v_owner
    FROM audit_log al
    JOIN users u ON u.id::text = al.entity_id::text
   WHERE al.entity_type = 'user' AND al.action = 'role_change'
     AND al.data->>'changedBy' = 'migration 1530' AND al.data->>'role' = 'admin'
     AND (u.role = 'admin' OR COALESCE(u.preferences->'roles' @> '["admin"]'::jsonb, FALSE));

  IF v_owners <> 1 THEN
    RAISE WARNING '1629: учётка владельца по журналу не найдена однозначно (%), отрывки не одобрены', v_owners;
    RETURN;
  END IF;

  WITH done AS (
    UPDATE place_history_attestations a
       SET status = 'approved', reviewed_by = v_owner, reviewed_at = NOW()
     WHERE a.source_key = 'krasheninnikov-1755'
       AND a.source_version = 'текст 1755 года по изданию 1949 года, Викитека, прочитано 29.12.2026'
       AND a.status = 'pending'
       AND (SELECT COUNT(DISTINCT s->>'kind') FROM jsonb_array_elements(a.match_signals) s) >= 2
    RETURNING a.id
  ), logged AS (
    INSERT INTO audit_log (entity_type, entity_id, action, data, created_at)
    SELECT 'user', v_owner, 'history_passages_approved',
           jsonb_build_object('changedBy', 'migration 1629', 'reason', 'слово владельца 29.12 «одобрить»',
                              'ids', (SELECT jsonb_agg(id ORDER BY id) FROM done)),
           NOW()
     WHERE EXISTS (SELECT 1 FROM done)
  )
  SELECT COUNT(*) INTO v_done FROM done;
  RAISE WARNING '1629: одобрено отрывков — %', v_done;
END $$;
