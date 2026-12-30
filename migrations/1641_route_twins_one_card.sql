-- 1641: двадцать двойников маршрутов сведены с главными карточками; у «К видовке
-- на сопке Острая» и у зимнего Дыгерен-Оленгендэ снята линия, которая ведёт не
-- туда; летний Дыгерен-Оленгендэ заполнен по своему паспорту.
--
-- Сверка 30.12 линий всех 354 карточек между собой (доля вершин ближе 300 м).
-- Двойник — та же цель и та же линия либо карточка без линии к той же цели:
--   Авачинский: «Ночное восхождение» — та же линия; «Однодневный поход» — тот же
--     паспорт № 7 и тот же текст; «путь на вершину» и «Приключенческий забег» —
--     та же тропа с приставленной спереди дорогой по Сухой речке, которую
--     паспорт отводит машине;
--   Корякский: три линии от той же тропы, одна из них до вершины не доходит 2,7 км;
--   озеро Большой Кар, Малкинские источники, бухта Жировая,
--     Большие Банные, «Ключевской парк» (это путь «Вокруг Толбачиков»),
--     Никольский рейд — одна линия на две карточки;
--   остров Старичков: две карточки без линии и отрезок 0,9 км по самому острову —
--     памятнику природы с птичьими колониями; остаётся морской путь;
--   Налычевские и Карымшинские источники — вторая карточка без линии;
--   Верхне-Паратунские — у второй линия водопада Бабий камень (его карточка
--     своя), до источников она не доходит 3 км;
--   водопад Фата Невесты — каскад Тахколоч, то же, что «Водопад, горный массив
--     Вачкажец»: дубль назван ещё в 749.
--
-- Порядок 1618 и 1547: записи не удаляются, а скрываются; старые адреса ведут на
-- оставшуюся через merged_into_id, туры переезжают. Тексты и цифры двойников не
-- переносятся, связи с местами тоже: своя точка у оставшихся уже есть, а у части
-- двойников связи чужие. Исключение — «Корякская сопка»: у оставшейся карточки
-- вершина стояла «рядом», а линия на ней кончается.
--
-- «К видовке на сопке Острая»: линия — дорога к Голубым озёрам (их карточка
-- golubye-ozyora), от видовки она в 4,7 км. Снята в порядке 1636.
--
-- Дыгерен-Оленгендэ — не двойники, а два паспорта парка на одну гору (1468):
--   летний № 10, пешком, июнь — сентябрь, 21 км до вершины (карточка
--     gora-dygeren-olengende-marshrut, стояла пустой);
--   зимний № 16, декабрь — апрель, 17 км до подножия, до домика «Альпийский»
--     (visitkamchatka-volcano-dygeren).
-- Трек парка на обеих один, летний (10_bp_dygeren-olengende): 22,8 км через вершину
-- 1958 м. Зимний паспорт, п. 4.3, называет подъём с 1050 до 1960 м лавиноопасным,
-- поэтому с зимней карточки линия снята.
--
-- Идемпотентна: слитое второй раз не сливается, чужая линия узнаётся по крайним точкам.

BEGIN;

CREATE TEMP TABLE _twins_1641 (twin text PRIMARY KEY, keep text NOT NULL) ON COMMIT DROP;
INSERT INTO _twins_1641 VALUES
  ('nochnoe-voshozhdenie-na-avachinskij-vulkan-marshrut', 'voshozhdenie-na-avachinskij-vulkan'),
  ('odnodnevnyj-pohod-k-avachinskomu-vulkanu',            'voshozhdenie-na-avachinskij-vulkan'),
  ('avachinskij-vulkan-put-na-vershinu-marshrut',         'voshozhdenie-na-avachinskij-vulkan'),
  ('priklyuchencheskij-zabeg-po-kamchatke',               'voshozhdenie-na-avachinskij-vulkan'),
  ('puteshestvie-na-koryakskij-vulkan',                   'vulkan-koryakskiy'),
  ('vulkan-koryakskaya-sopka-marshrut',                   'vulkan-koryakskiy'),
  ('voshozhdenie-na-koryakskuyu-sopku',                   'vulkan-koryakskiy'),
  ('pohod-na-gornoe-ozero-kar',                           'ozero-bolshoj-kar-marshrut'),
  ('malkinskie-termalnye-istochniki-2',                   'visitkamchatka-malkin-all-seasones'),
  ('klyuchevskoj-park',                                   'visitkamchatka-tolbachik-around'),
  ('konnaya-ekspeditsiya-k-buhte-zhirovaya-kamchatka',    'buhta-zhirovaya'),
  ('konno-peshehodnyj-trehdnevnyj-tur',                   'bolshie-bannye-termalnye-istochniki-marshrut'),
  ('kamchatka-na-dalnih-beregah',                         'puteshestvie-na-ostrov-starichkov'),
  ('ostrov-starichkov-2',                                 'puteshestvie-na-ostrov-starichkov'),
  ('ostrov-starichkov-morskaya-progulka',                 'puteshestvie-na-ostrov-starichkov'),
  ('termalnye-istochniki-nalcheva-marshrut',              'nalychevskie-termalnye-istochniki-marshrut'),
  ('verkhne-paratunskie-istochniki',                      'verhne-paratunskie-termalnye-istochniki-marshrut'),
  ('karymshinskie-istochniki-marshrut',                   'karymshinskie-termalnye-istochniki-2'),
  ('buhta-nikolskij-rejd-o-beringa',                      'dyuny-buhty-nikolskij-rejd-o-beringa'),
  ('vodopad-fata-nevesty-marshrut',                       'vodopad-gornyj-massiv-vachkazhets-marshrut');

CREATE TEMP TABLE _pairs_1641 ON COMMIT DROP AS
SELECT h.id AS twin_id, l.id AS keep_id
  FROM _twins_1641 v
  JOIN kamchatka_routes h ON h.slug = v.twin AND h.merged_into_id IS NULL
  JOIN kamchatka_routes l ON l.slug = v.keep AND l.merged_into_id IS NULL AND l.is_visible = TRUE;

UPDATE operator_tours t
   SET route_id = p.keep_id
  FROM _pairs_1641 p
 WHERE t.route_id::text = p.twin_id::text;

UPDATE kamchatka_routes h
   SET is_visible = FALSE,
       merged_into_id = p.keep_id::text,
       merged_at = NOW(),
       updated_at = NOW()
  FROM _pairs_1641 p
 WHERE h.id::text = p.twin_id::text;

UPDATE route_waypoints rw
   SET link_kind = 'waypoint', link_kind_at = NOW()
  FROM kamchatka_routes kr, places pl
 WHERE rw.route_id::text = kr.id::text
   AND rw.place_id::text = pl.id::text
   AND kr.slug = 'vulkan-koryakskiy' AND kr.merged_into_id IS NULL
   AND pl.slug = 'koryakskaya-sopka' AND pl.merged_into_id IS NULL
   AND rw.link_kind = 'nearby';

CREATE TEMP TABLE _lines_1641 (
  slug text PRIMARY KEY,
  lng1 numeric NOT NULL, lat1 numeric NOT NULL,
  lng2 numeric NOT NULL, lat2 numeric NOT NULL,
  line_km numeric            -- длина, посчитанная по этой линии; NULL — длина не от неё
) ON COMMIT DROP;
INSERT INTO _lines_1641 VALUES
  ('idealnyj-vyhodnoj',              158.382253647, 53.18919333, 158.132936954, 53.157167716, 19.6),
  ('visitkamchatka-volcano-dygeren', 158.716511,    55.924151,   158.797044,    55.828594,    NULL);

UPDATE kamchatka_routes kr
   SET geometry = NULL,
       distance_km = CASE WHEN abs(kr.distance_km - l.line_km) < 0.5 AND COALESCE(btrim(kr.distance_note), '') = ''
                          THEN NULL ELSE kr.distance_km END,
       elevation_gain_m = NULL,
       elevation_loss_m = NULL,
       elevation_min_m = NULL,
       elevation_max_m = NULL,
       metadata = (COALESCE(kr.metadata, '{}'::jsonb) - 'geometry' - 'track')
                  || jsonb_build_object('line_source', 'owner-decision')
                  || CASE WHEN l.line_km IS NOT NULL THEN jsonb_build_object('distance_source', 'owner-decision') ELSE '{}'::jsonb END
                  || CASE WHEN kr.metadata ?| ARRAY['geometry', 'track']
                          THEN jsonb_build_object('withdrawn_line', jsonb_strip_nulls(jsonb_build_object(
                                 'geometry', kr.metadata->'geometry', 'track', kr.metadata->'track')))
                          ELSE '{}'::jsonb END,
       updated_at = NOW()
  FROM _lines_1641 l
 WHERE kr.slug = l.slug
   AND kr.merged_into_id IS NULL
   AND kr.geometry->>'type' = 'LineString'
   AND abs((kr.geometry->'coordinates'->0->>0)::numeric - l.lng1) < 0.0001
   AND abs((kr.geometry->'coordinates'->0->>1)::numeric - l.lat1) < 0.0001
   AND abs((kr.geometry->'coordinates'->-1->>0)::numeric - l.lng2) < 0.0001
   AND abs((kr.geometry->'coordinates'->-1->>1)::numeric - l.lat2) < 0.0001;

-- Точка «Острой» стояла посередине чужой линии — теперь место «Видовка на сопке Острая».
UPDATE kamchatka_routes
   SET lat = 53.1193436, lng = 158.1984091, updated_at = NOW()
 WHERE slug = 'idealnyj-vyhodnoj' AND merged_into_id IS NULL
   AND abs(lat::numeric - 53.1628029) < 0.0001 AND abs(lng::numeric - 158.2102919) < 0.0001;

-- ── Летний Дыгерен-Оленгендэ — по паспорту № 10, только в пустое ──
UPDATE kamchatka_routes
   SET distance_km = 21,
       distance_note = 'в одну сторону',
       duration_days = COALESCE(duration_days, 2),
       season = 'лето - осень; июнь - сентябрь',
       activity_type = COALESCE(NULLIF(btrim(activity_type), ''), 'trekking'),
       park_name = COALESCE(NULLIF(btrim(park_name), ''), 'Природный парк «Быстринский»'),
       official_passport_url = 'https://www.vulcanikamchatki.ru/files/pasporta_2024/10_pasport_ppb_esso_-_vulkan_dygeren-olengende.pdf',
       pdf_url = 'https://www.vulcanikamchatki.ru/files/pasporta_2024/10_pasport_ppb_esso_-_vulkan_dygeren-olengende.pdf',
       passport_verified_at = TIMESTAMPTZ '2026-12-30 03:00:00+00',
       mchs_registration_required = TRUE,
       mchs_phone = COALESCE(NULLIF(btrim(mchs_phone), ''), '+7 (4152) 30-10-81'),
       metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{season}', to_jsonb('лето - осень; июнь - сентябрь'::text)),
       updated_at = NOW()
 WHERE slug = 'gora-dygeren-olengende-marshrut' AND merged_into_id IS NULL
   AND abs(distance_km - 22.77) < 0.5 AND COALESCE(btrim(distance_note), '') = ''
   AND COALESCE(btrim(season), '') IN ('', 'all', 'summer')
   AND COALESCE(btrim(metadata->>'season'), '') IN ('', 'all', 'summer')
   AND COALESCE(btrim(official_passport_url), '') = '' AND COALESCE(btrim(pdf_url), '') = '';

WITH upd AS (
  UPDATE kamchatka_routes
     SET description = $t$Двухдневный пеший маршрут из Эссо на вершину вулкана Дыгерен-Оленгендэ, в природном парке «Быстринский». До вершины 21 км в одну сторону, с ночёвкой у домика «Альпийский».

Путь начинается у беседки «Начальная» возле моста через реку Быструю. Километр идут вдоль реки, затем дорога круто поворачивает в гору. По указателям доходят до беседок «Летний стан» и «Нюлки», а потом 6 км вдоль реки Нюлки — до домика «Альпийский». Оттуда 4 км подъёма на вершину. На второй день возвращаются в Эссо, это 17 км от домика.

Самый трудный участок — подъём на вулкан, с 1050 до 1960 м. С маршрута видны вулканы Ичинский и Анаун, Ключевская группа вулканов, скала Чёрный замок. Вода по пути есть, но запас берут с собой. Мобильная связь — только на первых 7 км и на вершине.

Сезон — с июня по сентябрь. Нужно разрешение парка, а группу регистрируют в МЧС не позднее чем за 10 рабочих дней. Детям до 12 лет маршрут не рекомендован.$t$,
         updated_at = NOW()
   WHERE slug = 'gora-dygeren-olengende-marshrut' AND merged_into_id IS NULL
     AND COALESCE(btrim(description), '') = ''
  RETURNING COALESCE(ark_id, id) AS entity_id, title, LENGTH(description) AS chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT entity_id, 'route', title, 'fact-correction',
       '["https://www.vulcanikamchatki.ru/files/pasporta_2024/10_pasport_ppb_esso_-_vulkan_dygeren-olengende.pdf"]'::jsonb, 1, chars, 0
  FROM upd;

-- Исход называется вслух.
DO $$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(v.twin, ', ' ORDER BY v.twin) INTO v_left
    FROM _twins_1641 v
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes h JOIN kamchatka_routes l ON l.id::text = h.merged_into_id::text
      WHERE h.slug = v.twin AND h.is_visible = FALSE AND l.slug = v.keep);
  IF v_left IS NULL THEN
    RAISE NOTICE '[1641] все двойники сведены с главными карточками';
  ELSE
    RAISE WARNING '[1641] не сведены (нет записи либо главная скрыта или слита): %', v_left;
  END IF;
  SELECT string_agg(l.slug, ', ' ORDER BY l.slug) INTO v_left
    FROM _lines_1641 l
   WHERE NOT EXISTS (
     SELECT 1 FROM kamchatka_routes kr
      WHERE kr.slug = l.slug AND kr.merged_into_id IS NULL AND kr.geometry IS NULL);
  IF v_left IS NOT NULL THEN
    RAISE WARNING '[1641] линия не снята (нет записи или линия уже другая): %', v_left;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM kamchatka_routes
                  WHERE slug = 'gora-dygeren-olengende-marshrut' AND merged_into_id IS NULL
                    AND distance_km = 21 AND official_passport_url LIKE '%10_pasport_ppb_esso%' AND btrim(description) <> '') THEN
    RAISE WARNING '[1641] летний Дыгерен-Оленгендэ не заполнен: нет записи либо поля уже другие';
  END IF;
END $$;

COMMIT;
