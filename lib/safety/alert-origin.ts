/**
 * Откуда пришла тревога — по её `external_id`, а не по константе.
 *
 * ── Что было ──────────────────────────────────────────────────────────────
 *
 * `lib/safety/current-status.ts` подписывал ЛЮБОЙ ответ строкой
 * `source: 'КБГС РАН'`. При этом `external_alerts` кормят как минимум пять
 * лент: КБГС РАН и ЕГС РАН (сейсмика, Telegram), USGS (сейсмика), МЧС по
 * Камчатскому краю (RSS, VK, MAX — паводки, погода, вулканы, дороги,
 * медведи), NASA FIRMS (пожары), новости правительства края, и ещё ручные
 * записи администратора. Найдено 16.09 сверкой пакета для каталогов MCP:
 * верхней тревогой в тот момент был паводок в Соболевском округе —
 * сообщение МЧС, — и инструмент `safety_status` подписал его «Источник:
 * КБГС РАН». Ярлык без производителя (§4.0, §10.09): сейсмологи не
 * предупреждают о паводках.
 *
 * ── Правило ───────────────────────────────────────────────────────────────
 *
 * Происхождение выводится из `external_id`, который каждая лента пишет по
 * своей форме (`t.me/kbgsras/6680`, `usgs/…`, `firms/…`, `mchs/…`,
 * `vk.com/mchs_kamchatka/…`, `max/…`, `kamgov/…`, `visitkamchatka/…`,
 * `manual-…`). Формы собраны из кода лент (`lib/services/safety/
 * seismic-parser.ts`, `wildfire-firms.ts`, `app/api/admin/external-alerts`),
 * и сторож `tests/unit/alert-origin.test.ts` требует, чтобы каждая из них
 * узнавалась. Префиксы новостных лент он читает из `NEWS_FEED_PREFIXES`
 * самого классификатора: ручная перепись 17.09 пропустила `visitkamchatka`,
 * и 18.09 тревога с него ушла агентам как «источник не записан».
 *
 * Неузнанная форма — `null`, и текст говорит «источник не записан».
 * Подставлять ближайший правдоподобный нельзя: это и была прежняя ошибка.
 */

export interface AlertOrigin {
  /** Короткий ключ ленты — совпадает с `source_key` в source-health, где есть. */
  key: string;
  /** Как назвать человеку. */
  label: string;
}

interface OriginRule {
  test: (externalId: string, sourceUrl: string) => boolean;
  origin: AlertOrigin | ((externalId: string) => AlertOrigin);
}

const MCHS = 'МЧС России по Камчатскому краю';

/**
 * Строка «статус парка не известен» — вывод Ведара, а не пост ленты
 * (lib/services/safety/park-reopening.ts): закрытие на межсезонье истекло, а
 * сводки об открытии не было. Её `source_url` — адрес той сводки о закрытии,
 * поэтому правило стоит ПЕРВЫМ: по адресу поста в MAX строка иначе сошла бы
 * за ленту MAX, а без правила подписывалась «источник не записан».
 */
export const PARK_UNKNOWN_ID_PREFIX = 'park-unknown/';

/**
 * Форма `external_id`, которую пишет классификатор лент: «kamtoday/t1a2b»,
 * «visitkamchatka/2026-11-20/t9z». Ручная запись (`manual-…`) и строка с id
 * чужой формы под неё не подходят — их ставил человек или другой путь, и
 * сводка ленты их не снимает. Строкой, а не регэкспом: SQL судит той же
 * формой (PARK_SCOPED_SQL), что и код (parkHoldSkip).
 */
export const FEED_ID_PATTERN = '^[a-z][a-z0-9_.]*(?:/\\d{4}-\\d{2}-\\d{2})?/t[0-9a-z]+$';

/**
 * Смена авиационного кода вулкана — событие, которое Ведар строит сам из
 * опроса KVERT (lib/services/safety/kvert-color-alerts.ts). Префикс живёт
 * здесь, а производитель его импортирует: 04.12 верхняя тревога края «KVERT:
 * Шивелуч — авиационный код красный» ушла агентам как «источник не записан»
 * (#4128) — производитель появился, а правила происхождения у него не было.
 * Третий такой случай после турпортала (18.09) и VK МЧС (25.09).
 */
export const KVERT_ACC_ID_PREFIX = 'kvert-acc/';

const RULES: readonly OriginRule[] = [
  { test: (id) => id.startsWith(PARK_UNKNOWN_ID_PREFIX), origin: { key: 'park_unknown', label: 'Ведар: вывод из сводок о закрытии парка' } },
  // Ключ совпадает с ключом крона опроса в реестре (`kvert-acc`).
  { test: (id) => id.startsWith(KVERT_ACC_ID_PREFIX), origin: { key: 'kvert-acc', label: 'KVERT, ИВиС ДВО РАН (авиационный код вулкана)' } },
  { test: (id) => id.startsWith('t.me/kbgsras/'),  origin: { key: 'kbgsras',  label: 'КБГС РАН' } },
  { test: (id) => id.startsWith('t.me/eqkam/'),    origin: { key: 'eqkam',    label: 'КФ ФИЦ ЕГС РАН (EQKam)' } },
  // Таблица землетрясений с главной emsd.ru (24.09). Ключ совпадает с
  // source_key в source-health, как требует шапка интерфейса.
  { test: (id) => id.startsWith('www.emsd.ru/eq/'), origin: { key: 'emsd_quakes', label: 'КФ ФИЦ ЕГС РАН (emsd.ru)' } },
  { test: (id) => id.startsWith('usgs/'),          origin: { key: 'usgs',     label: 'USGS' } },
  { test: (id) => id.startsWith('firms/'),         origin: { key: 'firms',    label: 'NASA FIRMS' } },
  // Предупреждения Росгидромета структурой (08.10, lib/services/safety/meteoalert).
  { test: (id) => id.startsWith('meteoalert/'),    origin: { key: 'meteoalert', label: 'Росгидромет (meteoalert.meteoinfo.ru)' } },
  { test: (id) => id.startsWith('mchs/'),          origin: { key: 'mchs_rss', label: MCHS } },
  // VK: в базу уходит id события `vk_mchs/<день>/t…` (VK_MCHS_PREFIX), а не
  // id поста — 25.09 все тревоги МЧС из VK подписывались «источник не записан».
  // Прежняя форма оставлена для старых строк.
  { test: (id) => id.startsWith('vk_mchs/') || id.startsWith('vk.com/mchs_kamchatka/'), origin: { key: 'vk_mchs', label: `${MCHS} (VK)` } },
  {
    test: (id, url) => id.startsWith('max_mchs/') || id.startsWith('max/') || /^https?:\/\/max\.ru\//.test(url),
    origin: { key: 'max_mchs', label: `${MCHS} (MAX)` },
  },
  { test: (id) => id.startsWith('kamgov/'),        origin: { key: 'kamgov',   label: 'Правительство Камчатского края' } },
  // Пересказ сводки Минтура в СМИ (#2064): kamgov.ru закрыт, владелец выбрал
  // kamtoday.ru. Подпись — СМИ, а не министерство: пересказ может разойтись
  // с оригиналом, и человек должен видеть, чьи это слова.
  { test: (id) => id.startsWith('kamtoday/'),      origin: { key: 'kamtoday', label: 'kamtoday.ru — пересказ сводки Минтура' } },
  // Турпортал края (NEWS_FEED_SOURCES, optional). Пропущен переписью 17.09:
  // 18.09 верхняя тревога «пепловый выброс Шивелуча» шла с него и получала
  // «источник не записан». Теперь префиксы читает из кода сам сторож.
  { test: (id) => id.startsWith('visitkamchatka/'), origin: { key: 'visitkamchatka', label: 'Турпортал Камчатского края (visitkamchatka.ru)' } },
  { test: (id) => id.startsWith('manual-'),        origin: { key: 'manual',   label: 'ручная запись администратора Ведара' } },
  // Дорожный канал (10.10, road-channel): СМИ, а не ведомство — канал
  // пересказывает управление автодорог, и подпись говорит, чьи это слова.
  // Сам документ, если найден, идёт отдельным «основанием».
  { test: (id) => id.startsWith('t.me/pravonarul/'), origin: { key: 'pravonarul', label: 'Telegram-канал «Право на Руль» (дороги)' } },
  // Любой другой Telegram-канал: имя канала — факт из id, не догадка.
  {
    test: (id) => /^t\.me\/[^/]+\//.test(id),
    origin: (id) => ({ key: 'telegram', label: `Telegram-канал @${id.split('/')[1]}` }),
  },
];

export function alertOrigin(externalId: string | null | undefined, sourceUrl?: string | null): AlertOrigin | null {
  const id = (externalId ?? '').trim();
  const url = (sourceUrl ?? '').trim();
  if (!id && !url) return null;
  for (const rule of RULES) {
    if (rule.test(id, url)) {
      return typeof rule.origin === 'function' ? rule.origin(id) : rule.origin;
    }
  }
  return null;
}

/** Строка для человека, когда происхождение не узнано. Одна на все случаи. */
export const UNKNOWN_ORIGIN_TEXT = 'источник не записан';

/**
 * Автоматические ленты, из которых складывается обстановка по краю, — для
 * ответа «по краю целиком», где верхняя тревога одна, а лент много.
 * Ручные записи и безымянные Telegram-каналы сюда не входят: это не ленты.
 */
export const SAFETY_FEEDS: readonly string[] = [
  'КБГС РАН и КФ ФИЦ ЕГС РАН (сейсмика)',
  'USGS (сейсмика)',
  'KVERT, ИВиС ДВО РАН (авиационные коды вулканов)',
  `${MCHS} (RSS, VK, MAX)`,
  'NASA FIRMS (пожары)',
  'Росгидромет (предупреждения о погоде)',
  'Правительство Камчатского края (новости)',
  'Турпортал Камчатского края visitkamchatka.ru (новости о безопасности)',
];
