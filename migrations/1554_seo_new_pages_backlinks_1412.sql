-- 1554: обратные ссылки на новые страницы плана Сыщика 14.12.2026
-- (/workspace/seo/new-pages-plan/2026-12-14.md) из статьи /articles/zima.
--
-- 1. Раздел «Можно ли увидеть северное сияние на Камчатке?» — ссылка на
--    /severnoe-siyanie-na-kamchatke.
-- 2. Абзац про зимние занятия — ссылка на /kamchatka-za-3-dnya-zimoy.
--
-- Страницы создаются тем же PR. Идемпотентна: повторный прогон ничего не
-- меняет (ссылка уже есть).
-- Created: 2026-12-14

UPDATE articles
   SET body = replace(body,
         $old$Планировать зимнюю поездку только ради сияния не стоит.$old$,
         $new$Планировать зимнюю поездку только ради сияния не стоит. Подробнее — [Северное сияние на Камчатке: когда и где его видно](/severnoe-siyanie-na-kamchatke).$new$),
       updated_at = NOW()
 WHERE slug = 'zima'
   AND body LIKE '%Планировать зимнюю поездку только ради сияния не стоит.%'
   AND body NOT LIKE '%/severnoe-siyanie-na-kamchatke%';
