-- 1621: две карточки маршрутов, которые парк утвердил, а на Ведаре их не было:
-- «Синегорье» (Быстринский) и «На Конические дайки Корякского вулкана»
-- (Налычево).
--
-- Слово владельца 29.12: «карт-бланш» — на список, где вторым пунктом стояли
-- карточки четырёх утверждённых маршрутов парков без нашей карточки (1468).
-- Паспорта прочитаны целиком 29.12, прогон Actions 52463470495. Остались без
-- карточки «Вокруг Вершинской» и «Верблюд» на колёсной технике: их паспорта
-- сайт парка не отдал (HTTP 500), а без паспорта писать нечего.
--
-- Чего паспорт не называет, того на карточке нет: ступени сложности (оба
-- «некатегорийные»), набора высоты, а у даек — координат. Начало «Синегорья» —
-- беседка «Начальная», координаты из п. 2.3. Сезон даек — июль-октябрь, по
-- паспорту; в списке парка (1468) стоит июнь-октябрь, карточка показывает и его.
--
-- У даек зимний вариант — отдельный паспорт, он не открылся: строка списка
-- парка с карточкой связана, а описан только летний путь, и это сказано.
--
-- Корякская сопка привязана к дайкам поимённо (1538): маршрут поднимается по её
-- плечу, и запрет подходить к вулкану обязан до него дойти.
--
-- Есть маршрут с тем же адресом или именем — миграция его не трогает и говорит
-- об этом. Повтор ничего не меняет.

BEGIN;

CREATE TEMP TABLE _new_1621 (
  slug text, dedupe text, title text, park_slug text, park_name text, zone text,
  lat numeric, lng numeric, season text, route_type text,
  km numeric, km_note text, days int, max_m int,
  pdf text, hazards text[], equipment text[], checked text, txt text
) ON COMMIT DROP;

INSERT INTO _new_1621 VALUES
  ('sinegore', 'park-passport:sinegore', 'Синегорье',
   'bystrinskiy', 'Природный парк «Быстринский»', 'western',
   55.92455, 158.71700, 'лето - осень; июнь - сентябрь', 'Кольцевой',
   43, NULL, 3, 1960,
   'https://www.vulcanikamchatki.ru/files/pasporta_2024/9_pasport_ppb_sinegor_e.pdf',
   ARRAY['Подъём на вулкан Дыгерен-Оленгендэ с 1050 до 1960 м',
         'Два перевала: с 1050 до 1500 м и с 1100 до 1500 м'],
   ARRAY['Обувь с хорошим протектором', 'Непромокаемые куртка и штаны', 'Головной убор',
         'Налобный фонарь', 'Дождевик', 'Репелленты', 'Фальшфейеры', 'Аптечка'],
   'карточка собрана по этому паспорту: кольцо 43 км от Эссо, 3 дня',
   'Трёхдневный пеший круг от Эссо через вулкан Дыгерен-Оленгендэ и гору Левую. По пути видны вулканы Ичинский и Анаун, Ключевская группа и скала Чёрный замок.

В первый день идут от беседки «Начальная» у моста через реку Быструю мимо беседок «Летний стан» и «Нюлки» к домику «Альпийский». Оттуда поднимаются на вулкан и возвращаются в домик ночевать. Во второй день переходят два перевала до домика «Перевальный» и поднимаются на гору Левую. На третий день идут к домику «Сноубордистов» и по Тупикину ключу спускаются к началу маршрута.

Самое трудное — подъём на Дыгерен-Оленгендэ с 1050 до 1960 метров и два перевала по 1500 метров. На развилках стоят указатели, на стоянках есть беседки. Вода на пути встречается, но запас нужен с собой. Связь есть на первых 7 км, на вулкане, на горе Левой и в домике «Сноубордистов».

Детям младше 14 лет маршрут не рекомендован. Группу регистрируют в МЧС не позднее чем за 10 рабочих дней. Разрешение парка нужно всем, кроме жителей Быстринского района.'),
  ('na-konicheskie-dajki-koryakskogo-vulkana', 'park-passport:konicheskie-dajki', 'На Конические дайки Корякского вулкана',
   'nalychevo', 'Природный парк «Налычево»', 'avachinsky',
   NULL, NULL, 'лето - осень; июль - октябрь', 'Радиальный',
   13, 'в обе стороны', NULL, NULL,
   'https://www.vulcanikamchatki.ru/files/2025/pasport_2025/pasport_8_konicheskie_dajki.pdf',
   ARRAY['Склон 30° и круче на плече Корякского вулкана',
         'Наносы в русле сухой реки, заросли ольхового и кедрового стланика'],
   ARRAY['Обувь с хорошим протектором', 'Непромокаемые куртка и штаны', 'Головной убор',
         'Налобный фонарь', 'Дождевик', 'Репелленты', 'Фальшфейеры', 'Запас питьевой воды'],
   'карточка собрана по летнему паспорту: радиальный, 6,5 км в одну сторону от горы Медвежьей',
   'Пеший маршрут от горы Медвежьей, с южной границы парка «Налычево», к Коническим дайкам на склоне Корякского вулкана. На дорогу туда и обратно паспорт отводит 4–8 часов.

Сначала идут по тропе, потом по руслу сухой реки. Примерно через 4 км путь поднимается на плечо вулкана, через кедровый и ольховый стланик. Чем выше, тем круче: перед дайками уклон может быть 30 градусов и больше. Маршрут кончается на высоте 1200–1300 метров, на границе зоны особой охраны «Корякская».

До начала доезжают на внедорожнике по руслу Сухой речки, в сторону Авачинского перевала. У горы Медвежьей сворачивают налево. Местность здесь меняется в течение года. На самом маршруте техника запрещена.

Питьевую воду берут с собой. У горы Медвежьей связи нет, дальше она слабая. Детям до 14 лет маршрут не рекомендован. Группу регистрируют в МЧС не позднее чем за 10 рабочих дней. Можно ли пройти, зависит от состояния тропы: перед выходом спросите дирекцию парка.

Парк утвердил и зимний вариант, с декабря по май. Его паспорт 29 декабря 2026 года на сайте парка не открылся, поэтому здесь описан только летний путь.');

CREATE TEMP TABLE _put_1621 (id uuid, slug text) ON COMMIT DROP;

WITH ins AS (
  INSERT INTO kamchatka_routes
    (category, activity_type, title, slug, dedupe_key, description, lat, lng, zone, park_name,
     season, route_type, distance_km, distance_note, duration_days, elevation_max_m,
     hazards, equipment, mchs_registration_required, registration_required, mchs_phone,
     pdf_url, official_passport_url, passport_verified_at,
     source_name, source_url, metadata, is_visible)
  SELECT 'trekking', 'trekking', n.title, n.slug, n.dedupe, n.txt, n.lat, n.lng, n.zone, n.park_name,
         n.season, n.route_type, n.km, n.km_note, n.days, n.max_m,
         n.hazards, n.equipment, TRUE, TRUE, '+7 (4152) 30-10-81',
         n.pdf, n.pdf, TIMESTAMPTZ '2026-12-29 06:10:00+00',
         'vulcanikamchatki.ru', 'https://vulcanikamchatki.ru/v_pomow_gostyu/nomera_marshrutov/',
         jsonb_strip_nulls(jsonb_build_object('season', n.season, 'duration_days', n.days)), TRUE
    FROM _new_1621 n
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = n.slug OR kr.dedupe_key = n.dedupe
         OR (kr.merged_into_id IS NULL AND lower(btrim(kr.title)) = lower(n.title)))
     AND NOT EXISTS (SELECT 1 FROM places p WHERE p.slug = n.slug)
  RETURNING id, slug
)
INSERT INTO _put_1621 SELECT id, slug FROM ins;

INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT COALESCE(kr.ark_id, kr.id), 'route', kr.title, 'fact-correction', jsonb_build_array(n.pdf), 1, LENGTH(kr.description), 0
  FROM _put_1621 p
  JOIN kamchatka_routes kr ON kr.id::text = p.id::text
  JOIN _new_1621 n ON n.slug = p.slug;

INSERT INTO park_approved_route_links (approved_route_id, route_id, checked_note)
SELECT a.id, kr.id, n.checked
  FROM _new_1621 n
  JOIN kamchatka_routes kr ON kr.slug = n.slug AND kr.dedupe_key = n.dedupe
  JOIN park_approved_routes a ON a.park_slug = n.park_slug AND a.title = n.title
ON CONFLICT (approved_route_id, route_id) DO NOTHING;

INSERT INTO route_volcano_links (route_id, volcano_place_id, reason)
SELECT kr.id::text, v.id::text, 'маршрут поднимается по плечу вулкана до 1200–1300 м (паспорт парка, п. 2.2) — миграция 1621'
  FROM kamchatka_routes kr
  JOIN places v ON v.id::text = 'dea99549-5ecb-41fe-af19-15f216eeac68' AND v.name = 'Корякская сопка'
 WHERE kr.dedupe_key = 'park-passport:konicheskie-dajki'
ON CONFLICT (route_id, volcano_place_id) DO NOTHING;

-- Исход называется вслух.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT n.slug, n.dedupe, kr.id, kr.is_visible,
           (SELECT count(*) FROM park_approved_route_links l WHERE l.route_id::text = kr.id::text) AS park_links,
           (SELECT count(*) FROM route_volcano_links l WHERE l.route_id::text = kr.id::text) AS volcanoes
      FROM _new_1621 n
      LEFT JOIN kamchatka_routes kr ON kr.dedupe_key = n.dedupe
  LOOP
    IF r.id IS NULL THEN
      RAISE WARNING '[1621] %: карточки нет — адрес или имя уже заняты другой записью', r.slug;
    ELSE
      RAISE NOTICE '[1621] %: карточка есть, видна %, связей со списком парка %, вулканов %',
        r.slug, r.is_visible, r.park_links, r.volcanoes;
      IF r.park_links = 0 THEN RAISE WARNING '[1621] %: связи со списком парка нет', r.slug; END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;
