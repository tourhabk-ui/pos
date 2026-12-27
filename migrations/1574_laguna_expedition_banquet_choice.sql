-- 1574: «Лагуна Экспедиция» — новогодний банкет на выбор гостя: 5 000 в
-- ресторане спа-отеля или 19 000 в «Чердаке».
-- Created: 2026-12-24
--
-- ── Основание ─────────────────────────────────────────────────────────────
-- На сайте оператора у туров 42544, 50711 и 51446 стоят две цены банкета, и
-- 1572/1573 просили гостя уточнить, какая верна. Слово владельца 25.12 на вопрос
-- «какой банкет обязателен»: «и там и там на выбор гостя». Обязательность на
-- 31.12.2026 — со страниц оператора, прочитанных 24.12.2026.
-- 50713 («Жемчужина Камчатки») не меняется: на его странице одна цена и слов об
-- обязательном банкете нет.
--
-- ── Правки оператора не перетираются ──────────────────────────────────────
-- Меняются только строки, записанные 1572 и 1573, и только без правки того же
-- поля на проверке (operator_tour_edits в pending). Повтор ничего не меняет.
--
-- IDEMPOTENT

BEGIN;

UPDATE operator_tours t
   SET not_included = array_replace(t.not_included,
         'за доплату: новогодний банкет в пространстве Чердак — 19 000 руб. Если тур захватывает 31 декабря, банкет обязателен; в примечании оператора указана и другая цена, 5 000 руб. в ресторане спа-отеля — уточните до заявки',
         'за доплату: новогодний банкет на выбор гостя — 5 000 руб. с человека в ресторане спа-отеля «Лагуна» или 19 000 руб. в пространстве «Чердак». Если тур захватывает 31 декабря, один из них обязателен'),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'laguna-expedition'
   AND t.source_url ~ '^https://laguna-expedition\.ru/tours/(42544|50711|51446)-'
   AND 'за доплату: новогодний банкет в пространстве Чердак — 19 000 руб. Если тур захватывает 31 декабря, банкет обязателен; в примечании оператора указана и другая цена, 5 000 руб. в ресторане спа-отеля — уточните до заявки' = ANY(t.not_included)
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending' AND e.patch ? 'not_included'
   );

UPDATE operator_tours t
   SET price_note = replace(t.price_note,
         'новогодний банкет обязателен, но цена на сайте оператора указана по-разному: 5 000 ₽ с человека в ресторане спа-отеля «Лагуна» или 19 000 ₽ в пространстве «Чердак». Уточните у оператора до заявки.',
         'новогодний банкет обязателен, на выбор гостя: 5 000 ₽ с человека в ресторане спа-отеля «Лагуна» или 19 000 ₽ в пространстве «Чердак».'),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'laguna-expedition'
   AND t.source_url ~ '^https://laguna-expedition\.ru/tours/(42544|50711|51446)-'
   AND position('цена на сайте оператора указана по-разному: 5 000 ₽ с человека в ресторане спа-отеля «Лагуна» или 19 000 ₽ в пространстве «Чердак». Уточните у оператора до заявки.' IN t.price_note) > 0
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending' AND e.patch ? 'price_note'
   );

-- Исход вслух: чего правка не поменяла, то названо.
DO $$
DECLARE
  lines int;
  notes int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM partners WHERE slug = 'laguna-expedition') THEN
    RAISE WARNING '[1574] карточки laguna-expedition нет — править нечего';
    RETURN;
  END IF;
  SELECT COUNT(*) FILTER (WHERE array_to_string(t.not_included, ' ') LIKE '%новогодний банкет на выбор гостя%')::int,
         COUNT(*) FILTER (WHERE t.price_note LIKE '%банкет обязателен, на выбор гостя%')::int
    INTO lines, notes
    FROM operator_tours t JOIN partners p ON p.id::text = t.operator_id::text
   WHERE p.slug = 'laguna-expedition'
     AND t.source_url ~ '^https://laguna-expedition\.ru/tours/(42544|50711|51446)-';
  IF lines <> 3 OR notes <> 3 THEN
    RAISE WARNING '[1574] выбор банкета назван: доплата у % из 3, примечание к цене у % из 3 — у остальных прежних слов нет или правка ждёт проверки', lines, notes;
  END IF;
END $$;

COMMIT;
