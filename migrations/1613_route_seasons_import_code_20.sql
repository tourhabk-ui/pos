-- 1613: сезон двадцати маршрутов, у которых остался код импорта `all`.
--
-- Слово владельца 28.12: «да, разбери эти 20 маршрутов по паспортам» — на
-- вариант «где сезон подтверждён, запишу его, круглогодичные оставлю, а где
-- источника нет, будет „сезон не записан“».
--
-- Код `all` импорт ставил, когда сезона не знал: карточка его прячет, а оценка
-- дня (isInSeason) читает как «круглый год». Паспорта прочитаны 28.12 (прогон
-- Actions 52250522111 и прежние распознавания); ответ разный:
--
-- 1. Круглый год — слова паспорта, а не догадка импорта: девять маршрутов.
--    Пишутся словами: `all` на карточке не показывается. У «Живой воды» паспорт
--    ограничивает посещение в гнездовой период, у Вилючинского велит узнавать об
--    открытии в дирекции парка — это сказано там же. У Долины Смерти и «Парящей
--    земли Узона» в графе «Месяц» стоит «декабрь-январь» при «круглогодично» —
--    описка бланка, взято время года.
-- 2. Месяцы — пять маршрутов. Авачинский вулкан и Пионерская сопка — паспорт
--    парка; Верблюд — страница парка «Номера маршрутов», зимний маршрут, с
--    которым карточка связана 1468.
-- 3. «В период открытой навигации» — морские экскурсии Кроноцкого заповедника:
--    месяцев паспорт не называет, и оценка дня о сезоне молчит.
-- 4. Источника нет — четыре: у «Семячикский лиман — Долина гейзеров» в файле нет
--    страницы с сезоном; Ганальских востряков, Диких озерков и сопки Никольской
--    нет ни в списке маршрутов парков, ни среди известных паспортов реестра.
--    Сезон снимается: «не записан» честнее, чем «круглый год».
--
-- Меняется только код импорта в обеих записях (колонка и metadata, карточка
-- читает metadata); правку человека миграция не трогает и называет вслух.
-- Повтор ничего не меняет.

BEGIN;

CREATE TEMP TABLE _season_1613 (slug text, season text) ON COMMIT DROP;
INSERT INTO _season_1613 VALUES
  ('visitkamchatka-malkin-all-seasones',  'круглый год'),
  ('visitkamchatka-petr-all-seasones',    'круглый год'),
  ('visitkamchatka-kultuch-all-seasones', 'круглый год'),
  ('visitkamchatka-ukp-tranzit',          'круглый год'),
  ('visitkamchatka-pihta',                'круглый год'),
  ('visitkamchatka-death-valley',         'круглый год'),
  ('visitkamchatka-uzon-land',            'круглый год'),
  ('visitkamchatka-living-water',         'круглый год; с 1 мая по 20 июля посещение ограничено'),
  ('visitkamchatka-viluch-volcano',       'круглый год; открыт ли маршрут, узнавайте в дирекции парка'),
  ('visitkamchatka-poperech',             '1 июля - 31 октября'),
  ('visitkamchatka-crystal-waters',       '1 июля - 31 октября'),
  ('voshozhdenie-na-avachinskij-vulkan',  'лето - осень; июнь - октябрь'),
  ('sopka-pionerskaya',                   'лето - осень; июнь - сентябрь'),
  ('na-avachinskij-pereval-i-ekstruziyu-verblyud-marshrut', 'зима-весна; декабрь - май'),
  ('visitkamchatka-olga',                 'в период открытой навигации'),
  ('visitkamchatka-morskie-obitateli',    'в период открытой навигации'),
  ('visitkamchatka-sem-liman-geyzers',    NULL),
  ('ganalskie-vostryaki-2',               NULL),
  ('dikie-ozerki-marshrut',               NULL),
  ('sopka-nikolskaya-2',                  NULL);

UPDATE kamchatka_routes kr
   SET season = s.season,
       metadata = CASE
         WHEN s.season IS NULL THEN COALESCE(kr.metadata, '{}'::jsonb) - 'season'
         ELSE jsonb_set(COALESCE(kr.metadata, '{}'::jsonb), '{season}', to_jsonb(s.season)) END,
       updated_at = NOW()
  FROM _season_1613 s
 WHERE kr.slug = s.slug
   AND kr.merged_into_id IS NULL
   AND COALESCE(btrim(lower(kr.season)), '') IN ('', 'all')
   AND COALESCE(btrim(lower(kr.metadata->>'season')), '') IN ('', 'all')
   AND (kr.season IS DISTINCT FROM s.season OR kr.metadata->>'season' IS DISTINCT FROM s.season);

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT s.slug, s.season AS want, kr.slug AS found, kr.season AS have, kr.metadata->>'season' AS have_meta
      FROM _season_1613 s
      LEFT JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
     WHERE kr.slug IS NULL OR kr.season IS DISTINCT FROM s.season OR kr.metadata->>'season' IS DISTINCT FROM s.season
  LOOP
    RAISE WARNING '[1613] сезон %: ждали «%», в колонке «%», в metadata «%»', r.slug, COALESCE(r.want, 'не записан'),
      CASE WHEN r.found IS NULL THEN 'маршрута нет' ELSE COALESCE(r.have, 'пусто') END, COALESCE(r.have_meta, 'пусто');
  END LOOP;
END $$;

COMMIT;
