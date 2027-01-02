/**
 * Посадочные страницы Сыщика (20.11.2026): 17 новых адресов и 4 апгрейда;
 * вторая партия (21.11.2026, lib/landings/texts-batch2.ts) — ещё 10 новых;
 * третья (21.11.2026, lib/landings/texts-batch3.ts) — 9 новых и 3 апгрейда
 * (/places/kurilskoe-ozero, /places/vulkan-mutnovskij,
 * /voshozhdenie-na-avachinskij-vulkan); четвёртая (21.11.2026,
 * lib/landings/texts-batch4.ts) — 12 новых.
 *
 * существующих (/plans/kamchatka-v-iyune, /plans/kamchatka-v-sentyabre,
 * /dolina-gejzerov-ekskursiya, /places/paratunskaya-zona-otdyha).
 *
 * Текст — lib/landings/texts.ts (собран из markdown). Здесь — то, что не текст:
 * какие туры из базы показывает блок страницы, перелинковка месяцев и защита
 * от каннибализации. Туров, цен и дат в этом файле нет: их читает
 * lib/landings/tours.ts на запросе.
 */
import type { LandingTopic } from '@/lib/seo/query-landings';
import { LANDING_TEXTS, type LandingText } from '@/lib/landings/texts';
import { LANDING_TEXTS_BATCH2 } from '@/lib/landings/texts-batch2';
import { LANDING_TEXTS_BATCH3 } from '@/lib/landings/texts-batch3';
import { LANDING_TEXTS_BATCH4 } from '@/lib/landings/texts-batch4';
import { LANDING_TEXTS_HUBS } from '@/lib/landings/texts-hubs';
import { LANDING_TEXTS_BATCH5 } from '@/lib/landings/texts-batch5';
export { LANDINGS_WITH_VOLCANO_HEIGHTS } from '@/lib/facts/kamchatka';

/** Какие туры показывает блок страницы. */
export type LandingTourSpec =
  /** Туры, у которых выезд возможен в этом месяце (1–12): сезон или открытая дата. */
  | { kind: 'month'; month: number }
  /** Тема посадочных lib/seo/query-landings (тот же отбор, что у /tury-*). */
  | { kind: 'topic'; topic: LandingTopic }
  /** Слово в названии или месте назначения тура. */
  | { kind: 'text'; pattern: RegExp }
  /** Лёгкие туры до суток: сложность «easy» и длительность из карточки тура. */
  | { kind: 'easy' }
  /** Все туры витрины (порядок — правило 1в). */
  | { kind: 'all' }
  /** Блока туров у страницы нет: в тексте его не было. */
  | { kind: 'none' }
  /** Зимние туры: снегоходные или сезон оператора целиком в ноябре–апреле (новые страницы 14.12). */
  | { kind: 'winter' };

export const MONTH_SLUGS = [
  'kamchatka-v-yanvare', 'kamchatka-v-fevrale', 'kamchatka-v-marte', 'kamchatka-v-aprele',
  'kamchatka-v-mae', 'kamchatka-v-iyune', 'kamchatka-v-iyule', 'kamchatka-v-avguste',
  'kamchatka-v-sentyabre', 'kamchatka-v-oktyabre', 'kamchatka-v-noyabre', 'kamchatka-v-dekabre',
] as const;

export const MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

/** Хаб месячных страниц. */
export const MONTHS_HUB = { href: '/kogda-ehat-na-kamchatku', label: 'Когда ехать на Камчатку' };

/** Горячие источники — где на Камчатке и купаются. Общий отбор со статьёй `goryachie-istochniki`. */
export const HOT_SPRINGS = /(термал|горяч[а-яё]*\s+(минеральн[а-яё]*\s+)?источник|дачн[а-яё]*\s+источник|зеленовск)/i;

const TOUR_SPECS: Record<string, LandingTourSpec> = {
  ...Object.fromEntries(MONTH_SLUGS.map((s, i) => [s, { kind: 'month', month: i + 1 } as LandingTourSpec])),
  'medvedi-kamchatki': { kind: 'topic', topic: 'bears' },
  'dolina-gejzerov-kak-popast': { kind: 'topic', topic: 'geysers' },
  'paratunka': { kind: 'text', pattern: /паратунк/i },
  'morskie-progulki-kamchatka': { kind: 'text', pattern: /(^|[^а-яё])(морск[а-яё]*\s+прогулк|катер|бухт[а-яё]*\s+русск|три\s+брата|старичков|кит(ы|ов|ам)?(?![а-яё])|косатк)/i },
  // Признака «семейный» у тура в базе нет: блок — лёгкие туры до суток по полям
  // difficulty и duration_hours, и подпись так и говорит.
  'kamchatka-s-detmi': { kind: 'easy' },
  'chto-posmotret-na-kamchatke': { kind: 'all' },
  'petropavlovsk-za-den': { kind: 'text', pattern: /(петропавловск|морск[а-яё]*\s+прогулк|три\s+брата|авачинск[а-яё]*\s+(бух|губ)|халактыр)/i },
  'kak-dobratsya-na-kamchatku': { kind: 'none' },
  'kamchatka-samostoyatelno': { kind: 'none' },
  // Вторая партия (21.11): отбор по словам в названии и месте тура.
  // Сувениры и кухня: рыболовный тур сюда не по теме (#4981, 01.01.2027), других нет.
  'chto-privezti-s-kamchatki': { kind: 'none' },
  'kamchatskaya-kukhnya-gde-poest': { kind: 'none' },
  // Только признаки катания в названии или месте тура. Общее «зимн» ловило
  // зимнюю рыбалку и «зимний маршрут». «лыж» — с границы слова.
  'gornolyzhnye-bazy-kamchatki': { kind: 'text', pattern: /(^|[^а-яё])(горнолыж|сноуборд|фрирайд|лыж)/i },
  'heli-ski-kamchatka': { kind: 'text', pattern: /(хели|heli)/i },
  'novyj-god-na-kamchatke': { kind: 'text', pattern: /(новогод|нов(ый|ого|ом)\s+год)/i },
  'putevka-na-rybalku-gosuslugi41': { kind: 'topic', topic: 'fishing' },
  'propusk-ustoj-m-vilyuchinskij-pereval': { kind: 'text', pattern: /вилючинск/i },
  'tolbachik-samostoyatelno': { kind: 'topic', topic: 'tolbachik' },
  'nepogoda-otmenili-vertolet': { kind: 'topic', topic: 'helicopter' },
  'stoit-li-ekhat-na-kamchatku': { kind: 'all' },
  // Третья партия (21.11).
  'skolko-dnej-nuzhno-na-kamchatku': { kind: 'text', pattern: /(курильск|командор)/i },
  'pogoda-na-kamchatke-po-mesyacam': { kind: 'all' },
  'chto-vzyat-s-soboj-na-kamchatku': { kind: 'all' },
  'svyaz-i-internet-na-kamchatke': { kind: 'none' },
  'komandorskie-ostrova-kak-popast': { kind: 'text', pattern: /командор/i },
  'kurilskoe-ozero-kak-dobratsya': { kind: 'topic', topic: 'kurile' },
  'mozhno-li-kupatsya-na-kamchatke': { kind: 'text', pattern: HOT_SPRINGS },
  'splav-na-kamchatke': { kind: 'text', pattern: /сплав/i },
  'voshozhdenie-na-avachinskij-vulkan': { kind: 'topic', topic: 'avacha' },
  // Маршрут на Мутновский закрыт (lib/routes/closures): блок — облёты и туры
  // к Горелому и Дачным источникам, как и написано в тексте.
  'vulkan-mutnovskij-zakryt': { kind: 'text', pattern: /(горел|дачн|облёт|облет)/i },
  'vulkany-kamchatki-yunesko': { kind: 'topic', topic: 'volcano' },
  'raznica-vo-vremeni-kamchatka-moskva': { kind: 'none' },
  // Хабы (21.11). У /kogda-ehat-na-kamchatku на месте блока — живой раздел
  // «По месяцам»; у /catalog и /rybalka-na-kamchatke-tury блок — сама витрина.
  'kogda-ehat-na-kamchatku': { kind: 'none' },
  'kakie-tury-vybrat-na-kamchatke': { kind: 'none' },
  'rybalka-na-kamchatke-gde-i-kogda-lovit': { kind: 'none' },
  'voshozhdeniya-na-vulkany-kamchatki': { kind: 'topic', topic: 'volcano' },
  // Четвёртая партия (21.11): отбор по словам в названии и месте тура.
  // Поездка на Халактырский пляж — не серфинг, выезд на перевал — не водопад:
  // блок появится, когда в каталоге будет тур по теме (#4981).
  'serfing-na-kamchatke': { kind: 'text', pattern: /серф/i },
  'sobachi-upryazhki-kamchatka': { kind: 'text', pattern: /(упряжк|ездов[а-яё]*\s+соба|каюр)/i },
  'gonka-beringiya': { kind: 'text', pattern: /(упряжк|ездов[а-яё]*\s+соба|каюр|берингия)/i },
  'nalychevo-kak-dobratsya': { kind: 'text', pattern: /налыч/i },
  'voshozhdenie-na-vulkan-gorelyj': { kind: 'text', pattern: /горел/i },
  // Восхождение на Ключевской минтуризм не рекомендует (сводка 19.11): блока
  // туров нет, статус — в тексте и на плашке lib/routes/closures.
  'klyuchevskaya-sopka-izverzhenie': { kind: 'none' },
  'vachkazhets-kak-dobratsya': { kind: 'text', pattern: /вачкаж/i },
  'malkinskie-istochniki-kak-dobratsya': { kind: 'text', pattern: /малкин/i },
  'zelenovskie-ozerki': { kind: 'text', pattern: /зеленовск/i },
  'avachinskij-pereval-i-verblyud': { kind: 'text', pattern: /(авачинск[а-яё]*\s+перевал|верблюд)/i },
  'vilyuchinskij-vodopad': { kind: 'text', pattern: /вилючинск[а-яё]*\s+водопад/i },
  // Жилья в базе нет — витрины «лучший отель» не делаем.
  'gde-ostanovitsya-na-kamchatke': { kind: 'none' },
  // Новые страницы 14.12 (план Сыщика).
  // Сияние не входит ни в один тур каталога (#4981).
  'severnoe-siyanie-na-kamchatke': { kind: 'none' },
  'kamchatka-za-3-dnya-zimoy': { kind: 'topic', topic: 'snowmobile' },
};

export interface Landing extends LandingText {
  tours: LandingTourSpec;
}

export const LANDINGS: readonly Landing[] = [
  // Хаб «Как добраться» (21.11) заменяет текст первой партии под тем же адресом.
  ...LANDING_TEXTS.filter((t) => !LANDING_TEXTS_HUBS.some((h) => h.slug === t.slug)),
  ...LANDING_TEXTS_BATCH2, ...LANDING_TEXTS_BATCH3, ...LANDING_TEXTS_BATCH4, ...LANDING_TEXTS_HUBS, ...LANDING_TEXTS_BATCH5,
].map((t) => ({ ...t, tours: TOUR_SPECS[t.slug] ?? { kind: 'none' } }));

export function landingBySlug(slug: string): Landing {
  const l = LANDINGS.find((x) => x.slug === slug);
  if (!l) throw new Error(`нет посадочной ${slug}`);
  return l;
}

export function landingByPath(path: string): Landing | null {
  return LANDINGS.find((x) => x.path === path) ?? null;
}

/** Новые адреса (их страницы — app/<slug>/page.tsx и sitemap). */
export const NEW_LANDINGS: readonly Landing[] = LANDINGS.filter((l) => l.type === 'new');

/** Месяцы по порядку: адрес и подпись — для перелинковки и хаба. */
export function monthLinks(): Array<{ month: number; href: string; label: string }> {
  return MONTH_SLUGS.map((s, i) => ({ month: i + 1, href: landingBySlug(s).path, label: MONTH_NAMES[i] }));
}

export function isMonthLanding(l: Landing): boolean {
  return (MONTH_SLUGS as readonly string[]).includes(l.slug);
}

/**
 * Каннибализация (Сыщик, 20.11): старые страницы ведут на посадочную.
 * `canonical` — адрес, который страница объявляет каноническим вместо себя;
 * `link` — видимая ссылка «Подробнее» на посадочную.
 */
export const LANDING_CANONICAL: Readonly<Record<string, string>> = {
  // Сыщик 21.11: статья отвечает на тот же запрос, что хаб «Когда ехать», и
  // сама ссылается на него как на источник — каноническим объявлен хаб.
  '/articles/kogda-luchshe-ehat-na-kamchatku': '/kogda-ehat-na-kamchatku',
  '/routes/medvedi-kamchatki': '/medvedi-kamchatki',
};

export const LANDING_CROSS_LINKS: Readonly<Record<string, { href: string; label: string }>> = {
  '/routes/medvedi-kamchatki': { href: '/medvedi-kamchatki', label: 'Где посмотреть медведей на Камчатке' },
  '/places/dolina-gejzerov': { href: '/dolina-gejzerov-ekskursiya', label: 'Как попасть в Долину гейзеров: экскурсии и туры' },
  '/articles/dolina-gejzerov': { href: '/dolina-gejzerov-ekskursiya', label: 'Как попасть в Долину гейзеров: экскурсии и туры' },
  '/routes/paratunka': { href: '/places/paratunskaya-zona-otdyha', label: 'Паратунка: термальные источники, бассейны, как добраться' },
  // Вторая партия (21.11).
  '/articles/zima': { href: '/novyj-god-na-kamchatke', label: 'Новый год на Камчатке 2026/27: туры, даты и праздники' },
  '/hub/fishing': { href: '/putevka-na-rybalku-gosuslugi41', label: 'Путёвка на рыбалку через Госуслуги41: как оформить и закрыть' },
  '/places/vilyuchinskij-pereval': { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Пропуск «Устой-М» на Вилючинский перевал: официальный порядок' },
  '/routes/vilyuchinskij-pereval-marshrut': { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Пропуск «Устой-М» на Вилючинский перевал: официальный порядок' },
  '/park/vilyuchinsky': { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Пропуск «Устой-М» на Вилючинский перевал: официальный порядок' },
  '/places/vulkan-vilyuchinskij': { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Как получить пропуск «Устой-М» на Вилючинский перевал' },
  '/routes/vulkan-vilyuchinskij-marshrut': { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Пропуск «Устой-М» на Вилючинский перевал: бланки и окна проезда' },
  '/catalog/tours/lagexp-k-gamulam-na-vilyuchinskij-pereval': { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Пропуск «Устой-М» на Вилючинский перевал: как оформить' },
  '/places/vulkan-mutnovskij': { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Как получить пропуск «Устой-М» на Вилючинский перевал' },
  '/places/dachnye-goryachie-istochniki': { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Пропуск «Устой-М» на Вилючинский перевал: порядок проезда' },
  // Третья партия (21.11).
  '/park/komandorskiy': { href: '/komandorskie-ostrova-kak-popast', label: 'Командорские острова: как попасть и какие нужны разрешения' },
  '/catalog/tours/volcanoesland-kruiz-komandorskie-ostrova': { href: '/komandorskie-ostrova-kak-popast', label: 'Как добраться до Командорских островов: самолёт, теплоход, круиз и разрешения' },
  '/places/komandorskij-gosudarstvennyj-prirodnyj-biosfernyj-zapovednik': { href: '/komandorskie-ostrova-kak-popast', label: 'Как добраться до Командорских островов: самолёт, теплоход и разрешения' },
  '/places/arka-stellera-komandorskie-ostrova': { href: '/komandorskie-ostrova-kak-popast', label: 'Как добраться до Командорских островов: рейсы, теплоход и погранпропуск' },
  '/routes/ostrov-priklyuchenij-komandorskie-ostrova': { href: '/komandorskie-ostrova-kak-popast', label: 'Как попасть на Командорские острова: самолёт, теплоход и разрешения' },
  '/routes/buhta-komandora-o-beringa': { href: '/komandorskie-ostrova-kak-popast', label: 'Как попасть на Командорские острова: самолёт, теплоход и разрешения' },
  '/flights': { href: '/komandorskie-ostrova-kak-popast', label: 'Как добраться до Командорских островов: рейсы в Никольское, теплоход и разрешения' },
  '/routes/splav-po-reke-bystraya': { href: '/splav-na-kamchatke', label: 'Сплав на Камчатке: реки, сезон, рафтинг по Быстрой' },
  '/articles/vulkany-kamchatki': { href: '/vulkany-kamchatki-yunesko', label: 'Вулканы Камчатки — объект ЮНЕСКО: что входит и как посетить' },
  '/places/vulkan-avachinskij': { href: '/voshozhdenie-na-avachinskij-vulkan', label: 'Восхождение на Авачинский вулкан: высота, сложность, сезон' },
  '/places/kordon-avachinskij': { href: '/voshozhdenie-na-avachinskij-vulkan', label: 'Восхождение на Авачинский вулкан: как добраться, разрешения и туры' },
  '/routes/voshozhdenie-na-avachinskij-vulkan': { href: '/voshozhdenie-na-avachinskij-vulkan', label: 'Восхождение на Авачинский вулкан: гид, цены 2027, снаряжение и МЧС' },
  '/weather/avachinsky': { href: '/voshozhdenie-na-avachinskij-vulkan', label: 'Восхождение на Авачинский вулкан: маршрут 15 км туда и обратно, сезон, снаряжение и туры' },
  '/catalog/tours/zaporozhets-avacha-voskhozhdenie': { href: '/voshozhdenie-na-avachinskij-vulkan', label: 'Гид по восхождению на Авачинский вулкан: высота, дорога, снаряжение и МЧС' },
  '/routes/vulkan-mutnovskiy-874283be': { href: '/places/vulkan-mutnovskij', label: 'Вулкан Мутновский: открыт ли маршрут, высота, как доехать' },
  // Хабы (21.11).
  '/articles/kogda-luchshe-ehat-na-kamchatku': { href: '/kogda-ehat-na-kamchatku', label: 'Когда ехать на Камчатку: лучшее время по месяцам и целям' },
  '/places/vulkan-gorelyj': { href: '/voshozhdeniya-na-vulkany-kamchatki', label: 'Восхождения на вулканы Камчатки: какой выбрать и когда' },
  '/places/koryakskaya-sopka': { href: '/voshozhdeniya-na-vulkany-kamchatki', label: 'Восхождения на вулканы Камчатки: какой выбрать и когда' },
  '/places/vulkan-ploskij-tolbachik': { href: '/voshozhdeniya-na-vulkany-kamchatki', label: 'Восхождения на вулканы Камчатки: какой выбрать и когда' },
  '/places/vulkan-klyuchevskaya-sopka': { href: '/voshozhdeniya-na-vulkany-kamchatki', label: 'Восхождения на вулканы Камчатки: какой выбрать и когда' },
  // Четвёртая партия (21.11).
  '/park/nalychevo': { href: '/nalychevo-kak-dobratsya', label: 'Налычево: как добраться, источники и разрешения' },
  '/places/avachinskij-pereval': { href: '/avachinskij-pereval-i-verblyud', label: 'Авачинский перевал и Верблюд: как добраться' },
  '/places/ekstruziya-verblyud': { href: '/avachinskij-pereval-i-verblyud', label: 'Авачинский перевал и Верблюд: как добраться' },
  '/places/zelenovskie-ozerki': { href: '/zelenovskie-ozerki', label: 'Зеленовские озерки: как добраться и чем отличаются' },
  '/places/vachkazhets': { href: '/vachkazhets-kak-dobratsya', label: 'Вачкажец: как добраться и что посмотреть за день' },
  '/park/vachkazhets': { href: '/vachkazhets-kak-dobratsya', label: 'Вачкажец: как добраться и что посмотреть за день' },
  '/places/malkinskie-goryachie-istochniki': { href: '/malkinskie-istochniki-kak-dobratsya', label: 'Малкинские источники: как добраться и можно ли купаться' },
  '/routes/vilyuchinskij-vodopad': { href: '/vilyuchinskij-vodopad', label: 'Вилючинский водопад: как добраться и когда ехать' },
  '/places/halaktyrskij-plyazh': { href: '/serfing-na-kamchatke', label: 'Серфинг на Камчатке: Халактырский пляж и сезон' },
  // Каннибализация, срез 04.12 (Сыщик, GSC 4.11–1.12): одна главная страница на группу запросов.
  // Маршрут «Вулкан Камень» — к гиду по восхождениям (запрос «лучшие маршруты к вулканам»).
  '/routes/vulkan-kamen-marshrut': { href: '/voshozhdeniya-na-vulkany-kamchatki', label: 'Восхождения на вулканы Камчатки: какой выбрать и когда' },
  // Каньон Опасный: карточка места главная, маршрут и место ссылаются друг на друга.
  '/routes/visitkamchatka-kanyon-opasnyi': { href: '/places/kanon-opasnyj', label: 'Каньон Опасный: где находится, как добраться' },
  '/places/kanon-opasnyj': { href: '/routes/visitkamchatka-kanyon-opasnyi', label: 'Маршрут к каньону Опасный: 13,5 км' },
  // Козельский: место — на название вулкана, маршрут 3,3 км — на «подъём», подножье (80 км) отсылает к подъёму.
  '/places/kozelskij': { href: '/routes/vulkan-kozelskiy-a5161175', label: 'Подъём на Козельский вулкан: маршрут 3,3 км' },
  '/routes/vulkan-kozelskiy-a5161175': { href: '/places/kozelskij', label: 'Козельский вулкан: где находится и что рядом' },
  '/routes/visitkamchatka-kozel-volcano-summer': { href: '/routes/vulkan-kozelskiy-a5161175', label: 'Подъём на Козельский вулкан: маршрут 3,3 км' },
  // Озеро Икар, 07.12 (Сыщик; GSC 18.11–06.12, план ссылок мест с маршрутами).
  // Место — главная страница по запросу «озеро икар»; маршрут и смотровая
  // отсылают к месту. 7,7 км — миграция 1468 и карточка маршрута; «лёгкий» —
  // сложность на карточке места и маршрута (07.12). Статического «закрыт» нет.
  '/places/ozero-ikar': { href: '/routes/ozero-ikar-2', label: 'Маршрут к озеру Икар: 7,7 км, лёгкий' },
  '/routes/ozero-ikar-2': { href: '/places/ozero-ikar', label: 'Озеро Икар: где находится и что рядом' },
  '/places/vid-na-ozero-ikar': { href: '/places/ozero-ikar', label: 'Само озеро Икар: где находится и что рядом' },
  // Журнал 21.11: у посадочной «где остановиться» не было входа с хаба жилья.
  '/accommodations': { href: '/gde-ostanovitsya-na-kamchatke', label: 'Где остановиться на Камчатке: Петропавловск, Елизово или Паратунка' },
};

/** Тематические посадочные для блока «Гид по Камчатке»: реестр LANDINGS без
 *  месячных страниц (у месяцев своя перелинковка MonthsNav и хаб «Когда ехать»). */
export function guideLandings(): Landing[] {
  return LANDINGS.filter((l) => !isMonthLanding(l));
}

/**
 * Короткая навигация гида (ориентир 15–20 ссылок, зимой 22) для подвала
 * и блока вне <main>. Среза по числу карточек нет: в блок попадает весь
 * список. Полный реестр guideLandings() остаётся для «Читайте также»
 * и перелинковки. Порядок — частые запросы туриста: когда ехать, дорога,
 * самостоятельно, дети, Новый год, горнолыжные базы, что посмотреть,
 * вулканы, медведи, рыбалка, Паратунка. Месячные страницы сюда не входят.
 */
export const FEATURED_GUIDE_PATHS = [
  '/kogda-ehat-na-kamchatku',
  '/kak-dobratsya-na-kamchatku',
  '/kamchatka-samostoyatelno',
  '/kamchatka-s-detmi',
  '/novyj-god-na-kamchatke',
  '/gornolyzhnye-bazy-kamchatki',
  '/stoit-li-ekhat-na-kamchatku',
  '/skolko-dnej-nuzhno-na-kamchatku',
  '/chto-posmotret-na-kamchatke',
  '/chto-vzyat-s-soboj-na-kamchatku',
  '/gde-ostanovitsya-na-kamchatke',
  '/medvedi-kamchatki',
  '/voshozhdeniya-na-vulkany-kamchatki',
  '/dolina-gejzerov-ekskursiya',
  '/rybalka-na-kamchatke-tury',
  '/places/paratunskaya-zona-otdyha',
  '/morskie-progulki-kamchatka',
  '/pogoda-na-kamchatke-po-mesyacam',
  '/serfing-na-kamchatke',
  '/petropavlovsk-za-den',
  '/svyaz-i-internet-na-kamchatke',
  '/splav-na-kamchatke',
] as const;

export function featuredGuideLandings(): Landing[] {
  const byPath = new Map(guideLandings().map((l) => [l.path, l]));
  return FEATURED_GUIDE_PATHS.map((path) => byPath.get(path)).filter((l): l is Landing => l != null);
}

/** Зимние адреса шага 3. На /catalog компактный гид подвала в статическую
 *  HTML-оболочку попадает только первыми 15 пунктами (остальные — в
 *  отложенных слотах Next.js; на других страницах в оболочке все 22).
 *  Если путь уже стоит в тексте хаба каталога, в этом коротком списке
 *  его не дублируем — так «Паратунка» и «Морские прогулки» остаются
 *  в первой пятнадцати. Другие подвалы не затрагиваются. */
export const WINTER_LANDING_PATHS = [
  '/novyj-god-na-kamchatke',
  '/gornolyzhnye-bazy-kamchatki',
  '/kamchatka-v-yanvare',
  '/snegohodnye-tury-kamchatka',
] as const;

export function catalogCompactGuideOmitPaths(): string[] {
  const hub = landingBySlug('kakie-tury-vybrat-na-kamchatke');
  const text = `${hub.before}\n${hub.after}`;
  return WINTER_LANDING_PATHS.filter((path) => text.includes(`](${path})`));
}

/**
 * Короткая подпись ссылки: часть H1 (или title) до двоеточия, без новых формулировок.
 * Начало title, которое лишь обрывает H1 («Разница во времени» от «… между
 * Камчаткой и Москвой»), подписью не берётся: H1 говорит больше (ревью #4656).
 */
export function guideAnchor(l: Landing): string {
  const beforeColon = (s: string): string | null => {
    const i = s.indexOf(':');
    return i === -1 ? null : s.slice(0, i).trim();
  };
  const h1 = l.h1.trim();
  const fromTitle = beforeColon(l.title);
  return beforeColon(l.h1) ?? (fromTitle && !h1.startsWith(fromTitle) ? fromTitle : h1);
}

const MD_HREF = /\]\((\/[^)\s#]+)(?:#[^)]*)?\)/g;

/** Ссылки на другие посадочные из текста страницы; если меньше лимита —
 *  те, что сами ссылаются сюда; остаток — из гида, без месяцев и без себя. */
export function relatedLandings(current: Landing, limit = 5): Landing[] {
  const seen = new Set<string>([current.path]);
  const out: Landing[] = [];
  const add = (l: Landing | null | undefined): boolean => {
    if (!l || seen.has(l.path)) return out.length >= limit;
    seen.add(l.path);
    out.push(l);
    return out.length >= limit;
  };
  const text = `${current.before}\n${current.after}`;
  for (const m of text.matchAll(MD_HREF)) {
    if (add(landingByPath(m[1]))) return out;
  }
  for (const l of LANDINGS) {
    if (l.path === current.path) continue;
    const t = `${l.before}\n${l.after}`;
    if (t.includes(`](${current.path})`) || t.includes(`](${current.path}#`)) {
      if (add(l)) return out;
    }
  }
  for (const l of guideLandings()) {
    if (add(l)) return out;
  }
  return out;
}

/** Дополнительные перекрёстные ссылки для страниц, у которых уже есть основная в LANDING_CROSS_LINKS. */
export const LANDING_CROSS_LINKS_EXTRA: Readonly<Record<string, ReadonlyArray<{ href: string; label: string }>>> = {
  '/calendar': [
    { href: '/gonka-beringiya', label: 'Гонка «Берингия» 2027: даты, маршрут, где смотреть' },
  ],
  '/articles/esso': [
    { href: '/gonka-beringiya', label: 'Гонка «Берингия» 2027: даты, маршрут, где смотреть' },
  ],
  '/routes/gonka-na-sobachih-upryazhkah-beringiya-avacha': [
    { href: '/gonka-beringiya', label: 'Гонка «Берингия» 2027: даты, маршрут, где смотреть' },
  ],
  '/catalog/tours/lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy': [
    { href: '/gonka-beringiya', label: 'Гонка «Берингия» 2027: даты, маршрут, где смотреть' },
  ],
  '/catalog/tours/lagexp-dukh-kamchatki': [
    { href: '/gonka-beringiya', label: 'Гонка «Берингия» 2027: даты, маршрут, где смотреть' },
  ],
  '/places/vulkan-gorelyj': [
    { href: '/propusk-ustoj-m-vilyuchinskij-pereval', label: 'Пропуск «Устой-М» на Вилючинский перевал для дороги к Горелому' },
  ],
  '/places/avachinskij-pereval': [
    { href: '/voshozhdenie-na-avachinskij-vulkan', label: 'Восхождение на Авачинский вулкан: маршрут 15 км туда и обратно, цены 2027 и разрешения' },
  ],
  // SEO-GEO №78: карточки горячих источников ведут на статью о горячих источниках.
  '/places/malkinskie-goryachie-istochniki': [
    { href: '/articles/goryachie-istochniki', label: 'Горячие источники Камчатки: где и как добраться' },
  ],
  '/places/zelenovskie-ozerki': [
    { href: '/articles/goryachie-istochniki', label: 'Горячие источники Камчатки: где и как добраться' },
  ],
};
