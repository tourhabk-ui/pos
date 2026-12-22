-- 1566: «Лагуна Экспедиция» — сверка цен с сайтом оператора 22.12:
-- пять новых цен, доплаты у двух облётов, длина конной прогулки.
-- Created: 2026-12-22
--
-- ── Основание ─────────────────────────────────────────────────────────────
-- Наблюдение за сайтами партнёров (lib/partners/site-watch, задача #4304).
-- Страницы всех 30 туров «Лагуны», стоящих на витрине, прочитаны 22.12.2026.
-- Слово владельца 26.10 «2 цены актуальные»: цена сайта — действующая; так же
-- правились 1408 и 1535. У 25 туров цена совпала, у пяти — нет.
--
-- ── Что меняется ──────────────────────────────────────────────────────────
--   • 37900 «Конная прогулка» — 6 500 (было 6 000); маршрут 10 км (было 11);
--   • 40935 «В гости к северным оленям…» — 11 000 (было 9 000);
--   • 41179 «Дух Камчатки» — 8 000 (было 7 000);
--   • 40527 «Облёт вулканов Мутновский и Горелый…» — 64 000 (было 55 000);
--     посадка на Ксудаче — 5 000 (было 10 000); индивидуальный трансфер —
--     3 500 за машину (было 9 000); замена посадки на Вилючинский перевал в
--     программе осталась, а цены её на странице больше нет — «цену называет
--     оператор»;
--   • 48333 «Облёт Авачинской бухты…» — 69 000 (было 60 000); индивидуальный
--     трансфер — 3 500 за машину (было 9 000).
--
-- ── Чего здесь нет, и это намеренно ───────────────────────────────────────
--   • Календарь сайта у облётов и каньона Опасный показывает и зимние дни.
--     Зимние даты этих туров закрыл Ведар (1421); открывать их по окну
--     календаря сайта нельзя, это отдельное решение.
--   • Длительность каньона Опасный: в заголовке сайта 7 часов, в примечании
--     «8 - 10 часов». Сайт противоречит себе, у нас остаётся 8.
--
-- ── Правки оператора не перетираются ──────────────────────────────────────
-- Цена, подпись и доплаты меняются, только если стоит прежнее значение и по
-- полю нет правки на проверке (operator_tour_edits в pending). Повтор ничего
-- не меняет. Исход — WARNING в конце.
--
-- IDEMPOTENT

BEGIN;

CREATE TEMP TABLE laguna_2212 (
  source_url text, old_price numeric, new_price numeric, old_note text, new_note text
) ON COMMIT DROP;

INSERT INTO laguna_2212 VALUES
  ('https://laguna-expedition.ru/tours/37900-konnaya-progulka', 6000, 6500,
   'Цена от 6 000 ₽ за человека по сайту оператора на 26.10.2026.',
   'Цена от 6 500 ₽ за человека по сайту оператора на 22.12.2026.'),
  ('https://laguna-expedition.ru/tours/40935-pitomnik-ezdovykh-sobak-snezhnye-psy', 9000, 11000,
   'Цена от 9 000 ₽ за человека по сайту оператора на 08.11.2026.',
   'Цена от 11 000 ₽ за человека по сайту оператора на 22.12.2026.'),
  ('https://laguna-expedition.ru/tours/41179-dukh-kamchatki', 7000, 8000,
   'Цена от 7 000 ₽ за человека по сайту оператора на 26.10.2026.',
   'Цена от 8 000 ₽ за человека по сайту оператора на 22.12.2026.'),
  ('https://laguna-expedition.ru/tours/40527-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya', 55000, 64000,
   'Цена от 55 000 ₽ за человека по сайту оператора на 26.10.2026.',
   'Цена от 64 000 ₽ за человека по сайту оператора на 22.12.2026.'),
  ('https://laguna-expedition.ru/tours/48333-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki', 60000, 69000,
   'Цена от 60 000 ₽ за человека по сайту оператора на 26.10.2026.',
   'Цена от 69 000 ₽ за человека по сайту оператора на 22.12.2026.');

UPDATE operator_tours t
   SET base_price = n.new_price,
       price_note = replace(t.price_note, n.old_note, n.new_note),
       updated_at = NOW()
  FROM partners p, laguna_2212 n
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'laguna-expedition'
   AND t.source_url = n.source_url
   AND t.base_price = n.old_price
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending'
        AND (e.patch ? 'base_price' OR e.patch ? 'price_note')
   );

-- ── Доплаты облётов: строки списка заменяются целиком ─────────────────────
UPDATE operator_tours t
   SET not_included = array_replace(array_replace(array_replace(t.not_included,
         'за доплату: замена посадки с Ходуткинских источников на посадку на Вилючинском перевале - 5 000 руб.',
         'за доплату: замена посадки с Ходуткинских источников на посадку на Вилючинском перевале (цену называет оператор)'),
         'за доплату: посадка в кальдере вулкана Ксудач - 10 000 руб.',
         'за доплату: посадка в кальдере вулкана Ксудач - 5 000 руб.'),
         'за доплату: замена группового трансфера на индивидуальный трансфер (туда-обратно), цена за 1 машину до 4-х человек - 9 000 руб.',
         'за доплату: замена группового трансфера на индивидуальный трансфер (туда-обратно), цена за 1 машину до 4-х человек - 3 500 руб.'),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'laguna-expedition'
   AND t.source_url ~ '^https://laguna-expedition\.ru/tours/(40527|48333)-'
   AND t.not_included && ARRAY[
     'за доплату: замена посадки с Ходуткинских источников на посадку на Вилючинском перевале - 5 000 руб.',
     'за доплату: посадка в кальдере вулкана Ксудач - 10 000 руб.',
     'за доплату: замена группового трансфера на индивидуальный трансфер (туда-обратно), цена за 1 машину до 4-х человек - 9 000 руб.'
   ]::text[]
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending'
        AND e.patch ? 'not_included'
   );

-- ── Конная прогулка: 10 км ────────────────────────────────────────────────
UPDATE operator_tours t
   SET description = replace(t.description, 'Протяженность маршрута: 11 км', 'Протяженность маршрута: 10 км'),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'laguna-expedition'
   AND t.source_url = 'https://laguna-expedition.ru/tours/37900-konnaya-progulka'
   AND t.description LIKE '%Протяженность маршрута: 11 км%'
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending'
        AND e.patch ? 'description'
   );

-- Исход вслух: чего сверка не поменяла, то названо.
DO $$
DECLARE
  r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM partners WHERE slug = 'laguna-expedition') THEN
    RAISE WARNING '[1566] карточки laguna-expedition нет — сверять нечего';
    RETURN;
  END IF;
  FOR r IN
    SELECT n.source_url, n.new_price, n.new_note, t.id, t.base_price, t.price_note
      FROM laguna_2212 n
      LEFT JOIN (SELECT ot.* FROM operator_tours ot JOIN partners p ON p.id::text = ot.operator_id::text
                  WHERE p.slug = 'laguna-expedition') t ON t.source_url = n.source_url
  LOOP
    IF r.id IS NULL THEN
      RAISE WARNING '[1566] тура нет: %', r.source_url;
    ELSIF r.base_price IS DISTINCT FROM r.new_price THEN
      RAISE WARNING '[1566] цена % — % (ждали %): прежней цены не было или правка ждёт проверки, цену не трогали', r.source_url, r.base_price, r.new_price;
    ELSIF position(r.new_note IN COALESCE(r.price_note, '')) = 0 THEN
      RAISE WARNING '[1566] подпись к цене % не обновлена: прежней фразы в ней не было', r.source_url;
    END IF;
  END LOOP;
END $$;

COMMIT;
