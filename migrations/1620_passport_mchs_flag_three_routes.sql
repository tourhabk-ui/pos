-- 1620: обязательная регистрация в МЧС у трёх маршрутов и сторона длины у «Царства Кутха».
-- Created: 2026-12-29
--
-- Слово владельца 29.12: «нужно пересчитать паспорта маршрутов», затем «карт-бланш»
-- на вопрос «отметить обязательную регистрацию в МЧС у Горелого, Синичкино и
-- Толмачёва и подписать «в обе стороны» у «Царства Кутха»».
--
-- Источники (пересчёт — Actions 52446158752; тексты паспортов — Actions 52217383974):
-- - gorel_volcano_summer.pdf, lake_sinichkino.pdf, lake_tolmachevo.pdf, п. 4.2
--   «Необходимость самостоятельной регистрации в службах МЧС» — «Да». В базе стоял
--   false: это DEFAULT колонки, а не чьё-то слово (тот же случай — 933);
-- - kuth_kingdom.pdf: «8 км (водная часть); 7 км пешая часть — в одну сторону. 30 км в
--   две стороны». На карточке 30 км без пояснения.
--
-- Телефон — проверенный ЦУКС, как в 1545: маршрут, который велит зарегистрироваться,
-- даёт и номер (lib/safety/safety-selfcheck.ts). Записанный номер не трогается.
--
-- Не тронуты намеренно: «По следам недавних извержений» и «Река Налычево — река
-- Островная» (причины — 1604); Долина Смерти, Озеро у Высокой горы, Птичий городок и
-- Хрустальные воды — 50 метров, «5–12 км» и «до 60 км по воде и около 10 пешком» уже
-- названы в их описаниях (1606), а в одно число километров не укладываются.
--
-- Флаг ставится, пока маршрут записан с тем самым паспортом. IDEMPOTENT.

BEGIN;

CREATE TEMP TABLE _mchs_1620 (slug text, pdf text) ON COMMIT DROP;
INSERT INTO _mchs_1620 VALUES
  ('vulkan-gorelyy-3d0e808c',   'https://visitkamchatka.ru/upload/route_passports/gorel_volcano_summer.pdf'),
  ('ozero-sinichkino-marshrut', 'https://visitkamchatka.ru/upload/route_passports/lake_sinichkino.pdf'),
  ('ozero-tolmacheva',          'https://visitkamchatka.ru/upload/route_passports/lake_tolmachevo.pdf');

UPDATE kamchatka_routes kr
   SET mchs_registration_required = TRUE,
       mchs_phone = COALESCE(NULLIF(btrim(kr.mchs_phone), ''), '+7 (4152) 30-10-81'),
       updated_at = NOW()
  FROM _mchs_1620 m
 WHERE kr.slug = m.slug AND kr.merged_into_id IS NULL
   AND m.pdf IN (kr.official_passport_url, kr.pdf_url)
   AND kr.mchs_registration_required IS DISTINCT FROM TRUE;

UPDATE kamchatka_routes
   SET distance_note = 'в обе стороны', updated_at = NOW()
 WHERE slug = 'visitkamchatka-kuth-kingdom' AND merged_into_id IS NULL
   AND distance_km = 30
   AND COALESCE(btrim(distance_note), '') = '';

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT m.slug, kr.id, kr.mchs_registration_required AS flag, kr.mchs_phone AS phone
      FROM _mchs_1620 m
      LEFT JOIN kamchatka_routes kr ON kr.slug = m.slug AND kr.merged_into_id IS NULL
  LOOP
    IF r.id IS NULL THEN RAISE WARNING '[1620] маршрута % нет', r.slug;
    ELSIF r.flag IS NOT TRUE THEN RAISE WARNING '[1620] %: паспорт записан другой, флаг не тронут', r.slug;
    ELSE RAISE NOTICE '[1620] %: регистрация обязательна, телефон %', r.slug, r.phone;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM kamchatka_routes
                  WHERE slug = 'visitkamchatka-kuth-kingdom' AND merged_into_id IS NULL
                    AND distance_km = 30 AND distance_note = 'в обе стороны') THEN
    RAISE WARNING '[1620] «Царство Кутха»: длина или пометка другие, не тронуты';
  END IF;
END $$;

COMMIT;
