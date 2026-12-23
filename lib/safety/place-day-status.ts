/**
 * Обстановка у места на сегодня — одно правило на карточку места, совет
 * Кузьмича на ней и чат Кузьмича (15.10, §0 «честность»).
 *
 * ── Что было ──────────────────────────────────────────────────────────────
 *
 * Полоса «Сейчас» на карточке писала «Сегодня можно идти» и «Запретов и
 * предупреждений нет» почти у всех мест. Держалось это на трёх вещах, и ни
 * одна не была проверкой места:
 *
 *   - `is_open = TRUE` — значение ПО УМОЛЧАНИЮ, проставленное всем местам
 *     при заведении (070/0645). TRUE значит «никто не закрыл», а не
 *     «проверили — открыто»; закрывает только администратор;
 *   - своя шкала уровня: `alert_severity` 2 читался «идти можно, но
 *     осторожно», 1 — зелёным. У источника шкала 0–3: 1 — предупреждение,
 *     2 — критично, 3 — чрезвычайно (lib/services/safety/seismic-parser.ts).
 *     Красный (≥ 4) не наступал никогда, а действующее предупреждение
 *     уровня 1 печаталось под «предупреждений нет»;
 *   - «Проверили <время>» — время пересчёта сводок кроном, а не проверки
 *     места человеком; к тому же читалось без пояса и уезжало на три часа.
 *
 * А вердикт, который платформа на самом деле считает, лежал рядом и карточкой
 * не читался: `recommender_status` пересчитывает safety-ingest каждые пять
 * минут — с зональным правилом владельца (03.10, #2195: предупреждение по
 * зоне края даёт жёлтый, красный — только своё или чрезвычайное) и шкалами
 * вулканов KVERT и КФ ЕГС. Его же печатает Кузьмич в чате — со словами «это
 * не гарантия безопасности» и без цвета, если пересчёт встал. Карточка и чат
 * отвечали на один вопрос двумя правилами, и одно из них было выдумкой.
 *
 * ── Правило ───────────────────────────────────────────────────────────────
 *
 *   закрыто администратором            → closed
 *   пересчёта не было / он старше 3 ч  → unknown (цвет не показывается)
 *   зелёный у места вне сводок края    → unknown (Северные Курилы, 16.10)
 *   иначе                              → red / yellow / green пересчёта
 *
 * Зелёный значит ровно то, что посчитано: в сводках нет предупреждений,
 * которые поднимают уровень места. Это не проверка тропы, погоды и
 * обстановки на месте, и называть его «можно идти» нельзя.
 */

export type PlaceDayLevel = 'closed' | 'red' | 'yellow' | 'green' | 'unknown';

/**
 * Свежесть пересчёта. Крон safety-ingest пересчитывает все строки каждые
 * 5 минут; три часа тишины — пересчёт встал, и цвет на экране уже не про
 * сегодня (проверка MCP 29.09: цвет печатался без времени).
 */
export const PLACE_STATUS_FRESH_MS = 3 * 60 * 60 * 1000;

export interface PlaceDayInput {
  isOpen: boolean | null;
  /** `location_real_time_status.recommender_status`. */
  status: string | null;
  /** Время пересчёта в ISO с поясом (isoUtcSql), не стенное время базы. */
  updatedAt: string | null;
  /** Место вне сводок края — Северные Курилы (lib/safety/kuril-north.ts). */
  outsideKraiSources?: boolean;
  /** `location_real_time_status.status_reason` (1461): причина цвета от пересчёта. */
  reason?: string | null;
}

export const PLACE_STATUS_REASONS = [
  'place_alert',
  'regional_critical',
  'volcano_kvert',
  'volcano_kfegs',
  'regional_ban',
  'capacity',
  'regional_mchs',
  'park_season',
  'park_unknown',
] as const;

export type PlaceStatusReason = (typeof PLACE_STATUS_REASONS)[number];

const PLACE_STATUS_REASON_SET = new Set<string>(PLACE_STATUS_REASONS);

export function isPlaceStatusReason(v: string | null | undefined): v is PlaceStatusReason {
  return typeof v === 'string' && PLACE_STATUS_REASON_SET.has(v);
}

export interface PlaceDay {
  level: PlaceDayLevel;
  /** Пересчёт был, но давно: цвет не показываем и говорим почему. */
  stale: boolean;
  /**
   * Пересчёт зелёный, но место вне сводок края: «предупреждений нет» там
   * значило бы «камчатских сводок о нём нет». Цвет не показываем (16.10).
   */
  outsideSources?: boolean;
  /**
   * Жёлтый дало межсезонное закрытие троп парка, и ничто другое (#3487,
   * 19.11): «тропы закрыты», а не «опасно». Только при жёлтом и свежем.
   */
  parkSeason?: boolean;
  /** Причина цвета, записанная пересчётом safety-ingest (1561). */
  reason?: PlaceStatusReason | null;
}

/**
 * Межсезонное закрытие троп парка — слова одни на карточку, чат, MCP и строку
 * места в ответе о туре (слово владельца 19.11 «go», #3487).
 *
 * Самостоятельно по тропам закрытого парка не ходят — это правда закрытия.
 * Выезд оператора в его сезон закрытием не отменяется, но и не разрешается:
 * согласован ли он с дирекцией парка, знает оператор, а не Ведар.
 */
export const PARK_SEASON_ANSWER = 'Тропы парка закрыты на межсезонье';
export const PARK_SEASON_NOTE =
  'Самостоятельно по маршрутам парка сейчас не ходят. Выезды операторов идут по их календарю: согласован ли выезд с дирекцией парка, спросите у оператора.';

export function placeDayStatus(rt: PlaceDayInput, now: number = Date.now()): PlaceDay {
  // Закрытие ставит человек, и оно не протухает вместе с пересчётом сводок.
  if (rt.isOpen === false) return { level: 'closed', stale: false };
  const at = rt.updatedAt ? Date.parse(rt.updatedAt) : NaN;
  if (!Number.isFinite(at)) return { level: 'unknown', stale: false };
  if (now - at > PLACE_STATUS_FRESH_MS) return { level: 'unknown', stale: true };
  // Северные Курилы: жёлтый и красный пересчёта — от цунами, землетрясения
  // или вулкана, они настоящие и показываются. Зелёный — нет: сахалинских
  // сводок у нас нет, и «предупреждений нет» было бы неправдой (16.10).
  if (rt.status === 'green' && rt.outsideKraiSources) {
    return { level: 'unknown', stale: false, outsideSources: true };
  }
  const rawReason = isPlaceStatusReason(rt.reason) ? rt.reason : null;
  const reason =
    rt.status === 'red' && rawReason && (rawReason === 'place_alert' || rawReason === 'regional_critical' || rawReason === 'volcano_kvert' || rawReason === 'volcano_kfegs' || rawReason === 'regional_ban' || rawReason === 'capacity')
      ? rawReason
      : rt.status === 'yellow' && rawReason && (rawReason === 'capacity' || rawReason === 'volcano_kvert' || rawReason === 'volcano_kfegs' || rawReason === 'regional_mchs' || rawReason === 'park_season' || rawReason === 'park_unknown')
        ? rawReason
        : null;
  if (rt.status === 'yellow' && reason === 'park_season') {
    return { level: 'yellow', stale: false, parkSeason: true, reason };
  }
  if (rt.status === 'red' || rt.status === 'yellow') {
    return reason ? { level: rt.status, stale: false, reason } : { level: rt.status, stale: false };
  }
  if (rt.status === 'green') {
    return { level: 'green', stale: false };
  }
  return { level: 'unknown', stale: false };
}

/** Слово цвета — одно у чата, MCP и строки места в ответе о туре. */
export const PLACE_COLOR_WORD: Record<'red' | 'yellow' | 'green', string> = {
  green: 'ЗЕЛЁНЫЙ',
  yellow: 'ЖЁЛТЫЙ',
  red: 'КРАСНЫЙ',
};

/**
 * Статус места полями — для машиночитаемого ответа MCP и A2A (ревью MCP 08.11:
 * «ЗЕЛЁНЫЙ» в скобках приходилось вынимать из текста, а «закрыто» у места с
 * устаревшим цветом не печаталось вовсе).
 *
 * `level` — то же правило, что у карточки; `color` — цвет пересчёта, даже
 * когда место закрыто (закрытие и цвет — разные вопросы: закрыл человек,
 * цвет посчитан по сводкам). Цвета нет — null, а не зелёный.
 */
export interface PlaceStatusFields {
  level: PlaceDayLevel;
  color: 'red' | 'yellow' | 'green' | null;
  closed: boolean;
  stale: boolean;
  outside_sources: boolean;
  /**
   * Почему цвет такой, если пересчёт это записал (1461, 1561): `park_season`,
   * `regional_mchs`, `regional_ban`, `place_alert`, `volcano_kvert`, `volcano_kfegs` (1570), `regional_critical`,
   * `capacity`, `park_unknown`. null — для green или если причина не записана.
   */
  reason: PlaceStatusReason | null;
  status_updated_at: string | null;
}

export function placeStatusFields(rt: PlaceDayInput, now: number = Date.now()): PlaceStatusFields {
  const day = placeDayStatus(rt, now);
  const colour = rt.isOpen === false ? placeDayStatus({ ...rt, isOpen: null }, now) : day;
  const color = colour.level === 'red' || colour.level === 'yellow' || colour.level === 'green' ? colour.level : null;
  return {
    level: day.level,
    color,
    closed: rt.isOpen === false,
    stale: colour.stale,
    outside_sources: colour.outsideSources === true,
    reason: colour.reason ?? (colour.parkSeason ? 'park_season' : null),
    status_updated_at: rt.updatedAt,
  };
}

/** Пересчёт был, и он старше порога свежести: цвет уже может быть не про сегодня. */
export function recomputeIsStale(iso: string | null, now: number = Date.now()): boolean {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) && now - at > PLACE_STATUS_FRESH_MS;
}

/** Время по Камчатке — одинаково на сервере и в браузере в любом поясе. */
export function kamchatkaStamp(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', {
    timeZone: 'Asia/Kamchatka', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}
