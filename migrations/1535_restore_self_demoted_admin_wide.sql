-- 1535: то же, что 1530, с окном шире — с 01.11 по 03.12 (UTC).
--
-- После выката 1530 владелец написал: «не меняет все равно турист». 1530
-- искала снятие роли с 00:00 UTC 01.12 — это 12:00 01.12 по Камчатке;
-- снятие раньше в тот же камчатский день в окно не попадало. Правило то же:
-- запись audit_log role_change с admin, сменил сам владелец записи, после неё
-- роль не менялась, роль сейчас та, на которую сменили, и такой человек ровно
-- один — иначе миграция ничего не делает. Человек находится по журналу, а не
-- по почте. Возврат пишется в журнал (changedBy «migration 1535»).
-- Повторный прогон ничего не меняет. Если 1530 уже вернула роль, здесь
-- искать некого: роль уже admin.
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
     AND al.created_at >= TIMESTAMPTZ '2026-11-01 00:00:00+00'
     AND al.created_at <  TIMESTAMPTZ '2026-12-04 00:00:00+00'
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
         'changedBy', 'migration 1535',
         'reason', 'слово владельца 01.12: роль администратора снята с себя по ошибке'
       ),
       NOW()
  FROM restored r;
