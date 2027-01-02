/**
 * Seismic Parser — парсит данные КБГС РАН из публичных каналов
 * Источники: t.me/s/kbgsras, t.me/s/eqkam
 *
 * Формат external_alerts:
 *   alert_type: 'volcanic_eruption' | 'earthquake' | 'seismic_bulletin' | 'ash_cloud'
 *   severity:   0=info, 1=warning, 2=critical, 3=emergency
 *   affected_zones: ['avachinsky','northern','eastern','western']
 */

import { detectParkClosure, detectParkReopening, detectParkPartialOpening, detectParkRouteOpening, parkClosureHours, parkRouteOpeningTitle, PARK_CLOSURE_DEFAULT_HOURS, unrecognisedOpeningOf, type UnrecognisedRouteOpening } from '@/lib/safety/park-closure';
import { withoutOpeningScheduleTerms } from '@/lib/safety/schedule-terms';
import { LIMITED_VISIBILITY_RE, PAST_CLOSURE_RE, withoutPastClosure } from '@/lib/safety/past-closure';
import { query } from '@/lib/database';
import { textFromEscapedHtml } from '@/lib/services/safety/kvert-vona';
import { zonesForEpicenter, distanceKm, PETROPAVLOVSK } from '@/lib/services/safety/seismic-zones';
import { parseEmsdQuakes, EMSD_HOME_URL, type EmsdQuakeTable } from '@/lib/services/safety/emsd-quakes';
import { decodeHtmlEntities } from '@/lib/html/entities';
import { stripTags } from '@/lib/html/text';
import { appendSafetyEvent, hashPayload } from '@/lib/safety/ledger';
import { BAN_AUDIENCE, BAN_VERB } from '@/lib/services/safety/tourist-ban';
import { isMarineHeadline, isMarineWarningLifted, withoutDeniedMarine } from '@/lib/safety/marine-alert';
import { datedWarningHours, DATED_WARNING_TYPES, namedDayEnded, untilWarningMatch } from '@/lib/safety/dated-warning';
import { warningSystemTest, warningTestHours } from '@/lib/safety/warning-system-test';
import { isPastForecast, isWarningEnded } from '@/lib/safety/resolution-notice';
import { KRAI_SOUTH_ZONE, namesKraiSouth } from '@/lib/safety/krai-south';
import { KRAI_COMMANDER_ZONE, KRAI_FAR_ZONES, KRAI_KORYAK_ZONE } from '@/lib/safety/krai-far';
import { KRAI_WIDE_ZONES } from '@/lib/safety/alert-zones';
import { KURIL_NORTH_ZONE } from '@/lib/safety/kuril-north';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { MAX_HYPOCENTER_DEPTH_KM } from '@/lib/services/safety/shaking';
import { citeBulletin, parseBulletinPeriod, roadBannerTitle } from '@/lib/safety/mchs-bulletin';
import { sentencesOf } from '@/lib/safety/alert-sentences';
import { APPROACH_TITLE_RE } from '@/lib/safety/approach-title';

// ── Типы ─────────────────────────────────────────────────────────────────

export interface SeismicEvent {
  source_id: string;        // t.me/kbgsras/6680
  source_url: string;
  published_at: Date;
  /**
   * Дата публикации не пришла с постом и подставлена временем чтения (MAX,
   * ingestMaxItems). Такая дата не подтверждает сводку: повтор не сдвигает
   * last_published_at, и «сообщение от» не называет днём поста день нашего
   * чтения (ревью 06.11).
   */
  published_at_inferred?: boolean;
  alert_type: 'volcanic_eruption' | 'earthquake' | 'seismic_bulletin' | 'ash_cloud' | 'info' | 'tsunami_warning' | 'flood' | 'fire_danger' | 'road_closure' | 'weather' | 'avalanche' | 'landslide' | 'bear' | 'park_closure' | 'park_reopening' | 'park_route_opening' | 'warning_test';
  severity: 0 | 1 | 2 | 3;
  title: string;
  description: string;
  affected_zones: string[];
  /**
   * Слаги парков (parks.slug): закрытых — у park_closure (#2133), открытых —
   * у park_reopening (06.11), названных рядом с открытием маршрута — у
   * park_route_opening (#4266; сеть парков — пусто).
   */
  affected_parks?: string[];
  // Для землетрясений
  magnitude?: number;
  depth_km?: number;
  epicenter?: string;
  lat?: number;
  lng?: number;
  // Для вулканов
  volcano_name?: string;
  /**
   * Охват вулканической тревоги (`external_alerts.volcano_scope`, 1301):
   * `named` — запрет подходить, красит сам вулкан и места, привязанные к нему
   * поимённо; нет поля — `ring`, кольцо 25 км у извержения.
   */
  volcano_scope?: 'ring' | 'named';
  ash_height_m?: number;
  ash_direction?: string;
  expires_hours: number;
}

/**
 * Глубина очага, которую можно записать в external_alerts.depth_km (28.11,
 * #3904): конечное число в (0; MAX_HYPOCENTER_DEPTH_KM]. Всё прочее — null,
 * «не знаем»: у USGS бывают 0, отрицательные и очень большие значения, и
 * глубиной они не являются. Единственное место, решающее, что записать.
 */
export function depthKmForStorage(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (v <= 0 || v > MAX_HYPOCENTER_DEPTH_KM) return null;
  return v;
}

export interface ParseResult {
  events: SeismicEvent[];
  inserted: number;
  skipped: number;
  errors: string[];
  /**
   * Сколько СЫРЫХ постов дал источник до классификации (для сторожа здоровья
   * источников: канал жив, если прислал хоть что-то, даже если ни один пост не
   * оказался угрозой). Заполняют VK/MAX; у остальных может быть undefined.
   */
  rawItems?: number;
  /** Открытия маршрутов парков, которые приём не взял (#4566), — в ответ прогона. */
  unrecognisedOpenings?: UnrecognisedRouteOpening[];
}

// ── Карта вулканов → зоны Камчатки ───────────────────────────────────────

/** Весь край — четыре зоны и метки дальних округов (lib/safety/alert-zones.ts). */
const ALL_ZONES = KRAI_WIDE_ZONES;

/**
 * Охват угрозы цунами без названного округа — весь край и Северные Курилы
 * (16.10, lib/safety/kuril-north.ts). Погодные сводки края о Парамушире не
 * говорят, а волна от камчатского землетрясения — да: Северо-Курильск в
 * 1952-м. Пропущенное цунами дороже ложного (правило цунами ниже).
 */
export const TSUNAMI_WIDE_ZONES: readonly string[] = [...ALL_ZONES, KURIL_NORTH_ZONE];

/**
 * Текст, который САМ объявляет себя общекраевым. Это данные, а не умолчание:
 * «по Камчатскому краю ожидается штормовой ветер» накрывает и город, и
 * вулканы — по слову источника, не по нашей догадке. Проверяется ПОСЛЕ
 * вулканов и округов: «по краю… в Соболевском округе» — про Соболевский.
 */
// `\b` здесь нельзя: в JS без флага u граница слова считается по [A-Za-z0-9_],
// и после кириллицы её нет никогда — `/краю\b/` не совпадёт с «по краю».
const KRAI_WIDE_RE = /по\s+(?:всему\s+)?камчатскому\s+краю|по\s+всему\s+краю|по\s+краю(?![а-яё])|на\s+(?:всей\s+)?территории\s+(?:всего\s+)?края/i;

const VOLCANO_ZONES: Record<string, string[]> = {
  'шивелуч':    ['northern'],
  'ключевской': ['northern'],
  'безымянный': ['northern'],
  'камень':     ['northern'],
  'толбачик':   ['northern'],
  'авачинский': ['avachinsky'],
  'корякский':  ['avachinsky'],
  'козельский': ['avachinsky'],
  'мутновский': ['avachinsky'],
  'горелый':    ['avachinsky'],
  'вилючинский':['avachinsky'],
  'карымский':  ['eastern'],
  'малый семячик': ['eastern'],
  'кроноцкий':  ['eastern'],
  'узон':       ['eastern'],
  // Жупановский — вулкан парка «Налычево» (1248), у его места и у всего
  // Налычева район «Авачинская», а пепел и паводки сходят и на восток, к
  // Кроноцкому заливу. Только «eastern» значило, что сводка о вулкане не
  // доходит до его же карточки (карт-бланш владельца 16.10).
  'жупановский':['eastern', 'avachinsky'],
  // Кроноцкий заповедник: сводка Минтура 06.08 не рекомендовала «район вулкана
  // Крашенинникова» — имени не было в карте, зона терялась.
  'крашенинникова': ['eastern'],
  'ичинский':   ['western'],
  // Алаид и Эбеко — Северные Курилы (Сахалинская область), а не «северная»
  // зона края: сводка о них красила бы Ключи и Усть-Камчатск
  // (lib/safety/kuril-north.ts, 16.10).
  'алаид':      [KURIL_NORTH_ZONE],
  'эбеко':      [KURIL_NORTH_ZONE],
};

// ── Парсер Telegram-канала ────────────────────────────────────────────────

async function fetchTelegramChannel(channel: string): Promise<string> {
  const url = `https://t.me/s/${channel}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; KamchatourBot/1.0)',
      'Accept-Language': 'ru-RU,ru;q=0.9',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

function extractMessages(html: string): Array<{ id: string; text: string; datetime: string }> {
  const messages: Array<{ id: string; text: string; datetime: string }> = [];

  // Извлекаем блоки сообщений
  const msgRegex = /<div class="tgme_widget_message_wrap[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/g;
  const textRegex = /class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/;
  const dateRegex = /href="https:\/\/t\.me\/([^/]+)\/(\d+)"[^>]*><time[^>]+datetime="([^"]+)"/;

  const html2 = html;
  // Ищем все message_date для ID и времени
  const allDates = [...html.matchAll(/href="https:\/\/t\.me\/([^/]+)\/(\d+)"[^>]*><time[^>]+datetime="([^"]+)"/g)];
  const allTexts = [...html.matchAll(/class="tgme_widget_message_text js-message_text[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?:<\/div>|<a class)/g)];

  for (let i = 0; i < Math.min(allDates.length, 50); i++) {
    const dateMatch = allDates[i];
    const textMatch = allTexts[i];

    if (!dateMatch || !textMatch) continue;

    const channel = dateMatch[1];
    const msgId   = dateMatch[2];
    const datetime = dateMatch[3];
    const rawHtml  = textMatch[1];

    // Стрипаем HTML теги
    // Разворот — один проход (lib/html/entities). Текст сейсмосводки уходит
    // туристу; цепочка разворачивала его дважды.
    const text = decodeHtmlEntities(
      stripTags(rawHtml.replace(/<br\s*\/?>/gi, '\n')),
    ).trim();

    if (!text || text.length < 20) continue;

    messages.push({
      id: `t.me/${channel}/${msgId}`,
      text,
      datetime,
    });
  }

  return messages;
}

// ── Дорожные ограничения ──────────────────────────────────────────────────
// Закрытие проезда / пропускной режим / перекрытие дорог к туристическим
// местам. Категория появилась после пропущенной новости о пропусках к
// Вилючинскому перевалу и закрытии проезда к Вачкажцу (июль 2026): все
// прежние категории были природными, дорожные ограничения отбрасывались.
// Предпоследняя альтернатива ловит естественный русский порядок «глагол→предмет»
// («Временно ограничено движение...» из суточной сводки ГУ МЧС в ВК/МАХ) —
// прежний паттерн требовал «предмет→глагол» и такую формулировку пропускал.
// Последняя — отглагольное существительное: «Остаются ОГРАНИЧЕНИЯ для
// пассажирского транспорта на ДОРОГЕ мыс Левашова — посёлок Октябрьский»
// (сводка 29.07). Ни один прежний вариант её не брал: между «ограничениями» и
// «дорогой» стоит предмет ограничения, а слова «проезд»/«движение» в строке нет
// вовсе. Проверено на живой сводке — до правки detectRoadRestriction отдавал null.

//
// «Проезд по дороге Усть-Большерецк – Октябрьский (участок 115–128 км)
// разрешён только дорожной технике, автомобилям с продуктами…» (сводка Минтура
// 12.11): для туриста дорога закрыта, но ни «закрыт», ни «ограничен» в строке
// нет — пункт отбрасывался. Альтернатива «проезд … разрешён только».
const ROAD_RESTRICTION_RE =
  /(?:проезд|движени|въезд)[а-яё]*[\s\S]{0,160}?разреш[её]н[а-яё]*\s+только|закрыт[а-яё]*\s+(?:проезд|дорог|движени)|(?:проезд|движени|дорог|доступ)[а-яё]*[\s\S]{0,120}?(?:закрыт|ограничен|перекрыт)|проезд[а-яё]*[\s\S]{0,120}?по\s+пропуск|пропускн[а-яё]+\s+режим|перекрыт[а-яё]*\s+(?:дорог|проезд|движени)|(?:ограничен|закрыт|перекрыт)[а-яё]*\s+(?:проезд|движени)|ограничени[а-яё]*[\s\S]{0,80}?(?:автодорог|дорог|проезд|движени)|(?:закрыт|перекрыт)[а-яё]*[\s\S]{0,40}?маршрут|маршрут[а-яё]*[\s\S]{0,60}?(?:закрыт|перекрыт)|перекрыти[а-яё]*[\s\S]{0,40}?маршрут/i;

/**
 * Дорога повреждена, но формально не закрыта: «размыв дороги, образовался
 * овраг — передвижение осложнено и небезопасно» (Авачинский перевал),
 * «зафиксирован подмыв у моста» (Палана — аэропорт). Сводка Минтура 29.10
 * называла три дороги, и две из трёх прежнее правило не брало: в строке нет
 * ни «закрыт», ни «ограничен». Жёлтый уровень, как у пропускного режима.
 * Починенное — не повреждение: «движение восстановлено», «размыв устранён».
 */
const ROAD_DAMAGE_RE = /размы[вт][а-яё]*\s+(?:дорог|дорожн|полотн|участк)|подмы[вт][а-яё]*\s+(?:у\s+)?(?:мост|дорог|опор|полотн)|передвижени[а-яё]*\s+(?:по\s+[а-яё]+\s+)?осложнен/i;
const ROAD_REPAIRED_RE = /восстановлен[а-яё]*\s+(?:движени|проезд)|(?:движени|проезд)[а-яё]*\s+(?:полностью\s+)?восстановлен|устранен|ликвидирован[а-яё]*\s+(?:размыв|подмыв)/i;

/**
 * «Сроки открытия и закрытия» в новости об открытии (10.12) вырезаются до
 * проверки: `withoutOpeningScheduleTerms`, lib/safety/schedule-terms.ts. Без
 * названного открытия текст судится вместе с парой, как раньше.
 */
export function detectRoadRestriction(raw: string): { severity: 1 | 2 } | null {
  const text = withoutOpeningScheduleTerms(raw);
  if (!ROAD_RESTRICTION_RE.test(text)) {
    if (ROAD_DAMAGE_RE.test(text) && !ROAD_REPAIRED_RE.test(text)) return { severity: 1 };
    return null;
  }
  // Полное закрытие — красный уровень, ограничение/пропуска — жёлтый
  // «Разрешён только дорожной технике / служебным» — для туриста та же
  // закрытая дорога, а не пропускной режим, в который можно вписаться.
  // Закрытие «ранее» уровня не поднимает; закрытие сегодня в том же тексте
  // («остальная часть по-прежнему закрыта») — поднимает, как раньше.
  const now = withoutPastClosure(text);
  const severity: 1 | 2 = /закрыт|перекрыт|разреш[её]н[а-яё]*\s+только/i.test(now) ? 2 : 1;
  return { severity };
}

/**
 * Закрытие дороги только в прошедшем времени (#3933, 01.12).
 *
 * Лента 29.11: «Движение было закрыто в связи с ограниченной видимостью,
 * снежными осадками, сильным ветром и метелью» стояло активным дорожным
 * предупреждением до 5 декабря — рядом с «На Камчатке возобновлено движение
 * на закрытом ранее участке дороги „Анавгай — Палана“» за тот же день. Строка
 * — пояснение внутри новости об открытии, а не закрытие сегодня. Неделю она
 * держала маршрут «Зимник Анавгай — Тигиль» на «Не сегодня».
 *
 * Прошедшим считается текст, где закрытие названо только в прошлом —
 * «было закрыто», «было временно ограничено», «закрытый ранее», — а после
 * вырезания этих оборотов (и «ограниченной видимостью»: это о погоде, не о
 * дороге) ограничения не остаётся. И текст — о дороге: «Доступ к вулкану
 * Шивелуч был ограничен» под правило не попадает. Любой знак сегодняшнего или ещё не
 * кончившегося закрытия делает текст НЕ прошедшим: «по-прежнему», «до сих
 * пор», «остаётся», «сегодня», «на неопределённый срок», «проезд запрещён»,
 * «об открытии сообщим», «будет открыто после расчистки» и любое «до …»
 * («до утра», «до десяти утра», «до улучшения погоды»). «До» ловится и в
 * «дороге до Паратунки» — тогда срок прежний, неделя: ошибка в эту сторону —
 * лишнее предупреждение, в обратную — снятое настоящее закрытие.
 *
 * Важность прошедшее время не понижает: «движение было закрыто в 14:00»
 * бывает и сегодняшним закрытием, а при сомнении — запрет. Понижается только
 * срок: сутки, а не неделя (`PAST_ROAD_CLOSURE_HOURS`, как у дорожного канала
 * без срока в тексте — lib/services/safety/road-channel). Строка остаётся
 * предупреждением и в посте об открытии: какая из двух новостей сегодня верна,
 * по тексту не понять, и вердикт маршрута при обеих говорит «статус дороги не
 * подтверждён» (`roadBanUnconfirmedReason`, lib/routes/go-verdict.ts).
 */
const PAST_TENSE_CLOSURE_RE = /был[аио]?\s+(?:временно\s+)?(?:закрыт|ограничен|перекрыт)[а-яё]*/i;
const PAST_TENSE_CLOSURE_ALL_RE = /был[аио]?\s+(?:временно\s+)?(?:закрыт|ограничен|перекрыт)[а-яё]*/gi;
const PAST_CLOSURE_ONE_RE = new RegExp(PAST_CLOSURE_RE.source, 'i');
const CLOSURE_STILL_HOLDS_RE = /по-прежнему|до\s+сих\s+пор|оста[её]тся|сохраня[её]тся|продолжа[её]т|пока\s+не|сегодня|сейчас|в\s+настоящее\s+время|на\s+данный\s+момент|неопредел[её]нн|запрещ|сообщ|будет\s+(?:открыт|возобновл|снят)|после\s+(?:расчистк|улучшени|стабилизаци|нормализаци)|(?:^|[^а-яё])до\s/i;
const STILL_CLOSED_WORD_RE = /закрыт|перекрыт|ограничен|разреш[её]н[а-яё]*\s+только|пропуск/i;
/** Текст о дороге: правило прошедшего закрытия — только для дорог. */
const PAST_CLOSURE_ROAD_WORD_RE = /дорог|трасс|зимник|движени|проезд|участ|перевал|мост|переправ/i;

/** Срок дорожного предупреждения, где закрытие названо только в прошлом. */
export const PAST_ROAD_CLOSURE_HOURS = 24;

export function isPastOnlyRoadClosure(text: string): boolean {
  if (!PAST_CLOSURE_ROAD_WORD_RE.test(text)) return false;
  if (!PAST_TENSE_CLOSURE_RE.test(text) && !PAST_CLOSURE_ONE_RE.test(text)) return false;
  if (CLOSURE_STILL_HOLDS_RE.test(text)) return false;
  const rest = text
    .replace(PAST_TENSE_CLOSURE_ALL_RE, ' ')
    .replace(PAST_CLOSURE_RE, ' ')
    .replace(LIMITED_VISIBILITY_RE, ' ');
  return !ROAD_RESTRICTION_RE.test(rest) && !STILL_CLOSED_WORD_RE.test(rest);
}

/** Срок дорожного предупреждения: неделя, а закрытие только в прошлом — сутки. */
export function roadClosureHours(text: string): number {
  return isPastOnlyRoadClosure(text) ? PAST_ROAD_CLOSURE_HOURS : 24 * 7;
}

// ── Классификатор событий ─────────────────────────────────────────────────

export function classifyMessage(id: string, text: string, datetime: string): SeismicEvent | null {
  const t = text.toLowerCase();
  const publishedAt = new Date(datetime);

  // ── Вулканический выброс ───────────────────────────────────────────────

  const eruptionPatterns = [
    /(?:на )?вулкан[е]?\s+([\wА-Яа-яЁё-]+).*(?:пепловый выброс|пепловое облако|извержение)/i,
    /(?:пепловый выброс|извержение).*вулкан[а]?\s+([\wА-Яа-яЁё-]+)/i,
    /вулкан\s+([\wА-Яа-яЁё-]+)\s*\.?\s*\d/i,
  ];

  for (const pattern of eruptionPatterns) {
    const match = text.match(pattern);
    if (match) {
      const volcanoRaw = match[1].toLowerCase().trim();
      const volcanoName = volcanoRaw.charAt(0).toUpperCase() + volcanoRaw.slice(1);

      // Высота пепла
      const heightMatch = text.match(/(\d[\d\s]*)\s*м\s*над\s+уровнем\s+моря/i);
      const ashHeightM = heightMatch ? parseInt(heightMatch[1].replace(/\s/g, '')) : undefined;

      // Направление пепла
      const dirMatch = text.match(/(?:ушло|пепловое облако)[^.]*?(северо-[а-яё]+|юго-[а-яё]+|северо[а-яё]+|юго[а-яё]+|север|юг|восток|запад)/i);
      const ashDirection = dirMatch ? dirMatch[1] : undefined;

      const zones = VOLCANO_ZONES[volcanoRaw] ?? ['avachinsky'];
      const severity: 0 | 1 | 2 | 3 = ashHeightM !== undefined
        ? ashHeightM >= 10000 ? 3
          : ashHeightM >= 7000 ? 2
          : ashHeightM >= 4000 ? 1 : 0
        : 1;

      return {
        source_id: id,
        source_url: `https://${id}`,
        published_at: publishedAt,
        alert_type: 'volcanic_eruption',
        severity,
        title: `Извержение вулкана ${volcanoName}${ashHeightM ? ` — высота ${(ashHeightM / 1000).toFixed(1)} км` : ''}`,
        description: text.slice(0, 600),
        affected_zones: zones,
        volcano_name: volcanoName,
        ash_height_m: ashHeightM,
        ash_direction: ashDirection,
        expires_hours: severity >= 2 ? 48 : 24,
      };
    }
  }

  // ── Официальное предупреждение о цунами ──────────────────────────────
  // КБГС публикует "Угроза цунами объявлена" / "Отбой цунами-угрозы"
  // Проверяется ДО парсинга магнитуды — официальный статус важнее порога M6+.
  // Реальный случай: M5.8 + M5.3 → официальное предупреждение МЧС/112 → цунами-угроза.

  // «Угрозы нет» (tsunamiStatus → no_threat) — не предупреждение: ветка
  // пропускается, и пост идёт дальше, к разбору магнитуды, — обычно это
  // сообщение о самом толчке.
  const tsunami = /угроза\s+цунами|предупреждение\s+о\s+цунами|tsunami\s+warning|цунами\s+объявлен/i.test(t)
    ? tsunamiStatus(text)
    : null;
  if (tsunami === 'warning' || tsunami === 'all_clear') {
    const isAllClear = tsunami === 'all_clear';
    return {
      source_id: id,
      source_url: `https://${id}`,
      published_at: publishedAt,
      alert_type: isAllClear ? 'info' : 'tsunami_warning',
      severity: isAllClear ? 0 : 3,
      title: isAllClear
        ? 'Отбой угрозы цунами — Камчатка'
        : 'УГРОЗА ЦУНАМИ — официальное предупреждение КБГС',
      description: text.slice(0, 600),
      // Весь край, с метками дальних округов (16.10, #83). Четыре зоны здесь
      // стояли буквами, и угроза цунами не доходила до Командор: Арка
      // Стеллера с 1288 в районе «commander», а он зоной не назван, —
      // и до Корякского берега, если у места район вне четвёрки. Отбой —
      // тем же местам, что и угроза.
      // Северные Курилы — тоже (TSUNAMI_WIDE_ZONES, 16.10).
      affected_zones: [...TSUNAMI_WIDE_ZONES],
      expires_hours: isAllClear ? 1 : 48,
    };
  }

  // ── Землетрясение ─────────────────────────────────────────────────────

  const eqPatterns = [
    /землетрясение[^.]*(?:с\s+)?(?:максимальной\s+)?магнитуд[оуы][йей]?\s*(?:ML\s*[=]?\s*|M\s*[=]?\s*|MW\s*=\s*)?(\d+\.?\d*)/i,
    /ML\s*=?\s*(\d+\.?\d*)/i,
    /MW\s*=?\s*(\d+\.?\d*)/i,
    /M\s*=?\s*(\d+\.?\d*)\s/i,
  ];

  for (const pattern of eqPatterns) {
    const match = text.match(pattern);
    if (match) {
      const mag = parseFloat(match[1]);
      if (isNaN(mag) || mag < 1) continue;

      // Эпицентр
      const epicenterMatch = text.match(
        /(?:на\s+юге|на\s+севере|к\s+востоку|к\s+западу|восточнее|южнее|севернее|западнее)[^,.]{0,80}/i
      ) || text.match(/г\.\s*Петропавловск-Камчатский/i);
      const epicenter = epicenterMatch ? epicenterMatch[0].trim().slice(0, 100) : 'Камчатка';

      // Зоны
      const zones = ['avachinsky'];
      if (/северо?|ключевск|парамушир/i.test(text)) zones.push('northern');
      if (/восток|кроноцк|карымск/i.test(text)) zones.push('eastern');

      // Бюллетень (не одиночное событие) — severity всегда 0 (информация, не угроза)
      const isBulletin = /за неделю|сейсмическая обстановка|по состоянию на/i.test(text);
      const severity: 0 | 1 | 2 | 3 = isBulletin ? 0 : severityForMagnitude(mag);

      return {
        source_id: id,
        source_url: `https://${id}`,
        published_at: publishedAt,
        alert_type: isBulletin ? 'seismic_bulletin' : 'earthquake',
        severity,
        title: isBulletin
          ? `Сейсмобюллетень КБГС — до ML ${mag}`
          : `Землетрясение ML ${mag} — ${epicenter.slice(0, 50)}`,
        description: text.slice(0, 600),
        affected_zones: [...new Set(zones)],
        magnitude: mag,
        epicenter,
        expires_hours: isBulletin ? 24 * 7 : severity >= 2 ? 48 : 24,
      };
    }
  }

  // ── Дорожные ограничения (закрытие проезда, пропускной режим) ─────────
  const road = detectRoadRestriction(text);
  if (road) {
    return {
      source_id: id,
      source_url: `https://${id}`,
      published_at: publishedAt,
      alert_type: 'road_closure',
      severity: road.severity,
      title: text.split('\n')[0].slice(0, 200) || 'Ограничение проезда',
      description: text.slice(0, 800),
      affected_zones: mchs_zones(text),
      expires_hours: roadClosureHours(text),
    };
  }

  return null;
}

// ── Цунами: угроза, отбой или «угрозы нет» (24.09) ─────────────────────────
//
// Два классификатора (КБГС и МЧС) решали это по-разному, и оба ошибались в
// сторону ТРЕВОГИ:
//
//   МЧС  — любое слово «цунами» давало tsunami_warning с важностью 3. После
//          каждого заметного толчка МЧС Камчатки пишет «угрозы цунами нет»,
//          и такой пост становился у нас тревогой цунами для всех туристов;
//   КБГС — отбоем считались только «отбой», «снята угроза» и «all clear».
//          «Угроза цунами отменена», «угроза цунами снята» (другой порядок
//          слов) и «угроза цунами не ожидается» давали важность 3.
//
// Ложная тревога цунами — не безобидная перестраховка. Это эвакуация без
// причины у тех, кто поверил, и выученное недоверие у тех, кто нет: второй
// раз настоящую тревогу прочтут как очередную ошибку.
//
// Правило одно на оба источника (§12) и работает ПО ПРЕДЛОЖЕНИЯМ: отрицание и
// отбой снимают тревогу, только если стоят в том же предложении, что и
// «цунами», и рядом с ним. Иначе пост «Объявлена угроза цунами. Если нет
// возможности эвакуироваться, поднимитесь выше» потерял бы тревогу из-за
// постороннего «нет».
//
// Если хоть одно предложение про цунами — без отрицания и без отбоя, исход
// «угроза». При сомнении правило ошибается в сторону тревоги: пропущенное
// цунами дороже ложного.

export type TsunamiStatus = 'warning' | 'all_clear' | 'no_threat';

/**
 * Зоны угрозы цунами от МЧС (16.10, #83): названный округ — по округу, не
 * назван — весь край, как у КБГС. Правило цунами одно на оба источника и
 * при сомнении ошибается в сторону тревоги (выше). Пустые зоны здесь значили
 * бы, что пуш «Уходите вверх» пришёл всем подписчикам (рассылка зон не
 * смотрит), а карточка места и вердикт маршрута в ту же минуту пишут
 * «предупреждений нет»: зональная ветка ALERT_MATCH_SQL пустоту не
 * совпадает ни с кем. Для остальных родов «не установлено» по-прежнему
 * не «везде» (mchs_zones).
 */
export function tsunamiAlertZones(textZones: readonly string[]): string[] {
  return textZones.length > 0 ? [...textZones] : [...TSUNAMI_WIDE_ZONES];
}

// «Не поступало» и «не было» (29.10): обычная приписка МЧС к посту о
// неощущаемых толчках — «информации об угрозе цунами не поступало», «угрозы
// цунами не было». Без них такой пост становился тревогой цунами важности 3
// для всего края и уходил пушем «Уходите вверх» (пост ВК МЧС 28.10 22:17 UTC,
// «…о трёх неощущаемых сейсмособытиях»). «Не была снята» и «не поступало
// сведений об отмене» по-прежнему тревога: вето на понижение проверяется
// раньше этого правила.
const NEG_VERB = 'не\\s+(?:ожида|прогноз|угрожа|зарегистр|зафиксир|предвид|возник|объявл|будет|поступ|был)';

/** «Угрозы нет»: отрицание рядом со словом «цунами». */
const TSUNAMI_NO_THREAT = new RegExp(
  `цунами[^.]{0,40}?${NEG_VERB}` +
  `|${NEG_VERB}[^.]{0,25}?цунами` +
  '|(?:угроз[аыу]?|опасност[иь])\\s+(?:возникновения\\s+)?цунами\\s+(?:для\\s+[^.]{0,40}?)?(?:нет|отсутств)' +
  '|без\\s+угрозы\\s+(?:возникновения\\s+)?цунами' +
  '|цунами\\s+нет' +
  // «Данное явление … не является цунами» — так МЧС пишет в посте о нагоне
  // (20.11, «на 21 ноября 2026 г. (сгонно - нагонные явления)»): рядом стоит
  // «не несет угрозу», и без этой формы предложение читалось тревогой.
  // Только вплотную: «не является учебной тревогой, угроза цунами!» сюда не
  // попадает.
  '|не\\s+являет[а-я]*\\s+цунами|(?:это|явление)\\s+не\\s+цунами' +
  // «Цунамигенного эффекта нет» — формулировка сейсмологов о том же.
  '|цунамиген[а-я]*[^.]{0,30}?(?:нет(?![а-я])|отсутств)',
);

/** Отбой. «Не отменена» и «не снята» — не отбой. */
const TSUNAMI_ALL_CLEAR = /отбой|all\s+clear|(?<!не\s)(?:отмен|снят|сняли|миновал)/;

/**
 * Обещание отбоя в будущем — это ещё угроза: «Отбой угрозы цунами будет
 * объявлен дополнительно» стоит в тексте ДЕЙСТВУЮЩЕГО предупреждения.
 */
const TSUNAMI_ALL_CLEAR_LATER = /(?:будет|последует|дополнительно|позже)/;

/**
 * Вето на понижение: в предложении есть отрицание при слове отбоя или
 * признак того, что угроза продолжается. Разбор 24.09 нашёл девять живых
 * формулировок, которые правило понижало при действующей угрозе:
 * «не была снята» (просмотр назад видит «не» только вплотную), «не  отменена»
 * с двумя пробелами, «отбой пока не объявлен», «объявлен не был», «отмена не
 * планируется», «снятие не ожидается», «сохраняется, отмены пока нет»,
 * частичная отмена «для островов отменено, для побережья сохраняется» и
 * «волны не зарегистрированы, но угроза сохраняется». У всех девяти верный
 * исход — предупреждение; пропущенное цунами дороже ложного.
 *
 * Отрицание связывается со словом отбоя только в пределах пары слов без
 * запятой: «Отбой угрозы цунами, волна не зафиксирована» остаётся отбоем.
 */
const TSUNAMI_DOWNGRADE_VETO = new RegExp(
  '(?:^|[^а-я])(?:не|нет)\\s+(?:[а-я]+\\s+){0,2}(?:отмен|отбо|снят|сняли|сним|миновал)' +
  '|(?:отбо[йя]|отмен[а-я]*|снят[а-я]*|сняти[а-я]*|миновал[а-я]*)(?:\\s+[а-я]+){0,3}\\s+(?:не|нет)(?![а-я])' +
  '|сохраня|продолжа|остается|действует|действующ',
);

/**
 * «Не объявлен» — вето, только когда речь об ОТБОЕ (02.10).
 *
 * Пока «объявл» стояло в общем вето, «Угроза цунами не объявлялась» — обычная
 * приписка МЧС к посту об ощутимом толчке — читалась как «отбой не объявлен»,
 * то есть как ДЕЙСТВУЮЩАЯ угроза, и становилась тревогой цунами важности 3 для
 * всего края (пост «Два ощущаемых сейсмособытия… в акватории Тихого океана»,
 * 02-03.10). Неспособность объявить угрозу и неспособность объявить отбой —
 * противоположные смыслы одного глагола, и различает их только то, о чём
 * предложение: есть в нём слово отбоя — угроза длится, нет — угрозы не было.
 */
const TSUNAMI_ANNOUNCE_VETO = new RegExp(
  '(?:^|[^а-я])(?:не|нет)\\s+(?:[а-я]+\\s+){0,2}объявл' +
  '|объявл[а-я]*(?:\\s+[а-я]+){0,3}\\s+(?:не|нет)(?![а-я])',
);
const TSUNAMI_CLEAR_WORD = /отбо|отмен|снят|сняти|сняли|миновал/;

export function tsunamiStatus(text: string): TsunamiStatus | null {
  const t = String(text || '').toLowerCase().replace(/ё/g, 'е');
  if (!/цунами|tsunami/.test(t)) return null;

  const sentences = t.split(/[.!?;\n]+/).filter((s) => /цунами|tsunami/.test(s));
  let sawAllClear = false;
  let sawNoThreat = false;
  for (const s of sentences) {
    // Понижать нельзя, если в том же предложении угроза продолжается или
    // слово отбоя отрицается: такое предложение — предупреждение.
    if (TSUNAMI_DOWNGRADE_VETO.test(s)) return 'warning';
    if (TSUNAMI_CLEAR_WORD.test(s) && TSUNAMI_ANNOUNCE_VETO.test(s)) return 'warning';
    if (TSUNAMI_ALL_CLEAR.test(s) && !TSUNAMI_ALL_CLEAR_LATER.test(s)) {
      sawAllClear = true;
      continue;
    }
    if (TSUNAMI_NO_THREAT.test(s)) {
      sawNoThreat = true;
      continue;
    }
    // Слово «цунами» без признака угрозы/оповещения — не тревога (12.10:
    // «МЧС России и КНДР укрепляют партнёрство…», где цунами упомянуто в
    // перечне «наводнения, оползни и цунами», ушло пушем цунами). Список
    // признаков нарочно широкий: лишний пуш дешевле пропущенного цунами.
    if (!TSUNAMI_THREAT_CUE.test(s)) continue;
    return 'warning';
  }
  if (sawAllClear) return 'all_clear';
  if (sawNoThreat) return 'no_threat';
  return null;
}

/** Признак угрозы рядом со словом «цунами»: объявление, оповещение, волна, уход с берега. */
const TSUNAMI_THREAT_CUE = /угроз|опасн|оповещ|предупрежд|объявл|ожида|прогноз|волн|эвакуа|эвакуир|уйдит|уход|покиньт|поднимит|подним|возвышен|сирен|прибыт|высот|подход|вероятн|возможн|не исключ|внимание|тревог|alert|advisory|warning|threat|wave/;

/**
 * Явное боевое оповещение о цунами: такое не глушится словами «учения» или
 * «тренировка» в том же тексте («Это не учения!»). Лучше лишний пуш, чем
 * пропущенное цунами (решение владельца 20.10).
 */
const TSUNAMI_REAL_ALARM = /объявлен[аоы]?\s+(?:угроз[аы]?|опасност[ьи])\s+цунами|угроз[аы]\s+цунами\s+объявл|оповещени[ея]\s+о\s+(?:угрозе\s+)?цунами|предупреждени[ея]\s+о\s+цунами|это\s+не\s+учени|не\s+учебн/;

/**
 * Сгонно-нагонные явления — не цунами (19.11, слово владельца «да исправь»).
 *
 * МЧС назвало явление в заголовке: «Экстренное предупреждение на 21 ноября
 * 2026 г. (сгонно - нагонные явления)» — подъём и спад воды у берега от ветра
 * и давления. Текст такого поста говорит о береге и воде и может назвать
 * цунами рядом со словом опасности (например, «цунамиопасная зона»), а общее
 * правило цунами (`tsunamiStatus`) нарочно широкое: лишний пуш дешевле
 * пропущенного цунами. Так 19.11 два поста о нагоне — прошлогодний и
 * сегодняшний — ушли уведомлением «УГРОЗА ЦУНАМИ» высшего уровня.
 *
 * Узко намеренно: только когда явление названо в ЗАГОЛОВКЕ и сам заголовок
 * цунами не называет. И даже тогда текст судит то же широкое правило цунами
 * (`tsunamiStatus`): из него убраны только слова, которые угрозой цунами не
 * являются по построению, — название зоны («цунамиопасная зона») и условная
 * оговорка памятки («в случае угрозы цунами», «при цунами»). Любое другое
 * упоминание цунами с признаком угрозы — «УГРОЗА ЦУНАМИ!», «ожидается
 * цунами», «возможна угроза цунами», волна цунами — оставляет тревогу цунами.
 * Первая редакция (19.11) отпускала всё, кроме явного «объявлена угроза
 * цунами», и ревью безопасности показало пропуск «УГРОЗА ЦУНАМИ!» в посте о
 * нагоне: пропущенное цунами дороже ложного.
 *
 * Когда правило сработало — это морское погодное предупреждение (`weather`),
 * и правило морских тревог (lib/safety/marine-alert.ts) не вешает его на
 * горные места.
 */
const STORM_SURGE_HEADING = /сгонно\s*[-–—]?\s*нагонн|нагонн[а-я]*\s+явлени/;
const SURGE_TSUNAMI_NOT_THREAT =
  /цунамиопасн[а-я]*|(?:в\s+случае|при)\s+(?:(?:угроз|возникновени|объявлени)[а-я]*\s+)?(?:угроз[а-я]*\s+)?цунами/g;

export function isStormSurgeNotTsunami(heading: string, text: string): boolean {
  const h = String(heading || '').toLowerCase().replace(/ё/g, 'е');
  if (!STORM_SURGE_HEADING.test(h) || /цунами|tsunami/.test(h)) return false;
  // Справка после «Для справки:» объясняет явление вообще, а не объявляет
  // его: в посте 20.11 под ней стояло определение сгонно-нагонных явлений.
  const t = String(text || '').toLowerCase().replace(/ё/g, 'е').split(/для\s+справки/)[0];
  return tsunamiStatus(t.replace(SURGE_TSUNAMI_NOT_THREAT, ' ')) !== 'warning';
}

/**
 * Важность землетрясения по магнитуде. ОДНО правило на все источники.
 *
 * До 24.09 это выражение стояло в трёх местах буквально (КБГС, EQKam, USGS),
 * и четвёртый источник — таблица emsd.ru — завёл бы четвёртую копию. Копии
 * одного правила расходятся молча: стоит кому-то поднять порог у одного
 * источника, и одинаковый толчок станет у нас двумя разными угрозами (§12).
 *
 * Пороги прежние, ни одно значение не изменилось.
 */
export function severityForMagnitude(mag: number): 0 | 1 | 2 | 3 {
  return mag >= 7 ? 3 : mag >= 6 ? 2 : mag >= 5 ? 1 : 0;
}

// ── Парсер формата eqkam (структурированные сообщения) ───────────────────
// Пример: «Время UTC: 15 MAR 2026  12:07:52\nКоординаты: 51.27, 159.73\n...Магнитуда (Ml): 4.8»

const EQKAM_MONTHS: Record<string, number> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
};

/**
 * Время очага из строки «Время UTC: 30 SEP 2026  18:36:18» бюллетеня EQKam.
 * null — строки нет или она не разбирается; время тогда не выдумывается.
 */
export function parseEqkamOriginTime(text: string): Date | null {
  const m = text.match(/Время\s+UTC:\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const month = EQKAM_MONTHS[m[2].toUpperCase()];
  if (month === undefined) return null;
  const [day, year, hh, mm, ss] = [m[1], m[3], m[4], m[5], m[6]].map(Number);
  const t = Date.UTC(year, month, day, hh, mm, ss);
  const d = new Date(t);
  // 31 SEP превратился бы в 1 OCT — такая строка не разобрана, а не «поправлена».
  if (Number.isNaN(t) || d.getUTCDate() !== day || d.getUTCMonth() !== month || hh > 23 || mm > 59 || ss > 59) {
    return null;
  }
  return d;
}

/** Бюллетень выходит после толчка: очаг позже поста — не очаг; неделя до поста — не тот пост. */
const EQKAM_ORIGIN_AFTER_POST_MS = 15 * 60_000;
const EQKAM_ORIGIN_BEFORE_POST_MS = 7 * 24 * 3_600_000;

/**
 * Время толчка для записи: очаг из текста, если он правдоподобен рядом с
 * временем поста; иначе время поста.
 *
 * ── Почему не время поста (01.10) ──────────────────────────────────────────
 *
 * Бюллетень выходит минут через шесть после толчка: 30.09 очаг 18:36:18 UTC,
 * пост 18:42. Записывалось время поста — а сверка «тот же толчок уже пришёл
 * от USGS или emsd.ru» (findSameQuake) ищет запись в окне ±30 с от времени
 * очага. Шесть минут в тридцать секунд не влезают, и один толчок вставал в
 * ленту дважды: M5.5 от USGS и M5.0 от EQKam, оба «5 ч назад» (снимок
 * владельца 01.10). Время очага пишут USGS и emsd.ru; EQKam его тоже знает —
 * оно стоит в первой строке бюллетеня.
 */
export function eqkamEventTime(text: string, postedAt: string): Date {
  const posted = new Date(postedAt);
  const origin = parseEqkamOriginTime(text);
  if (!origin) return posted;
  if (Number.isNaN(posted.getTime())) return origin;
  const lead = posted.getTime() - origin.getTime();
  if (lead < -EQKAM_ORIGIN_AFTER_POST_MS || lead > EQKAM_ORIGIN_BEFORE_POST_MS) return posted;
  return origin;
}

export function classifyEqkam(id: string, text: string, datetime: string): SeismicEvent | null {
  const magMatch = text.match(/Магнитуда\s*\(Ml\):\s*(\d+\.?\d*)/i);
  if (!magMatch) return null;

  const mag = parseFloat(magMatch[1]);
  if (isNaN(mag) || mag < 1) return null;

  // Координаты для определения зоны
  const coordMatch = text.match(/Координаты:\s*([\d.]+),\s*([\d.]+)/);
  const lat = coordMatch ? parseFloat(coordMatch[1]) : 52;
  const lon = coordMatch ? parseFloat(coordMatch[2]) : 158;

  // Глубина
  const depthMatch = text.match(/Глубина\s*\(КМ\):\s*([\d.]+)/i);
  const depthKm = depthMatch ? parseFloat(depthMatch[1]) : undefined;

  // Расстояние от ПК
  const distMatch = text.match(/Расстояние\s+от\s+ПК:\s*(\d+)/i);
  const distKm = distMatch ? parseInt(distMatch[1]) : undefined;

  // Зона по координатам
  const zones: string[] = [];
  if (lat >= 55.5) zones.push('northern');
  else if (lat >= 52 && lon >= 161) zones.push('eastern');
  else zones.push('avachinsky');

  const severity: 0 | 1 | 2 | 3 = severityForMagnitude(mag);
  const epicenter = distKm !== undefined
    ? `${distKm} км от Петропавловска-Камчатского`
    : `${lat.toFixed(2)}°N ${lon.toFixed(2)}°E`;

  return {
    source_id: id,
    source_url: `https://${id}`,
    // Время очага, а не поста: иначе сверка с USGS и emsd.ru (±30 с по
    // очагу) не узнаёт тот же толчок — разбор в eqkamEventTime.
    published_at: eqkamEventTime(text, datetime),
    alert_type: 'earthquake',
    severity,
    title: `Землетрясение ML ${mag} — ${epicenter.slice(0, 50)}`,
    description: text.slice(0, 600),
    affected_zones: zones,
    magnitude: mag,
    depth_km: depthKm,
    epicenter,
    // Координаты пишутся, только когда они РАЗОБРАНЫ. Выше для зоны стоит
    // запас 52/158, если строки «Координаты:» нет, — для зоны это грубо, но
    // терпимо, а на карте и в сверке с другими источниками это была бы
    // выдуманная точка. До 24.09 координаты EQKam не писались вовсе, и сверка
    // «тот же толчок уже пришёл от emsd.ru/USGS» его бы не увидела.
    ...(coordMatch ? { lat, lng: lon } : {}),
    expires_hours: severity >= 2 ? 48 : 24,
  };
}

// ── Сохранение в БД ───────────────────────────────────────────────────────

// export — переиспользует wildfire-firms.ts (пожарный слой пишет в те же
// external_alerts тем же путём, а не дублирует INSERT со своими нюансами).
//
// Safety Decision Ledger (925): единственный choke-point записи в
// external_alerts (8 вызовов саму saveEvent из этого файла + wildfire-firms.ts)
// — поэтому события ledger эмитятся здесь, а не внутри classifyMchsItem/
// mchs_zones/zonesForEpicenter. Те — чистые синхронные функции с множеством
// вызывающих; делать их async ради инструментирования сломало бы больше, чем
// дало бы точности. Цена: signal_normalized/risk_classified/geo_matched
// пишутся ТРЕМЯ строками из ОДНОЙ точки времени (классификация уже прошла до
// вызова saveEvent) — не три момента, а три ФАКТА об одном вычислении,
// разделённые ради queryability (искать «все risk_classified severity>=2»
// проще по своей строке, чем по JSON внутри signal_normalized.details).
//
// geo_unmatched эмитится с 17.09. До того mchs_zones() при пустом совпадении
// молча возвращала fallback ['avachinsky'], и снаружи «настоящий Авачинский»
// и «дефолт» были неразличимы — журнал честно не претендовал на «unmatched».
// Теперь пустое совпадение возвращает [], различие есть в данных, и оно
// записывается: пустые affected_zones → geo_unmatched, иначе geo_matched.
//
// ЖУРНАЛ ПИШЕТСЯ О СОБЫТИЯХ, А ПЕРЕЧИТАННАЯ ЛЕНТА — НЕ СОБЫТИЕ (09.09).
//
// Первая редакция эмитила всю цепочку ДО того, как узнавала, новый ли item:
// четыре строки на каждый разобранный пост, каждый прогон. Ингест идёт раз в
// пять минут, ленты отдают одни и те же посты сутками — и замер темпа
// (`db-size-census`, prod-check run 43) показал цену: 60 251 строка и 28,0 МБ
// в сутки, 274 МБ за десять дней, треть всей базы. Записывалось при этом
// одно и то же: «мы снова посмотрели, и снова ничего не изменилось».
//
// Теперь цепочка пишется только для НОВОГО сигнала, а повтор — только если
// он что-то изменил (сдвинул `expires_at`). Порядок: контентный дедуп →
// сверка по `external_id` → и лишь потом события.
//
// Что при этом НЕ потеряно: «мы смотрели» по-прежнему записывается —
// `source_observed` в safety-ingest, одна строка на источник на прогон
// (route.ts:54). Живость конвейера видна там, где ей место, и стоит
// двухсотой доли прежнего объёма.
/**
 * Запрет подходить к вулкану — «Вулкан X: не приближаться» (#3275, 12.11).
 * Суточная сводка МЧС повторяет его каждый день, и каждый день другими
 * словами вокруг. Контент-дедуп сверял заголовок И описание, поэтому сводка
 * 10.11 и сводка 11.11 давали две действующие строки на каждый вулкан
 * (prod-check 177: Шивелуч, Ключевской, Безымянный, Крашенинникова — пары из
 * vk_mchs с разными днями и разными описаниями). Для такого запрета повтор —
 * тот же вулкан и тот же заголовок: описание не сверяется, повтор продлевает
 * срок живой строки. Пеплопад, извержение и прочие события вулкана с другим
 * заголовком сверяются по-прежнему целиком.
 */
export function isVolcanoApproachBan(event: Pick<SeismicEvent, 'alert_type' | 'volcano_name' | 'title'>): boolean {
  return event.alert_type === 'volcanic_eruption'
    && typeof event.volcano_name === 'string' && event.volcano_name.trim() !== ''
    && APPROACH_TITLE_RE.test(event.title.trim());
}

export { APPROACH_TITLE_RE };

export async function saveEvent(incoming: SeismicEvent): Promise<'inserted' | 'skipped'> {
  // Заголовок записывается в том виде, в каком его оставит чистка ленты
  // (`fragmentTitleReplacement`, #4942), каким бы путём событие ни пришло: пост
  // со своим заголовком, дорожное сообщение канала. Иначе чистка поправила бы
  // строку после записи, а повтор того же текста новым постом не сошёлся бы с
  // ней по заголовку и лёг бы второй строкой.
  const tidyTitle = tidyAlertTitle(incoming.title);
  const event: SeismicEvent = tidyTitle === incoming.title ? incoming : { ...incoming, title: tidyTitle };
  const payloadHash = hashPayload({
    alert_type: event.alert_type,
    title: event.title,
    description: event.description,
    source_id: event.source_id,
  });
  try {
    const expiresAt = new Date(event.published_at);
    expiresAt.setHours(expiresAt.getHours() + event.expires_hours);

    // Контент-дедуп ПЕРЕД вставкой. ON CONFLICT (external_id) ловит только
    // повтор ТОГО ЖЕ поста, а суточная сводка МЧС публикуется каждый день
    // новым постом с тем же текстом («Сохраняется риск схода оползней…») —
    // и каждый день рождала новую строку при живой старой. На /safety это
    // выглядело трёхкратным одинаковым предупреждением, а счётчик пилюли
    // главной честно считал дубли за отдельные угрозы. Повтор того же текста
    // при активном оригинале — это ПОДТВЕРЖДЕНИЕ угрозы: продлеваем срок
    // действия оригинала, строку не плодим.
    //
    // Сравнение НОРМАЛИЗОВАННОЕ, не дословное (06.09): одно и то же событие
    // (дорожное ограничение, пожарная опасность) приходит сразу с нескольких
    // источников — kamgov, раздел Минтура, ВК МЧС — и каждый чуть иначе
    // форматирует один и тот же текст (лишний пробел, другой регистр). Точное
    // `title = $2` эти пары не ловило: 5-6 источников об одном и том же —
    // 5-6 отдельных строк и 5-6 push. lower+trim+схлопнутые пробелы ловит
    // разницу в оформлении, но не путает РАЗНЫЕ события: заголовок остаётся
    // единственным ключом, полное текстовое совпадение по-прежнему не требуется.
    // Подзапрос `prev` читает строку ДО записи (снимок транзакции), поэтому
    // `prev.expires_at` — старое значение, а `external_alerts.expires_at` в
    // RETURNING — новое. Без этой пары «продлили» и «перечитали то же самое»
    // неразличимы, а различать их обязательно: второе не событие.
    //
    // `external_alerts.expires_at` в SET КВАЛИФИЦИРОВАН, и это не стиль.
    // 09.09 в 02:37 сюда уехала редакция с голым `GREATEST(expires_at, $4)`:
    // при `FROM (...) prev` в области видимости ДВЕ колонки с этим именем, и
    // PostgreSQL отвечает 42702 «column reference is ambiguous» — на КАЖДЫЙ
    // пост каждого источника. Двадцать часов конвейер безопасности не
    // сохранил ни одного алерта; ошибка лежала в журнале (fetch_failed, 1031
    // строка), но читать его пришли только на следующий вечер. Моки этого не
    // ловят — вывод имён делает сервер; сторож — tests/integration/
    // alert-dedup.pg.test.ts на настоящем PostgreSQL.
    // Severity ПЕРЕОЦЕНИВАЕТСЯ — и только вверх, как и срок.
    //
    // До 13.09 дедуп двигал один `expires_at`, и это делало любую починку
    // классификатора задним числом бесполезной для уже идущего события. Случай
    // того же дня: сводка УГМС о паводке ОЯ на Большой Воровской принимается в
    // 12:00 с severity 1, в 13:00 выходит правка, поднимающая ОЯ до двойки, — и
    // строка живёт единицей все свои 120 часов, потому что каждый следующий
    // опрос ленты попадает в дедуп и трогает только срок. Правка есть, до
    // туриста она не доходит: ровно тот разрыв «я же починил», что уже был с
    // координатами мест и статичными пакетами карты.
    //
    // GREATEST, а не присваивание: понижать нельзя. Иначе переформулированная
    // МЧС сводка (тот же заголовок, мягче текст) молча сняла бы красный статус
    // и отменила бы ещё не отправленный пуш — починка, работающая в сторону
    // тишины, опаснее её отсутствия.
    //
    // Пуш при этом не дублируется: выборка рассылки берёт `push_sent_at IS
    // NULL`, поэтому поднятый до двойки алерт уедет ровно один раз — тот, что
    // раньше не уезжал вовсе.
    // Зоны — лечение уже сохранённых строк (17.09). До этого дня mchs_zones
    // при пустом совпадении писала ['avachinsky'], и строки с этой подписью
    // живут в базе, пока лента их републикует (GREATEST выше держит срок).
    // Правка парсера сама по себе их не касается: INSERT гасит ON CONFLICT,
    // а этот UPDATE трогал только срок и разряд — «я же починил» не доходило
    // бы до сопок ещё пять суток паводковой сводки.
    //
    // Переписывается ТОЛЬКО строка с подписью старого дефолта, и только если
    // классификатор сегодня даёт другое. Легитимная Авачинская (Елизово,
    // Петропавловск, Мутновский названы) даёт ['avachinsky'] снова — не
    // трогается. Общее «всегда перезаписывать зоны» здесь нельзя по той же
    // причине, что и понижение разряда: сломанный регэксп сузил бы зону
    // молча, в сторону тишины.
    //
    // Дата последней публикации (06.11, миграция 1394). Повтор — это новое
    // подтверждение, и «сообщение от» в ленте, отсчёт прохода открытий и
    // вывод «не знаю» считаются от НЕГО, а не от первого поста: иначе сводка,
    // повторённая вчера, читалась бы трёхнедельной. Только вверх, как срок.
    // Дата, подставленная временем чтения (пост MAX без даты), уходит NULL:
    // GREATEST её не берёт, и повтор такого поста ничего не подтверждает.
    //
    // Парки закрытия — ОБЪЕДИНЯЮТСЯ с парками повтора, но только если повтор
    // опубликован ПОЗЖЕ прежней последней публикации. Сводка об открытии могла
    // снять с закрытия Налычево (applyParkReopenings), и новая сводка «все
    // парки закрыты» обязана его вернуть. Тот же пост, перечитанный через
    // пять минут, — не новая сводка: без условия он возвращал бы парк каждым
    // прогоном, а проход снимал бы снова. Порядок прежних парков не трогается.
    //
    // Условие «ещё жива и не снята» — и на самой строке, а не только в `prev`:
    // при параллельном прогоне (GET и POST) снятая между снимком и записью
    // строка перепроверяется по новой версии и не воскресает.
    const dedupBy = (title: string) => query(
      `UPDATE external_alerts
       SET expires_at = GREATEST(external_alerts.expires_at, $4),
           severity = GREATEST(external_alerts.severity, $5),
           last_published_at = GREATEST(COALESCE(external_alerts.last_published_at, external_alerts.created_at), $8::timestamp),
           affected_parks = CASE
             WHEN external_alerts.alert_type = 'park_closure'
              AND cardinality(COALESCE($9::text[], '{}')) > 0
              AND $8::timestamp > COALESCE(external_alerts.last_published_at, external_alerts.created_at)
              AND NOT ($9::text[] <@ COALESCE(external_alerts.affected_parks, '{}'))
             THEN COALESCE(external_alerts.affected_parks, '{}'::text[])
                  || ARRAY(SELECT p FROM unnest($9::text[]) AS p
                            WHERE NOT (p = ANY(COALESCE(external_alerts.affected_parks, '{}'::text[]))))
             ELSE external_alerts.affected_parks
           END,
           affected_zones = CASE
             WHEN (external_alerts.affected_zones = ARRAY['avachinsky']::text[]
                   -- Пустые зоны — «не установлено»: сегодняшний разбор,
                   -- узнавший место, расширяет охват из тишины, а не сужает
                   -- (04.10, «южная половина края» лежала с []).
                   OR (cardinality(external_alerts.affected_zones) = 0 AND cardinality($6::text[]) > 0)
                   -- Дальние округа (09.10, #2293): строка, разобранная до
                   -- меток Корякского округа и Командоров, получает их, когда
                   -- сегодняшний разбор их ставит. Метку шаблон ставит только
                   -- по названному округу, поэтому сужение здесь — решение
                   -- владельца, а не сломанный шаблон; и лечится строка один
                   -- раз: с меткой это условие её больше не трогает.
                   OR ($6::text[] && $7::text[] AND NOT (external_alerts.affected_zones && $7::text[])))
              AND external_alerts.affected_zones IS DISTINCT FROM $6::text[]
             THEN $6::text[]
             ELSE external_alerts.affected_zones
           END,
           -- Охват запрета подходить (20.11): строка, записанная разбором до
           -- правки кольцом, при повторе того же запрета получает named
           -- (решение владельца 16.10, 1301). Иначе недельная сводка
           -- продлевала бы кольцевую строку по заголовку из недели в неделю.
           volcano_scope = CASE
             WHEN $10::boolean AND $11::text = 'named' THEN 'named'
             ELSE external_alerts.volcano_scope
           END
       FROM (
         SELECT id, expires_at, severity, affected_zones, affected_parks, last_published_at, created_at, volcano_scope
           FROM external_alerts
          WHERE alert_type = $1
            AND regexp_replace(lower(trim(title)), '\\s+', ' ', 'g') = regexp_replace(lower(trim($2)), '\\s+', ' ', 'g')
            AND ($10::boolean
                 OR regexp_replace(lower(trim(COALESCE(description, ''))), '\\s+', ' ', 'g') = regexp_replace(lower(trim(COALESCE($3, ''))), '\\s+', ' ', 'g'))
            AND expires_at > ${UTC_WALL_NOW_SQL}
            AND ended_by IS NULL
       ) prev
       WHERE external_alerts.id = prev.id
         AND external_alerts.expires_at > ${UTC_WALL_NOW_SQL}
         AND external_alerts.ended_by IS NULL
       RETURNING external_alerts.id,
                 (external_alerts.expires_at IS DISTINCT FROM prev.expires_at) AS extended,
                 (external_alerts.severity IS DISTINCT FROM prev.severity) AS regraded,
                 (external_alerts.affected_zones IS DISTINCT FROM prev.affected_zones) AS rezoned,
                 (external_alerts.affected_parks IS DISTINCT FROM prev.affected_parks) AS reparked,
                 (external_alerts.last_published_at IS DISTINCT FROM COALESCE(prev.last_published_at, prev.created_at)) AS republished,
                 (external_alerts.volcano_scope IS DISTINCT FROM prev.volcano_scope) AS rescoped,
                 prev.affected_zones AS prev_zones,
                 prev.affected_parks AS prev_parks`,
      [event.alert_type, title, event.description, expiresAt, event.severity, event.affected_zones, [...KRAI_FAR_ZONES],
        event.published_at_inferred ? null : event.published_at,
        event.affected_parks && event.affected_parks.length > 0 ? event.affected_parks : null,
        isVolcanoApproachBan(event),
        event.volcano_scope ?? null]
    );
    let dup = await dedupBy(event.title);
    // Живая запись, принятая до #4942, лежит с заголовком как пришёл, пока её
    // не поправит чистка ленты, а чистка идёт в прогоне после приёма (ревью
    // Bugbot 02.01). Повтор того же текста новым постом сверяется и с ним:
    // иначе он лёг бы рядом, и после чистки в ленте стояли бы две одинаковые
    // строки. Запрос тот же, меняется только заголовок для сверки.
    if ((dup.rowCount ?? 0) === 0 && event.title !== incoming.title) dup = await dedupBy(incoming.title);
    if ((dup.rowCount ?? 0) > 0) {
      // Запись только если срок ДЕЙСТВИТЕЛЬНО сдвинулся. Лента отдаёт один и
      // тот же пост каждые пять минут, и `GREATEST` в 287 случаях из 288
      // возвращает прежнее значение: ничего не произошло, писать нечего.
      // Переоценка разряда — событие само по себе, и молчать о нём нельзя:
      // алерт внезапно становится громче (красный статус, пуш), и в журнале
      // должно остаться, ПОЧЕМУ. Пишется даже когда срок не двигался: смена
      // severity — это не «перечитали ленту».
      const regraded = dup.rows[0]?.regraded === true;
      // Смена зон — тоже событие, и громче двух других: алерт перестаёт
      // (или начинает) красить места. В журнале обязано остаться, откуда и
      // куда: без этого «почему сопка позеленела» не находится никогда.
      const rezoned = dup.rows[0]?.rezoned === true;
      // Возврат парков — тоже событие: места парка снова красные, и в журнале
      // обязано остаться, какой сводкой. Более поздняя публикация без других
      // перемен — подтверждение, от которого считаются проходы парков.
      const reparked = dup.rows[0]?.reparked === true;
      const republished = dup.rows[0]?.republished === true;
      // Охват сузился до вулкана и его поимённых мест — места кольца
      // перестают краснеть от этой строки, и в журнале остаётся, почему.
      const rescoped = dup.rows[0]?.rescoped === true;
      if (dup.rows[0]?.extended || regraded || rezoned || reparked || republished || rescoped) {
        await appendSafetyEvent({
          entityId: dup.rows[0]?.id != null ? String(dup.rows[0].id) : null,
          eventType: 'dedup_skipped',
          actorType: 'system',
          actorId: 'seismic-parser.saveEvent',
          payloadHash,
          decisionReason: rescoped
            ? 'тот же запрет подходить к вулкану — охват сужен до вулкана и мест, привязанных к нему поимённо'
            : reparked
            ? 'контент совпал с активным закрытием парка — парки более поздней сводки возвращены в закрытие'
            : rezoned
            ? 'контент совпал с активным алертом — зоны заменены текущей оценкой классификатора'
            : regraded
              ? 'контент совпал с активным алертом — разряд опасности поднят до текущей оценки классификатора'
              : 'контент совпал с активным алертом — срок действия продлён, новая строка не заведена',
          details: {
            extended_expires_at: expiresAt.toISOString(),
            ...(regraded ? { regraded_to_severity: event.severity } : {}),
            // «Откуда» — зоны строки до записи, а не догадка: с 09.10 лечатся
            // не только строки старого дефолта, но и разобранные до меток
            // дальних округов.
            ...(rezoned ? { rezoned_from: dup.rows[0]?.prev_zones ?? null, rezoned_to: event.affected_zones } : {}),
            ...(reparked ? { reparked_from: dup.rows[0]?.prev_parks ?? null, reparked_with: event.affected_parks ?? null } : {}),
            ...(republished ? { last_published_at: event.published_at.toISOString() } : {}),
            ...(rescoped ? { volcano_scope: 'named' } : {}),
          },
        });
      }
      return 'skipped';
    }

    // Тот же САМЫЙ пост, виденный раньше (сверка по external_id, а не по
    // тексту). Сюда попадает всё, чей алерт уже истёк: контентный дедуп выше
    // требует `expires_at > NOW()`, а пост в ленте живёт дольше алерта — и
    // каждые пять минут доходил до INSERT, где его гасил ON CONFLICT.
    // Проверка нужна не ради вставки (её и так держит ON CONFLICT), а ради
    // журнала: перечитать известный пост — не событие.
    const known = await query(
      `SELECT 1 FROM external_alerts WHERE external_id = $1 LIMIT 1`,
      [event.source_id]
    );
    if ((known.rowCount ?? 0) > 0) return 'skipped';

    // Дальше — только НОВЫЙ сигнал, и цепочка пишется целиком.
    const normalized = await appendSafetyEvent({
      entityId: null,
      eventType: 'signal_normalized',
      actorType: 'source',
      actorId: event.source_id,
      sourceUrl: event.source_url,
      sourcePublishedAt: event.published_at,
      payloadHash,
      details: { title: event.title },
    });
    await appendSafetyEvent({
      entityId: null,
      eventType: 'risk_classified',
      actorType: 'system',
      actorId: 'seismic-parser.saveEvent',
      payloadHash,
      priorEventId: normalized.id,
      details: { alert_type: event.alert_type, severity: event.severity, expires_hours: event.expires_hours },
    });
    await appendSafetyEvent({
      entityId: null,
      // Пустые зоны с 17.09 — честный исход mchs_zones/zonesForEpicenter
      // («не установлено»), а не замаскированный дефолт, поэтому его можно
      // и нужно называть своим именем: geo_unmatched. Строка в журнале —
      // единственный след того, что предупреждение никого не красит.
      eventType: event.affected_zones.length > 0 ? 'geo_matched' : 'geo_unmatched',
      actorType: 'system',
      actorId: 'seismic-parser.saveEvent',
      payloadHash,
      priorEventId: normalized.id,
      details: { affected_zones: event.affected_zones },
    });

    const result = await query(
      // volcano_name — имя вулкана, как его назвал источник (миграция 1102).
      // До 27.09 оно терялось при записи: разобранное событие KVERT его
      // несло, а колонки не было, и вулканическое предупреждение оставалось
      // только с ЗОНОЙ. Северная зона — это Шивелуч, Ключевской, Безымянный,
      // Толбачик разом, и одно извержение красило их все: замер с прода
      // 27.09 показал Ключевской [КРАСНЫЙ] с алертом про пепел Шивелуча при
      // собственном жёлтом KVERT. Точку каталога по этому имени находит
      // проход привязки в safety-ingest — здесь только факт источника.
      `INSERT INTO external_alerts (
        alert_type, severity, title, description,
        affected_zones, created_at, expires_at,
        source_url, external_id,
        magnitude, lat, lng, volcano_name, affected_parks, last_published_at,
        volcano_scope, depth_km
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$6,$15,$16)
      ON CONFLICT (external_id) DO NOTHING
      RETURNING id`,
      [
        event.alert_type,
        event.severity,
        event.title,
        event.description,
        event.affected_zones,
        event.published_at,
        expiresAt,
        event.source_url,
        event.source_id,
        event.magnitude ?? null,
        event.lat ?? null,
        event.lng ?? null,
        event.volcano_name ?? null,
        event.affected_parks && event.affected_parks.length > 0 ? event.affected_parks : null,
        // Охват (1301): колонка NOT NULL с умолчанием ring, поэтому «нет
        // поля» пишется явным ring, а не NULL.
        event.volcano_scope ?? 'ring',
        // Глубина очага (1517, #3904): параметр в конце, чтобы номера прежних
        // не сдвинулись. Вне (0; 700] км — NULL, «не знаем».
        depthKmForStorage(event.depth_km),
      ]
    );

    const inserted = (result.rowCount ?? 0) > 0;
    await appendSafetyEvent({
      entityId: inserted && result.rows[0]?.id != null ? String(result.rows[0].id) : null,
      eventType: inserted ? 'published' : 'dedup_skipped',
      actorType: 'system',
      actorId: 'seismic-parser.saveEvent',
      payloadHash,
      priorEventId: normalized.id,
      decisionReason: inserted ? undefined : 'external_id уже существует (ON CONFLICT DO NOTHING)',
      details: {},
    });

    return inserted ? 'inserted' : 'skipped';
  } catch (e) {
    throw new Error(`DB save failed for ${event.source_id}: ${(e as Error).message}`);
  }
}

// ── Публичный API ─────────────────────────────────────────────────────────

export async function ingestKbgsras(): Promise<ParseResult> {
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [] };

  try {
    const html = await fetchTelegramChannel('kbgsras');
    const messages = extractMessages(html);
    result.rawItems = messages.length;

    for (const msg of messages) {
      const event = classifyMessage(msg.id, msg.text, msg.datetime);
      if (!event) continue;

      result.events.push(event);
      try {
        const status = await saveEvent(event);
        if (status === 'inserted') result.inserted++;
        else result.skipped++;
      } catch (e) {
        result.errors.push((e as Error).message);
      }
    }
  } catch (e) {
    result.errors.push(`kbgsras fetch failed: ${(e as Error).message}`);
  }

  return result;
}

export async function ingestEqkam(): Promise<ParseResult> {
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [] };

  try {
    const html = await fetchTelegramChannel('eqkam');
    const messages = extractMessages(html);
    result.rawItems = messages.length;

    for (const msg of messages) {
      // eqkam использует структурированный формат «Магнитуда (Ml): X»
      const event = classifyEqkam(msg.id, msg.text, msg.datetime)
                 ?? classifyMessage(msg.id, msg.text, msg.datetime);
      if (!event) continue;

      result.events.push(event);
      try {
        const status = await saveQuakeOnce(event);
        if (status === 'inserted') result.inserted++;
        else result.skipped++;
      } catch (e) {
        result.errors.push((e as Error).message);
      }
    }
  } catch (e) {
    result.errors.push(`eqkam fetch failed: ${(e as Error).message}`);
  }

  return result;
}

interface UsgsFeature {
  id: string;
  properties: { mag: number; place: string; time: number };
  geometry: { coordinates: [number, number, number] };
}

export async function ingestUsgs(): Promise<ParseResult> {
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [] };
  // USGS FDSN: M4.0+ в радиусе 500 км от ПКО (53.01°N, 158.65°E).
  //
  // Порог был 5.0, пока диапазон M4–4.9 давал канал EQKam. Канал замолчал,
  // а таблица emsd.ru, поставленная ему на смену, на проде не разобралась
  // (проба 573, 24.09: страница пришла, заголовка таблицы в ней нет). Итог —
  // радар без единой точки при живой ленте: три толчка за двое суток, все без
  // координат. USGS отдаёт координаты всегда, и M4 у Камчатки он видит.
  // Пересечение с emsd.ru, когда тот заработает, гасит saveQuakeOnce по
  // физике толчка — второго предупреждения не будет.
  const url =
    'https://earthquake.usgs.gov/fdsnws/event/1/query' +
    `?format=geojson&minmagnitude=4.0&latitude=${PETROPAVLOVSK.lat}&longitude=${PETROPAVLOVSK.lng}` +
    '&maxradiuskm=500&orderby=time&limit=20';
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`USGS HTTP ${res.status}`);
    const data = await res.json() as { features?: UsgsFeature[] };

    for (const f of data.features ?? []) {
      const mag = f.properties.mag;
      if (!mag || mag < 1) continue;
      const place = f.properties.place ?? 'Камчатка';
      const [lng, lat, usgsDepth] = f.geometry.coordinates;
      const publishedAt = new Date(f.properties.time);
      const severity: 0 | 1 | 2 | 3 = severityForMagnitude(mag);

      // Зона по РАССТОЯНИЮ, а не по делению координат пополам. Прежний код
      // привязывал событие в 450 км от ближайшего маршрута так же уверенно,
      // как в двадцати, и пустого исхода не имел вовсе. Разбор — в
      // lib/services/safety/seismic-zones.
      const zones: string[] = zonesForEpicenter(lat, lng);

      const event: SeismicEvent = {
        source_id: `usgs/${f.id}`,
        source_url: `https://earthquake.usgs.gov/earthquakes/eventpage/${f.id}`,
        published_at: publishedAt,
        alert_type: 'earthquake',
        severity,
        title: `Землетрясение M${mag.toFixed(1)} — ${place.slice(0, 80)}`,
        description: `M${mag.toFixed(1)}, ${place}. Источник: USGS.`,
        affected_zones: zones,
        magnitude: mag,
        // Глубина — третья координата GeoJSON USGS; 0, отрицательная и
        // глубже 700 км — «не знаем» (depthKmForStorage).
        depth_km: depthKmForStorage(usgsDepth) ?? undefined,
        epicenter: place,
        lat,
        lng,
        expires_hours: severity >= 2 ? 48 : 24,
      };

      result.events.push(event);
      // Тот же толчок уже мог прийти от emsd.ru (с 24.09 он покрывает и M5+).
      // saveQuakeOnce сверяет по физике: кто пришёл вторым — не пишет.
      try {
        const status = await saveQuakeOnce(event);
        if (status === 'inserted') result.inserted++;
        else result.skipped++;
      } catch (e) {
        result.errors.push((e as Error).message);
      }
    }
  } catch (e) {
    result.errors.push(`usgs fetch: ${(e as Error).message}`);
  }
  return result;
}

// ── Один толчок — одно предупреждение, сколько бы агентств о нём ни сообщили ─
//
// Контент-дедуп saveEvent сравнивает ЗАГОЛОВКИ. Для сводок МЧС это верно, для
// землетрясений — нет: USGS пишет «M5.1 — 94 km SE of Petropavlovsk», КФ ЕГС —
// «ML 5.2 — 88 км от Петропавловска-Камчатского», и это один толчок, у которого
// разные агентства дали разные решения. По заголовку — два предупреждения и,
// с M5, два пуша туристу.
//
// Пока сейсмика шла из EQKam (M<5) и USGS (M5+), диапазоны не пересекались и
// дубль был невозможен. С 24.09 таблица emsd.ru покрывает всё от Ml 4 — и
// пересечение с USGS появилось в тот же день, что и источник.
//
// Сверка — по физике события: время очага, место, магнитуда.
//
//  ±30 с — разные агентства дают время очага с расхождением в секунды;
//          30 — с запасом на разные решения, но не на следующий толчок.
//  60 км — разброс эпицентров у разных сетей для одного события: 10–30 км
//          (оперативное и уточнённое решение самого emsd.ru для толчка 21.09
//          стоят в ~10 км друг от друга).
//  Δ ≤ 1 — магнитуды разных шкал (Ml, Mw, mb) у одного события расходятся на
//          доли единицы. Без этого условия афтершок через 20 с после главного
//          толчка в 40 км слился бы с ним и пропал из ленты: сильный афтершок
//          обычно на единицу и больше слабее главного.

/** Окно сверки по времени очага, секунд. */
export const SAME_QUAKE_SECONDS = 30;
/** Окно сверки по расстоянию между эпицентрами, км. */
export const SAME_QUAKE_KM = 60;
/** Наибольшее расхождение магнитуд одного события у разных агентств. */
export const SAME_QUAKE_MAG_DELTA = 1;

/**
 * Найти уже записанное предупреждение о ТОМ ЖЕ толчке от другого источника.
 *
 * Три исхода, и третий отдельный (§4.0):
 *   строка    — нашли: external_id совпавшей записи;
 *   null      — точно нет такого;
 *   'unknown' — проверить не смогли (нет координат, отказ БД).
 *
 * На 'unknown' вызывающий ПИШЕТ. Цена несимметрична, как у аренды окна:
 * лишний дубль стоит второго сообщения, пропущенное землетрясение — того, что
 * турист на склоне о нём не узнает.
 */
export async function findSameQuake(event: SeismicEvent): Promise<string | null | 'unknown'> {
  if (event.lat === undefined || event.lng === undefined || event.magnitude === undefined) {
    return 'unknown';
  }
  try {
    const { rows } = await query<{ external_id: string; lat: number; lng: number; magnitude: number | null }>(
      `SELECT external_id, lat::float8 AS lat, lng::float8 AS lng, magnitude::float8 AS magnitude
         FROM external_alerts
        WHERE alert_type = 'earthquake'
          AND lat IS NOT NULL
          AND lng IS NOT NULL
          -- created_at — время без пояса, записанное в UTC (node-pg отдаёт
          -- строку с офсетом, колонка без пояса офсет отбрасывает). Сессия
          -- базы на проде живёт в +03, и сравнение с timestamptz приводило
          -- created_at к +03: окно в ±30 с стояло на три часа мимо, и
          -- сверка не узнавала ни одного толчка (перепись задержки 01.10).
          -- Приводим ПАРАМЕТР к UTC без пояса — от пояса сессии не зависит.
          AND created_at BETWEEN ($1::timestamptz AT TIME ZONE 'UTC') - ($3::int * INTERVAL '1 second')
                             AND ($1::timestamptz AT TIME ZONE 'UTC') + ($3::int * INTERVAL '1 second')
          AND external_id IS DISTINCT FROM $2`,
      [event.published_at, event.source_id, SAME_QUAKE_SECONDS],
    );
    for (const r of rows) {
      if (distanceKm(event.lat, event.lng, r.lat, r.lng) > SAME_QUAKE_KM) continue;
      if (r.magnitude !== null && Math.abs(r.magnitude - event.magnitude) > SAME_QUAKE_MAG_DELTA) continue;
      return r.external_id;
    }
    return null;
  } catch (e) {
    // Отказ не глушится: имя проверки и причина — в лог (§4.0).
    console.error('[seismic-parser] findSameQuake: сверка не выполнилась:', (e as Error).message);
    return 'unknown';
  }
}

/**
 * Записать событие, если о ТОМ ЖЕ толчке ещё никто не сообщил. Единственный
 * путь записи землетрясений из источников, которые могут перекрываться.
 *
 * Отдельной функцией, а не строкой в каждом приёме: путей записи землетрясений
 * четыре (USGS, EQKam с сервера, EQKam от раннера, emsd.ru), и сверка, стоящая
 * в трёх из четырёх, работала бы в одну сторону — кто пришёл вторым через
 * четвёртый путь, тот и писал бы дубль. Первая редакция 24.09 так и вышла:
 * EQKam сверки не имел, и толчок, записанный emsd.ru, он повторил бы.
 *
 * Не землетрясения идут в saveEvent напрямую: у сводок МЧС свой, контентный
 * дедуп, и физическая сверка им не нужна.
 */
export async function saveQuakeOnce(event: SeismicEvent): Promise<'inserted' | 'skipped' | 'same_quake'> {
  if (event.alert_type === 'earthquake') {
    const same = await findSameQuake(event);
    // 'unknown' — тоже строка. До 01.12 здесь стояло `typeof same === 'string'`,
    // и «сверить не смогли» (толчок без координат или магнитуды, отказ БД)
    // читалось как «тот же толчок уже записан»: событие не писалось вовсе, а
    // глубина дописывалась записи с external_id 'unknown', которой нет. Шапка
    // findSameQuake обещает обратное — на 'unknown' пишем (§4.0).
    if (same !== null && same !== 'unknown') {
      await fillSameQuakeDepth(same, event);
      return 'same_quake';
    }
  }
  return saveEvent(event);
}

/**
 * Тот же толчок уже записан другим источником, но, возможно, без глубины
 * (28.11, #3904): emsd.ru и EQKam её называют, USGS — не всегда. Дописываем
 * глубину пришедшего вторым, только если у записанной её нет: условие держит
 * база (depth_km IS NULL), а не чтение здесь. Больше у чужой записи ничего не
 * меняется. Сбой не роняет приём: в лог с именем проверки.
 */
async function fillSameQuakeDepth(externalId: string, event: SeismicEvent): Promise<void> {
  const depth = depthKmForStorage(event.depth_km);
  if (depth === null) return;
  try {
    await query(
      `UPDATE external_alerts SET depth_km = $1 WHERE external_id = $2 AND depth_km IS NULL`,
      [depth, externalId],
    );
  } catch (e) {
    console.error('[seismic-parser] saveQuakeOnce: глубина того же толчка не дописана:', (e as Error).message);
  }
}

// ── КФ ФИЦ ЕГС РАН: таблица землетрясений с главной emsd.ru (24.09) ────────
//
// Решение владельца: «нам нужно переключиться на этот ресурс, tg не активен у
// них». Разбор таблицы — lib/services/safety/emsd-quakes.ts, скачивание —
// emsd-fetch.ts. Здесь — превращение строки в предупреждение ленты по ТЕМ ЖЕ
// правилам, что у остальных источников: важность — severityForMagnitude,
// зоны — zonesForEpicenter, запись — saveEvent.

export interface EmsdIngestResult extends ParseResult {
  /** Что разобралось из таблицы — для ответа heartbeat и разбора. */
  table: EmsdQuakeTable;
  /** Событие уже истекло бы к моменту записи — это история, а не угроза. */
  skippedExpired: number;
  /** Тот же толчок уже записан от другого источника. */
  skippedSameQuake: number;
}

/**
 * Внешний id: время очага до секунды. Уточнённое решение того же события
 * (магнитуда 4.1 → 4.2, время 03:09:36 → 03:09:35.9) попадает на тот же id и
 * гасится ON CONFLICT, а не становится вторым толчком. Дробные секунды
 * отброшены намеренно: они у источника разной длины и меняются при уточнении.
 */
export function emsdQuakeId(timeUtc: string): string {
  return `www.emsd.ru/eq/${timeUtc.replace(/\.\d+Z$/, 'Z')}`;
}

export async function ingestEmsdQuakes(html: string, nowMs: number = Date.now()): Promise<EmsdIngestResult> {
  const table = parseEmsdQuakes(html);
  const result: EmsdIngestResult = {
    events: [],
    inserted: 0,
    skipped: 0,
    // Жалобы разбора — это ОТКАЗЫ источника, и они обязаны сделать прогон
    // частичным, а не раствориться в «вставлено ноль».
    errors: [...table.problems],
    rawItems: table.rows.length,
    table,
    skippedExpired: 0,
    skippedSameQuake: 0,
  };

  for (const q of table.rows) {
    const severity = severityForMagnitude(q.ml);
    const expiresHours = severity >= 2 ? 48 : 24;
    const publishedAt = new Date(q.timeUtc);
    // В таблице десять последних событий, и при спокойной сейсмике они
    // растягиваются на дни. Истёкшее предупреждение — история: писать его
    // значило бы в первый же прогон выпустить в ленту толчки недельной
    // давности как свежие.
    if (publishedAt.getTime() + expiresHours * 3_600_000 < nowMs) {
      result.skippedExpired++;
      continue;
    }

    const distKm = Math.round(distanceKm(PETROPAVLOVSK.lat, PETROPAVLOVSK.lng, q.lat, q.lng));
    const epicenter = `${distKm} км от Петропавловска-Камчатского`;
    const ml = q.ml.toFixed(1);
    const event: SeismicEvent = {
      source_id: emsdQuakeId(q.timeUtc),
      source_url: EMSD_HOME_URL,
      published_at: publishedAt,
      alert_type: 'earthquake',
      severity,
      title: `Землетрясение ML ${ml} — ${epicenter}`,
      description:
        `Ml ${ml}, глубина ${q.depthKm} км, эпицентр ${q.lat}, ${q.lng} — ${epicenter}. ` +
        `Время очага ${q.timeUtc.replace('T', ' ').replace(/\.\d+Z$/, '')} UTC. ` +
        'Источник: КФ ФИЦ ЕГС РАН (emsd.ru).',
      affected_zones: zonesForEpicenter(q.lat, q.lng),
      magnitude: q.ml,
      depth_km: q.depthKm,
      epicenter,
      lat: q.lat,
      lng: q.lng,
      expires_hours: expiresHours,
    };

    result.events.push(event);
    try {
      const status = await saveQuakeOnce(event);
      if (status === 'inserted') result.inserted++;
      else if (status === 'same_quake') result.skippedSameQuake++;
      else result.skipped++;
    } catch (e) {
      result.errors.push((e as Error).message);
    }
  }
  return result;
}

// ── МЧС Камчатка ─────────────────────────────────────────────────────────────

/**
 * Город — место действия новости, а не охват угрозы (#3487, пункт 25).
 * Отдельной константой, чтобы правило «назван только город» узнавало именно
 * эту строку карты округов, а не сравнивало текст выражений.
 */
const PETROPAVLOVSK_RE = /петропавловск/i;

const MCHS_DISTRICT_ZONES: Array<[RegExp, string[]]> = [
  // Вачкажец/Сокоч/Начики — трасса на западное побережье, задевает обе зоны
  [/вачкажец|сокоч|начикинск/i, ['western', 'avachinsky']],
  // Елизовский район по контуру OSM (отношение 1783592) — и Долина гейзеров,
  // Узон, Карымский: все 27 мест восточной зоны (перепись районов 16.10,
  // #83). Восточная зона сюда НЕ добавлена: паводок 7–12.10 «на реках
  // Елизовского округа» лёг бы на Кроноцкий заповедник — то, что владелец
  // снял 09.10 (#2293); у сводок МЧС «Елизовский» — обжитая часть округа с
  // гидропостами. Решение 16.10 по карт-бланшу владельца — оставить так:
  // сводки о названных объектах востока (Кроноцкий, Узон, Карымский) зону
  // «eastern» и так получают картой вулканов выше.
  [/елизов/i,       ['avachinsky']],
  [PETROPAVLOVSK_RE, ['avachinsky']],
  [/быстринск/i,    ['western']],
  // Дальние округа — по координатам места, а не зоной (решение владельца
  // 09.10, #2293, lib/safety/krai-far.ts): Пенжинский был `northern`,
  // Олюторский — `eastern`, и паводок 7–12.10 на их реках лёг на Ключевскую,
  // Шивелуч и Кроноцкий за 500–750 км. Командоры (Алеутский) — отдельно.
  // Палана — свой городской округ (отношение OSM 1854136), центр Корякского
  // округа: перепись районов 16.10 нашла в нём четыре места, о которых
  // тревога МЧС, назвавшая Палану, не получила бы зоны.
  [/тигильск|карагинск|пенжинск|олюторск|палан/i, [KRAI_KORYAK_ZONE]],
  [/алеутск/i,      [KRAI_COMMANDER_ZONE]],
  // Северо-Курильский округ — Сахалинская область, своя метка
  // (lib/safety/kuril-north.ts, 16.10): сводка, назвавшая его, ложится на
  // Парамушир и Шумшу, а не на камчатскую зону.
  [/северо-курильск|парамушир|шумшу/i, [KURIL_NORTH_ZONE]],
  [/усть-камчатск/i,['northern']],
  // Мильковский округ — центральная долина реки Камчатки, дорога на север.
  // Своей зоны у центра в нашей четвёрке нет; ближайшая по географии и по
  // маршрутам — northern. Появился по циклону 10.08: округ был назван в
  // предупреждении, но в карте отсутствовал, и часть предупреждения уезжала
  // в дефолт `avachinsky` — то есть на чужие маршруты.
  [/мильков/i,      ['northern']],
  // Усть-Большерецкий округ — западное побережье (Охотское море). Появился по
  // сводке 29.07 «дорога мыс Левашова — посёлок Октябрьский в Усть-Большерецком
  // округе»: без строки округ уходил в дефолт `avachinsky`, то есть ограничение
  // на западном берегу вешалось на маршруты Авачинской группы.
  [/усть-большерецк/i,['western']],
  // Мыс Левашова — та же дорога Усть-Большерецкого округа (сводка 29.07
  // назвала её вместе с округом). Поздняя сводка может назвать мыс, не
  // повторив округ: без этой строки зона пустая и ограничение не доходит
  // до западных маршрутов. Голое «Октябрьский» сюда не ставим — такое
  // имя в крае не одно.
  [/левашов/i, ['western']],
  // Октябрьская коса — между Охотским морем и устьем Большой, у посёлка
  // Октябрьский (Усть-Большерецкий округ). Канал «Право на Руль» пишет о ней
  // без округа: «Октябрьскую косу закрыли для проезда» (10.10). Только «коса»:
  // голое «Октябрьский» есть и в других местах края.
  [/октябрьск[а-яё]*\s+кос[аеуыо]|кос[аеуыо][а-яё]*\s+октябрьск/i, ['western']],
  // Соболево — западное побережье. Сводка Минтура 06.08: режим повышенной
  // готовности из-за выхода медведей в село; без строки алерт уезжал в дефолт.
  [/соболев/i,      ['western']],
  // Природные парки: сводки Минтура называют объекты парками, не районами.
  [/налычев/i,      ['avachinsky']],
  // Реки. Паводковые пункты сводок называют реку, а не округ: «разливы на
  // реках Начилова и Большая Быстрая, на Амчигаче …, на Большой Воровской …»
  // (Минтур, 25.09). Без реки в карте такой пункт оставался без зоны и не
  // доходил ни до одного маршрута.
  //
  // Река вносится только с источником её места. Большая Воровская — сводка
  // УГМС 13.09: «на реке Большой Воровской, в районе села Соболево»
  // (tests/unit/hazard-grade.test.ts). Амчигача (в сводках и «Амчагача») и
  // Начилова — слово владельца 25.09: притоки Большой, Усть-Большерецкий
  // район, то есть та же западная зона, что у округа выше. По памяти я
  // относил Амчигачу к Соболевскому — зона совпала бы, а район нет; поэтому
  // река без источника в карту не идёт. Большая Быстрая — слово владельца
  // 25.09 следом: у реки Большой, Усть-Большерецкий район. Вносится ТОЛЬКО
  // полным именем: просто «Быстрая» называют и реку у Эссо (Быстринский
  // округ), и одноимённый шаблон увёл бы её предупреждение не туда.
  // Невнесённая река не ломает ничего: пункт остаётся в ленте без зоны.
  [/воровск/i,      ['western']],
  [/амч[иа]гач/i,   ['western']],
  [/начилов/i,      ['western']],
  [/больш[а-яё]*\s+быстр/i, ['western']],
];

/**
 * Ключи VOLCANO_ZONES стоят в именительном падеже, а в сводках вулкан почти
 * всегда склонён: «к вулкану Мутновскому», «опасность Мутновского»,
 * «на Авачинском». До 17.09 сравнение шло `includes(ключ)` и склонённую форму
 * не видело НИКОГДА — этого не замечали, потому что промах уходил в дефолт
 * `['avachinsky']`, и для Авачинской группы ответ случайно совпадал с верным.
 * Когда дефолт сняли, промах стал виден: тест «matches a volcano name» был
 * зелёным по стечению обстоятельств, а не по работе сопоставителя.
 *
 * Прилагательные (-ий/-ый/-ой) ловятся по основе с любым падежным окончанием;
 * существительные (Шивелуч, Толбачик, Узон) — по вхождению, их косвенные
 * формы содержат именительную. «Крашенинникова» в карте уже в родительном —
 * так пишут сводки.
 */
const VOLCANO_MATCHERS: Array<[RegExp, string[]]> = Object.entries(VOLCANO_ZONES).map(([name, z]) => {
  const adj = name.match(/^(.+?)(ий|ый|ой)$/);
  const src = adj
    ? `${adj[1]}(?:ий|ый|ой|ого|ому|им|ым|ом|ем|ая|ую|ие|ых|их)`
    : name;
  return [new RegExp(src, 'i'), z];
});

const APPROACH_BAN = /не приближ|не подход|воздержаться от|не рекоменду/i;

/**
 * Эти ключи совпадают с обычной географией, не только с вулканом:
 * Авачинская бухта, Корякский округ, горелый лес, камень, Кроноцкий заповедник.
 * Без слова «вулкан» или «сопка» запрет к ним не выдумывается.
 */
const AMBIGUOUS_VOLCANO_KEYS = new Set(['камень', 'горелый', 'авачинский', 'корякский', 'кроноцкий']);

function textNamesAVolcano(text: string): boolean {
  return /вулкан|сопк/i.test(text);
}

function volcanoLabel(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** Вулканы, названные в тексте. Пустой список — источник никого не назвал. */
export function volcanoesNamedIn(text: string): Array<{ key: string; zones: string[] }> {
  const lower = text.toLowerCase();
  const out: Array<{ key: string; zones: string[] }> = [];
  for (const [name, zones] of Object.entries(VOLCANO_ZONES)) {
    const adj = name.match(/^(.+?)(ий|ый|ой)$/);
    const src = adj
      ? `${adj[1]}(?:ий|ый|ой|ого|ому|им|ым|ом|ем|ая|ую|ие|ых|их)`
      : name;
    if (new RegExp(src, 'i').test(lower)) out.push({ key: name, zones });
  }
  return out;
}

/**
 * Граница у вершины: число километров стоит при словах о подходе, а не где-то
 * в той же фразе (ревью безопасности #3558: «пеплопад в радиусе 30 км, не
 * рекомендуется приближаться» — радиус пеплопада и запрет, а не граница).
 *   «не приближаться к вершине ближе 10 км» — «ближе N км» при слове о подходе;
 *   «разрешено приближение радиусе не более, чем на 10 км» — радиус сразу за
 *     словом о подходе;
 *   «подходить не более чем на 5 км от вершины» — «N км от вершины» после него;
 *   «ближе 10 км к вершине не подходить» — то же, слово о подходе после.
 */
const SUMMIT_RADIUS_RES: readonly RegExp[] = [
  /(?:приближ|подход)[а-яё]*[^.!?\d]{0,40}?ближе\s+(\d+(?:[.,]\d+)?)\s*км/iu,
  /ближе\s+(\d+(?:[.,]\d+)?)\s*км[^.!?\d]{0,25}?(?:приближ|подход)/iu,
  /(?:приближ|подход)[а-яё]*\s+(?:в\s+)?радиус[а-яё]*[^.!?\d]{0,30}?(\d+(?:[.,]\d+)?)\s*км/iu,
  /(?:приближ|подход)[а-яё]*[^.!?\d]{0,40}?(\d+(?:[.,]\d+)?)\s*км\s+(?:от|до)\s+вершин/iu,
];

/** Граница у вершины в километрах, как её написал источник; null — фраза её не называет. */
export function summitRadiusKm(sentence: string): string | null {
  for (const re of SUMMIT_RADIUS_RES) {
    const km = re.exec(sentence)?.[1];
    if (km) return km.replace('.', ',');
  }
  return null;
}

/**
 * Заголовок границы у вершины. Тот же, что у сводки 16.10 (миграция 1298):
 * «Шивелуч — разрешено приближение радиусе не более, чем на 10 км от
 * вершины» — это разрешение с границей, а не запрет подходить.
 */
export function summitRadiusTitle(volcano: string, km: string): string {
  return `Вулкан ${volcano}: не ближе ${km} км к вершине`;
}

/**
 * Строка «активные вулканы … не приближаться», которую однотемный
 * классификатор отбрасывал. По одному событию на названный вулкан.
 * Запрета нет или вулкан не назван — пусто, вулкан не выдумывается.
 *
 * Фраза с границей у вершины (20.11) — своё событие у своего вулкана.
 * Сводка Минтура пишет одной строкой «Не рекомендуется приближаться к
 * вулканам Мутновский, Безымянный, Ключевской, Крашенинникова. Шивелуч —
 * разрешено приближение радиусе не более, чем на 10 км от вершины», и запрет
 * первой фразы уходил всем пяти: в ленте стояло «Вулкан Шивелуч: не
 * приближаться». Теперь у Шивелуча — «не ближе 10 км к вершине», уровень 1,
 * описание — его фраза. Уровень и охват — как у той же записи сводки 16.10
 * (1298, 1301): граница — разрешение, а не запрет; оранжевый KVERT красит
 * карточку вулкана и без неё. Фраза границы без имени вулкана берёт вулкан
 * предыдущей фразы («Шивелуч: выброс пепла. Туристам не приближаться к
 * вершине ближе 10 км»); не нашлось и там — работает прежнее правило запрета.
 *
 * Охват всех этих событий — `named` (решение владельца 16.10, миграция 1301):
 * запрет подходить красит сам вулкан и места, привязанные к нему поимённо, а
 * не кольцо 25 км. До 20.11 разбор писал их с охватом по умолчанию — кольцом.
 */
export function approachVolcanoEvents(
  id: string,
  item: string,
  pubDate: string,
  link: string,
  sourcePrefix: string,
): SeismicEvent[] {
  const named = (text: string) => volcanoesNamedIn(text).filter((hit) => (
    !AMBIGUOUS_VOLCANO_KEYS.has(hit.key) || textNamesAVolcano(item)
  ));

  // Фразы с границей у вершины и их вулканы. Граница — только у фразы об
  // одном вулкане (своём или предыдущей фразы): «Шивелуч и Ключевской — …»
  // одной границей двоим не раздаётся, там работает прежнее правило запрета.
  const radius = new Map<string, { km: string; text: string[] }>();
  const radiusSentences = new Set<number>();
  const sentences = sentencesOf(item);
  sentences.forEach((sentence, i) => {
    const km = summitRadiusKm(sentence);
    if (!km) return;
    let hits = named(sentence);
    let text = [sentence];
    if (hits.length === 0 && i > 0) {
      hits = named(sentences[i - 1]);
      text = [sentences[i - 1], sentence];
    }
    if (hits.length !== 1) return;
    radiusSentences.add(i);
    if (!radius.has(hits[0].key)) radius.set(hits[0].key, { km, text });
  });

  // Запрет — по фразам без границы: «не приближаться … ближе 10 км» сам по
  // себе не запрет всем вулканам строки.
  const banSentences = sentences.filter((s, i) => !radiusSentences.has(i) && APPROACH_BAN.test(s));
  const ban = banSentences.length > 0;
  // Строже — запрет: вулкан, названный во фразе-запрете, получает запрет, даже
  // если другая фраза дала ему границу. Фраза-запрет без имени («не
  // рекомендуется приближаться к вулканам») касается всех вулканов строки.
  const bannedByName = new Set(banSentences.flatMap((s) => {
    const inBan = named(s);
    return (inBan.length > 0 ? inBan : named(item)).map(({ key }) => key);
  }));
  for (const key of [...radius.keys()]) if (bannedByName.has(key)) radius.delete(key);
  // Порядок — как у вулканов в строке до 20.11 (volcanoesNamedIn).
  const hits = named(item).filter(({ key }) => radius.has(key) || ban);
  if (hits.length === 0) return [];

  const publishedAt = new Date(pubDate);
  if (Number.isNaN(publishedAt.getTime())) return [];
  const day = publishedAt.toISOString().slice(0, 10);
  const sourceUrl = link || 'https://41.mchs.gov.ru';
  return hits.map(({ key, zones }) => {
    const bound = radius.get(key);
    return {
      source_id: `${sourcePrefix}/${day}/v${titleFingerprint(key)}`,
      source_url: sourceUrl,
      published_at: publishedAt,
      alert_type: 'volcanic_eruption' as const,
      severity: bound ? 1 as const : 2 as const,
      title: bound ? summitRadiusTitle(volcanoLabel(key), bound.km) : `Вулкан ${volcanoLabel(key)}: не приближаться`,
      // У запрета — строка без чужих фраз границы: «Шивелуч — разрешено …»
      // в описании запрета Мутновского читалось бы как условие Мутновского.
      description: (bound ? bound.text.join(' ') : radius.size > 0 ? sentences.filter((_, i) => !radiusSentences.has(i)).join(' ') : item).slice(0, 800),
      affected_zones: zones,
      volcano_name: volcanoLabel(key),
      volcano_scope: 'named' as const,
      expires_hours: 48,
    };
  });
}

export function mchs_zones(text: string): string[] {
  // Название вулкана в тексте — точнее административного района (переиспользуем
  // ту же карту, что и для КБГС РАН, а не только 9 паттернов по районам).
  //
  // ОБЪЕДИНЕНИЕ, а не первый матч: сводка Минтура 06.08 одной строкой не
  // рекомендовала Ключевской, Безымянный, Мутновский, Шивелуч и Крашенинникова —
  // это три зоны (northern, avachinsky, eastern). Первый матч оставлял только
  // northern, и предупреждение о Мутновском не доходило до карточек Авачинской
  // группы.
  const lower = text.toLowerCase();
  const zones = new Set<string>();
  for (const [re, vZones] of VOLCANO_MATCHERS) {
    if (re.test(lower)) vZones.forEach((z) => zones.add(z));
  }
  if (zones.size > 0) return [...zones];
  for (const [re, dZones] of MCHS_DISTRICT_ZONES) {
    if (re.test(text)) dZones.forEach((z) => zones.add(z));
  }
  if (zones.size > 0) return [...zones];
  // «Южная половина края» — часть края, а не весь он: проверяется ДО
  // общекраевого, как и округ (решение владельца 04.10, lib/safety/krai-south).
  if (namesKraiSouth(text)) return [KRAI_SOUTH_ZONE];
  if (KRAI_WIDE_RE.test(text)) return [...ALL_ZONES];
  // Ни вулкана, ни округа, ни слова «по краю» — зона НЕ УСТАНОВЛЕНА, и это
  // возвращается как есть. До 17.09 здесь стояло `['avachinsky']`: паводок в
  // Соболевском округе (западное побережье, ~300 км) красил в красный
  // смотровые в центре Петропавловска, потому что Соболевского не было в
  // списке округов и «не знаю где» превращалось в «Авачинская». Дважды до
  // того чинили по округу за раз (Усть-Большерецкий 29.07, Мильковский
  // 10.08) — дефолт оставался. Пустой массив — третий исход §4.0: событие
  // сохраняется, видно в общекраевой ленте, в журнал уходит geo_unmatched,
  // но места не красит. Так же с 11.08 живут далёкие землетрясения USGS
  // (seismic-zones.ts); SQL-предикаты в safety-ingest и collect-signals с
  // 17.09 читают пустоту как «никого», а не «всех».
  return [];
}

/**
 * Текст называет из всей географии края только Петропавловск: ни вулкана, ни
 * округа, ни «по краю», ни юга края.
 */
function namesOnlyTheCity(text: string): boolean {
  if (!PETROPAVLOVSK_RE.test(text)) return false;
  const lower = text.toLowerCase();
  for (const [re] of VOLCANO_MATCHERS) if (re.test(lower)) return false;
  for (const [re] of MCHS_DISTRICT_ZONES) if (re !== PETROPAVLOVSK_RE && re.test(text)) return false;
  return !namesKraiSouth(text) && !KRAI_WIDE_RE.test(text);
}

/**
 * Слова, которыми говорит предупреждение, а не новость: прогноз, режим,
 * запрет, совет, сила явления, выход зверя, сход, подтопление. Список нарочно
 * широкий: правило ниже срабатывает только там, где ни одного из них нет.
 */
const CITY_WARNING_RE = /предупрежд|ожида|прогноз|режим|опасн|угроз|сохраня|закрыт|перекрыт|ограничен|приостанов|отмен|осторожн|рекоменд|воздерж|избега|не\s+выход|эвакуа|эвакуир|порыв|м\/с|балл|вышел|вышла|вышли|выход|замечен|сход|подтоп|затоп|пропал/;

/**
 * Городская новость без предупреждения — не тревога зоны (#3487, пункт 25).
 *
 * «Петропавловск» в карте округов даёт зону `avachinsky`, а в неё входят и
 * Налычево, и Мутновский, и Южно-Камчатский заказник. Для сводки погоды по
 * городу это допустимо: явление погоды на город не кончается. Но новость, у
 * которой город — место действия, а предупреждения нет («В
 * Петропавловске-Камчатском кинологи показали, как собаки ищут людей в
 * лавине»), расходилась по той же зоне на 168 карточек. Такое событие
 * сохраняется без зоны: оно остаётся в общекраевой ленте и в журнале как
 * geo_unmatched, но места не красит — тот же исход «не установлено», что у
 * текста без всякой географии (§4.0).
 *
 * Правило узкое намеренно. Назван округ, вулкан или «по краю» — правило
 * молчит. Есть хоть одно слово предупреждения (CITY_WARNING_RE), прямой
 * запрет туристам или разряд опасного явления — правило молчит. Точку города
 * с малым радиусом здесь не заводим: радиусных родов у зонального правила нет
 * (alert-place-scope.ts), а придуманный радиус — та же выдумка.
 */
export function isCityNewsWithoutWarning(text: string): boolean {
  if (!namesOnlyTheCity(text)) return false;
  const lower = text.toLowerCase();
  if (CITY_WARNING_RE.test(lower)) return false;
  return !addressesTouristsWithBan(lower) && !declaresHazardGrade(lower);
}

/** Стабильный отпечаток заголовка (djb2 по нормализованному тексту). */
export function titleFingerprint(title: string): string {
  const norm = title.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, ' ').trim();
  let h = 5381;
  for (let i = 0; i < norm.length; i++) {
    h = ((h << 5) + h + norm.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

/**
 * Заголовок для поста без заголовка (ВК, МАХ: весь текст приходит в description).
 *
 * До этого title оставался пустым и уезжал в external_alerts как есть — на
 * карточке маршрута турист видел пустую строку в списке предупреждений. Берём
 * первую фразу: у сводок она и есть суть пункта («На вулкане Шивелуч произошел
 * пепловый выброс»).
 *
 * Фраза длиннее потолка режется по границе слова и кончается многоточием
 * (#2293). До 09.10 она резалась ровно на 200-м знаке: гидро-алерт ушёл в
 * get_guardian_context заголовком «…до 40 сантиметров в сутки, на» и не
 * читался как предупреждение — обрыв на полуслове выглядит как сбой, а не
 * как сокращение. Полный текст остаётся в описании.
 *
 * Первая фраза — по sentencesOf, а не до первой точки (20.11): сводка Минтура
 * легла в ленту заголовком «Автодорога «Палана — аэропорт»: подмыв у моста
 * через р» — фраза кончалась на сокращении «р.». Фраза короче 10 знаков
 * («Внимание!») заголовком не служит, как и прежде: тогда берётся весь текст.
 */
export function titleFromText(text: string): string {
  // Пожелание перед предупреждением заголовком не становится (#4625): строкой
  // «желают тебе #БезопасныхВыходных» пост о лавинах стоял на каждом месте.
  const body = withoutLeadingWishes(text);
  const raw = cleanPostText(body);
  const noGreeting = stripGreeting(raw).trim();
  const clean = noGreeting.length >= 10 && !isWellWishPost(noGreeting) ? noGreeting : raw;
  const sentence = (sentencesOf(clean)[0] ?? clean).replace(/[.!?]+$/u, '').trim();
  const first = headingLine(body) ?? (sentence.length >= 10 ? sentence : clean);
  // Сначала обрезка, потом чистка (#4942, ревью Bugbot 02.01) — в том же
  // порядке, в каком чистка ленты правит уже записанный заголовок: он лежит
  // обрезанным. Наоборот длинная фраза с вводным словом дала бы на приёме
  // заголовок на слово длиннее, чем у записи, и повтор лёг бы второй строкой.
  if (first.length <= ALERT_TITLE_MAX) return tidyAlertTitle(first);
  // Место под многоточие; последнее слово, не влезшее целиком, и висящая
  // пунктуация перед ним уходят.
  const room = first.slice(0, ALERT_TITLE_MAX - 1);
  const space = room.lastIndexOf(' ');
  const head = (space > ALERT_TITLE_MAX / 2 ? room.slice(0, space) : room).replace(/[\s,;:—–-]+$/u, '');
  return tidyAlertTitle(`${head}…`);
}

/**
 * Вводное слово продолжения в начале заголовка. Уже, чем
 * `CONTINUATION_START_RE`: ошибиться можно только в сторону «оставить».
 *   - «так», «кроме того», «помимо этого» — только с запятой: «Так
 *     называемый…», «Кроме того случая…», «Помимо этого маршрута закрыт…» —
 *     не вводные. «Кроме того, что …» — придаточное, его не трогаем.
 *   - «при этом» запятой не отделяется, а перед существительным это предлог с
 *     местоимением: «При этом ветре выход в море закрыт» (ревью Bugbot 02.01).
 *     Снимается только перед предлогом: «При этом в селе Соболево…».
 */
const TITLE_LEAD_IN_RE = new RegExp(
  '^(?:'
  + '(?:так|кроме\\s+того|помимо\\s+этого),\\s+(?!что(?![а-яё]))'
  + '|также,?\\s+'
  + '|при\\s+этом,?\\s+(?=(?:в|во|на|по|у|с|со|к|ко|из|за|от|до|для|над|под|около|возле|вблизи)\\s)'
  + ')',
  'iu',
);

/**
 * Заголовок без следов соседней строки (#4942, 31.12).
 *
 * Пункт сводки, ставший своим предупреждением, нёс в заголовке знаки того, что
 * он часть списка. Лента 30–31.12 дословно:
 *   - «Природный парк «Южно-Камчатский», маршруты закрыты,» — пункт списка
 *     кончается запятой или точкой с запятой (так пишет турпортал: «„Налычево“,»
 *     в сводке 19.12), а первая фраза теряла только `. ! ?`;
 *   - «Кроме того, лавинная опасность объявлена на территориях Кроноцкого
 *     заповедника и Ключевской группы вулканов» — строка законно осталась своим
 *     пунктом (`glueContinuations`: она называет вулкан), но её заголовок
 *     начинался со слов, которые отсылают к строке выше. На карточке места
 *     строки выше нет.
 * Такая строка стояла причиной красного статуса на 17 местах и читалась как
 * сбой ленты.
 *
 * Правится только заголовок. Текст пункта (описание) и отпечаток поста
 * (`titleKeyFromText`) прежние: иначе уже записанный пост лёг бы второй
 * строкой. Остаток короче 10 знаков заголовком не служит — тогда вводное
 * слово остаётся на месте.
 */
export function tidyAlertTitle(title: string): string {
  let out = title.replace(/[\s,;]+$/u, '');
  // До неподвижной точки (ревью Bugbot 02.01): «Кроме того, также …» несёт два
  // вводных слова. Заголовок чистят и приём, и запись, и чистка ленты; сняв по
  // одному слову за вызов, они дали бы одной строке разные заголовки.
  for (;;) {
    const lead = TITLE_LEAD_IN_RE.exec(out);
    if (!lead) return out;
    const rest = out.slice(lead[0].length);
    if (rest.length < 10) return out;
    out = rest.charAt(0).toLocaleUpperCase('ru-RU') + rest.slice(1);
  }
}

/**
 * Первая строка поста, если она сама заголовок (#3216).
 *
 * cleanPostText схлопывает переносы строк, и первая фраза бралась до первой
 * точки. У поста, который открывается строкой-заголовком без точки, в
 * заголовок уезжало и следующее предложение: 10.11 пост ГИМС про осенний лёд
 * лёг в ленту строкой «…об опасности осеннего льда То и дело можно заметить
 * жителей…», и на карточке каждого места стоял рядом с собой короче.
 *
 * Строка считается заголовком, только когда это видно по самому тексту: в ней
 * нет конца фразы (. ! ?), она не кончается двоеточием (не вводит список) и
 * следующая непустая строка начинается с заглавной буквы или цифры — то есть
 * это не перенос посреди фразы. Иначе — null, и работает прежнее правило.
 *
 * Двоеточие ВНУТРИ строки заголовку не мешает (Bugbot к #3217): «Штормовое
 * предупреждение: усиление ветра до 30 м/с» — заголовок целиком, и прежнее
 * правило первой фразы, на точке не останавливаясь у двоеточия, приклеило бы
 * к нему следующее предложение.
 *
 * Приветствие снимается построчно, а не со всего текста (Bugbot к #3217):
 * GREETING_RE кончается и переводом строки, и на тексте с переносами съедал
 * всю первую строку «Друзья, внимание: сход лавин на перевале», хотя
 * предупреждение — она. Строка выбрасывается, только если в ней нет ничего,
 * кроме приветствия и обращения (greetingOnlyLine).
 */
function headingLine(text: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => cleanPostText(stripGreeting(cleanPostText(l)))).filter((l) => l !== '');
  // Строки-приветствия перед заголовком («Доброе утро!», «Уважаемые жители и гости края»).
  let skip = 0;
  while (skip < 3 && skip < lines.length && greetingOnlyLine(lines[skip])) skip++;
  if (lines.length - skip < 2) return null;
  const head = lines[skip];
  const next = lines[skip + 1];
  if (head.length < 10 || /[.!?…]/.test(head) || /:$/.test(head)) return null;
  if (!/^[\p{Lu}\p{N}]/u.test(next)) return null;
  return head;
}

/** Слово приветствия в начале строки — то же перечисление, что у GREETING_RE. */
const GREETING_HEAD_RE = /^(?:доброе\s+утро|добрый\s+(?:день|вечер)|друзья|здравствуйте|привет[а-яё]*|уважаемые\s+[а-яё]+(?:\s+и\s+[а-яё]+)*)/iu;

/**
 * В строке только приветствие и обращение: после слова приветствия — не
 * больше трёх слов («Доброе утро, Камчатка», «Уважаемые жители и гости
 * полуострова»). Строка длиннее — уже сообщение, и её не выбрасывают.
 */
function greetingOnlyLine(line: string): boolean {
  const m = GREETING_HEAD_RE.exec(line);
  if (!m) return false;
  const rest = line.slice(m[0].length).replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
  return rest === '' || rest.split(' ').length <= 3;
}

/**
 * Ключ отпечатка поста без заголовка — первая фраза, обрезанная на 200-м
 * знаке, как её брал заголовок до 09.10.
 *
 * Отделён от заголовка намеренно: отпечаток входит в external_id, и смена
 * правила обрезки поменяла бы id уже сохранённых постов. Тот же пост на
 * следующем приёме лёг бы второй строкой, и карточка показала бы одно
 * предупреждение дважды — оборванным и целым.
 */
export function titleKeyFromText(text: string): string {
  const clean = cleanPostText(text);
  const first = /^[^.!?]{10,200}/.exec(clean)?.[0] ?? clean;
  return first.trim().slice(0, ALERT_TITLE_MAX);
}

/** Потолок заголовка алерта (`external_alerts.title`). */
const ALERT_TITLE_MAX = 200;

function cleanPostText(text: string): string {
  // Ведущие не-буквы снимаем: в постах МЧС строка начинается с булавки или
  // другого значка, и он уезжал в заголовок алерта на главную. Эмодзи в
  // интерфейсе запрещены (CLAUDE.md §4), а «📌К тушению…» именно так и
  // выглядело на экране владельца 07.09. Та же чистка, что у splitSummaryItems.
  return text.replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+/u, '').trim();
}

/**
 * Разбор суточной сводки на самостоятельные пункты.
 *
 * Сводка ГУ МЧС — многотемный документ: в одном посте пеплопад на севере,
 * оползни на юге и дорожное ограничение на западе. Классификатор же однотемный
 * (цепочка if/else даёт ОДИН тип, ОДИН severity, ОДНУ зону), и на живой сводке
 * 29.07 это проверено: весь пост схлопывался в `volcanic_eruption` severity 1
 * с зоной первого встреченного вулкана — предупреждение о Мутновском уезжало
 * на северные маршруты, а дорога терялась совсем.
 *
 * Маркер пункта не зашиваем (в коде эмодзи запрещены) — режем по строкам и
 * снимаем любую ведущую не-букву. Строки короче 25 знаков — подписи и период
 * сводки, не темы.
 */
export function splitSummaryItems(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^[^\p{L}\p{N}]+/u, '').trim())
    .filter((l) => l.length >= 25);
}

/** Вводные слова продолжения: строка с них может быть частью верхнего пункта. */
const CONTINUATION_START_RE = /^(?:так|также|кроме\s+того|помимо\s+этого|при\s+этом)(?:,|\s)/iu;

/**
 * Склейка продолжений одного пункта (#3933, 01.12).
 *
 * Пост МЧС о ветре в Олюторском районе 29.11 лёг в ленту обрывками: строка
 * «Также, по данным УГМС, 30 ноября утром … на побережье Олюторского района
 * прогнозируется штормовой ветер» стала своим предупреждением с этим
 * заголовком рядом с первой строкой поста о том же ветре.
 *
 * Но «Также», «Кроме того», «При этом» в суточной сводке так же часто
 * открывают НОВУЮ тему: «Также закрыт проезд по автодороге Ключи —
 * Козыревск», «При этом в селе Соболево замечен медведь». Склеить такую
 * строку — потерять закрытие дороги или медведя: у склеенного пункта один
 * тип и один заголовок. Поэтому строка с вводного слова приклеивается, только
 * когда склейка ничего не теряет (`gluingKeeps`): строка не называет вулкан
 * (у вулкана своё правило подхода); её собственное событие, если оно есть, —
 * того же рода, что у верхнего пункта (иначе медведь лёг бы в ленту под
 * заголовком о ветре); склеенный пункт сохраняет род, важность и зоны обеих
 * частей. Иначе строка остаётся своим пунктом, как до этой правки.
 *
 * Заголовок склеенного пункта — первая фраза верхней строки: строке MAX без
 * точки в конце точка дописывается, иначе заголовок и отпечаток поста
 * (`titleKeyFromText`) вобрали бы «Так, в районе …», и уже записанный пост
 * лёг бы второй строкой.
 */
function glueContinuations(lines: string[], classify: (text: string) => SeismicEvent | null): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    if (prev !== undefined && CONTINUATION_START_RE.test(line) && volcanoesNamedIn(line).length === 0) {
      const glued = `${prev}${/[.!?…]$/u.test(prev) ? '' : '.'} ${line}`;
      if (gluingKeeps(classify(prev), classify(line), classify(glued))) {
        out[out.length - 1] = glued;
        continue;
      }
    }
    out.push(line);
  }
  return out;
}

/**
 * Роды, у которых событие — названный объект, а не зона: дорога (тема — по
 * заголовку), парк (тема — по паркам). Своё событие строки такого рода о
 * ДРУГОМ объекте — новая тема, а не продолжение (ревью Bugbot 01.12): «Также
 * закрыт автозимник Анавгай — Тигиль» после закрытия другой дороги, склеенный
 * с ней, получил бы чужой заголовок, а маршрут «Зимник Анавгай — Тигиль»
 * узнаёт закрытие своей дороги только по заголовку тревоги
 * (`roadAlertNamesRoute`) — и стоял бы «Идти» при закрытом зимнике. Погода и
 * паводок — по зонам: их продолжения склеиваются, как просил #3933.
 */
const OBJECT_KEYED_TYPES: ReadonlySet<string> = new Set(['road_closure', 'park_closure', 'park_reopening', 'park_route_opening']);

/** Склеенный пункт сохраняет род, важность и зоны обеих частей. */
function gluingKeeps(top: SeismicEvent | null, line: SeismicEvent | null, glued: SeismicEvent | null): boolean {
  if (line !== null && (top === null || top.alert_type !== line.alert_type)) return false;
  if (line !== null && top !== null && OBJECT_KEYED_TYPES.has(line.alert_type) && topicKey(line) !== topicKey(top)) return false;
  for (const part of [top, line]) {
    if (part === null) continue;
    if (glued === null || glued.alert_type !== part.alert_type || glued.severity < part.severity) return false;
    if (!part.affected_zones.every((z) => glued.affected_zones.includes(z))) return false;
  }
  return true;
}

/**
 * Пункты сводки Минтура с учётом раздела (12.11). Сводка о доступности делит
 * пункты разделами: «Природные парки:», «Транспортная доступность:». Под
 * «Природными парками» строка называет парк без слова «парк»: «„Налычево“ и
 * „Южно-Камчатский“, „Быстринский“ — маршруты закрыты», «„Вилючинский“ —
 * маршруты открыты для посещения». Поодиночке такая строка не узнавалась как
 * парк: закрытие трёх парков уходило «закрытой дорогой», открытие терялось.
 * Здесь строке раздела парков возвращается слово из её заголовка — «Природный
 * парк …»; дальше её судят те же правила закрытия и открытия, что и любую.
 * Раздел кончается на следующем заголовке (короткая строка с двоеточием).
 *
 * Слово «парк» возвращается только строке, которая начинается названием в
 * кавычках (20.11). Строка вулканов «Не рекомендуется приближаться к вулканам
 * …» стоит в разделе парков без своего заголовка, и в ленту она уходила с
 * описанием «Природный парк Не рекомендуется…».
 *
 * Строка без маркера между двумя пунктами с одним и тем же маркером —
 * продолжение верхнего пункта (20.11): синий кружок и «Проезд „п. Термальный —
 * Вилючинский перевал“: строго по пропускам.», ниже «График работы КПП:
 * 07:00–08:00, …», ниже снова кружок и «Автодорога …». Поодиночке график не узнавался ни
 * как дорога, ни как что-то ещё и терялся. Только между одинаковыми
 * маркерами: сводка 21.10 чередует пункты с маркером и без, и там строка без
 * маркера — свой пункт («Природный парк „Ключевской“ – маршруты закрыты» под
 * восклицательным знаком «Все маршруты „Налычево“ закрыты…»). Пустая строка и заголовок раздела
 * продолжение обрывают.
 */
/**
 * Заголовок списка парков (сводки турпортала 19.12 и 24.12, #4566):
 * «Закрыты природные парки:», «Открыта часть маршрутов в природных парках:».
 * Сами парки стоят ниже, каждый своей строкой и одним названием в кавычках.
 * Поодиночке такая строка — ни закрытие, ни открытие: в ней нет глагола, и
 * она короче пункта. Обе сводки дали вулканы и дороги и ни одного парка, а
 * места парков стояли «статус не известен: последняя сводка от 20.11».
 *
 * Заголовок раздела «Природные парки:» сюда не входит: под ним строка несёт
 * своё сказуемое («„Налычево“ — маршруты закрыты»), и ей возвращается только
 * слово «парк».
 */
function isParkListHeader(line: string): boolean {
  return /^[^.!?]{3,80}:$/.test(line)
    && /природн[а-яё]*\s+парк/i.test(line)
    && !/^природн[а-яё]*\s+парк/i.test(line);
}

export function minturSummaryItems(text: string): string[] {
  const lines = text.split('\n').map((raw) => ({
    marker: /^[^\p{L}\p{N}«„"\s]+/u.exec(raw.trimStart())?.[0] ?? '',
    // Кавычку перед названием оставляем: «„Налычево“ и …» без неё читается обрывком.
    line: raw.replace(/^[^\p{L}\p{N}«„"]+/u, '').trim(),
  }));
  // Заголовок списка парков длиннее обычного заголовка раздела: «Открыта
  // часть маршрутов в природных парках:» — 43 знака (сводка 24.12, #4566).
  const isHeader = (line: string) => /^[^.!?]{3,40}:$/.test(line) || isParkListHeader(line);
  const plain = (i: number) => i < lines.length && lines[i].line !== '' && lines[i].marker === '' && !isHeader(lines[i].line);
  const continued = new Set<number>();
  for (let i = 1; i < lines.length; i++) {
    const above = lines[i - 1];
    if (!plain(i) || above.marker === '' || above.line === '' || isHeader(above.line)) continue;
    let j = i;
    while (plain(j)) j++;
    if (j < lines.length && lines[j].marker === above.marker) {
      for (let k = i; k < j; k++) continued.add(k);
    }
    i = j - 1;
  }

  const out: string[] = [];
  let parks = false;
  // Заголовок списка парков, чьи пункты — одни названия (#4566).
  let parkList: string | null = null;
  // Пункт, к которому идёт продолжение: только что записанный.
  let openItem = false;
  lines.forEach(({ line }, i) => {
    if (!line) {
      openItem = false;
      return;
    }
    if (isHeader(line)) {
      parks = /^природн[а-яё]*\s+парк/i.test(line);
      parkList = isParkListHeader(line) ? line : null;
      openItem = false;
      return;
    }
    if (parkList !== null) {
      // Пункт списка — строка, начатая названием в кавычках. Ей возвращаются
      // слова её заголовка: «Закрыты природные парки: «Вилючинский»». Первая
      // строка без названия список кончает.
      if (/^[«„"]/u.test(line)) {
        out.push(`${parkList} ${line.replace(/[;,.]\s*$/, '')}`);
        openItem = true;
        return;
      }
      parkList = null;
    }
    if (continued.has(i) && openItem) {
      out[out.length - 1] = `${out[out.length - 1]} ${line}`;
      return;
    }
    const item = parks && /^[«„"]/u.test(line) && !/парк|заповедник/i.test(line) ? `Природный парк ${line}` : line;
    openItem = item.length >= 25;
    if (openItem) out.push(item);
  });
  return out;
}

/**
 * Классификация поста целиком: одна тема — одно событие, сводка — несколько.
 *
 * Разбор включается только для постов БЕЗ заголовка (соцканалы ВК/МАХ, где
 * сводки и живут) и только если пунктов набралось хотя бы три, а разных тем —
 * хотя бы две. Item ленты RSS с заголовком остаётся одним событием: там правило
 * «одно предупреждение — один item» верно, и дробить его — значит вернуть ту
 * самую шестикратную россыпь одного предупреждения, от которой уходили.
 */
/**
 * Сводка Минтура о доступности туристических объектов (kamgov.ru/mintur).
 * С 21.10 выпуск называется «Еженедельная сводка о доступности туристических
 * объектов» — без слова «оперативная» (посты t.me/visitkamchatka41 29.10 и
 * 21.10); прежнее правило такую сводку не узнавало и отдало бы её одним
 * событием целиком.
 */
export function isMinturBulletin(text: string): boolean {
  return /(?:оперативн|еженедельн)[а-я]* сводк/i.test(text) && /доступност[а-я]* туристическ/i.test(text);
}

/**
 * Источники, у которых пост — недельная сводка Минтура, а не оперативное
 * сообщение: запрет из неё живёт до следующего выпуска (168 ч), а не 48
 * (issue #1985: Мутновский зелёный при живой рекомендации). kamgov — сам
 * раздел Минтура, kamtoday — его пересказ (#2064), visitkamchatka — турпортал
 * края и его Telegram-канал, где сводка публикуется слово в слово (29.10).
 */
export const WEEKLY_BULLETIN_PREFIXES: readonly string[] = ['kamgov', 'kamtoday', 'visitkamchatka'];
export function isWeeklyBulletinSource(sourcePrefix: string): boolean {
  return WEEKLY_BULLETIN_PREFIXES.includes(sourcePrefix);
}

function topicKey(ev: SeismicEvent): string {
  // Один вулкан — одна тема: иначе Безымянный, Шивелуч и Ключевской
  // схлопываются в «север» и в баннере остаётся только первый.
  if (ev.volcano_name) return `${ev.alert_type}|v:${ev.volcano_name.toLowerCase()}`;
  if (ev.alert_type === 'road_closure') return `${ev.alert_type}|${titleFingerprint(ev.title)}`;
  // Закрытие парка привязано парком, а зон у него нет (#2133): два пункта
  // сводки о разных парках («Налычево закрыто до 24 октября», «Ключевской —
  // на зимний сезон», 21.10) по пустым зонам сходились в одну тему, и второй
  // парк терялся.
  // Открытие — тем же ключом: «Ключевской открыт», «Быстринский открыт» — два события.
  if (ev.alert_type === 'park_closure' || ev.alert_type === 'park_reopening') return `${ev.alert_type}|p:${[...(ev.affected_parks ?? [])].sort().join(',')}`;
  // Открытие маршрута — по его имени в заголовке (#4266): два маршрута — два события.
  if (ev.alert_type === 'park_route_opening') return `${ev.alert_type}|${titleFingerprint(ev.title)}`;
  return `${ev.alert_type}|${[...ev.affected_zones].sort().join(',')}`;
}

function citeEvents(
  events: SeismicEvent[],
  description: string,
  link: string,
  kept: ReadonlyMap<SeismicEvent, string> = new Map(),
): SeismicEvent[] {
  // Период дописывается только если сводка его назвала. Без периода ссылка
  // остаётся в source_url и в описание не подставляется «на всякий случай».
  const period = parseBulletinPeriod(description)?.label ?? null;
  if (!period) return events;
  const source = link.trim();
  for (const ev of events) ev.description = citeBulletin(ev.description, source || null, period, kept.get(ev) ?? null);
  return events;
}

function coarseMultiVolcano(raw: SeismicEvent | null, approaches: readonly SeismicEvent[]): boolean {
  if (!raw || raw.alert_type !== 'volcanic_eruption' || raw.volcano_name) return false;
  if (approaches.length < 2) return false;
  // Заголовок — первая фраза. «Оперативная информация…» вулканов не называет,
  // список стоит во второй фразе того же поста. Одна названная в заголовке
  // гора — пеплопад, его общей фразой не подменяем.
  const inTitle = volcanoesNamedIn(raw.title);
  if (inTitle.length === 1) return false;
  return volcanoesNamedIn(`${raw.title} ${raw.description}`).length > 1;
}

/**
 * Строка, которую обычный классификатор не разложил по вулканам.
 * Одно «не рекомендуется посещать вулканы A, B, C» классификатор берёт
 * целиком и без имени. Тогда здесь остаются события по каждому названному
 * вулкану, иначе короткий пост MAX теряет запрет.
 */
function approachIfUnclassified(
  id: string,
  item: string,
  pubDate: string,
  link: string,
  sourcePrefix: string,
): SeismicEvent[] {
  const raw = classifyMchsItem(id, '', item, pubDate, link, sourcePrefix);
  const approaches = approachVolcanoEvents(id, item, pubDate, link, sourcePrefix);
  if (coarseMultiVolcano(raw, approaches) && raw) {
    for (const ev of approaches) ev.expires_hours = raw.expires_hours;
    return approaches;
  }
  if (raw) return [];
  return approaches;
}

function withoutCoarseVolcanoBan(whole: SeismicEvent | null, extras: SeismicEvent[]): SeismicEvent[] {
  if (!whole) return extras;
  const named = extras.filter((ev) => ev.volcano_name);
  if (coarseMultiVolcano(whole, named)) return extras;
  return [whole, ...extras];
}

/**
 * Срок, названный словами в посте («до вечера 1 декабря», «по 2 декабря» —
 * lib/safety/dated-warning, 01.12). Фразы о дорогах из поиска убраны:
 * «движение закрыто с 30 ноября по 4 декабря» — срок ремонта, а не явления.
 */
function postUntil(postText: string, publishedAt: Date): { end: Date; phrase: string } | null {
  const warningText = postText
    .split(/\n|(?<=[.!?])\s+/)
    .filter((s) => !detectRoadRestriction(s))
    .join('\n');
  return untilWarningMatch(warningText, publishedAt);
}

/** Предел описания события — тот же, что у классификатора. */
const EVENT_DESCRIPTION_MAX = 800;

/**
 * Продлить событие до срока из поста. Только больше, никогда меньше.
 *
 * Строка в базе должна нести тот же срок: пятиминутный проход сроков
 * (dated-warning-cap) читает заголовок и записанное описание, а описание —
 * это одна строка поста, обрезанная до 800 знаков. Если в нём срока нет,
 * проход срезал бы продлённое обратно до «на N» из заголовка (независимая
 * проверка 01.12). Поэтому срок дописывается в описание: «Срок по сообщению
 * МЧС: до середины дня 2 декабря.» — слова самого МЧС, не догадка.
 *
 * Срок встаёт В НАЧАЛО описания и дописывается ДО хвостов разбора (ревью
 * Bugbot 01.12): запрет сплава (`attachRiverBan`) и период сводки
 * (`citeBulletin`) кладут свой текст в конец и ради него режут начало, а
 * дописка в конец резала бы их хвост — оператор сплава терял бы запрет.
 * При таком порядке оба шага режут середину, и выживают и срок, и запрет.
 *
 * Потолка запрета (48 ч) здесь нет: срок назвал автор предупреждения.
 */
function extendToPostUntil(ev: SeismicEvent, until: { end: Date; phrase: string }, publishedAt: Date): void {
  const hours = Math.ceil((until.end.getTime() - publishedAt.getTime()) / 3_600_000);
  if (hours <= ev.expires_hours) return;
  ev.expires_hours = hours;
  const own = untilWarningMatch(`${ev.title}\n${ev.description}`, publishedAt);
  if (own && own.end.getTime() >= until.end.getTime()) return;
  const note = `Срок по сообщению МЧС: ${until.phrase}.`;
  ev.description = `${note} ${ev.description}`.slice(0, EVENT_DESCRIPTION_MAX).trimEnd();
}

/**
 * Посты МЧС → события. Срок, названный словами где-то в посте, судится по
 * всему посту, а не по строке: шторм 29.11 назвал «до вечера 1 декабря» в
 * четвёртом абзаце, а в ленту шла первая строка (01.12). Продлеваются только
 * погодные, паводковые и лавинные события поста (DATED_WARNING_TYPES), уровни
 * и виды не меняются.
 */
export function classifyMchsItems(
  id: string,
  title: string,
  description: string,
  pubDate: string,
  link: string,
  sourcePrefix: string = MCHS_FEED_PREFIX,
): SeismicEvent[] {
  const publishedAt = new Date(pubDate);
  const until = Number.isNaN(publishedAt.getTime()) ? null : postUntil(`${title}\n${description}`, publishedAt);
  const extend = (events: SeismicEvent[]): SeismicEvent[] => {
    if (!until) return events;
    for (const ev of events) {
      if ((DATED_WARNING_TYPES as readonly string[]).includes(ev.alert_type)) extendToPostUntil(ev, until, publishedAt);
    }
    return events;
  };
  return classifyMchsItemsByLine(id, title, description, pubDate, link, sourcePrefix, extend);
}

/**
 * Разбор поста по пунктам. `extend` — продление сроком из всего поста; оно
 * зовётся ДО хвостов разбора (запрет сплава, период сводки) на каждом пути
 * выхода, чтобы хвосты не срезали срок, а срок — хвосты (см. extendToPostUntil).
 */
function classifyMchsItemsByLine(
  id: string,
  title: string,
  description: string,
  pubDate: string,
  link: string,
  sourcePrefix: string,
  extend: (events: SeismicEvent[]) => SeismicEvent[],
): SeismicEvent[] {
  const whole = classifyMchsItem(id, title, description, pubDate, link, sourcePrefix);

  // Пост о встрече службы с людьми (#3487) — один жанр целиком: его абзацы
  // поодиночке не судятся. Иначе абзац «собаки ищут людей под лавинами» из
  // рассказа о кинологах ушёл бы отдельной лавинной тревогой. Судят заголовок
  // (или первая фраза поста без заголовка) и весь текст вместе: сводка, где
  // встречи не становится. Пост, который классификатор принял целиком
  // (объявление о проверке сирен), этим правилом не трогается.
  const headline = title.trim() !== '' ? title : titleFromText(description);
  if (whole === null && isPublicOutreachPost(headline) && isPublicOutreachPost(`${title} ${description}`)) return [];

  // Сводка Минтура — многотемный документ С ЗАГОЛОВКОМ: до 06.08 она целиком
  // схлопывалась в одно info-событие severity 0, и «закрыты два маршрута»,
  // «не рекомендуется посещать вулканы …», «медведи в Соболево» до карточек
  // не доходили вовсе (плоское сохранение стояло с пометкой «построчный разбор
  // — следующий шаг, когда накопятся образцы»; второй образец принёс владелец).
  const mintur = isMinturBulletin(`${title} ${description}`);
  if (title.trim() !== '' && !mintur) return citeEvents(extend(whole ? [whole] : []), description, link);

  const lines = mintur ? minturSummaryItems(description) : splitSummaryItems(description);
  // Короче трёх пунктов — не суточная сводка. Но одна строка «не приближаться
  // к названным вулканам» (так MAX отдаёт пост построчно) всё равно событие:
  // иначе запрет теряется, потому что не набрал порог «три темы».
  if (lines.length < (mintur ? 2 : 3)) {
    const extras = lines.flatMap((item) => approachIfUnclassified(id, item, pubDate, link, sourcePrefix));
    return citeEvents(extend(withoutCoarseVolcanoBan(whole, extras)), description, link);
  }

  // Порог «три темы» считан по строкам ДО склейки: склейка продолжений не
  // переводит сводку в разбор поста целиком.
  const items = mintur
    ? lines
    : glueContinuations(lines, (text) => classifyMchsItem(id, '', text, pubDate, link, sourcePrefix));

  // Тема = тип + зоны. Совпали — оставляем строгую: пеплопад с рекомендацией
  // «не приближаться» не должен теряться за нейтральным упоминанием той же горы.
  const byTopic = new Map<string, SeismicEvent>();
  const routineSummary = title.trim() === '' && isRoutineDailySummary(description);
  const absorb = (raw: SeismicEvent, item: string) => {
    const ev = routineSummary ? demoteRoutine(raw, item) : raw;
    const key = topicKey(ev);
    const prev = byTopic.get(key);
    if (!prev) {
      byTopic.set(key, ev);
      return;
    }
    // Общее «не приближаться» не подменяет пеплопад или оползень той же
    // горы: заголовок остаётся у более конкретной строки, важность — у
    // более строгой.
    const generic = (title: string) => APPROACH_TITLE_RE.test(title);
    const severity = Math.max(prev.severity, ev.severity) as SeismicEvent['severity'];
    if (generic(prev.title) && !generic(ev.title)) {
      ev.severity = severity;
      byTopic.set(key, ev);
      return;
    }
    if (!generic(prev.title) && generic(ev.title)) {
      prev.severity = severity;
      return;
    }
    if (ev.severity > prev.severity) byTopic.set(key, ev);
  };
  const mentionsVolcano = (ev: SeismicEvent, name: string): boolean => {
    const stem = name.toLowerCase().replace(/ё/g, 'е').slice(0, 6);
    if (stem.length < 5) return false;
    const own = (ev.volcano_name ?? '').toLowerCase().replace(/ё/g, 'е');
    if (own.includes(stem)) return true;
    // Заголовок фразы на несколько гор — не карточка одного вулкана:
    // иначе все горы строки схлопнутся в первую.
    const named = volcanoesNamedIn(ev.title);
    if (named.length !== 1) return false;
    const key = named[0].key.toLowerCase().replace(/ё/g, 'е');
    return key.startsWith(stem) || stem.startsWith(key.slice(0, 6));
  };
  for (const item of items) {
    const raw = classifyMchsItem(id, '', item, pubDate, link, sourcePrefix);
    const approaches = approachVolcanoEvents(id, item, pubDate, link, sourcePrefix);
    const coarseMulti = coarseMultiVolcano(raw, approaches);
    if (raw && !coarseMulti) absorb(raw, item);
    // Разбиение одной фразы на вулканы не укорачивает срок: недельная сводка
    // Минтура живёт 168 часов, а не 48, как оперативный пост.
    if (coarseMulti && raw) {
      for (const ev of approaches) ev.expires_hours = raw.expires_hours;
    }
    for (const ev of approaches) {
      const name = ev.volcano_name ?? '';
      const prev = [...byTopic.values()].find((p) => p.alert_type === 'volcanic_eruption' && mentionsVolcano(p, name));
      if (prev) {
        if (ev.severity > prev.severity) prev.severity = ev.severity;
        if (!prev.volcano_name && ev.volcano_name) prev.volcano_name = ev.volcano_name;
      }
      // Правило подходить — своей строкой и тогда, когда о вулкане уже есть
      // другая (пепловый выброс): её заголовок правила не несёт, а Кузьмич и
      // план пересказывают ленту словами строки (20.11). Сводка МЧС 19–20.11:
      // «выброс из вулкана Шивелуч» и «рекомендуют не приближаться» к нему же —
      // до этой правки второе терялось. Повтор того же правила сливается по
      // теме вулкана в `absorb`.
      absorb(ev, item);
    }
  }

  // У сводки Минтура и ОДНА распознанная угроза ценнее плоского info: пункты
  // «открыто» законно не классифицируются, порог «≥2 темы» здесь не о том.
  if (byTopic.size < (mintur ? 1 : 2)) {
    const extras = items.flatMap((item) => approachIfUnclassified(id, item, pubDate, link, sourcePrefix));
    return citeEvents(extend(withoutCoarseVolcanoBan(whole, extras)), description, link);
  }
  const out = extend([...byTopic.values()]);
  const bans = mintur ? attachRiverBan(items, out) : new Map<SeismicEvent, string>();
  return citeEvents(out, description, link, bans);
}

/** Запрет сплава по рекам: «сплавы на рафтах … необходимо исключить». */
const RIVER_BAN = /сплав|рафт/;

/**
 * Запрет сплава в сводке Минтура — отдельный пункт, который говорит о реках
 * «зоны предупреждения», то есть о тех, что названы в паводковых пунктах выше.
 * Сам по себе он не называет ни реки, ни явления, и поодиночке ложился бы
 * либо никуда, либо без зоны. Поэтому он прикладывается к паводковым событиям
 * той же сводки: они получают severity 2 и текст запрета в описании — ровно
 * там, где их увидит оператор сплава на карточке маршрута у этой реки.
 *
 * Запрет говорит о реках «зоны предупреждения» — то есть о названных. Поэтому
 * он ложится на паводковые пункты С ЗОНОЙ; пункт без зоны («на отдельных
 * территориях края ожидаются осадки») его получает, только если реки с зоной
 * в сводке нет вовсе — иначе запрет потерялся бы, а так он хотя бы в ленте.
 * Красить все паводковые пункты разом нельзя: красный уровень рассылается
 * пушем, и одна сводка будила бы человека дважды об одном и том же.
 *
 * Паводка в сводке нет — запрету не к чему прикладываться, и события не
 * меняются: выдумывать ему реку нельзя.
 *
 * Возвращает события, получившие запрет, и его текст: следующий шаг (период
 * сводки) режет место перед запретом, а не сам запрет.
 */
function attachRiverBan(items: string[], events: SeismicEvent[]): Map<SeismicEvent, string> {
  const kept = new Map<SeismicEvent, string>();
  const ban = items.find((it) => {
    const t = it.toLowerCase();
    return RIVER_BAN.test(t) && addressesTouristsWithBan(t);
  });
  if (!ban) return kept;
  const floods = events.filter((ev) => ev.alert_type === 'flood');
  const zoned = floods.filter((ev) => ev.affected_zones.length > 0);
  for (const ev of zoned.length > 0 ? zoned : floods) {
    ev.severity = Math.max(ev.severity, 2) as SeismicEvent['severity'];
    if (!ev.description.includes(ban)) {
      // Обрезается описание, а не запрет: без него весь смысл приложения пропал бы.
      ev.description = `${ev.description.slice(0, Math.max(0, 799 - ban.length))} ${ban}`.trim();
    }
    if (ev.description.endsWith(ban)) kept.set(ev, ban);
  }
  return kept;
}

/**
 * МЧС обращается прямо к нашей аудитории и велит ей никуда не идти.
 *
 * Это не признак стихии, это признак адресата. «Тургруппам и охотникам —
 * воздержаться от выхода на маршруты» — та самая фраза, ради которой у нас
 * вообще есть слой безопасности, и она одинаково весома под циклоном, под
 * пеплопадом и под паводком. Поэтому проверка живёт отдельно от категорий и
 * поднимает порог любой из них, а не дублируется списком слов внутри каждой.
 *
 * Нужны обе половины — адресат И запрет. Просьба «зарегистрироваться в МЧС»
 * тоже обращена к тургруппам, но угрозой не является и красного статуса не
 * заслуживает.
 */
// Сплав — тоже адресат: «сплавы на рафтах и резиновых лодках по рекам зоны
// предупреждения необходимо исключить» (сводка Минтура 25.09) обращён к тем,
// кого мы возим по рекам, хотя слова «турист» в нём нет.
// Основа, а не словарная форма: список ловил «воздержаться», но не
// «воздержитесь» — то есть прямое повеление МЧС проходило мимо запрета.
// «Не рекомендуется выход на маршруты» — самая частая формула МЧС, и её в
// списке не было: она жила только внутри вулканической ветки. Проверка
// формулировок владельцем 10.08 вскрыла дыру — «выход тургрупп не
// рекомендуется» проходил мимо порога и красным не становился.
// «Исключить» — только инфинитив-повеление той же сводки 25.09. Основа
// «исключ» поймала бы «не исключается сход лавин» (это «возможно», а не
// запрет) и «за исключением».
// Сами шаблоны BAN_AUDIENCE и BAN_VERB — в lib/services/safety/tourist-ban.ts
// (03.10): ими же пользуются правила цвета места и вердикт маршрута.

/**
 * Разбивка на фразы. Точка внутри «06.00 (кмч)» и «11.08.2026» границей не
 * считается: делим только там, где за знаком идёт пробел или перенос.
 */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?;:])\s+|\n+/).filter((s) => s.trim() !== '');
}

/**
 * Источник сам объявил ВЫСШУЮ категорию опасности — «опасное явление» (ОЯ).
 *
 * У Росгидромета две ступени, и они не синонимы: НЯ — неблагоприятное явление,
 * ОЯ — опасное, верхняя, та, что «по интенсивности, продолжительности или
 * времени возникновения может нанести значительный ущерб или угрожать жизни».
 * Когда УГМС пишет «уровень воды может достигнуть опасного явления», это не
 * оборот речи, а термин: агентство назвало свой же высший разряд.
 *
 * Платформа этого термина не знала ВООБЩЕ. Поводом стала сводка 13.09: на реке
 * Большой Воровской у Соболева ожидалось ОЯ с «размывом устоев и опор мостовых
 * переходов» — то есть дорога назад могла исчезнуть. Классификатор разбирал её
 * верно (`flood`, зона `western`) и ставил severity 1, потому что единица
 * прошита в ветку паводка для ВСЕХ паводков сразу — и для весеннего половодья,
 * и для ОЯ. А ниже двойки нет ни пуша, ни красного статуса: предупреждение о
 * смытом мосте уходило тише, чем «сильный ветер», у которого severity 2.
 *
 * Проверка живёт ОТДЕЛЬНО от категорий и поднимает порог любой из них — так же,
 * как соседний запрет тургруппам. Разряд источника одинаково весом под
 * паводком, под циклоном и под пеплопадом, и дублировать его списком слов
 * внутри каждой ветки значило бы завести столько же расходящихся правил.
 *
 * Порог НЕ выдуман мной: он взят из словаря самого источника. Поднимать
 * severity «потому что звучит страшно» здесь нельзя — тогда красным станет
 * всё, и красное перестанет значить что-либо.
 */
/**
 * Границы слова — руками, а не через `\b`.
 *
 * JS `\b` определён на латинице и цифрах, кириллицу за слово не считает, и
 * `\bоя\b` не совпадает НИ С ЧЕМ. В этом файле ловушка описана трижды — на
 * «сел», на «учени», на «паводок», — и я всё равно написал сперва `\bоя\b`,
 * получив молча ложный отрицательный ответ. Молчащая проверка читается как
 * «нарушений нет», и здесь это стоило бы пуша.
 *
 * Левая граница у полной формы нужна не для красоты: без неё `опасного
 * явления` совпадает внутри «неОПАСНОГО ЯВЛЕНИЯ» и «малоопасного», то есть
 * отрицание поднимало бы severity вместо того, чтобы её не трогать.
 *
 * НЯ отдельной проверки не требует, и это следует из самих слов: аббревиатура
 * другая, а «неблагоприятное явление» и «опасное явление» — разные
 * прилагательные, пересечься им негде. Заводить под НЯ исключение значило бы
 * завести код, которому нечего ловить.
 */
//
// Между «опасного» и «явления» допускается одно слово: сводка Минтура 25.09
// писала «уровень, близкий к критерию опасного ГИДРОЛОГИЧЕСКОГО явления», и
// смежная форма разряд не видела. «Неблагоприятного гидрологического явления»
// сюда не попадает: прилагательное другое, левая граница та же.
const HAZARD_GRADE = /(^|[^а-яё])опасн(ое|ого|ым|ом)\s+(?:[а-яё]+\s+)?явлени|(^|[^а-яё])оя(?![а-яё])/;

export function declaresHazardGrade(text: string): boolean {
  for (const phrase of sentences(text.toLowerCase())) {
    // Объяснение термина — не объявление опасности. «Что такое опасное
    // явление» в памятке МЧС не должно красить маршруты в красный.
    if (/что так(ое|ими)|называ(ют|ется)|расшифров|памятк/.test(phrase)) continue;
    if (HAZARD_GRADE.test(phrase)) return true;
  }
  return false;
}

export function addressesTouristsWithBan(text: string): boolean {
  const parts = sentences(text.toLowerCase());
  // Окно в две соседние фразы, а не весь документ.
  //
  // Проверка на весь текст стоила нам 10.08 трети справочника: суточная сводка
  // ЦУКС и репортаж «спасатели окажут помощь тургруппе в наведении переправы»
  // получали severity 2, потому что где-то в длинном теле находилось слово
  // «тургруппе», а совсем в другом месте — «воздержаться». Ловушка задумана под
  // одну фразу — «тургруппам и охотникам воздержаться от выхода на маршруты», —
  // и проверять её надо там же, где она произносится.
  //
  // Окно именно в две фразы, а не в одну: МЧС нередко разносит адресата и
  // запрет по соседним предложениям («Убедительная просьба к тургруппам.
  // Воздержитесь от выхода на маршруты»), и сузить до одной значило бы
  // потерять настоящий запрет — ошибка в опасную сторону.
  for (let i = 0; i < parts.length; i++) {
    const window = i + 1 < parts.length ? `${parts[i]} ${parts[i + 1]}` : parts[i];
    if (BAN_AUDIENCE.test(window) && BAN_VERB.test(window)) return true;
  }
  return false;
}

/**
 * Суточный бюллетень: сводка ЦУКС и ежедневный прогноз ЧС.
 *
 * Оба приходят КАЖДЫЙ ДЕНЬ и оба — многотемные документы, пересказывающие то,
 * что МЧС в тот же день публикует отдельными item'ами. Проба 10.08 это
 * показала прямо: на маршруте висели и «На контроле ЦУКС … по состоянию на
 * 06.00», и по отдельности всё, о чём эта сводка говорит — экстренное
 * метеопредупреждение, риск оползней с Мутновского, классы пожарной опасности,
 * подъём уровней воды. То есть бюллетень не добавляет знания, зато добавляет
 * запрет: он получал severity 2 и делал «Не сегодня» на 144 маршрутах из 421.
 *
 * Ежедневный документ, дающий запрет, — это вечно красный вердикт, а вердикт
 * одного цвета перестают читать. Жанр, а не тема: та же дверь, через которую
 * заходили телеанонс, школьное учение и памятка «при угрозе подтопления».
 */
export function isDailyBulletin(text: string): boolean {
  const lower = text.toLowerCase();
  return /на контроле цукс|оперативн[а-яё]*\s+ежедневн[а-яё]*\s+прогноз|ежедневн[а-яё]*\s+оперативн[а-яё]*\s+прогноз/.test(lower);
}

/**
 * Репортаж о спасательной работе — не предупреждение.
 *
 * «Сводная группировка спасателей окажет помощь тургруппе в наведении
 * верёвочной переправы» — это новость о том, что людям помогают, и она
 * получала severity 2 через ловушку запрета. Опасность в таком тексте уже
 * НАСТУПИЛА и ею уже занимаются; туристу, который завтра идёт в другое место,
 * она ничего не запрещает.
 *
 * Ключ — глагол операции, а не слово «спасатели»: «спасатели рекомендуют
 * соблюдать меры предосторожности» под циклоном — настоящее предупреждение,
 * и оно должно проходить. Поэтому при явном предупреждении или прогнозе
 * рядом текст не отбрасывается.
 */
export function isRescueOperationReport(text: string): boolean {
  const lower = text.toLowerCase();
  const operation = /(окаж[еу]т|оказал[аи]?|оказана|оказыва[ею]т)\s+помощь|(обеспечил[аи]?|обеспечи[тл]и?)\s+безопасност|сопроводил|вывел[аи]?\s+(из|к)\s|спасл[аи]?\s|эвакуирова|деблокирова|(вед[уёе]тся|ведут|ведётся|проводят|организован[аы]?)\s+поиск|подняли на борт|транспортирован|сняли с маршрута/.test(lower);
  if (!operation) return false;
  const alsoWarning = /экстренное предупреждение|штормовое предупреждение|прогнозирует|ожидается|приближает/.test(lower);
  return !alsoWarning;
}

/**
 * Выезд спасателей ВО ВРЕМЯ идущего события — сведение, не отчёт и не тревога.
 *
 * Разбор трёх push о паводке 14.09 (#1861): третьим уведомлением пришло
 * «Камчатские спасатели МЧС России выдвинулись в Соболево…» с заголовком
 * push «Паводок — Камчатка» — хотя из текста не следует никакого действия
 * для туриста, и инструкция под ним («Не пересекайте реки вброд») к этому
 * посту не относится вовсе. `isServiceStatistics` такие посты не ловит:
 * глагол «выдвинулись» не входит в список отчётных (там «привлекался»,
 * «ликвидирован» и т.п. — про СВЕРШИВШЕЕСЯ), и счёта в посте тоже нет.
 *
 * Развилка была за владельцем: жанр можно было либо полностью отбросить, как
 * `isServiceStatistics` (Reading А), либо оставить в ленте /safety, но снять
 * с него тревогу (Reading Б). Решение 14.09 (карт-бланш) — Reading Б: факт о
 * реальности события жальче терять, чем не звонить о нём. Поэтому эта
 * проверка НЕ встаёт в один ряд с `isDailyBulletin`/`isRescueOperationReport`/
 * `isServiceStatistics` в общем `if (...) return null` — она не отбрасывает
 * пост, а обнуляет ему severity уже ПОСЛЕ обычной классификации (см. вызов
 * ниже, после обоих порогов повышения). Обнулённая severity не проходит порог
 * push (`severity >= 2`, app/api/cron/safety-ingest/route.ts) и не поднимает
 * `MAX(severity)` в `getCurrentSafetyStatus` — но строка остаётся в
 * `external_alerts` и видна в полном списке `/api/safety/alerts`.
 *
 * `alsoWarning` — тот же приём, что у `isRescueOperationReport`: если В ТОМ
 * ЖЕ посте есть собственный прогноз/запрет, это уже не просто сведение о
 * выезде, и обнулять тревогу нельзя.
 */
const RESCUER_SUBJECT = /спасател|сводн[а-яё]*\s+группировк|мчс|цукс/;
// Граница слова руками, не через `\b` — он не видит кириллицу (урок этого
// файла повторён трижды выше на «сел», «оя», «дважды»).
const DISPATCH_VERB = /(^|[^а-яё])(выдвин[а-яё]*|направлен[а-яё]*|прибыл[а-яё]*|разв[её]рнут[а-яё]*)(?![а-яё])/;

export function isRescuerDispatchUpdate(text: string): boolean {
  const lower = text.toLowerCase();
  if (!RESCUER_SUBJECT.test(lower)) return false;
  if (!DISPATCH_VERB.test(lower)) return false;
  const alsoWarning = /экстренное предупреждение|штормовое предупреждение|прогнозирует|ожидает|приближает|не рекоменду|воздерж|запрещ|не выходить|не выезжать/.test(lower);
  return !alsoWarning;
}

/**
 * Отчётная статистика службы — не предупреждение.
 *
 * Экран владельца 07.09: на главной, в блоке тревог, висели две строки —
 * «К тушению техногенных пожаров сотрудники МЧС России привлекались один раз»
 * (5 сентября) и «…два раза» (4 сентября). Это отчёт ведомства о собственной
 * работе за прошедшие сутки: он не называет ни места, ни времени впереди, ни
 * действия для человека. Турист читает его как угрозу — потому что стоит он
 * там, где стоят угрозы.
 *
 * Прежние жанровые фильтры (телеанонс, учение, памятка, суточный бюллетень,
 * репортаж о спасработах) эту форму не ловили: пост целиком отбрасывался как
 * бюллетень, но разбор сводки на пункты классифицирует КАЖДУЮ строку заново,
 * и статистическая строка проходила все проверки.
 *
 * Признак жанра — сочетание: глагол о свершившемся + СЧЁТ. «Привлекались один
 * раз», «зарегистрировано 3 пожара», «совершено 12 выездов». Настоящее
 * событие счёта не несёт: «произошёл пожар на базе отдыха» проходит дальше,
 * как и должно. И если рядом стоит взгляд вперёд или обращение к людям
 * («ожидается», «не рекомендуется», «закрыт»), текст не отбрасывается: это уже
 * не отчёт.
 */
const COUNT_WORD = '(?:\\d+|один|одну|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять)';

/**
 * Границу слова здесь пишем руками, а `\b` не используем ВОВСЕ.
 *
 * `\w` в JavaScript — это `[A-Za-z0-9_]`, кириллица в него не входит. Значит
 * между пробелом и «н» границы слова НЕТ, и `/\bне\s/` не совпадает никогда:
 * выражение выглядит рабочим, читается как рабочее и молча не срабатывает.
 * Здесь это уже стоило прогона — `/\bдважды\b/` в счётчике не совпал ни разу
 * с самого написания.
 *
 * Отсюда идиома `(?:^|[^\p{L}])` … `(?![\p{L}])` с флагом `u`: буква любого
 * алфавита, а не латиница.
 */
const WORD_TWICE = /(?:^|[^\p{L}])(?:дважды|трижды)(?![\p{L}])/u;

/** Отрицание при том же глаголе отчёта: «не привлекались», «не выявлено». */
const NEGATED_COUNT = /(?:^|[^\p{L}])не\s+(?:привлекал|зарегистрирован|выявлен|допущен|произошл|пострадал|обнаружен|потребовал)/u;

/**
 * Поздравление и годовщина — не тревога (01.10).
 *
 * 01.10 верхней тревогой края — на сайте, в MCP `safety_status` и в карточке
 * «Главное сегодня» новой главной — стоял пост МЧС «Центру управления в
 * кризисных ситуациях исполнилось 16 лет» с типом `volcanic_eruption`. ЦУКС
 * следит за вулканами и землетрясениями, и рассказ о его работе содержит оба
 * слова — вулканическая ветка видела «вулкан» рядом с «сейсмическ» и ставила
 * извержение.
 *
 * Ключ — жанр праздника: годовщина, юбилей, «исполнилось N лет», день
 * создания, поздравление. Как и у статистики, взгляд вперёд или обращение к
 * человеку отменяет вердикт: «в день спасателя ожидается шторм» — уже
 * предупреждение.
 */
export function isAnniversaryPost(text: string): boolean {
  const lower = text.toLowerCase();
  const celebration = /исполнил[оа]?сь\s+\d+\s*(лет|год)|\d+\s*-?\s*лети[еяю]|годовщин|юбиле[йяю]|(день|дня|дню)\s+(создания|образования|основания)|поздравля|с праздником|профессиональн[а-яё]*\s+праздник/.test(lower);
  if (!celebration) return false;
  const forward = /экстренное предупреждение|штормовое предупреждение|ожидается|прогнозирует|не рекомендуется|запрещ|воздержитесь|эвакуируйтесь/.test(lower);
  return !forward;
}

/**
 * Пожелание к выходным — не тревога (25.12, #4625).
 *
 * «Личный состав … желают тебе #БезопасныхВыходных» стояло предупреждением
 * на каждом месте справочника. Само по себе пожелание тревогой не было и
 * раньше: событием пост делали слова об опасности НИЖЕ, а заголовком шла его
 * первая строка. Поэтому правил два:
 *  - ведущие пожелания в заголовок не идут (`withoutLeadingWishes`);
 *  - записью-пожеланием считается только текст ЦЕЛИКОМ из пожеланий.
 *
 * Второе узкое намеренно. Первая редакция отбрасывала весь пост, если в нём
 * есть пожелание и нет слова из списка опасностей: «Хороших выходных! Тайфун
 * идёт к югу Камчатки» пропал бы молча. Список слов судит одну фразу, а
 * предупреждение в соседней разбирает обычная классификация.
 */
const WELL_WISH_RE = /(?:^|[^\p{L}])жела(?:ют|ем|ю)\s+(?:тебе|вам|всем|каждому)|#?\s*(?<!не)безопасн[а-яё]*\s*выходн|(?:^|[^\p{L}])(?:хорош|добр|приятн|удачн|спокойн)[а-яё]*\s+выходн|(?<!связи\s)(?<![\p{L}])с\s+наступающ[а-яё]*\s+(?:праздник|новым\s+годом|выходн)/iu;

/**
 * Слово, с которым фраза — уже не чистое пожелание. «Опасн» без границы съело
 * бы «безопасных» — отсюда `(?<!без)`, «дорог» — «дорогие».
 */
const WISH_HAZARD_RE = /лавин|ураган|смерч|шторм|циклон|павод|половод|подтоп|ливн|метел|голол[её]д|снегопад|пожар|вулкан|цунами|тайфун|пепел|пепл|переправ|наводнен|мороз|гроз[аыуе]|туман|землетряс|оползн|обвал|камнепад|медвед|сгонно|нагонн|предупрежд|сильный\s+ветер|не\s+выход|не\s+выезж|тонк[а-яё]*\s+л[её]д|(?<!без)опасн|(?:^|[^\p{L}])(?:проезд|движени[еяю]|автодорог|дорог(?:[аеиу]|ам|ами|ах)?(?![а-яё])|трасс[аыеу]|маршрут|закрыт|ограничен|перекрыт)/iu;

/** Одна фраза — пожелание, без предупреждения внутри неё. */
function isWishSentence(sentence: string): boolean {
  const lower = sentence.toLowerCase().replace(/ё/g, 'е');
  return WELL_WISH_RE.test(lower)
    && !RETRO_FORWARD_RE.test(lower) && !WISH_HAZARD_RE.test(lower)
    && !addressesTouristsWithBan(lower) && !declaresHazardGrade(lower) && !warningSystemTest(lower)
    // Список слов неполон по построению («поднялся уровень воды», «сошёл сель»),
    // поэтому последнее слово за самим классификатором: видит событие — фраза не
    // пожелание. Фраза идёт и заголовком: иначе он снова звал бы titleFromText.
    && classifyMchsItem('', sentence, sentence, new Date().toUTCString(), '') === null;
}

/** Фразы поста: перевод строки — тоже граница, точки в конце строки может не быть. */
function phrasesOf(text: string): string[] {
  return text.split(/\r?\n/).flatMap((l) => sentencesOf(l.trim())).filter((s) => /\p{L}/u.test(s));
}

/** Приветствие без сообщения рядом с пожеланием: «Доброе утро!», «Дорогие друзья!». */
function isBareGreeting(sentence: string): boolean {
  return greetingOnlyLine(cleanPostText(sentence).replace(/^дорогие\s+/iu, ''))
    && !WISH_HAZARD_RE.test(sentence.toLowerCase().replace(/ё/g, 'е'))
    && classifyMchsItem('', sentence, sentence, new Date().toUTCString(), '') === null;
}

/** Весь текст — пожелание: кроме него и приветствия ни одной фразы в нём нет. */
export function isWellWishPost(text: string): boolean {
  const phrases = phrasesOf(text);
  return phrases.some(isWishSentence) && phrases.every((s) => isWishSentence(s) || isBareGreeting(s));
}

/**
 * Текст без ведущих пожеланий и приветствий при них. Пожелания в начале нет
 * или кроме него ничего нет — текст как был.
 */
function withoutLeadingWishes(text: string): string {
  const lines = text.split(/\r?\n/);
  let wished = false;
  for (let i = 0; i < lines.length; i++) {
    const phrases = sentencesOf(lines[i].trim()).filter((s) => /\p{L}/u.test(s));
    let kept = 0;
    for (; kept < phrases.length; kept++) {
      if (isWishSentence(phrases[kept])) wished = true;
      else if (!isBareGreeting(phrases[kept])) break;
    }
    if (kept === phrases.length) continue;
    if (!wished) return text;
    return [kept === 0 ? lines[i] : phrases.slice(kept).join(' '), ...lines.slice(i + 1)].join('\n');
  }
  return text;
}

/**
 * Рассказ о прошлом событии — не тревога (04.10).
 *
 * 04.10 в 02:53 UTC МЧС опубликовало очерк ко Дню гражданской обороны:
 * «Так, 12 января 2026 года мощный охотоморский циклон обрушился на
 * Камчатку, вызвав рекордные снегопады…». Приём увидел циклон и «режим ЧС» и
 * записал ПОГОДУ с важностью 2: пуш ушёл подписчикам, 228 мест Авачинской
 * группы пожелтели (alert-scope-census, prod-check run 89). Событию девять
 * месяцев.
 *
 * Отличает рассказ не тема, а время: в одной фразе названа полная дата И
 * глагол случившегося в прошедшем времени, и дата лежит дальше
 * RETROSPECTIVE_MIN_DAYS до публикации. «С 15 июля проезд по пропускам» —
 * действующее ограничение: глагола случившегося нет, и оно проходит. Взгляд
 * вперёд или обращение к людям отменяют вердикт, как у годовщины.
 */
export const RETROSPECTIVE_MIN_DAYS = 14;

const RETRO_MONTHS: Record<string, number> = {
  января: 0, февраля: 1, марта: 2, апреля: 3, мая: 4, июня: 5,
  июля: 6, августа: 7, сентября: 8, октября: 9, ноября: 10, декабря: 11,
};
const RETRO_DATE_RE = /(?:^|[^0-9])(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4}))?/g;
const RETRO_EVENT_PAST = /обрушил(?:ся|ась|ось|ись)|произош(?:ёл|ел|ла|ло|ли)|случил(?:ся|ась|ось|ись)|прош(?:ёл|ел|ла|ли)\s+(?:циклон|тайфун|ураган|шторм|паводок|ливень|снегопад)|накрыл[аои]?(?![а-яё])|бушевал[аои]?(?![а-яё])|затопил[аои]?(?![а-яё])|разрушил[аои]?(?![а-яё])|был[аои]?\s+(?:введ[её]н|объявлен)/;
const RETRO_FORWARD_RE = /экстренное предупреждение|штормовое предупреждение|ожидается|прогнозирует|не рекомендуется|запрещ|воздержитесь|эвакуируйтесь/;
/**
 * Событие с прошлой датой, которое ДЛИТСЯ: «20 августа был введён режим ЧС…
 * Режим сохраняется». Дата прошлая, глагол прошедший — а предупреждение
 * действующее. Слово о продолжении отменяет вердикт «рассказ».
 */
const RETRO_STILL_RE = /сохраняет|продолжает|действует|остаётся|остается|по-прежнему|до сих пор/;

export function isRetrospectivePost(text: string, publishedAt: Date): boolean {
  const pub = publishedAt.getTime();
  if (Number.isNaN(pub)) return false;
  const lower = text.toLowerCase();
  if (RETRO_FORWARD_RE.test(lower) || RETRO_STILL_RE.test(lower)) return false;
  for (const sentence of lower.split(/[.!?\n]+/)) {
    if (!RETRO_EVENT_PAST.test(sentence)) continue;
    for (const m of sentence.matchAll(RETRO_DATE_RE)) {
      const day = Number(m[1]);
      const month = RETRO_MONTHS[m[2]];
      if (day < 1 || day > 31 || month === undefined) continue;
      let year = m[3] ? Number(m[3]) : new Date(pub).getUTCFullYear();
      let at = Date.UTC(year, month, day, 12);
      // Без года дата позже публикации — это прошлый год, не будущее:
      // «12 января» в октябрьском очерке.
      if (!m[3] && at > pub) { year -= 1; at = Date.UTC(year, month, day, 12); }
      if (pub - at > RETROSPECTIVE_MIN_DAYS * 86_400_000) return true;
    }
  }
  return false;
}

/**
 * Описание работы службы — не тревога (04.10). Из того же очерка: «Спасатели
 * участвуют в противопаводковых мероприятиях, тушении природных пожаров,
 * ликвидации последствий мощных циклонов» висело на главной паводком до 9
 * октября. Подлежащее — служба, сказуемое — обычная деятельность в настоящем
 * времени («участвуют», «занимаются», «выполняют»): так пишут о профессии, а
 * не о том, что происходит сейчас и где. Взгляд вперёд отменяет вердикт.
 *
 * Тот же жанр — отчёт об участии службы в чём-то («приняли участие»,
 * «принимали участие»; #2495, 14.10): «Сотрудники МЧС России приняли участие
 * в исследовательской экспедиции на Камчатке» стояло в ленте предупреждений
 * MCP среди закрытий дорог. Это заметка о службе, а не сообщение туристу о
 * месте и сроке; взгляд вперёд вердикт по-прежнему отменяет.
 */
const SERVICE_SUBJECT = '(?:спасател[а-яё]*|сотрудник[а-яё]*\\s+мчс(?:\\s+россии)?|пожарны[а-яё]*|огнеборц[а-яё]*)';
const SERVICE_DUTIES_RE = new RegExp(
  `(?:^|[^а-яё])${SERVICE_SUBJECT}\\s+(?:участвуют|занимаются|выполняют|приняли\\s+участие|принимали\\s+участие)(?![а-яё])`,
);

export function isServiceDuties(text: string): boolean {
  const lower = text.toLowerCase();
  return SERVICE_DUTIES_RE.test(lower) && !RETRO_FORWARD_RE.test(lower);
}

/**
 * Встреча службы с людьми, награда, итоги — не тревога (#3487, пункт 25).
 *
 * 17.11 пост МЧС «В Петропавловске-Камчатском второклассники познакомились с
 * работой кинологов» стоял в блоке «Есть предупреждение» на 168 карточках мест,
 * вплоть до Южно-Камчатского заказника за 224 км, а на части из них давал
 * «Сегодня там опасно». Рассказ о том, как служебные собаки ищут людей, несёт
 * слова угрозы, и ветка категории их находила; фильтр учений («учени»,
 * «тренировк») такой пост не узнаёт.
 *
 * Жанр, а не тема — как у годовщины и описания профессии. Признак — само
 * событие: знакомство с работой службы, экскурсия, день открытых дверей,
 * урок безопасности, конкурс, выставка, награждение, итоги работы,
 * соревнования. Одно слово о детях или школе жанром не считается: «занятия в
 * школах отменены из-за циклона» и «ребёнок провалился под лёд» — тревоги.
 *
 * Обратный ход тот же, что у соседних жанров, и шире их: взгляд вперёд,
 * прямой запрет туристам, объявленный разряд опасности, а ещё отмена,
 * закрытие, ограничение, эвакуация и пропавший человек оставляют текст
 * тревогой. «Экскурсии к вулкану приостановлены из-за выброса пепла» — не
 * экскурсия, а закрытие. Слова об открытии («маршруты открыты для
 * посещения», «движение возобновлено») тоже оставляют текст на суд веток:
 * сводку о доступности жанр встречи не съедает.
 */
const OUTREACH_EVENT_RE = new RegExp([
  'познаком',
  'знакомств[а-яё]*\\s+с\\s+(?:работ|професси|деятельност|техник)',
  // Экскурсия — только к службе или для детей: «вертолётные экскурсии в
  // Долину гейзеров» — туристический продукт, и пост о нём может быть
  // сводкой о доступности.
  '(?:провели|проведена|организовали|совершили)\\s+экскурси',
  'экскурси[яиюе]\\s+(?:в|на|по|для)\\s+(?:пожарн|спасательн|част|отряд|центр|цукс|музе|детей|школьник|ребят|учащ|студент|воспитанник)',
  'открытых\\s+дверей',
  'урок[аиеу]?\\s+(?:безопасност|обж|мужеств)',
  'открыт[а-яё]*\\s+урок',
  'классн[а-яё]*\\s+час',
  'конкурс',
  'викторин',
  'олимпиад',
  'мастер-класс',
  'выставк',
  'профилактическ[а-яё]*\\s+(?:бесед|заняти|мероприяти|акци)',
  'в\\s+гостях\\s+у',
  'побывали\\s+(?:в|на)\\s',
  '(?:рассказали|показали|провели\\s+(?:занятие|беседу|урок|встречу)\\s+для)\\s+(?:детям|детей|школьник|ребят|ученик|учащ|студент|воспитанник|дошкольник|первоклассник|второклассник|кадет)',
  'награжд',
  'наградил',
  'вручил[аио]?\\s+(?:медал|грамот|наград|знак|благодарност)',
  'благодарственн',
  'подвели\\s+итоги',
  'итоги\\s+(?:года|работы|сезона|месяца|недели|квартала|полугодия)',
  'соревновани',
  'спартакиад',
  'приняли\\s+присягу',
].join('|'));

/** Признаки действующей тревоги, при которых жанр встречи не решает. */
const OUTREACH_STILL_ALERT_RE = /возобнов|открыт[аоы]?\s+(?:для|маршрут|проезд|движени)|отмен|закрыт|перекрыт|приостанов|ограничен|эвакуир|эвакуац|пропал[аи]?(?![а-яё])|разыскива|режим\s+(?:чс|повышенной|чрезвычайн)|объявлен[аоы]?\s+(?:угроз|предупрежд|режим)/;

export function isPublicOutreachPost(text: string): boolean {
  const lower = text.toLowerCase();
  if (!OUTREACH_EVENT_RE.test(lower)) return false;
  if (RETRO_FORWARD_RE.test(lower) || OUTREACH_STILL_ALERT_RE.test(lower)) return false;
  return !addressesTouristsWithBan(lower) && !declaresHazardGrade(lower);
}

export function isServiceStatistics(text: string): boolean {
  const lower = text.toLowerCase();

  // Глаголы отрицаемой формы входят сюда же: «не выявлено» — такой же отчёт,
  // как «выявлено 3 нарушения», и список прошедшего времени обязан покрывать
  // оба, иначе отрицание проверялось бы там, куда его не пускает первый шаг.
  const past = /привлекал[аиось]+|совершен[оы]|зарегистрирован[оы]?|ликвидирован[оы]?|потушен[оы]?|произошл[ои]|выполнен[оы]|спасен[оы]|обследован[оы]|выявлен[оы]?|допущен[оы]?|обнаружен[оы]?|пострадал[аио]*|потребовал[аось]*/.test(lower);
  if (!past) return false;

  const counted = new RegExp(
    `(?:${COUNT_WORD})\\s*раз|раз[а]?\\s*(?:${COUNT_WORD})|(?:${COUNT_WORD})\\s*(?:пожар|происшеств|выезд|дтп|человек|очаг)`,
    'i',
  ).test(lower) || WORD_TWICE.test(lower);

  // Ноль тоже счёт. 07.09 владелец прислал снимок главной, где рядом со
  // строкой «привлекались один раз» стояла её близнец «…сотрудники МЧС
  // России НЕ привлекались»: та же сводка, тот же жанр, тот же день — и
  // мимо стража, потому что числа в ней нет вовсе.
  //
  // Требовать число значило бы ловить отчёт о работе и пропускать отчёт о
  // её отсутствии, хотя второй ещё дальше от предупреждения, чем первый:
  // он сообщает, что не случилось НИЧЕГО. Отрицание при том же глаголе —
  // такой же счёт, просто нулевой.
  const negatedCount = NEGATED_COUNT.test(lower);
  if (!counted && !negatedCount) return false;

  // Взгляд вперёд или обращение к человеку — это уже не отчёт.
  const forward = /ожидает|прогнозирует|объявлен[оы]?\s+(штормовое|экстренное)|не рекомендуется|запрещ|закрыт|ограничен|соблюдайте|воздержитесь|эвакуируйтесь/.test(lower);
  return !forward;
}

/** Прогноз морского явления: ожидается, возможно, объявлено. «Не ожидается» и «невозможно» — не прогноз. */
const SEA_FORECAST_RE = /(?<!(?:^|[^а-яё])не\s+)(?<![а-яё])(?:прогнозируе|ожидае|сохран(?:ит|ят|яет|яют)|продолж(?:ит|ат|ает|ают)|усил(?:ит|ят|ива)|действует|возможн(?:о|ы|а|ен)(?![а-яё])|предупрежда|приближае|объявлен)/i;

/** Волнение моря, названное не в начале поста: «ветер 15–20 м/с, опасное волнение моря». */
const SEA_WAVES_RE = /(?:опасн|сильн|штормов)[а-яё]*\s+волнени[а-яё]*\s+мор/i;

/**
 * Гидрометеорологическое предупреждение: циклон, ливень, метель, гололёд.
 *
 * Категории у этой опасности не было вовсе — из четырёх погодных веток
 * классификатора существовала одна, про ветер. Циклон 10.08 с «очень сильным
 * дождём» и прямой командой тургруппам не выходить на маршруты не подошёл ни
 * под одну ветку и был отброшен молча: `classifyMchsItems` вернул пустой
 * список, и предупреждение не доехало ни до ленты, ни до пуша, ни до Кузьмича.
 *
 * Прогноз, а не отчёт: требуется либо глагол ожидания, либо обращение к людям.
 * Иначе «циклон покинул полуостров, последствия устранены» повесило бы
 * предупреждение на сутки после того, как всё кончилось.
 */
export function isHydrometWarning(text: string): boolean {
  const lower = text.toLowerCase();
  const phenomenon =
    /циклон|ливн|очень сильн|сильн[а-яё]*\s+(дожд|снег|метел|осадк)|шквал|метел|гололёд|гололед|гололедиц|снегопад|налипани[ея] (мокрого )?снега|штормово[а-яё]* предупрежд|неблагоприятн[а-яё]* (метео|погодн)/.test(lower);
  if (!phenomenon) return false;
  const forecast = /прогнозирует|ожидает|приближает|сохранит|продолжит|усилит|объявлен|предупрежда/.test(lower);
  return forecast || addressesTouristsWithBan(lower);
}

/**
 * Рутинная суточная сводка МЧС: пост открывается отчётом службы о работе за
 * сутки («За прошедшие сутки к тушению техногенных пожаров сотрудники МЧС
 * России привлекались 1 раз…»). Случай 20.10: такая сводка с упоминанием
 * ограничения ниже по тексту ушла пушем «Ограничение проезда — Камчатка» с
 * первой фразой про пожары в теле. Страж isServiceStatistics отступил, потому
 * что в тексте было «ограничен»/«закрыт», а заголовок взялся из первой фразы.
 *
 * Решение владельца 20.10: рутинная сводка и бытовые пожары пушем не уходят
 * вообще. Настоящее ограничение из неё остаётся в ленте (severity ≤ 1) — под
 * своей фразой, а не под отчётом о пожарах.
 */
export function stripGreeting(text: string): string {
  let t = text;
  for (let i = 0; i < 3; i++) {
    const m = GREETING_RE.exec(t);
    if (!m) break;
    t = t.slice(m[0].length);
  }
  return t;
}

/** Приветствие в начале поста: «Доброе утро!», «Друзья!», «Уважаемые жители…». */
const GREETING_RE = /^[\s\p{P}\p{S}]*(?:доброе\s+утро|добрый\s+(?:день|вечер)|друзья|здравствуйте|привет[а-яё]*|уважаемые\s+[а-яё]+(?:\s+и\s+[а-яё]+)*)[^.!?\n]{0,80}?(?:[.!?]+|\n)/iu;

export function isRoutineDailySummary(text: string): boolean {
  // 19.10: «Доброе утро!» перед сводкой ломало узнавание и сводка ушла пушем
  // «Ограничение проезда» с заголовком-приветствием. То же «Друзья! Началась
  // новая трудовая неделя… за семь дней…» (06.09) — недельные итоги.
  const head = stripGreeting(text.trim()).trim().toLowerCase().slice(0, 300);
  if (/^(?:[^\p{L}]*)за\s+(?:прошедш|минувш)[а-яё]*\s+(?:сутк|недел)/u.test(head)) return true;
  if (/(?:началась\s+новая\s+(?:трудовая\s+)?неделя|подвест?и?\s+итоги|подвел[аи]?\s+итоги|за\s+(?:семь|7)\s+дней)/u.test(head)) return true;
  const first = head.split(/(?<=[.!?])\s|\n/)[0] ?? '';
  return first !== '' && isServiceStatistics(first);
}

/** Явное упоминание дороги/проезда: только оно даёт «Ограничение проезда» в сводке. */
const ROAD_WORD_RE = /дорог|автодорог|проезд|движени|трасс|перевал|переправ|пропуск/i;

/** Фраза сводки, которая сама говорит о закрытии/ограничении проезда. */
export function roadSentenceOf(text: string): string | null {
  const parts = text.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  for (const part of parts) {
    if (ROAD_WORD_RE.test(part) && ROAD_RESTRICTION_RE.test(part) && !isServiceStatistics(part)) return part;
  }
  return null;
}

/** Потолок для рутинной сводки: в ленту — да, в пуш — нет (порог пуша 2).
 *  Только дорога, пожарная тема и info; природные опасности — как были. */
const ROUTINE_DEMOTED: ReadonlyArray<SeismicEvent['alert_type']> = ['road_closure', 'fire_danger', 'info'];

function demoteRoutine(ev: SeismicEvent, item: string): SeismicEvent {
  // Природная опасность из сводки (вулкан, паводок, лавина) — не рутина:
  // «не приближаться к Мутновскому» из сводки 29.07 остаётся красной.
  if (!ROUTINE_DEMOTED.includes(ev.alert_type)) return ev;
  const t = item.toLowerCase();
  if (addressesTouristsWithBan(t) || declaresHazardGrade(t)) return ev;
  if (ev.severity > 1) ev.severity = 1 as SeismicEvent['severity'];
  return ev;
}

export function classifyMchsItem(
  id: string,
  title: string,
  description: string,
  pubDate: string,
  link: string,
  sourcePrefix: string = MCHS_FEED_PREFIX,
): SeismicEvent | null {
  // С заглавными буквами — правилам, которые по ним узнают имя маршрута.
  const cased = `${title} ${description}`;
  const text = cased.toLowerCase();

  // Пресс-центр МЧС публикует не только бюллетени опасности, но и медиа-анонсы —
  // напр. «Эксперименты сотрудников испытательной пожарной лаборатории — в новом
  // выпуске программы «МЧС. Экстренный вызов»» ложно классифицировался как
  // fire_danger: слово «пожарной» там про телепрограмму, не про реальную опасность.
  // Такие анонсы отбрасываем до проверки категорий (баг замечен владельцем на
  // проде — активный алерт с текстом телеанонса вместо угрозы).
  if (/выпуск[а-я]*\s+программы|телепередач|телепрограмм/.test(text)) {
    return null;
  }

  // Плановая проверка систем оповещения (#1428, решение владельца 08.10) —
  // ДО фильтров учений и памяток: проверку сирен МЧС часто объявляет «в рамках
  // тренировки», и фильтр учений выбросил бы ровно то, что туристу надо знать
  // заранее, — что сирена в это время учебная. Отчёт о прошедшей проверке
  // в ленту не идёт.
  const warningTest = warningSystemTest(text);
  if (warningTest === 'report') return null;

  // Учения и тренировки — не угроза: «пожарно-тактическое учение в школе № 40»
  // висело неделю как fire_danger на карточках маршрутов (скрины владельца
  // 2026-07-17). Алерт = действующая опасность, не отчёт о тренировке.
  // Граница слова руками ((^|не-буква)): JS \b не знает кириллицу, а без неё
  // «учени» матчит «полУЧЕНИе пропусков» — реальный алерт был бы отброшен.
  const realTsunamiAlarm = TSUNAMI_REAL_ALARM.test(text.replace(/ё/g, 'е')) && tsunamiStatus(text) === 'warning';
  if (!warningTest && !realTsunamiAlarm && /(^|[^а-яё])(учени[еяй]|тренировк)|пожарно-тактическ/.test(text)) {
    return null;
  }

  // Памятка — не тревога. МЧС регулярно публикует инструкции «что делать при
  // угрозе X»: собрать аварийный комплект, поднять вещи на верхние этажи,
  // вывести скот. Пост владельца 10.08 ровно такой.
  //
  // Отличает памятку не тема, а наклонение: она про гипотезу («ПРИ угрозе
  // подтопления»), а тревога — про случай, у которого есть время и место.
  // Поэтому проверяется начало текста: условный зачин стоит в первой фразе,
  // тогда как в настоящем предупреждении там стоит явление.
  //
  // Без этой ветки памятка про подтопление уехала бы категорией `flood` на
  // 120 часов и пять суток висела бы активной угрозой на карточках маршрутов —
  // ровно как когда-то висел телеанонс и школьное учение.
  if (!warningTest && /^[\s\S]{0,80}?(при\s+(угрозе|получении|объявлении|обнаружении)|что делать (при|если|в случае)|как действовать|памятка)/.test(text)) {
    return null;
  }

  // Суточный бюллетень и репортаж о спасработах — тоже жанры, а не угрозы.
  // Найдены переписью вердиктов 10.08: вместе они давали «Не сегодня» на 144
  // маршрутах из 421, причём всё содержательное из бюллетеня приходит тем же
  // фидом отдельными предупреждениями. Подробности — у функций.
  if (isDailyBulletin(text) || isRescueOperationReport(text) || isServiceStatistics(text) || isAnniversaryPost(text) || isServiceDuties(text)) {
    return null;
  }
  // Встреча службы с детьми, экскурсия, награда, итоги (#3487): рассказ о
  // поисковых собаках несёт слова угрозы, но угрозой не является. Объявление
  // о проверке сирен этим жанром не судится — у него своя ветка выше.
  if (!warningTest && isPublicOutreachPost(text)) return null;
  // Очерк о прошлом событии и предупреждение, объявившее о своём окончании
  // (04.10, #2195): оба стояли на главной действующими тревогами.
  if (isRetrospectivePost(text, new Date(pubDate))) return null;
  if (isWarningEnded(title || description.slice(0, 300)) || isPastForecast(title || description.slice(0, 300), description)) {
    return null;
  }
  // Предупреждение, чей названный день кончился до публикации, — перепубликация
  // старого, а не действующая угроза (19.11: «Экстренное предупреждение на
  // 5 декабря 2025 г.» пришло в ленту 19.11.2026 и ушло уведомлением «угроза
  // цунами»). Проверка стоит до определения типа — и до правила цунами.
  if (namedDayEnded(title || description.slice(0, 200), new Date(pubDate))) {
    return null;
  }

  let alert_type: SeismicEvent['alert_type'] = 'info';
  let severity: 0 | 1 | 2 | 3 = 0;
  let expires_hours = 24;

  // Статус цунами — общим правилом (tsunamiStatus), а не «есть слово —
  // тревога»: иначе «угрозы цунами нет» становилось тревогой цунами. «Угрозы
  // нет» проходит дальше по веткам — у такого поста обычно нет другой
  // категории, и он отбрасывается как неинтересный.
  //
  // Пост о сгонно-нагонных явлениях правилом цунами не судится вовсе
  // (isStormSurgeNotTsunami, 19.11): у него своя ветка ниже.
  const stormSurge = isStormSurgeNotTsunami(title || description.slice(0, 200), text);
  const tsunami = stormSurge ? null : tsunamiStatus(text);
  // Предупреждение о море (#4859): начало поста называет морское явление, и это
  // прогноз, а не рассказ о прошедшем.
  const marineHead = withoutDeniedMarine(title || description.slice(0, 200));
  // Заголовок — отдельным предложением: склеенный с текстом, он отдал бы ему свои слова.
  const marineSource = title ? `${title}. ${description}` : description;
  const marineText = withoutDeniedMarine(marineSource);
  const marineAhead = !isMarineWarningLifted(title || description.slice(0, 200), marineSource)
    && (/предупрежден/i.test(marineHead) || SEA_FORECAST_RE.test(marineText) || addressesTouristsWithBan(text));
  const marineWarning = marineAhead && isMarineHeadline(marineHead);
  // Волнение, названное не первым, — предупреждение, если оно стоит в заголовке
  // или прогноз дан в том же предложении, и только когда другого вида у поста
  // нет (ветка ниже — последняя).
  const seaWavesAhead = marineAhead
    && ((title !== '' && SEA_WAVES_RE.test(marineHead))
      || sentencesOf(marineText).some((part) => SEA_WAVES_RE.test(part) && SEA_FORECAST_RE.test(part)));
  const parkClosure = detectParkClosure(cased);
  // Сводка об открытии (решение владельца 06.11) — только когда закрытия в
  // тексте нет: смешанное решается в пользу закрытия. Заголовок — отдельным
  // предложением: склеенный с первой фразой, он отдал бы ей свой парк.
  //
  // И только из сводок о доступности (турпортал, Минтур — те же источники,
  // что держат закрытие неделю, isWeeklyBulletinSource). Ленты МЧС пишут
  // «возобновлено движение», «возобновлена работа», а посты MAX приходят без
  // даты (ingestMaxItems подставляет «сейчас»): открытие оттуда погасило бы
  // более позднее закрытие датой нашего чтения (ревью 06.11). Пропущенное
  // открытие держит место красным, ложное — делает зелёным.
  // «Открыта часть маршрутов» (сводка 24.12, #4566) — та же улика открытия:
  // более раннее закрытие парка она снимает, а место от неё не зеленеет —
  // вывод «не знаю» (markParkStatusUnknown) узнаёт её по словам «часть
  // маршрутов» и говорит «открыта часть, какие — не названо».
  const parkReopening = parkClosure || !isWeeklyBulletinSource(sourcePrefix)
    ? null
    : detectParkReopening(`${title}\n${description}`, new Date(pubDate))
      ?? detectParkPartialOpening(`${title}\n${description}`, new Date(pubDate));
  // Открытие одного маршрута парка (слово владельца 10.12 «1», #4266) — из тех
  // же источников и только когда в тексте нет ни закрытия, ни открытия парка
  // целиком: смешанное решается в пользу закрытия, а открытие парка шире.
  const parkRouteOpening = parkClosure || parkReopening || !isWeeklyBulletinSource(sourcePrefix)
    ? null
    : detectParkRouteOpening(`${title}\n${description}`, new Date(pubDate));
  if (warningTest === 'planned') {
    // Не опасность: severity 0 — без пуша, статуса края и вердикта маршрута,
    // но в ленте и у агентов. Срок — до конца названного дня проверки.
    const hours = warningTestHours(text, new Date(pubDate));
    if (hours === null) return null; // день проверки уже прошёл
    alert_type = 'warning_test'; severity = 0; expires_hours = hours;
  } else if (tsunami === 'warning') {
    alert_type = 'tsunami_warning'; severity = 3; expires_hours = 12;
  } else if (tsunami === 'all_clear') {
    alert_type = 'info'; severity = 0; expires_hours = 1;
  } else if (parkClosure) {
    // Закрытие маршрутов парка (#2133) — ДО погодных и дорожных веток: циклон
    // закрывает парк вместе с ветром и дождём, и ветка «ветер» или «маршрут
    // закрыт» забрала бы текст себе — без парка, то есть без адресата. 30.09
    // «приостановлено посещение маршрутов в парках Налычево и Южно-Камчатский»
    // не дошло ни до одного места. Решение властей о территории — 2, как
    // режим повышенной готовности у медведей: ниже двойки нет ни пуша, ни
    // красного статуса. Срок — до названной даты включительно.
    alert_type = 'park_closure'; severity = 2;
    expires_hours = parkClosureHours(text, new Date(pubDate));
    // Срок без названной даты — двое суток для оперативного поста. Недельная
    // сводка Минтура («закрыты маршруты парков …», 29.10) переиздаётся раз в
    // неделю: с 48 ч парк зеленел бы посреди недели при живом закрытии.
    // Названная дата («до 24 октября включительно», 22.10) остаётся как есть,
    // сезонное закрытие без даты держится 21 сутки от публикации, повтор
    // сводки продлевает (решение владельца 06.11, park-closure-terms.ts);
    // сводка об открытии его гасит раньше (ветка park_reopening ниже и
    // проход applyParkReopenings), а без неё после предела место —
    // «статус не известен» (park-reopening.ts).
    if (expires_hours === PARK_CLOSURE_DEFAULT_HOURS && isWeeklyBulletinSource(sourcePrefix)) expires_hours = 168;
  } else if (stormSurge) {
    // Сгонно-нагонные явления (19.11): морское погодное предупреждение, а не
    // цунами и не речной паводок, — до ветки ветра и паводка, которые иначе
    // забрали бы его по словам «шторм» или «уровень воды». Уровень — как у
    // предупреждений Росгидромета (1); прямой запрет тургруппам поднимет его
    // общим порогом ниже. Срок — до конца названного дня (dated-warning).
    alert_type = 'weather'; severity = 1; expires_hours = 24;
  } else if (/лавин/.test(text)) {
    // Лавины — ДО погодной ветки, а не после: лавинное предупреждение МЧС
    // почти всегда идёт вместе с метелью и сильным ветром, и ветка «ураган |
    // сильный ветер» забрала бы его себе как `weather` с инструкцией про
    // ветер. Человеку на склоне нужна другая: «не выходите на склоны и под
    // них» — она давно написана в push-copy.ts, но до 10.09 не срабатывала
    // ни разу, потому что тип `avalanche` был объявлен в feed-types и в
    // push-copy, а производил его никто. Разведданная #1428 «лавинные
    // предупреждения» оказалась не идеей, а проводом, который никуда не
    // подключён (§4.0: объявленный исход без источника).
    //
    // Severity 2 без оговорок: лавинная опасность объявляется ровно для тех,
    // кто идёт по склонам, то есть для нашего туриста, и ниже двойки нет ни
    // пуша, ни красного статуса. 72 часа — лавиноопасный период МЧС
    // объявляет на несколько суток и переиздаёт; сутки, как у погоды, дали
    // бы дыру между переизданиями.
    alert_type = 'avalanche'; severity = 2; expires_hours = 72;
  } else if (/ураган|смерч|шторм.{0,20}(балл|ветер)|сильный ветер/i.test(text)) {
    // Тип был `info` — а лента безопасности на главной пускает только
    // actionable-типы, и `info` в белый список не входит. То есть штормовое
    // предупреждение классифицировалось, сохранялось и не показывалось никому.
    alert_type = 'weather'; severity = 2; expires_hours = 24;
  } else if (marineWarning) {
    // Море — до паводка (#4859): волна заливает низкий берег, и слово
    // «подтопление» в таком предупреждении — о побережье, а не о реке. Уровень
    // и срок — как у нагона: 1 и до конца названного дня (dated-warning).
    alert_type = 'weather'; severity = 1; expires_hours = 24;
    // Основы слов, а не словарные формы. МЧС пишет «возможны подтоплениЯ
    // дорог» и «ожидается паводОК», а список ловил ровно одну форму каждого
    // слова: памятка владельца 10.08 про подтопление дворов не подошла ни под
    // одну ветку именно из-за окончания. Беглая «о» в паводке — отдельным
    // вариантом, основы «паводк» ей мало.
    //
    // Сводка Минтура 25.09 говорила о воде тремя оборотами, и ни один не
    // подходил: «подъём уровнЕЙ воды» (список знал только «уровень»),
    // «разливы на реках» и «неблагоприятное / опасное гидрологическое
    // явление». Из пяти пунктов сводки до ленты доехали одни медведи, а
    // паводок на четырёх реках и запрет сплавов потерялись целиком. «Разлив»
    // — только при реке: «разлив нефтепродуктов» к паводку отношения не имеет.
    // «Противопаводковые мероприятия» — работа службы, не паводок: очерк
    // 04.10 «Спасатели участвуют в противопаводковых мероприятиях…» висел
    // паводком на пять суток.
  } else if (/(?<!противо)павод(ок|к)|половодь|подтоплен|уровн[а-яё]*\s+вод[ыа]|реках.*ожидается|разлив[а-яё]*\s+(?:на\s+)?(?:рек|р\.)|гидрологическ[а-яё]*\s+явлени/i.test(text)) {
    alert_type = 'flood'; severity = 1; expires_hours = 120;
  } else if (isHydrometWarning(text)) {
    // Погодное окно короткое по своей природе: МЧС даёт предупреждение на
    // ночь или на сутки и переиздаёт его, если явление затянулось. Держать
    // такое трое суток — значит показывать туристу вчерашний циклон.
    alert_type = 'weather'; severity = 1; expires_hours = 24;
  } else if (/класс[а-я]*\s+пожарной опасности|противопожарный режим|особый.*режим|угроза (лесных )?пожар/i.test(text)) {
    // Только ДЕЙСТВУЮЩАЯ пожарная опасность. Голое «пожар» ловило новости-итоги
    // («по вине курильщиков за год произошло 4 пожара») и держало их алертом
    // 168 часов на всех точках без зоны (скрины владельца 2026-07-17).
    alert_type = 'fire_danger'; severity = 1; expires_hours = 168;
  } else if (/оперативн[а-я]* сводк/.test(text) && /доступност[а-я]* туристическ/.test(text)) {
    // Оперативные сводки Минтура Камчатки о доступности туристических
    // объектов (kamgov.ru/mintur/news/...) — официальный «открыто/закрыто»
    // по объектам. Ссылку на такую сводку прислал владелец 2026-07-18.
    // Пока сохраняем как info-сводку (текст объектов — в description);
    // построчный разбор статусов — следующий шаг, когда накопятся образцы.
    alert_type = 'info'; severity = 0; expires_hours = 48;
  } else if (detectRoadRestriction(cased) && (!isRoutineDailySummary(description || title) || roadSentenceOf(description || title))) {
    // Дорожные ограничения: пропускной режим, закрытие/перекрытие проезда
    // к туристическим местам (пропущенный кейс: Вилючинский перевал/Вачкажец)
    alert_type = 'road_closure';
    severity = detectRoadRestriction(cased)!.severity;
    expires_hours = roadClosureHours(text);
  } else if (/медвед/.test(text) && /выход|вышел|вышли|замечен|населённ|населен|повышенн[а-яё]* готовност/.test(text)) {
    // Медведи у людей — камчатская опасность номер один. До 10.09 ветка
    // отдавала `info` со severity 1: сводка Минтура 06.08 («в с. Соболево
    // режим повышенной готовности в связи с выходом медведей») доезжала до
    // карточек маршрутов — и больше никуда. `info` не входит в ленту
    // безопасности, пуша ниже двойки нет, а инструкция для медведей, давно
    // написанная в lib/safety/alert-guidance.ts (`bear:`), по типу `info`
    // не подключалась. Потребители были, производитель отдавал не тот тип —
    // тот же провод в никуда, что у лавин (#1763). Живой случай — дайджест
    // 10.09: режим повышенной готовности в Петропавловске (#1792).
    //
    // Severity: официальный РЕЖИМ повышенной готовности — 2 (это решение
    // властей о территории, а не одиночная встреча; ниже двойки нет ни пуша,
    // ни красного статуса). Одиночный выход или «замечен» — 1: карточка
    // предупредит, будить пушем весь район из-за одного зверя не надо.
    alert_type = 'bear';
    severity = /повышенн[а-яё]* готовност/.test(text) ? 2 : 1;
    expires_hours = 72;
  } else if (
    /вулкан/.test(text) &&
    // «не рекомендуется посещать вулканы …» и «передвижение в районах вулканов
    // крайне небезопасно» (сводка Минтура 06.08) — прямые предостережения без
    // слова про извержение; раньше такие строки отбрасывались.
    /газопепловый выброс|пепловый выброс|пепловое облако|извержени|оползн|обвал|восхождени|сейсмическ|землетрясен|не рекоменду|небезопасн|воздержаться/.test(text)
  ) {
    // Раньше такие бюллетени (напр. "воздержаться от восхождения на Мутновский —
    // газопепловый выброс, землетрясения в постройке, оползни/обвалы") молча
    // отбрасывались — из 4 категорий (цунами/шторм/паводок/пожар) ни одна не
    // покрывала вулканическую опасность конкретной горы. Явная рекомендация
    // МЧС избегать места — severity 2 (red в recommender_status), иначе 1.
    alert_type = 'volcanic_eruption';
    // «не приближаться» добавлено по сводке 29.07: «Сохраняется риск схода
    // оползней и обвалов с вулкана Мутновского. Спасатели настоятельно
    // рекомендуют не приближаться к исполину» давало severity 1 — то есть ни
    // красного статуса в recommender_status, ни пуша (порог 2). Прямее
    // сформулировать запрет невозможно, а список ловил только «не рекомендует».
    severity = /воздержаться|не рекомендует|не совершать|избегать|не приближ|не подход|опасн/.test(text) ? 2 : 1;
    // Запрет из недельной сводки Минтура (kamgov) живёт до следующего выпуска —
    // 168ч, как соседняя пожарная ветка того же документа, а не 48. Иначе
    // «не рекомендуется посещать» гаснет через двое суток и статус места
    // возвращается в зелёный посреди недели, хотя рекомендация не отзывалась
    // (issue #1985: Мутновский зелёный при живой рекомендации Минтура).
    // Оперативные каналы МЧС (t.me/vk/max) объявляют по факту события и
    // переиздаются чаще — там короткое окно 48ч остаётся прежним.
    // Недельная сводка Минтура — неделя жизни, откуда бы ни пришла: с kamgov
    // или пересказом kamtoday (#2064).
    expires_hours = severity >= 2 ? (isWeeklyBulletinSource(sourcePrefix) ? 168 : 48) : 24;
  } else if (
    // Сход грунта БЕЗ вулкана: сель, оползень, камнепад, обвал породы. Ветка
    // стоит ПОСЛЕ вулканической намеренно — «оползни и обвалы с вулкана
    // Мутновского» остаются `volcanic_eruption`, как и были (там своя логика
    // severity и свои тесты). Тот же случай, что с лавинами выше: тип
    // `landslide` объявлен, инструкция «обойдите склон, не вставайте лагерем
    // под ним» написана, производителя не было.
    //
    // «Сел» — с границами слова руками: JS \b кириллицу не знает, а голое
    // «сел» в тексте МЧС встречается в каждом втором предупреждении —
    // «СЕЛьское поселение», «СЕЛо Соболево». Ловим только формы слова «сель».
    /(^|[^а-яё])сел(ь|и|ей|ем|ев(ой|ые|ых|ого|ая))(?![а-яё])|оползн|камнепад|обвал[а-яё]*\s+(грунт|пород|склон|скал)/.test(text)
  ) {
    alert_type = 'landslide';
    severity = 1;
    expires_hours = 72;
  } else if (seaWavesAhead) {
    // Опасное волнение моря, названное не в начале поста (#4859).
    alert_type = 'weather'; severity = 1; expires_hours = 24;
  } else if (parkReopening) {
    // Открытие парка (06.11) — не тревога, а улика для прохода приёма
    // applyParkReopenings: тот снимает открытые парки с более раннего
    // закрытия. Ветка ПОСЛЕДНЯЯ: текст, который взяла другая ветка, остаётся
    // ей — «доступны летние маршруты „Налычево“, но с перекрытием двух
    // маршрутов» — это перекрытие маршрутов (сводка 06.08), и открытием,
    // снимающим закрытие, его не читаем: смешанное — в пользу закрытия.
    //
    // Строка рождается ИСТЁКШЕЙ (срок 0 ч): живой уровень 0 протёк бы туда,
    // где тип не фильтруют, — в общий счёт тревог края, в тревоги региона у
    // Кузьмича, в «остальные» MCP. Проход читает её по дате публикации, а не
    // по сроку.
    alert_type = 'park_reopening'; severity = 0; expires_hours = 0;
  } else if (parkRouteOpening) {
    // Открытие одного маршрута парка (#4266) — тоже улика, рождённая
    // истёкшей: проход bindParkRouteOpenings находит места, названные в
    // имени маршрута, и закрытие парка, опубликованное раньше, их больше не
    // накрывает (PARK_SCOPED_SQL). Ветка последняя по той же причине, что
    // у открытия парка.
    alert_type = 'park_route_opening'; severity = 0; expires_hours = 0;
  } else {
    return null; // не интересно
  }

  // Порог поверх категорий: прямой запрет тургруппам выходить на маршрут — это
  // severity 2 независимо от стихии. Ниже двойки нет ни пуша, ни красного
  // статуса, то есть предупреждение адресовано ровно нашему туристу и ровно им
  // не будет увидено. Вулканическая ветка уже делала это у себя; вынесено
  // наружу, чтобы не переписывать одну и ту же мысль в каждой новой ветке.
  //
  // Вместе с порогом — потолок срока: запрет живёт часами, а не неделей.
  // Пожарная ветка держит алерт 168 часов, и без потолка «туристам воздержаться
  // от посещения леса» висело бы красным всю неделю после того, как выгорело.
  // Открытие парка порогам не подлежит: оно не тревога, и уровень 2 с живым
  // сроком сделал бы из сводки «маршруты открыты» красный статус и пуш.
  const notAlert = alert_type === 'warning_test' || alert_type === 'park_reopening' || alert_type === 'park_route_opening';
  if (!notAlert && severity < 2 && addressesTouristsWithBan(text)) {
    severity = 2;
    expires_hours = Math.min(expires_hours, 48);
  }

  // Второй порог поверх категорий: источник назвал свой ВЫСШИЙ разряд.
  //
  // Срок здесь НЕ укорачивается, в отличие от запрета выше. Запрет живёт
  // часами — его снимают отдельным сообщением; ОЯ живёт столько, сколько живёт
  // само явление, и паводковые 120 часов поставлены именно под него. Обрезав
  // их до 48, мы сняли бы красный статус с ещё не спавшей воды.
  if (!notAlert && severity < 2 && declaresHazardGrade(text)) {
    severity = 2;
  }

  // #1861, Reading Б (решение владельца, карт-бланш 14.09): выезд спасателей
  // во время идущего события — не тревога. Стоит ПОСЛЕ обоих порогов выше:
  // собственный запрет тургруппам или объявленный разряд ОЯ в том же посте
  // главнее и этой строкой не отменяется (isRescuerDispatchUpdate уже
  // исключает такие тексты своей проверкой alsoWarning, но двойная защита
  // дешева). alert_type и title остаются как есть — пост виден в ленте, а не
  // выдаёт себя за неопознанный.
  if (isRescuerDispatchUpdate(text)) {
    severity = 0;
  }

  const publishedAt = new Date(pubDate);
  if (isNaN(publishedAt.getTime())) return null;

  // Предупреждение, назвавшее свой день («Экстренное предупреждение на 3
  // октября»), живёт до конца этого дня по Камчатке — не 24 часа от поста и
  // не паводковые 120 (случай 03.10, lib/safety/dated-warning.ts). У постов
  // без заголовка дата стоит в начале текста.
  if ((DATED_WARNING_TYPES as readonly string[]).includes(alert_type)) {
    const dated = datedWarningHours(title || description.slice(0, 200), publishedAt);
    // Потолок запрета (48 ч) остаётся в силе и для датированного поста.
    if (dated !== null) expires_hours = addressesTouristsWithBan(text) ? Math.min(dated, 48) : dated;
    // Срок словами во всём тексте поста («до вечера 1 декабря») ставит
    // обёртка classifyMchsItems — по всему посту, а не по строке (01.12).
  }

  // У постов ВК и МАХ заголовка нет — весь текст приходит в description. Пустой
  // title означал две поломки сразу, обе проверены запуском классификатора:
  //   1. titleFingerprint('') — константа, значит ВСЕ посты канала получали один
  //      external_id ('vk_mchs/t45h'). Первый пост в истории вставился, каждый
  //      следующий уходил в ON CONFLICT DO NOTHING. Канал сводок был мёртв.
  //   2. Пустой заголовок уезжал в active_alerts пустой строкой на карточках.
  // Отсюда — заголовок из первой фразы и отпечаток по нему же.
  const hadTitle = title.trim() !== '';
  const routine = !hadTitle && isRoutineDailySummary(description);
  // Прямой запрет тургруппам или объявленный разряд ОЯ в сводке — уже не
  // рутина (сводка 29.07 «не приближаться к Мутновскому» остаётся красной).
  const genuine = addressesTouristsWithBan(text) || declaresHazardGrade(text);
  if (routine && !genuine && ROUTINE_DEMOTED.includes(alert_type)) severity = Math.min(severity, 1) as typeof severity;
  const routineTitle = routine && alert_type === 'road_closure' ? roadSentenceOf(description) : null;
  // Место в заголовке — только из слов самой строки. Отпечаток id считается
  // по тексту пункта ниже и от этой подписи не зависит.
  const roadTitle = !hadTitle && alert_type === 'road_closure' ? roadBannerTitle(description) : null;
  // Открытие маршрута — заголовком с именами маршрутов в кавычках: по ним
  // проход привязки находит места (#4266).
  const effectiveTitle = parkRouteOpening && alert_type === 'park_route_opening'
    ? parkRouteOpeningTitle(parkRouteOpening.routes)
    : roadTitle ?? (hadTitle ? title : routineTitle ? titleFromText(routineTitle) : titleFromText(description));
  // Отпечаток поста без заголовка — по прежнему ключу, а не по заголовку:
  // см. titleKeyFromText (смена обрезки не должна менять external_id).
  const fingerprint = titleFingerprint(hadTitle ? effectiveTitle : titleKeyFromText(description));

  // Датированный ключ для постов соцканалов: суточная сводка повторяет
  // действующую опасность каждый день, а недатированный отпечаток пустил бы её
  // ровно один раз — после истечения expires_at предупреждение исчезло бы
  // навсегда. Тот же приём, что у пожарных термоточек FIRMS: «пожар всё ещё
  // горит» — новость, а не дубль. Для RSS ключ прежний: там дедуп по заголовку
  // как раз и лечил шестикратную россыпь одного предупреждения.
  const day = publishedAt.toISOString().slice(0, 10);

  return {
    // Дедуп по СОДЕРЖАНИЮ, не по guid: RSS перепубликует одно предупреждение
    // с новыми id, и «Экстренное предупреждение на 16-20 июля» вставлялось
    // шестью строками (скрины владельца 2026-07-17). Одинаковый нормализованный
    // заголовок → одинаковый external_id → ON CONFLICT DO NOTHING.
    // Открытие — своим id, с днём даже у поста с заголовком: с id закрытия
    // из того же пункта одно из двух молча ушло бы в «уже есть» (проверка
    // external_id в saveEvent), а заголовок без дня («Еженедельная сводка…»,
    // «Открытие зимних маршрутов») дал бы одно открытие на всю жизнь ленты.
    source_id:     alert_type === 'park_reopening'
      ? `${sourcePrefix}/${day}/o${fingerprint}`
      : alert_type === 'park_route_opening'
        ? `${sourcePrefix}/${day}/r${fingerprint}`
      : hadTitle
        ? `${sourcePrefix}/t${fingerprint}`
        : `${sourcePrefix}/${day}/t${fingerprint}`,
    source_url:    link || 'https://41.mchs.gov.ru',
    published_at:  publishedAt,
    alert_type,
    severity,
    title:         effectiveTitle.slice(0, 200),
    description:   description.slice(0, 800),
    // Закрытие парка привязывается ПАРКОМ, не зоной (#2133): зона
    // «avachinsky» — это и Налычево, и город. Пустые зоны совпадают ни с кем.
    // Угроза цунами и её отбой — по названному округу, а без него весь край
    // (tsunamiAlertZones).
    affected_zones: (parkClosure && alert_type === 'park_closure') || alert_type === 'park_reopening' || alert_type === 'park_route_opening'
      ? []
      : alert_type === 'tsunami_warning' || (alert_type === 'info' && tsunami === 'all_clear')
        ? tsunamiAlertZones(mchs_zones(`${title} ${description}`))
        // Городская новость без предупреждения — без зоны (#3487). Проверку
        // сирен правило не трогает: её объявление о городе — для города.
        : alert_type !== 'warning_test' && isCityNewsWithoutWarning(`${title} ${description}`)
          ? []
          : mchs_zones(`${title} ${description}`),
    ...(parkClosure && alert_type === 'park_closure' ? { affected_parks: parkClosure.parks } : {}),
    ...(parkReopening && alert_type === 'park_reopening' ? { affected_parks: parkReopening.parks } : {}),
    ...(parkRouteOpening && alert_type === 'park_route_opening' && parkRouteOpening.parks.length > 0 ? { affected_parks: parkRouteOpening.parks } : {}),
    expires_hours,
  };
}

// https://41.mchs.gov.ru/rss (старый, зашитый годами ранее) на практике не
// отдаёт RSS — подтверждено вживую. Реальные работающие пути (подтверждены
// пользователем открытием в браузере 2026-07-02), по убыванию целевой точности:
//  1. .../shtormovye-i-ekstrennye-preduprezhdeniya/rss — экстренные
//     предупреждения, официальное название раздела для подписки — самое
//     целевое под "воздержаться от восхождения на Мутновский".
//  2. .../operativnaya-informaciya/prognozy/rss — прогнозы опасности.
//  3. .../operativnaya-informaciya/rss — общий раздел оперативной информации.
// .../novosti/rss (используется отдельно в lib/kuzmich/core.ts fetchMchsAlerts
// для общих новостей) и старый /rss — фоллбэки на случай, если сайт снова
// переедет. Берём первый, что реально отдаёт RSS (HTTP ok И есть хотя бы
// один <item> — гос-сайты любят отдавать 200 с HTML страницей ошибки вместо
// ожидаемого фида). Дубли между источниками не страшны — saveEvent
// дедуплицирует по external_id (ON CONFLICT DO NOTHING).
const MCHS_FEED_CANDIDATES = [
  'https://41.mchs.gov.ru/deyatelnost/press-centr/operativnaya-informaciya/shtormovye-i-ekstrennye-preduprezhdeniya/rss',
  'https://41.mchs.gov.ru/deyatelnost/press-centr/operativnaya-informaciya/prognozy/rss',
  'https://41.mchs.gov.ru/deyatelnost/press-centr/operativnaya-informaciya/rss',
  'https://41.mchs.gov.ru/deyatelnost/press-centr/novosti/rss',
  'https://41.mchs.gov.ru/rss',
];

async function fetchOneMchsFeed(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KamchatourBot/1.0)' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const xml = await res.text();
    return /<item[\s>]/i.test(xml) ? xml : null;
  } catch {
    return null;
  }
}

/**
 * Раньше брали первый рабочий URL и останавливались — но экстренные
 * предупреждения/прогнозы/общая оперативная информация оказались РАЗНЫМИ
 * разделами сайта, не зеркалами друг друга. Останавливаться на первом
 * означало молча терять содержимое остальных. Собираем со всех валидных
 * фидов; отдельные упавшие (сеть/404/не-RSS) не блокируют остальные.
 */
export async function fetchMchsFeedXml(): Promise<string[]> {
  const results = await Promise.all(MCHS_FEED_CANDIDATES.map(fetchOneMchsFeed));
  return results.filter((xml): xml is string => xml !== null);
}

export function parseMchsItems(xml: string): Array<{ id: string; title: string; link: string; pubDate: string; desc: string }> {
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  const tagRe  = (t: string) => new RegExp(`<${t}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${t}>|<${t}[^>]*>([^<]*)<\\/${t}>`, 'i');
  const items: Array<{ id: string; title: string; link: string; pubDate: string; desc: string }> = [];
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = itemRe.exec(xml)) !== null) {
    const chunk = m[1];
    const get = (tag: string) => {
      const r = tagRe(tag).exec(chunk);
      return (r?.[1] ?? r?.[2] ?? '').trim();
    };
    // Заголовок и обычный description приходят XML-сущностями
    // (`&quot;поселок Палана&quot;`). Без разворота они уезжают в
    // external_alerts как есть, и React показывает буквальное `&quot;`.
    // yandex:full-text / content:encoded уже разворачивает
    // textFromEscapedHtml — второй полный разворот там не делаем
    // (`&amp;lt;` должно остаться строкой `&lt;`). Хвост `&quot;`
    // после одного разворота `&amp;quot;` снимает decodeAlertText
    // при чтении, без переписи prod-данных.
    const title   = decodeHtmlEntities(get('title'));
    const link    = get('link');
    const pubDate = get('pubDate');
    // Тело предупреждения у МЧС лежит НЕ в description.
    //
    // Проба фида 10.08, раздел «Штормовые и экстренные предупреждения»:
    //   <title>Экстренное предупреждение на 11 августа 2026 г.
    //          (опасное метеорологическое явление)</title>
    //   <description></description>          ← пусто
    //   <yandex:full-text>&lt;p&gt;К берегам Камчатки приближается
    //          охотоморский циклон… Туристическим группам…&lt;/p&gt;
    //
    // То есть мы читали заголовок без текста: «экстренное предупреждение на
    // 11 августа» без единого слова о том, что за явление, где и кому. Из 40
    // элементов фида классифицировались 5 — остальные приходили пустыми не
    // потому, что там нечего сказать, а потому, что мы смотрели не в тот узел.
    // Именно так потерялся циклон, о котором МЧС писала прямым текстом:
    // «повышена вероятность пропажи, травмирования и гибели людей вне
    // населённых пунктов, осуществляющих туристическую деятельность».
    //
    // content:encoded — тот же приём в обычных RSS; берём и его.
    const desc = decodeHtmlEntities(get('description'))
      || textFromEscapedHtml(get('yandex:full-text'))
      || textFromEscapedHtml(get('content:encoded'));
    const guid    = get('guid') || `${pubDate}-${idx++}`;
    items.push({ id: guid, title, link, pubDate, desc });
  }
  return items;
}

export async function ingestMchsAlerts(): Promise<ParseResult> {
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [] };
  try {
    const feeds = await fetchMchsFeedXml();
    if (feeds.length === 0) {
      throw new Error(`none of ${MCHS_FEED_CANDIDATES.length} MChS feed URLs returned valid RSS`);
    }

    result.rawItems = 0;
    for (const xml of feeds) {
      const items = parseMchsItems(xml);
      result.rawItems += items.length; // фид жив = отдал items (даже если ни один не ЧП)
      for (const it of items) {
        // Множественная форма: обычный item остаётся одним событием, а
        // многотемная сводка (Минтур) разбирается построчно — 07.08 владелец
        // поймал, что фидовый путь звал единственную форму и разбор сводки
        // не срабатывал вовсе.
        for (const event of classifyMchsItems(it.id, it.title, it.desc, it.pubDate, it.link)) {
          result.events.push(event);
          try {
            // Один и тот же бюллетень может попасть в несколько разделов сайта —
            // saveEvent дедуплицирует по external_id (ON CONFLICT DO NOTHING).
            const status = await saveEvent(event);
            if (status === 'inserted') result.inserted++;
            else result.skipped++;
          } catch (e) { result.errors.push((e as Error).message); }
        }
      }
    }
  } catch (e) {
    result.errors.push(`mchs fetch failed: ${(e as Error).message}`);
  }
  return result;
}

// ── Новостные источники (kamgov, visitkamchatka) ─────────────────────────
// Появились после пропущенной дорожной новости (пропуска к Вилючинскому
// перевалу): kamgov RSS читался только суточным Scout Digest — в
// Telegram-дайджест, мимо external_alerts; visitkamchatka не читался вообще.
// Классификация — той же classifyMchsItem: природные категории + road_closure.

/**
 * Префикс `external_id` у лент, которые классифицирует classifyMchsItem без
 * своего префикса (RSS МЧС). Вынесен, чтобы перепись форм id в
 * alert-origin.test.ts читала его из кода, а не из головы.
 */
export const MCHS_FEED_PREFIX = 'mchs';

/**
 * Префиксы `external_id` соцканалов МЧС (VK и MAX). До 25.09 стояли строками
 * прямо в вызовах classifyMchsItems, и перепись форм id их не видела: сверка
 * MCP того дня нашла верхнюю тревогу — паводок у Соболево из VK — подписанной
 * «источник не записан». Правило происхождения ждало `vk.com/mchs_kamchatka/`,
 * а в базу уходил `vk_mchs/<день>/t…`.
 */
export const VK_MCHS_PREFIX = 'vk_mchs';
export const MAX_MCHS_PREFIX = 'max_mchs';

const NEWS_FEED_SOURCES: Array<{ prefix: string; candidates: string[]; optional?: boolean }> = [
  // С сервера НЕ тянется: оба вызывающих (heartbeat-GET в ingestAll и POST в
  // route.ts) передают skipPrefixes ['kamgov'] — kamgov.ru с Timeweb закрыт,
  // и попытка отсюда каждые пять минут была не проверкой, а шумом. Живой путь
  // — XML от раннера через ingestNewsFeedXmls. Сторож: kamgov-runner-only.
  {
    prefix: 'kamgov',
    candidates: [
      'https://www.kamgov.ru/rss',
      // Раздел Минтура (оперативные сводки доступности туробъектов) может
      // не попадать в общий фид. Если пути не существует — гос-сайт отдаст
      // HTML, fetchOneMchsFeed его отбросит; дубли снимает saveEvent.
      'https://www.kamgov.ru/mintur/rss',
      'https://www.kamgov.ru/mintur/news/rss',
    ],
  },
  // Турпортала здесь больше нет (29.10): его «WordPress-фиды» /feed/ и
  // /security/feed/ стояли optional с пометкой «работоспособность не
  // проверена», а проба 1016 с раннера показала, что сайт на Bitrix и RSS у
  // него нет вовсе — оба пути отдают HTML страницы поиска. Источник молчал по
  // построению и назывался «необязательным». Сводка Минтура теперь приходит
  // его Telegram-каналом через раннер — lib/services/safety/visitkamchatka-channel.
];

/** Префикс `external_id` турпортала края (visitkamchatka.ru и t.me/visitkamchatka41). */
export const VISITKAMCHATKA_PREFIX = 'visitkamchatka';

/**
 * Все префиксы `external_id`, которые новостные ленты пишут через
 * classifyMchsItem: РСС МЧС, каждый источник из NEWS_FEED_SOURCES и турпортал
 * (его посты приносит раннер, не этот список). Перепись для
 * alert-origin.test.ts — новая лента здесь без правила происхождения
 * в lib/safety/alert-origin.ts делает тот тест красным (случай 18.09:
 * visitkamchatka писал тревоги, а статус подписывал их «источник не записан»).
 */
export const NEWS_FEED_PREFIXES: readonly string[] = [
  MCHS_FEED_PREFIX,
  ...NEWS_FEED_SOURCES.map((s) => s.prefix),
  VISITKAMCHATKA_PREFIX,
];

/** Открытие маршрута парка из новости, которое приём не взял, — в ответ прогона (#4566). */
function noteUnrecognisedOpening(
  result: ParseResult,
  it: { id: string; title: string; desc: string; pubDate: string; link: string },
  events: readonly SeismicEvent[],
): void {
  const gap = unrecognisedOpeningOf({ id: it.id, url: it.link, datetime: it.pubDate, text: `${it.title}\n${it.desc}` }, events);
  if (gap) (result.unrecognisedOpenings ??= []).push(gap);
}

/**
 * @param skipPrefixes источники, которые уже принесены снаружи (раннером) —
 *   их не тянем с сервера и, главное, не считаем недоступными. Живой случай:
 *   kamgov.ru с Timeweb не открывается, и каждый прогон писал в ошибки
 *   «news feed unavailable: kamgov», хотя фид жив — просто не с нашего IP.
 */
export async function ingestNewsFeeds(skipPrefixes: string[] = []): Promise<ParseResult> {
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [] };

  for (const source of NEWS_FEED_SOURCES) {
    if (skipPrefixes.includes(source.prefix)) continue;
    // Дедуп одинакового содержимого: разные пути могут быть алиасами одного
    // фида (например /rss и /mintur/rss) — не обрабатывать дважды
    const xmls = [...new Set(
      (await Promise.all(source.candidates.map(fetchOneMchsFeed)))
        .filter((xml): xml is string => xml !== null),
    )];

    if (xmls.length === 0) {
      if (!source.optional) result.errors.push(`news feed unavailable: ${source.prefix}`);
      continue;
    }

    for (const xml of xmls) {
      for (const it of parseMchsItems(xml)) {
        // Множественная форма: сводка Минтура разбирается построчно (07.08).
        const events = classifyMchsItems(it.id, it.title, it.desc, it.pubDate, it.link, source.prefix);
        noteUnrecognisedOpening(result, it, events);
        for (const event of events) {
          result.events.push(event);
          try {
            const status = await saveEvent(event);
            if (status === 'inserted') result.inserted++;
            else result.skipped++;
          } catch (e) {
            result.errors.push((e as Error).message);
          }
        }
      }
    }
  }

  return result;
}

/**
 * Разбор новостного RSS, скачанного НЕ сервером, а GitHub-раннером.
 *
 * kamgov.ru недоступен с хостинга (Timeweb) — тот же случай, что t.me и
 * КБГС РАН: фид живой, но не с нашего IP. Раннер тянет XML и передаёт его в
 * теле POST, сервер только разбирает. Классификация та же самая, поэтому
 * дорожные ограничения и вулканические бюллетени из kamgov попадают в
 * external_alerts наравне с остальными источниками.
 */
export async function ingestNewsFeedXmls(xmls: string[], prefix: string): Promise<ParseResult> {
  // rawItems — сырых постов в лентах до классификации (#2064): без счётчика
  // живая лента без угроз была неотличима от пустой, и здоровье источника
  // kamgov судило бы «молчит» там, где сайт отвечает каждый прогон.
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [], rawItems: 0 };
  // Разные пути гос-сайта бывают алиасами одного фида — дедуп по содержимому.
  for (const xml of [...new Set(xmls.filter((x) => x && x.trim().length > 0))]) {
    const items = parseMchsItems(xml);
    result.rawItems = (result.rawItems ?? 0) + items.length;
    for (const it of items) {
      // Множественная форма: именно этим путём (раннер → kamgov XML) приходит
      // сводка Минтура — одиночная форма схлопывала её в один info (07.08).
      const events = classifyMchsItems(it.id, it.title, it.desc, it.pubDate, it.link, prefix);
      noteUnrecognisedOpening(result, it, events);
      for (const event of events) {
        result.events.push(event);
        try {
          const status = await saveEvent(event);
          if (status === 'inserted') result.inserted++;
          else result.skipped++;
        } catch (e) {
          result.errors.push((e as Error).message);
        }
      }
    }
  }
  return result;
}

// ── Telegram-каналы с новостями (minec_tourism) ───────────────────────────
// HTML канала скачивает GitHub Actions (t.me заблокирован для хостинга)
// и передаёт в POST /api/cron/safety-ingest — как для kbgsras/eqkam.

export async function ingestTelegramNewsHtml(html: string): Promise<ParseResult> {
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [] };
  for (const msg of extractMessages(html)) {
    const event = classifyMessage(msg.id, msg.text, msg.datetime);
    if (!event) continue;
    result.events.push(event);
    try {
      const status = await saveEvent(event);
      if (status === 'inserted') result.inserted++;
      else result.skipped++;
    } catch (e) {
      result.errors.push((e as Error).message);
    }
  }
  return result;
}

// ── Официальное сообщество ГУ МЧС Камчатки во ВКонтакте ──────────────────────
// vk.com/mchs_kamchatka — суточные оперативные сводки (пожары, ДТП, дороги,
// подъём рек, активность вулканов). Website-RSS 41.mchs.gov.ru несёт только
// формальные предупреждения; сводки живут в соцканалах. VK API (api.vk.com)
// доступен из РФ (Timeweb) напрямую — в отличие от t.me/OSM. Опционален: без
// VK_SERVICE_TOKEN молча ничего не делает. Классификация — той же
// classifyMchsItem (природные категории + road_closure, с отсевом телеанонсов/учений).
const VK_MCHS_DOMAIN = 'mchs_kamchatka';

export async function ingestVkMchs(): Promise<ParseResult> {
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [] };
  const token = process.env.VK_SERVICE_TOKEN;
  if (!token) return result; // опциональный источник: токена нет — тихо выходим
  try {
    const url = `https://api.vk.com/method/wall.get?domain=${VK_MCHS_DOMAIN}`
      + `&count=25&access_token=${encodeURIComponent(token)}&v=5.199`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) { result.errors.push(`vk http ${res.status}`); return result; }
    const data = await res.json() as {
      error?: { error_msg?: string };
      response?: { items?: Array<{ id: number; owner_id: number; date: number; text?: string }> };
    };
    if (data.error) { result.errors.push(`vk: ${data.error.error_msg ?? 'api error'}`); return result; }
    result.rawItems = data.response?.items?.length ?? 0;
    for (const post of data.response?.items ?? []) {
      const text = (post.text ?? '').trim();
      if (!text) continue;
      const id = `vk.com/${VK_MCHS_DOMAIN}/${post.id}`;
      const pubDate = new Date(post.date * 1000).toISOString();
      const link = `https://vk.com/wall${post.owner_id}_${post.id}`;
      // title пустой — у VK-постов нет заголовка, весь текст в description.
      // Множественная форма: суточная сводка несёт несколько тем сразу, и
      // каждая должна попасть на свои маршруты со своей зоной. Для RSS ниже
      // остаётся одиночная — там один item и есть одно предупреждение.
      for (const event of classifyMchsItems(id, '', text, pubDate, link, VK_MCHS_PREFIX)) {
        result.events.push(event);
        try {
          const status = await saveEvent(event);
          if (status === 'inserted') result.inserted++;
          else result.skipped++;
        } catch (e) {
          result.errors.push((e as Error).message);
        }
      }
    }
  } catch (e) {
    result.errors.push((e as Error).message);
  }
  return result;
}

// ── Официальный канал ГУ МЧС Камчатки в MAX ─────────────────────────────────
// max.ru/id4101120929_gos — тот же поток оперативных сводок, что и VK, но в
// госмессенджере MAX. В отличие от VK (api.vk.com/wall.get доступен из РФ),
// у MAX нет открытого read-API для чтения канала. Поэтому посты приходят
// СНАРУЖИ: GitHub Actions читает канал и POST'ит массив items на сервер
// (тот же паттерн, что t.me/kbgsras через ingestFromHtml — обход того, что
// хостинг может не достучаться до источника). Сервер каждый item прогоняет
// через classifyMchsItem — она же и фильтр мусора: приветствия, телеанонсы,
// учения, статистика → null → выброшены; в БД попадают только реальные
// категории опасности (цунами/паводок/пожар/дорога/вулкан).
export async function ingestMaxItems(
  items: Array<{ id: string; text: string; date?: string; link?: string }>,
): Promise<ParseResult> {
  const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [], rawItems: items.length };
  for (const item of items) {
    const text = (item.text ?? '').trim();
    if (!text) continue;
    const id = item.id || `max/${titleFingerprint(text)}`;
    const dated = Boolean(item.date && !isNaN(new Date(item.date).getTime()));
    const pubDate = dated
      ? new Date(item.date as string).toISOString()
      : new Date().toISOString();
    const link = item.link || 'https://max.ru/id4101120929_gos';
    // title пустой — у MAX-постов нет заголовка, весь текст в description.
    // classifyMchsItems вернёт пустой массив для мусора — это и есть сортировка,
    // и она же разбирает суточную сводку на самостоятельные темы.
    for (const event of classifyMchsItems(id, '', text, pubDate, link, MAX_MCHS_PREFIX)) {
      if (!dated) event.published_at_inferred = true;
      result.events.push(event);
      try {
        const status = await saveEvent(event);
        if (status === 'inserted') result.inserted++;
        else result.skipped++;
      } catch (e) {
        result.errors.push((e as Error).message);
      }
    }
  }
  return result;
}

export async function ingestAll(): Promise<{
  kbgsras: ParseResult;
  eqkam: ParseResult;
  usgs: ParseResult;
  mchs: ParseResult;
  news: ParseResult;
  vk: ParseResult;
  total_inserted: number;
}> {
  const [kbgsras, eqkam, usgs, mchs, news, vk] = await Promise.all([
    // kamgov с хостинга не открывается (гео, см. шапку ingestNewsFeedXmls) —
    // тянуть его с сервера значит писать «news feed unavailable: kamgov» в
    // каждый heartbeat и держать статус прогона вечно partial. Его приносит
    // раннер XML'ом; здесь — только visitkamchatka (optional).
    ingestKbgsras(), ingestEqkam(), ingestUsgs(), ingestMchsAlerts(), ingestNewsFeeds(['kamgov']), ingestVkMchs(),
  ]);
  return {
    kbgsras,
    eqkam,
    usgs,
    mchs,
    news,
    vk,
    total_inserted: kbgsras.inserted + eqkam.inserted + usgs.inserted + mchs.inserted + news.inserted + vk.inserted,
  };
}

// Вариант без внутреннего fetch — HTML передаётся снаружи (GitHub Actions).
// Используется когда сервер не может достучаться до t.me (российский хостинг).
export async function ingestFromHtml(
  kbgsrasHtml: string,
  eqkamHtml: string,
): Promise<{ kbgsras: ParseResult; eqkam: ParseResult; total_inserted: number }> {
  async function processHtml(
    html: string,
    classify: (id: string, text: string, datetime: string) => SeismicEvent | null,
  ): Promise<ParseResult> {
    const result: ParseResult = { events: [], inserted: 0, skipped: 0, errors: [] };
    const msgs = extractMessages(html);
    result.rawItems = msgs.length; // канал жив = прислал посты (даже если ни один не ЧП)
    for (const msg of msgs) {
      const event = classify(msg.id, msg.text, msg.datetime);
      if (!event) continue;
      result.events.push(event);
      try {
        const status = await saveQuakeOnce(event);
        if (status === 'inserted') result.inserted++;
        else result.skipped++;
      } catch (e) {
        result.errors.push((e as Error).message);
      }
    }
    return result;
  }

  const [kbgsras, eqkam] = await Promise.all([
    processHtml(kbgsrasHtml, classifyMessage),
    processHtml(eqkamHtml, (id, text, datetime) =>
      classifyEqkam(id, text, datetime) ?? classifyMessage(id, text, datetime),
    ),
  ]);

  return { kbgsras, eqkam, total_inserted: kbgsras.inserted + eqkam.inserted };
}
