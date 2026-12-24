-- 1572: «Лагуна Экспедиция» — новогодний банкет в четырёх турах по сайту оператора на 24.12.
-- Created: 2026-12-24
--
-- ── Основание ─────────────────────────────────────────────────────────────
-- Наблюдение за сайтами партнёров, отчёт 24.12 (переслан владельцем в тот же
-- день). Все четыре страницы прочитаны 24.12.2026: 42544, 50711, 50713, 51446.
-- Цены туров совпали с нашими: 135 000, 100 000, 75 000 и 85 000 ₽.
--
-- ── Что меняется ──────────────────────────────────────────────────────────
--   • доплата «новогодний банкет в спа-отеле «Лагуна» - 5 000 руб.» —
--     теперь «новогодний банкет в пространстве Чердак - 19 000 руб.»;
--     у 50713 такой доплаты не было, она добавлена;
--   • подпись к цене: дата сверки и слова о банкете.
--
-- ── Почему в подписи два числа ────────────────────────────────────────────
-- Сайт противоречит себе. В «Дополнительных услугах» — 19 000 за «Чердак», а
-- в примечаниях 42544, 50711 и 51446 осталось: на 31.12.2026 обязателен банкет
-- в ресторане спа-отеля «Лагуна», 5 000 с человека. Какой из них обязателен,
-- сайт не говорит — называем оба и отправляем к оператору (§4.0). На странице
-- 50713 слов об обязательном банкете нет, и у нас их нет.
--
-- ── Правки оператора не перетираются ──────────────────────────────────────
-- Меняется только прежнее значение и только без правки на проверке
-- (operator_tour_edits в pending). Повтор ничего не меняет. Исход — WARNING.
--
-- IDEMPOTENT

BEGIN;

CREATE TEMP TABLE laguna_2412 (source_url text, price numeric, old_note text, new_note text) ON COMMIT DROP;

INSERT INTO laguna_2412 VALUES
  ('https://laguna-expedition.ru/tours/42544-novyj-god-na-kamchatke', 135000,
   'Цена от 135 000 ₽ за человека по сайту оператора на 26.10.2026. Если даты тура выпадают на 31.12.2026, новогодний банкет в ресторане спа-отеля «Лагуна» обязателен к добавлению — 5 000 ₽ с человека.',
   'Цена от 135 000 ₽ за человека по сайту оператора на 24.12.2026.'),
  ('https://laguna-expedition.ru/tours/50711-novogodnie-vulkany-kamchatki-laguna-4', 100000,
   'Цена от 100 000 ₽ за человека по сайту оператора на 26.10.2026. Если даты тура выпадают на 31.12.2026, новогодний банкет в ресторане спа-отеля «Лагуна» обязателен к добавлению — 5 000 ₽ с человека.',
   'Цена от 100 000 ₽ за человека по сайту оператора на 24.12.2026.'),
  ('https://laguna-expedition.ru/tours/51446-vulkany-kamchatki-4-dnya-novogodnie-prazdniki', 85000,
   'Цена от 85 000 ₽ за человека по сайту оператора на 08.11.2026. Тур состоится при наборе группы от 2 человек. Если даты тура выпадают на 31.12.2026, новогодний банкет в ресторане спа-отеля «Лагуна» обязателен — 5 000 ₽ с человека.',
   'Цена от 85 000 ₽ за человека по сайту оператора на 24.12.2026. Тур состоится при наборе группы от 2 человек.'),
  ('https://laguna-expedition.ru/tours/50713-novogodnie-vulkany-kamchatki-sanatorij-zhemchuzhina-kamchatki', 75000,
   'Цена от 75 000 ₽ за человека по сайту оператора на 26.10.2026.',
   'Цена от 75 000 ₽ за человека по сайту оператора на 24.12.2026.');

UPDATE laguna_2412
   SET new_note = new_note || ' Если даты тура выпадают на 31.12.2026, новогодний банкет обязателен, но цена на сайте оператора указана по-разному: 5 000 ₽ с человека в ресторане спа-отеля «Лагуна» или 19 000 ₽ в пространстве «Чердак». Уточните у оператора до заявки.'
 WHERE source_url !~ '/50713-';

UPDATE operator_tours t
   SET price_note = replace(t.price_note, n.old_note, n.new_note), updated_at = NOW()
  FROM partners p, laguna_2412 n
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'laguna-expedition'
   AND t.source_url = n.source_url
   -- Подпись называет цену: сменили цену — прежнее число датой 24.12 не подписываем.
   AND t.base_price = n.price
   AND position(n.old_note IN t.price_note) > 0
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending'
        AND (e.patch ? 'base_price' OR e.patch ? 'price_note')
   );

UPDATE operator_tours t
   SET not_included = CASE
         WHEN 'за доплату: новогодний банкет в спа-отеле «Лагуна» - 5 000 руб.' = ANY(t.not_included)
           THEN array_replace(t.not_included,
                  'за доплату: новогодний банкет в спа-отеле «Лагуна» - 5 000 руб.',
                  'за доплату: новогодний банкет в пространстве Чердак - 19 000 руб.')
         ELSE array_append(t.not_included, 'за доплату: новогодний банкет в пространстве Чердак - 19 000 руб.')
       END,
       updated_at = NOW()
  FROM partners p, laguna_2412 n
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'laguna-expedition'
   AND t.source_url = n.source_url
   AND ('за доплату: новогодний банкет в спа-отеле «Лагуна» - 5 000 руб.' = ANY(t.not_included)
        -- 50713: доплаты не было. Любое слово о банкете — список уже правлен.
        OR (n.source_url ~ '/50713-' AND t.not_included IS NOT NULL
            AND array_to_string(t.not_included, ' ') NOT ILIKE '%банкет%'))
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending' AND e.patch ? 'not_included'
   );

-- Исход вслух: чего сверка не поменяла, то названо.
DO $$
DECLARE
  r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM partners WHERE slug = 'laguna-expedition') THEN
    RAISE WARNING '[1572] карточки laguna-expedition нет — сверять нечего';
    RETURN;
  END IF;
  FOR r IN
    SELECT n.source_url, n.new_note, t.id, t.price_note, t.not_included
      FROM laguna_2412 n
      LEFT JOIN (SELECT ot.* FROM operator_tours ot JOIN partners p ON p.id::text = ot.operator_id::text
                  WHERE p.slug = 'laguna-expedition') t ON t.source_url = n.source_url
  LOOP
    IF r.id IS NULL THEN
      RAISE WARNING '[1572] тура нет: %', r.source_url;
      CONTINUE;
    END IF;
    IF position(r.new_note IN COALESCE(r.price_note, '')) = 0 THEN
      RAISE WARNING '[1572] подпись к цене % не обновлена: прежней фразы нет, цена другая или правка ждёт проверки', r.source_url;
    END IF;
    IF NOT ('за доплату: новогодний банкет в пространстве Чердак - 19 000 руб.' = ANY(COALESCE(r.not_included, '{}'))) THEN
      RAISE WARNING '[1572] доплата за банкет у % не обновлена: прежней строки нет или правка ждёт проверки', r.source_url;
    END IF;
  END LOOP;
END $$;

COMMIT;
