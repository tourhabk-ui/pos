-- 1603: «К озеру Тополовому»: 8 и 14 км — длина в одну сторону, и это два разных пути.
-- Created: 2026-12-28
--
-- Повод: полный текст паспорта маршрута № 23 (расшифровка скана, переданная по
-- слову владельца 28.12). Текст 1602 написан по первым 3000 знаков паспорта и
-- говорил «ведёт к озеру и обратно» рядом с «длина от 8 до 14 км». В сноске
-- паспорта сказано другое: у радиального маршрута считается путь только до
-- крайней точки, обратный не входит. Прочитавший «14 км» как всю дорогу
-- рассчитывал бы зимой на половину пути.
--
-- Проверка независимо от расшифровки: от начала маршрута (52°51.738′,
-- 158°13.917′) до озера (52°48.380′, 158°16.935′) около 7 км, то есть 8 км вдоль
-- реки — путь туда.
--
-- Пункт 1.8 паспорта об ограничениях на время стройки 2023–2024 годов на
-- карточку не вынесен: срок прошёл, а открыт ли маршрут, говорит страница парка.
--
-- IDEMPOTENT: описание — только пока на месте текст 1602; пометка — только у 14 км.

BEGIN;

WITH r AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'visitkamchatka-lake-topolov-winter'
     AND kr.merged_into_id IS NULL
     AND starts_with(kr.description, 'Зимний маршрут природного парка «Вилючинский». Он начинается на северной границе парка и ведёт к озеру и обратно.')
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description = 'Зимний маршрут природного парка «Вилючинский» от северной границы парка к озеру Тополовому. Сезон — с декабря по май. Передвигаются на снегоходе, лыжах или снегоступах, на колёсной технике ехать по маршруту запрещено.

К озеру ведут два пути. Вдоль реки Левой Тополовой — 8 км. По старой дороге через сопку Бархатную — около 14 км, в первой трети открывается долина реки Паратунки. Это длина в одну сторону: обратный путь паспорт маршрута не считает. Время в паспорте, 3–4 часа, указано для снегохода.

Начало маршрута — 52°51.738′ с. ш., 158°13.917′ в. д. На подъезд из Елизова отведено около полутора-двух часов. За 1,5 км до конечной остановки посёлка Термальный начинается гравийный проезд к Мутновской ГеоЭС. По нему около 7 км, затем поворот на дорогу к парку. Зимой нужен транспорт, который держится на снегу.

Обустройства на маршруте нет, связи нет на всём протяжении. Детям до 16 лет он не рекомендован. Открыт ли маршрут, узнавайте в дирекции парка: проход зависит от его состояния.

Озеро Тополовое — памятник природы. Его западный берег сложен древним лавовым потоком, а сопки вокруг закрывают озеро от ветра. На снегу встречаются следы зайца, лисы и росомахи.',
         updated_at = NOW()
    FROM r
   WHERE kr.id::text = r.id::text
  RETURNING r.entity_id, kr.title, kr.description, r.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction',
       '["https://visitkamchatka.ru/upload/route_passports/lake_topolov_winter.pdf", "https://kamchatka.live/n/3341", "https://realkamchatka.com/tours/oneday/topolovoye-fishing/", "https://realkamchatka.com/tours/oneday/barhatnaya/"]'::jsonb,
       4, LENGTH(upd.description), upd.prev_chars
  FROM upd;

UPDATE kamchatka_routes
   SET distance_note = 'в одну сторону',
       updated_at = NOW()
 WHERE slug = 'visitkamchatka-lake-topolov-winter'
   AND merged_into_id IS NULL
   AND distance_km = 14
   AND distance_note IS DISTINCT FROM 'в одну сторону';

DO $$
DECLARE
  v_desc text;
  v_km numeric;
  v_note text;
BEGIN
  SELECT description, distance_km, distance_note INTO v_desc, v_km, v_note
    FROM kamchatka_routes
   WHERE slug = 'visitkamchatka-lake-topolov-winter' AND merged_into_id IS NULL LIMIT 1;
  IF NOT FOUND THEN
    RAISE WARNING '[1603] маршрута visitkamchatka-lake-topolov-winter нет';
    RETURN;
  END IF;
  IF COALESCE(v_desc, '') NOT LIKE '%Это длина в одну сторону%' THEN
    RAISE WARNING '[1603] описание не заменено, на месте другой текст: «%…»', left(COALESCE(v_desc, 'пусто'), 60);
  END IF;
  IF v_note IS DISTINCT FROM 'в одну сторону' THEN
    RAISE WARNING '[1603] пометка длины не поставлена: % км, «%»', COALESCE(v_km::text, 'не записано'), COALESCE(v_note, 'нет');
  END IF;
END $$;

COMMIT;
