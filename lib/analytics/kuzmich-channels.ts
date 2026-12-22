/**
 * Каналы Кузьмича за 30 дней: кто писал людям и агентам — для вкладки
 * «Аналитика Кузьмича» (жалоба владельца 22.12: «аналитика не ведётся по
 * каналам, по сайту сломана»).
 *
 * До правки «Сайт» считал всё, что лежит в chat_sessions: из 154 «чатов» около
 * 135 были еженедельной проверкой безопасности (safety-eval, 27 вопросов —
 * 27 сессий по одному сообщению), виджеты партнёров стояли там же, а разговоров
 * ИИ-агентов (A2A) не было вовсе. Telegram и MAX при отказе базы показывали тот
 * же ноль, что и при тишине.
 *
 * Правила:
 *  - наши проверки — отдельным числом, не «чатами людей»;
 *  - чат администратора с ботом (`admin`) — не разговор с Кузьмичом;
 *  - WhatsApp — свой канал: раньше его строка затирала Telegram;
 *  - `last` — последнее сообщение за всё время, не за окно: ноль за месяц и
 *    «последнее 3 ноября» читаются иначе, чем ноль и «не писали никогда»;
 *  - источник не прочитался — null, а не ноль (§4.0).
 *
 * Чего здесь нет: нажатия кнопок меню бота, запросы без номера сессии и
 * сообщения MAX, не прошедшие сверку, переписки не оставляют.
 *
 * Сторожа: tests/integration/admin-day-counts.pg.test.ts,
 * tests/unit/kuzmich-analytics-page.test.tsx.
 */
import { a2aAgentKind } from '@/lib/a2a/agent-kind';
import { WEB_CHAT_SOURCE_SQL } from '@/lib/kuzmich/chat-source';

export const CHANNEL_DAYS = 30;
export const TREND_DAYS = 14;

export interface ChannelStats { chats: number; msgs: number; last: string | null }

export interface KuzmichChannels {
  /** null — источник не прочитался. */
  telegram: ChannelStats | null;
  max: ChannelStats | null;
  whatsapp: ChannelStats | null;
  web: ChannelStats | null;
  widget: ChannelStats | null;
  a2a: ChannelStats | null;
  /** Наши проверки и реестры за окно — в каналы не входят. */
  probes: { web: number | null; a2a: number | null };
}

export interface TrendRow { day: string; telegram: number; max: number; web: number; widget: number; whatsapp: number }

export const MESSENGER_CHANNELS_SQL = `
  SELECT CASE WHEN platform IN ('max', 'whatsapp') THEN platform ELSE 'telegram' END AS channel,
         COUNT(DISTINCT chat_id) FILTER (WHERE role = 'user' AND created_at >= NOW() - INTERVAL '1 day' * ${CHANNEL_DAYS})::int AS chats,
         COUNT(*) FILTER (WHERE role = 'user' AND created_at >= NOW() - INTERVAL '1 day' * ${CHANNEL_DAYS})::int AS msgs,
         to_json(MAX(created_at) FILTER (WHERE role = 'user'))#>>'{}' AS last
    FROM tg_conversations
   WHERE mode IS DISTINCT FROM 'admin'
   GROUP BY 1`;

/**
 * Сообщения человека в чате сайта за последние `days` дней. `user_message_count`
 * — счётчик за всю жизнь чата, и у начатого раньше окна он приносил бы старые
 * сообщения (ревью #4493). У такого чата считаются реплики со своим временем;
 * хранятся последние 20 реплик, а виджет времени не пишет, поэтому это счёт
 * снизу, но не меньше одного: сама правка чата в окне и есть сообщение.
 */
const webMessagesInWindow = (days: number): string => `CASE
    WHEN created_at >= NOW() - INTERVAL '1 day' * ${days} THEN COALESCE(user_message_count, 0)
    ELSE GREATEST(1, (
      SELECT COUNT(*)
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(messages) = 'array' THEN messages ELSE '[]'::jsonb END) AS m
       WHERE m->>'role' = 'user'
         AND CASE WHEN jsonb_typeof(m->'timestamp') = 'number' THEN (m->>'timestamp')::numeric ELSE 0 END
             >= EXTRACT(EPOCH FROM NOW() - INTERVAL '1 day' * ${days}) * 1000
    ))::int END`;

export const WEB_CHANNELS_SQL = `
  SELECT ${WEB_CHAT_SOURCE_SQL} AS channel,
         COUNT(*) FILTER (WHERE updated_at >= NOW() - INTERVAL '1 day' * ${CHANNEL_DAYS})::int AS chats,
         COALESCE(SUM(${webMessagesInWindow(CHANNEL_DAYS)}) FILTER (WHERE updated_at >= NOW() - INTERVAL '1 day' * ${CHANNEL_DAYS}), 0)::int AS msgs,
         to_json(MAX(updated_at))#>>'{}' AS last
    FROM chat_sessions
   WHERE user_message_count > 0
   GROUP BY 1`;

export const A2A_CHANNEL_SQL = `
  SELECT agent, ua_family, is_self,
         COUNT(DISTINCT COALESCE(context_key, 'row:' || id::text)) FILTER (WHERE created_at >= NOW() - INTERVAL '1 day' * ${CHANNEL_DAYS})::int AS chats,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '1 day' * ${CHANNEL_DAYS})::int AS msgs,
         to_json(MAX(created_at))#>>'{}' AS last
    FROM a2a_dialogs
   GROUP BY 1, 2, 3`;

/** Сообщения людей по камчатским дням; у сайта день — последнего сообщения чата. */
export const CHANNEL_TREND_SQL = `
  WITH d AS (
    SELECT (created_at AT TIME ZONE 'Asia/Kamchatka')::date AS day,
           CASE WHEN platform IN ('max', 'whatsapp') THEN platform ELSE 'telegram' END AS channel, 1 AS n
      FROM tg_conversations
     WHERE role = 'user' AND mode IS DISTINCT FROM 'admin' AND created_at >= NOW() - INTERVAL '1 day' * ${TREND_DAYS}
    UNION ALL
    SELECT (updated_at AT TIME ZONE 'Asia/Kamchatka')::date, ${WEB_CHAT_SOURCE_SQL}, ${webMessagesInWindow(TREND_DAYS)}
      FROM chat_sessions
     WHERE user_message_count > 0 AND updated_at >= NOW() - INTERVAL '1 day' * ${TREND_DAYS}
  )
  SELECT to_char(day, 'DD.MM') AS day,
         COALESCE(SUM(n) FILTER (WHERE channel = 'telegram'), 0)::int AS telegram,
         COALESCE(SUM(n) FILTER (WHERE channel = 'max'), 0)::int AS max,
         COALESCE(SUM(n) FILTER (WHERE channel = 'web'), 0)::int AS web,
         COALESCE(SUM(n) FILTER (WHERE channel = 'widget'), 0)::int AS widget,
         COALESCE(SUM(n) FILTER (WHERE channel = 'whatsapp'), 0)::int AS whatsapp
    FROM d
   WHERE channel IN ('telegram', 'max', 'web', 'widget', 'whatsapp')
   GROUP BY d.day
   ORDER BY d.day`;

interface Row { channel: string; chats: number; msgs: number; last: string | null }
interface A2aRow { agent: string; ua_family: string; is_self: boolean; chats: number; msgs: number; last: string | null }

const EMPTY: ChannelStats = { chats: 0, msgs: 0, last: null };

/** Собрать каналы из трёх чтений; непрочитанное чтение — null у своих каналов. */
export function buildChannels(messengers: Row[] | null, web: Row[] | null, a2a: A2aRow[] | null): KuzmichChannels {
  const pick = (rows: Row[] | null, name: string): ChannelStats | null => {
    if (!rows) return null;
    const r = rows.find((x) => x.channel === name);
    return r ? { chats: r.chats, msgs: r.msgs, last: r.last } : EMPTY;
  };
  const agents = a2a?.map((r) => ({ ...r, kind: a2aAgentKind(r.agent, r.ua_family, r.is_self) })) ?? null;
  const external = agents?.filter((r) => r.kind === 'external') ?? null;
  return {
    telegram: pick(messengers, 'telegram'),
    max: pick(messengers, 'max'),
    whatsapp: pick(messengers, 'whatsapp'),
    web: pick(web, 'web'),
    widget: pick(web, 'widget'),
    a2a: external && {
      chats: external.reduce((n, r) => n + r.chats, 0),
      msgs: external.reduce((n, r) => n + r.msgs, 0),
      last: external.reduce<string | null>((m, r) => (r.last && (!m || Date.parse(r.last) > Date.parse(m)) ? r.last : m), null),
    },
    probes: {
      web: web ? pick(web, 'probe')!.chats : null,
      a2a: agents && agents.filter((r) => r.kind !== 'external').reduce((n, r) => n + r.chats, 0),
    },
  };
}
