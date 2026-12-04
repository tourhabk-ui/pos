-- 1530: вернуть роль администратора тому, кто 01.12 по ошибке снял её с себя.
--
-- Слово владельца 01.12: «я сменил в админке роль с Admin на Турист и все не
-- могу в Админу зайти». Смена роли в админке (PATCH /api/admin/users/[id],
-- lib/auth/admin-role-change) убирает admin из собственных ролей и отзывает
-- сессии — вернуть админа самому себе человеку нечем, а войти в админку
-- больше некому.
--
-- Человек находится по журналу, а не по почте: ПД в репозиторий не пишем.
-- Признак — запись audit_log role_change, где роль сменили С admin, сменил
-- сам владелец записи (changedBy = entity_id), за 01–02.12 (UTC), и после
-- неё роль не менялась, а у человека до сих пор та роль, на которую сменили.
-- Возврат — только если такой человек ровно один: два и больше — миграция
-- ничего не делает, решать будет владелец.
--
-- Возврат пишется в журнал той же записью role_change (changedBy —
-- «migration 1530»): выдача админа без следа неотличима от подделки
-- (перепись admin-owners-census).
--
-- Повторный прогон ничего не меняет: после возврата роль уже admin, и
-- условие «роль та, на которую сменили» не выполняется. Сессии не
-- выдаются — войти заново человек должен сам.
-- Created: 2026-12-01

WITH demotion AS (
  SELECT DISTINCT ON (al.entity_id)
         al.entity_id AS user_id, al.created_at, al.data->>'role' AS demoted_to
    FROM audit_log al
   WHERE al.entity_type = 'user'
     AND al.action = 'role_change'
     AND al.data->>'from' = 'admin'
     AND al.data->>'role' IS DISTINCT FROM 'admin'
     AND al.data->>'changedBy' = al.entity_id::text
     AND al.created_at >= TIMESTAMPTZ '2026-12-01 00:00:00+00'
     AND al.created_at <  TIMESTAMPTZ '2026-12-03 00:00:00+00'
   ORDER BY al.entity_id, al.created_at DESC
),
target AS (
  SELECT d.user_id
    FROM demotion d
    JOIN users u ON u.id::text = d.user_id::text
   WHERE u.role = d.demoted_to
     AND NOT EXISTS (
       SELECT 1 FROM audit_log later
        WHERE later.entity_type = 'user'
          AND later.entity_id::text = d.user_id::text
          AND later.action = 'role_change'
          AND later.created_at > d.created_at
     )
),
only_one AS (
  SELECT t.user_id FROM target t WHERE (SELECT COUNT(*) FROM target) = 1
),
restored AS (
  UPDATE users u
     SET role = 'admin',
         preferences = jsonb_set(
           CASE WHEN jsonb_typeof(u.preferences) = 'object' THEN u.preferences ELSE '{}'::jsonb END,
           '{roles}',
           (SELECT to_jsonb(array_agg(DISTINCT r ORDER BY r))
              FROM (
                SELECT jsonb_array_elements_text(
                         CASE WHEN jsonb_typeof(u.preferences->'roles') = 'array' THEN u.preferences->'roles' ELSE '[]'::jsonb END
                       ) AS r
                UNION SELECT 'admin'
              ) owned)),
         updated_at = NOW()
    FROM only_one o
   WHERE u.id::text = o.user_id::text
  RETURNING u.id, (SELECT d.demoted_to FROM demotion d WHERE d.user_id::text = u.id::text) AS demoted_to
)
INSERT INTO audit_log (entity_type, entity_id, action, data, created_at)
SELECT 'user', r.id, 'role_change',
       jsonb_build_object(
         'role', 'admin',
         'from', r.demoted_to,
         'changedBy', 'migration 1530',
         'reason', 'слово владельца 01.12: роль администратора снята с себя по ошибке'
       ),
       NOW()
  FROM restored r;
