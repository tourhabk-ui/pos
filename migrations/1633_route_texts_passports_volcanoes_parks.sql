-- Migration 1633: ещё 22 описания маршрутов — по паспортам и камчатским источникам
-- Created: 2026-12-29
--
-- Продолжение 1630 и 1631. Слова владельца 29.12: «нужно искать на Камчатских источниках».
-- У шести маршрутов нашёлся паспорт: Пиначево — Центральный, Авачинский вулкан, Вулкашики,
-- озёра Илмаган и Галямаки — у парка «Вулканы Камчатки», Малкинские источники — у
-- visitkamchatka.ru. Остальные — по Камчатскому туристическому порталу (topkam.ru),
-- kamchatsky-krai.ru и паспортам соседних маршрутов. Факты пересказаны своими словами.
--
-- Где источники расходятся:
--   путь Авачинский — Центральный: 49 км у портала, 37 км в паспорте — взят паспорт;
--   Пиначевский перевал: 1150 и 1160 м в одном паспорте — «около 1150»;
--   Малкинские: до 84 °C у портала, до 80 °C в паспорте — взят паспорт.
--
-- Приём 1630: прежний текст — в архивную колонку, в журнал — адреса источников;
-- переписанное человеком и решение владельца не трогаются. IDEMPOTENT.

BEGIN;

CREATE TEMP TABLE _texts_1633 (
  slug      text PRIMARY KEY,
  old_start text NOT NULL,
  new_text  text NOT NULL,
  facts     jsonb NOT NULL
) ON COMMIT DROP;

INSERT INTO _texts_1633 (slug, old_start, new_text, facts) VALUES
  ('visitkamchatka-malkin-all-seasones',
   $t$Малкинские горячие источники — один из самых доступных и популярных те$t$,
   $t$Поездка на машине из Петропавловска-Камчатского к Малкинским горячим источникам, в долину реки Ключёвки. Туда и обратно 240 км, на дорогу и отдых паспорт отводит шесть часов.

Едут через Елизово до посёлка Сокоч, это 87 км. Потом ещё 35 км: по трассе на Мильково до поворота на Малки и 4 км до шлагбаума. Заезд на территорию платный, пешком вход свободный. Перед шлагбаумом есть бесплатная стоянка.

Вода в источниках от 30 до 80 °C, поэтому температуру проверяют до того, как войти. За один раз советуют купаться не дольше 20 минут. На месте есть раздевалки, туалеты, беседки и места для палаток.

Ездят круглый год. Зимой на трассе бывают гололёд, снежные перемёты и плохая видимость. Связь в пути нестабильная. Перед поездкой паспорт требует зарегистрировать группу в МЧС.$t$,
   '["https://visitkamchatka.ru/upload/route_passports/malkin_all_seasones.PDF"]'::jsonb),
  ('marshrut-pinachevo-tsentralnyy-25f624cb',
   $t$**Маршрут Пиначево – Центральный** – это треккинговая тропа в Налычевс$t$,
   $t$Двухдневный пеший переход в природном парке «Налычево»: от кордона «Пиначевский» до кордона «Центральный». Это 39 км в один конец с одной ночёвкой.

В первый день идут 17,5 км вдоль реки Пиначевской, через стоянку «Промежуточная» к кордону «Семеновский». На второй — 21 км: мимо стоянки «Перевальная» поднимаются на Пиначевский перевал высотой около 1150 метров. Оттуда круто спускаются через стланик и вдоль реки Горячей выходят к «Центральному».

Самое трудное место — перевал: летом у него категория сложности 1А. По пути есть мосты, навесы и указатели, на обоих кордонах — домики, их бронируют заранее. Воду берут с собой, но источники на маршруте тоже есть.

Сезон — с июня по октябрь, открыт ли маршрут, узнают в дирекции парка. Детям до 10 лет он не рекомендован. Перед выходом нужны разрешение парка «Вулканы Камчатки» и рекреационный сбор. Группу регистрируют в МЧС не позднее чем за 10 рабочих дней.$t$,
   '["https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_1_pinachevo-central_nyj.pdf"]'::jsonb),
  ('vulkashiki',
   $t$Маршрут «Вулкашики» представляет собой треккинговый поход к группе вул$t$,
   $t$Двухдневный кольцевой поход из Эссо к шлаковым конусам Вулкашики, в природном парке «Быстринский». Весь путь — 33 км.

Начинают у гостиницы «Парамушир-Тур», поднимаются на Пионерскую сопку и идут 12,6 км по тропе с лентами до вагончика у Вулкашиков. Там ночуют. На второй день по лесной дороге 12,5 км выходят на трассу Эссо — Петропавловск-Камчатский. До Эссо остаётся 6,2 км, можно вызвать такси.

Питьевой воды на маршруте нет: воду и еду несут на два дня. Труднее всего подъёмы на Пионерскую сопку и на сам шлаковый конус. Связь есть только в начале пути и у трассы.

Сезон — с июня по сентябрь. Детям до 10 лет поход не рекомендован. Перед выходом нужны разрешение парка «Вулканы Камчатки» и рекреационный сбор. Группу регистрируют в МЧС не позднее чем за 10 рабочих дней.$t$,
   '["https://www.vulcanikamchatki.ru/files/pasporta_2024/8_pasport_ppb_esso-vulkashiki.pdf"]'::jsonb),
  ('ozero-ilmagan-marshrut',
   $t$Озеро Илмаган расположено в центральной части Камчатки, в зоне типично$t$,
   $t$Поездка из Эссо к высокогорному озеру Илмаган, в природном парке «Быстринский». До озера 2–3 часа на машине и 30–40 минут пешком, можно ехать и на велосипеде.

До моста через реку Анавгай едут по трассе. Не доезжая моста, круто поворачивают налево, на дорогу-автозимник Анавгай — Палана. По ней 17 км до указателя, затем направо полтора километра до леса. Последний километр идут по лесной тропе.

У озера есть беседка и место для костра. Вода по пути встречается, но запас берут с собой. Связь местами ловит между Эссо и Анавгаем.

Сезон — с июня по сентябрь, ограничений по возрасту паспорт не называет. Перед выходом нужны разрешение парка «Вулканы Камчатки» и рекреационный сбор. Группу регистрируют в МЧС не позднее чем за 10 рабочих дней.$t$,
   '["https://www.vulcanikamchatki.ru/files/pasporta_2024/7_pasport_ppb_esso_-ilmagan.pdf"]'::jsonb),
  ('ozero-galyamaki-marshrut',
   $t$Озеро Галямаки представляет собой типичный для Камчатки треккинговый м$t$,
   $t$Поход из Эссо к озеру Галямаки в природном парке «Быстринский», пешком или верхом. В одну сторону 37 км, на дорогу туда и обратно отводят 4–5 дней.

Начинают у беседки «Начальная» на реке Быстрой. В первый день идут мимо беседок «Летний стан» и «Нюлки» к реке Иракан и ночуют в палатке. На второй день — 17 км через перевал до домика «Галямаки». Возвращаются той же дорогой.

Самое трудное место — подъём на перевал после Иракана: с 850 до 1400 метров. На развилках стоят указатели, вода по пути есть. Связь ловит только первые 7 км.

Сезон — с июня по сентябрь. Детям до 14 лет поход не рекомендован. Перед выходом нужны разрешение парка «Вулканы Камчатки» и рекреационный сбор. Группу регистрируют в МЧС не позднее чем за 10 рабочих дней.$t$,
   '["https://www.vulcanikamchatki.ru/files/pasporta_2024/11_pasport_ppb_esso_-_galyamaki.pdf"]'::jsonb),
  ('odnodnevnyj-pohod-k-avachinskomu-vulkanu',
   $t$Однодневный поход к Авачинскому вулкану — это возможность подняться на$t$,
   $t$Восхождение на действующий Авачинский вулкан, высота 2751 метр. От кордона «Авачинский» до кратера 7,5 км. Вниз идут той же тропой или отдельной спусковой. На весь день паспорт отводит 10–15 часов, из них 6–8 занимает подъём.

Тропа пересекает верховья Сухой речки и идёт по склону. На высоте 2100 метров, у скал-«жандармов», она выходит на молодой конус. Здесь самый опасный участок, крутизна достигает 30 градусов.

Воды на маршруте нет, её несут с собой. Связь слабая. До кордона едут на внедорожнике по руслу Сухой речки, и дорога там меняется в течение года.

Сезон — с июня по октябрь, открыт ли маршрут, узнают в дирекции парка. Детям до 14 лет он не рекомендован. Разрешение парка не нужно, а в МЧС группу регистрируют не позднее чем за 10 рабочих дней.$t$,
   '["https://www.vulcanikamchatki.ru/files/pasport_7_voshozhdenie_na_avachinskij_vulkan.pdf", "https://www.kamchatsky-krai.ru/geography/volcanoes/avachinsky.htm"]'::jsonb),
  ('skaly-tri-brata-marshrut',
   $t$Скалы Три Брата — одна из самых узнаваемых достопримечательностей Авач$t$,
   $t$Три Брата — три отдельные скалы-столба в бухте Шлюпочной, у входа в Авачинскую бухту. Они поднимаются из воды в 300 метрах от берега, недалеко от мыса Маячного. Это памятник природы.

Скалы нанесли на план Авачинского залива ещё в 1737 году. Моряки узнавали по ним берег, когда подходили в тумане. По легенде, три брата закрыли бухту от большой волны и окаменели.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/islands/ostrov_tri_brata.html"]'::jsonb),
  ('puteshestvie-vokrug-okrestnostej-vulkana-bakening',
   $t$Окрестности Вулкана Бакенинг представляют собой динамичный ландшафт, г$t$,
   $t$Бакенинг — изрезанный гребнями вулкан высотой 2276 метров. Его называют Камчатской вершиной: рядом начинаются три крупные реки — Камчатка, Авача и Быстрая.

Вокруг вулкана лежат озёра, многие из них запрудила лава. Четыре озера — Костакан, Росомашье, Егорова и Авачинское — объявлены памятниками природы. В озёра Медвежье и Авачинское заходят на нерест лососи, а у Костакана на ягодниках часто пасутся медведи.

На высоте около 1000 метров почти нет даже кустарника: скалы, осыпи и глыбы лавы. Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/volcanos/vulkan_bakening.html", "https://www.kamchatsky-krai.ru/geography/volcanoes/bakening.htm"]'::jsonb),
  ('avachinskij-pereval-baza-3-vulkana',
   $t$Авачинский перевал — это естественная седловина на высоте 940 метров н$t$,
   $t$Авачинский перевал лежит между Авачинским и Корякским вулканами, в природном парке «Налычево». Отсюда, от кордона «Авачинский», начинают восхождение на Авачинский вулкан и двухдневный переход к кордону «Центральный».

До кордона едут на внедорожнике. Дорога идёт по руслу Сухой речки, и местность там меняется в течение года. Дальше стоянки у кордона по перевалу ходят только пешком.

Для этой части парка разрешение не нужно. Связь на перевале слабая, воду берут с собой.$t$,
   '["https://www.vulcanikamchatki.ru/files/pasport_7_voshozhdenie_na_avachinskij_vulkan.pdf", "https://visitkamchatka.ru/upload/route_passports/avachin_centre.pdf"]'::jsonb),
  ('puteshestvie-na-koryakskij-vulkan',
   $t$Корякский вулкан — один из самых выразительных природных объектов Камч$t$,
   $t$Корякский вулкан — самый высокий в Авачинской группе, 3456 метров. Это правильный ребристый конус со срезанной вершиной. Наверху склоны круче: 30–35 градусов. С вершины на северо-восток спускаются два ледника.

Вулкан действующий. В 1956 году на его склоне открылась трещина длиной до 500 метров, последнее извержение началось в 2008 году.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/volcanos/vulkan_koryakskii_koryakskaya_sopka.html", "https://www.kamchatsky-krai.ru/geography/volcanoes/koryaksky.htm"]'::jsonb),
  ('prirodnyj-park-bystrinskij-marshrut',
   $t$Природный парк «Быстринский» — это место, где можно познакомиться с ти$t$,
   $t$«Быстринский» — самый большой природный парк Камчатки, 1 миллион 325 тысяч гектаров вокруг сёл Эссо и Анавгай. Здесь альпийские луга и тундра соседствуют с хвойными лесами, а в Срединном хребте стоит действующий Ичинский вулкан.

В парке живут снежный баран, лось, медведь, соболь и северный олень. Часть земель — территории, где эвены и коряки ведут традиционное хозяйство.

Из Петропавловска-Камчатского сюда едут по единственной дороге на север, автобусом 8–10 часов. Ходить начинают из Эссо: у Ведара есть отдельные маршруты к Чёрному замку, Тупикину ключу, озёрам Илмаган и Галямаки.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/nature_reserves/prirodnyi_park_bystrinskii.html"]'::jsonb),
  ('prirodnyy-park-nalychevo',
   $t$Природный парк Налычево — одна из главных жемчужин Камчатки, известная$t$,
   $t$Природный парк «Налычево» — чаша реки Налычевой размером 20 на 8 км, а вокруг неё вулканы Авачинской и Дзендзур-Жупановской групп. Площадь парка — почти 286 тысяч гектаров.

Сюда идут ради горячих источников: самые обустроенные — Горячереченские и Таловские. Центр парка — кордон «Центральный». Летом до него добираются пешком за два дня или вертолётом, зимой — на снегоходах и лыжах.

Два главных пеших пути описаны на страницах «Маршрут Пиначево - Центральный» и «Авачинский–Центральный». Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/nature_reserves/prirodnyi_park_nalychevo.html"]'::jsonb),
  ('puteshestvie-v-nalychevo',
   $t$Треккинг в Налычево представляет собой многодневное пешее путешествие$t$,
   $t$Поход в центр природного парка «Налычево», в долину с горячими источниками среди вулканов. Туда ведут два пеших пути, на каждый паспорт отводит два дня в одну сторону.

Первый начинается в Пиначеве: 39 км через Пиначевский перевал, по обустроенной тропе. Второй — от Авачинского перевала: 37 км, половина по шлаковым полям без чёткой тропы. Он труднее, в плохую погоду там легко потерять направление.

Оба пути описаны на страницах «Маршрут Пиначево - Центральный» и «Авачинский–Центральный». Какой из них нарисован здесь на карте, Ведар не проверил.$t$,
   '["https://www.topkam.ru/attractions/nature_reserves/prirodnyi_park_nalychevo.html", "https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_1_pinachevo-central_nyj.pdf", "https://visitkamchatka.ru/upload/route_passports/avachin_centre.pdf"]'::jsonb),
  ('oblet-mutnovskogo-i-gorelogo',
   $t$Облет Мутновского и Горелого — это уникальная возможность увидеть с вы$t$,
   $t$Полёт над двумя соседними действующими вулканами к югу от Петропавловска-Камчатского.

Мутновский, 2323 метра, сложен из четырёх слившихся конусов. В его кратерах лежат ледники, бьют горячие газы и кипят котлы. Река Вулканная прорезает стенку кратера и падает 80-метровым водопадом. У Горелого, 1829 метров, на вершине одиннадцать кратеров, в некоторых стоят кислотные озёра.

Описания самого полёта у Ведара нет: сколько он длится и есть ли посадка, уточняйте у компании, которая летает.$t$,
   '["https://www.topkam.ru/attractions/volcanos/vulkan_mutnovskii_mutnovskaya_sopka.html", "https://www.topkam.ru/attractions/volcanos/vulkan_gorelyi.html"]'::jsonb),
  ('skitur-na-mutnovskij-vulkan-marshrut',
   $t$Скитур на Мутновский вулкан — это зимний треккинговый маршрут, который$t$,
   $t$Зимний подъём на лыжах к Мутновскому вулкану. Это один из крупнейших действующих вулканов юга Камчатки: 2323 метра, четыре слившихся конуса, в 70 км от Петропавловска-Камчатского.

В кратерах лежат ледники, а рядом выходят газы горячее 300 °C и кипят грязевые котлы. Перед выходом посмотрите обстановку на этой странице.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/volcanos/vulkan_mutnovskii_mutnovskaya_sopka.html", "https://www.kamchatsky-krai.ru/geography/volcanoes/mutnovsky.htm"]'::jsonb),
  ('paratunka',
   $t$Паратунка — курортная зона на Камчатке в долине реки Паратунки, извест$t$,
   $t$Паратунка — курортная зона в долине одноимённой реки. Река начинается у Вилючинского вулкана и впадает в Авачинскую бухту. Базы отдыха и санатории стоят вдоль дороги примерно на 30 км.

Едут сюда ради горячей воды: в долине три группы источников — Нижне-, Средне- и Верхне-Паратунские. Скважины на Нижне-Паратунских дают воду до 92 °C. Почти у каждой базы есть свой термальный бассейн.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/rivers/reka_paratunka.html"]'::jsonb),
  ('mys-vertikalnyj-marshrut',
   $t$Мыс Вертикальный — это точка на побережье, где суша встречается с океа$t$,
   $t$Мыс Вертикальный — на восточном побережье Камчатки, недалеко от Петропавловского маяка. От маяка к нему ведёт извилистая грунтовая дорога: туда и обратно 5,3 км, пешком или на машине.

Связи здесь нет, воду берут с собой. Можно встретить медведя.

Подробно путь описан на странице маршрута «Маяк Петропавловский – Мыс Вертикальный».$t$,
   '["https://visitkamchatka.ru/upload/route_passports/petropavlovsky_light_house_vertical_cape.pdf"]'::jsonb),
  ('mayak-petropavlovskij-marshrut',
   $t$Маяк Петропавловский — это направление для пешего маршрута к одному из$t$,
   $t$Петропавловский маяк стоит на мысе Маячном, у входа в Авачинскую бухту. Рядом бухта Шлюпочная, а в ней — скалы Три Брата.

От маяка можно пройти или проехать дальше, к мысу Вертикальному: этот путь описан на странице «Маяк Петропавловский – Мыс Вертикальный». Связи там нет, можно встретить медведя.

Паспорта дороги к самому маяку у Ведара нет, поэтому она здесь не описана.$t$,
   '["https://visitkamchatka.ru/upload/route_passports/petropavlovsky_light_house_vertical_cape.pdf", "https://www.topkam.ru/attractions/islands/ostrov_tri_brata.html"]'::jsonb),
  ('mys-mayachnyy',
   $t$Мыс Маячный — одна из ключевых точек маршрутов морских прогулок вдоль$t$,
   $t$Мыс Маячный — у входа в Авачинскую бухту, на нём стоит Петропавловский маяк. Примерно в миле от мыса из воды поднимаются скалы Три Брата.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://visitkamchatka.ru/upload/route_passports/petropavlovsky_light_house_vertical_cape.pdf", "https://www.topkam.ru/attractions/islands/ostrov_tri_brata.html"]'::jsonb),
  ('sopka-mishennaya',
   $t$Сопка Мишенная — это вулканический объект, расположенный в одном из жи$t$,
   $t$Сопка Мишенная стоит в самом Петропавловске-Камчатском. На вершине беседки и смотровая площадка: видны город, Авачинская бухта и вулканы Вилючинский, Авачинский, Корякский и Козельский.

От дома 16 по улице Автомобилистов наверх ведёт грунтовый серпантин, около полутора километров. Спуск к улице Дзержинского крутой.

Подробно этот путь описан на странице маршрута «С сопки Мишенной».$t$,
   '["https://visitkamchatka.ru/upload/route_passports/mishen_summer.PDF"]'::jsonb),
  ('ostrov-priklyuchenij-komandorskie-ostrova',
   $t$Командорские острова — это уникальный уголок Камчатки, где морская и с$t$,
   $t$Командорские острова — архипелаг между Беринговым морем и Тихим океаном: остров Беринга, остров Медный и несколько мелких. С 1993 года здесь заповедник, и бо́льшая его часть — море.

На островах лежбища морских котиков и сивучей, у берегов живут каланы. Птиц записано больше двухсот видов, самые большие колонии — на островках Арий Камень и Топорков. На острове Беринга зимовала экспедиция Витуса Беринга, здесь он и похоронен.

Паспорта этого маршрута у Ведара нет, поэтому сам путь здесь не описан.$t$,
   '["https://www.topkam.ru/attractions/nature_reserves/komandorskii_gosudarstvennyi_biosfernyi_zapovednik.html", "https://www.topkam.ru/attractions/islands/ostrov_beringa.html"]'::jsonb),
  ('dolina-geyzerov-i-kaldera-uzon',
   $t$Долина гейзеров и кальдера Узон — одно из самых впечатляющих мест Камч$t$,
   $t$Экскурсия в два места Кроноцкого заповедника, куда летят на вертолёте: Долину гейзеров и кальдеру вулкана Узон. И там и там идут по деревянному настилу: 1,1 км в Долине и 2,2 км на Узоне.

Земля вокруг горячая, поэтому с настила не сходят.

Подробно прогулки описаны на страницах «Долина гейзеров» и «Парящая земля Узона».$t$,
   '["https://kronoki.ru/upload/iblock/46d/hd0ypun0eila015ykwtfh7hv76n3ygyc.PDF", "https://kronoki.ru/upload/iblock/f3f/ov274nvrp9azdy6x6qvzdx1aohpp4hup.PDF"]'::jsonb);

WITH old AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars,
         s.new_text, s.facts
    FROM kamchatka_routes kr
    JOIN _texts_1633 s ON s.slug = kr.slug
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
           'источник не записан, о самом месте — общие слова и догадки — миграция 1633'),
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

-- ── Поля шести карточек — по паспорту, как в 1624: только прежнее значение ──
CREATE TEMP TABLE _fields_1633 (
  slug text PRIMARY KEY, was numeric, km numeric, note text, hours numeric, days int, park text, url text
) ON COMMIT DROP;
INSERT INTO _fields_1633 VALUES
  ('marshrut-pinachevo-tsentralnyy-25f624cb', 37.83, 39, NULL, NULL, 2, 'Природный парк «Налычево»',
   'https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_1_pinachevo-central_nyj.pdf'),
  ('vulkashiki', 24.9, 33, NULL, NULL, 2, 'Природный парк «Быстринский»',
   'https://www.vulcanikamchatki.ru/files/pasporta_2024/8_pasport_ppb_esso-vulkashiki.pdf'),
  ('ozero-ilmagan-marshrut', 19.55, 20, 'в одну сторону', NULL, NULL, 'Природный парк «Быстринский»',
   'https://www.vulcanikamchatki.ru/files/pasporta_2024/7_pasport_ppb_esso_-ilmagan.pdf'),
  ('ozero-galyamaki-marshrut', 36.08, 37, 'в одну сторону', NULL, 5, 'Природный парк «Быстринский»',
   'https://www.vulcanikamchatki.ru/files/pasporta_2024/11_pasport_ppb_esso_-_galyamaki.pdf'),
  ('odnodnevnyj-pohod-k-avachinskomu-vulkanu', 5, 7.5, 'в одну сторону', NULL, 1, 'Природный парк «Налычево»',
   'https://www.vulcanikamchatki.ru/files/pasport_7_voshozhdenie_na_avachinskij_vulkan.pdf'),
  ('visitkamchatka-malkin-all-seasones', 4, 240, 'в обе стороны, на машине', 6, NULL, NULL,
   'https://visitkamchatka.ru/upload/route_passports/malkin_all_seasones.PDF');

UPDATE kamchatka_routes kr
   SET distance_km = f.km,
       distance_note = f.note,
       duration_hours = COALESCE(kr.duration_hours, f.hours),
       duration_days = COALESCE(kr.duration_days, f.days),
       park_name = COALESCE(NULLIF(btrim(kr.park_name), ''), f.park),
       official_passport_url = f.url,
       pdf_url = f.url,
       passport_verified_at = TIMESTAMPTZ '2026-12-29 22:00:00+00',
       mchs_registration_required = TRUE,
       mchs_phone = COALESCE(NULLIF(btrim(kr.mchs_phone), ''), '+7 (4152) 30-10-81'),
       updated_at = NOW()
  FROM _fields_1633 f
 WHERE kr.slug = f.slug AND kr.merged_into_id IS NULL
   AND kr.distance_km = f.was AND kr.distance_note IS NULL
   AND COALESCE(NULLIF(btrim(kr.official_passport_url), ''), f.url) = f.url
   AND COALESCE(NULLIF(btrim(kr.pdf_url), ''), f.url) = f.url;

-- Набор «0 м» на вулкан высотой 2751 м и «средняя» без источника — неправда; 36 м — не о дороге в 240 км.
UPDATE kamchatka_routes SET elevation_gain_m = NULL, updated_at = NOW()
 WHERE merged_into_id IS NULL
   AND ((slug = 'odnodnevnyj-pohod-k-avachinskomu-vulkanu' AND elevation_gain_m = 0)
     OR (slug = 'visitkamchatka-malkin-all-seasones' AND elevation_gain_m = 36));
-- Приём 1623: значение снимается и из metadata (её читают, когда колонка пуста), а отметка не
-- даёт пересчёту вывести «лёгкий» из 7,5 км и неполного набора.
UPDATE kamchatka_routes kr
   SET difficulty = NULL,
       difficulty_source = 'owner-decision',
       metadata = COALESCE(kr.metadata, '{}'::jsonb) - 'difficulty',
       updated_at = NOW()
 WHERE kr.merged_into_id IS NULL AND kr.slug = 'odnodnevnyj-pohod-k-avachinskomu-vulkanu'
   AND COALESCE(kr.difficulty_source, 'computed_v1') = 'computed_v1'
   AND COALESCE(NULLIF(lower(btrim(kr.difficulty)), ''), 'medium') IN ('medium', 'moderate', 'средний', 'средняя', 'средней сложности')
   AND COALESCE(NULLIF(lower(btrim(kr.metadata->>'difficulty')), ''), 'medium') IN ('medium', 'moderate', 'средний', 'средняя', 'средней сложности');

-- Точка — начало пути по паспорту: прежние (53/159.5 и 53.18/158.7) — заглушки, первая в океане.
UPDATE kamchatka_routes SET lat = 53.352222, lng = 158.388611, updated_at = NOW()
 WHERE merged_into_id IS NULL AND slug = 'marshrut-pinachevo-tsentralnyy-25f624cb' AND lat = 53 AND lng = 159.5;
UPDATE kamchatka_routes SET lat = 53.26, lng = 158.740278, updated_at = NOW()
 WHERE merged_into_id IS NULL AND slug = 'odnodnevnyj-pohod-k-avachinskomu-vulkanu' AND lat = 53.18 AND lng = 158.7;

-- Исход называется вслух.
DO $$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(s.slug, ', ' ORDER BY s.slug) INTO v_left
    FROM _texts_1633 s
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = s.slug AND kr.merged_into_id IS NULL AND kr.description = s.new_text);
  IF v_left IS NULL THEN
    RAISE NOTICE '[1633] все 22 описания на месте';
  ELSE
    RAISE WARNING '[1633] новый текст не лёг (нет записи, переписан или решение владельца): %', v_left;
  END IF;
  SELECT string_agg(f.slug, ', ' ORDER BY f.slug) INTO v_left
    FROM _fields_1633 f
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = f.slug AND kr.merged_into_id IS NULL AND kr.distance_km = f.km AND kr.official_passport_url = f.url);
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1633] поля по паспорту не легли (нет записи или значение уже другое): %', v_left;
  END IF;
END $$;

COMMIT;
