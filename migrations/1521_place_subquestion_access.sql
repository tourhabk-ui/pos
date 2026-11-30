-- 1521: короткие ответы про сезон и подъезд на карточках мест
-- (план 30.11.2026, слово владельца «да, делай весь план»).
--
-- Факты только из указанных официальных источников. Имена мест не меняются.
-- Цифр цен нет. Флаг registration_required не трогаем: ссылка на памятку МЧС
-- не означает, что регистрация именно здесь обязательна.
-- Повторный прогон ничего не меняет: SET только если значение отличается.

-- Кроноцкое озеро (/places/ozero-kronotskoe).
-- Сезон льда из Википедии в поле не ставлю: на странице заповедника
-- «Озеро у Высокой горы» его нет.
-- Вертолётный подъезд уже в блоке «на карте» (lib/seo/place-search-meta.ts);
-- сюда — правила пребывания, чтобы не дублировать тот же абзац в разделе.
-- Источник: Кроноцкий заповедник, общие правила пребывания
-- (приказ № 24-П от 29.01.2026),
-- https://kronoki.ru/ru/visit/information-for-all/rules/447.html
-- (сверка в коде 22.11.2026, lib/facts/kamchatka.ts, KRONOTSKY_RULES).
UPDATE places
   SET access_info = $kronockoe_access$Посещение — только в сопровождении сотрудника заповедника. Дистанция до диких животных — не меньше 20 метров, её может увеличить сопровождающий. Источник: Кроноцкий заповедник, общие правила пребывания (приказ № 24-П от 29.01.2026), https://kronoki.ru/ru/visit/information-for-all/rules/447.html.$kronockoe_access$,
       updated_at = NOW()
 WHERE slug = 'ozero-kronotskoe'
   AND access_info IS DISTINCT FROM $kronockoe_access$Посещение — только в сопровождении сотрудника заповедника. Дистанция до диких животных — не меньше 20 метров, её может увеличить сопровождающий. Источник: Кроноцкий заповедник, общие правила пребывания (приказ № 24-П от 29.01.2026), https://kronoki.ru/ru/visit/information-for-all/rules/447.html.$kronockoe_access$;

-- Экструзия Верблюд (/places/ekstruziya-verblyud).
-- Сезон: региональный портал Visit Kamchatka, «Хайкинг»,
-- https://visitkamchatka.ru/activities/khayking/
-- (снег на перевальном участке с конца ноября до середины июля;
-- уже указано на посадочной /avachinskij-pereval-i-verblyud, сверка 21.11.2026).
-- Подъезд: зона свободного посещения и ссылка на уже существующую посадочную;
-- пошаговый маршрут не сочиняю.
-- Условия посещения парка:
-- https://www.vulcanikamchatki.ru/v_pomow_gostyu/usloviya_poseweniya/
UPDATE places
   SET best_season = $verblyud_season$По данным регионального портала Visit Kamchatka, на перевале снег лежит с конца ноября до середины июля. Источник: https://visitkamchatka.ru/activities/khayking/.$verblyud_season$,
       access_info = $verblyud_access$Экструзия стоит на Авачинском перевале, в зоне свободного посещения парка «Налычево»: разрешение на посещение перевала не требуется. Как ехать и в каком состоянии дорога — на странице «Авачинский перевал и Верблюд: как добраться»: https://vedarai.ru/avachinskij-pereval-i-verblyud. Условия посещения парка: https://www.vulcanikamchatki.ru/v_pomow_gostyu/usloviya_poseweniya/.$verblyud_access$,
       updated_at = NOW()
 WHERE slug = 'ekstruziya-verblyud'
   AND (
        best_season IS DISTINCT FROM $verblyud_season$По данным регионального портала Visit Kamchatka, на перевале снег лежит с конца ноября до середины июля. Источник: https://visitkamchatka.ru/activities/khayking/.$verblyud_season$
     OR access_info IS DISTINCT FROM $verblyud_access$Экструзия стоит на Авачинском перевале, в зоне свободного посещения парка «Налычево»: разрешение на посещение перевала не требуется. Как ехать и в каком состоянии дорога — на странице «Авачинский перевал и Верблюд: как добраться»: https://vedarai.ru/avachinskij-pereval-i-verblyud. Условия посещения парка: https://www.vulcanikamchatki.ru/v_pomow_gostyu/usloviya_poseweniya/.$verblyud_access$
   );

-- База «Раздолье Камчатки» (/places/razdolie-kamchatki).
-- Источник: официальный сайт https://razdoliekamchatki.ru/
-- (открыт в плане 30.11.2026). Цифры цен и часы работы с сайта не переношу.
-- Сезон в карточке не выдумываю: база публикует график у себя.
UPDATE places
   SET access_info = $razdolie_access$База «Раздолье Камчатки» стоит у посёлка Раздольный в Елизовском районе, на территории ТРК «Зеленовские озерки». Как ехать и где остановиться — на официальном сайте базы: https://razdoliekamchatki.ru/.$razdolie_access$,
       updated_at = NOW()
 WHERE slug = 'razdolie-kamchatki'
   AND access_info IS DISTINCT FROM $razdolie_access$База «Раздолье Камчатки» стоит у посёлка Раздольный в Елизовском районе, на территории ТРК «Зеленовские озерки». Как ехать и где остановиться — на официальном сайте базы: https://razdoliekamchatki.ru/.$razdolie_access$;

-- Терпук, Шлен, Ксудач: практического подъезда в официальных источниках
-- плана 30.11.2026 нет. Честно пишем «подъезд не описан» и даём памятку МЧС
-- без утверждения, что регистрация именно здесь обязательна.
-- Памятка: https://41.mchs.gov.ru/deyatelnost/poleznaya-informaciya/registraciya-turisticheskih-grupp
-- (MCHS_REGISTRATION_LEAD.sourceUrl, сверка 22.11.2026).
UPDATE places
   SET access_info = $no_access$Подъезд не описан. Памятка МЧС Камчатского края по регистрации туристических групп: https://41.mchs.gov.ru/deyatelnost/poleznaya-informaciya/registraciya-turisticheskih-grupp.$no_access$,
       updated_at = NOW()
 WHERE slug IN ('terpuk', 'shlen', 'vulkan-ksudach')
   AND access_info IS DISTINCT FROM $no_access$Подъезд не описан. Памятка МЧС Камчатского края по регистрации туристических групп: https://41.mchs.gov.ru/deyatelnost/poleznaya-informaciya/registraciya-turisticheskih-grupp.$no_access$;
