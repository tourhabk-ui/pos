-- 1655: Снимки партнёров на местах — подобраны глазами, а не по связи тура
-- Created: 2026-12-31
--
-- ── Почему ────────────────────────────────────────────────────────────────
--
-- Место без своего фото с 21.11 получало снимок тура автоматически: первый
-- кадр тура, у которого это место записано главным, точкой пути или в
-- программе. Что на кадре, правило не знало. Просмотр 31.12: на карточке
-- вулкана Академии Наук и Горячереченских источников стоял кратер Малого
-- Семячика, на Камне Амбоне и Скале Поленнице — Ключевская сопка, на Ксудаче —
-- вид с моря на Вилючинский. Владелец 31.12: «да, подбери снимки операторов».
--
-- ── Правило ───────────────────────────────────────────────────────────────
--
--   - просмотрены все 400 снимков живых туров; взяты только те, где видно само
--     место. Где место на кадре не узнаётся наверняка, снимка нет;
--   - порядок в галерее — после уже стоящих кадров, партнёры по алфавиту
--     (CLAUDE.md §0); несколько кадров одного партнёра — только там, где у
--     других партнёров снимка этого места нет;
--   - подпись «Фото: <партнёр>» со ссылкой на его страницу даёт partner_id
--     (1431), согласия не требуется (решение владельца 20–21.11);
--   - объект — тот же, что у тура, без копирования: ключ `photos/<партнёр>/…`
--     или `images/tours/…`. Уменьшенные копии режет раздача галереи (?w=).
--
-- Автоматическая подстановка снята в коде тем же PR (lib/places/card-photos).
-- Подходящего снимка не нашлось и фото не стало у восьми мест: Апачинские,
-- Горячереченские и Ходуткинские источники, вулкан Академии Наук, Каменный
-- городок, Камень Амбон, Скала Поленница, каньон реки Студёной.
--
-- IDEMPOTENT: кадр с тем же ключом у места уже есть — строка не добавляется.

BEGIN;

CREATE TEMP TABLE _shots1655 (
  place_slug text, partner_slug text, s3_key text, width int, height int, caption text, ord int
) ON COMMIT DROP;

INSERT INTO _shots1655 VALUES
  ('avachinskaya-buhta', 'laguna-expedition', 'photos/laguna-expedition/siti-tur-tuda-gde-vstaet-solntse-cover.jpg', 1365, 1023,
   'Авачинская бухта и порт Петропавловска-Камчатского', 1),
  ('avachinskaya-buhta', 'laguna-expedition', 'photos/laguna-expedition/mys-mayachnyj-khalaktyrskij-plyazh-2.jpg', 1600, 1068,
   'Авачинская бухта у выхода в океан: скалы Три Брата, за ними Вилючинский вулкан', 2),
  ('avachinskij-pereval', 'andrey-zaporozhets', 'images/tours/tour_3371cb2fb050.jpg', 2048, 1542,
   'База у подножия Авачинского вулкана', 1),
  ('avachinskij-pereval', 'laguna-expedition', 'photos/laguna-expedition/k-domashnim-vulkanam-na-vezdekhode-sever-truck-cover.jpg', 1600, 900,
   'Авачинский перевал зимой, за ним Корякская сопка', 2),
  ('avachinskij-pereval', 'mestechko', 'photos/mestechko/avachinskiy-pereval-02.jpg', 1200, 860,
   'Авачинский перевал летом: евражка и Авачинский вулкан', 3),
  ('vulkan-avachinskij', 'andrey-zaporozhets', 'images/tours/tour_442c725f255a.jpg', 2048, 1536,
   'Вершина Авачинского вулкана, за ней Корякская сопка', 1),
  ('vulkan-avachinskij', 'laguna-expedition', 'photos/laguna-expedition/obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki-4.jpg', 1600, 1067,
   'Кратер Авачинского вулкана с воздуха', 2),
  ('vulkan-avachinskij', 'mestechko', 'photos/mestechko/oblet-koryakskiy-avachinskiy-03.jpg', 720, 516,
   'Кратер Авачинского вулкана с воздуха, за ним Корякская сопка', 3),
  ('ekstruziya-verblyud', 'andrey-zaporozhets', 'images/tours/tour_412f8e9d5c6b.jpg', 2048, 1542,
   'Экструзия Верблюд летом', 1),
  ('ekstruziya-verblyud', 'laguna-expedition', 'photos/laguna-expedition/k-domashnim-vulkanam-na-vezdekhode-sever-truck-2.jpg', 1600, 900,
   'Экструзия Верблюд зимой', 2),
  ('halaktyrskij-plyazh', 'andrey-zaporozhets', 'images/tours/tour_b1b88107f711.jpg', 2048, 1542,
   'Халактырский пляж: чёрный песок и океан', 1),
  ('halaktyrskij-plyazh', 'laguna-expedition', 'photos/laguna-expedition/kamchatka-na-maksimum-letnij-marshrut-4.jpg', 1600, 898,
   'Халактырский пляж с воздуха', 2),
  ('halaktyrskij-plyazh', 'mestechko', 'photos/mestechko/halaktyrskiy-plyazh-03.jpg', 800, 533,
   'Халактырский пляж в снегу', 3),
  ('mys-kekurnyj', 'mestechko', 'photos/mestechko/buhta-russkaya-01.jpg', 1422, 800,
   'Мыс Кекурный и скалы у входа в бухту Русскую, вид с воздуха', 1),
  ('vulkan-mutnovskij', 'andrey-zaporozhets', 'photos/zaporozhets/mutnovsky-tundra.jpg', 1200, 1600,
   'Мутновский вулкан летом', 1),
  ('vulkan-mutnovskij', 'laguna-expedition', 'photos/laguna-expedition/obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya-1.jpg', 1600, 1200,
   'Кратер Мутновского вулкана: ледник и фумаролы', 2),
  ('vulkan-mutnovskij', 'mestechko', 'photos/mestechko/oblet-vilyuchinskiy-mutnovskiy-gorelyy-01.jpg', 1200, 860,
   'Паровой столб в кратере Мутновского вулкана', 3),
  ('kanon-opasnyj', 'andrey-zaporozhets', 'photos/zaporozhets/opasny-canyon.jpg', 1600, 1200,
   'Каньон Опасный', 1),
  ('kanon-opasnyj', 'laguna-expedition', 'photos/laguna-expedition/kanon-opasnyj-4.jpg', 1024, 1280,
   'Каньон Опасный, вид вниз по ручью', 2),
  ('vodopad-opasnyj-mutnovskij', 'andrey-zaporozhets', 'photos/zaporozhets/opasny-canyon-waterfall.jpg', 1200, 1600,
   'Водопад Опасный в начале каньона', 1),
  ('vodopad-opasnyj-mutnovskij', 'laguna-expedition', 'photos/laguna-expedition/kanon-opasnyj-2.jpg', 1024, 1280,
   'Водопад Опасный вблизи', 2),
  ('mertvyj-les', 'andrey-zaporozhets', 'photos/zaporozhets/tolbachik-dead-forest.jpg', 1600, 1205,
   'Мёртвый лес у Толбачика', 1),
  ('mertvyj-les', 'volcanoesland', 'photos/volcanoesland/ploskiy-tolbachik-01.jpg', 902, 507,
   'Сухие стволы Мёртвого леса, за ними вулканы', 2),
  ('mertvyj-les', 'mestechko', 'photos/mestechko/tolbachik-standard-01.jpg', 800, 450,
   'Мёртвый лес на закате', 3),
  ('vulkan-tolbachik', 'andrey-zaporozhets', 'photos/zaporozhets/tolbachik-plosky-view.jpg', 1200, 1600,
   'Дорога по Толбачинскому долу: заснеженный Толбачик и шлаковые конусы', 1),
  ('vulkan-tolbachik', 'volcanoesland', 'photos/volcanoesland/treking-vokrug-ploskogo-tolbachika-01.jpg', 902, 507,
   'Толбачик: слева Плоский, справа Острый', 2),
  ('ostryj-tolbachik', 'volcanoesland', 'photos/volcanoesland/treking-vokrug-ploskogo-tolbachika-01.jpg', 902, 507,
   'Острый Толбачик, левее — Плоский', 1),
  ('lavovye-peshchery-vulkana-tolbachik', 'mestechko', 'photos/mestechko/tolbachik-standard-03.jpg', 800, 1067,
   'Вход в лавовую пещеру у Толбачика', 1),
  ('uzon', 'volcanoesland', 'photos/volcanoesland/kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha-05.jpg', 902, 507,
   'Грязевые котлы в кальдере Узон', 1),
  ('uzon', 'mestechko', 'photos/mestechko/dolina-geyzerov-04.jpg', 915, 656,
   'Кальдера Узон осенью: тундра и настилы', 2),
  ('vulkan-ksudach', 'mestechko', 'photos/mestechko/kurilskoe-ozero-03.jpg', 1200, 860,
   'Озёра в кальдере вулкана Ксудач', 1),
  ('kaldera-kurilskoe-ozero', 'volcanoesland', 'photos/volcanoesland/avtotur-kurilskoe-ozero-04.jpg', 902, 507,
   'Курильское озеро и вулкан Ильинский', 1),
  ('kaldera-kurilskoe-ozero', 'mestechko', 'photos/mestechko/kurilskoe-ozero-05.jpg', 1200, 860,
   'Курильское озеро с воздуха', 2),
  ('ganalskie-vostryaki', 'andrey-zaporozhets', 'images/tours/tour_66d4405fe772.jpg', 1600, 1067,
   'Ганальские Востряки, озерцо под гребнем', 1),
  ('ganalskie-vostryaki', 'andrey-zaporozhets', 'images/tours/tour_50363081fdc6.jpg', 2048, 1542,
   'Ганальские Востряки летом', 2),
  ('ganalskie-vostryaki', 'andrey-zaporozhets', 'images/tours/tour_8c7ed9dbd9d0.jpg', 2048, 1366,
   'Тропа к Ганальским Вострякам', 3),
  ('ozero-tahkoloch', 'andrey-zaporozhets', 'images/tours/tour_90e939635076.jpg', 4032, 3024,
   'Озеро Тахколоч осенью', 1),
  ('ozero-tahkoloch', 'mestechko', 'photos/mestechko/vachkazhets-05.jpg', 800, 1067,
   'Озеро Тахколоч летом', 2),
  ('vulkan-klyuchevskaya-sopka', 'volcanoesland', 'photos/volcanoesland/treking-podnozhie-klyuchevskoy-01.jpg', 902, 507,
   'Ключевская сопка и шлаковые конусы у её подножия', 1),
  ('kamen', 'volcanoesland', 'photos/volcanoesland/treking-podnozhie-klyuchevskoy-05.jpg', 902, 507,
   'Вулкан Камень; правее — дымящийся Безымянный и Ключевская сопка', 1),
  ('kamen', 'volcanoesland', 'photos/volcanoesland/voskhozhdenie-klyuchevskaya-sopka-05.jpg', 902, 507,
   'Вершина вулкана Камень со склона Ключевской сопки', 2),
  ('bezymyannyj', 'volcanoesland', 'photos/volcanoesland/treking-podnozhie-klyuchevskoy-02.jpg', 902, 508,
   'Слева направо: вулканы Безымянный, Камень и Ключевская сопка', 1),
  ('karymshinskie-istochniki', 'laguna-expedition', 'photos/laguna-expedition/karymshinskie-termalnye-istochniki-cover.jpg', 1280, 720,
   'Карымшинские источники зимой', 1),
  ('krater-troitskogo', 'volcanoesland', 'photos/volcanoesland/treking-karymskiy-malyy-semyachik-nalychevo-01.jpg', 902, 507,
   'Озеро в кратере Троицкого на вулкане Малый Семячик', 1),
  ('krater-troitskogo', 'mestechko', 'photos/mestechko/dolina-geyzerov-02.jpg', 958, 688,
   'Кратер Троицкого с воздуха', 2),
  ('vulkan-karymskaya-sopka', 'volcanoesland', 'photos/volcanoesland/treking-karymskiy-malyy-semyachik-nalychevo-04.jpg', 902, 507,
   'Вулкан Карымская сопка', 1);

INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height,
                                  caption, author, license, license_url, source_url, s3_key, partner_id)
SELECT p.ark_id,
       COALESCE((SELECT max(g.position) FROM place_gallery_photos g WHERE g.ark_id = p.ark_id), 0) + s.ord,
       NULL::bytea, 'image/jpeg', s.width, s.height,
       s.caption, pa.name, NULL::text, NULL::text, NULL::text, s.s3_key, pa.id
  FROM _shots1655 s
  JOIN places p ON p.slug = s.place_slug AND p.merged_into_id IS NULL
  JOIN partners pa ON pa.slug = s.partner_slug
 WHERE p.ark_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM place_gallery_photos g
                    WHERE g.ark_id = p.ark_id AND g.s3_key = s.s3_key)
ON CONFLICT (ark_id, position) DO NOTHING;

-- ── Исход называется вслух ────────────────────────────────────────────────
DO $$
DECLARE
  v_expected int;
  v_present int;
  v_missing text;
BEGIN
  SELECT count(*) INTO v_expected FROM _shots1655;
  SELECT count(*) INTO v_present
    FROM _shots1655 s
    JOIN places p ON p.slug = s.place_slug AND p.merged_into_id IS NULL
    JOIN partners pa ON pa.slug = s.partner_slug
    JOIN place_gallery_photos g ON g.ark_id = p.ark_id AND g.s3_key = s.s3_key AND g.partner_id = pa.id;
  SELECT string_agg(DISTINCT s.place_slug || ' / ' || s.partner_slug, ', ') INTO v_missing
    FROM _shots1655 s
   WHERE NOT EXISTS (SELECT 1 FROM places p WHERE p.slug = s.place_slug AND p.merged_into_id IS NULL AND p.ark_id IS NOT NULL)
      OR NOT EXISTS (SELECT 1 FROM partners pa WHERE pa.slug = s.partner_slug);

  IF v_missing IS NOT NULL THEN
    RAISE WARNING '[1655] место или партнёр не найдены по slug: %', v_missing;
  END IF;
  RAISE NOTICE '[1655] кадров партнёров на местах: % из %', v_present, v_expected;
END $$;

COMMIT;
