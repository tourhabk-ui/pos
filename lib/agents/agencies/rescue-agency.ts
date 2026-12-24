/**
 * RescueAgency — AI-спасатель и координатор безопасности.
 *
 * Мониторинг SOS-событий, погодных угроз и протоколов безопасности:
 *   rescue_sos_stats    — статистика SOS-сигналов и активных инцидентов
 *   rescue_weather_risk — риски для активных туров из-за погоды
 *   rescue_protocols    — протоколы экстренного реагирования (инструктаж)
 */

import { pool } from '@/lib/db-pool';
import { SOS_ACTIVE_SQL } from '@/lib/safety/sos-status';
import { callAIWithModel, isWaterfallErrorResponse } from '@/lib/ai/providers';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import type { AgentContext } from '../context-hub';
import type { ChatMessage } from '@/lib/ai/prompts';

export interface AgencyResult {
  response: string;
  data?: Record<string, unknown>;
}

interface SosEventRow {
  id: number;
  user_id: number | null;
  lat: number | null;
  lng: number | null;
  status: string;
  created_at: string;
  age_minutes: number;
  /** Сколько активных ВСЕГО — считается до LIMIT, поэтому усечение видно. */
  active_total: number;
}

/**
 * Сколько активных инцидентов показывать списком.
 *
 * Ограничение только на ПОКАЗ: счёт берётся до него (`COUNT(*) OVER ()`), и
 * если список усечён, это говорится вслух. Прежний код ограничивал ВЫБОРКУ,
 * а фильтр активных применял уже к ней — двадцать свежих закрытых сигналов
 * вытесняли старый активный, и сводка печатала «Активных нет».
 */
const ACTIVE_LIST_LIMIT = 50;

interface WeatherRiskRow {
  tour_id: number;
  tour_title: string;
  operator: string;
  booking_count: string;
  alert_message: string | null;
  alert_created_at: string | null;
  location: string | null;
}

export class RescueAgency {
  private briefing = '';
  private preferredModel: string | null = null;
  private tools: Record<string, (...args: unknown[]) => Promise<{ success: boolean; message: string; details?: Record<string, unknown> }>> = {};

  async run(intent: string, context: AgentContext): Promise<AgencyResult> {
    this.briefing = context.richBriefing ?? '';
    this.preferredModel = context.preferredModel ?? null;
    this.tools = context.tools ?? {};
    switch (intent) {
      case 'rescue_sos_stats':     return this.sosSummary();
      case 'rescue_weather_risk':  return this.weatherRisk();
      case 'rescue_protocols':     return this.protocols();
      default:                     return { response: 'RescueAgency: команда не поддерживается.' };
    }
  }

  /** Статистика SOS и активных инцидентов */
  private async sosSummary(): Promise<AgencyResult> {
    // Fetch active incidents from external toolkit (non-blocking)
    let incidentContext = '';
    if (this.tools.getActiveIncidents) {
      try {
        const result = await this.tools.getActiveIncidents();
        if (result.success && result.details) {
          incidentContext = `\nВнешние инциденты: ${result.message}`;
        }
      } catch { /* tool failure is non-blocking */ }
    }

    const [active, stats] = await Promise.all([
      // Активные — СВОИМ запросом: фильтр стоит до ограничения, а окна по
      // времени нет вовсе. Неразрешённый сигнал не перестаёт быть
      // неразрешённым на тридцать первый день; наоборот, чем он старше, тем
      // тревожнее, а прежний тридцатидневный отбор прятал такие насовсем.
      pool.query<SosEventRow>(`
        SELECT
          id,
          user_id,
          lat::float,
          lng::float,
          status,
          created_at::text,
          ROUND(EXTRACT(EPOCH FROM (NOW() - created_at)) / 60)::int AS age_minutes,
          COUNT(*) OVER ()::int AS active_total
        FROM sos_events
        WHERE ${SOS_ACTIVE_SQL}
        ORDER BY created_at DESC
        LIMIT $1
      `, [ACTIVE_LIST_LIMIT]),
      pool.query<{
        total_30d: string;
        active: string;
        resolved: string;
        /** NULL — мерить было нечего. Это НЕ ноль (§4.0). */
        avg_resolve_min: string | null;
        measured_on: string;
      }>(`
        SELECT
          COUNT(*)::text                                                        AS total_30d,
          COUNT(*) FILTER (WHERE ${SOS_ACTIVE_SQL})::text                        AS active,
          COUNT(*) FILTER (WHERE status = 'resolved')::text                    AS resolved,
          -- Среднее время реагирования считается, а не объявляется.
          --
          -- Здесь стояло '0'::text — литеральный ноль, который печатался
          -- строкой «Среднее время реагирования: 0 мин.» и читался как
          -- «реагируем мгновенно» (находка аудита 08.09). В контуре, где
          -- висят живые сигналы, это худший вид выдумки: обязательное число
          -- заполнено враньём (§4.0).
          --
          -- Считаем ТОЛЬКО по сигналам, которые человек действительно
          -- разрешил. Исход unknown_no_response — это «сутки никто не
          -- ответил, что с человеком, неизвестно»; включить его во «время
          -- реагирования» значило бы выдать молчание за ответ. Исход
          -- false_alarm реагирования не требовал.
          ROUND(
            AVG(EXTRACT(EPOCH FROM (outcome_at - created_at)) / 60)
              FILTER (WHERE outcome = 'resolved_by_human' AND outcome_at IS NOT NULL)
          )::text                                                               AS avg_resolve_min,
          COUNT(*) FILTER (WHERE outcome = 'resolved_by_human' AND outcome_at IS NOT NULL)::text
                                                                                AS measured_on
        FROM sos_events
        WHERE created_at >= NOW() - INTERVAL '30 days'
      `),
    ]);

    const s = stats.rows[0];
    const activeEvents = active.rows;
    // Счёт до LIMIT: список может быть усечён, число — никогда.
    const activeTotal = activeEvents[0]?.active_total ?? 0;
    // Активные старше тридцати дней в статистику окна не попадают вовсе —
    // именно они и пропадали раньше. Число называем отдельно.
    const activeOlderThanWindow = Math.max(0, activeTotal - Number(s.active ?? 0));

    const lines: string[] = [
      '<b>SOS-мониторинг (30 дней)</b>',
      '',
      `Всего сигналов: ${s.total_30d}`,
      `Активных: ${s.active}`,
      `Разрешено: ${s.resolved}`,
      // Не измерено — так и говорим. Ноль тут читался бы как «мгновенно».
      s.avg_resolve_min !== null
        ? `Среднее время реагирования: ${s.avg_resolve_min} мин. (по ${s.measured_on} разрешённым человеком)`
        : 'Среднее время реагирования: не измерено — за 30 дней ни один сигнал не был разрешён человеком.',
    ];

    if (activeTotal > 0) {
      lines.push('', `<b>АКТИВНЫЕ ИНЦИДЕНТЫ (${activeTotal}):</b>`);
      if (activeOlderThanWindow > 0) {
        lines.push(`Из них старше 30 дней: ${activeOlderThanWindow} — в статистику выше не вошли.`);
      }
      for (const e of activeEvents) {
        const location = e.lat && e.lng
          ? `[${e.lat.toFixed(4)}, ${e.lng.toFixed(4)}]`
          : 'координаты не получены';
        lines.push(`• SOS #${e.id} — ${location} | ${e.age_minutes} мин. назад | статус: ${e.status}`);
      }
      if (activeTotal > activeEvents.length) {
        lines.push(`Показаны первые ${activeEvents.length} из ${activeTotal}.`);
      }
      // Здесь стояла ветка `this.tools.sendSosAlert(...).catch(() => {})`.
      // Снята по аудиту 15.10 (P4-03): инструмент `sendSosAlert` не
      // регистрирует никто — `AgentContext.tools` не заполняет ни один
      // вызывающий, — то есть это была не отправка, а объявленный исход без
      // производителя (CLAUDE.md, правило 10.09), к тому же с глухим `catch`.
      // Тревогу о неразрешённых SOS ведёт Watchdog (SOS-таймаут >15 мин).
    } else {
      lines.push('', 'Активных SOS-инцидентов нет.');
    }

    if (incidentContext) {
      lines.push('', incidentContext);
    }

    return {
      response: lines.join('\n'),
      data: { stats: s, active_events: activeEvents, active_total: activeTotal },
    };
  }

  /** Анализ погодных рисков для активных туров */
  private async weatherRisk(): Promise<AgencyResult> {
    // Enrich with real weather forecast
    let weatherInfo = '';
    if (this.tools.fetchWeather) {
      try {
        const w = await this.tools.fetchWeather(53.0, 158.6, 3);
        if (w.success && w.details?.forecast) {
          weatherInfo = `\nПрогноз погоды Камчатка: ${JSON.stringify(w.details.forecast).slice(0, 500)}`;
        }
      } catch { /* non-critical */ }
    }

    const { rows } = await pool.query<WeatherRiskRow>(`
      SELECT
        ot.id                 AS tour_id,
        ot.title              AS tour_title,
        p.name                AS operator,
        (
          SELECT COUNT(*)::text FROM operator_bookings ob
          WHERE ob.operator_tour_id = ot.id
            AND ob.booking_status IN ('new','confirmed')
            AND ob.deleted_at IS NULL
        )                     AS booking_count,
        COALESCE(wa.alert_type, '') || CASE WHEN wa.severity IS NOT NULL THEN ' / ' || wa.severity ELSE '' END AS alert_message,
        wa.created_at::text   AS alert_created_at,
        wa.location_name           AS location
      FROM operator_tours ot
      JOIN partners p ON p.id = ot.operator_id
      LEFT JOIN weather_alerts wa ON wa.operator_tour_id = ot.id
        AND wa.created_at >= NOW() - INTERVAL '6 hours'
      WHERE ot.deleted_at IS NULL
        AND ot.is_active = true
        AND EXISTS (
          SELECT 1 FROM operator_bookings ob
          WHERE ob.operator_tour_id = ot.id
            AND ob.booking_status IN ('new','confirmed')
            AND ob.deleted_at IS NULL
        )
      ORDER BY wa.created_at DESC NULLS LAST, ot.id
      LIMIT 15
    `);

    const withAlerts    = rows.filter(r => r.alert_message !== null);
    const withoutAlerts = rows.filter(r => r.alert_message === null);

    const lines: string[] = [
      '<b>Погодные риски для активных туров</b>',
      '',
      `Туров с активными бронями: ${rows.length}`,
      `Погодные предупреждения: ${withAlerts.length}`,
    ];

    if (withAlerts.length > 0) {
      lines.push('', '<b>Туры с погодными алертами:</b>');
      for (const r of withAlerts) {
        const broni = r.booking_count;
        lines.push(`• [${r.tour_id}] ${r.tour_title} (${r.operator}) — ${broni} брон.`);
        lines.push(`  Алерт: ${r.alert_message}`);
      }
    }

    if (withoutAlerts.length > 0 && withAlerts.length === 0) {
      lines.push('', 'Активных погодных предупреждений нет.');
      lines.push(`${withoutAlerts.length} туров с бронями работают в штатном режиме.`);
    }

    const aiRisk = await this.callAI(
      `Оценка погодных рисков для туризма на Камчатке: ` +
      `${rows.length} туров с активными бронями, ${withAlerts.length} погодных предупреждений. ` +
      weatherInfo +
      `Дай краткий инструктаж для операторов (2-3 пункта) при получении погодного алерта.`
    );

    if (aiRisk) lines.push('', aiRisk);

    return { response: lines.join('\n'), data: { with_alerts: withAlerts, clear: withoutAlerts } };
  }

  /** Протоколы экстренного реагирования */
  private async protocols(): Promise<AgencyResult> {
    const lines: string[] = [
      '<b>Протоколы экстренного реагирования (Камчатка)</b>',
      '',
      '<b>1. SOS-сигнал от туриста</b>',
      '• Экстренный вызов: 112 (работает без баланса и SIM, переключает на МЧС)',
      '• Передать координаты GPS оператору тура',
      '• Активировать план эвакуации маршрута',
      '• Контроль через /hub/admin/safety каждые 15 мин.',
      '',
      '<b>2. Экстремальная погода</b>',
      '• Ветер > 25 м/с: прекратить все маршруты',
      '• Видимость < 200м: запрет вертолётных туров',
      '• Снежная буря: движение только по дорогам с сопровождением',
      '• Вулканическая активность: следить МЧС САКС https://sacura.emnk.ru',
      '',
      '<b>3. Медицинская помощь в поле</b>',
      '• Скорая помощь: 103 (или 112)',
      '• Ближайшие больницы: КГБУЗ ГБ №1 ПК, КГБУЗ КБ №2',
      '',
      '<b>4. Контакты экстренных служб</b>',
      '• Пожарные и спасатели (МЧС): 101',
      '• Полиция: 102',
      '• Скорая помощь: 103',
      '• Единый SOS: 112 (работает во всех сетях РФ, без баланса и SIM)',
      '',
      '<b>5. Протокол платформы</b>',
      '• SOS → /api/safety/sos (повтор того же человека — раз в 10 мин)',
      '• Уведомление TELEGRAM_CHAT_ID (admin) немедленно',
      '• Блокировка бронирований тура до снятия алерта',
    ];

    return { response: lines.join('\n'), data: { contacts: { sos: '112', mchs: '101' } } };
  }

  private async callAI(prompt: string): Promise<string | null> {
    try {
      const fullPrompt = this.briefing ? `${this.briefing}\n\n${prompt}` : prompt;
      const messages: ChatMessage[] = [{ role: 'user', content: fullPrompt }];
      const { text } = await callAIWithModel(messages, this.preferredModel);
      // Заглушка отказа — не разбор обстановки. Раньше она уходила прямо в
      // сводку строкой рядом с активными сигналами (аудит 08.09).
      if (!text || isWaterfallErrorResponse(text)) {
        console.error('[rescue-agency] разбор не получен: провайдеры молчат');
        return null;
      }
      return text;
    } catch (err) {
      logSwallowedFailure('rescue-agency', 'разбор обстановки', err);
      return null;
    }
  }
}
