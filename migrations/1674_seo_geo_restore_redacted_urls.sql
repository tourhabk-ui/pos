-- Migration 1674: вернуть цены и URL в замерах цитирования №14–16 (#5000).
-- Created: 2027-01-02
--
-- 01.01 фильтр ПД заменил на «[телефон]» два ценовых диапазона и пять
-- сторонних URL в items. Счётчики (answers_total, cited_*) верные и здесь
-- не меняются: правится только JSON items, и только если текущее значение
-- всё ещё испорченное. Повторный прогон ничего не делает.
--
-- Индекс ответа — с нуля, номер источника — с единицы (источник 11 → sources,10).
-- Текст ответа длиннее цены: фрагмент «[телефон] ₽» меняется, только если
-- он в тексте ровно один. Два таких фрагмента — не угадываем, строка не трогается.

-- №14, ответы 12 и 13, источник 11.
UPDATE seo_geo_measurements
   SET items = jsonb_set(
         items,
         '{answers,12,sources,10}',
         to_jsonb('https://ria.ru/20250415/kamchatka-2011238506.html'::text)
       )
 WHERE id = 14
   AND items #>> '{answers,12,sources,10}' = 'https://ria.ru/20250415/kamchatka-[телефон].html';

UPDATE seo_geo_measurements
   SET items = jsonb_set(
         items,
         '{answers,13,sources,10}',
         to_jsonb('https://ria.ru/20250415/kamchatka-2011238506.html'::text)
       )
 WHERE id = 14
   AND items #>> '{answers,13,sources,10}' = 'https://ria.ru/20250415/kamchatka-[телефон].html';

-- №15, ответ 1: цена; ответ 7, источник 17.
UPDATE seo_geo_measurements
   SET items = jsonb_set(
         items,
         '{answers,1,text}',
         to_jsonb(replace(items #>> '{answers,1,text}', '[телефон] ₽', '95 000–140 000 ₽'))
       )
 WHERE id = 15
   AND strpos(items #>> '{answers,1,text}', '[телефон] ₽') > 0
   AND strpos(
         substr(items #>> '{answers,1,text}', strpos(items #>> '{answers,1,text}', '[телефон] ₽') + 1),
         '[телефон] ₽'
       ) = 0;

UPDATE seo_geo_measurements
   SET items = jsonb_set(
         items,
         '{answers,7,sources,16}',
         to_jsonb('https://ria.ru/20260801/kamchatka-2108344112.html'::text)
       )
 WHERE id = 15
   AND items #>> '{answers,7,sources,16}' = 'https://ria.ru/20260801/kamchatka-[телефон].html';

-- №16, ответ 1: цена и источник 8; ответ 7, источник 18.
UPDATE seo_geo_measurements
   SET items = jsonb_set(
         items,
         '{answers,1,text}',
         to_jsonb(replace(items #>> '{answers,1,text}', '[телефон] ₽', '95 000–110 000 ₽'))
       )
 WHERE id = 16
   AND strpos(items #>> '{answers,1,text}', '[телефон] ₽') > 0
   AND strpos(
         substr(items #>> '{answers,1,text}', strpos(items #>> '{answers,1,text}', '[телефон] ₽') + 1),
         '[телефон] ₽'
       ) = 0;

UPDATE seo_geo_measurements
   SET items = jsonb_set(
         items,
         '{answers,1,sources,7}',
         to_jsonb('https://ria.ru/20250415/kamchatka-2011238506.html?utm_medium=desktop&utm_referrer=https%3A%2F%2Fdzen.ru%2Fnews%2Fstory%2F9ae70b26-5564-52aa-9ad3-f863c8c86793&utm_source=yxnews'::text)
       )
 WHERE id = 16
   AND items #>> '{answers,1,sources,7}' = 'https://ria.ru/20250415/kamchatka-[телефон].html?utm_medium=desktop&utm_referrer=https%3A%2F%2Fdzen.ru%2Fnews%2Fstory%2F9ae70b26-5564-52aa-9ad3-f863c8c86793&utm_source=yxnews';

UPDATE seo_geo_measurements
   SET items = jsonb_set(
         items,
         '{answers,7,sources,17}',
         to_jsonb('https://vegatourkamchatka.ru/tproduct/980567083242-avachinskii-vulkan'::text)
       )
 WHERE id = 16
   AND items #>> '{answers,7,sources,17}' = 'https://vegatourkamchatka.ru/tproduct/[телефон]-avachinskii-vulkan';

COMMENT ON COLUMN seo_geo_measurements.items IS
  'Сырьё: {pages, queries} у поиска, {answers} у ИИ. В тексте ответов закрыты телефоны и почты; цены и адреса страниц остаются. URL источников хранятся как пришли, кроме ссылок-контактов (wa.me и подобных).';
