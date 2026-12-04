/**
 * Danger Analyst Agency — AI Аналитик Опасностей Камчатки
 *
 * Архитектурная роль: "сейсмолог + метеоролог + тактик"
 * — принимает сырые данные (сейсмика, вулканы, погода, туристы)
 * — выдаёт структурированную оценку риска по зонам
 * — AI Спасатель ЧИТАЕТ эту оценку перед принятием решений
 *
 * Зоны Камчатки:
 *   avachinsky — Авачинско-Петропавловский кластер
 *   northern   — Северная Камчатка (Шивелуч, Ключевская группа)
 *   eastern    — Восточная Камчатка (Карымский, Кроноцкий)
 *   western    — Западная Камчатка (берег Охотского моря и Быстринский округ)
 */

import { query } from '@/lib/database';
import { callAIWithModel, isWaterfallErrorResponse } from '@/lib/ai/providers';
import type { ChatMessage } from '@/lib/ai/prompts';
import { getModelForAgent } from '@/lib/ai/agent-models';
import { sendPushBroadcast } from '@/lib/notifications/web-push';
import { standDownCopy } from '@/lib/services/safety/push-copy';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import { computeLiveness, type LivenessStatus } from '@/lib/agents/cron-liveness';
import { lastIngestAt, INGEST_AGENT_ID } from '@/lib/safety/ingest-run';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { kmToNearestTouristArea } from '@/lib/services/safety/seismic-zones';
import { shakingIntensity } from '@/lib/services/safety/shaking';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { actionLabel, ROUTE_CONTROL_ACTION } from '@/lib/safety/action-label';

// ── Константы ─────────────────────────────────────────────────────────────

export const ZONES = ['avachinsky', 'northern', 'eastern', 'western'] as const;
export type Zone = typeof ZONES[number];

export const ZONE_NAMES: Record<Zone, string> = {
  avachinsky: 'Авачинско-Петропавловский район',
  northern:   'Северная Камчатка',
  // Те же имена, что у ленты /safety (lib/safety/zone-names.ts, 16.10).
  eastern:    'Восточная Камчатка',
  western:    'Западная Камчатка',
};

// Вулканы зоны
const ZONE_VOLCANOES: Record<Zone, string[]> = {
  avachinsky: ['Авачинский', 'Корякский', 'Мутновский', 'Горелый', 'Вилючинский'],
  northern:   ['Шивелуч', 'Ключевской', 'Безымянный', 'Толбачик', 'Камень'],
  eastern:    ['Карымский', 'Кроноцкий', 'Узон', 'Малый Семячик', 'Жупановский'],
  western:    ['Ичинский'],
};

// Риск-порог для оповещения (0-100)
const RISK_THRESHOLDS = {
  low:      [0,  30],
  moderate: [30, 55],
  high:     [55, 75],
  critical: [75, 100],
} as const;

// ── Контекст для аналитика ────────────────────────────────────────────────

export interface SeismicInput {
  title: string;
  description: string;
  magnitude?: number;
  /** До ближайшего туристического района, км; null — координат у события нет. */
  distance_km: number | null;
  /** Глубина очага, км; null — источник глубину не назвал. */
  depth_km?: number | null;
  published_at: string;
  severity: number;
}

interface ZoneRawData {
  zone: Zone;
  seismic_events: SeismicInput[];
  volcanic_alerts: Array<{
    title: string;
    description: string;
    ash_height?: number;
    published_at: string;
    severity: number;
  }>;
  tourists_in_zone: number;
  active_tours: number;
  high_risk_routes: number;
}

export interface ZoneAssessment {
  zone: Zone;
  risk_score: number;
  risk_level: 'low' | 'moderate' | 'high' | 'critical';
  threat_types: string[];
  tourists_at_risk: number;
  active_tours_count: number;
  confidence: number;
  similar_event: string | null;
  recommended_action: string;
  analysis_text: string;
  max_magnitude: number | null;
  max_ash_height_m: number | null;
  seismic_events_count: number;
  volcanic_alerts_count: number;
}

// ── Загрузка данных по зоне ───────────────────────────────────────────────

async function loadZoneData(zone: Zone): Promise<ZoneRawData> {
  const [alertsRes, touristsRes] = await Promise.all([
    // Активные алерты по зоне (последние 48ч)
    query<{
      alert_type: string; title: string; description: string;
      severity: number; created_at: string; source_url: string;
      magnitude: number | null; lat: number | null; lng: number | null;
    }>(
      `SELECT alert_type, title, description, severity, created_at, COALESCE(source_url, '') as source_url,
              magnitude::float8 AS magnitude, lat::float8 AS lat, lng::float8 AS lng
       FROM external_alerts
       WHERE $1 = ANY(affected_zones)
         AND expires_at > ${UTC_WALL_NOW_SQL}
         AND created_at > ${UTC_WALL_NOW_SQL} - INTERVAL '48 hours'
       ORDER BY severity DESC, created_at DESC
       LIMIT 20`,
      [zone]
    ),
    // Туристы и туры в зоне
    query<{ tourists: string; tours: string; high_risk: string }>(
      `SELECT
         COALESCE(SUM(lrs.tourists_today), 0)::text AS tourists,
         COUNT(DISTINCT lrs.agent_route_id)::text AS tours,
         COUNT(CASE WHEN lrs.recommender_status IN ('red','yellow') THEN 1 END)::text AS high_risk
       FROM location_real_time_status lrs
       JOIN agent_route_knowledge ark ON ark.id = lrs.agent_route_id
       WHERE ark.zone = $1`,
      [zone]
    ),
  ]);

  const alerts = alertsRes.rows;
  const seismic = alerts.filter(a =>
    ['earthquake', 'seismic_bulletin'].includes(a.alert_type)
  ).map(a => ({
    title: a.title,
    description: a.description.slice(0, 300),
    magnitude: a.magnitude ?? extractMagnitude(a.title),
    depth_km: extractDepthKm(`${a.title} ${a.description}`),
    distance_km: a.lat !== null && a.lng !== null ? kmToNearestTouristArea(a.lat, a.lng) : null,
    published_at: a.created_at,
    severity: a.severity,
  }));

  const volcanic = alerts.filter(a =>
    ['volcanic_eruption', 'ash_cloud'].includes(a.alert_type)
  ).map(a => ({
    title: a.title,
    description: a.description.slice(0, 300),
    ash_height: extractAshHeight(a.title),
    published_at: a.created_at,
    severity: a.severity,
  }));

  const tourist_row = touristsRes.rows[0];

  return {
    zone,
    seismic_events: seismic,
    volcanic_alerts: volcanic,
    tourists_in_zone: parseInt(tourist_row?.tourists ?? '0'),
    active_tours: parseInt(tourist_row?.tours ?? '0'),
    high_risk_routes: parseInt(tourist_row?.high_risk ?? '0'),
  };
}

const ELEVATED: ReadonlyArray<ZoneAssessment['risk_level']> = ['high', 'critical'];

/**
 * true — ровно на границе high/critical → ниже. Чистая функция: судьба
 * прогона, отправлять ли stand-down push, не зависит ни от чего, кроме двух
 * соседних значений risk_level (issue #1420).
 */
export function isStandDownTransition(
  previous: ZoneAssessment['risk_level'] | null,
  current: ZoneAssessment['risk_level'],
): boolean {
  if (previous === null) return false;
  return ELEVATED.includes(previous) && !ELEVATED.includes(current);
}

/**
 * Можно ли по ПУСТОЙ выборке событий говорить «спокойно».
 *
 * Находка аудита 08.09: пустая выборка трактовалась как спокойная обстановка
 * и могла вызвать отбой тревоги (`stand-down push`) при прежнем high или
 * critical — даже если событий нет оттого, что приём тревог мёртв. Проверки
 * работоспособности источника на этом пути не было ни одной.
 *
 * Асимметрия здесь резкая, и она решает вид правила. Не отправить отбой —
 * оставить человека с устаревшим «уходите»: неприятно. Отправить ложный
 * отбой — сказать «можно возвращаться» тому, кто стоит под вулканом. Поэтому
 * пустоте верим ТОЛЬКО при живом источнике; `late`, `dead`, `never` и
 * `unknown` права говорить «спокойно» не дают.
 *
 * Если события ЕСТЬ — данные настоящие, и свежесть приёма к ним отношения не
 * имеет: судим как обычно.
 *
 * Живость берётся у `cron-liveness` — своего механизма здесь нет и заводить
 * его нельзя (§12: правило, написанное дважды, разойдётся).
 */
export function calmIsTrustworthy(status: LivenessStatus, hasEvents: boolean): boolean {
  if (hasEvents) return true;
  return status === 'alive';
}

/**
 * risk_level зоны из ПРЕДЫДУЩЕГО прогона (до вставки текущей оценки). `null`
 * — оценок ещё не было, это не «спокойно», переход посчитать не из чего.
 */
async function getPreviousRiskLevel(zone: Zone): Promise<ZoneAssessment['risk_level'] | null> {
  const result = await query<{ risk_level: ZoneAssessment['risk_level'] }>(
    `SELECT risk_level FROM danger_assessments WHERE zone = $1 ORDER BY assessed_at DESC LIMIT 1`,
    [zone],
  );
  return result.rows[0]?.risk_level ?? null;
}

function extractMagnitude(title: string): number | undefined {
  const m = title.match(/ML?\s*[=]?\s*(\d+\.?\d*)/);
  return m ? parseFloat(m[1]) : undefined;
}

/**
 * Глубина очага из текста сводки («глубина 127,8 км»), если она там названа.
 * С 1517 (28.11, #3904) у external_alerts есть колонка depth_km, и окраска
 * мест берёт глубину из неё; здесь глубина по-прежнему читается из текста —
 * для расчёта риска зоны.
 */
export function extractDepthKm(text: string): number | null {
  const m = text.match(/глубин\w*[^0-9]{0,10}(\d+[.,]?\d*)\s*км/i);
  return m ? parseFloat(m[1].replace(',', '.')) : null;
}

/**
 * Высота пепла из заголовка — только в пепловом контексте.
 *
 * 18.10.2026 прежний вариант брал ПЕРВОЕ «N км» в заголовке, и сводка
 * минтуризма «Вулкан Шивелуч: не ближе 10 км к вершине» читалась как пепел
 * на 10 км (+50 баллов). Расстояние до вулкана — не высота пепла: без слов
 * про пепел/выброс высоты в заголовке нет.
 */
export function extractAshHeight(title: string): number | undefined {
  const kw = title.match(/пеп|выброс/i);
  if (!kw || kw.index === undefined) return undefined;
  const rest = title.slice(kw.index);
  // «не ближе / не приближаться» после слова про пепел — это дистанция
  // запрета, а не высота: такой заголовок высоты не называет.
  const km = rest.match(/(\d+[.,]?\d*)\s*км/);
  if (km && !/не\s+(?:ближе|приближаться)/i.test(rest.slice(0, km.index))) {
    return Math.round(parseFloat(km[1].replace(',', '.')) * 1000);
  }
  if (km) return undefined;
  const m = rest.match(/(\d[\d\s]*)\s*м(?![а-яa-z])/i);
  return m ? parseInt(m[1].replace(/\s/g, ''), 10) : undefined;
}

// ── Быстрый расчёт риска (до AI) ─────────────────────────────────────────

//
// Сейсмика (вопрос владельца 02.10: «как считает 100, из чего это
// складывается?»). Прежде каждый толчок за 48 часов ДОБАВЛЯЛ баллы по одной
// магнитуде: M6 — 25, M5 — 15, M4 — 8. Рой афтершоков в океане за 170-200 км
// от Петропавловска (ML 6.2 и семнадцать толчков слабее) набрал 189, обрезался
// до 100, и Авачинская зона встала «Критической» с командой «Немедленная
// эвакуация» — при зелёном KVERT и фоновой сейсмичности по КФ ЕГС. Два
// дефекта: расстояние не учитывалось вовсе, а сила роя росла с числом толчков,
// хотя тряски от двенадцати слабых не больше, чем от самого сильного из них.
//
// Теперь зона судится по САМОМУ СИЛЬНОМУ сотрясению там, где туристы, а рой
// добавляет не больше SWARM_BONUS_MAX сверху. Землетрясение само по себе не
// поднимает зону выше «высокой» (SEISMIC_MAX): немедленную эвакуацию объявляют
// извержение или официальная тревога, а не расчётная тряска.

export const SEISMIC_MAX = 70;
/** Порог «критической» зоны — она же команда «немедленная эвакуация». */
const CRITICAL_FROM = 75;
const SWARM_BONUS_PER_EVENT = 1;
const SWARM_BONUS_MAX = 5;

// Балл сотрясения — общий с привязкой землетрясений к местам
// (lib/services/safety/shaking.ts): второй копии формулы быть не должно (§12).
export { shakingIntensity };

/** Баллы риска за одно событие. */
export function seismicEventPoints(magnitude: number | undefined, km: number | null, depth_km?: number | null): number {
  const mag = magnitude ?? 0;
  if (km === null) {
    // Координат нет — расстояние неизвестно. Прежняя шкала по одной
    // магнитуде: она не знает расстояния, но и не выдумывает его. Её верх
    // (40) ниже «высокой» — неизвестное расстояние эвакуацию не объявляет.
    return mag >= 7 ? 40 : mag >= 6 ? 25 : mag >= 5 ? 15 : mag >= 4 ? 8 : 3;
  }
  // Глубина, когда источник её назвал: трясёт по гипоцентральному
  // расстоянию, а не по эпицентральному. 18.10.2026 ML 6.5 в 161 км от
  // Петропавловска на глубине 128 км посчитался как мелкий близкий толчок
  // (55 баллов) именно потому, что глубину игнорировали. Правило глубины —
  // общее с окраской мест (shaking.ts, 28.11): вне (0; 700] км — «не знаем».
  const i = shakingIntensity(mag, km, depth_km);
  if (i >= 8) return 70; // разрушения
  if (i >= 7) return 55; // повреждения, обвалы на склонах
  if (i >= 6) return 45; // испуг, лёгкие повреждения, камнепады возможны
  if (i >= 5) return 35; // ощущается всеми
  if (i >= 4) return 30; // ощущается многими — «Внимание»
  return 3;
}

/** Ощутимое там, где туристы, — то, что вообще идёт в счёт роя. */
function isFelt(e: SeismicInput): boolean {
  return seismicEventPoints(e.magnitude, e.distance_km, e.depth_km) >= 8;
}

export function seismicScore(events: SeismicInput[]): number {
  if (events.length === 0) return 0;
  const strongest = Math.max(...events.map(e => seismicEventPoints(e.magnitude, e.distance_km, e.depth_km)));
  const others = Math.max(events.filter(isFelt).length - 1, 0);
  const swarm = Math.min(others * SWARM_BONUS_PER_EVENT, SWARM_BONUS_MAX);
  return Math.min(strongest + swarm, SEISMIC_MAX);
}

/** Баллы одного вулканического алерта. */
export function volcanicEventPoints(v: { ash_height?: number }): number {
  const h = v.ash_height ?? 0;
  return h >= 10000 ? 50 : h >= 7000 ? 35 : h >= 4000 ? 20 : 15;
}

const VOLCANIC_BONUS_PER_ALERT = 2;
const VOLCANIC_BONUS_MAX = 5;

/**
 * Вклад вулканов в зону — как у сейсмики после 02.10: по САМОМУ СИЛЬНОМУ
 * алерту, а не суммой. 18.10.2026 три рутинных «не приближаться» (Шивелуч,
 * Безымянный, Ключевской) сложились в 80 и «немедленную эвакуацию» при
 * нуле туристов. Остальные алерты добавляют не больше VOLCANIC_BONUS_MAX.
 */
export function volcanicScore(alerts: Array<{ ash_height?: number }>): number {
  if (alerts.length === 0) return 0;
  const strongest = Math.max(...alerts.map(volcanicEventPoints));
  const bonus = Math.min(Math.max(alerts.length - 1, 0) * VOLCANIC_BONUS_PER_ALERT, VOLCANIC_BONUS_MAX);
  return strongest + bonus;
}

export function quickRiskScore(data: Pick<ZoneRawData, 'seismic_events' | 'volcanic_alerts' | 'tourists_in_zone'>): number {
  const seismic = seismicScore(data.seismic_events);
  let score = seismic + volcanicScore(data.volcanic_alerts);

  // Туристы умножают риск
  if (data.tourists_in_zone > 100) score += 15;
  else if (data.tourists_in_zone > 50) score += 10;
  else if (data.tourists_in_zone > 10) score += 5;

  // Без вулкана «критической» зоне не быть: надбавка за туристов не должна
  // дотягивать расчётную тряску до команды «немедленная эвакуация».
  if (data.volcanic_alerts.length === 0) return Math.min(score, CRITICAL_FROM - 1);
  return Math.min(score, 100);
}

export function riskLevel(score: number): 'low' | 'moderate' | 'high' | 'critical' {
  if (score >= CRITICAL_FROM) return 'critical';
  if (score >= 55) return 'high';
  if (score >= 30) return 'moderate';
  return 'low';
}

/**
 * Действие зоны. EVACUATE_* расчёт вправе назначить только когда в зоне
 * есть кого эвакуировать (туристы > 0) или эвакуацию объявил официальный
 * источник. При нуле туристов потолок — контроль маршрутов: 18.10.2026
 * «немедленная эвакуация» ушла зоне, где туристов не было вовсе.
 */
export function recommendedAction(
  level: 'low' | 'moderate' | 'high' | 'critical',
  touristsInZone = 0,
  officialEvacuation = false,
): string {
  const action = {
    low:      'NORMAL',
    moderate: 'WATCH',
    high:     'EVACUATE_PRIORITY_2',
    critical: 'EVACUATE_IMMEDIATE',
  }[level];
  if (action.startsWith('EVACUATE') && touristsInZone <= 0 && !officialEvacuation) {
    return ROUTE_CONTROL_ACTION;
  }
  return action;
}

// ── AI-анализ зоны ────────────────────────────────────────────────────────

async function analyzeZoneWithAI(data: ZoneRawData, quickScore: number): Promise<string | null> {
  const hasEvents = data.seismic_events.length > 0 || data.volcanic_alerts.length > 0;
  if (!hasEvents) {
    return `Зона "${ZONE_NAMES[data.zone]}": сейсмическая и вулканическая обстановка спокойная. ` +
      `Активных алертов нет. В зоне находится ${data.tourists_in_zone} туристов (${data.active_tours} активных маршрутов). ` +
      `Угрозы не выявлено, рекомендуется штатный режим работы.`;
  }

  const volcanosList = ZONE_VOLCANOES[data.zone].join(', ');
  const seismicSummary = data.seismic_events.length > 0
    ? data.seismic_events.slice(0, 3).map(e => `— ${e.title} (${new Date(e.published_at).toLocaleDateString('ru-RU')})`).join('\n')
    : 'нет';
  const volcanicSummary = data.volcanic_alerts.length > 0
    ? data.volcanic_alerts.slice(0, 3).map(v => `— ${v.title}`).join('\n')
    : 'нет';

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        'Ты — аналитик угроз для оперативного штаба по безопасности туристов на Камчатке. ' +
        'От точности твоего заключения зависят решения об эвакуации, поэтому достоверность важнее полноты.\n' +
        'ЖЁСТКИЕ ПРАВИЛА ПРОТИВ ВЫДУМЫВАНИЯ:\n' +
        '- Опирайся ИСКЛЮЧИТЕЛЬНО на переданные сейсмические и вулканические события и переданную предварительную оценку риска. ' +
        'Не добавляй угрозы (цунами, лавины, извержения, сели, штормы), если их нет во входных данных.\n' +
        '- Не называй магнитуды, высоты пепла, даты или названия вулканов, которых нет во входных данных. Не округляй и не оценивай числа «на глаз».\n' +
        '- Не повышай и не понижай уровень риска относительно переданной предварительной оценки; объясняй именно её.\n' +
        '- Если данных недостаточно для уверенного вывода — прямо напиши об этом, не домысливай.\n' +
        'Пиши точно, лаконично, на русском. Без заголовков, без воды, без эмодзи.',
    },
    {
      role: 'user',
      content:
        `Составь заключение (3-5 предложений) для оперативного штаба СТРОГО по данным ниже, ничего не добавляя от себя.\n\n` +
        `ЗОНА: ${ZONE_NAMES[data.zone]}\n` +
        `ВУЛКАНЫ ЗОНЫ (справочно, не считать их активными без событий ниже): ${volcanosList}\n` +
        `ТУРИСТЫ В ЗОНЕ: ${data.tourists_in_zone} чел. / ${data.active_tours} маршрутов / ${data.high_risk_routes} с алертами\n\n` +
        `СЕЙСМИЧЕСКИЕ СОБЫТИЯ (48ч):\n${seismicSummary}\n\n` +
        `ВУЛКАНИЧЕСКАЯ АКТИВНОСТЬ (48ч):\n${volcanicSummary}\n\n` +
        `ПРЕДВАРИТЕЛЬНАЯ ОЦЕНКА РИСКА (расчётная, опирайся на неё): ${quickScore}/100\n\n` +
        `Укажи только на основе данных выше: характер фактической угрозы, риск для туристов, приоритетность реагирования. ` +
        `Если событий нет или они незначительны — так и напиши.`,
    },
  ];

  const { text } = await callAIWithModel(messages, getModelForAgent('rescue'));
  // Отказ ВСЕХ провайдеров приходит строкой, а не исключением, и раньше
  // сохранялся в analysis_text как заключение по зоне — то есть штаб читал
  // «сервис временно недоступен» там, где ждал обстановку (аудит 08.09).
  // Реестр заглушек на платформе один; путь через callAIWithModel ему был
  // не виден, потому что искал только прямой вызов водопада.
  if (!text || isWaterfallErrorResponse(text)) return null;
  return text;
}

// ── Сохранение оценки в БД ────────────────────────────────────────────────

async function saveAssessment(assessment: ZoneAssessment): Promise<void> {
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + 2); // Оценка актуальна 2 часа

  await query(
    `INSERT INTO danger_assessments (
      zone, assessed_at, expires_at,
      risk_score, risk_level, threat_types,
      tourists_at_risk, active_tours_count,
      confidence, similar_event, recommended_action, analysis_text,
      seismic_events_count, volcanic_alerts_count,
      max_magnitude, max_ash_height_m
    ) VALUES ($1,NOW(),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [
      assessment.zone,
      expiresAt,
      assessment.risk_score,
      assessment.risk_level,
      assessment.threat_types,
      assessment.tourists_at_risk,
      assessment.active_tours_count,
      assessment.confidence,
      assessment.similar_event,
      assessment.recommended_action,
      assessment.analysis_text,
      assessment.seismic_events_count,
      assessment.volcanic_alerts_count,
      assessment.max_magnitude,
      assessment.max_ash_height_m,
    ]
  );
}

// ── Главная функция — полный анализ всех зон ─────────────────────────────

export async function runDangerAnalysis(): Promise<{
  assessments: ZoneAssessment[];
  high_risk_zones: Zone[];
  total_tourists_at_risk: number;
  errors: string[];
  stand_down_zones: Zone[];
}> {
  const assessments: ZoneAssessment[] = [];
  const errors: string[] = [];
  const standDownZones: Zone[] = [];

  // Жив ли приём тревог — спрашивается ОДИН раз на прогон: ответ общий для
  // всех зон, а четыре одинаковых запроса были бы четырьмя шансами разойтись.
  const ingestEntry = CRON_REGISTRY.find(e => e.agentId === INGEST_AGENT_ID);
  const lastIngest = await lastIngestAt();
  const ingest = computeLiveness(
    ingestEntry ?? { everyMin: 5, tier: 'safety', agentId: INGEST_AGENT_ID },
    lastIngest ? Date.parse(lastIngest) : null,
    Date.now(),
  );

  for (const zone of ZONES) {
    try {
      const data = await loadZoneData(zone);
      const hasEvents = data.seismic_events.length > 0 || data.volcanic_alerts.length > 0;

      // Пустая выборка при неживом приёме — это «не знаем», а не «спокойно».
      //
      // Зону пропускаем ЦЕЛИКОМ, а не только отбой: записать сейчас risk_level
      // 'low' значило бы съесть переход high→low навсегда (он считается ровно
      // один раз), и настоящий отбой потом уже не отправился бы никогда.
      // Прошлая оценка остаётся крайней — она устарела, но не выдумана.
      if (!calmIsTrustworthy(ingest.status, hasEvents)) {
        const ago = ingest.minutesSince === null ? 'ни разу' : `${ingest.minutesSince} мин назад`;
        const why = `зона ${zone}: обстановка не оценена — приём тревог ${ingest.status} (${ago}), а событий нет; пустота при неживом источнике «спокойно» не значит`;
        errors.push(why);
        console.error('[danger-analyst]', why);
        continue;
      }

      const quickScore = quickRiskScore(data);
      const level = riskLevel(quickScore);
      // Перед вставкой новой оценки — снимок предыдущей: она уедет со
      // второго места, как только появится текущая строка.
      const previousLevel = await getPreviousRiskLevel(zone);

      // AI-анализ для зон с ненулевым риском
      // Разбор словами может не состояться. Тогда в оценке остаётся честный
      // детерминированный счёт И прямая оговорка, что обстановку никто не
      // описывал: молчание модели не должно выглядеть как её заключение.
      const noAnalysis =
        `Зона ${ZONE_NAMES[zone]}: автоматическая оценка риска ${quickScore}/100. ` +
        'Разбор моделью НЕ ПОЛУЧЕН — обстановку словами никто не описывал.';
      let analysisText: string;
      try {
        const ai = await analyzeZoneWithAI(data, quickScore);
        if (ai === null) {
          console.error('[danger-analyst] разбор зоны не получен: провайдеры молчат', { zone });
          analysisText = noAnalysis;
        } else {
          analysisText = ai;
        }
      } catch (err) {
        logSwallowedFailure('danger-analyst', `разбор зоны ${zone}`, err);
        analysisText = noAnalysis;
      }

      const threatTypes: string[] = [];
      if (data.seismic_events.length > 0) threatTypes.push('seismic');
      if (data.volcanic_alerts.length > 0) threatTypes.push('volcanic');
      if (data.high_risk_routes > 0)       threatTypes.push('capacity');

      const maxMag = data.seismic_events.reduce<number | null>((m, e) =>
        e.magnitude ? Math.max(m ?? 0, e.magnitude) : m, null);
      const maxAsh = data.volcanic_alerts.reduce<number | null>((m, v) =>
        v.ash_height ? Math.max(m ?? 0, v.ash_height) : m, null);

      const assessment: ZoneAssessment = {
        zone,
        risk_score: quickScore,
        risk_level: level,
        threat_types: threatTypes,
        tourists_at_risk: level === 'low' ? 0 : data.tourists_in_zone,
        active_tours_count: data.active_tours,
        confidence: hasEvents ? 0.85 : 0.60,
        similar_event: null,
        recommended_action: recommendedAction(level, data.tourists_in_zone),
        analysis_text: analysisText,
        max_magnitude: maxMag,
        max_ash_height_m: maxAsh,
        seismic_events_count: data.seismic_events.length,
        volcanic_alerts_count: data.volcanic_alerts.length,
      };

      await saveAssessment(assessment);
      assessments.push(assessment);

      // Слой ПОСЛЕ тревоги (issue #1420): зона была high/critical и
      // перестала ею быть — сообщаем об этом, а не оставляем крайним
      // известием туристу тревогу с командой «уходите». Ровно один раз на
      // переход: со следующего прогона previousLevel уже не элевейтед.
      if (isStandDownTransition(previousLevel, level)) {
        try {
          const copy = standDownCopy(ZONE_NAMES[zone]);
          const result = await sendPushBroadcast({
            title: copy.title,
            body: copy.body,
            url: '/safety',
            tag: `stand-down-${zone}`,
          });
          // Ноль подписок — некому доставлять, но это не ошибка отправки:
          // переход уже зафиксирован строкой assessment, повторно эта же
          // граница не сработает. Отказ доставки при живых подписках — уже
          // повод в лог: тихая недоставка «всё чисто» безопаснее прячется,
          // чем недоставка тревоги, но не должна проходить незамеченной.
          if (result.total > 0 && result.sent === 0) {
            console.error('[danger-analyst] stand-down push: подписок', result.total, 'доставлено 0, зона', zone);
          } else if (result.sent > 0) {
            standDownZones.push(zone);
          }
        } catch (err) {
          console.error('[danger-analyst] stand-down push не отправлен:', zone,
            err instanceof Error ? err.message : err);
        }
      }
    } catch (e) {
      errors.push(`Zone ${zone}: ${(e as Error).message}`);
    }
  }

  const highRiskZones = assessments
    .filter(a => a.risk_level === 'high' || a.risk_level === 'critical')
    .map(a => a.zone);

  const totalAtRisk = assessments.reduce((s, a) => s + a.tourists_at_risk, 0);

  return {
    assessments, high_risk_zones: highRiskZones, total_tourists_at_risk: totalAtRisk, errors,
    stand_down_zones: standDownZones,
  };
}

// ── Получить актуальную оценку для конкретной зоны ───────────────────────

/**
 * Только те поля, которые запрос действительно выбирает.
 *
 * Раньше здесь стоял полный `ZoneAssessment`, а SELECT перечислял восемь
 * колонок из двенадцати: `recommended_action` и `analysis_text` были обещаны
 * типом и приходили `undefined`. Тип, обещающий больше, чем есть в данных, —
 * это заказ на выдумку у того, кто им пользуется (CLAUDE.md §4.0).
 */
export type ZoneRisk = Pick<
  ZoneAssessment,
  'zone' | 'risk_score' | 'risk_level' | 'threat_types' | 'tourists_at_risk' | 'active_tours_count' | 'confidence'
>;

/** Текущая оценка одной зоны. `null` — оценки нет; это не «спокойно». */
export async function getZoneAssessment(zone: Zone): Promise<ZoneRisk | null> {
  const result = await query<ZoneRisk>(
    // Без similar_event (05.11): колонка есть в таблице danger_assessments, но
    // представление v_current_danger (069) её не отдаёт — запрос отвечал 42703
    // на каждый вызов с 22.08, и тревога zone_danger не доходила ни разу.
    // Значение никто не производит (оценка пишет null), вернуть его в вьюху —
    // отдельное решение вместе с производителем.
    `SELECT zone, risk_score, risk_level, threat_types, tourists_at_risk, active_tours_count, confidence FROM v_current_danger WHERE zone = $1 LIMIT 1`,
    [zone]
  );
  return result.rows[0] ?? null;
}

// ── Получить сводку по всем зонам (для AI Спасателя) ─────────────────────

export async function getFullDangerSummary(): Promise<string> {
  const result = await query<{
    zone: string; risk_score: number; risk_level: string;
    tourists_at_risk: number; recommended_action: string;
    analysis_text: string; assessed_at: string;
  }>(`SELECT zone, risk_score, risk_level, tourists_at_risk,
             recommended_action, analysis_text, assessed_at
      FROM v_current_danger
      ORDER BY risk_score DESC`);

  if (result.rows.length === 0) {
    return 'Оценки опасности по зонам ещё не сформированы. Запустите анализ.';
  }

  const lines = result.rows.map(r =>
    `[${r.zone.toUpperCase()} | Риск: ${r.risk_score}/100 | ${r.risk_level.toUpperCase()}] ` +
    `Туристов под угрозой: ${r.tourists_at_risk}. Действие: ${actionLabel(r.recommended_action) || 'штатный режим'}.\n` +
    `${r.analysis_text}`
  );

  return `ОЦЕНКА УГРОЗ ПО ЗОНАМ КАМЧАТКИ (${new Date().toLocaleString('ru-RU')}):\n\n` +
    lines.join('\n\n');
}
