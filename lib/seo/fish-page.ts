/**
 * Текст, мета и разметка страницы /fish (Сыщик, 22.11).
 *
 * Прямой ответ на запрос «рыбалка на Камчатке» — в серверном HTML, без
 * JavaScript. Виды остаются на странице, но вложены под вопрос о сезоне.
 * Утверждения только из справочника Ведара и из проверенных открытых
 * источников. Цен и выдуманных фактов в тексте нет.
 */

import type { FaqItem } from '@/lib/seo/faq';
import { DEFAULT_OG_IMAGE } from '@/lib/seo/og-image';
import { recordDateIso } from '@/lib/seo/record-modified';
import { FISH_TEXT_REVISION } from '@/lib/fish/fish-sources';
import { FISH_SALMON_RUN_WINDOW, FISH_SEASONS } from '@/lib/facts/kamchatka';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import type { FishingTour } from '@/lib/fish/fishing-tours';

export const FISH_PAGE_DATE = '2026-12-19';

export const FISH_PAGE_TITLE = 'Рыба Камчатки: названия и виды, рыбалка 2026–2027';

export const FISH_PAGE_DESCRIPTION =
  'Какая рыба водится на Камчатке (чавыча, нерка, кижуч, горбуша, кета, микижа, голец) и когда клюёт: 15 видов, календарь по месяцам, путёвки, реки и туры.';

function formatRub(amount: number): string {
  return Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function pluralRu(n: number, one: string, few: string, many: string): string {
  const m100 = Math.abs(n) % 100;
  const m10 = m100 % 10;
  if (m100 >= 11 && m100 <= 19) return many;
  if (m10 === 1) return one;
  if (m10 >= 2 && m10 <= 4) return few;
  return many;
}

/** Meta description /fish (единый утверждённый сниппет, 21.12). */
export function fishMetaDescription(
  _tours?: ReadonlyArray<Pick<FishingTour, 'base_price'>>,
): string {
  void _tours;
  return FISH_PAGE_DESCRIPTION;
}

export const FISH_PAGE_H1 = 'Рыба Камчатки: названия, виды и рыбалка';

export const FISH_LEAD =
  'Рыбалка на Камчатке бывает речной, морской и зимней подлёдной. Лососей ловят летом и осенью по путёвке, в море выходят из Авачинской бухты, а с декабря по апрель популярна подлёдная рыбалка. Ниже — календарь Ведара по 15 видам.';

/** Прямой ответ на викторину «царь лососей» (GSC, позиция 3,8 без кликов). */
export const FISH_KING_SALMON_ANSWER =
  'Царь лососей на Камчатке — чавыча, самый крупный тихоокеанский лосось; NOAA Fisheries называет этот вид королевским лососем (king salmon). Подробнее — в карточке чавычи.';


export const FISH_AUTHOR = 'Редакция Ведар';

export const FISH_KICKER = 'Справочник';

const VISIT_FISH_URL = 'https://visitkamchatka.ru/activities/rybalka/';
const KAM24_SEASON_URL = 'https://kam24.ru/news/main/20260514/128189.html';
const RYBAK_CLOSE_URL =
  'https://rybak-kamchatky.ru/news/5472-v-seti-mozhno-poluchit-informaciyu-o-mestah-prodazhi-putevok-na-lyubitelskii-lov.html';
const KAMTODAY_LIMITS_URL =
  'https://kamtoday.ru/news/poluostrov/v-seti-mozhno-poluchit-informatsiyu-o-mestakh-prodazhi-putevok-na-lyubitelskiy-lov-/';
const ROSRYB_PUTEVKA_URL =
  'https://kamchatka.fish.gov.ru/press/regionalnye-novosti/razyasnenie-po-zapolneniyu-putyevok-i-prostavleniya-v-nikh-organizatorami-lyubitelskogo-rybolovstva-/';
const KAMTODAY_ONLINE_URL =
  'https://kamtoday.ru/news/poluostrov/na-kamchatke-mozhno-priobresti-rybolovnuyu-putevku-onlayn/';
const VISIT_NATIONAL_ROUTE_URL = 'https://visitkamchatka.ru/national-route/';
const RYBAK_AMATEUR_2026_URL =
  'https://rybak-kamchatky.ru/news/5355-ob-organizacii-lyubitelskogo-rybolovstva-v-kamchatskom-krae-v-2026-godu.html';
const NOAA_CHINOOK_URL = 'https://www.fisheries.noaa.gov/species/chinook-salmon';
const KAMNIRO_KORYUSHKA_URL =
  'http://www.kamniro.vniro.ru/presscenter/news/zapasy_aziatskoj_i_malorotoj_koryushki_kamchatki_v_horoshem_sostoyanii';
const KAMTODAY_IVASHKA_URL =
  'https://kamtoday.ru/news/hunting-and-fishing/v-ivashke-otkrylsya-sezon-podlednogo-lova-koryushki/';
const FISHING_RULES_285_URL = 'https://www.consultant.ru/document/cons_doc_LAW_418287/';
const GLAVRYBVOD_KORYUSHKA_URL =
  'https://sv.glavrybvod.ru/novosti/koryushka-na-kamchatke-korotko-o-glavnom-dlya-rybaka-lyubitelya/';
const MCHS_ICE_URL = 'https://41.mchs.gov.ru/deyatelnost/press-centr/novosti/5636443';

export const FISH_SECTIONS: readonly { id: string; heading: string; paragraphs: readonly string[] }[] = [
  {
    id: 'kakuyu-rybu',
    heading: 'Какую рыбу можно поймать на Камчатке и когда?',
    paragraphs: [
      `На Камчатке водятся тихоокеанские лососи — чавыча, нерка, кижуч, горбуша, кета и сима, — а также микижа, хариус, кунджа и голец. В море ловят палтуса, треску и навагу. По данным регионального портала Visit Kamchatka, ${FISH_SALMON_RUN_WINDOW.value}.`,
      'На морских выходах из Авачинской бухты национальный маршрут края среди объектов лова называет и терпуга. Это морская рыба; не путать со щитовым вулканом Терпук на севере Камчатки. Любительский лов терпугов вне рыболовных участков министерство рыбного хозяйства края относит к видам, которые можно ловить с соблюдением суточных норм.',
      `Сроки хода в справочнике Ведара — ориентир. Чавыча идёт ${FISH_SEASONS.chavycha.value} в крупные реки Камчатка, Жупанова, Опала; нерка — ${FISH_SEASONS.nerka.value} в озёрно-речные системы, особенно в озеро Курильское; горбуша — ${FISH_SEASONS.gorbuscha.value}; кета — ${FISH_SEASONS.keta.value}; кижуч — ${FISH_SEASONS.kizuch.value}. Микижа и голец встречаются ${FISH_SEASONS.mikizha_golets.value}, хариус — ${FISH_SEASONS.kharius.value}, кунджа — ${FISH_SEASONS.kundzha.value}. Палтуса в Авачинском заливе ловят ${FISH_SEASONS.paltus.value}, треску — ${FISH_SEASONS.treska.value}, навагу — ${FISH_SEASONS.navaga.value} из-подо льда. Подробности по каждому виду — в карточке чавычи, карточке нерки и карточке кижуча, а также в остальных карточках ниже.`,
      'Любительский лов лососей можно вести только в официальные сроки и по путёвке. Официальные даты сезона 2026 года и источники к ним — в справке ниже; сроков на 2027 год в ноябре 2026 года ещё не было — перед поездкой проверьте, утверждены ли они.',
    ],
  },
  {
    id: 'gde-lovit',
    heading: 'Где ловить на Камчатке?',
    paragraphs: [
      'Рыбачить можно на многих реках края: с берега, со сплавом или с моторной лодки. До реки Быстрой, которая протекает примерно в 160 км от Петропавловска-Камчатского, добираются на машине. На отдалённые реки Жупанова, Колпакова, Опала туристов обычно доставляют на вертолёте; по желанию делают несколько остановок, чтобы ловить в разных точках. Эти сведения приводит портал Visit Kamchatka.',
      'Морская рыбалка начинается из Авачинской бухты: катер выходит в залив, где ловят палтуса, окуня, минтая, навагу, треску и камбалу. С декабря по апрель популярна подлёдная рыбалка на озёрах Калагирь, Дальнее, Начикинское и Налычево, на реках Авача, Быстрая, Опала, Хламовитка, Широкая и в Авачинской бухте. Подробнее о районах и турах — в подборке туров на рыбалку.',
    ],
  },
  {
    id: 'koryushka-podledka',
    heading: 'Корюшка и подлёдный лов',
    paragraphs: [
      'На Камчатке встречаются корюшка азиатская зубастая и малоротая корюшка. Это следует из релиза КамчатНИРО (филиал ВНИРО) по съёмке января–марта 2019 года: специалисты собирали данные на озере Большое, озере Большой Калыгирь, озере Нерпичье и на реке Ука. Написание «Большой Калыгирь» здесь — как в релизе института; его не подменяем на «Калагирь» из списка портала края.',
      'С декабря по апрель на Камчатке популярна подлёдная рыбалка. Портал Visit Kamchatka называет среди мест озёра Калагирь, Дальнее, Начикинское и Налычево, реки Авача, Быстрая, Опала, Хламовитка, Широкая и Авачинскую бухту. Корюшку этот обзор не называет, и эти точки нельзя читать как места лова именно корюшки.',
      'Зимой в море и из-подо льда ловят навагу — она есть в карточке наваги этого справочника. Корюшку со льда в те же месяцы фиксировал КамчатНИРО в съёмке 2019 года. 11 ноября 2026 года вышел материал «В Ивашке открылся сезон подледного лова корюшки»: в селе Ивашка Карагинского района местные рыбаки открыли сезон; сведения издание приводит со ссылкой на форум «Камфишинг». Официального единого «сезона корюшки» для всего края нет. Зимние заезды операторов собраны в рыболовных турах с датами и в блоке туров ниже на этой странице.',
      'Любительский лов корюшки вне рыболовных участков ведут без путёвки, соблюдая суточную норму и правила снастей. В таблице 6 Правил рыболовства для Дальневосточного рыбохозяйственного бассейна (приказ Минсельхоза России от 06.05.2022 № 285, редакция от 29.01.2026) для Камчатского края указана суточная норма «Корюшки (за исключением бассейнов рек, впадающих в Берингово море в границах Западно-Беринговоморской зоны)»: 200 штук во внутренних водных объектах; в графе внутренних морских вод и территориального моря нормы нет (прочерк). Снасти без путёвки — удебные орудия с общим количеством одинарных крючков не более 10 штук на человека во внутренних водах Камчатского края и в прилегающих морских водах (пункт 64.1 тех же Правил).',
      'Северо-Восточный филиал Главрыбвода 3 апреля 2026 года писал, что любителям можно ловить корюшку круглый год, кроме периода нереста в апреле–мае и проходных дней, а озёра Нерпичье и Калагирь относил к основным нерестилищам и называл исключением. В тексте приказа № 285 этот запрет для любительского лова на этих озёрах мы не нашли. Перед выездом сверяйте действующую редакцию Правил и разъяснения Главрыбвода. На озеро Калагирь за корюшкой мы не отправляем.',
      'По сообщению ГУ МЧС России по Камчатскому краю от 20 ноября 2025 года безопасным для человека считают лёд толщиной не менее 10 см в пресной воде и 15 см в солёной; после циклонов выходить на лёд опасно. При происшествии звоните 112. Подробнее о наваге — в карточке наваги, о зимней поездке — в статье «Зима на Камчатке», о турах — в рыболовных турах с датами и в блоке туров ниже.',
    ],
  },
  {
    id: 'putevka',
    heading: 'Нужны ли путёвка и какие правила?',
    paragraphs: [
      'Для лова лосося на рыболовном участке нужна путёвка: это следует из разъяснения Северо-Восточного территориального управления Росрыболовства. Путёвка нужна для чавычи, нерки, кеты, кижуча, симы и горбуши в границах участка; в крае таких участков 128. В путёвке указывают объём вылова, район, орудия лова и срок; с собой берут путёвку и документ, удостоверяющий личность.',
      'Оформить путёвку можно на портале Госуслуги41: «Популярные услуги» → «Спорт и туризм» → «Оформление путёвки на добычу (вылов) водных биоресурсов». После рыбалки путёвку закрывают в тот же день, до конца работы участка. Пошаговый порядок — на странице «Путёвка на лосося через Госуслуги41».',
      'Суточная норма по данным Минрыбхоза края, которые приводит «Камчатка Сегодня»: не больше одной чавычи, десяти кет, пяти нерок, пяти кижучей, трёх сим и двадцати горбуш. Сколько рыбы можно взять по конкретной путёвке, указано в ней самой.',
    ],
  },
  {
    id: 'otpustil',
    heading: 'Что такое принцип «поймал — отпустил»?',
    paragraphs: [
      'По данным портала Visit Kamchatka, на Камчатке чаще всего рыбачат по принципу «поймал — отпустил» и поэтому используют безопасные снасти: пойманную рыбу отпускают. Если рыбу оставляют, действуют суточная норма и условия путёвки.',
    ],
  },
  {
    id: 'gid',
    heading: 'Ехать с гидом или самостоятельно?',
    paragraphs: [
      'Если вы едете на рыбалку впервые, региональный портал Visit Kamchatka советует обратиться за помощью к профессиональному гиду. До реки Быстрой можно доехать на машине; на дальние реки туристов обычно доставляют вертолётом. Туры операторов собраны в подборке туров на рыбалку и в рыболовных турах с датами.',
      'Даже на коротком выезде стоит учитывать медведей, погоду и связь: это разобрано на странице «Безопасно ли ехать на Камчатку». Подготовить поездку помогает страница «Как подготовиться к поездке на Камчатку», готовые дни — на готовых маршрутах по Камчатке, в том числе в плане «Камчатка за 7 дней: рыбалка». Собрать маршрут можно вместе с Кузьмичом.',
    ],
  },
  {
    id: 'snasti',
    heading: 'Какие снасти взять с собой?',
    paragraphs: [
      'Набор снастей зависит от вида рыбы и от того, ловите вы в реке, в море или из-подо льда. В карточках справочника для чавычи указаны спиннинг, нахлыст и тролинг; для нерки — нахлыст, мушка и спиннинг на малые блёсны; для кижуча — спиннинг, нахлыст и воблеры. Для палтуса в справочнике стоят глубоководная снасть, морская донная рыбалка и джиггинг; для трески — донная снасть, джиг и отвесное блеснение; для наваги — подлёдная снасть, мормышка и донная снасть.',
      'Портал Visit Kamchatka отдельно отмечает безопасные снасти, которые используют при ловле по принципу «поймал — отпустил». Точный комплект лучше сверять с карточкой вида и с условиями участка.',
    ],
  },
  {
    id: 'kak-dobratsya',
    heading: 'Как добраться до мест рыбалки?',
    paragraphs: [
      'До реки Быстрой, примерно в 160 км от Петропавловска-Камчатского, добираются на машине. На реки Жупанова, Колпакова и Опала туристов обычно доставляют вертолётом. Морская рыбалка начинается с катера из Авачинской бухты. Как подготовиться к дороге и к поездке в целом, написано на странице «Как подготовиться к поездке на Камчатку»; готовые дни — на готовых маршрутах по Камчатке. Составить свой план можно с Кузьмичом.',
    ],
  },
];

export const FISH_FAQ_HEADING = 'Частые вопросы';

export const FISH_FAQ: readonly FaqItem[] = [
  {
    question: 'Какая красная рыба водится на Камчатке?',
    answer:
      'Красной рыбой называют лососей. В реки Камчатки заходят шесть видов: чавыча, нерка, кижуч, кета, горбуша и сима. Самая крупная — чавыча, самая массовая — горбуша.',
  },
  {
    question: 'Когда лосось идёт на нерест на Камчатке?',
    answer:
      `По данным портала Visit Kamchatka, лососи заходят в реки с середины мая до начала декабря. По справочнику Ведара чавыча идёт ${FISH_SEASONS.chavycha.value}, нерка и горбуша — ${FISH_SEASONS.nerka.value}, кета — ${FISH_SEASONS.keta.value}, кижуч — ${FISH_SEASONS.kizuch.value}. Это сроки захода в реки, а не самого нереста; ловить можно только в официальные сроки сезона.`,
  },
  {
    question: 'Нужна ли путёвка на рыбалку на Камчатке?',
    answer:
      'Да. Ловить лосося на рыболовном участке можно только по путёвке. Её оформляют на портале Госуслуги41 и закрывают в день рыбалки.',
  },
  {
    question: 'Когда на Камчатке идёт чавыча и кижуч?',
    answer:
      `По справочнику Ведара чавыча идёт ${FISH_SEASONS.chavycha.value}, кижуч — ${FISH_SEASONS.kizuch.value}. Ловить лосося можно только в официальные сроки сезона.`,
  },
  {
    question: 'Можно ли рыбачить зимой?',
    answer:
      'Да. С декабря по апрель на Камчатке ловят из-подо льда на озёрах и в бухтах — так пишет портал Visit Kamchatka. В море зимой берут треску и навагу; корюшку со льда фиксировали КамчатНИРО и региональные сообщения. Сроки и нормы сверяйте по правилам и разъяснениям Главрыбвода. Подробности — в разделе «Корюшка и подлёдный лов».',
  },
  {
    question: 'Что значит «поймал — отпустил»?',
    answer:
      'По данным регионального портала, на Камчатке чаще всего рыбачат по этому принципу и используют безопасные снасти: пойманную рыбу отпускают.',
  },
  {
    question: 'Стоит ли ехать на рыбалку без гида?',
    answer:
      'Региональный портал советует тем, кто едет впервые, обратиться к профессиональному гиду. До реки Быстрой можно доехать на машине; на дальние реки туристов обычно доставляют вертолётом.',
  },
  {
    question: 'Какие снасти брать на Камчатку?',
    answer:
      'Зависит от вида: для лосося в справочнике указаны спиннинг, нахлыст и тролинг, для моря — донная и глубоководная снасть, зимой — подлёдная снасть и мормышка. Портал края упоминает безопасные снасти для принципа «поймал — отпустил».',
  },
  {
    question: 'Как добраться до реки Быстрой?',
    answer:
      'Река Быстрая протекает примерно в 160 км от Петропавловска-Камчатского, до неё добираются на машине.',
  },
  {
    question: 'Сколько стоит тур на рыбалку на Камчатке в 2026–2027?',
    answer:
      'Стоимость зависит от сезона, формата и продолжительности выезда (однодневная рыбалка или многодневный тур). Точные цены и свободные даты указаны в карточке каждого тура, оплата и подтверждение — напрямую у оператора.',
  },
  {
    question: 'Где купить путёвку на рыбалку на Камчатке онлайн?',
    answer:
      'Электронную путёвку на любительский лов лосося оформляют на региональном портале Госуслуги41 — подробная инструкция есть на странице «Путёвка на лосося через Госуслуги41». Список участков и мест продажи публикует Министерство рыбного хозяйства Камчатского края (материал «Камчатка Сегодня»), а правила заполнения путёвок и требование иметь с собой паспорт разъясняет Северо-Восточное ТУ Росрыболовства.',
  },
];

/** FAQ для /fish с динамическим диапазоном цен из БД (если туры загружены). */
export function buildFishFaq(
  tours?: ReadonlyArray<Pick<FishingTour, 'base_price' | 'duration_hours' | 'multi_day_count'>>,
): readonly FaqItem[] {
  const valid = (tours ?? []).filter((t) => Number.isFinite(t.base_price) && t.base_price > 0);
  if (valid.length === 0) return FISH_FAQ;
  const prices = valid.map((t) => t.base_price);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const isMultiDay = (t: Pick<FishingTour, 'duration_hours' | 'multi_day_count'>) =>
    (t.multi_day_count != null && t.multi_day_count > 1) ||
    (t.duration_hours != null && Number.isFinite(t.duration_hours) && t.duration_hours > 24);
  const isOneDay = (t: Pick<FishingTour, 'duration_hours' | 'multi_day_count'>) =>
    !isMultiDay(t) &&
    t.duration_hours != null &&
    Number.isFinite(t.duration_hours) &&
    t.duration_hours > 0 &&
    t.duration_hours <= 24;
  const oneDayPrices = valid.filter(isOneDay).map((t) => t.base_price);
  const multiDay = valid.filter(isMultiDay);
  const dayPart =
    oneDayPrices.length > 0 ? `однодневные выезды — от ${formatRub(Math.min(...oneDayPrices))} ₽` : '';
  const multiPart =
    multiDay.length > 0
      ? `многодневные туры — до ${formatRub(Math.max(...multiDay.map((t) => t.base_price)))} ₽`
      : '';
  const details = [dayPart, multiPart].filter(Boolean).join(', ');
  const rangeAnswer =
    minPrice === maxPrice
      ? `По актуальным предложениям операторов на Ведаре (${valid.length} ${pluralRu(valid.length, 'тур', 'тура', 'туров')}) стоимость составляет ${formatRub(minPrice)} ₽. Точные цены и свободные даты — в карточке каждого тура, оплата и подтверждение у оператора.`
      : `По актуальным предложениям операторов на Ведаре (${valid.length} ${pluralRu(valid.length, 'тур', 'тура', 'туров')}) стоимость туров на рыбалку составляет от ${formatRub(minPrice)} ₽ до ${formatRub(maxPrice)} ₽${details ? ` (${details})` : ''}. Точные цены и свободные даты — в карточке каждого тура, оплата и подтверждение у оператора.`;

  return FISH_FAQ.map((item) =>
    item.question === 'Сколько стоит тур на рыбалку на Камчатке в 2026–2027?'
      ? { ...item, answer: rangeAnswer }
      : item,
  );
}

export const FISH_RELATED_HEADING = 'Читайте также';

export const FISH_RELATED_INTRO =
  'Рядом — путёвка, туры, безопасность, подготовка к поездке и готовые маршруты, в том числе рыболовный.';

export const FISH_RELATED_LINKS = [
  { href: '/rybalka-na-kamchatke-tury', label: 'Подборка туров на рыбалку' },
  { href: '/putevka-na-rybalku-gosuslugi41', label: 'Путёвка на лосося через Госуслуги41' },
  { href: '/hub/fishing', label: 'Рыболовные туры с датами' },
  { href: '/safety', label: 'Безопасно ли ехать на Камчатку' },
  { href: '/prepare', label: 'Как подготовиться к поездке на Камчатку' },
  { href: '/plans', label: 'Готовые маршруты по Камчатке' },
  { href: '/plans/kamchatka-za-7-dney-rybalka', label: 'Камчатка за 7 дней: рыбалка' },
  { href: '/kuzmich', label: 'Кузьмич — ИИ-помощник' },
] as const;

export const FISH_SOURCES_HEADING = 'Источники';

export const FISH_SOURCES = [
  { label: 'Visit Kamchatka, «Рыбалка»', href: VISIT_FISH_URL },
  {
    label: 'ИА «Кам 24», «Власти Камчатки утвердили даты открытия лососевой путины – 2026» (14.05.2026)',
    href: KAM24_SEASON_URL,
  },
  {
    label: '«Рыбак Камчатки», «На Камчатке окончательно закрылся лов лососей» (02.11.2026)',
    href: RYBAK_CLOSE_URL,
  },
  {
    label: '«Камчатка Сегодня», «Сколько стоит путёвка на ловлю лосося на Камчатке» (26.06.2026), по данным Минрыбхоза края',
    href: KAMTODAY_LIMITS_URL,
  },
  {
    label: 'Северо-Восточное ТУ Росрыболовства, «Разъяснение по заполнению путёвок…»',
    href: ROSRYB_PUTEVKA_URL,
  },
  {
    label: '«Камчатка Сегодня», «На Камчатке можно приобрести рыболовную путёвку онлайн» (16.06.2026)',
    href: KAMTODAY_ONLINE_URL,
  },
  {
    label: 'Visit Kamchatka, национальный маршрут «Камчатка — здесь начинается Россия» (терпуг среди объектов морского лова)',
    href: VISIT_NATIONAL_ROUTE_URL,
  },
  {
    label: '«Рыбак Камчатки», «Об организации любительского рыболовства в Камчатском крае в 2026 году» (05.01.2026), Министерство рыбного хозяйства края',
    href: RYBAK_AMATEUR_2026_URL,
  },
  {
    label: 'NOAA Fisheries, Chinook Salmon (чавыча, king salmon)',
    href: NOAA_CHINOOK_URL,
  },
  {
    label: 'КамчатНИРО (филиал ВНИРО), «Запасы азиатской и малоротой корюшки Камчатки в хорошем состоянии» (съёмка января–марта 2019)',
    href: KAMNIRO_KORYUSHKA_URL,
  },
  {
    label: '«Камчатка Сегодня», «В Ивашке открылся сезон подледного лова корюшки» (11.11.2026)',
    href: KAMTODAY_IVASHKA_URL,
  },
  {
    label: 'Приказ Минсельхоза России от 06.05.2022 № 285 (ред. от 29.01.2026), таблица 6 и пункт 64.1 — суточная норма корюшки и удебные снасти в водах Камчатского края',
    href: FISHING_RULES_285_URL,
  },
  {
    label: 'Северо-Восточный филиал ФГБУ «Главрыбвод», «Корюшка на Камчатке: коротко о главном для рыбака-любителя» (03.04.2026)',
    href: GLAVRYBVOD_KORYUSHKA_URL,
  },
  {
    label: 'ГУ МЧС России по Камчатскому краю, «Инспекторы ГИМС МЧС России предупреждают: лед на водоемах все еще опасен» (20.11.2025)',
    href: MCHS_ICE_URL,
  },
] as const;

/**
 * Фразы в абзацах, которые становятся ссылками. Текст фразы должен
 * совпадать с видимым текстом буква в букву.
 */
export const FISH_TEXT_LINKS = [
  { text: 'портала Visit Kamchatka', href: VISIT_FISH_URL, external: true },
  { text: 'портал Visit Kamchatka', href: VISIT_FISH_URL, external: true },
  { text: 'национальный маршрут края', href: VISIT_NATIONAL_ROUTE_URL, external: true },
  { text: 'щитовым вулканом Терпук', href: '/places/terpuk', external: false },
  { text: 'карточке чавычи', href: '/fish/chavycha', external: false },
  { text: 'карточке нерки', href: '/fish/nerka', external: false },
  { text: 'карточке кижуча', href: '/fish/kizuch', external: false },
  {
    text: 'подборке туров на рыбалку',
    href: '/rybalka-na-kamchatke-tury',
    external: false,
  },
  {
    text: 'Северо-Восточного территориального управления Росрыболовства',
    href: ROSRYB_PUTEVKA_URL,
    external: true,
  },
  { text: 'странице «Путёвка на лосося через Госуслуги41»', href: '/putevka-na-rybalku-gosuslugi41', external: false },
  { text: 'приводит «Камчатка Сегодня»', href: KAMTODAY_LIMITS_URL, external: true },
  { text: 'материал «Камчатка Сегодня»', href: KAMTODAY_ONLINE_URL, external: true },
  { text: 'Северо-Восточное ТУ Росрыболовства', href: ROSRYB_PUTEVKA_URL, external: true },
  { text: 'релиза КамчатНИРО (филиал ВНИРО)', href: KAMNIRO_KORYUSHKA_URL, external: true },
  { text: 'карточке наваги', href: '/fish/navaga', external: false },
  {
    text: 'материал «В Ивашке открылся сезон подледного лова корюшки»',
    href: KAMTODAY_IVASHKA_URL,
    external: true,
  },
  {
    text: 'Правил рыболовства для Дальневосточного рыбохозяйственного бассейна',
    href: FISHING_RULES_285_URL,
    external: true,
  },
  { text: 'Северо-Восточный филиал Главрыбвода', href: GLAVRYBVOD_KORYUSHKA_URL, external: true },
  { text: 'ГУ МЧС России по Камчатскому краю', href: MCHS_ICE_URL, external: true },
  { text: 'статье «Зима на Камчатке»', href: '/articles/zima', external: false },
  { text: 'рыболовных турах с датами', href: '/hub/fishing', external: false },
  { text: 'странице «Безопасно ли ехать на Камчатку»', href: '/safety', external: false },
  { text: 'странице «Как подготовиться к поездке на Камчатку»', href: '/prepare', external: false },
  { text: 'готовых маршрутах по Камчатке', href: '/plans', external: false },
  { text: 'плане «Камчатка за 7 дней: рыбалка»', href: '/plans/kamchatka-za-7-dney-rybalka', external: false },
  { text: 'Кузьмичом', href: '/kuzmich', external: false },
] as const;

const SITE = 'https://vedarai.ru';

export function fishArticleJsonLd(
  site: string = SITE,
  dateModified: string = kamchatkaDate(new Date()),
  image?: string,
): Record<string, unknown> {
  const url = `${site}/fish`;
  const published = recordDateIso(FISH_TEXT_REVISION);
  const modified = recordDateIso(dateModified) ?? recordDateIso(FISH_PAGE_DATE);
  const org = { '@type': 'Organization', '@id': `${site}/#organization`, name: 'Ведар Камчатка', url: site };
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    '@id': `${url}#article`,
    headline: FISH_PAGE_H1,
    description: FISH_PAGE_DESCRIPTION,
    inLanguage: 'ru',
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    url,
    image: image ?? `${site}${DEFAULT_OG_IMAGE}`,
    author: { '@type': 'Organization', name: FISH_AUTHOR, url: site },
    publisher: org,
    datePublished: published,
    dateModified: modified,
  };
}

export function fishVisibleText(): string {
  const parts = [
    FISH_PAGE_H1,
    FISH_LEAD,
    FISH_KING_SALMON_ANSWER,
    FISH_AUTHOR,
    ...FISH_SECTIONS.flatMap((s) => [s.heading, ...s.paragraphs]),
    FISH_FAQ_HEADING,
    ...FISH_FAQ.flatMap((f) => [f.question, f.answer]),
    FISH_RELATED_HEADING,
    FISH_RELATED_INTRO,
    ...FISH_RELATED_LINKS.map((l) => l.label),
    FISH_SOURCES_HEADING,
    ...FISH_SOURCES.map((s) => s.label),
  ];
  return parts.join(' ');
}

export function fishWordCount(text: string = fishVisibleText()): number {
  return text.split(/\s+/).filter((w) => /[A-Za-zА-Яа-я0-9]/.test(w)).length;
}

/** Второй ItemList JSON-LD для /fish: живые туры на рыбалку (TouristTrip + Offer). */
export function fishToursJsonLd(
  tours: ReadonlyArray<FishingTour>,
  site: string = SITE,
): Record<string, unknown> | null {
  if (tours.length === 0) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    '@id': `${site}/fish#tours`,
    name: 'Туры на рыбалку на Камчатке',
    url: `${site}/fish#tury`,
    numberOfItems: tours.length,
    itemListElement: tours.map((tour, i) => {
      const tourUrl = `${site}${tour.slug ? `/catalog/tours/${tour.slug}` : `/catalog/tours/${tour.id}`}`;
      return {
        '@type': 'ListItem',
        position: i + 1,
        item: {
          '@type': 'TouristTrip',
          name: tour.title,
          url: tourUrl,
          provider: {
            '@type': 'Organization',
            name: tour.operator_name,
            ...(tour.operator_slug && tour.operator_public
              ? { url: `${site}/operators/${tour.operator_slug}` }
              : {}),
          },
          ...(Number.isFinite(tour.base_price) && tour.base_price > 0
            ? {
                offers: {
                  '@type': 'Offer',
                  price: tour.base_price,
                  priceCurrency: 'RUB',
                  url: tourUrl,
                },
              }
            : {}),
        },
      };
    }),
  };
}
