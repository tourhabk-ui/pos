-- 1573: «Лагуна Экспедиция» — в строке доплаты за новогодний банкет сказано,
-- что он обязателен, если тур захватывает 31 декабря.
-- Created: 2026-12-24
--
-- ── Основание ─────────────────────────────────────────────────────────────
-- Слово владельца 25.12: «3» — дописать на трёх карточках. 1572 назвала
-- обязательность и обе цены в примечании к цене (price_note), но страница тура
-- это поле не показывает: его читают только ответы ИИ-помощникам. Турист видел
-- доплату 19 000 и не видел, что она обязательна.
--
-- Источник — страницы оператора 42544, 50711 и 51446, прочитаны 24.12.2026: в
-- доплатах «Чердак» за 19 000, в примечаниях «обязателен к добавлению — 5 000
-- руб. с человека» в ресторане спа-отеля. У 50713 («Жемчужина Камчатки») слов
-- об обязательном банкете нет, её строка не меняется.
--
-- ── Правки оператора не перетираются ──────────────────────────────────────
-- Меняется только строка, записанная 1572, и только без правки списка на
-- проверке (operator_tour_edits в pending). Повтор ничего не меняет.
--
-- IDEMPOTENT

BEGIN;

UPDATE operator_tours t
   SET not_included = array_replace(t.not_included,
         'за доплату: новогодний банкет в пространстве Чердак - 19 000 руб.',
         'за доплату: новогодний банкет в пространстве Чердак — 19 000 руб. Если тур захватывает 31 декабря, банкет обязателен; в примечании оператора указана и другая цена, 5 000 руб. в ресторане спа-отеля — уточните до заявки'),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'laguna-expedition'
   AND t.source_url ~ '^https://laguna-expedition\.ru/tours/(42544|50711|51446)-'
   AND 'за доплату: новогодний банкет в пространстве Чердак - 19 000 руб.' = ANY(t.not_included)
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending' AND e.patch ? 'not_included'
   );

-- Исход вслух: чего правка не поменяла, то названо.
DO $$
DECLARE
  n int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM partners WHERE slug = 'laguna-expedition') THEN
    RAISE WARNING '[1573] карточки laguna-expedition нет — править нечего';
    RETURN;
  END IF;
  SELECT COUNT(*)::int INTO n
    FROM operator_tours t JOIN partners p ON p.id::text = t.operator_id::text
   WHERE p.slug = 'laguna-expedition'
     AND t.source_url ~ '^https://laguna-expedition\.ru/tours/(42544|50711|51446)-'
     AND array_to_string(t.not_included, ' ') LIKE '%Если тур захватывает 31 декабря, банкет обязателен%';
  IF n <> 3 THEN
    RAISE WARNING '[1573] обязательный банкет назван у % туров из 3: у остальных прежней строки нет или правка ждёт проверки', n;
  END IF;
END $$;

COMMIT;
