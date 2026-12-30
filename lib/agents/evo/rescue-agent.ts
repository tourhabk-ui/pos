/**
 * Rescue Agent — проактивный мониторинг того, что НЕ покрывает Watchdog.
 *
 * Разведение дублей (EVO-3, июль 2026): SOS-таймауты и неподтверждённые
 * бронирования сторожит теперь ТОЛЬКО Watchdog (lib/agents/watchdog.ts) —
 * у него тот же порог, тот же Telegram, но частота 30 мин против 6-часовой
 * evo-оркестрации, и он ещё пишет оператору напрямую. Держать те же проверки
 * в двух агентах = двойные алерты владельцу об одном событии. Rescue оставляет
 * за собой то, чего у Watchdog нет:
 *   1. Погодные угрозы для ближайших туров (Open-Meteo по зоне бронирования).
 *      С 10.09 рядом с детерминированным прогнозом считается согласие
 *      ансамбля WeatherNext 2 (#1787): тревога называет уверенность, а
 *      расхождение — когда один прогон спокоен, а половина членов ансамбля
 *      видит опасность — стало отдельной тревогой. Прежде такой день был
 *      неотличим от безоблачного.
 *   2. Операторы без бронирований >7 дней (сигнал оттока, severity info)
 *   3. Опасность по зонам — оценки крона danger-analysis (с 22.08.2026)
 *   4. Официальные предупреждения на день брони (с 25.09): паводок, запрет
 *      сплава, ОЯ из ленты external_alerts в зоне маршрута тура. Повод —
 *      сводка Минтура 25.09 «сплавы по рекам зоны предупреждения исключить»:
 *      Rescue смотрел только модель погоды и такой запрет не видел.
 *
 * SOS и брони >24ч → Watchdog. Не возвращать их сюда — расширять того сторожа.
 *
 * Про третий пункт. Крон `danger-analysis` считал риск по четырём зонам и
 * складывал в `danger_assessments`; читателей у таблицы не было ни одного —
 * обе функции чтения (`getZoneAssessment`, `getFullDangerSummary`) стояли
 * написанными и никем не звались, а вторая прямо подписана «для AI Спасателя».
 * Крон работал, платил за модель и говорил в пустоту.
 */

import { pool } from '@/lib/db-pool';
import { KAMCHATKA_TODAY_SQL } from '@/lib/dates/kamchatka-today-sql';
import { fetchForecastDays } from '@/lib/planner/intelligence';
import {
  ZONES, ZONE_NAMES, getZoneAssessment, getFullDangerSummary,
} from '@/lib/agents/agencies/danger-analyst-agency';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import {
  fetchEnsembleOutlook, ensembleDayFor, describeEnsembleDay, hazardBreakdown, isoDate,
} from '@/lib/weather/ensemble';
import {
  judgeForecastDay, matchOfficialAlerts, isWaterTour,
  type UpcomingBooking, type OfficialAlert,
} from '@/lib/agents/evo/rescue-judge';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { publicPartnerSql } from '@/lib/partners/test-profile';

export interface RescueAlert {
  type: 'weather_threat' | 'official_warning' | 'operator_no_response' | 'zone_danger' | 'check_failed';
  severity: 'critical' | 'warning' | 'info';
  title: string;
  body: string;
  action: string;
}

export interface RescueScanResult {
  alerts: RescueAlert[];
  /**
   * Проверки, которые НЕ отработали. Третий исход скана (§4.0).
   *
   * Находка аудита 08.09: обе проверки — погодные угрозы и отток операторов —
   * глушили исключение пустым `catch` и возвращали пустой список тревог.
   * Наверху это неотличимо от «угроз нет»: оркестратор видел стадию
   * выполненной (`Promise.allSettled` → fulfilled), потому что отказ до него
   * не доходил. Скан, у которого упали две проверки из трёх, отчитывался как
   * чистый.
   */
  failed_checks: string[];
  /** Сколько проверок скан запускал (05.11, мера для журнала прогонов). */
  checks_total: number;
  scan_duration_ms: number;
}

/** Результат одной проверки: тревоги ИЛИ честное «не смог». */
export interface CheckResult {
  alerts: RescueAlert[];
  failure: string | null;
}

// Координаты основных зон для проверки погоды
const ZONE_COORDS: Record<string, [number, number]> = {
  petropavlovsk: [53.01, 158.65],
  paratunka:     [52.75, 158.20],
  nalychevo:     [53.15, 158.40],
  mutnovsky:     [52.60, 158.20],
  kurilskoe:     [51.45, 156.90],
  klyuchevskoy:  [56.05, 160.65],
};

// Коды опасной погоды и их названия переехали 10.09 в lib/weather/wmo-hazard:
// тот же список читает вероятностный прогноз (lib/weather/ensemble), а список
// в двух файлах — два списка, и они расходятся (§12).

/**
 * Доля членов ансамбля, при которой стоит сказать оператору о расхождении
 * прогнозов. Половина — намеренно высоко: тревога, которая приходит на
 * каждое «трое из шестидесяти трёх», перестаёт читаться.
 */
const DIVERGENCE_SHARE = 0.5;

/**
 * Главный скан спасателя.
 */
export async function runRescueScan(): Promise<RescueScanResult> {
  const start = Date.now();
  const alerts: RescueAlert[] = [];
  const failed_checks: string[] = [];
  let checks_total = 0;

  const take = (name: string, r: CheckResult): void => {
    checks_total += 1;
    alerts.push(...r.alerts);
    if (r.failure !== null) failed_checks.push(`${name}: ${r.failure}`);
  };

  // Погодные угрозы для ближайших туров (уникально для Rescue).
  take('погодные угрозы', await checkWeatherThreats());

  // Официальные предупреждения на день брони — паводок, запрет сплава, ОЯ.
  take('официальные предупреждения', await checkOfficialAlerts());

  // Операторы без бронирований >7 дней — сигнал оттока (severity info).
  // NB: это НЕ то же, что Watchdog.checkOperatorNoResponse (там оператор
  // игнорирует конкретную бронь >48ч) — здесь про тишину/отток.
  take('отток операторов', await checkOperatorResponse());

  // Опасность по зонам — то, ради чего крон danger-analysis считает.
  // Через take(), как остальные: до 05.11 отказ чтения оценки уходил только в
  // лог, и крон отвечал «угроз нет», не прочитав ни одной зоны.
  take('опасность по зонам', await checkZoneDanger());

  // Отказ проверки виден там же, где были бы её тревоги: иначе «не смотрели»
  // сольётся с «угроз нет» ровно в том месте, где это решает человек.
  for (const failure of failed_checks) {
    alerts.push({
      type: 'check_failed',
      severity: 'warning',
      title: 'Проверка не отработала',
      body: failure,
      action: 'Обстановку по этой линии сейчас никто не оценивал — не читать тишину как «спокойно».',
    });
  }

  // SOS и брони >24ч сюда НЕ возвращать — их сторожит Watchdog (см. заголовок).
  if (alerts.some(a => a.severity === 'critical')) {
    void sendCriticalAlerts(alerts.filter(a => a.severity === 'critical'));
  }

  return { alerts, failed_checks, checks_total, scan_duration_ms: Date.now() - start };
}

// ── Weather Threat Check ──────────────────────────────────────────────────

/** Окно Rescue: сегодня и три дня вперёд. Прогноз берётся с запасом на сутки. */
const LOOKAHEAD_DAYS = 3;
const FORECAST_DAYS = LOOKAHEAD_DAYS + 2;

type BookingRow = UpcomingBooking & { location_name: string | null; operator_name: string };

/** Ближайшие живые брони с тем, что нужно обеим проверкам: место, род тура, зона. */
async function loadUpcomingBookings(): Promise<BookingRow[]> {
  const { rows } = await pool.query<BookingRow>(`
    SELECT ob.id, ot.title AS tour_title, ob.booking_date,
           ob.participants, ot.location_name,
           ot.activity_type, ot.location_type, kr.zone,
           COALESCE(p.name, 'Оператор') AS operator_name
    FROM operator_bookings ob
    JOIN operator_tours ot ON ot.id = ob.operator_tour_id
    LEFT JOIN partners p ON p.id = ot.operator_id
    LEFT JOIN kamchatka_routes kr ON kr.id = ot.route_id
    WHERE ob.booking_status IN ('new', 'confirmed')
      AND ob.booking_date >= ${KAMCHATKA_TODAY_SQL}
      AND ob.booking_date <= ${KAMCHATKA_TODAY_SQL} + make_interval(days => $1)
      AND ob.deleted_at IS NULL
    ORDER BY ob.booking_date ASC
    LIMIT 20
  `, [LOOKAHEAD_DAYS]);
  return rows;
}

async function checkWeatherThreats(): Promise<CheckResult> {
  const alerts: RescueAlert[] = [];
  const unassessed: string[] = [];

  try {
    const bookings = await loadUpcomingBookings();

    for (const booking of bookings) {
      const location = booking.location_name ?? '';
      const coords = findClosestZone(location);
      if (!coords) {
        // Место не опознано — погоду этой брони НИКТО не смотрел. Раньше
        // сюда подставлялся Петропавловск, и непроверенное выглядело
        // проверенным.
        unassessed.push(`бронь #${booking.id} (${location || 'место не указано'})`);
        continue;
      }

      // День ищется по ДАТЕ, а не по номеру в массиве: номер считался от
      // «сейчас» в поясе сервера и на стыке суток мог указать на соседний
      // день, а бронь на третий день вперёд просто выпадала за край.
      const date = isoDate(booking.booking_date);
      if (!date) {
        unassessed.push(`бронь #${booking.id}: дата не прочиталась`);
        continue;
      }
      const verdict = judgeForecastDay(await fetchForecastDays(coords[0], coords[1], FORECAST_DAYS), date);
      if (verdict.kind === 'unknown') {
        unassessed.push(`бронь #${booking.id}: ${verdict.reason}`);
        continue;
      }

      // Вероятностный прогноз того же дня: ансамбль WeatherNext 2 (#1787).
      // Он не заменяет детерминированный, а называет уверенность — и умеет
      // сказать «не знаю» там, где один прогон говорит «дождя нет».
      // Кэш внутри модуля: двадцать броней одной зоны — один запрос.
      const outlook = await fetchEnsembleOutlook(coords[0], coords[1], FORECAST_DAYS);
      const ensembleDay = ensembleDayFor(outlook, date);
      const confidence = describeEnsembleDay(ensembleDay);
      const who = `${booking.tour_title} — бронь #${booking.id} (${booking.participants} чел.)`;

      if (verdict.kind === 'hazard') {
        const what = verdict.labels.join(', ');
        alerts.push({
          type: 'weather_threat',
          severity: 'warning',
          title: `Погода: ${what} на ${formatDate(date)}`,
          // Имя туриста в алерт не идёт: алерт уходит в Telegram, а находят
          // бронь по номеру. Оператору его достаточно, чтобы открыть карточку.
          body: who,
          action: `Предложить альтернативу или перенести. ${confidence}.`,
        });
        continue;
      }

      if (verdict.kind === 'fog') {
        // Туман — не отмена, а вопрос видимости: на склоне и на воде он
        // решает, на прогулке по городу — нет. Поэтому info, а не warning.
        alerts.push({
          type: 'weather_threat',
          severity: 'info',
          title: `Погода: туман на ${formatDate(date)}`,
          body: who,
          action: 'Проверить с оператором видимость на маршруте и план на случай, если туман не уйдёт.',
        });
        continue;
      }

      // Расхождение: основной прогон спокоен, а половина ансамбля и больше
      // видит опасность. Раньше такой день был неотличим от безоблачного —
      // угроза с вероятностью 0.6 доходила как «угроз нет».
      if (ensembleDay && ensembleDay.share !== null
          && ensembleDay.share >= DIVERGENCE_SHARE) {
        const kinds = hazardBreakdown(ensembleDay);
        alerts.push({
          type: 'weather_threat',
          severity: 'warning',
          title: `Погода: прогнозы расходятся на ${formatDate(date)}`,
          body: who,
          action: `Основной прогноз спокоен (${verdict.description}), но ${confidence}`
            + `${kinds.length ? `. Виды угроз: ${kinds.join('; ')}` : ''}`
            + '. Проверить план и запасной вариант с оператором.',
        });
      }
    }
  } catch (err) {
    logSwallowedFailure('rescue', 'погодные угрозы ближайшим турам', err);
    return { alerts, failure: err instanceof Error ? err.message : String(err) };
  }

  if (unassessed.length > 0) {
    // Не провал проверки, но и не «угроз нет»: по этим броням погоду не
    // смотрели вовсе, и молчать об этом нельзя.
    alerts.push({
      type: 'check_failed',
      severity: 'info',
      title: `Погода не проверена: ${unassessed.length} брон.`,
      body: unassessed.slice(0, 5).join('; '),
      action: 'Прогноза по этим броням нет — тишина здесь не значит «безопасно».',
    });
  }

  return { alerts, failure: null };
}

// ── Official Alerts Check ─────────────────────────────────────────────────

/**
 * Официальные предупреждения на день брони.
 *
 * Уровень в Telegram: из Rescue туда уходит только critical. Critical — ОЯ
 * (severity 3) или паводок severity 2+ на туре по воде: это ровно «сплавы
 * исключить», и бронь на завтра требует действия, а не записи в журнале.
 * Прочее — warning в журнале прогона, как у погодных угроз.
 */
async function checkOfficialAlerts(): Promise<CheckResult> {
  const alerts: RescueAlert[] = [];
  try {
    const bookings = await loadUpcomingBookings();
    if (bookings.length === 0) return { alerts, failure: null };

    const { rows: official } = await pool.query<OfficialAlert>(`
      SELECT id, alert_type, severity, title, description, affected_zones,
             expires_at, source_url
      FROM external_alerts
      WHERE expires_at > ${UTC_WALL_NOW_SQL}
        AND (severity >= 2 OR alert_type = 'flood')
      ORDER BY severity DESC, created_at DESC
      LIMIT 200
    `);

    const { matches, unassessed } = matchOfficialAlerts(bookings, official);
    for (const { booking, alert, unplaced } of matches) {
      const water = isWaterTour(booking.activity_type, booking.location_type);
      const waterFlood = water && alert.alert_type === 'flood';
      const critical = alert.severity >= 3 || (waterFlood && alert.severity >= 2);
      const date = isoDate(booking.booking_date) ?? String(booking.booking_date);
      const text = (alert.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
      alerts.push({
        type: 'official_warning',
        severity: critical ? 'critical' : 'warning',
        title: `Официальное предупреждение на ${formatDate(date)}: ${alert.title}`.slice(0, 200),
        body: `${booking.tour_title} — бронь #${booking.id} (${booking.participants} чел.)`
          + (text ? `. ${text}` : ''),
        action: (unplaced
          ? 'Место предупреждения не установлено — сверить, та ли это река, что у тура. '
          : '')
          + (waterFlood
            ? 'Выход на воду в зоне паводка — перенести или заменить, связаться с оператором.'
            : 'Сверить с оператором, проводится ли тур, и запасной вариант.')
          + (alert.source_url ? ` Источник: ${alert.source_url}` : ''),
      });
    }

    if (unassessed.length > 0) {
      alerts.push({
        type: 'check_failed',
        severity: 'info',
        title: `Официальные предупреждения не сверены: ${unassessed.length} брон.`,
        body: unassessed.slice(0, 5).join('; '),
        action: 'Зона тура неизвестна — действующие предупреждения по зонам к этим броням не приложить. Привязать тур к маршруту.',
      });
    }
  } catch (err) {
    logSwallowedFailure('rescue', 'официальные предупреждения на день брони', err);
    return { alerts, failure: err instanceof Error ? err.message : String(err) };
  }
  return { alerts, failure: null };
}

// ── Operator Response Check ───────────────────────────────────────────────

async function checkOperatorResponse(): Promise<CheckResult> {
  const alerts: RescueAlert[] = [];

  try {
    const { rows } = await pool.query<{
      name: string; last_booking_at: Date | null; days_since: number;
    }>(`
      SELECT p.name,
             MAX(ob.created_at) AS last_booking_at,
             EXTRACT(EPOCH FROM (NOW() - MAX(ob.created_at))) / 86400 AS days_since
      FROM partners p
      LEFT JOIN operator_bookings ob ON ob.operator_tour_id IN (
        SELECT id FROM operator_tours WHERE operator_id = p.id
      )
      WHERE ${publicPartnerSql('p')}
      GROUP BY p.id, p.name
      HAVING MAX(ob.created_at) IS NOT NULL
      ORDER BY days_since DESC
    `);

    for (const op of rows) {
      const days = Math.round(op.days_since);
      if (days > 7) {
        alerts.push({
          type: 'operator_no_response',
          severity: 'info',
          title: `Отток: ${op.name} — ${days} дней без бронирований`,
          body: `Последнее бронирование: ${op.last_booking_at ? formatDate(String(op.last_booking_at)) : 'неизвестно'}`,
          action: 'Проверить — оператор ушёл или просто тишина.',
        });
      }
    }
  } catch (err) {
    // Прежний комментарий здесь гласил «таблица может не существовать» —
    // это была ДОГАДКА о причине, записанная вместо самой причины. Теперь
    // причина попадает в лог и наверх, и гадать не нужно.
    logSwallowedFailure('rescue', 'отток операторов', err);
    return { alerts, failure: err instanceof Error ? err.message : String(err) };
  }

  return { alerts, failure: null };
}

// ── Helpers ───────────────────────────────────────────────────────────────

// ── Опасность по зонам ────────────────────────────────────────────────────

/**
 * Зоны, где оценка риска высокая или критическая.
 *
 * Оценки считает крон `danger-analysis`; здесь они впервые доходят до
 * человека. Молчание при отсутствии оценки — не «спокойно»: если зона не
 * оценивалась ни разу, тревожить по этому поводу спасателя нечем, но и
 * выдавать пустоту за безопасность нельзя — поэтому отсутствие пишется в лог,
 * а не глотается.
 */
export async function checkZoneDanger(): Promise<CheckResult> {
  const alerts: RescueAlert[] = [];
  const unassessed: string[] = [];
  const unread: string[] = [];

  for (const zone of ZONES) {
    let risk;
    try {
      risk = await getZoneAssessment(zone);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.error('[rescue] оценка зоны не прочиталась:', zone, reason);
      unread.push(`${ZONE_NAMES[zone]} (${reason.slice(0, 120)})`);
      continue;
    }
    if (risk === null) { unassessed.push(zone); continue; }
    if (risk.risk_level !== 'critical' && risk.risk_level !== 'high') continue;

    const threats = risk.threat_types.length > 0 ? risk.threat_types.join(', ') : 'угрозы не перечислены';
    alerts.push({
      type: 'zone_danger',
      severity: risk.risk_level === 'critical' ? 'critical' : 'warning',
      title: `Опасность: ${ZONE_NAMES[zone]}`,
      body:
        `Уровень ${risk.risk_level}, оценка ${risk.risk_score}. ${threats}. ` +
        `Туристов в зоне риска: ${risk.tourists_at_risk}, активных туров: ${risk.active_tours_count}.`,
      action: 'Проверить туры в зоне и связаться с операторами',
    });
  }

  if (unassessed.length > 0) {
    console.error('[rescue] зоны без оценки опасности:', unassessed.join(', '));
  }
  return {
    alerts,
    failure: unread.length > 0 ? `оценка не прочиталась: ${unread.join('; ')}` : null,
  };
}

async function sendCriticalAlerts(alerts: RescueAlert[]): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;

  const text = alerts.map(a =>
    `<b>${a.title}</b>\n${a.body}\n<i>${a.action}</i>`
  ).join('\n\n');

  // К критическому сообщению — картина по всем зонам, а не только по той,
  // что подала голос: отвечающему нужно видеть, куда уводить людей.
  let summary = '';
  if (alerts.some(a => a.type === 'zone_danger')) {
    try {
      summary = `\n\n<b>Обстановка по зонам</b>\n${await getFullDangerSummary()}`;
    } catch (err) {
      console.error('[rescue] сводка по зонам не собралась:', err instanceof Error ? err.message : err);
      summary = '\n\n<i>Сводку по зонам собрать не удалось.</i>';
    }
  }

  try {
    await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: text + summary, parse_mode: 'HTML' }),
    });
  } catch (err) {
    // Критическое сообщение не ушло — это не «тишина», а недоставка.
    logSwallowedFailure('rescue', 'отправка критических тревог в Telegram', err);
  }
}

/**
 * Зона брони по названию места — или НИЧЕГО.
 *
 * Вторая половина находки аудита 08.09 про подмену погодой Петропавловска.
 * Здесь стояло «по умолчанию — Петропавловск», и пустое или незнакомое
 * название молча проверялось по координатам города. Для брони под
 * Ключевским это погода за пятьсот шестьдесят километров и в другом
 * климате — а ответ «угроз не выявлено» выглядел так же уверенно, как
 * настоящий.
 *
 * Тип возврата УЖЕ допускал `null`, и вызывающий его обрабатывал: третий
 * исход был проложен, просто им никто не пользовался. Теперь пользуется.
 * Неузнанные брони не пропадают в тишину — их считают и называют числом.
 */
function findClosestZone(locationName: string): [number, number] | null {
  const lower = locationName.toLowerCase();
  if (lower.includes('петропавл') || lower.includes('petropavl')) return ZONE_COORDS.petropavlovsk;
  if (lower.includes('паратун') || lower.includes('paratun')) return ZONE_COORDS.paratunka;
  if (lower.includes('налыч') || lower.includes('nalych')) return ZONE_COORDS.nalychevo;
  if (lower.includes('мутн') || lower.includes('mutn')) return ZONE_COORDS.mutnovsky;
  if (lower.includes('курил') || lower.includes('kuril')) return ZONE_COORDS.kurilskoe;
  if (lower.includes('ключ') || lower.includes('klyuch')) return ZONE_COORDS.klyuchevskoy;
  return null;
}

function formatDate(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  } catch {
    return dateStr;
  }
}
