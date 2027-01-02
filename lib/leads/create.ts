/**
 * Единая функция создания лида.
 * Все точки входа вызывают createLead() — это гарантирует:
 *   1. Скоринг (ни один лид без оценки качества)
 *   2. Вставка в БД (единая точка)
 *   3. Уведомление админу (fire-and-forget, не блокирует ответ)
 */

import { isPartnerClosedError, TourDateClosedError } from '@/lib/tours/closed-days';
import { pool } from '@/lib/db-pool';
import { oneLine } from '@/lib/security/one-line';
import { computeQuickScore, classifyLead, LOW_QUALITY_SCORE } from '@/lib/leads/scoring';
import { normalizeLeadChannel } from '@/lib/leads/channel';
import { notifyAdminNewLead } from '@/lib/notifications/telegram-channel';
import type { PdConsentRecord } from '@/lib/legal/pd-consent';
import { linkContactQuietly } from '@/lib/crm/contacts';
import { AGENT_CONSENT_SOURCE } from '@/lib/mcp/request-status';
import { planFingerprint } from '@/lib/leads/plan-fingerprint';
import { currentLeadEntry } from '@/lib/leads/entry-context';
import { NOT_CLIENT_CANCELLED_SQL } from '@/lib/leads/client-cancelled';
import { recordFunnelEvent, type VisitorContext } from '@/lib/funnel/record';
import type { FunnelRequestKind } from '@/lib/funnel/steps';
import { TRIP_MANAGER_LEAD_KIND } from '@/lib/leads/followup-scope';
import { QUEUE_STATE_KEYS } from '@/lib/leads/followup-state';
import { noteLeadAdminCard } from '@/lib/leads/admin-card';
import { soleRouteOperator } from '@/lib/leads/route-operator';
import { LEAD_RELEASED_SQL, contactVerifyForEntry, type LeadContactVerify } from '@/lib/leads/contact-verify';

/**
 * Вид заявки для учёта воронки (#3951) — по роду, который лид уже несёт в
 * source_data.kind (его ставят прокат, машина и часть поездки у менеджера).
 * Без рода, но с туром (`tour_id`: заявка на тур от агента, вопрос о дате со
 * страницы тура) — тур. Иначе — подбор.
 */
export function leadRequestKind(sourceData: Record<string, unknown> | null | undefined): FunnelRequestKind {
  const kind = sourceData?.kind;
  if (kind === 'car_rental') return 'rental';
  if (kind === 'charter') return 'charter';
  if (kind === TRIP_MANAGER_LEAD_KIND) return 'trip';
  const tourId = sourceData?.tour_id;
  if ((typeof tourId === 'number' && Number.isFinite(tourId)) || (typeof tourId === 'string' && tourId.trim() !== '')) return 'tour';
  return 'lead';
}

/** Копия source_data без служебных ключей; без них — тот же объект, пустота — пустота. */
function withoutKeys(data: Record<string, unknown> | undefined, keys: string[]): Record<string, unknown> | undefined {
  if (!data || !keys.some((k) => k in data)) return data;
  const copy = { ...data };
  for (const k of keys) delete copy[k];
  return copy;
}

export interface CreateLeadParams {
  /** Имя туриста */
  name: string;
  /** Телефон (может быть пустым для виджета) */
  phone?: string;
  /** Комментарий / сообщение туриста */
  comment?: string;
  /** ID маршрута (если есть) */
  route_id?: string;
  /** Название маршрута (если есть) */
  route_title?: string;
  /** URL страницы откуда пришла заявка */
  source_url?: string;
  /** Метаданные источника */
  source_data?: Record<string, unknown>;
  /** ID оператора (для виджетов партнёров) */
  operator_id?: string | null;
  /** Telegram chat_id (для TG-бота) */
  telegram_chat_id?: string;
  /** Статус лида (по умолчанию 'new') */
  status?: string;
  /**
   * Запись согласия на обработку ПД. null — согласие НЕ зафиксировано (лид из
   * бота или MCP, где формы с галочкой нет). Это третье состояние, а не отказ:
   * лид создаётся, но обстоятельства согласия остаются пустыми и видимыми.
   */
  pd_consent?: PdConsentRecord | null;
  /**
   * Свой лид (владелец проверяет форму или коннектор): cookie vedar_self на
   * сайте, метка ?self= в MCP — lib/analytics/self-visit. Виден в кабинете
   * и в уведомлении с пометкой, в счёт спроса не идёт, follow-up не шлётся.
   */
  is_self?: boolean;
  /**
   * Заголовки браузера двери сайта — для суточного хэша визита в шаге воронки
   * «заявка записана» (#4237), как у брони тура. У MCP, A2A и чат-ботов
   * заголовков браузера нет — null, а не выдуманный визит.
   */
  visitor?: VisitorContext | null;
  /**
   * Лид не про подбор тура — AI-конвейер (квалификация, три тура, PDF) ему не
   * нужен и вреден: заявка на вахтовку целой машиной (MCP request_charter)
   * получила бы «предложение» без единого тура и перезаписала бы статус и
   * оценку, да ещё стоила бы несколько вызовов модели на каждый прогон cron.
   * Лид закрывается для cron сразу (processed_at), как лид низкого качества, но
   * менеджеру уведомление уходит, а статус остаётся 'new'.
   */
  skip_ai_processing?: boolean;
  /**
   * Подтверждение контакта (1551, правило владельца 11.12, «да» 14.12):
   * `required` — контакт введён в форму, заявка до подтверждения в боте
   * только у администратора; `max` / `telegram` — контакт взят из
   * мессенджера (чат Кузьмича после «Согласен»), подтверждена при записи.
   * Не задано — как до 1551. lib/leads/contact-verify.
   */
  contact_verify?: LeadContactVerify;
  /**
   * Заявка — новая, даже если такая же с этого телефона за сутки уже есть:
   * агент назвал новый idempotency_key (#4466) либо контакт отправителя не
   * подтверждён (форма без входа, 30.12) — телефон не секрет, и повтор выдал бы
   * чужой заявке новый ключ подтверждения, погасив прежний. Повтор по одному ключу сюда не
   * доходит — его останавливает черновик (lib/mcp/pending-request).
   */
  distinct?: boolean;
}

/**
 * Создаёт лид: скоринг → INSERT → уведомление админу.
 * Возвращает ID созданного лида (или существующего при дубликате).
 *
 * Для /api/leads (форма сайта) вызывается с дополнительными полями:
 *   route_id, route_title, operator_id — они заполняются из schema.
 *
 * Для дедупликации возвращает ID существующего лида вместо вставки: тот же
 * телефон и комментарий за 24ч, у заявки с планом поездки — ещё и тот же
 * план (отпечаток).
 */
/**
 * Свежий лид по телефону и ДЕТЕРМИНИРОВАННОМУ префиксу комментария (24ч).
 * Нужен идемпотентности заявок на бронь из MCP: общий дедуп ниже требует
 * точного совпадения комментария, а агент при ретрае переформулирует хвост.
 * Спецсимволы LIKE в префиксе (название тура) экранируются здесь — вызывающему
 * об этом думать не надо.
 */
export async function findRecentLeadByCommentPrefix(phone: string, prefix: string, opts: { releasedOnly?: boolean } = {}): Promise<string | null> {
  try {
    const escaped = prefix.replace(/[\\%_]/g, (m) => `\\${m}`);
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM leads
        WHERE phone = $1 AND comment LIKE $2 || '%'
          AND created_at > NOW() - INTERVAL '24 hours'
          AND ${NOT_CLIENT_CANCELLED_SQL}${opts.releasedOnly ? `
          AND ${LEAD_RELEASED_SQL}` : ''}
        LIMIT 1`,
      [phone, escaped],
    );
    return rows[0]?.id ?? null;
  } catch (err) {
    // Дедуп опционален — как в createLead, но отказ называется (§4.0).
    const e = err as { code?: string; message?: string };
    console.error('[leads] проверка дубля по префиксу не выполнилась:', `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(err));
    return null;
  }
}

export async function createLead(params: CreateLeadParams): Promise<string | null> {
  return (await createLeadDetailed(params))?.id ?? null;
}

/**
 * То же, что createLead, но говорит, новая ли заявка: дубль (тот же телефон и
 * комментарий за сутки) возвращает прежний лид с `created: false`. Это
 * различие нужно двери, которая выдаёт ключ переписки (1350): ключ повтора
 * переписку не открывает — телефон не секрет.
 */
/**
 * Ушла ли карточка админу (notifyAdminNewLead) по итогу createLeadDetailed.
 * Хранится отдельно от самого итога: итог { id, created } уходит дальше как
 * есть — в двери перевозчика и проката и в ответы инструментов, — и лишнее
 * поле меняло бы их ответ (kernel-pg request-chat, 11.12).
 */
export async function createLeadDetailed(params: CreateLeadParams): Promise<{ id: string; created: boolean } | null> {
  const {
    phone = '',
    comment,
    route_id,
    source_url,
    operator_id,
    telegram_chat_id,
    status = 'new',
    pd_consent = null,
    is_self = false,
    skip_ai_processing = false,
    visitor = null,
    contact_verify,
    distinct = false,
  } = params;
  // Имя и название приходят и мимо форм — из профиля мессенджера, от
  // инструментов: в карточке менеджеру они обязаны остаться одной строкой.
  const name = oneLine(params.name);
  const route_title = params.route_title && oneLine(params.route_title);

  // Вход и инструмент заявки через инструменты Ведара (08.11, владелец:
  // «откуда лиды — человек или ИИ и через какой инструмент»): их знает граница
  // вызова (runPublicTool → lib/leads/entry-context), а не исполнитель, и до
  // этого чат Кузьмича и A2A записывались как MCP. Вход пишет только граница:
  // присланный в source_data (анонимная форма POST /api/leads принимает его
  // целиком) не принимается — иначе форма сайта подписалась бы «ИИ-агент · MCP»
  // (ревью безопасности #3157). Инструмент вне вызова инструмента — тоже;
  // внутри него записанный исполнителем не перетирается.
  //
  // Состояние очереди заявок (кому предлагали, сколько получили, «передана
  // менеджеру») пишет только очередь (lib/leads/followup-state, 11.12). Заявка
  // рождается без него, кто бы её ни создавал: форма с `escalated_to_admin`
  // навсегда выпадала из очереди, а с `followup_count` — сообщала менеджеру
  // «получили компаний: N», хотя заявку не видел никто.
  const incoming = withoutKeys(params.source_data, [...QUEUE_STATE_KEYS]);
  const entryCtx = currentLeadEntry();
  // Дверь просит подтверждения, а вызов пришёл из чата Кузьмича в Telegram/MAX —
  // контакт из мессенджера, заявка подтверждена при записи (1551).
  const verifyAs = contact_verify === 'required' ? contactVerifyForEntry(entryCtx?.entry) : contact_verify;
  const entered = entryCtx
    ? { ...withoutKeys(incoming, ['entry']), entry: entryCtx.entry, tool: incoming?.tool ?? entryCtx.tool }
    : withoutKeys(incoming, ['entry', 'tool']);

  // Отпечаток плана поездки (аудит планировщика 07.11, H8) — пишется в
  // source_data, чтобы следующая заявка с тем же планом его нашла.
  const fingerprint = planFingerprint(entered?.plan);
  const source_data = fingerprint
    ? { ...entered, plan_fingerprint: fingerprint }
    : entered;

  // ── 1. Скоринг ──────────────────────────────────────────────────────────
  const quickScore = computeQuickScore(name, phone, comment ?? null, source_data ?? null);
  const isLowQuality = quickScore < LOW_QUALITY_SCORE;

  // ── 2. Дубль за 24ч ─────────────────────────────────────────────────────
  // Тот же телефон и тот же комментарий; у заявки с планом — ещё и тот же
  // план (отпечаток, аудит 07.11, H8). У заявки со страницы поездки
  // комментарий «Маршрут: <название> (5 дн.)» одинаков у разных планов на те
  // же даты: без плана в ключе новая заявка молча возвращала прежнюю, и
  // оператор видел старый план. Комментарий из ключа не убран: агент
  // прикладывает один план (plan_id) к заявкам на разные туры, жильё и
  // машину, и различает их только комментарий — без него заявка на второй тур
  // вернула бы первую. Заявка из планировщика бывает без комментария: с
  // планом она тоже ловится, без плана — как прежде, нет.
  // Контакт подтверждён мессенджером — повтором считается только отпущенная
  // заявка: неподтверждённую с тем же телефоном мог записать кто угодно, и
  // человек услышал бы «отправлена» о заявке, которую никто не получит.
  const released = verifyAs === 'max' || verifyAs === 'telegram' ? `AND ${LEAD_RELEASED_SQL}` : '';
  const dup = distinct ? null : phone && fingerprint
    ? { sql: `SELECT id FROM leads
               WHERE phone = $1 AND COALESCE(comment, '') = $2
                 AND source_data->>'plan_fingerprint' = $3
                 AND created_at > NOW() - INTERVAL '24 hours'
                 AND ${NOT_CLIENT_CANCELLED_SQL} ${released}
               LIMIT 1`, values: [phone, comment ?? '', fingerprint] }
    : phone && comment
      ? { sql: `SELECT id FROM leads
                 WHERE phone = $1 AND comment = $2
                   AND created_at > NOW() - INTERVAL '24 hours'
                   AND ${NOT_CLIENT_CANCELLED_SQL} ${released}
                 LIMIT 1`, values: [phone, comment] }
      : null;
  if (dup) {
    try {
      const dupCheck = await pool.query<{ id: string }>(dup.sql, dup.values);
      if (dupCheck.rows.length > 0) {
        return noteLeadAdminCard({ id: dupCheck.rows[0].id, created: false }, false);
      }
    } catch (err) {
      // Не блокируем — дедуп опционален, но отказ проверки не «дубля нет»,
      // это «не смогли проверить» (§4.0). Продолжаем создавать лид как обычно.
      const e = err as { code?: string; message?: string };
      console.error('[leads] проверка дубля не выполнилась:', `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(err));
    }
  }

  // ── 3. Канал и детерминированная атрибуция оператора ────────────────────
  // Канал считается один раз при создании (Рост-5: отчёт партнёру строится
  // по leads.source_channel, а не по разбору свободного source_data на лету).
  const sourceChannel = normalizeLeadChannel({ source_url, source_data, telegram_chat_id });

  // Оператор назначается ТОЛЬКО детерминированно: лид пришёл с маршрута, и
  // туры на его карточке — ровно у одного оператора (lib/leads/route-operator). Матчер
  // lead-processor для атрибуции не годится — он подбирает туры ORDER BY
  // RANDOM() с fallback на любые, приписывать по нему спрос партнёру нечестно.
  let resolvedOperatorId = operator_id ?? null;
  if (!resolvedOperatorId && route_id) {
    try {
      resolvedOperatorId = await soleRouteOperator(route_id);
    } catch (err) {
      // Атрибуция опциональна — лид важнее, но отказ называется, не молчит.
      const e = err as { code?: string; message?: string };
      console.error('[leads] атрибуция оператора не выполнилась:', `route_id=${route_id}`, `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(err));
    }
  }

  // Адресат назначен самой заявкой (форма компании, тур одного владельца, MCP с
  // адресатом): по этой отметке молчащего сутки адресата заменяют другие
  // компании (правило 2 владельца 11.12, lib/leads/followup-scope). Ничейная,
  // взятая потом в кабинете, отметки не несёт — у взявшей её не отнимут.
  const storedSourceData = resolvedOperatorId
    ? { ...(source_data ?? {}), addressed_at_creation: true }
    : source_data;

  // ── 4. INSERT ───────────────────────────────────────────────────────────
  let leadId: string | null = null;
  try {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, route_id, route_title, source_url, source_data, source_channel, ai_score, processed_at, operator_id, telegram_chat_id, status,
                          pd_consent_at, pd_consent_ip, pd_consent_source, pd_consent_version, is_self,
                          contact_verify_required, contact_verified_at, contact_verified_via)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
               $19, CASE WHEN $20::text IS NULL THEN NULL ELSE NOW() END, $20::text)
       RETURNING id`,
      [
        name,
        phone,
        comment ?? null,
        route_id ?? null,
        route_title ?? null,
        source_url ?? null,
        storedSourceData ? JSON.stringify(storedSourceData) : null,
        sourceChannel,
        quickScore,
        isLowQuality || skip_ai_processing ? new Date() : null,   // низкое качество или не про подбор тура — сразу закрываем для cron
        resolvedOperatorId,
        telegram_chat_id ?? null,
        status,
        pd_consent?.at ?? null,
        pd_consent?.ip ?? null,
        pd_consent?.source ?? null,
        pd_consent?.version ?? null,
        is_self === true,
        verifyAs === 'required',
        verifyAs === 'max' || verifyAs === 'telegram' ? verifyAs : null,
      ],
    );
    leadId = res.rows[0]?.id ?? null;
  } catch (err) {
    // Вход в ВСЮ воронку — единственная точка, где создаётся lead. Молчащий
    // catch здесь означает не «лида нет», а «не узнаем никогда, почему».
    // Тот же класс дефекта уже стоил funnel_events и operator_commissions
    // всех записей — там тоже был пустой catch на месте, где нельзя молчать.
    // Не сбой записи, а отказ: дату тура закрыл партнёр (триггер 1678). Вызывающий говорит это словами.
    if (isPartnerClosedError(err)) throw new TourDateClosedError();
    const e = err as { code?: string; message?: string };
    console.error('[leads] INSERT не выполнился:', `channel=${sourceChannel}`, `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(err));
    return null;
  }

  // Лид оператора — его клиент в CRM (#2325); отказ CRM заявку не роняет. С
  // неподтверждённым контактом связи не будет: её заводит выдача (1551).
  if (leadId) await linkContactQuietly('lead', leadId);

  // Шаг воронки «заявка записана» (#3951) — только новой заявке: дубль выше
  // вернул прежний лид и второго события не даёт. Без ПД: вид, дверь (канал)
  // и маршрут. Запись не бросает — заявка от учёта не зависит.
  if (leadId) {
    await recordFunnelEvent({
      step: 'request_submitted',
      kind: leadRequestKind(source_data),
      door: sourceChannel,
      entityId: route_id ?? null,
      isSelf: is_self === true,
      visitor,
    });
  }

  // ── 5. Уведомление админу (fire-and-forget) ─────────────────────────────
  // Пропускаем для низкого качества — не спамим
  if (leadId && !isLowQuality) {
    const quality = classifyLead(quickScore);
    void notifyAdminNewLead({
      id: leadId,
      name,
      phone: phone || '',
      comment,
      sourceUrl: source_url,
      sourceData: source_data,
      score: quickScore,
      labelRu: quality.labelRu,
      isSelf: is_self === true,
      byAgent: pd_consent?.source === AGENT_CONSENT_SOURCE,
      pdConsentSource: pd_consent?.source ?? null,
    }).catch((e) => console.error('[createLead] notifyAdminNewLead failed:', e));
  }

  // Карточка админу ушла или нет (п. 5): по этому POST /api/leads
  // решает, слать ли заявке без адресата второе сообщение (одно на заявку, 11.12).
  return leadId ? noteLeadAdminCard({ id: leadId, created: true }, !isLowQuality) : null;
}
