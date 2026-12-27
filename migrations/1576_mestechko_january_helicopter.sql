-- 1576: «Местечко Камчатка» — два вертолётных облёта по объявлению оператора
-- о наборе групп на январские праздники.
-- Created: 2026-12-25
--
-- ── Основание ─────────────────────────────────────────────────────────────
-- Объявление оператора от 25.12.2026 (переслал владелец, слово владельца 25.12
-- «правь»): облёт Домашней группы вулканов с посадкой в долине Налычево и
-- облёт Южной группы с посадкой на Вилючинском перевале — по 60 000 ₽;
-- включено: трансфер, питание, разрешение, гид.
-- Что меняется:
--   • облёт Корякского и Авачинского: цена 55 000 → 60 000 ₽; в состав —
--     трансфер и разрешение на посещение;
--   • облёт Вилючинского, Мутновского и Горелого: в состав — трансфер, услуги
--     гида, разрешение на посещение; посадка на перевале была записана только
--     летней — названо объявление о январской посадке.
-- Чего объявление не говорит и что НЕ записано (§4.0): дат выездов, единицы
-- цены (остаётся «за человека», как на сайте оператора), обеда в эко-лагере
-- зимой. Сезон и расписание не тронуты — дату подтверждает оператор.
--
-- ── Правки оператора не перетираются ──────────────────────────────────────
-- Меняются только значения, записанные 1217, и только без правки того же поля
-- на проверке (operator_tour_edits в pending). Повтор ничего не меняет.
--
-- IDEMPOTENT

BEGIN;

-- Цена и примечание к ней: облёт Корякского и Авачинского.
UPDATE operator_tours t
   SET base_price = 60000,
       price_note = replace(t.price_note,
         'Цена за человека в группе по сайту оператора на 12.10.2026.',
         'Цена за человека в группе — 60 000 ₽ по объявлению оператора от 25.12.2026 о наборе групп на январские праздники (на сайте оператора на 12.10.2026 — 55 000 ₽).'),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'mestechko'
   AND t.slug = 'mestechko-oblet-koryakskiy-avachinskiy'
   AND t.base_price = 55000
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending'
        AND (e.patch ? 'base_price' OR e.patch ? 'price_note')
   );

-- Состав: чего в «Входит» нет — дописывается, записанное не трогается.
UPDATE operator_tours t
   SET included = t.included || ARRAY(
         SELECT x FROM unnest(
           CASE t.slug
             WHEN 'mestechko-oblet-koryakskiy-avachinskiy'
               THEN ARRAY['трансфер', 'разрешение на посещение']
             ELSE ARRAY['трансфер', 'услуги гида', 'разрешение на посещение']
           END) AS x
          WHERE NOT (x = ANY(t.included))),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'mestechko'
   AND t.slug IN ('mestechko-oblet-koryakskiy-avachinskiy', 'mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy')
   AND NOT ('трансфер' = ANY(t.included) AND 'разрешение на посещение' = ANY(t.included) AND 'услуги гида' = ANY(t.included))
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending' AND e.patch ? 'included'
   );

-- Точка сбора: трансфер теперь в составе. Текст лежит в двух полях —
-- pickup_details (его показывают карточка тура и ответы агентам) и прежнем
-- meeting_point; правятся оба (Bugbot #4578).
UPDATE operator_tours t
   SET pickup_details = replace(t.pickup_details,
         'Трансфер в аэропорт оператор уточняет при подтверждении заявки.',
         'Трансфер входит в стоимость; откуда забирают, оператор уточняет при подтверждении заявки.'),
       meeting_point = replace(t.meeting_point,
         'Трансфер в аэропорт оператор уточняет при подтверждении заявки.',
         'Трансфер входит в стоимость; откуда забирают, оператор уточняет при подтверждении заявки.'),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'mestechko'
   AND t.slug IN ('mestechko-oblet-koryakskiy-avachinskiy', 'mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy')
   AND (position('Трансфер в аэропорт оператор уточняет при подтверждении заявки.' IN COALESCE(t.pickup_details, '')) > 0
        OR position('Трансфер в аэропорт оператор уточняет при подтверждении заявки.' IN COALESCE(t.meeting_point, '')) > 0)
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending'
        AND (e.patch ? 'meeting_point' OR e.patch ? 'pickup_details')
   );

-- Посадка на Вилючинском перевале: была записана только летней.
UPDATE operator_tours t
   SET description = replace(t.description,
         'Летом вертолёт садится на Вилючинском перевале в эко-лагере с обедом и видом на вулкан.',
         'Вертолёт садится на Вилючинском перевале: летом — в эко-лагере с обедом и видом на вулкан; о посадке на перевале в январские праздники оператор объявил 25.12.2026.'),
       program = (
         SELECT jsonb_agg(
                  CASE WHEN s.step->>'text' = 'Посадка на Вилючинском перевале в эко-лагере: обед с панорамным видом на Вилючинский вулкан (летом).'
                       THEN jsonb_set(s.step, '{text}', to_jsonb('Посадка на Вилючинском перевале. Летом — обед в эко-лагере с панорамным видом на Вилючинский вулкан; посадку на перевале и питание в январские праздники оператор объявил 25.12.2026.'::text))
                       ELSE s.step END
                  ORDER BY s.ord)
           FROM jsonb_array_elements(t.program) WITH ORDINALITY AS s(step, ord)),
       updated_at = NOW()
  FROM partners p
 WHERE p.id::text = t.operator_id::text
   AND p.slug = 'mestechko'
   AND t.slug = 'mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy'
   AND position('Летом вертолёт садится на Вилючинском перевале в эко-лагере с обедом и видом на вулкан.' IN t.description) > 0
   AND jsonb_typeof(t.program) = 'array'
   AND NOT EXISTS (
     SELECT 1 FROM operator_tour_edits e
      WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending'
        AND (e.patch ? 'description' OR e.patch ? 'program')
   );

-- Исход вслух: чего правка не поменяла, то названо.
DO $$
DECLARE
  priced int;
  composed int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM partners WHERE slug = 'mestechko') THEN
    RAISE WARNING '[1576] карточки mestechko нет — править нечего';
    RETURN;
  END IF;
  SELECT count(*) INTO priced FROM operator_tours
   WHERE slug = 'mestechko-oblet-koryakskiy-avachinskiy' AND base_price = 60000;
  SELECT count(*) INTO composed FROM operator_tours
   WHERE slug IN ('mestechko-oblet-koryakskiy-avachinskiy', 'mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy')
     AND 'трансфер' = ANY(included) AND 'разрешение на посещение' = ANY(included);
  IF priced <> 1 THEN
    RAISE WARNING '[1576] цена облёта Корякского и Авачинского не 60 000: тур правили или правка ждёт проверки';
  END IF;
  IF composed <> 2 THEN
    RAISE WARNING '[1576] состав дописан у % из 2 туров', composed;
  END IF;
END $$;

COMMIT;
