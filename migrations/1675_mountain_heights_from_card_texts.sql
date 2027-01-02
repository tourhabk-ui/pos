-- 1675: высота гор — из текста их же карточек в поле профиля (#5003, часть 3)
--
-- Замер 02.01.2027 по /api/places/<id>: из 126 живых вулканов и гор высота
-- записана у одной (Вачкажец, 1244). При этом у большинства она стоит в тексте
-- карточки, взятом из источника: «Высота — 2882 м», «вулкан высотой 2751 м (по
-- данным KVERT)». Поэтому страж отвечал агенту и туристу «в базе не записана
-- высота» рядом с карточкой, где высота названа, а прогноз у вершины (#5114)
-- для этих гор не считался.
--
-- Что берётся. Только число, которое уже опубликовано на карточке этого места.
-- Новых сведений миграция не вносит: источник — источник текста карточки
-- (его карточка называет под описанием).
--
-- Чего здесь нет, и почему:
--   * гор, у которых источники спорят (Дикий Хребет, Леутонгей, Междусопочный,
--     Сергеева, Теклетунуп, Ульваней, Чинейнейн): выбирать одно число за
--     источники не стали, оба стоят в тексте карточки;
--   * «Вулкан Толбачик» — это две вершины, 3682 и 3085 м; у каждой своя карточка;
--   * гор, в тексте которых высоты вершины нет (Вилючинский, Карымский, Камень,
--     Дзензур и другие): нужен источник, а не догадка.
--
-- У записи из нескольких вершин берётся высшая, названная в тексте: Айнелькан,
-- Гамчен, Жупановский, Кихпиныч, группы Ломоносова и Ольхового. Дробные значения
-- округлены до метра: колонка целая.
--
-- Правило то же, что у 1170: высоту шаблон 070 не выдумывал, поэтому
-- profile_source не меняется и остальной профиль не трогается. Строка меняется,
-- только если высота пуста и число по-прежнему стоит в тексте карточки: текст
-- успели исправить — поле не заполняется старым числом. Нет строки профиля — не
-- заводим: умолчания таблицы принесли бы лимиты и опасности, которых никто не мерил.
--
-- IDEMPOTENT: повтор ничего не меняет.

DO $$
DECLARE
  v_total integer;
  v_done  integer;
  v_left  text;
BEGIN
  DROP TABLE IF EXISTS _heights_1675;
  CREATE TEMP TABLE _heights_1675 (slug text PRIMARY KEY, height_m integer NOT NULL, said text NOT NULL) ON COMMIT DROP;
  INSERT INTO _heights_1675 (slug, height_m, said) VALUES
    ('ajnelkan', 1824, '1823,9'),
    ('alngej', 1822, '1822'),
    ('atlasova', 1764, '1764'),
    ('bezymyannyj', 2882, '2882'),
    ('bolshaya-kytepana', 1502, '1502'),
    ('burlyashchij', 1100, '1100'),
    ('vostochnyj-baranij', 1320, '1320'),
    ('vulkan-aag', 2310, '2310'),
    ('vulkan-avachinskij', 2751, '2751'),
    ('vulkan-arik', 2166, '2166'),
    ('vulkan-bakening', 2276, '2276'),
    ('vulkan-gorelyj', 1829, '1829'),
    ('vulkan-kambalnaya-sopka', 2161, '2161'),
    ('vulkan-kizimen-shchapinskaya-sopka', 2485, '2485'),
    ('vulkan-klyuchevskaya-sopka', 4750, '4750'),
    ('vulkan-ksudach', 1079, '1079'),
    ('vulkan-mutnovskij', 2323, '2323'),
    ('vulkan-ploskij-tolbachik', 3085, '3085'),
    ('vulkan-prihodchenko', 1138, '1138'),
    ('vulkan-ushkovskij-ploskij-dalnij', 3943, '3943'),
    ('vulkan-hodutka-zateryannyj-mir', 2090, '2090'),
    ('vulkan-chikurachki', 1816, '1816'),
    ('gamchen', 2577, '2577'),
    ('golaya', 858, '858'),
    ('gora-ostraya', 1233, '1233'),
    ('gora-sedlo', 1115, '1115'),
    ('gruppa-lomonosova-gruppa-vulkanov', 1681, '1681'),
    ('gruppa-olhovogo', 681, '681'),
    ('zhupanovskij', 2929, '2929'),
    ('zhyoltyj', 1886, '1885,8'),
    ('zapadnyj-baranij', 1425, '1425'),
    ('ichinskij-vulkan', 3631, '3631'),
    ('kamenistyj', 1758, '1758'),
    ('karpinskogo', 1345, '1345'),
    ('kahtana', 1217, '1217'),
    ('kihpinych', 1552, '1552'),
    ('kozelskij', 2190, '2190'),
    ('koryakskaya-sopka', 3456, '3456'),
    ('lagernyj', 1961, '1961'),
    ('langtutkin', 1534, '1534'),
    ('malaya-udina', 1945, '1945'),
    ('opala', 2475, '2475'),
    ('ostraya-sopka', 2552, '2552'),
    ('ostryj-tolbachik', 3682, '3682'),
    ('piratkovskij', 1322, '1322'),
    ('ploskij', 1236, '1236'),
    ('snezhnyj', 2211, '2211'),
    ('sopka-glinyanaya', 1214, '1214'),
    ('sopka-goryachaya', 721, '721'),
    ('sopka-nikolskaya', 103, '103'),
    ('tolmachyova', 1415, '1415'),
    ('uka', 1607, '1607'),
    ('unana', 2192, '2192'),
    ('hangar', 1967, '1967'),
    ('harchinskij', 1410, '1410'),
    ('hrebet-vernadskogo', 1184, '1183,8'),
    ('chashakondzha', 2526, '2526'),
    ('shiveluch', 3283, '3283'),
    ('shish', 2346, '2346'),
    ('shishejka', 379, '379'),
    ('shishel', 2525, '2525'),
    ('shlen', 1018, '1018'),
    ('ebeko', 1156, '1156'),
    ('ekstruziya-verblyud', 1250, '1250'),
    ('yuzhnyj-cherpuk', 1778, '1778');

  UPDATE location_safety_profile sp
     SET altitude_m = h.height_m, updated_at = NOW()
    FROM places p
    JOIN _heights_1675 h ON h.slug = p.slug
   WHERE sp.agent_route_id = p.ark_id
     AND p.merged_into_id IS NULL
     AND sp.altitude_m IS NULL
     -- Число целиком и в метрах: «681» внутри «1681» или «1 681» — другая высота.
     AND COALESCE(p.description, '')
         ~ (E'(?<![0-9])(?<![0-9][ .,\u00A0\u202F])' || h.said || E'[ \u00A0\u202F]?м');
  GET DIAGNOSTICS v_done = ROW_COUNT;

  SELECT COUNT(*) INTO v_total FROM _heights_1675;
  SELECT string_agg(h.slug, ', ' ORDER BY h.slug) INTO v_left
    FROM _heights_1675 h
   WHERE NOT EXISTS (
     SELECT 1 FROM places p JOIN location_safety_profile sp ON sp.agent_route_id = p.ark_id
      WHERE p.slug = h.slug AND sp.altitude_m IS NOT NULL);
  RAISE NOTICE '[1675] записано высот: % из %', v_done, v_total;
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1675] высота не записана (нет места, профиля или числа в тексте): %', v_left;
  END IF;
END $$;
