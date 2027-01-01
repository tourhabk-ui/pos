-- 1659: Снимки с Викисклада — 19 местам, у которых не было ни одного фото
-- Created: 2027-01-01
--
-- ── Почему ────────────────────────────────────────────────────────────────
--
-- У 269 из 369 живых мест не было ни одного снимка. Кадры партнёров подобраны
-- раньше (1655), своих снимков этих мест у платформы нет — «по возможности»
-- владельца (14.10) здесь кончается, как в 1266 и 1271: Wikimedia Commons,
-- свободная лицензия, автор назван у каждого кадра.
--
-- ── Как отобраны ──────────────────────────────────────────────────────────
--
-- Поиск — scripts/commons-candidates.ts (по координатам места и по названию),
-- выбор — глазами. Взяты кадры, где видно само место и это подтверждает имя
-- файла автора или его координаты рядом с местом. Не взяты: снимки с подписью
-- автора поверх кадра (вулканы Арик и Фусса, озеро Начикинское), гейзер без
-- названия у площадки «Вид на гейзер Большой», жилой дом вместо Геологического
-- музея и кадры, где видна только округа.
--
--   - снимок кордона «Авачинский» — 1993 года, подпись это говорит;
--   - у спутникового снимка Кизимена (NASA, общественное достояние) срезан
--     справа чёрный край вне полосы съёмки.
--
-- Пережаты до 1600 px по длинной стороне, метаданные сняты, залиты media-to-s3
-- с ветки этого PR и прочитаны обратно. Автор, лицензия и страница файла —
-- из extmetadata Commons (прогоны поиска 1 и 2).
--
-- Ложатся в галерею, как 1655: первый кадр становится обложкой места сам
-- (lib/places/card-photos.ts), а снимок владельца или партнёра, который
-- поставят главным, встанет раньше без правки этих строк.
--
-- IDEMPOTENT: снимок с тем же ключом у места второй раз не ложится.

BEGIN;

CREATE TEMP TABLE _shots1659 (
  place_slug text, ord int, width int, height int, caption text,
  author text, license text, license_url text, source_url text, s3_key text
) ON COMMIT DROP;

INSERT INTO _shots1659 VALUES
  ('arka-stellera-komandorskie-ostrova', 1, 1600, 1200, 'Арка Стеллера на острове Беринга',
   'Vladimir Yakovlev', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%90%D1%80%D0%BA%D0%B0_%D0%A1%D1%82%D0%B5%D0%BB%D0%BB%D0%B5%D1%80%D0%B0_2014.jpg',
   'photos/commons/arka-stellera/arka-stellera-2014.jpg'),
  ('arka-stellera-komandorskie-ostrova', 2, 1600, 1200, 'Арка Стеллера с берега',
   'Чуян Галина Николаевна', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%90%D1%80%D0%BA%D0%B0_%D0%A1%D1%82%D0%B5%D0%BB%D0%BB%D0%B5%D1%80%D0%B0.JPG',
   'photos/commons/arka-stellera/arka-stellera-s-berega.jpg'),
  ('kamen-ambon', 1, 1600, 1200, 'Камень Амбон, за ним заснеженные вулканы',
   'Aleksandra Krasnova', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%9A%D0%B0%D0%BC%D0%B5%D0%BD%D1%8C_%D0%90%D0%BC%D0%B1%D0%BE%D0%BD,_%D0%9A%D0%B0%D0%BC%D1%87%D0%B0%D1%82%D0%BA%D0%B0.jpg',
   'photos/commons/kamen-ambon/kamen-ambon.jpg'),
  ('kanon-reki-studenoj', 1, 1600, 1067, 'Стены каньона реки Студёной',
   'Королев Павел', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%A0%D0%B5%D0%BA%D0%B0_%D0%A1%D1%82%D1%83%D0%B4%D0%B5%D0%BD%D0%B0%D1%8F.jpg',
   'photos/commons/kanon-studenoj/kanon-studenoj.jpg'),
  ('vulkan-bolshoj-semyachik', 1, 1134, 850, 'Вулкан Большой Семячик',
   'romrad', 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0',
   'https://commons.wikimedia.org/wiki/File:Russia,_Kamcatka,_Milkovo_-_Bolshoi_Semiachik_Volcano,_1720m_WMID2897264.jpg',
   'photos/commons/bolshoj-semyachik/bolshoj-semyachik.jpg'),
  ('skala-polennitsa', 1, 1600, 1067, 'Каменные столбы Скалы Поленницы',
   'Aysa t', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%A1%D0%BE%D0%BF%D0%BA%D0%B0_%D0%9F%D0%BE%D0%BB%D0%B5%D0%BD%D0%BD%D0%B8%D1%86%D0%B0.jpg',
   'photos/commons/skala-polennitsa/skala-polennitsa.jpg'),
  ('fumarola', 1, 1600, 1067, 'Фумаролы вулкана Мутновский',
   'Aysa t', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%92_%D1%86%D0%B0%D1%80%D1%81%D1%82%D0%B2%D0%B5_%D0%BE%D0%B3%D0%BD%D1%8F_%D0%B8_%D0%BB%D1%8C%D0%B4%D0%B0_1.jpg',
   'photos/commons/fumarola-mutnovskogo/fumaroly-i-sneg.jpg'),
  ('fumarola', 2, 1600, 1067, 'Серные отложения и пар у фумарол Мутновского',
   'Aysa t', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%9F%D0%B5%D1%80%D0%B5%D1%81%D0%B5%D1%87%D0%B5%D0%BD%D0%B8%D0%B5_%D1%81%D1%82%D0%B8%D1%85%D0%B8%D0%B9.jpg',
   'photos/commons/fumarola-mutnovskogo/par-nad-snegom.jpg'),
  ('fumarola', 3, 1600, 1200, 'Фумарола Мутновского вблизи: жёлтая кромка из серы',
   'Nimuel23', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%A4%D1%83%D0%BC%D0%B0%D1%80%D0%BE%D0%BB%D1%8B_%D0%B2%D1%83%D0%BB%D0%BA%D0%B0%D0%BD%D0%B0_%D0%9C%D1%83%D1%82%D0%BD%D0%BE%D0%B2%D1%81%D0%BA%D0%B8%D0%B9.jpg',
   'photos/commons/fumarola-mutnovskogo/zhelob-sery.jpg'),
  ('fumarola', 4, 1600, 1067, 'Фумарольное поле Мутновского',
   'Королев Павел', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:Kamchatka-869.jpg',
   'photos/commons/fumarola-mutnovskogo/fumarolnoe-pole.jpg'),
  ('kordon-avachinskij', 1, 1600, 1083, 'Базовый лагерь у Авачинского вулкана, 1993 год',
   'Giorgio Galeotti', 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0',
   'https://commons.wikimedia.org/wiki/File:Avachinsky_Volcano_Base_Camp_-_Kamchatka,_Russian_Federation_-_Summer_1993.jpg',
   'photos/commons/kordon-avachinskij/lager-1993.jpg'),
  ('ebeko', 1, 1600, 900, 'Кратеры вулкана Эбеко с воздуха',
   'Eugene Kaspersky', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:Ebeko2.jpg',
   'photos/commons/ebeko/ebeko-kratery-s-vozduha.jpg'),
  ('ebeko', 2, 1600, 900, 'Пар над кратерами вулкана Эбеко',
   'Eugene Kaspersky', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:Ebeko3.jpg',
   'photos/commons/ebeko/ebeko-krater-i-par.jpg'),
  ('sopka-goryachaya', 1, 1600, 1067, 'Сопка Горячая в снегу, вид с воздуха',
   'NadezhdaKhaustova', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%A1%D0%BE%D0%BF._%D0%93%D0%BE%D1%80%D1%8F%D1%87%D0%B0%D1%8F.jpg',
   'photos/commons/sopka-goryachaya/sopka-goryachaya-zimoj.jpg'),
  ('vulkan-kizimen-shchapinskaya-sopka', 1, 1600, 1460, 'Извержение Кизимена 6 января 2011 года, снимок со спутника',
   'Jesse Allen and Robert Simmon', 'Общественное достояние', NULL,
   'https://commons.wikimedia.org/wiki/File:Kizimen_Volcano_Russia_Jan_6_2011.jpg',
   'photos/commons/kizimen/kizimen-so-sputnika-2011.jpg'),
  ('hodutkinskie-goryachie-istochniki', 1, 1600, 910, 'Ходуткинские горячие источники с воздуха',
   'lusika33', 'CC BY 3.0', 'https://creativecommons.org/licenses/by/3.0',
   'https://commons.wikimedia.org/wiki/File:Yelizovsky_District,_Kamchatka_Krai,_Russia_-_panoramio_(5).jpg',
   'photos/commons/hodutkinskie-istochniki/hodutkinskie-istochniki.jpg'),
  ('vulkan-bakening', 1, 1600, 989, 'Вулкан Бакенинг',
   'Отачкин А.Е', 'Общественное достояние', NULL,
   'https://commons.wikimedia.org/wiki/File:Bakening_volcano.jpg',
   'photos/commons/bakening/bakening.jpg'),
  ('vulkan-taunshits', 1, 1024, 680, 'Вулкан Тауншиц',
   'Игорь Шпиленок', 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0',
   'https://commons.wikimedia.org/wiki/File:Taunshits.jpg',
   'photos/commons/taunshits/taunshits.jpg'),
  ('kihpinych', 1, 900, 596, 'Вулкан Кихпиныч с воздуха',
   'Игорь Шпиленок', 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0',
   'https://commons.wikimedia.org/wiki/File:Kikhpinych.jpg',
   'photos/commons/kihpinych/kihpinych.jpg'),
  ('ozero-zelenoe', 1, 1000, 642, 'Озеро Зелёное, на берегу цветёт пушица',
   'Ushakovm83', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%9E%D0%B7%D0%B5%D1%80%D0%BE_%D0%97%D0%B5%D0%BB%D0%B5%D0%BD%D0%BE%D0%B5.JPG',
   'photos/commons/ozero-zelenoe/ozero-zelenoe-pushitsa.jpg'),
  ('ozero-zelenoe', 2, 1000, 662, 'Озеро Зелёное и сопки над ним',
   'Ushakovm83', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%97%D0%B5%D0%BB%D0%B5%D0%BD%D0%BE%D0%B5.jpg',
   'photos/commons/ozero-zelenoe/ozero-zelenoe-bereg.jpg'),
  ('ozero-kronotskoe', 1, 900, 590, 'Кроноцкое озеро с воздуха',
   'Игорь Шпиленок', 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0',
   'https://commons.wikimedia.org/wiki/File:Lake_Kronotzkoe.jpg',
   'photos/commons/ozero-kronotskoe/ozero-kronotskoe-s-vozduha.jpg'),
  ('ozero-kronotskoe', 2, 1600, 1067, 'Острова на Кроноцком озере',
   'Malupasic', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%9E%D0%B7%D0%B5%D1%80%D0%BE_%D0%9A%D1%80%D0%BE%D0%BD%D0%BE%D1%86%D0%BA%D0%BE%D0%B5.jpg',
   'photos/commons/ozero-kronotskoe/ozero-kronotskoe-ostrova.jpg'),
  ('ozero-kronotskoe', 3, 1600, 673, 'Кроноцкая сопка над озером на закате',
   'Malupasic', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%9A%D1%80%D0%BE%D0%BD%D0%BE%D1%86%D0%BA%D0%B0%D1%8F_%D0%B8_%D0%B2%D1%83%D0%BB%D0%BA%D0%B0%D0%BD_%D0%9A%D1%80%D0%B0%D1%88%D0%B5%D0%BD%D0%B8%D0%BD%D0%BD%D0%B8%D0%BA%D0%BE%D0%B2%D0%B0_%D0%BD%D0%B0_%D0%B7%D0%B0%D0%BA%D0%B0%D1%82%D0%B5.jpg',
   'photos/commons/ozero-kronotskoe/ozero-kronotskoe-zakat.jpg'),
  ('vulkan-kronotskij-kronotskaya-sopka', 1, 900, 513, 'Кроноцкая сопка',
   'Игорь Шпиленок', 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0',
   'https://commons.wikimedia.org/wiki/File:Kronotsky_volcano.jpg',
   'photos/commons/vulkan-kronotskij/kronotskaya-sopka.jpg'),
  ('pamyatnik-vitusu-beringu', 1, 1600, 1067, 'Памятник Витусу Берингу в Петропавловске-Камчатском',
   'NadezhdaKhaustova', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0',
   'https://commons.wikimedia.org/wiki/File:%D0%9F%D0%B0%D0%BC%D1%8F%D1%82%D0%BD%D0%B8%D0%BA_%D0%BC%D0%BE%D1%80%D0%B5%D0%BF%D0%BB%D0%B0%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8E_%D0%92%D0%B8%D1%82%D1%83%D1%81%D1%83_%D0%91%D0%B5%D1%80%D0%B8%D0%BD%D0%B3%D1%831.jpg',
   'photos/commons/pamyatnik-beringu/pamyatnik-beringu-osenyu.jpg'),
  ('pamyatnik-vitusu-beringu', 2, 1600, 1067, 'Памятник Витусу Берингу летом',
   'Andrew4351', 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0',
   'https://commons.wikimedia.org/wiki/File:%D0%9F%D0%B0%D0%BC%D1%8F%D1%82%D0%BD%D0%B8%D0%BA_%D0%92%D0%B8%D1%82%D1%83%D1%81%D1%83_%D0%91%D0%B5%D1%80%D0%B8%D0%BD%D0%B3%D1%83_%D0%B2_%D0%9F%D0%B5%D1%82%D1%80%D0%BE%D0%BF%D0%B0%D0%B2%D0%BB%D0%BE%D0%B0%D1%81%D0%BA%D0%B5-%D0%9A%D0%B0%D0%BC%D1%87%D0%B0%D1%82%D1%81%D0%BA%D0%BE%D0%BC.jpg',
   'photos/commons/pamyatnik-beringu/pamyatnik-beringu-letom.jpg'),
  ('unana', 1, 900, 599, 'Вулкан Унана',
   'Игорь Шпиленок', 'CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0',
   'https://commons.wikimedia.org/wiki/File:Unana.jpg',
   'photos/commons/unana/unana.jpg');

INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height,
                                  caption, author, license, license_url, source_url, s3_key)
SELECT p.ark_id,
       COALESCE((SELECT max(g.position) FROM place_gallery_photos g WHERE g.ark_id = p.ark_id), 0) + s.ord,
       NULL::bytea, 'image/jpeg', s.width, s.height,
       s.caption, s.author, s.license, s.license_url, s.source_url, s.s3_key
  FROM _shots1659 s
  JOIN places p ON p.slug = s.place_slug AND p.merged_into_id IS NULL
 WHERE p.ark_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM place_gallery_photos g
                    WHERE g.ark_id = p.ark_id AND g.s3_key = s.s3_key)
ON CONFLICT (ark_id, position) DO NOTHING;

-- ── Исход называется вслух ────────────────────────────────────────────────
DO $$
DECLARE
  v_slug text;
BEGIN
  FOR v_slug IN
    SELECT DISTINCT s.place_slug
      FROM _shots1659 s
     WHERE NOT EXISTS (SELECT 1 FROM places p
                         JOIN place_gallery_photos g ON g.ark_id = p.ark_id AND g.s3_key = s.s3_key
                        WHERE p.slug = s.place_slug AND p.merged_into_id IS NULL)
     ORDER BY 1
  LOOP
    RAISE WARNING '[1659] место %: снимок не лёг — живой записи с таким адресом нет или у неё нет ark_id', v_slug;
  END LOOP;
END $$;

COMMIT;

-- Откат (снимки — не данные места, убрать их ничего не ломает):
-- DELETE FROM place_gallery_photos WHERE s3_key LIKE 'photos/commons/%';
