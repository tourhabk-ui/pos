/**
 * Открытие одного маршрута парка (слово владельца 10.12 «1», #4266).
 *
 * 10.12 сеть природных парков «Вулканы Камчатки» открыла зимний маршрут «На
 * Авачинский перевал и экструзию Верблюд: зимний на колёсной технике», а
 * перевал и Верблюд оставались жёлтыми «тропы парка закрыты на межсезонье»:
 * пост об открытии не записывался никуда. Здесь — правила вызовом:
 * распознаватель на настоящих текстах и на отказах, какие места названы в
 * имени маршрута, и что классификатор ленты и дорожного канала пишут.
 * Правило «место в парке» и проход привязки — на настоящей базе
 * (tests/integration/alert-place-scope.pg.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { detectParkRouteOpening, MAX_UNKNOWN_WORDS, parkRouteOpeningGap, parkRouteOpeningTitle, routeNamesOfOpeningTitle, routeOpeningIn, unrecognisedOpeningOf } from '@/lib/safety/park-closure';
import { unknownOpeningWords } from '@/lib/safety/schedule-terms';
import { parkRouteOpeningsReport } from '@/lib/services/safety/park-route-opening';
import { placeNamedInRoute, placesOpenedByRoutes, sameTerritoryPlaces, sameWord } from '@/lib/safety/park-route-places';
import { classifyMchsItems, ingestNewsFeedXmls } from '@/lib/services/safety/seismic-parser';
import { ingestVisitkamchatkaChannelHtml } from '@/lib/services/safety/visitkamchatka-channel';
import * as channel from '@/lib/services/safety/road-channel';

const ROUTE = 'На Авачинский перевал и экструзию Верблюд: зимний на колёсной технике';
const DEC10 = new Date('2026-12-10T04:19:10Z');

// Пост 19174 канала «Право на Руль» — текстом, как его отдаёт parseChannelPosts.
const CHANNEL_POST = `Природный парк «Вулканы Камчатки» открыл маршрут «${ROUTE}». Проезд доступен на автомобильном транспорте, `
  + 'оборудованном шинами низкого давления.\n\n«Маршрут открывается ежегодно, однако, сроки открытия и закрытия могут быть '
  + 'скорректированы в зависимости от погодных условий и обстоятельств, угрожающих безопасности туристов», — сказали в парке.\n\n'
  + 'Авачинский перевал — зона свободного посещения, он не требует получения разрешения.';

// Та же новость в пересказе ленты края (tests/unit/road-closure-alerts.test.ts).
const NEWS = 'На Авачинский перевал можно на автомобиле! Напоминаем, Сеть природных парков «Вулканы Камчатки» '
  + `открыла новый маршрут «${ROUTE}». Проезд доступен на автомобильном транспорте, оборудованном шинами низкого `
  + 'давления. Также напомним, что маршрут доступен для снегоходчиков и лыжников. Маршрут открывается ежегодно, однако, '
  + 'сроки открытия и закрытия могут быть скорректированы в зависимости от погодных условий и обстоятельств, угрожающих '
  + 'безопасности туристов. Напомним, Авачинский перевал является зоной свободного посещения, что не требует получения разрешения.';

describe('распознаватель открытия маршрута парка', () => {
  it('пост канала и новость ленты 10.12 — открытие маршрута с именем из кавычек', () => {
    expect(detectParkRouteOpening(CHANNEL_POST, DEC10)).toEqual({ routes: [ROUTE], parks: [] });
    expect(detectParkRouteOpening(NEWS, DEC10)).toEqual({ routes: [ROUTE], parks: [] });
  });

  it('парк справочника назван — он в ответе; сеть парков — парков нет', () => {
    expect(detectParkRouteOpening(`Природный парк «Налычево» открыл маршрут «${ROUTE}».`, DEC10))
      .toEqual({ routes: [ROUTE], parks: ['nalychevo'] });
    expect(detectParkRouteOpening(`Сеть природных парков «Вулканы Камчатки» открыла новый маршрут «${ROUTE}».`, DEC10))
      .toEqual({ routes: [ROUTE], parks: [] });
  });

  // Третье ревью безопасности #4268: два списка запрещённых слов подряд
  // оказались дырявыми. Главный фильтр — словарь разрешённого
  // (isCleanOpeningNews): незнакомое слово — не открытие, место остаётся жёлтым.
  it('словарь разрешённого: закрытие словами вне любых списков — не открытие', () => {
    for (const t of [
      `Природный парк «Налычево» открыл маршрут «${ROUTE}», но посещение ограничено.`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Выезд на маршрут отменён из-за непогоды.`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Движение прервано, перемело.`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Введён режим ЧС.`,
    ]) expect(detectParkRouteOpening(t, DEC10), t).toBeNull();
  });

  it('словарь разрешённого: незнакомая формулировка и незнакомое место — не открытие (известный пропуск)', () => {
    for (const t of [
      'Природный парк «Налычево» открыл зимний маршрут «К Таловским источникам».',
      `В парке «Налычево» маршрут «${ROUTE}» открыт.`,
      // Оговорка о сроках вне словаря (Bugbot #4268): открытие пропускается,
      // а не записывается — пропуск дешевле ложного зелёного.
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Сроки открытия и закрытия маршрута зависят от решения дирекции, следите за новостями ведомства.`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Даты закрытия и открытия уточняйте у инспекторов кордона Пиначево.`,
    ]) expect(detectParkRouteOpening(t, DEC10), t).toBeNull();
  });

  // Второй рубеж (routeOpeningIn) — без словаря: каждая его проверка держится
  // своим тестом и остаётся рабочей, если словарь расширят.
  it('второй рубеж: открытие с незнакомыми словами словарю отдано бы — рубеж его берёт; парк — в ответе', () => {
    expect(routeOpeningIn('Природный парк «Налычево» открыл зимний маршрут «К Таловским источникам».', DEC10))
      .toEqual({ routes: ['К Таловским источникам'], parks: ['nalychevo'] });
    expect(routeOpeningIn('В парке «Налычево» маршрут «К Таловским источникам» открыт.', DEC10))
      .toEqual({ routes: ['К Таловским источникам'], parks: ['nalychevo'] });
    expect(routeOpeningIn('Природный парк «Южно-Камчатский»: открыт снегоходный маршрут «Мутновский вулкан».', DEC10))
      .toEqual({ routes: ['Мутновский вулкан'], parks: ['yuzhno-kamchatsky'] });
    // Дата, которая уже наступила, — открытие; без дня публикации — нет.
    expect(routeOpeningIn(`С 5 декабря природный парк «Налычево» открыл маршрут «${ROUTE}».`, DEC10)?.routes).toEqual([ROUTE]);
    expect(routeOpeningIn(`С 5 декабря природный парк «Налычево» открыл маршрут «${ROUTE}».`)).toBeNull();
    // Оговорка о сроках в любой формулировке — не закрытие (пара вынимается).
    for (const tail of [
      'Сроки открытия и закрытия маршрута зависят от решения дирекции, следите за новостями ведомства.',
      'Даты закрытия и открытия уточняйте у инспекторов кордона Пиначево.',
    ]) expect(routeOpeningIn(`Природный парк «Налычево» открыл маршрут «${ROUTE}». ${tail}`, DEC10)?.routes, tail).toEqual([ROUTE]);
  });

  it('второй рубеж — отказы: отрицание, будущее, прошлое, не маршрут, без парка, закрытие, вопрос, дата впереди', () => {
    for (const t of [
      `Природный парк «Налычево» не открыл маршрут «${ROUTE}».`,
      `Природный парк «Налычево» откроет маршрут «${ROUTE}» на следующей неделе.`,
      `Природный парк «Налычево» скоро откроет маршрут «${ROUTE}».`,
      `Ранее парк «Налычево» открыл маршрут «${ROUTE}».`,
      `Природный парк «Налычево» открыл регистрацию на маршрут «${ROUTE}».`,
      `Открыт маршрут «${ROUTE}».`,
      // Парк — в соседнем предложении: открытие маршрута им не засчитывается.
      `Природный парк «Налычево» сообщает о погоде. Открыт маршрут «${ROUTE}».`,
      `Сеть природных парков «Вулканы Камчатки»: маршрут «${ROUTE}» открыт, остальные маршруты закрыты.`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}»?`,
      `С 20 декабря природный парк «Налычево» открыл маршрут «${ROUTE}».`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}» только после установления снежного покрова.`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}» в декабре.`,
      'Природный парк «Налычево» открыл маршрут на Авачинский перевал.',
      // Закрытие в СОСЕДНЕМ предложении — отказ целиком (ревью безопасности #4268):
      // закрытие места без названного парка и закрытие парка «недорожными» словами.
      `Приостановлено посещение Авачинского перевала из-за циклона. Сеть природных парков «Вулканы Камчатки» открыла зимний маршрут «${ROUTE}».`,
      `Приостановлено посещение маршрутов в природном парке «Налычево» из-за циклона. Природный парк «Налычево» открыл маршрут «${ROUTE}».`,
      // Обороты закрытия вне CLOSURE_RE (второе ревью #4268).
      `Посещение Авачинского перевала прекращено из-за циклона. Сеть природных парков «Вулканы Камчатки» открыла зимний маршрут «${ROUTE}».`,
      `Дорогу к перевалу закрыли. Природный парк «Налычево» открыл маршрут «${ROUTE}».`,
      `Проезд перекрыт. Природный парк «Налычево» открыл маршрут «${ROUTE}».`,
      `Авачинский перевал недоступен. Природный парк «Налычево» открыл маршрут «${ROUTE}».`,
      `Действует запрет на посещение. Природный парк «Налычево» открыл маршрут «${ROUTE}».`,
      `Туристам рекомендуют воздержаться от выхода. Природный парк «Налычево» открыл маршрут «${ROUTE}».`,
      // Пара о сроках не прячет глагол закрытия и одиночное «сроки закрытия».
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Сроки открытия и закрытия сдвинуты: маршрут закрыт до субботы.`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Сроки закрытия маршрута — 15 декабря, следите за новостями ведомства.`,
      // Bugbot #4268: пара — только в родительном падеже оговорки; именительное
      // «закрытие и открытие» — сообщение о закрытии, а не оговорка.
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Закрытие и открытие маршрута перенесли.`,
      `Природный парк «Налычево» открыл маршрут «${ROUTE}». Объявлено открытие и закрытие маршрутов по графику.`,
    ]) {
      expect(routeOpeningIn(t, DEC10), t).toBeNull();
      expect(detectParkRouteOpening(t, DEC10), t).toBeNull();
    }
  });

  it('«сроки открытия и закрытия маршрута» в новости об открытии — не закрытие', () => {
    const t = `Природный парк «Налычево» открыл маршрут «${ROUTE}». Сроки открытия и закрытия маршрута могут быть скорректированы.`;
    expect(detectParkRouteOpening(t, DEC10)?.routes).toEqual([ROUTE]);
    expect(detectParkRouteOpening(t.replace('Сроки открытия и закрытия', 'Даты закрытия и открытия'), DEC10)?.routes).toEqual([ROUTE]);
    // Пара не прячет глагол закрытия и одиночное «сроки закрытия».
    expect(detectParkRouteOpening(`Природный парк «Налычево» открыл маршрут «${ROUTE}». Сроки открытия и закрытия сдвинуты: маршрут закрыт до субботы.`, DEC10)).toBeNull();
    expect(detectParkRouteOpening(`Природный парк «Налычево» открыл маршрут «${ROUTE}». Сроки закрытия маршрута — 15 декабря, следите за новостями ведомства.`, DEC10)).toBeNull();
  });

  it('дата в тексте — не чистая новость: открытия нет ни с днём публикации, ни без него', () => {
    const t = `С 5 декабря природный парк «Налычево» открыл маршрут «${ROUTE}».`;
    expect(detectParkRouteOpening(t, DEC10)).toBeNull();
    expect(detectParkRouteOpening(t)).toBeNull();
  });

  it('заголовок строки несёт имена маршрутов, и проход читает их обратно', () => {
    expect(parkRouteOpeningTitle([ROUTE])).toBe(`Парк открыл маршрут «${ROUTE}»`);
    expect(routeNamesOfOpeningTitle(parkRouteOpeningTitle([ROUTE]))).toEqual([ROUTE]);
    expect(routeNamesOfOpeningTitle(parkRouteOpeningTitle(['А-маршрут', 'Б-маршрут']))).toEqual(['А-маршрут', 'Б-маршрут']);
  });
});

describe('места, названные в имени маршрута', () => {
  it('перевал и Верблюд — да; Авачинский вулкан и соседи — нет', () => {
    expect(placeNamedInRoute('Авачинский перевал', ROUTE)).toBe(true);
    expect(placeNamedInRoute('Перевал Авачинский', ROUTE)).toBe(true);
    expect(placeNamedInRoute('Экструзия Верблюд', ROUTE)).toBe(true);
    expect(placeNamedInRoute('Вулкан Авачинский', ROUTE)).toBe(false);
    expect(placeNamedInRoute('Корякский вулкан', ROUTE)).toBe(false);
    expect(placeNamedInRoute('Вилючинский перевал', ROUTE)).toBe(false);
    expect(placeNamedInRoute('Авачинская бухта', ROUTE)).toBe(false);
  });

  it('имя только из общих слов не находится ни из какого маршрута', () => {
    expect(placeNamedInRoute('Перевал', ROUTE)).toBe(false);
    expect(placeNamedInRoute('Экструзия', ROUTE)).toBe(false);
    expect(placeNamedInRoute('Горячие источники', 'Маршрут к горячим источникам')).toBe(false);
  });

  it('одно слово в разных падежах — да; другое слово того же начала — нет', () => {
    expect(sameWord('экструзия', 'экструзию')).toBe(true);
    expect(sameWord('перевал', 'перевала')).toBe(true);
    expect(sameWord('мутновский', 'мутновского')).toBe(true);
    expect(sameWord('авача', 'авачинский')).toBe(false);
    expect(placeNamedInRoute('Авача', ROUTE)).toBe(false);
    // Bugbot #4268: основа «зимн» — начало «зимник», но это другое слово.
    expect(sameWord('зимний', 'зимник')).toBe(false);
    expect(placeNamedInRoute('Зимник', ROUTE)).toBe(false);
    expect(sameWord('таловские', 'таловским')).toBe(true);
    expect(sameWord('источники', 'источникам')).toBe(true);
    // Bugbot #4268: «-ов» у «остров» — не окончание.
    expect(sameWord('остров', 'острова')).toBe(true);
    expect(placeNamedInRoute('Остров Старичков', 'К острову Старичкову')).toBe(true);
  });

  it('список мест: ark_id названных, без повторов', () => {
    const places = [
      { ark_id: 'a1', name: 'Авачинский перевал' },
      { ark_id: 'a2', name: 'Экструзия Верблюд' },
      { ark_id: 'a3', name: 'Вулкан Авачинский' },
      { ark_id: 'a1', name: 'Перевал Авачинский' },
      { ark_id: 'a4', name: 'Долина гейзеров' },
    ];
    expect(placesOpenedByRoutes([ROUTE], places)).toEqual(['a1', 'a2']);
    expect(placesOpenedByRoutes([], places)).toEqual([]);
  });
});

describe('классификатор ленты пишет открытие маршрута уликой', () => {
  it('сводка ленты края: park_route_opening, уровень 0, рождается истёкшей, без зон, имя в заголовке', () => {
    const events = classifyMchsItems('kt-1', 'На Авачинский перевал можно на автомобиле!', NEWS, DEC10.toISOString(), 'https://kamtoday.ru/news/1', 'kamtoday');
    const ev = events.find((e) => e.alert_type === 'park_route_opening');
    expect(ev).toMatchObject({ severity: 0, expires_hours: 0, affected_zones: [], title: `Парк открыл маршрут «${ROUTE}»` });
    expect(ev?.source_id).toMatch(/^kamtoday\/2026-12-10\/r/);
    // Ни закрытия дороги, ни закрытия парка из той же новости.
    expect(events.some((e) => e.alert_type === 'road_closure' || e.alert_type === 'park_closure')).toBe(false);
  });

  it('из ленты МЧС — нет: открытие пишется только из сводок о доступности, как открытие парка', () => {
    const events = classifyMchsItems('m-1', '', NEWS, DEC10.toISOString(), 'https://t.me/mchs41/1', 'tg_mchs');
    expect(events.some((e) => e.alert_type === 'park_route_opening')).toBe(false);
  });

  it('закрытие места без названного парка в соседнем предложении — открытия нет (ревью безопасности #4268)', () => {
    const t = `Приостановлено посещение Авачинского перевала из-за циклона. Сеть природных парков «Вулканы Камчатки» открыла зимний маршрут «${ROUTE}».`;
    const events = classifyMchsItems('kt-3', '', t, DEC10.toISOString(), 'https://kamtoday.ru/news/3', 'kamtoday');
    expect(events.some((e) => e.alert_type === 'park_route_opening')).toBe(false);
  });

  it('закрытие парка в том же тексте сильнее: открытия маршрута нет', () => {
    const t = `Маршруты природного парка «Налычево» закрыты на межсезонье. Природный парк «Налычево» открыл маршрут «${ROUTE}».`;
    const events = classifyMchsItems('kt-2', '', t, DEC10.toISOString(), 'https://kamtoday.ru/news/2', 'kamtoday');
    expect(events.some((e) => e.alert_type === 'park_route_opening')).toBe(false);
    expect(events.some((e) => e.alert_type === 'park_closure')).toBe(true);
  });
});

describe('дорожный канал: пост об открытии маршрута — улика, а не закрытие дороги', () => {
  const at = '2026-12-10T04:19:10+00:00';
  const p = (id: number, text: string, extra: Partial<channel.ChannelPost> = {}): channel.ChannelPost =>
    ({ id: `t.me/pravonarul/${id}`, url: `https://t.me/pravonarul/${id}`, text: `${text}\n\n@pravonarul`, datetime: at, photos: [], ...extra });

  it('пост 19174: закрытием не считается, открытием — да, со своим id и без подписи канала', () => {
    const post = p(19174, CHANNEL_POST);
    expect(channel.classifyRoadChannelPost(post)).toBeNull();
    const ev = channel.classifyRoadChannelOpening(post);
    expect(ev).toMatchObject({
      source_id: 't.me/pravonarul/19174/route-opening', alert_type: 'park_route_opening', severity: 0, expires_hours: 0,
      affected_zones: [], title: `Парк открыл маршрут «${ROUTE}»`,
    });
    expect(ev?.description).not.toMatch(/@pravonarul/);
    expect(ev?.published_at.toISOString()).toBe('2026-12-10T04:19:10.000Z');
  });

  it('закрытие «недорожными» словами в соседнем предложении — ни закрытия дороги, ни открытия (ревью безопасности #4268)', () => {
    const post = p(19194, `Приостановлено посещение маршрутов в природном парке «Налычево» из-за циклона. Природный парк «Налычево» открыл маршрут «${ROUTE}».`);
    expect(channel.classifyRoadChannelPost(post)).toBeNull();
    expect(channel.classifyRoadChannelOpening(post)).toBeNull();
  });

  it('зачёркнутое или склеенное в посте — не открытие; пост без маршрута в кавычках — тоже', () => {
    expect(channel.classifyRoadChannelOpening(p(19190, CHANNEL_POST, { struck: true }))).toBeNull();
    expect(channel.classifyRoadChannelOpening(p(19191, CHANNEL_POST, { gluedBlock: true }))).toBeNull();
    expect(channel.classifyRoadChannelOpening(p(19192, 'Маршрут на Авачинский перевал открыт. Сроки открытия и закрытия маршрута могут быть скорректированы'))).toBeNull();
    expect(channel.classifyRoadChannelOpening(p(19193, CHANNEL_POST, { datetime: 'не дата' }))).toBeNull();
  });
});

// #4566: объявление 24.12 об открытии зимних маршрутов Быстринского парка
// отсеялось словарём молча — ответ прогона показывал `openings: 0`, и
// «объявления не было» не отличалось от «объявление было, словарь его не
// знает». Пропуск остаётся пропуском (места не зеленеют), но называется.
describe('открытие маршрута, которое приём не взял, называется в ответе прогона (#4566)', () => {
  const DEC24 = new Date('2026-12-24T02:00:00Z');
  const BYSTRINSKY = 'Природный парк «Быстринский» открыл зимний маршрут «К озеру Галямаки».';

  it('словарь не знает слов — открытия нет, а пропуск есть: маршрут из кавычек, парк и незнакомые слова', () => {
    expect(detectParkRouteOpening(BYSTRINSKY, DEC24)).toBeNull();
    const gap = parkRouteOpeningGap(BYSTRINSKY, DEC24);
    expect(gap).not.toBeNull();
    expect(gap?.routes).toEqual(['К озеру Галямаки']);
    expect(gap?.parks).toEqual(['bystrinskiy']);
    expect(gap?.unknown_words).toEqual(expect.arrayContaining(['быстринский', 'озеру', 'галямаки']));
    // Слова словаря незнакомыми не называются.
    expect(gap?.unknown_words).not.toEqual(expect.arrayContaining(['открыл', 'маршрут', 'зимний']));
  });

  it('чистая новость 10.12 — открытие, пропуска нет; текст без открытия или с закрытием — ни того ни другого', () => {
    expect(detectParkRouteOpening(CHANNEL_POST, DEC10)).not.toBeNull();
    expect(parkRouteOpeningGap(CHANNEL_POST, DEC10)).toBeNull();
    expect(parkRouteOpeningGap('Природный парк «Быстринский» напоминает о регистрации в МЧС.', DEC24)).toBeNull();
    expect(parkRouteOpeningGap(`${BYSTRINSKY} Остальные маршруты парка закрыты до установления снежного покрова.`, DEC24)).toBeNull();
  });

  it('незнакомые слова: цифры и вопрос — пометкой, подпись своего канала — не слово', () => {
    const words = unknownOpeningWords('Маршрут «К озеру Галямаки» открыт с 10 утра. @pravonarul');
    expect(words).toContain('[знаки вне словаря: цифры, вопрос или иные символы]');
    expect(words).toContain('галямаки');
    expect(words.some((w) => /pravonarul/.test(w))).toBe(false);
    expect(unknownOpeningWords(CHANNEL_POST)).toEqual([]);
  });

  // Объявление 24.12 перечисляло маршруты списком: routeOpeningIn знает только
  // «маршрут «…»», и без своего оборота такой пост снова пропал бы молча.
  it.each([
    ['В Быстринском природном парке уже доступны маршруты «Озеро Галямаки», «Вулкан Дыгерен-Оленгенде».', ['Озеро Галямаки', 'Вулкан Дыгерен-Оленгенде']],
    ['Природный парк «Быстринский» открыл несколько зимних маршрутов: «Озеро Галямаки» и «Димшиканский кордон».', ['Озеро Галямаки', 'Димшиканский кордон']],
    ['Парк «Вулканы Камчатки» сообщает. Открыта часть маршрутов:\n— «Озеро Галямаки»;\n— «Вулкашики».', ['Озеро Галямаки', 'Вулкашики']],
    ['В парке «Налычево» открыты маршруты\n«Озеро Галямаки»\n«Вулкашики»', ['Озеро Галямаки', 'Вулкашики']],
    ['В парке «Налычево» маршруты «Озеро Галямаки», «Вулкашики» открыты.', ['Озеро Галямаки', 'Вулкашики']],
  ])('несколько маршрутов одним списком — пропуск назван, открытием не стал: %s', (text, routes) => {
    expect(detectParkRouteOpening(text, DEC24)).toBeNull();
    expect(parkRouteOpeningGap(text, DEC24)?.routes).toEqual(routes);
  });

  it('имя парка в кавычках маршрутом не называется; регистрация, будущее, отрицание и закрытие — не пропуск', () => {
    expect(parkRouteOpeningGap('Открыты маршруты в парках «Налычево», «Быстринский».', DEC24)).toBeNull();
    expect(parkRouteOpeningGap('В парке «Налычево» открыта регистрация на маршруты «Озеро Галямаки», «Вулкашики».', DEC24)).toBeNull();
    expect(parkRouteOpeningGap('В парке «Налычево» не открыты маршруты «Озеро Галямаки», «Вулкашики».', DEC24)).toBeNull();
    expect(parkRouteOpeningGap('С 15 января в парке «Налычево» открыты маршруты «Озеро Галямаки», «Вулкашики».', DEC24)).toBeNull();
    expect(parkRouteOpeningGap('В парке «Налычево» открыты маршруты «Озеро Галямаки», «Вулкашики». Перевал закрыт.', DEC24)).toBeNull();
    // Нет ни парка справочника, ни сети парков — это не о парке.
    expect(parkRouteOpeningGap('В городском парке открыты маршруты «Озеро Галямаки», «Вулкашики».', DEC24)).toBeNull();
  });

  it('слова знакомы, а оборот нет — причина wording, а не «словарь не знает» без единого слова', () => {
    const text = 'Сеть природных парков «Вулканы Камчатки» открыла маршруты «На Авачинский перевал», «На экструзию Верблюд».';
    const gap = parkRouteOpeningGap(text, DEC24);
    expect(gap?.routes).toEqual(['На Авачинский перевал', 'На экструзию Верблюд']);
    expect(gap?.unknown_words).toEqual([]);
    expect(gap?.reason).toBe('wording');
  });

  it('длинная новость в журнал целиком не идёт: слов не больше предела, остаток — числом', () => {
    const many = Array.from({ length: MAX_UNKNOWN_WORDS + 5 }, (_, i) => `щу${'абвгдежзик'[i % 10]}${'лмнопрстуф'[Math.floor(i / 10)]}`).join(' ');
    const words = parkRouteOpeningGap(`${BYSTRINSKY} ${many}.`, DEC24)?.unknown_words ?? [];
    expect(words).toHaveLength(MAX_UNKNOWN_WORDS + 1);
    expect(words.at(-1)).toMatch(/^\[ещё слов: \d+\]$/);
  });

  const post = (id: number, text: string, extra: { struck?: boolean; datetime?: string } = {}) =>
    ({ id: `t.me/pravonarul/${id}`, url: `https://t.me/pravonarul/${id}`, text, datetime: '2026-12-24T02:00:00+00:00', ...extra });

  it('строка пропуска: пост, причина; зачёркнутый — своей причиной; взятое событие о парке — не пропуск', () => {
    expect(unrecognisedOpeningOf(post(19300, BYSTRINSKY), [])).toMatchObject({
      source_id: 't.me/pravonarul/19300', source_url: 'https://t.me/pravonarul/19300', published_at: '2026-12-24T02:00:00.000Z',
      routes: ['К озеру Галямаки'], reason: 'dictionary',
    });
    expect(unrecognisedOpeningOf(post(19301, CHANNEL_POST.replace(/\s*@pravonarul\s*$/, ''), { struck: true }), []))
      .toMatchObject({ source_id: 't.me/pravonarul/19301', routes: [ROUTE], unknown_words: [], reason: 'struck_or_glued' });
    expect(unrecognisedOpeningOf(post(19300, BYSTRINSKY), [{ alert_type: 'park_closure' }])).toBeNull();
    expect(unrecognisedOpeningOf(post(19300, BYSTRINSKY), [{ alert_type: 'road_closure' }])).not.toBeNull();
    expect(unrecognisedOpeningOf(post(19303, 'Движение по трассе Елизово — Паратунка открыто.'), [])).toBeNull();
    expect(unrecognisedOpeningOf(post(19304, BYSTRINSKY, { datetime: 'не дата' }), [])).toBeNull();
  });

  const page = (name: string, id: number, text: string) =>
    `<div class="tgme_widget_message" data-post="${name}/${id}"><div class="tgme_widget_message_text js-message_text" dir="auto">${text}</div>`
    + '<time datetime="2026-12-24T02:00:00+00:00" class="time">14:00</time></div>';

  it('дорожный канал: пост записан ограничением проезда, а открытие маршрута в нём не взято — пропуск всё равно назван', async () => {
    const text = `${BYSTRINSKY} Проезд по трассе ограничен. Сроки открытия и закрытия маршрута могут быть скорректированы.`;
    const road = await channel.ingestRoadChannelHtml(page('pravonarul', 19305, text));
    expect(road.events.map((e) => e.alert_type)).toEqual(['road_closure']);
    expect(road.unrecognisedOpenings.map((u) => u.routes)).toEqual([['К озеру Галямаки']]);
  });

  it('приём: дорожный канал, турпортал и новостная лента называют пропуск каждый в своём ответе', async () => {
    const road = await channel.ingestRoadChannelHtml(page('pravonarul', 19300, `${BYSTRINSKY}<br/>@pravonarul`));
    expect(road.unrecognisedOpenings.map((u) => [u.source_id, u.routes])).toEqual([['t.me/pravonarul/19300', ['К озеру Галямаки']]]);
    const portal = await ingestVisitkamchatkaChannelHtml(page('visitkamchatka41', 77, BYSTRINSKY), new Date('2026-12-24T03:00:00Z'));
    expect(portal.unrecognisedOpenings.map((u) => u.routes)).toEqual([['К озеру Галямаки']]);
    const news = await ingestNewsFeedXmls([
      `<rss><channel><item><title>Парк открыл зимний маршрут</title><link>https://kamtoday.ru/n/1</link><guid>https://kamtoday.ru/n/1</guid>`
      + `<pubDate>Thu, 24 Dec 2026 02:00:00 GMT</pubDate><description>${BYSTRINSKY}</description></item></channel></rss>`,
    ], 'kamtoday');
    expect(news.unrecognisedOpenings?.map((u) => [u.source_url, u.routes])).toEqual([['https://kamtoday.ru/n/1', ['К озеру Галямаки']]]);
    for (const r of [road, portal, news]) expect(r.events.filter((e) => e.alert_type === 'park_route_opening')).toEqual([]);
  });

  it('ответ прогона: привязка как была, отсеянные — списком без повторов по id поста', () => {
    const gap = unrecognisedOpeningOf(post(19300, BYSTRINSKY), []);
    const bind = { openings: 0, bound: 0, unmatched: [], bound_ids: [], bound_places: [] };
    expect(parkRouteOpeningsReport(bind, [{ unrecognisedOpenings: gap ? [gap] : [] }, { unrecognisedOpenings: gap ? [gap] : [] }, undefined]))
      .toEqual({ ...bind, unrecognised: [gap] });
    expect(parkRouteOpeningsReport({ error: 'нет базы' }, [])).toEqual({ error: 'нет базы', unrecognised: [] });
    expect(parkRouteOpeningsReport(undefined, [{}])).toEqual({ unrecognised: [] });
  });
});

describe('видовка на горе Верблюд — та же территория перевала, что и экструзия (#4566)', () => {
  const places = [
    { ark_id: 'p1', name: 'Авачинский перевал' },
    { ark_id: 'p2', name: 'Экструзия Верблюд' },
    { ark_id: 'p3', name: 'Видовка на горе Верблюд' },
    { ark_id: 'p4', name: 'Вулкан Авачинский' },
    { ark_id: 'p5', name: 'Корякская сопка' },
    { ark_id: 'p6', name: 'Козельский' },
    { ark_id: 'p7', name: 'Кордон «Авачинский»' },
    { ark_id: 'p8', name: 'Видовка на мысе Толстый' },
  ];

  it('имя маршрута само видовку не называет — её добавляет территория перевала', () => {
    expect(placeNamedInRoute('Видовка на горе Верблюд', ROUTE)).toBe(false);
    expect(placesOpenedByRoutes([ROUTE], places)).toEqual(['p1', 'p2', 'p3']);
    expect(placesOpenedByRoutes(['На Авачинский перевал и экструзию Верблюд'], places)).toEqual(['p1', 'p2', 'p3']);
  });

  it('маршрут «Конические дайки Корякского вулкана» и маршруты без перевала территорию перевала не открывают', () => {
    expect(placesOpenedByRoutes(['Конические дайки Корякского вулкана'], places)).toEqual([]);
    expect(placesOpenedByRoutes(['Озеро Галямаки'], places)).toEqual([]);
    expect(placesOpenedByRoutes([], places)).toEqual([]);
  });

  it('вулканы над перевалом, кордон и другие видовки остаются под закрытием парка', () => {
    const opened = placesOpenedByRoutes([ROUTE], places);
    for (const id of ['p4', 'p5', 'p6', 'p7', 'p8']) expect(opened).not.toContain(id);
  });

  it('уже открытые места той же территории повторно не добавляются', () => {
    expect(sameTerritoryPlaces(['p3'], places).sort()).toEqual(['p1', 'p2']);
    expect(sameTerritoryPlaces(['p4'], places)).toEqual([]);
  });
});
