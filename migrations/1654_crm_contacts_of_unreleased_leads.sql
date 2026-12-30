-- 1654: клиенты партнёров из заявок, контакт которых не подтверждён (30.12).
--
-- До подтверждения контакта заявку видит только менеджер Ведара (1551), но
-- карточка клиента с именем и телефоном заводилась партнёру при записи.
-- Теперь её заводит выдача (releaseVerifiedLead), а уже заведённое снимается.
--
-- Данные не теряются: имя и телефон лежат в самой заявке, и при выдаче
-- карточка заводится заново. Не трогаем то, с чем партнёр уже работал:
-- заявку, по которой он связался или ответил, и карточку с его заметкой, меткой, именем,
-- задачей или событием его рукой. У карточки, известной и из другого
-- источника, снимается только связь с этой заявкой.
--
-- Идемпотентна, без BEGIN/COMMIT.

WITH unreleased AS (
  SELECT cl.id AS link_id, cl.contact_id
    FROM crm_contact_links cl
    JOIN leads l ON l.id::text = cl.source_id::text
    JOIN crm_contacts c ON c.id::text = cl.contact_id::text
   WHERE cl.source_kind = 'lead'
     AND l.contact_verify_required AND l.contact_verified_at IS NULL
     AND l.status NOT IN ('contacted', 'converted')
     AND NOT EXISTS (SELECT 1 FROM operator_bookings b WHERE b.lead_id::text = l.id::text)
     AND NOT EXISTS (SELECT 1 FROM partner_incoming_answers a WHERE a.subject_kind = 'lead' AND a.subject_id::text = l.id::text)
     AND NOT EXISTS (SELECT 1 FROM lead_activity_log g WHERE g.lead_id::text = l.id::text AND g.action = 'partner_answered')
     AND NOT EXISTS (SELECT 1 FROM request_messages m WHERE m.lead_id::text = l.id::text AND m.author = 'owner')
     AND NULLIF(btrim(c.notes), '') IS NULL
     AND cardinality(c.tags) = 0
     AND c.renamed_by_partner_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM crm_tasks t WHERE t.contact_id::text = c.id::text)
     AND NOT EXISTS (SELECT 1 FROM crm_events e WHERE e.contact_id::text = c.id::text AND e.actor_kind = 'partner_user')
), unlinked AS (
  DELETE FROM crm_contact_links cl USING unreleased u WHERE cl.id::text = u.link_id::text
  RETURNING cl.contact_id
)
DELETE FROM crm_contacts c
 WHERE c.id IN (SELECT contact_id FROM unlinked)
   AND c.origin = 'lead'
   AND NOT EXISTS (SELECT 1 FROM crm_contact_links o
                    WHERE o.contact_id::text = c.id::text AND o.id NOT IN (SELECT link_id FROM unreleased));
