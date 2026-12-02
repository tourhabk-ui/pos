/**
 * Брифинг похода — что видит контакт вне маршрута (план FCN, этап 5).
 *
 * Договор простой и узкий: ссылка отдаёт ПЛАН и ВРЕМЯ, а не положение.
 * Телефонная PWA не спутниковый маяк; обещать «группа наблюдает» нельзя
 * ни онлайн, ни тем более офлайн. Поэтому в снимке нет и не может быть
 * координат, а страница брифинга говорит о времени возврата — том, по
 * чему человек снаружи поймёт, что пора звонить.
 *
 * Контактных данных получателя мы тоже не собираем: турист отправляет
 * ссылку сам своим мессенджером. Меньше ПД — меньше поводов для утечки
 * и никакой трансграничной передачи ради «поделиться».
 */

import type { PackAssetState } from '@/lib/offline/field-pack';
import { fieldPackReadiness } from '@/lib/offline/field-pack';
import { KAMCHATKA_TIMEZONE_LABEL, KAMCHATKA_UTC_OFFSET_HOURS, isRealDate } from '@/lib/analytics/kamchatka-day';
import type { PrepAnswers, PrepDomainSummary } from './types';

/** Снимок брифинга. Всё, что увидит получатель, — только эти поля. */
export interface BriefingSnapshot {
  routeTitle: string;
  routeVersion: number;
  /** Род данных маршрута словом — получатель тоже вправе знать границу. */
  routeGrade: string;
  waypointsCount: number;
  /** Когда выходят (ISO-дата) — если человек указал. */
  departureAt: string | null;
  /**
   * К какому времени ждать обратно — главное число брифинга. Момент с поясом
   * (ISO, UTC). В снимках до 02.12 — время без пояса, как его ввели на экране
   * подготовки; читается как камчатское (briefingInstant).
   */
  returnBy: string | null;
  duration: PrepAnswers['duration'] | null;
  party: PrepAnswers['party'] | null;
  /** Готовность полевого пакета на момент отправки. */
  packReadiness: 'ready' | 'partial' | 'not_ready' | 'unknown';
  preparedDomains: number;
  totalDomains: number;
  /** Открытые действия — по названиям, без личных заметок. */
  openActions: string[];
  /** Когда снимок сделан (ISO). Возраст обязан быть виден на странице. */
  takenAt: string;
}

/** Время без пояса: «2026-09-14T18:00», как его отдаёт поле ввода даты и времени. */
const NO_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/;
/** Время с поясом: «2026-09-14T06:00:00.000Z», «2026-09-14T09:00:00+03:00». */
const WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const KAMCHATKA_OFFSET = `+${String(KAMCHATKA_UTC_OFFSET_HOURS).padStart(2, '0')}:00`;

/**
 * Поле ввода отдаёт время до минут («2026-09-14T18:00»). Стандарт разбора дат
 * такую запись с поясом допускает, но секунды дописываются явно — тем же
 * правилом, что срок задачи в CRM (lib/crm/task-time): строка, которую
 * разбирает браузер, не зависит от того, насколько он строг (ревью Bugbot, 02.12).
 */
function withSeconds(value: string): string {
  return value.length === 16 ? `${value}:00` : value;
}

/**
 * Момент из поля времени брифинга; null — времени нет или оно не читается.
 *
 * ── Время возврата — момент, а не цифры без пояса (02.12) ──────────────────
 *
 * Экран подготовки спрашивает «когда ждать обратно» полем без пояса, и снимок
 * хранил ввод как есть. Страница брифинга читала его в поясе ТОГО, КТО
 * СМОТРИТ: человек на Камчатке вводил 18:00, а у контакта в Москве «время
 * возврата прошло» загоралось в 18:00 по Москве — на девять часов позже.
 * Теперь время без пояса читается как камчатское (поход идёт на Камчатке —
 * тем же правилом, что срок задачи в CRM, lib/crm/task-time), а время с
 * поясом — как записано.
 *
 * Моментом считается только дата СО временем в одной из двух форм. Голая
 * дата («2026-09-14») и всё, что разборщик дат браузера принял бы по доброте
 * («14 Sep 2026», «2026»), — не момент: полночь по UTC вместо времени,
 * которого человек не называл, была бы выдумкой (§4.0).
 *
 * Дня, которого нет в календаре («30 февраля»), разборщик дат не отвергает,
 * а молча переносит на март: человек напечатал одно, контакт прочёл бы
 * другое. Такой день — не момент (находка читателя диффа, 02.12).
 */
export function briefingInstant(value: string | null | undefined): number | null {
  if (!value) return null;
  const iso = NO_ZONE.test(value) ? `${withSeconds(value)}${KAMCHATKA_OFFSET}` : WITH_ZONE.test(value) ? value : null;
  if (iso === null) return null;
  if (!isRealDate(iso.slice(0, 10))) return null;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : null;
}

/**
 * Момент в одном виде — ISO, UTC, до миллисекунд; не читается — null. В базу
 * и на страницу время идёт только в этом виде: строка времени, которую
 * прислали, может быть и верной по форме, и длиной в тридцать тысяч знаков
 * (дробная часть секунды любой длины — находка читателя диффа, 02.12).
 */
export function briefingIso(value: string | null | undefined): string | null {
  const ts = briefingInstant(value);
  return ts === null ? null : new Date(ts).toISOString();
}

/**
 * Ввод поля «когда ждать обратно» → момент ISO для сервера. Пусто или не
 * время — null: подставленное время соврало бы о договорённости.
 */
export function returnInputToIso(input: string): string | null {
  return briefingIso(input.trim() || null);
}

/**
 * «14 сентября в 18:00» — момент по времени Камчатки, в каком бы поясе ни
 * стояло устройство того, кто смотрит. Рядом с числом страница пишет пояс
 * словами: число без пояса контакт в другом городе прочтёт по своим часам.
 */
export function formatBriefingMoment(ts: number): string {
  return new Date(ts).toLocaleString('ru-RU', {
    timeZone: KAMCHATKA_TIMEZONE_LABEL, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
}

const DAY_MS = 86_400_000;

export const BRIEFING_MAX_DAYS = 30;
export const BRIEFING_DEFAULT_DAYS = 14;
/** Сколько суток ссылка живёт после времени возврата. */
export const BRIEFING_AFTER_RETURN_DAYS = 2;
/** Ссылка живёт не меньше суток, каким бы ни было время возврата. */
const BRIEFING_MIN_DAYS = 1;

/**
 * Срок жизни ссылки. Ссылка без срока — это публикация, а не «поделиться».
 * По умолчанию две недели; если известно время возврата — двое суток после
 * него (брифинг нужен, пока человек не вернулся, и ещё немного).
 */
export function briefingExpiry(returnBy: string | null, now: number = Date.now()): Date {
  const dflt = now + BRIEFING_DEFAULT_DAYS * DAY_MS;
  const max = now + BRIEFING_MAX_DAYS * DAY_MS;
  const ts = briefingInstant(returnBy);
  if (ts === null) return new Date(dflt);
  return new Date(Math.min(Math.max(ts + BRIEFING_AFTER_RETURN_DAYS * DAY_MS, now + BRIEFING_MIN_DAYS * DAY_MS), max));
}

export const RETURN_TIME_PAST_TEXT =
  'Время возврата уже прошло — проверьте дату и время в поле.';
export const RETURN_TIME_TOO_FAR_TEXT =
  `Ссылка живёт не дольше ${BRIEFING_MAX_DAYS} суток, и после возврата ей нужны ещё ${BRIEFING_AFTER_RETURN_DAYS}. `
  + `Время возврата позже чем через ${BRIEFING_MAX_DAYS - BRIEFING_AFTER_RETURN_DAYS} суток указать нельзя — создайте ссылку ближе к выходу.`;

/**
 * Почему с таким временем возврата ссылку создавать нельзя; null — можно
 * (времени нет вовсе — тоже можно: страница скажет «уточните у участника»).
 *
 * Время в прошлом: страница с первой секунды писала бы контакту «время
 * возврата прошло, звоните 112» — ложная тревога из опечатки в дате. Время
 * дальше предела: ссылка умерла бы раньше, чем человек вернётся, и контакт
 * в нужный день увидел бы «срок ссылки истёк» (находка читателя диффа, 02.12).
 * В обоих случаях человеку сказано почему, а ссылка не создаётся.
 */
export function returnTimeRefusal(returnBy: string | null, now: number = Date.now()): string | null {
  const ts = briefingInstant(returnBy);
  if (ts === null) return null;
  if (ts <= now) return RETURN_TIME_PAST_TEXT;
  if (ts > now + (BRIEFING_MAX_DAYS - BRIEFING_AFTER_RETURN_DAYS) * DAY_MS) return RETURN_TIME_TOO_FAR_TEXT;
  return null;
}

/** Насколько часы базы и приложения могли разойтись при создании ссылки. */
const LEGACY_CLOCK_SLACK_MS = 5 * 60_000;
const QUARTER_HOUR_MS = 15 * 60_000;

/**
 * Момент возврата у ссылки, созданной до 02.12; null — восстановить нечем.
 *
 * Прежний клиент слал время дважды: в снимок — цифрами без пояса, как их
 * ввели, а отдельным полем — моментом по поясу СВОЕГО устройства; из момента
 * сервер считал срок ссылки (двое суток после возврата). Снимок хранит
 * цифры, и читаются они как камчатские. Для телефона, который стоял не на
 * камчатском времени, это ошибка на разницу поясов: ссылка, созданная в
 * Москве на 18:00, показала бы возврат на девять часов раньше — и «время
 * возврата прошло, звоните 112» тоже.
 *
 * Настоящий момент у таких ссылок остался в сроке: срок минус двое суток.
 * Берётся он, только если сходится с цифрами снимка, прочитанными в
 * каком-нибудь поясе (разница — целое число четвертей часа от −12 до +14
 * часов), и срок не упёрся ни в пол (сутки от создания), ни в потолок, ни в
 * срок «по умолчанию». Не сходится — null: вызывающий читает цифры как
 * камчатские, как и раньше.
 *
 * Ссылки живут не дольше BRIEFING_MAX_DAYS: через месяц после выката старых
 * не останется, и функция станет не нужна.
 */
export function legacyReturnInstant(storedReturnBy: string, createdAt: number, expiresAt: number): number | null {
  if (!NO_ZONE.test(storedReturnBy) || !isRealDate(storedReturnBy.slice(0, 10))) return null;
  const digits = Date.parse(`${storedReturnBy}Z`);
  if (!Number.isFinite(digits) || !Number.isFinite(createdAt) || !Number.isFinite(expiresAt)) return null;
  const life = expiresAt - createdAt;
  const near = (days: number) => Math.abs(life - days * DAY_MS) <= LEGACY_CLOCK_SLACK_MS;
  if (near(BRIEFING_MIN_DAYS) || near(BRIEFING_DEFAULT_DAYS) || near(BRIEFING_MAX_DAYS)) return null;
  const ts = expiresAt - BRIEFING_AFTER_RETURN_DAYS * DAY_MS;
  const zone = digits - ts;
  if (zone % QUARTER_HOUR_MS !== 0 || zone < -12 * 3_600_000 || zone > 14 * 3_600_000) return null;
  return ts;
}

export interface BuildBriefingInput {
  routeTitle: string;
  routeVersion: number;
  routeGrade: string;
  waypointsCount: number;
  departureAt: string | null;
  returnBy: string | null;
  answers: PrepAnswers;
  packStates: PackAssetState[] | null;
  domains: PrepDomainSummary[];
  openActionTitles: string[];
  now?: number;
}

export function buildBriefingSnapshot(i: BuildBriefingInput): BriefingSnapshot {
  return {
    routeTitle: i.routeTitle,
    routeVersion: i.routeVersion,
    routeGrade: i.routeGrade,
    waypointsCount: i.waypointsCount,
    departureAt: i.departureAt,
    returnBy: i.returnBy,
    duration: i.answers.duration ?? null,
    party: i.answers.party ?? null,
    packReadiness: i.packStates ? fieldPackReadiness(i.packStates) : 'unknown',
    preparedDomains: i.domains.filter(d => d.prepared).length,
    totalDomains: i.domains.length,
    openActions: i.openActionTitles,
    takenAt: new Date(i.now ?? Date.now()).toISOString(),
  };
}

/**
 * Что назвать диспетчеру 112 — только то, что на странице есть. Дату выхода
 * экран подготовки пока не спрашивает, и совет «передайте дату выхода с этой
 * страницы» посылал человека за числом, которого на странице нет (находка
 * читателя диффа, 02.12).
 */
export function dispatcherFacts(facts: Pick<BriefingSnapshot, 'departureAt' | 'returnBy'>): string {
  const parts = ['название маршрута'];
  if (facts.departureAt) parts.push('дату выхода');
  if (briefingInstant(facts.returnBy) !== null) parts.push('время планового возврата');
  if (parts.length === 1) return parts[0]!;
  return `${parts.slice(0, -1).join(', ')} и ${parts[parts.length - 1]!}`;
}

/**
 * Что делать получателю, если время возврата прошло. Это не автоматика и
 * не тревога от платформы: мы не знаем, где человек, и не притворяемся,
 * что знаем. Это инструкция человеку у телефона.
 */
export function overdueGuidance(
  returnBy: string | null,
  now: number = Date.now(),
  departureAt: string | null = null,
): string | null {
  const ts = briefingInstant(returnBy);
  if (ts === null || now <= ts) return null;
  return 'Время возврата прошло. Свяжитесь с участником. Если связи нет — звоните 112 '
    + `и передайте ${dispatcherFacts({ departureAt, returnBy })} с этой страницы.`;
}

/**
 * Через сколько миллисекунд страница должна перечитать часы, чтобы подсказка
 * «время возврата прошло» загорелась на уже открытой вкладке. null — ждать
 * нечего: времени возврата нет или оно уже прошло.
 */
export function msUntilOverdue(returnBy: string | null, now: number = Date.now()): number | null {
  const ts = briefingInstant(returnBy);
  if (ts === null || now > ts) return null;
  // Таймер браузера держит не больше 2^31 мс; дальний срок перечитывается по частям.
  return Math.min(ts - now + 1000, 2_000_000_000);
}
