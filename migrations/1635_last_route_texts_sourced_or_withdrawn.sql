-- Migration 1635: последние описания маршрутов без источника
-- Created: 2026-12-29
--
-- Завершает 1630, 1631 и 1633. Слова владельца 29.12: «нужно искать на Камчатских источниках».
-- 22 текста — по паспортам парка «Вулканы Камчатки» и Министерства туризма края, порталам topkam.ru
-- и visitkamchatka.ru; где их нет — по уже записанным источникам мест (1480, 1481, 1252).
-- 8 текстов сняты: источника о самом месте не нашлось. Главной карточке Авачинского
-- вулкана возвращается описание — по паспорту №7.
--
-- Мыс Маячный: 1633 писала «паспорта нет», а он есть (2022 год) — исправлено здесь.
-- Бухта Тихая: точка 53.1/159.4 стояла в открытом океане, а бухта — в Авачинской бухте;
-- точка, линия и связь с мысом Налычева сняты, новой координаты с источником нет.
--
-- Где источники расходятся: Асачинские источники — у южного подножия Асачи (topkam.ru), а не к
-- востоку от вулкана; Халактырский пляж — больше 30 км (паспорт 2019 года).
--
-- Прежний текст — в архивную колонку; переписанное человеком и решение владельца не трогаются.
-- IDEMPOTENT.

BEGIN;

CREATE TEMP TABLE _texts_1635 (
  slug      text PRIMARY KEY,
  old_start text NOT NULL,
  new_text  text NOT NULL,
  facts     jsonb NOT NULL
) ON COMMIT DROP;

INSERT INTO _texts_1635 (slug, old_start, new_text, facts) VALUES
  ('ozero-zelenoe-marshrut',
   $t$Озеро Зеленое входит в число природных достопримечательностей Камчатск$t$,
   $t$Летний поход к озеру Зелёному в природном парке «Вилючинский». В одну сторону 6,1 км, это 2–2,5 часа.

Тропа начинается слева от технического проезда к Мутновской ГеоЭС. От посёлка Термальный по нему едут около 27,5 км. Первые 2,5 км идут по натоптанной тропе с метками через ольховый стланик. Потом тропа поднимается на перевал высотой 560 метров и спускается к озеру. Перевал проходят напрямик, с крутым подъёмом и спуском, или в обход.

Вода по пути есть, но запас берут с собой. Связи нет на всём маршруте. Детям до 12 лет он не рекомендован.

Сезон — с июня по октябрь, открыт ли маршрут, узнают в дирекции парка. Перед выходом нужны разрешение парка «Вулканы Камчатки» и регистрация группы в МЧС не позднее чем за 10 рабочих дней.$t$,
   '["https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_3_k_ozeru_zelenomu_letnij.pdf"]'::jsonb),
  ('lavovye-peshchery-vulkana-tolbachik-marshrut',
   $t$Лавовые пещеры вулкана Толбачик — это естественные полости, оставленны$t$,
   $t$Пещеры-лавоводы у вулкана Плоский Толбачик, на лавовых полях извержения 2012–2013 годов. Это природный парк «Ключевской».

К ним ходят от кордона «Клешня». По паспорту парка это кольцо в 10 км на один день: пещеры, лавовые потоки и подъём на конус прорыва имени Набоко, 1730 метров. Проход по пещерам паспорт относит к самым опасным участкам. Он советует налобный фонарь, прочные перчатки и наколенники.

Воды и связи на маршруте нет, воду несут с собой. От посёлка Козыревск едут на внедорожнике около 75 км по лесной дороге, с двумя бродами через реку Студёную. В начале лета река разливается.

Сезон — с июня по сентябрь. Детям до 10 лет маршрут не рекомендован. Перед выходом нужны разрешение парка «Вулканы Камчатки» и регистрация группы в МЧС не позднее чем за 10 рабочих дней.$t$,
   '["https://www.vulcanikamchatki.ru/files/pasporta_2024/1_pasport_po_sledam_nedavnih_izverzhenij.pdf"]'::jsonb),
  ('skaly-halaktyrskie-marshrut',
   $t$Халактырские скалы — это треккинговый маршрут на Камчатке, который при$t$,
   $t$Пеший маршрут из посёлка Заозёрный к Халактырским скалам у океана. От автобусной остановки до скал 6,5 км, это около 1 часа 40 минут.

Первые 4 км идут по дороге вдоль полей до леса. Дальше лесная дорога: большую яму с водой обходят справа, ручей переходят по бетонным плитам. Тропа на скалу начинается за большой скалой у реки Халактырки, подъём занимает 10 минут. Сверху видны океан и вулканы. От скал до Халактырского пляжа ещё 800 метров.

Тропа местами скользкая, у подъёма на скалу обрывы. У воды опасны высокие волны и прилив. Встречаются медведи.

Сезон — с июня по октябрь. О выходе сообщают в МЧС не позднее чем за 10 рабочих дней. Паспорт составлен в 2019 году, дорога могла измениться.$t$,
   '["https://mintur.kamgov.ru/document/file/download?id=83767"]'::jsonb),
  ('mys-mayachnyy',
   $t$Мыс Маячный — у входа в Авачинскую бухту, на нём стоит Петропавловский$t$,
   $t$Поездка на машине к мысу Маячному у входа в Авачинскую бухту. Туда и обратно 20 км, около 3 часов.

Съезжают с асфальта на гравийную дорогу по пути к посёлку Завойко, в 14 км от центра города. Через 2 км будет озеро Лагерное, ещё через 6 км — смотровая площадка «Три Брата» с беседкой, оттуда 2 км до мыса. Машину оставляют перед шлагбаумом. С мыса видны вход в бухту, океан, остров Старичков, вулканы Вилючинский и Мутновский.

Дорога местами труднопроходимая, у смотровой крутой подъём и спуск. Встречаются медведи. Воду берут с собой, связь нестабильная.

Ездят круглый год, посещение бесплатное. Перед поездкой группу регистрируют в МЧС.$t$,
   '["https://visitkamchatka.ru/upload/iblock/947/lcpbmjs6i6qwg4um094n0do80xkniwj2/mayach_summer.pdf", "https://visitkamchatka.ru/routes/mys-mayachnyy/"]'::jsonb),
  ('sopka-mayachnaya',
   $t$Сопка Маячная — это один из ближайших к городу Петропавловску-Камчатск$t$,
   $t$Сопка Маячная стоит у океана рядом с входом в Авачинскую бухту. С её смотровой видны скалы Три Брата, бухта Шлюпочная, вулкан Вилючинский, Авачинская и Корякская сопки.

От сопки до озера Лагерного 7 км по гравийной дороге вдоль бухт, это 2,5 часа. От озера до посёлка Завойко ещё 3 км. У вершины обрывистые склоны, встречаются медведи.

Соседний мыс Маячный паспорт 2019 года называет закрытой территорией Минобороны. Сезон — с июня по октябрь.$t$,
   '["https://mintur.kamgov.ru/document/file/download?id=83763"]'::jsonb),
  ('smotrovaya-s-vidom-na-tikhiy-okean',
   $t$Смотровая площадка с видом на Тихий океан — одно из самых живописных м$t$,
   $t$Зимний маршрут от съезда к посёлку Завойко к берегу океана у мыса Маячного.

Летом по этим местам ездят на машине: мимо озера Лагерного и смотровой «Три Брата» к мысу, это 10 км в одну сторону. С мыса видны вход в Авачинскую бухту, океан и остров Старичков.

Зимнего паспорта у Ведара нет, поэтому сам зимний путь здесь не описан.$t$,
   '["https://visitkamchatka.ru/upload/iblock/947/lcpbmjs6i6qwg4um094n0do80xkniwj2/mayach_summer.pdf"]'::jsonb),
  ('ozero-prilivnoe-khalaktyrskiy-plyazh',
   $t$Озеро Приливное и Халактырский пляж — это уникальное место на восточно$t$,
   $t$Озеро Приливное лежит у берега океана рядом с Петропавловском-Камчатским, по пути к бухте Пионерской. Со смотровой над озером виден Авачинский залив.

Халактырский пляж — берег из чёрного вулканического песка длиной больше 30 километров. У воды опасны высокие волны и обратное течение.

Тропа от озера к бухте Пионерской проходит через территорию воинской части, там можно встретить патруль. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://visitkamchatka.ru/routes/bukhta-pionerskaya/", "https://mintur.kamgov.ru/document/file/download?id=83767", "https://mintur.kamgov.ru/document/file/download?id=83763"]'::jsonb),
  ('kamchatka-na-dalnih-beregah',
   $t$Треккинг «Камчатка. На дальних берегах» — это маршрут, ориентированный$t$,
   $t$Остров Старичков — памятник природы в Авачинском заливе, в 12 км к югу от входа в Авачинскую бухту. Площадь около 0,5 км², высота 147,5 метра.

На острове 44 колонии одиннадцати видов морских птиц. Больше всего топорков, около 32 тысяч, и стариков, около 13 тысяч. По старикам остров и назван. На рифах вокруг лежат тюлени, в море бывают косатки. Рядом стоят скалы Караульный и Часовой.

Остров находится в пограничной зоне, посещение подчиняется её правилам. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/islands/ostrov_starichkov.html"]'::jsonb),
  ('timonovskie-vodopady-marshrut',
   $t$Тимоновские водопады находятся в долине реки, где рельеф сформирован в$t$,
   $t$В этих местах, в бассейне реки Авачи, есть Тимоновские горячие источники — памятник природы на территории заказника «Тимоновский». Они выходят по обоим берегам левого истока реки Падь Тимоновская, на высоте 700 метров. Там до 15 выходов, вода до 46 °C, один из них холодный, 16 °C.

О самих водопадах источника у Ведара нет. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/mineral_springs/mineralnye_istochniki_timonovskie.html"]'::jsonb),
  ('asachinskie-termalnye-istochniki-marshrut',
   $t$Асачинские термальные источники находятся в удалённой зоне Камчатки, ч$t$,
   $t$Асачинские горячие источники лежат у южного подножия вулканического массива Асача, на берегах реки Асачи. Вода до 46,5 °C.

Воды выходит немного, около литра в секунду, и она быстро остывает. На одном из ручьёв устроена ванна. Идут сюда пешком вдоль берега, обычно это поход на несколько дней.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/volcanos/vulkan_asacha.html", "https://idilesom.com/kam/places/2877"]'::jsonb),
  ('palanskie-termalnye-istochniki-marshrut',
   $t$Этот уголок Камчатки объединяет треккинговый переход и естественные вы$t$,
   $t$Паланские ключи — охраняемая территория в Тигильском районе. Для посещения нужно специальное разрешение.

Его оформляет старший группы: через администрацию посёлка Палана или в краевой службе, которая ведает охраной животных и заказниками. Там же объясняют, куда заходить нельзя.

Температуру воды Ведар не нашёл. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://idilesom.com/kam/places/2412"]'::jsonb),
  ('pereval-tenueva-marshrut',
   $t$Перевал Тенуева в Камчатском крае — это горный переход, вписанный в ре$t$,
   $t$Перевал Тенуева, около 689 метров, соединяет долину Нижне-Вилючинских источников с Жировскими источниками.

Со стороны Нижне-Вилючинских подъём крутой, на тропе натянута верёвка. К Жировским спуск положе. Тропа идёт через густой кустарник, местами открывается вид на долину реки Жировой до самой бухты. Переход занимает несколько часов.

В Жировских источниках вода до 99 °C, ею можно обжечься. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://idilesom.com/kam/places/4293", "https://www.topkam.ru/attractions/mineral_springs/mineralnye_istochniki_zhirovskie.html"]'::jsonb),
  ('ozero-bolshoj-kalygir-marshrut',
   $t$Озеро Большой Калыгирь находится на территории Камчатки и представляет$t$,
   $t$Озеро Большой Калыгирь отделено от бухты Калыгирь на океане песчаной косой. Длина косы около 3,5 км, в самом узком месте она шириной около 80 метров.

Путь сюда пеший и длинный: день или несколько дней. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://idilesom.com/kam/places/2214"]'::jsonb),
  ('kuthiny-baty-marshrut',
   $t$Кутхины баты — необычное скальное образование в долине реки Озёрной на$t$,
   $t$Кутхины Баты — светлые обрывы из пемзы на берегу реки Озерной, в 4 км от её истока из Курильского озера. Кроноцкий заповедник называет их памятником природы.

Утёсы похожи на лодки, поставленные стоймя. Имя пришло из ительменского предания: Кутх — ворон, творец Камчатки, а бат — лодка-долблёнка. По рассказу, который записал Степан Крашенинников, Кутх поставил здесь свои лодки, когда уходил.

Это Южно-Камчатский заказник, нужно разрешение Кроноцкого заповедника. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://kronoki.ru/ru/kamchatka/kamchatka-objects/385.html"]'::jsonb),
  ('zimnie-priklyucheniya-2',
   $t$Зимние приключения — это треккинговый тур по Камчатке, который проводи$t$,
   $t$Озеро Начикинское — одно из крупнейших высокогорных озёр Камчатки. Его создал ледник, площадь воды около 7,3 км². Из озера вытекает река Плотникова.

В озеро приходят на нерест нерка, кижуч и горбуша, а за рыбой — медведи. Зимнего паспорта у Ведара нет, поэтому сам зимний путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/lakes/nachikinskoe_ozero.html"]'::jsonb),
  ('zimnik-anavgaj-tigil',
   $t$Зимник Анавгай — Тигиль представляет собой сезонный маршрут, проложенн$t$,
   $t$Автозимник Анавгай — Тигиль: зимняя дорога на север Камчатки, около 240 км. Это дорога для машин, а не пешая тропа.

Работает она только зимой, обычно до середины марта или начала апреля. Срок зависит от погоды. Из-за метелей и состояния ледовых переправ проезд закрывают, а для разных машин его открывают отдельно.

Открыта ли дорога сегодня, узнают перед выездом у дорожной службы края или в МЧС.$t$,
   '["https://kam24.ru/news/main/20190201/66409.html"]'::jsonb),
  ('gonka-na-sobachih-upryazhkah-beringiya-avacha',
   $t$Мероприятие «Берингия. Авача» представляет собой зимнюю гонку на собач$t$,
   $t$«Берингия» — камчатская гонка на собачьих упряжках, её проводят с 1990 года. Первая трасса была длиной 250 км, на старт вышли 8 упряжек. На следующий год проехали уже 1980 км.

Трасса и даты меняются от года к году, их объявляют организаторы. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://ru.wikipedia.org/wiki/Берингия_(гонка_на_собачьих_упряжках)", "https://tass.ru/obschestvo/6262286"]'::jsonb),
  ('buhta-gladkovskaya-o-beringa',
   $t$Бухта Гладковская на острове Беринга — это часть Командорских островов$t$,
   $t$Бухта Гладковская находится на острове Беринга, самом большом из Командорских островов.

На территорию Командорского заповедника пускают только с разрешением, экскурсии ведёт инспектор. Нужно ли оно для этой бухты, узнают в заповеднике. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/nature_reserves/komandorskii_gosudarstvennyi_biosfernyi_zapovednik.html", "https://www.topkam.ru/attractions/islands/ostrov_beringa.html"]'::jsonb),
  ('stolovye-gory-o-beringa-marshrut',
   $t$Столовые горы на острове Беринга — это суровая и вместе с тем гармонич$t$,
   $t$Столовые горы — горы с плоским верхом на западе острова Беринга. Вокруг тундра.

На острове часто ветрено, в августе здесь около 15–18 °C. На территорию Командорского заповедника пускают только с разрешением, экскурсии ведёт инспектор. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://rgo.ru/activity/redaction/articles/tikhoe-chudo-v-okeane-surovoe-ocharovanie-komandorskikh-ostrovov/", "https://www.topkam.ru/attractions/islands/ostrov_beringa.html", "https://www.topkam.ru/attractions/nature_reserves/komandorskii_gosudarstvennyi_biosfernyi_zapovednik.html"]'::jsonb),
  ('dyuny-buhty-nikolskij-rejd-o-beringa',
   $t$На острове Беринга, в бухте Никольский рейд, находятся песчаные дюны,$t$,
   $t$Песчаные дюны в бухте Никольский рейд на острове Беринга. Это самый длинный песчаный участок Командорских островов: около 7 км в длину и 800 метров в ширину.

Рядом село Никольское, единственное жилое на островах. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://ru.wikipedia.org/wiki/Командорские_острова", "https://ru.wikipedia.org/wiki/Никольское_(Камчатский_край)"]'::jsonb),
  ('bukhta-tikhaya',
   $t$Бухта Тихая — одно из немногих мест на восточном побережье Камчатки, г$t$,
   $t$Тихая — маленькая бухта среди скал в Авачинской бухте. Здесь ловят палтуса и камбалу, а с берега видно Петропавловск-Камчатский.

Точных координат бухты у Ведара нет, поэтому на карте она не отмечена. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/bays/buhta_tihaya.html"]'::jsonb),
  ('bukhta-tikhaya-morskaya-progulka',
   $t$Бухта Тихая — одно из самых живописных мест на восточном побережье Кам$t$,
   $t$Морская прогулка к бухте Тихой. Это маленькая бухта среди скал в Авачинской бухте, известная рыбалкой на палтуса и камбалу. С воды и с берега видно Петропавловск-Камчатский.

Точных координат бухты у Ведара нет, поэтому на карте она не отмечена. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/bays/buhta_tihaya.html"]'::jsonb);

WITH old AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars,
         s.new_text, s.facts
    FROM kamchatka_routes kr
    JOIN _texts_1635 s ON s.slug = kr.slug
   WHERE kr.merged_into_id IS NULL
     AND starts_with(btrim(kr.description), s.old_start)
     AND NOT EXISTS (
       SELECT 1 FROM description_provenance dp
        WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
          AND dp.written_by = 'owner-decision')
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description_withdrawn = CASE
           WHEN btrim(COALESCE(kr.description_withdrawn, '')) = '' THEN kr.description
           ELSE kr.description_withdrawn || E'\n\n' || kr.description END,
         description_withdrawn_reason = concat_ws('; ', kr.description_withdrawn_reason,
           'источник не записан, о самом месте — общие слова и догадки — миграция 1635'),
         description_withdrawn_at = NOW(),
         description = old.new_text,
         updated_at = NOW()
    FROM old
   WHERE kr.id::text = old.id::text
  RETURNING old.entity_id, old.title, old.facts, LENGTH(kr.description) AS chars, old.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.entity_id, 'route', upd.title, 'fact-correction', upd.facts, jsonb_array_length(upd.facts), upd.chars, upd.prev_chars
  FROM upd;

-- ── Источника нет — текст снимается (приём 1609) ──
CREATE TEMP TABLE _empty_1635 (slug text PRIMARY KEY, old_start text NOT NULL) ON COMMIT DROP;
INSERT INTO _empty_1635 VALUES
  ('vodopad-fobos-marshrut', $t$Водопад Фобос — это треккинговый маршрут на Камчатке, который ведет к$t$),
  ('ozero-bolshoj-kar-marshrut', $t$Озеро Большой Кар спрятано в глубокой выемке горного рельефа, которая$t$),
  ('pohod-na-gornoe-ozero-kar', $t$Поход к горному озеру Кар знакомит с характерными для Камчатки высоког$t$),
  ('puteshestvie-k-nebesnym-ozeram', $t$Путешествие к небесным озерам — это треккинговый маршрут по высокогорн$t$),
  ('konno-peshehodnyj-trehdnevnyj-tur', $t$Данный трехдневный тур объединяет пешие прогулки и конные переходы, чт$t$),
  ('dolina-velikanov-marshrut', $t$Долина великанов — треккинговый маршрут в Камчатском крае, привлекающи$t$),
  ('dolinovka-poberezhe-tikhogo-okeana', $t$Морские прогулки вдоль побережья Тихого океана у поселка Долиновка – э$t$),
  ('medvedi-kamchatki', $t$Камчатка — одно из немногих мест в мире, где можно наблюдать бурых мед$t$);

UPDATE kamchatka_routes kr
   SET description_withdrawn = CASE
         WHEN btrim(COALESCE(kr.description_withdrawn, '')) = '' THEN kr.description
         ELSE kr.description_withdrawn || E'\n\n' || kr.description END,
       description_withdrawn_reason = concat_ws('; ', kr.description_withdrawn_reason,
         'источник не записан и не нашёлся, о самом месте — общие слова — миграция 1635'),
       description_withdrawn_at = NOW(),
       description = NULL,
       updated_at = NOW()
  FROM _empty_1635 s
 WHERE kr.slug = s.slug AND kr.merged_into_id IS NULL
   AND starts_with(btrim(kr.description), s.old_start)
   AND NOT EXISTS (
     SELECT 1 FROM description_provenance dp
      WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
        AND dp.written_by = 'owner-decision');

-- ── Главная карточка Авачинского: описания нет, паспорт есть ──
WITH upd AS (
  UPDATE kamchatka_routes kr
     SET description = $t$Восхождение на действующий Авачинский вулкан, высота 2751 метр. От кордона «Авачинский» до кратера 7,5 км. Вниз идут той же тропой или отдельной спусковой. На весь день паспорт отводит 10–15 часов, из них 6–8 занимает подъём.

Тропа пересекает верховья Сухой речки и идёт по склону. На высоте 2100 метров, у скал-«жандармов», она выходит на молодой конус. Здесь самый опасный участок, крутизна достигает 30 градусов. Кратер почти доверху заполнила лава извержения 1991 года.

Воды на маршруте нет, её несут с собой. Связь слабая. До кордона едут на внедорожнике по руслу Сухой речки, и дорога там меняется в течение года.

Сезон — с июня по октябрь, открыт ли маршрут, узнают в дирекции парка. Детям до 14 лет он не рекомендован. Разрешение парка не нужно, а в МЧС группу регистрируют не позднее чем за 10 рабочих дней.$t$,
         updated_at = NOW()
   WHERE kr.slug = 'voshozhdenie-na-avachinskij-vulkan' AND kr.merged_into_id IS NULL
     AND btrim(COALESCE(kr.description, '')) = ''
     AND NOT EXISTS (
       SELECT 1 FROM description_provenance dp
        WHERE dp.entity_id::text IN (kr.id::text, kr.ark_id::text)
          AND dp.written_by = 'owner-decision')
  RETURNING COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT entity_id, 'route', title, 'fact-correction',
       '["https://www.vulcanikamchatki.ru/files/pasport_7_voshozhdenie_na_avachinskij_vulkan.pdf", "https://www.kamchatsky-krai.ru/geography/volcanoes/avachinsky.htm"]'::jsonb, 2, chars, 0
  FROM upd;

-- ── Поля по паспорту: только прежнее значение ──
CREATE TEMP TABLE _fields_1635 (
  slug text PRIMARY KEY, was numeric, km numeric, note text, park text, url text
) ON COMMIT DROP;
INSERT INTO _fields_1635 VALUES
  ('voshozhdenie-na-avachinskij-vulkan', 14, 7.5, 'в одну сторону', 'Природный парк «Налычево»',
   'https://www.vulcanikamchatki.ru/files/pasport_7_voshozhdenie_na_avachinskij_vulkan.pdf'),
  ('ozero-zelenoe-marshrut', 4.86, 6.1, 'в одну сторону', 'Природный парк «Вилючинский»',
   'https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_3_k_ozeru_zelenomu_letnij.pdf'),
  ('skaly-halaktyrskie-marshrut', 5.6, 6.5, 'в одну сторону', NULL,
   'https://mintur.kamgov.ru/document/file/download?id=83767'),
  ('mys-mayachnyy', 20, 20, 'в обе стороны, на машине', NULL,
   'https://visitkamchatka.ru/upload/iblock/947/lcpbmjs6i6qwg4um094n0do80xkniwj2/mayach_summer.pdf');

UPDATE kamchatka_routes kr
   SET distance_km = f.km,
       distance_note = f.note,
       park_name = COALESCE(NULLIF(btrim(kr.park_name), ''), f.park),
       official_passport_url = f.url,
       pdf_url = f.url,
       passport_verified_at = TIMESTAMPTZ '2026-12-29 23:00:00+00',
       mchs_registration_required = TRUE,
       mchs_phone = COALESCE(NULLIF(btrim(kr.mchs_phone), ''), '+7 (4152) 30-10-81'),
       updated_at = NOW()
  FROM _fields_1635 f
 WHERE kr.slug = f.slug AND kr.merged_into_id IS NULL
   AND kr.distance_km = f.was AND kr.distance_note IS NULL
   AND COALESCE(NULLIF(btrim(kr.official_passport_url), ''), f.url) = f.url
   AND COALESCE(NULLIF(btrim(kr.pdf_url), ''), f.url) = f.url;

-- Мыс Маячный: в паспорте 3 часа. Пещеры: паспорт парка описывает их днём большого маршрута, длина своя.
UPDATE kamchatka_routes SET duration_hours = 3, updated_at = NOW()
 WHERE merged_into_id IS NULL AND slug = 'mys-mayachnyy' AND duration_hours = 4;
UPDATE kamchatka_routes
   SET park_name = 'Природный парк «Ключевской»', mchs_registration_required = TRUE,
       mchs_phone = COALESCE(NULLIF(btrim(mchs_phone), ''), '+7 (4152) 30-10-81'), updated_at = NOW()
 WHERE merged_into_id IS NULL AND slug = 'lavovye-peshchery-vulkana-tolbachik-marshrut'
   AND btrim(COALESCE(park_name, '')) = '';

-- ── Точки-заглушки: три — на координату из паспорта, две в океане — снять ──
UPDATE kamchatka_routes kr SET lat = p.lat, lng = p.lng, updated_at = NOW()
  FROM (VALUES
    ('mys-mayachnyy',                       52.95, 159.55, 52.950833, 158.683389),  -- начало маршрута
    ('smotrovaya-s-vidom-na-tikhiy-okean',  53,    158.7,  52.950833, 158.683389),  -- тот же съезд, начало линии
    ('ozero-prilivnoe-khalaktyrskiy-plyazh', 53,   158.7,  52.94049,  158.74055)    -- смотровая над озером (1591)
  ) AS p(slug, was_lat, was_lng, lat, lng)
 WHERE kr.slug = p.slug AND kr.merged_into_id IS NULL
   AND kr.lat::numeric = p.was_lat AND kr.lng::numeric = p.was_lng;
UPDATE kamchatka_routes kr SET lat = NULL, lng = NULL, updated_at = NOW()
  FROM (VALUES
    ('bukhta-tikhaya', 53.1, 159.4), ('bukhta-tikhaya-morskaya-progulka', 53.1, 159.4), ('medvedi-kamchatki', 54, 162)
  ) AS p(slug, was_lat, was_lng)
 WHERE kr.slug = p.slug AND kr.merged_into_id IS NULL
   AND kr.lat::numeric = p.was_lat AND kr.lng::numeric = p.was_lng;

-- Линии прямыми от точек-заглушек; прежние уходят в route_geometry_archive триггером 901. Приём 1625:
-- копия линии убирается и из metadata, а отметка не даёт карточке и GPX подставить чужую линию
-- (записать настоящий трек она не мешает — lib/routes/distance-decision.ts).
UPDATE kamchatka_routes
   SET geometry = NULL,
       metadata = (COALESCE(metadata, '{}'::jsonb) - 'geometry' - 'track')
                  || jsonb_build_object('line_source', 'owner-decision')
                  || CASE WHEN metadata ?| ARRAY['geometry', 'track']
                          THEN jsonb_build_object('withdrawn_line', jsonb_strip_nulls(jsonb_build_object(
                                 'geometry', metadata->'geometry', 'track', metadata->'track')))
                          ELSE '{}'::jsonb END,
       updated_at = NOW()
 WHERE merged_into_id IS NULL AND geometry->>'source' = 'waypoints_synthetic'
   AND slug IN ('bukhta-tikhaya', 'bukhta-tikhaya-morskaya-progulka', 'mys-mayachnyy');
DELETE FROM route_waypoints rw
 USING kamchatka_routes kr
 WHERE rw.route_id::text = kr.id::text AND kr.merged_into_id IS NULL
   AND kr.slug IN ('bukhta-tikhaya', 'bukhta-tikhaya-morskaya-progulka')
   AND rw.place_id::text = '13b38bca-5663-43e9-8719-f7a822831100';

-- Исход называется вслух.
DO $$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(s.slug, ', ' ORDER BY s.slug) INTO v_left
    FROM _texts_1635 s
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = s.slug AND kr.merged_into_id IS NULL AND kr.description = s.new_text);
  IF v_left IS NULL THEN
    RAISE NOTICE '[1635] все 22 описания на месте';
  ELSE
    RAISE WARNING '[1635] новый текст не лёг (нет записи, переписан или решение владельца): %', v_left;
  END IF;
  SELECT string_agg(s.slug, ', ' ORDER BY s.slug) INTO v_left
    FROM _empty_1635 s
    JOIN kamchatka_routes kr ON kr.slug = s.slug AND kr.merged_into_id IS NULL
   WHERE btrim(COALESCE(kr.description, '')) <> '';
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1635] текст не снят (переписан или решение владельца): %', v_left;
  END IF;
  SELECT string_agg(f.slug, ', ' ORDER BY f.slug) INTO v_left
    FROM _fields_1635 f
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = f.slug AND kr.merged_into_id IS NULL AND kr.distance_km = f.km AND kr.official_passport_url = f.url);
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1635] поля по паспорту не легли (нет записи или значение уже другое): %', v_left;
  END IF;
END $$;

COMMIT;
