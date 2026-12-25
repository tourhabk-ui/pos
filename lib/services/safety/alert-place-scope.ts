/**
 * lib/services/safety/alert-place-scope.ts — КОГО НАКРЫВАЕТ ПРЕДУПРЕЖДЕНИЕ.
 * Одно правило на платформу.
 *
 * ── Почему отдельный модуль (27.09) ───────────────────────────────────────
 *
 * Предикат жил внутри крон-роута, и проверить его можно было только целиком с
 * роутом — то есть с сетевыми походами за сводками. Поэтому его никто не
 * проверял исполнением, и два дефекта дожили до замера владельца на проде:
 *
 *   • пепел Шивелуча давал Ключевскому [КРАСНЫЙ] при собственном жёлтом
 *     KVERT — вулканическое событие раскладывалось ЗОНОЙ, а северная зона это
 *     Шивелуч, Ключевской, Безымянный и Толбачик разом;
 *   • «Вилючинский перевал — проезд по пропускам» висел на Курильском озере,
 *     в Быстринском парке и на Безымянном, за 250-500 км: дорожный алерт, чьё
 *     имя не разрешилось в точку каталога, падал в ту же зональную ветку.
 *
 * Теперь правило импортируется и роутом, и интеграционным тестом на настоящем
 * PostgreSQL (`tests/integration/alert-place-scope.pg.test.ts`): форму SQL
 * судит сервер, а не чтение (§4.0).
 *
 * Зеркало для маршрутов — `lib/routes/collect-signals.ts`; сторож обоих —
 * `tests/unit/alert-zone-unknown.test.ts`.
 */
import { routeInParkSql } from '@/lib/parks/route-in-park';
import { ROAD_ALERT_RADIUS_KM } from '@/lib/safety/alert-anchor';
import { CORRIDOR_VOLCANO_KM } from '@/lib/safety/corridor';
import { quakePlaceWindowHoursSql, shakingIntensitySql, SEISMIC_PLACE_MIN_INTENSITY } from '@/lib/services/safety/shaking';
import { onshoreWithoutTsunamiSql } from '@/lib/safety/quake-onshore';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { SAME_TERRITORY_PLACES } from '@/lib/safety/park-route-places';
import { PARK_STATUS_FRESH_HOURS } from '@/lib/parks/park-route-status';
import { FEED_ID_PATTERN } from '@/lib/safety/alert-origin';
import { TOURIST_BAN_SQL } from '@/lib/services/safety/tourist-ban';
import { KRAI_SOUTH_MAX_LAT, KRAI_SOUTH_ZONE } from '@/lib/safety/krai-south';
import { KURIL_NORTH_BOX_SQL } from '@/lib/safety/kuril-north';
import { KRAI_FAR_MATCH_SQL } from '@/lib/safety/krai-far';
import { MARINE_ALERT_SQL, MARINE_EXEMPT_PLACE_SQL } from '@/lib/safety/marine-alert';
import { MARINE_INLAND_EXEMPT_SQL } from '@/lib/safety/marine-inland';

/**
 * Когда у события и у точки есть координаты И тип события таков, что
 * расстояние вообще что-то значит.
 *
 * Условие написано ОДИН раз и подставляется в обе ветки: в первой редакции
 * оно было продублировано с отрицанием, и любая правка радиусных типов
 * требовала помнить про второй экземпляр. Точка, не попавшая ни в одну
 * ветку, теряет очистку `active_alerts` и остаётся со вчерашним значением —
 * то есть цена расхождения здесь не косметическая.
 */
/**
 * Расстояние между двумя точками в километрах — ОДНО выражение на модуль.
 *
 * Формула стояла здесь дважды: против координат самого события и против
 * координат вулкана. Разные аргументы, один и тот же haversine — и ровно тот
 * риск, из-за которого сторож `fire-alert-radius` держит правило «формула
 * объявлена один раз, а не трижды» (#897): вторая копия расходится с первой
 * молча, и половина алертов начинает мериться иначе.
 *
 * Имена колонок подставляются в текст запроса, поэтому принимаются ТОЛЬКО
 * из кода этого модуля — ни одного значения из запроса или из базы здесь быть
 * не может (§4: никакой конкатенации внешних данных в SQL).
 */
export function distanceKmSql(aLat: string, aLng: string, bLat: string, bLng: string): string {
  return `2 * 6371 * asin(sqrt(
          power(sin(radians((${aLat} - ${bLat}) / 2)), 2)
          + cos(radians(${bLat})) * cos(radians(${aLat}))
            * power(sin(radians((${aLng} - ${bLng}) / 2)), 2)
        ))`;
}

export const GEO_SCOPED_SQL = `
  ea.alert_type IN ('fire_danger', 'road_closure')
  AND ea.lat IS NOT NULL AND ea.lng IS NOT NULL
  AND ark.lat IS NOT NULL AND ark.lng IS NOT NULL
`;

/**
 * Рода событий, у которых МЕСТО известно точно, — и потому зона им не замена.
 *
 * `road_closure` и `fire_danger` привязываются координатой (первый — по имени
 * объекта в заголовке, второй — термоточкой FIRMS), `volcanic_eruption` —
 * вулканом. Если привязать не удалось, такое событие НЕ красит места вовсе:
 * «не установлено» ≠ «везде» (§4.0, решение владельца 27.09). Оно остаётся в
 * общекраевой ленте (`/safety`, `safety_status`), где и читается как «где-то
 * в крае».
 *
 * До 27.09 неприбитый дорожный алерт падал в зональную ветку: «Вилючинский
 * перевал — проезд по пропускам» висел на Курильском озере, в Быстринском
 * парке и на Безымянном — за 250-500 км. Замер владельца, дайджест 27.09.
 *
 * Остальные рода (землетрясение, паводок, погода, лавина, оползень, медведь)
 * продолжают судиться зоной, даже когда координата есть. Сузить их — значит
 * назвать расстояние, на котором событие перестаёт иметь значение, а такого
 * числа у нас нет: у землетрясения оно зависит от магнитуды и глубины.
 * Придуманный радиус здесь опаснее широкой зоны — он ГАСИТ настоящий сигнал
 * (§4.0: не знаем — не гадаем).
 */
export const PLACE_SCOPED_TYPES = ['road_closure', 'fire_danger', 'volcanic_eruption', 'park_closure', 'park_status_unknown'] as const;

/**
 * Тревога о вулкане: извержение — или любая запись, где источник назвал
 * вулкан (`volcano_name`). Второе — смена авиационного кода KVERT
 * (lib/services/safety/kvert-color-alerts): она пишется видом `ash_cloud`
 * (оранжевый, красный) или `info` (жёлтый, зелёный) с именем вулкана и
 * охватом `named`. До 07.12 вулканом судилось только `volcanic_eruption`, и
 * «KVERT: Шивелуч — красный» уходил зоной на Безымянный, Ключевскую сопку,
 * Толбачик и озеро Азабачье за 70–120 км (#4127). KVERT — шкала вулкана, а не
 * места: место получает её через привязку к вулкану.
 *
 * Имя вулкана в ленте пишут только эти два писателя (разбор КБГС, ЕГС, МЧС —
 * `volcanic_eruption`; KVERT о коде). Землетрясение у вулкана имени вулкана
 * не несёт и судится силой сотрясения, как прежде.
 *
 * Проверка дат туров (`alertPlaceKnown`, lib/trips/date-check) KVERT о коде
 * по-прежнему считает тревогой с установленным местом, когда у неё есть зона
 * вулкана (с 23.11). Вулкан, которого нет в каталоге, не привязан ни к одному
 * месту и ни к одному туру — «место не установлено» на пять суток у каждого
 * тура края было бы той ошибкой, которую чинили 23.11.
 */
export const VOLCANO_ALERT_SQL = `(ea.alert_type = 'volcanic_eruption' OR ea.volcano_name IS NOT NULL)`;

/**
 * Тревоги, которые приём ленты ещё не привязал к вулкану каталога
 * (`anchorVolcanoAlerts`, app/api/cron/safety-ingest): любая с именем вулкана,
 * не только извержение (#4127) — без привязки VOLCANO_SCOPED_SQL не красит
 * никого. Здесь, а не в роуте: запрос судит сцена на настоящей базе
 * (tests/integration/alert-place-scope.pg.test.ts).
 */
export const VOLCANO_ANCHOR_PENDING_SQL = `
  SELECT id::text AS id, volcano_name FROM external_alerts
   WHERE volcano_name IS NOT NULL
     AND volcano_ark_id IS NULL
     AND (expires_at IS NULL OR expires_at > ${UTC_WALL_NOW_SQL})`;

/**
 * Место события известно точно — зона ему не замена (шапка выше). Тревога о
 * вулкане — по `VOLCANO_ALERT_SQL`, какого бы вида она ни была.
 */
export const PLACE_SCOPED_SQL = `(ea.alert_type IN (${PLACE_SCOPED_TYPES.map((t) => `'${t}'`).join(', ')}) OR ${VOLCANO_ALERT_SQL})`;

/**
 * Вулканическое событие накрывает то, что связано с ВУЛКАНОМ, а не зону.
 *
 * Честных способов быть «при этом вулкане» четыре, и ни одного придуманного:
 *   1. место и есть этот вулкан;
 *   2. место привязано к нему поимённо — `place_volcano_links`, миграция 1029,
 *      решение владельца 26.09 («Скитур на Мутновский» зелёный при жёлтом
 *      Мутновском). Тот же список, по которому уже поднимается статус места
 *      по шкалам вулкана;
 *   3. место ближе `CORRIDOR_VOLCANO_KM` к вулкану — число не новое, оно уже
 *      решено для вулканов на коридоре маршрута (lib/routes/collect-signals).
 *      Только у события с охватом `ring` (ниже);
 *   4. маршрут идёт через сам вулкан или через место, привязанное к нему
 *      поимённо (путевая точка, связь не «рядом», §4.1). Только у охвата
 *      `named`: у `ring` маршрут у вулкана уже накрыт кольцом;
 *   5. маршрут привязан к вулкану поимённо — `route_volcano_links`, миграция
 *      1538 (#4087: «Скитур на Мутновский вулкан» отвечал «Идти» при запрете
 *      «не приближаться», потому что путевой точки у вулкана у него нет).
 *      При любом охвате — как привязка места в пункте 2.
 *
 * Охват — `external_alerts.volcano_scope` (миграция 1301):
 *   ring  — событие у вулкана: извержение, пепел, лахары расходятся от него во
 *           все стороны, и кольцо 25 км это и описывает. По умолчанию — так
 *           пишут разбор КБГС, ЕГС и KVERT;
 *   named — запрет подходить к вулкану («не рекомендуется приближаться», «не
 *           ближе 10 км»). Решение владельца 16.10: «запретов министерства
 *           красить только сам вулкан и места, привязанные к нему поимённо».
 *           Проба 144: кольцо Мутновского из сводки 16.10 (1298) покрасило 23
 *           места, вплоть до мыса Кекурного на берегу в 24,6 км, а запись о
 *           Крашенинникова пришлось держать уровнем 1, чтобы кольцо не
 *           написало «Сегодня там опасно» Долине гейзеров в 19,8 км.
 * Пустое значение (проба переписи зон строит тревогу без колонки) судится как
 * `ring`: прежнее правило, а не тихо суженное.
 *
 * Зона в этой ветке не участвует: северная зона — это Шивелуч, Ключевской,
 * Безымянный и Толбачик разом, и именно так пепел одного получал красный
 * статус у всех.
 */
export const VOLCANO_SCOPED_SQL = `
  ${VOLCANO_ALERT_SQL}
  AND ea.volcano_ark_id IS NOT NULL
  AND (
    ark.id = ea.volcano_ark_id
    OR EXISTS (
      SELECT 1
        FROM places vp
        JOIN place_volcano_links pvl ON pvl.volcano_place_id = vp.id::text
        JOIN places lp ON lp.id::text = pvl.place_id
       WHERE vp.ark_id = ea.volcano_ark_id
         AND lp.ark_id = ark.id
    )
    OR (
      ea.volcano_scope IS DISTINCT FROM 'named'
      AND EXISTS (
        SELECT 1
          FROM places vp
         WHERE vp.ark_id = ea.volcano_ark_id
           AND vp.lat IS NOT NULL AND vp.lng IS NOT NULL
           AND ark.lat IS NOT NULL AND ark.lng IS NOT NULL
           AND ${distanceKmSql('ark.lat', 'ark.lng', 'vp.lat', 'vp.lng')} <= ${CORRIDOR_VOLCANO_KM}
      )
    )
    OR EXISTS (
      SELECT 1
        FROM kamchatka_routes kr
        JOIN route_volcano_links rvl ON rvl.route_id = kr.id::text
        JOIN places vp ON vp.id::text = rvl.volcano_place_id
       WHERE COALESCE(kr.ark_id, kr.id) = ark.id
         AND vp.ark_id = ea.volcano_ark_id
    )
    OR (
      ea.volcano_scope = 'named'
      AND EXISTS (
        SELECT 1
          FROM kamchatka_routes kr
          JOIN route_waypoints rw ON rw.route_id = kr.id
          JOIN places wp ON wp.id = rw.place_id
         WHERE COALESCE(kr.ark_id, kr.id) = ark.id
           AND COALESCE(to_jsonb(rw)->>'link_kind', 'unknown') <> 'nearby'
           AND (
             wp.ark_id = ea.volcano_ark_id
             OR EXISTS (
               SELECT 1
                 FROM places vp
                 JOIN place_volcano_links pvl ON pvl.volcano_place_id = vp.id::text
                WHERE vp.ark_id = ea.volcano_ark_id
                  AND pvl.place_id = wp.id::text
             )
           )
      )
    )
  )
`;

/**
 * Закрытие маршрутов парка накрывает то, что ЛЕЖИТ В ПАРКЕ (#2133).
 *
 * Парк называет тревога (`affected_parks`, слаги справочника `parks`), а что
 * в парке — справочник маршрутов: `kamchatka_routes.park_name` против
 * `parks.search_term`, тем же ILIKE, что связывает парк с маршрутами на его
 * странице (миграция 712). Честных способов быть «в парке» три:
 *   1. это маршрут, чей `park_name` называет парк;
 *   2. это место, через которое ИДЁТ такой маршрут (связь рода не `nearby`:
 *      «рядом, загляните» в парке не лежит, §4.1);
 *   3. имя места называет парк («Природный парк Налычево»).
 * Пути 4 и 5 ниже — имя места в названии маршрута парка и наоборот. Путь 6 —
 * связь «место — парк» (`place_park_links`, миграция 1407): точка места
 * внутри контура парка, проверенная миграцией парка; путь 7 — маршрут через
 * такое место. Без них Корякская сопка стояла зелёной при закрытом Налычево
 * (08.11): маршрутов с записанным парком к ней нет, а внутри контура она по
 * 1248.
 *
 * Зона здесь не участвует: «avachinsky» — это и Налычево, и город. Парк
 * тревогой не назван — она не красит никого (род в PLACE_SCOPED_TYPES).
 * `parks.is_active` не смотрится: закрытый парк закрыт и без своей страницы.
 */
/** Родовые слова имени места: по ним маршрут с местом не связывается. */
const PLACE_GENERIC_WORDS = [
  'вулкан', 'вулкана', 'сопка', 'озеро', 'река', 'бухта', 'источники', 'источник',
  'горячие', 'термальные', 'долина', 'природный', 'парк', 'перевал', 'водопад',
  'кратер', 'плато', 'хребет', 'гейзеры', 'гейзер', 'остров', 'мыс', 'лагуна',
];
const PLACE_GENERIC_WORDS_SQL = PLACE_GENERIC_WORDS.map((w) => `'${w}'`).join(', ');

/**
 * «Статус парка не известен» (решение владельца 06.11, «1 да»): закрытие на
 * межсезонье истекло, а сводки об открытии не было
 * (lib/services/safety/park-reopening.ts). Привязка — та же, что у закрытия
 * этого парка (PARK_SCOPED_SQL ниже): «не знаю» о парке накрывает ровно то,
 * что закрытие накрывало.
 */
export const PARK_STATUS_UNKNOWN_TYPE = 'park_status_unknown';

/**
 * Открытие одного маршрута парка (слово владельца 10.12 «1», #4266) —
 * улика, рождённая истёкшей, с местами маршрута в `affected_locations`
 * (lib/services/safety/park-route-opening.ts). Читает её PARK_SCOPED_SQL.
 */
export const PARK_ROUTE_OPENING_TYPE = 'park_route_opening';

/**
 * Совпавшая с местом тревога — «не знаю» о парке. Крон пересчёта статуса
 * (safety-ingest, updateRealTimeStatus) красит такое место ЖЁЛТЫМ отдельным
 * правилом: уровень 1 прочих родов, привязанных к месту, жёлтого не даёт
 * (пропуска на перевал, дорога), и общее «своё предупреждение 1 → жёлтый»
 * перекрасило бы и их. Без правила место осталось бы ЗЕЛЁНЫМ рядом со словами
 * «статус не известен». Предикат здесь, а не в роуте, чтобы pg-тест исполнял
 * тот же SQL.
 */
export const PARK_STATUS_UNKNOWN_SQL = `ea.alert_type = '${PARK_STATUS_UNKNOWN_TYPE}'`;

export type ParkPathKey =
  | 'own_name' | 'route_park' | 'route_through_place' | 'place_in_route_title'
  | 'route_title_in_place' | 'contour' | 'route_through_contour_place';

/**
 * Пути «в парке» по одному (22.11, перепись park-scope-census, слово
 * владельца «1 да»). Каждый — условие на `ark` (место или маршрут: `id`,
 * `title`, как у agent_route_knowledge) и `pk` (строка `parks`). Правило
 * закрытия складывает их через OR (PARK_MEMBERSHIP_SQL ниже) — то же условие,
 * что стояло здесь одним текстом; перепись зовёт пути по одному, чтобы назвать,
 * каким путём закрытие парка дошло до места. Своей копии путей у переписи нет.
 */
export const PARK_PATHS: ReadonlyArray<{ readonly key: ParkPathKey; readonly what: string; readonly sql: string }> = [
  {
    key: 'own_name',
    what: 'имя места или маршрута называет парк',
    sql: `
    -- Заказник — не парк (#3335, слово владельца 13.11 «развести»):
    -- корень «Южно-Камчат» один у природного парка и у федерального
    -- заказника у Курильского озера, а закрытие парка заказник не
    -- называет. Правило то же, что у справочника (routeInParkSql):
    -- слово «заказник» в имени места или территории маршрута должно
    -- совпасть со словом «заказник» в имени парка тревоги.
    (ark.title ILIKE '%' || pk.search_term || '%'
     AND (ark.title ILIKE '%заказник%') = (pk.display_name ILIKE '%заказник%'))
`,
  },
  {
    key: 'route_park',
    what: 'это маршрут, чья записанная территория называет парк',
    sql: `
    EXISTS (
      SELECT 1 FROM kamchatka_routes kr
       WHERE COALESCE(kr.ark_id, kr.id) = ark.id
         AND ${routeInParkSql('kr.park_name', 'pk.search_term', 'pk.display_name')}
    )
`,
  },
  {
    key: 'route_through_place',
    what: 'через место идёт маршрут парка (связь не «рядом»)',
    sql: `
    EXISTS (
      SELECT 1
        FROM places pl
        JOIN route_waypoints rw ON rw.place_id = pl.id
        JOIN kamchatka_routes kr ON kr.id = rw.route_id
       WHERE pl.ark_id = ark.id
         AND COALESCE(to_jsonb(rw)->>'link_kind', 'unknown') <> 'nearby'
         AND ${routeInParkSql('kr.park_name', 'pk.search_term', 'pk.display_name')}
    )
`,
  },
  {
    key: 'place_in_route_title',
    what: 'каждое значимое слово имени места стоит в названии маршрута парка',
    sql: `
    -- 4. Маршрут парка называет место по имени (разбор 03.11): «К подножию
    --    вулкана Мутновский» записан территорией «Южно-Камчатский», но
    --    путевых точек у него нет — Кузьмич связывает его с местом по
    --    названию (routesByName), и закрытие парка должно идти тем же путём.
    --    Каждое значимое слово имени места (≥5 букв, не родовое) — корнем
    --    без двух последних букв (не короче 5) — должно стоять в названии маршрута.
    EXISTS (
      SELECT 1
        FROM places pl
        JOIN kamchatka_routes kr
          ON ${routeInParkSql('kr.park_name', 'pk.search_term', 'pk.display_name')}
         AND COALESCE(kr.is_visible, TRUE) AND kr.merged_into_id IS NULL
       WHERE pl.ark_id = ark.id
         AND EXISTS (
           SELECT 1 FROM regexp_split_to_table(lower(pl.name), '[^а-яёa-z]+') w
            WHERE length(w) >= 5 AND w NOT IN (${PLACE_GENERIC_WORDS_SQL})
         )
         AND NOT EXISTS (
           SELECT 1 FROM regexp_split_to_table(lower(pl.name), '[^а-яёa-z]+') w
            WHERE length(w) >= 5 AND w NOT IN (${PLACE_GENERIC_WORDS_SQL})
              AND lower(kr.title) NOT LIKE '%' || left(w, GREATEST(5, length(w) - 2)) || '%'
         )
    )
`,
  },
  {
    key: 'route_title_in_place',
    what: 'название маршрута парка целиком стоит в имени места',
    sql: `
    -- 5. Имя маршрута парка целиком стоит в имени места (#2980): маршрут
    --    «Пещеры вулкана Горелый», место «Лавовые пещеры вулкана Горелый».
    --    Путь 4 судит в обратную сторону и спотыкается о лишнее слово места
    --    («лавовые»). Значимых слов в имени маршрута не меньше двух: одно
    --    («Курильское озеро» → «курильское») назвало бы и Курильские острова.
    EXISTS (
      SELECT 1
        FROM places pl
        JOIN kamchatka_routes kr
          ON ${routeInParkSql('kr.park_name', 'pk.search_term', 'pk.display_name')}
         AND COALESCE(kr.is_visible, TRUE) AND kr.merged_into_id IS NULL
       WHERE pl.ark_id = ark.id
         AND (
           SELECT COUNT(*) FROM regexp_split_to_table(lower(kr.title), '[^а-яёa-z]+') w
            WHERE length(w) >= 5 AND w NOT IN (${PLACE_GENERIC_WORDS_SQL})
         ) >= 2
         AND NOT EXISTS (
           SELECT 1 FROM regexp_split_to_table(lower(kr.title), '[^а-яёa-z]+') w
            WHERE length(w) >= 5 AND w NOT IN (${PLACE_GENERIC_WORDS_SQL})
              AND lower(pl.name) NOT LIKE '%' || left(w, GREATEST(5, length(w) - 2)) || '%'
         )
    )
`,
  },
  {
    key: 'contour',
    what: 'точка места внутри контура парка (place_park_links)',
    sql: `
    -- 6. Точка места внутри контура парка (миграция 1407): связь пишет
    --    миграция парка по проверке «точка в контуре», а не по имени.
    EXISTS (
      SELECT 1
        FROM places pl
        JOIN place_park_links ppl ON ppl.place_id = pl.id::text AND ppl.park_slug = pk.slug
       WHERE pl.ark_id = ark.id
    )
`,
  },
  {
    key: 'route_through_contour_place',
    what: 'маршрут идёт через место внутри контура парка',
    sql: `
    -- 7. Маршрут идёт через такое место (связь не «рядом»): закрытый
    --    парк закрывает и путь, который в него заходит. У маршрутов на
    --    Корякскую сопку парк не записан — без этого пути карточка
    --    маршрута и день плана молчали бы при красной сопке.
    EXISTS (
      SELECT 1
        FROM kamchatka_routes kr
        JOIN route_waypoints rw ON rw.route_id = kr.id
        JOIN places pl ON pl.id = rw.place_id
        JOIN place_park_links ppl ON ppl.place_id = pl.id::text AND ppl.park_slug = pk.slug
       WHERE COALESCE(kr.ark_id, kr.id) = ark.id
         AND COALESCE(to_jsonb(rw)->>'link_kind', 'unknown') <> 'nearby'
    )
`,
  },
];

/** «Место или маршрут в парке `pk`» — любой из путей. */
export const PARK_MEMBERSHIP_SQL = PARK_PATHS.map((p) => `(${p.sql})`).join('\n         OR ');

/**
 * Проверено: точка места вне контура парка `pk` (миграция 1499, #3487,
 * решение владельца 22.11 «вариант 1»). Запись сильнее путей по имени и
 * через маршрут: Озеро Плоское под Петропавловском было красным из-за
 * закрытия Ключевского парка по совпадению корня «плоск».
 *
 * Действует, пока точка места та же, что проверена: поправленная координата
 * возвращает место под обычные пути, а не прячет настоящее закрытие. Связь
 * «внутри контура» того же парка (place_park_links) сильнее записи «вне».
 * Маршрута запись не касается: у строки маршрута нет записи места.
 */
export const PARK_OUTSIDE_SQL = `
    EXISTS (
      SELECT 1
        FROM places pl
        JOIN place_park_outside ppo ON ppo.place_id = pl.id::text AND ppo.park_slug = pk.slug
       WHERE pl.ark_id = ark.id
         AND pl.lat = ppo.checked_lat
         AND pl.lng = ppo.checked_lng
         AND NOT EXISTS (
           SELECT 1 FROM place_park_links ppl
            WHERE ppl.place_id = pl.id::text AND ppl.park_slug = pk.slug
         )
    )
`;

/** Правило «в парке» целиком: любой из путей, если точка не проверена вне контура. */
export const PARK_SCOPE_SQL = `(${PARK_MEMBERSHIP_SQL})
         AND NOT ${PARK_OUTSIDE_SQL}`;

/**
 * Место той же территории, что и место, названное открытым маршрутом (#4566).
 *
 * Привязка открытий записана до этого правила и один раз: открытие маршрута
 * из ленты с непустыми местами проход больше не перечитывает, а связь
 * утверждённого маршрута с местами переписывается раз в сутки. Поэтому
 * правило «место в парке» само читает закрытый список территорий
 * (SAME_TERRITORY_PLACES, lib/safety/park-route-places.ts): если среди
 * записанных мест открытия есть одна запись территории Авачинского перевала,
 * остальные её записи («Видовка на горе Верблюд») этим открытием тоже не
 * накрыты. Все прочие условия открытия (свежесть, «часть маршрутов»,
 * отклонение администратором, парк маршрута) остаются теми же.
 */
const territoryNameSql = (nameExpr: string) => `lower(replace(btrim(${nameExpr}), 'ё', 'е'))`;
const sqlLiteral = (v: string) => `'${v.toLowerCase().replace(/ё/g, 'е').replace(/'/g, "''")}'`;
const TERRITORY_VALUES_SQL = SAME_TERRITORY_PLACES
  .flatMap((group, i) => group.map((name) => `(${i}, ${sqlLiteral(name)})`))
  .join(', ');

const territoryPlaceSql = (placeArk: string, openedArks: string) => `EXISTS (
      SELECT 1
        FROM places tp
        JOIN places tm ON tm.ark_id = ANY(${openedArks})
        JOIN (VALUES ${TERRITORY_VALUES_SQL}) tg(grp, place_name) ON tg.place_name = ${territoryNameSql('tp.name')}
        JOIN (VALUES ${TERRITORY_VALUES_SQL}) tgm(grp, place_name) ON tgm.place_name = ${territoryNameSql('tm.name')}
       WHERE tp.ark_id = ${placeArk}
         AND tgm.grp = tg.grp
    )`;

/**
 * Место открытого маршрута (слово владельца 10.12 «1», #4266). Парк открыл
 * маршрут «На Авачинский перевал и экструзию Верблюд: зимний на колёсной
 * технике», а перевал и Верблюд оставались жёлтыми «тропы парка закрыты на
 * межсезонье» по сводке трёхнедельной давности.
 *
 * Закрытие парка не накрывает место, которое названо в имени маршрута,
 * открытого ПОЗЖЕ этого закрытия (`affected_locations` строки открытия —
 * `ark_id` мест, park-route-opening.ts). Условия:
 *  - закрытие — из ленты (`external_id` формы классификатора) или «статус
 *    парка не известен», выведенный из ленты. Ручную запись администратора
 *    сводка ленты не снимает;
 *  - открытие опубликовано позже закрытия (по последней публикации у обоих):
 *    новая сводка о закрытии сильнее старой об открытии;
 *  - открытие не отклонено администратором (`ended_by IS NULL`).
 * Остальные места парка и маршруты открытие одного маршрута не трогает.
 */
// COALESCE — не стиль (Bugbot #4268): у закрытия без external_id сравнение с
// шаблоном даёт NULL, `NOT (NULL AND TRUE)` — тоже NULL, и такое закрытие
// переставало накрывать место вовсе. Нет id — не из ленты, накрывает.
const PARK_ROUTE_OPENED_SQL = `
    (ea.alert_type = '${PARK_STATUS_UNKNOWN_TYPE}' OR COALESCE(ea.external_id ~ '${FEED_ID_PATTERN}', FALSE))
    AND EXISTS (
      SELECT 1
        FROM external_alerts ro
       WHERE ro.alert_type = '${PARK_ROUTE_OPENING_TYPE}'
         AND ro.ended_by IS NULL
         AND (
           ark.id = ANY(ro.affected_locations)
           OR ${territoryPlaceSql('ark.id', 'ro.affected_locations')}
         )
         AND COALESCE(ro.last_published_at, ro.created_at) > COALESCE(ea.last_published_at, ea.created_at)
    )
`;

/**
 * Место открытого маршрута по странице парка (#4566, слово владельца 25.12
 * «значит должен читать»). Страницу парка «Туристические маршруты» Ведар
 * читает раз в сутки: у варианта маршрута записан статус «открыт / закрыт»
 * (park_approved_routes, 1469). 24.12 парк открыл зимний маршрут «Озеро
 * Галямаки», страница это сказала, а место и маршрут стояли жёлтыми «статус
 * парка не известен».
 *
 * Строка парка не накрывает место, названное открытым утверждённым маршрутом
 * (`place_ark_ids`, lib/parks/approved-route-places.ts), и наш маршрут,
 * сверенный с ним (park_approved_route_links). Условия:
 *  - статус варианта — «открыт», прочитан не раньше PARK_STATUS_FRESH_HOURS
 *    назад. Чтение сломалось — статус стареет, и место снова накрыто;
 *  - строка парка — «статус парка не известен» либо закрытие из ленты,
 *    вместе с которым та же сводка говорит об открытии в ПАРКЕ ЭТОГО
 *    МАРШРУТА («Открыта часть маршрутов … «Налычево»» и «Закрыты …
 *    «Налычево»» одним постом 24.12). Сводка сама сказала, что часть
 *    маршрутов открыта; какая — говорит страница парка. Закрытие двух парков
 *    одной строкой при открытии в одном из них второй парк не открывает
 *    (ревью безопасности #4570). Отклонённую администратором сводку об
 *    открытии правило не читает;
 *  - закрытие из ленты без такой сводки (циклон, медведи, пожар) страница
 *    парка не снимает: у статуса на странице нет времени, и что он новее
 *    закрытия, сказать нечем. Ручную запись администратора — тоже.
 * Остальные места парка открытый маршрут не трогает. Место должно лежать в
 * парке самого маршрута: тёзку из другого парка той же строки открытый
 * маршрут не освобождает (Bugbot #4570).
 */
const PARK_PAGE_OPEN_SQL = `
    EXISTS (
      SELECT 1
        FROM park_approved_routes par
       WHERE par.park_slug = ANY(ea.affected_parks)
         AND par.status = 'open'
         AND EXISTS (
           SELECT 1
             FROM parks pk
            WHERE pk.slug = par.park_slug
              AND (
                ${PARK_SCOPE_SQL}
              )
         )
         AND par.status_read_at > NOW() - make_interval(hours => ${PARK_STATUS_FRESH_HOURS})
         AND (
           ea.alert_type = '${PARK_STATUS_UNKNOWN_TYPE}'
           OR (
             COALESCE(ea.external_id ~ '${FEED_ID_PATTERN}', FALSE)
             AND EXISTS (
               SELECT 1
                 FROM external_alerts po
                WHERE po.alert_type = 'park_reopening'
                  AND po.ended_by IS NULL
                  AND par.park_slug = ANY(po.affected_parks)
                  AND COALESCE(po.last_published_at, po.created_at) >= COALESCE(ea.last_published_at, ea.created_at)
             )
           )
         )
         AND (
           ark.id = ANY(par.place_ark_ids)
           OR ${territoryPlaceSql('ark.id', 'par.place_ark_ids')}
           OR EXISTS (
             SELECT 1
               FROM park_approved_route_links parl
               JOIN kamchatka_routes parr ON parr.id = parl.route_id
              WHERE parl.approved_route_id = par.id
                AND COALESCE(parr.ark_id, parr.id) = ark.id
           )
         )
    )
`;

export const PARK_SCOPED_SQL = `
  ea.alert_type IN ('park_closure', '${PARK_STATUS_UNKNOWN_TYPE}')
  AND ea.affected_parks IS NOT NULL
  AND EXISTS (
    SELECT 1
      FROM parks pk
     WHERE pk.slug = ANY(ea.affected_parks)
       AND (
         ${PARK_SCOPE_SQL}
       )
  )
  AND NOT (${PARK_ROUTE_OPENED_SQL})
  AND NOT (${PARK_PAGE_OPEN_SQL})
`;

/**
 * Землетрясение накрывает место, где ТРЯХНЁТ, а не всю зону (03.10, #2195).
 *
 * Карточка Никольской сопки в Петропавловске: «Сегодня сюда — нет» из-за ML
 * 6.2 в океане за 182 км — по зоне «avachinsky», в которую попадает всё в 250
 * км от туристических районов. Теперь, когда у события есть координата и
 * магнитуда, место накрывается только при расчётном сотрясении не ниже
 * SEISMIC_PLACE_MIN_INTENSITY (lib/services/safety/shaking.ts): сила тряски
 * растёт с магнитудой сама, придуманного радиуса здесь нет.
 *
 * Без координаты или магнитуды землетрясение судится зоной, как раньше:
 * «не смогли измерить» не равно «далеко» (§4.0).
 *
 * С 28.11 (#3904, слово владельца «оно страшно в моменте»): сила сотрясения
 * считается по расстоянию до ОЧАГА, когда глубина известна (ea.depth_km,
 * миграция 1517), и толчок красит места только в окне от времени очага
 * (quakePlaceWindowHoursSql: 3 / 6 / 12 ч по магнитуде; с 01.12 эпицентр на
 * суше без тревоги цунами — 3 ч при любой магнитуде). Окно стоит в ветке
 * силы сотрясения, а не здесь: толчок с координатой, вышедший за окно,
 * по-прежнему не падает в зональную ветку и не красит никого.
 */
export const QUAKE_SCOPED_SQL = `
  ea.alert_type = 'earthquake'
  AND ea.lat IS NOT NULL AND ea.lng IS NOT NULL AND ea.magnitude IS NOT NULL
  AND ark.lat IS NOT NULL AND ark.lng IS NOT NULL
`;

/**
 * Радиус по роду события, км.
 *
 * Пожар — 50: шире 10-километрового кластера FIRMS, уже зоны (инженерная
 * оценка #861, не замер).
 *
 * Дорожное ограничение — 30: решение владельца 15.09 («30 км от вилючинского
 * вулкана достаточно») после карточки «Раздолья», где предупреждение о
 * Вилючинском перевале висело за шестьдесят километров. Число хранится в
 * `ROAD_ALERT_RADIUS_KM` и подставляется отсюда, чтобы у радиуса не завелось
 * второго значения в SQL.
 */
export const ALERT_MATCH_SQL = `
  (
    ${GEO_SCOPED_SQL}
    AND ${distanceKmSql('ark.lat', 'ark.lng', 'ea.lat', 'ea.lng')} <= CASE ea.alert_type
                WHEN 'road_closure' THEN ${ROAD_ALERT_RADIUS_KM}
                ELSE 50
              END
  )
  OR (
    ${QUAKE_SCOPED_SQL}
    AND ${shakingIntensitySql('ea.magnitude', distanceKmSql('ark.lat', 'ark.lng', 'ea.lat', 'ea.lng'), 'ea.depth_km')} >= ${SEISMIC_PLACE_MIN_INTENSITY}
    -- Окно окраски от времени очага (28.11, #3904): запись живёт до
    -- expires_at в ленте, места после окна не красятся.
    -- Эпицентр на суше и тревоги цунами нет — три часа при любой магнитуде
    -- (слово владельца 01.12, lib/safety/quake-onshore.ts).
    AND ea.created_at > ${UTC_WALL_NOW_SQL} - ${quakePlaceWindowHoursSql('ea.magnitude', onshoreWithoutTsunamiSql('ea.lat', 'ea.lng'))}
  )
  OR (
    ${VOLCANO_SCOPED_SQL}
  )
  OR (
    ${PARK_SCOPED_SQL}
  )
  OR (
    NOT (${GEO_SCOPED_SQL})
    -- Рода из PLACE_SCOPED_TYPES в зональную ветку НЕ падают: у них место
    -- известно точно, а если привязать не удалось — они не красят никого
    -- (решение владельца 27.09, см. шапку PLACE_SCOPED_SQL). До этого
    -- неприбитый дорожный алерт шумел на всю зону.
    AND NOT (${PLACE_SCOPED_SQL})
    -- Землетрясение с координатой и магнитудой судится силой сотрясения
    -- выше (QUAKE_SCOPED_SQL), в зональную ветку не падает (#2195).
    AND NOT (${QUAKE_SCOPED_SQL})
    -- Землетрясение без координаты (пост КБГС) красит зону только в том же
    -- окне от времени записи, что и толчок с точкой (28.11, #3904): иначе
    -- зона стояла жёлтой весь срок записи, 24-48 ч. Только 'earthquake':
    -- цунами, погода, паводок, сейсмосводка окна не получают; IS DISTINCT
    -- FROM — чтобы NULL рода не считался землетрясением.
    AND (ea.alert_type IS DISTINCT FROM 'earthquake'
         OR ea.created_at > ${UTC_WALL_NOW_SQL} - ${quakePlaceWindowHoursSql('ea.magnitude')})
    -- Пустые/NULL зоны совпадают НИ С КЕМ (17.09). Раньше здесь стояло
    -- «IS NULL OR = '{}' OR …» — пустота читалась как «весь край», и любое
    -- предупреждение, у которого зона не распозналась, красило каждое место
    -- (паводок в Соболевском округе → красный на сопках в центре города).
    -- Та же ошибка сводила на нет лечение USGS в seismic-zones.ts: далёкое
    -- землетрясение сохранялось с [] и по этому предикату красило всех.
    -- «Не установлено» ≠ «везде» (§4.0). Событие с пустыми зонами остаётся в
    -- общекраевой ленте (/safety, safety_status); явно общекраевые тексты
    -- получают все четыре зоны в mchs_zones по слову источника.
    -- Зеркальный предикат — lib/routes/collect-signals.ts; сторож
    -- tests/unit/alert-zone-unknown.test.ts держит их вместе.
    AND (
      ark.zone = ANY(ea.affected_zones)
      -- «Юг Камчатки до Петропавловска» — широтой места, а не зоной
      -- (решение владельца 04.10, lib/safety/krai-south.ts). Без широты не
      -- накрывает: «не измерили» ≠ «южнее».
      OR ('${KRAI_SOUTH_ZONE}' = ANY(ea.affected_zones)
          AND ark.lat IS NOT NULL AND ark.lat::float8 <= ${KRAI_SOUTH_MAX_LAT}
          -- Парамушир и Шумшу южнее этой широты, но это Сахалинская
          -- область: «юг края» о них не говорит (16.10, lib/safety/kuril-north.ts).
          AND NOT ${KURIL_NORTH_BOX_SQL})
      -- Дальние округа — Корякский округ и Командоры — тоже по координатам
      -- места (решение владельца 09.10, #2293, lib/safety/krai-far.ts).
      OR ${KRAI_FAR_MATCH_SQL}
    )
    -- Морская тревога не висит на горных местах (решение владельца 09.10,
    -- #2293, lib/safety/marine-alert.ts): волнение моря у Усть-Камчатского
    -- округа доходило зоной до Ключевской и Шивелуча. Морская тревога —
    -- погодная, поэтому в другие ветки не попадает, и ограничения здесь
    -- достаточно. С 26.11 (слово владельца «2в», #3859) — и внутренние места:
    -- озёра, горячие источники, смотровые, исторические места. С 30.11
    -- (#3932, lib/safety/marine-inland.ts) — и парки и маршруты, далёкие от
    -- моря по координатам: у них тип о береге не говорит. Маршрут получает
    -- тип 'route' в collect-signals, только если весь он далеко от моря.
    AND NOT (${MARINE_ALERT_SQL} AND (${MARINE_EXEMPT_PLACE_SQL} OR ${MARINE_INLAND_EXEMPT_SQL}))
  )
`;

export { TOURIST_BAN_SQL };

/**
 * Алерт пришёл к месту ТОЛЬКО по зоне края — не по координате, не по силе
 * сотрясения, не по вулкану или парку (решение владельца 03.10, вариант 2,
 * #2195). Тот же предикат, что открывает зональную ветку ALERT_MATCH_SQL,
 * без самого совпадения зоны: ветки взаимоисключающие по типу, и совпавший
 * алерт с этим признаком мог прийти только через зону.
 *
 * Зачем: экстренное предупреждение МЧС о дожде по зоне красило КРАСНЫМ все
 * горы этой зоны разом — владелец 03.10 на Горе Замок: «статус опасности не
 * снят». Когда красное всё, настоящий красный (Шивелуч под оранжевым KVERT)
 * не выделяется. Зональный алерт уровня 2 теперь даёт жёлтый, уровня 3
 * (цунами) — по-прежнему красный. Текст алерта в карточке остаётся.
 */
export const ALERT_ZONAL_ONLY_SQL = `(
  NOT (${GEO_SCOPED_SQL})
  AND NOT (${PLACE_SCOPED_SQL})
  AND NOT (${QUAKE_SCOPED_SQL})
)`;


