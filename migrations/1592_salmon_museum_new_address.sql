-- 1592: Музей лосося — новый адрес (слово владельца 26.12: «исправлять на новый адрес»).
--
-- Карточка muzej-lososya вела на улицу Академика Королёва, 58
-- (53.0640923, 158.6425984) — адрес из старых туристических справочников, и
-- описания у неё не было (снято 1310).
--
-- Источник нового адреса — справочник «Музеи и выставки» администрации
-- Петропавловск-Камчатского городского округа, прочитан 26.12:
--   https://pkgo41.gosuslugi.ru/spravochnik/muzei-i-vystavki/
--   «Музей Камчатский Лосось», +7-996-035-11-06, ул. Ленинская, д. 62.
-- Королёва, 58 в этом справочнике нет. Кто открыл музей, когда и перевезли ли
-- туда прежнюю экспозицию, источник не говорит — текст этого не утверждает.
--
-- Координата — дом Ленинская, 62: та же, что 1587 поставила Краевому
-- художественному музею (он в этом же доме), 53.0211985, 158.6474986.
--
-- Часы в текст не вошли (слово владельца 26.12 о ККОМ: «убери часы») — вместо
-- них телефон музея. Название карточки и её адрес на сайте не меняются.
--
-- Гейт: координата ещё прежняя, а описания нет или оно короткое; решение
-- владельца в журнале не перебивается. Повтор — no-op.

UPDATE places
   SET lat = 53.0211985,
       lng = 158.6474986,
       updated_at = NOW()
 WHERE slug = 'muzej-lososya'
   AND abs(lat - 53.0640923) < 0.0001
   AND abs(lng - 158.6425984) < 0.0001;

WITH src(slug, txt, sources) AS (VALUES
  ('muzej-lososya',
   'Музей «Камчатский лосось» находится в Петропавловске-Камчатском, на Ленинской улице, 62 — в одном доме с Камчатским краевым художественным музеем.
В старых справочниках у музея лосося другой адрес: улица Академика Королёва, 58. В списке музеев городской администрации его нет, там указана Ленинская, 62.
Часы работы перед визитом уточните по телефону музея: +7 996 035-11-06.',
   '["https://pkgo41.gosuslugi.ru/spravochnik/muzei-i-vystavki/"]'::jsonb)
),
old AS (
  SELECT t.id, t.ark_id AS entity_id, t.name AS title,
         LENGTH(t.description) AS prev_chars, s.txt, s.sources
    FROM places t
    JOIN src s ON s.slug = t.slug
   WHERE char_length(COALESCE(btrim(t.description), '')) < 300
     AND char_length(COALESCE(btrim(t.description), '')) < char_length(s.txt)
     AND NOT EXISTS (
           SELECT 1 FROM description_provenance dp_owner
            WHERE dp_owner.entity_id = t.ark_id
              AND dp_owner.written_by = 'owner-decision')
),
upd AS (
  UPDATE places t
     SET description = old.txt, updated_at = NOW()
    FROM old
   WHERE t.id::text = old.id::text
  RETURNING old.entity_id, old.title, LENGTH(t.description) AS chars, old.prev_chars, old.sources
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'place', upd.title, 'fact-check', upd.sources,
       jsonb_array_length(upd.sources), upd.chars, upd.prev_chars
  FROM upd
 WHERE upd.entity_id IS NOT NULL;
