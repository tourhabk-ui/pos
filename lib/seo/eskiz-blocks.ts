/** Общие данные блоков Эскиза для HTML и Markdown-копий. */

type Field = { text: string; refs?: number[] };

export const HOT_SPRINGS: Array<{
  name: string;
  href: string;
  distance: Field;
  bathing: Field | null;
  access: Field | null;
}> = [
  {
    name: 'Паратунская зона отдыха',
    href: '/places/paratunskaya-zona-otdyha',
    distance: { text: '27 км к западу', refs: [6] },
    bathing: { text: 'Курортное село с лечебными термальными водами; бассейны под открытым небом', refs: [7] },
    access: { text: 'Около 50 минут на машине от Петропавловска-Камчатского' },
  },
  {
    name: 'Зеленовские озерки',
    href: '/places/zelenovskie-ozerki',
    distance: { text: '37 км к северо-западу', refs: [9] },
    bathing: { text: 'Ванны и бассейн, за вход платят', refs: [1, 12] },
    access: null,
  },
  {
    name: 'Карымшинские источники',
    href: '/places/karymshinskie-istochniki',
    distance: { text: '43 км к юго-западу', refs: [5] },
    bathing: { text: 'Вода до 76 °C; лёгкий маршрут 6,3 км', refs: [22, 5] },
    access: null,
  },
  {
    name: 'Дикие озерки («ЭмЖо»)',
    href: '/places/dikie-ozerki',
    distance: { text: '34 км к северо-западу' },
    bathing: { text: 'Вода 38–42 °C, обустройство самодельное', refs: [1] },
    access: { text: 'Летом — грунтовка от Кеткино, после дождей только с высоким клиренсом; зимой — пешком 2–2,5 км от СНТ «Малинка»', refs: [1] },
  },
  {
    name: 'Налычевские термальные источники',
    href: '/places/nalychevskie-termalnye-istochniki',
    distance: { text: '56 км к северу' },
    bathing: { text: 'Купальни; посещение по разрешению парка', refs: [2] },
    access: { text: 'Сквозной дороги до кордона нет: проезд до горы Кабан в 1,5 км от кордона, дальше — через болото и реки', refs: [13] },
  },
  {
    name: 'Дачные горячие источники',
    href: '/places/dachnye-goryachie-istochniki',
    distance: { text: '62 км к юго-западу', refs: [14] },
    bathing: { text: 'Активное фумарольное поле, «Малая Долина гейзеров»', refs: [4] },
    access: null,
  },
  {
    name: 'Малкинские горячие источники',
    href: '/places/malkinskie-goryachie-istochniki',
    distance: { text: '82 км к северо-западу', refs: [3] },
    bathing: { text: 'Купаться можно: санаторий-профилакторий и купели у реки', refs: [3] },
    access: null,
  },
  {
    name: 'Эссовские горячие источники',
    href: '/places/essovskie-goryachie-istochniki',
    distance: { text: '324 км к северу', refs: [19] },
    bathing: null,
    access: null,
  },
];

export const WINTER_MONTHS = [
  { name: 'Декабрь', pk: '−5,0 °C', esso: '−16,2 °C', act: 'горнолыжные базы, снегоходы, упряжки, подлёдная рыбалка', href: '/kamchatka-v-dekabre', link: 'Камчатка в декабре →' },
  { name: 'Январь', pk: '−6,5 °C', esso: '−18,3 °C', act: 'горнолыжные базы, снегоходы, собачьи упряжки, подлёдная рыбалка, серфинг', href: '/kamchatka-v-yanvare', link: 'Камчатка в январе →' },
  { name: 'Февраль', pk: '−6,1 °C', esso: '−15,9 °C', act: 'фрирайд, парапланы, зимние морские прогулки', href: '/kamchatka-v-fevrale', link: 'Камчатка в феврале →' },
  { name: 'Март', pk: '−3,4 °C', esso: '−11,1 °C', act: 'продолжается сезон фрирайда', href: '/kamchatka-v-marte', link: 'Камчатка в марте →' },
];

export const FISH_FORMATS = [
  { title: 'Река', text: 'Быстрая — на машине, около 160 км от Петропавловска-Камчатского. Лососей ловят летом и осенью по путёвке.', href: '#gde-lovit', link: 'Где ловить на реках →' },
  { title: 'Море', text: 'Катер выходит из Авачинской бухты в залив.', href: '#kak-dobratsya', link: 'Как добраться до мест рыбалки →' },
  { title: 'Подлёдный лов', text: 'С декабря по апрель — подлёдный лов на озёрах, реках и в бухтах.', href: '#koryushka-podledka', link: 'Корюшка и подлёдный лов →' },
];

export const AVACHINSKY_WAYS = [
  { way: 'Внедорожник высокой проходимости', cond: 'Последние ~17 км — по сухому руслу Сухой речки с камнями, песком и промоинами. Обычная легковая машина здесь не пройдёт.', refs: [1, 2] },
  { way: 'Однодневный тур с гидом', cond: 'Трансфер на подготовленной машине из города и обратно входит в программу.', refs: [2] },
  { way: 'Зимой: снегоходы и вездеходы', cond: 'До Авачинского перевала и скалы Верблюд. Это не пешее восхождение: пеший подъём с гидом — 1 июля — 30 сентября.', refs: [2, 5] },
];

export const WINTER_CLOTHES = [
  'непродуваемая одежда',
  'термобельё',
  'тёплая обувь',
  'шапка и перчатки',
];
