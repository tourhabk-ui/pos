/**
 * Прогон наблюдения за Telegram-каналами партнёров: чьи каналы, чтение
 * ленты, журнал, сообщение владельцу. Правила — `channel-watch.ts`.
 *
 * Кого читаем: тот же отбор, что у сайтов (`site-watch-run.ts`, ответ
 * владельца 22.10 «всех с сайтом, сами») — партнёр, у которого в карточке
 * записан канал (`contacts.telegram_channel`) и чей хоть один тур стоит на
 * витрине (шлюз `publicTourSql`), либо проверенный владельцем, либо тот, чей
 * сайт ведём мы. Сайта у партнёра может не быть — канал читается всё равно.
 *
 * Свой роут (`/api/cron/partner-channel-watch`), а не хвост сверки сайтов:
 * у той свои 300 секунд, и каналы в них не помещаются (ревью #4582).
 *
 * Как читаем: публичная лента `t.me/s/<канал>` через `fetchTelegramPreview`
 * — напрямую, а при блокировочном отказе через реле (с прода t.me закрыт).
 * Личные чаты и закрытые каналы не читаются: ссылка-приглашение в карточке
 * называется «не читаю», а не пропускается молча.
 *
 * Туры прогон не правит и на витрину ничего не пишет (§0, #4580).
 */
import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { fetchTelegramPreview } from '@/lib/services/safety/telegram-source';
import { parseChannelPosts } from '@/lib/services/safety/road-channel';
import { notifyOwnerPartnerSites } from '@/lib/telegram/admin-notify';
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import type { TgSendOutcome } from '@/lib/notifications/tg-send';
import type { PartnerIssue } from '@/lib/partners/site-watch';
import {
  POST_TEXT_CAP, channelBaselineMessage, channelEvent, channelIssues, channelOwnerMessages, channelRef,
  judgePost, postSignals, postTextHash,
  type ChannelEvent, type ChannelReport, type LoudPost, type SkippedChannel, type TourPage,
} from '@/lib/partners/channel-watch';

/** Сколько каналов за прогон. Очередь идёт от дольше всех не читанных. */
export const CHANNELS_PER_RUN = 30;
/**
 * Сколько времени прогон читает каналы, мс. Чтение одного канала — до минуты
 * (прямой запрос и реле по 30 с), а у роута 300 с: кто не успел, читается в
 * следующий прогон первым и назван в ответе числом `deferred`.
 */
export const RUN_BUDGET_MS = 200_000;
/** Пауза между каналами, мс: все они на одном хосте. */
const PAUSE_MS = 1_000;

export interface WatchedChannel {
  partnerId: string;
  partnerName: string;
  /** Имя канала в нижнем регистре — ключ журнала. */
  channel: string;
  /** Названия туров партнёра на витрине: по ним пост узнаёт тур. */
  tours: string[];
  /** Те же туры со страницами на сайте партнёра: ссылка в посте называет тур точнее слов. */
  pages: TourPage[];
}

/** Каналы под наблюдением и записи, которые читать нельзя. */
export async function watchedChannels(limit = CHANNELS_PER_RUN): Promise<{ channels: WatchedChannel[]; skipped: SkippedChannel[] }> {
  const { rows } = await pool.query<{ partner_id: string; partner_name: string; raw: string; tours: string[]; pages: TourPage[] }>(
    `WITH card AS (
       SELECT p.id, p.name,
              NULLIF(btrim(COALESCE(
                CASE WHEN jsonb_typeof(p.contacts) = 'object' THEN p.contacts->>'telegram_channel' END,
                CASE WHEN jsonb_typeof(p.contact) = 'object' THEN p.contact->>'telegram_channel' END)), '') AS raw,
              COALESCE(p.is_verified, FALSE) AS verified,
              p.site_managed_by_platform AS managed
         FROM partners p
     ), live AS (
       SELECT t.operator_id, t.title::text AS title, t.source_url
         FROM operator_tours t
        WHERE ${publicTourSql('t')}
     )
     SELECT c.id::text AS partner_id, c.name AS partner_name, c.raw,
            COALESCE((SELECT array_agg(DISTINCT l.title) FROM live l WHERE l.operator_id = c.id), ARRAY[]::text[]) AS tours,
            COALESCE((SELECT jsonb_agg(DISTINCT jsonb_build_object('title', l.title, 'url', l.source_url)) FROM live l WHERE l.operator_id = c.id), '[]'::jsonb) AS pages
       FROM card c
      WHERE c.raw IS NOT NULL
        AND (c.verified OR c.managed OR EXISTS (SELECT 1 FROM live l WHERE l.operator_id = c.id))
      ORDER BY c.name, c.id`,
  );
  const last = await pool.query<{ channel: string; at: string }>(
    `SELECT channel, MAX(checked_at)::text AS at FROM partner_channel_reads GROUP BY channel`,
  );
  const lastAt = new Map(last.rows.map((r) => [r.channel, r.at]));
  const channels: WatchedChannel[] = [];
  const skipped: SkippedChannel[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const ref = channelRef(r.raw);
    if (ref === null) continue;
    if ('skip' in ref) { skipped.push({ partnerId: r.partner_id, partnerName: r.partner_name, reason: ref.skip }); continue; }
    const channel = ref.name.toLowerCase();
    // Один канал у двух карточек читается один раз — за первой по имени.
    if (seen.has(channel)) continue;
    seen.add(channel);
    channels.push({ partnerId: r.partner_id, partnerName: r.partner_name, channel, tours: r.tours ?? [], pages: r.pages ?? [] });
  }
  // Ни разу не читанные — первыми, затем дольше всех не читанные.
  channels.sort((a, b) => (lastAt.get(a.channel) ?? '').localeCompare(lastAt.get(b.channel) ?? ''));
  return { channels: channels.slice(0, limit), skipped };
}

/** Постов в разметке нет — не «канал пуст», а «ленту не получили» (§4.0). */
export const NO_POSTS_FAILURE = 'лента открылась, но постов в ней не нашлось: канал пуст, переименован или у него выключена публичная лента';

export interface ChannelWatchResult {
  /** Сколько каналов читалось. */
  read: number;
  events: Record<string, number>;
  reports: Array<{ channel: string; partner: string; event: ChannelEvent; via: string | null; posts: number; failure: string | null }>;
  skipped: SkippedChannel[];
  /** Каналы, до которых прогон не дошёл по времени: они первые в следующем. */
  deferred: number;
  /** Исход сообщений владельцу: первый отказ, если был; null — сообщать было нечего. */
  notified: TgSendOutcome | null;
  issues: PartnerIssue[];
}

/** Запись в журнале о карточке, канал которой читать нельзя: по ней владельцу говорится один раз. */
function cardKey(partnerId: string): string {
  return `card:${partnerId}`;
}

interface ChannelRead { report: ChannelReport; via: string | null; loudIds: string[] }

/** Одно чтение канала: лента, посты, журнал. Отказ базы летит наружу — его ловит прогон. */
async function readChannel(ch: WatchedChannel, now: Date): Promise<ChannelRead> {
  const history = await pool.query<{ outcome: string }>(
    `SELECT outcome FROM partner_channel_reads WHERE channel = $1 ORDER BY checked_at DESC, id DESC LIMIT 2`,
    [ch.channel],
  );
  const everOk = (await pool.query(
    `SELECT 1 FROM partner_channel_reads WHERE channel = $1 AND outcome = 'ok' LIMIT 1`, [ch.channel],
  )).rows.length > 0;
  const prev = history.rows[0] ? { ok: history.rows[0].outcome === 'ok' } : null;
  const prev2 = history.rows[1] ? { ok: history.rows[1].outcome === 'ok' } : null;

  const fetched = await fetchTelegramPreview(ch.channel);
  // Имя в разметке стоит в том регистре, в каком канал назван у Telegram.
  const cased = fetched.html
    ? [...fetched.html.matchAll(/data-post="([A-Za-z0-9_]+)\/\d+"/g)].map((m) => m[1]).find((n) => n.toLowerCase() === ch.channel)
    : undefined;
  const posts = fetched.html && cased ? parseChannelPosts(fetched.html, cased) : [];
  const ok = posts.length > 0;
  const failure = ok ? null : (fetched.html === null ? (fetched.reason ?? 'причина не названа') : NO_POSTS_FAILURE);
  if (!ok) console.error(`[partner-channel-watch] канал ${ch.channel} не прочитан: ${failure}`);

  const loud: LoudPost[] = [];
  const loudIds: string[] = [];
  if (ok) {
    const ids = posts.map((p) => p.id.toLowerCase());
    const known = await pool.query<{ post_id: string; text_hash: string; event: string; announced: boolean }>(
      `SELECT post_id, text_hash, event, announced_at IS NOT NULL AS announced
         FROM partner_channel_posts WHERE channel = $1 AND post_id = ANY($2::text[])`,
      [ch.channel, ids],
    );
    const knownBy = new Map(known.rows.map((r) => [r.post_id, r]));
    for (const p of posts) {
      const postId = p.id.toLowerCase();
      const text = p.text.slice(0, POST_TEXT_CAP);
      const signals = postSignals(text, ch.tours, ch.pages);
      const was = knownBy.get(postId);
      // Пост про туры, о котором владельцу ещё не сказано, — сказать снова.
      const pending = was && !was.announced && (was.event === 'new' || was.event === 'edited') ? was.event : null;
      const event = judgePost({
        text, datetime: p.datetime, knownHash: was?.text_hash ?? null, pending, baseline: !everOk, now, signals,
      });
      if (event === null) continue;
      const at = Date.parse(p.datetime);
      await pool.query(
        `INSERT INTO partner_channel_posts
           (partner_id, channel, post_id, post_url, posted_at, text_hash, text, signals, event)
         VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $6, $7, $8::jsonb, $9)
         ON CONFLICT (channel, post_id) DO UPDATE
           SET text_hash = EXCLUDED.text_hash, text = EXCLUDED.text, signals = EXCLUDED.signals,
               event = EXCLUDED.event, announced_at = NULL, updated_at = NOW()`,
        [ch.partnerId, ch.channel, postId, p.url, Number.isFinite(at) ? new Date(at).toISOString() : null,
          postTextHash(text), text, JSON.stringify(signals), event],
      );
      if (event === 'new' || event === 'edited') {
        loud.push({ url: p.url, text, datetime: p.datetime, event, signals });
        loudIds.push(postId);
      }
    }
  }

  const event = channelEvent({ ok, loud: loud.length, firstOk: !everOk }, prev, prev2);
  await pool.query(
    `INSERT INTO partner_channel_reads (partner_id, channel, outcome, via, failure, posts_seen, posts_loud, event)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8)`,
    [ch.partnerId, ch.channel, ok ? 'ok' : 'failed', ok ? fetched.via : null, failure, ok ? posts.length : null, ok ? loud.length : null, event],
  );
  return {
    report: {
      partnerId: ch.partnerId, partnerName: ch.partnerName, channel: ch.channel, event,
      started: ok && !everOk,
      // О двух отказах подряд владельцу сообщали — скажем и что канал вернулся.
      resumed: ok && prev !== null && !prev.ok && prev2 !== null && !prev2.ok,
      posts: loud, failure,
    },
    via: ok ? fetched.via : null,
    loudIds,
  };
}

/** Отказ чтения канала — строкой журнала; исход считается по двум прошлым чтениям. */
async function recordFailedRead(ch: WatchedChannel, failure: string): Promise<ChannelEvent> {
  const history = await pool.query<{ outcome: string }>(
    `SELECT outcome FROM partner_channel_reads WHERE channel = $1 ORDER BY checked_at DESC, id DESC LIMIT 2`,
    [ch.channel],
  );
  const prev = history.rows[0] ? { ok: history.rows[0].outcome === 'ok' } : null;
  const prev2 = history.rows[1] ? { ok: history.rows[1].outcome === 'ok' } : null;
  const event = channelEvent({ ok: false, loud: 0, firstOk: false }, prev, prev2);
  await pool.query(
    `INSERT INTO partner_channel_reads (partner_id, channel, outcome, failure, event)
     VALUES ($1::uuid, $2, 'failed', $3, $4)`,
    [ch.partnerId, ch.channel, failure, event],
  );
  return event;
}

/**
 * Прогон. `sleep`, `now` и `clock` подменяются в сторожах; сеть — подменой
 * `fetchTelegramPreview`.
 *
 * Пост про туры считается сказанным, только когда сообщение владельцу ушло:
 * до этого у него нет отметки `announced_at`, и следующий прогон скажет о нём
 * снова. Отказ на одном канале остальные не отменяет.
 */
export async function runChannelWatch(
  opts: { sleep?: (ms: number) => Promise<void>; now?: Date; clock?: () => number; budgetMs?: number } = {},
): Promise<ChannelWatchResult> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? new Date();
  const clock = opts.clock ?? Date.now;
  const startedAt = clock();
  const budget = opts.budgetMs ?? RUN_BUDGET_MS;
  const { channels, skipped } = await watchedChannels();
  const reports: ChannelReport[] = [];
  const out: ChannelWatchResult['reports'] = [];
  const loudByChannel = new Map<string, string[]>();
  let deferred = 0;

  for (const [i, ch] of channels.entries()) {
    if (clock() - startedAt > budget) { deferred = channels.length - i; break; }
    if (i > 0) await sleep(PAUSE_MS);
    try {
      const read = await readChannel(ch, now);
      reports.push(read.report);
      if (read.loudIds.length > 0) loudByChannel.set(ch.channel, read.loudIds);
      out.push({ channel: ch.channel, partner: ch.partnerName, event: read.report.event, via: read.via, posts: read.report.posts.length, failure: read.report.failure });
    } catch (err) {
      // Отказ на этом канале: остальные читаются, а этот назван «не прочитан».
      const code = (err as { code?: string }).code;
      const failure = `журнал не записан: ${code ? `SQLSTATE ${code}` : (err instanceof Error ? err.message.slice(0, 120) : 'отказ')}`;
      console.error(`[partner-channel-watch] канал ${ch.channel}: ${failure}`);
      // Отказ пишется в журнал чтений тем же счётом, что непрочитанная лента:
      // второй подряд доходит до владельца и в задачу, а не тонет в ответе.
      let event: ChannelEvent = 'failed';
      try {
        event = await recordFailedRead(ch, failure);
      } catch (inner) {
        console.error(`[partner-channel-watch] канал ${ch.channel}: и отказ не записан:`, (inner as { code?: string }).code ?? inner);
      }
      if (event === 'failing') {
        reports.push({
          partnerId: ch.partnerId, partnerName: ch.partnerName, channel: ch.channel, event,
          started: false, resumed: false, posts: [], failure, ours: true,
        });
      }
      out.push({ channel: ch.channel, partner: ch.partnerName, event, via: null, posts: 0, failure });
    }
  }
  if (deferred > 0) console.error(`[partner-channel-watch] не хватило времени: каналов отложено ${deferred}`);

  const events: Record<string, number> = {};
  for (const r of out) events[r.event] = (events[r.event] ?? 0) + 1;

  // Карточки с каналом, который читать нельзя: владельцу — один раз на карточку.
  const told = skipped.length > 0
    ? new Set((await pool.query<{ channel: string }>(
      `SELECT DISTINCT channel FROM partner_channel_reads WHERE channel = ANY($1::text[])`,
      [skipped.map((s) => cardKey(s.partnerId))],
    )).rows.map((r) => r.channel))
    : new Set<string>();
  const newSkipped = skipped.filter((s) => !told.has(cardKey(s.partnerId)));

  const baseline = channelBaselineMessage(reports.filter((r) => r.started), newSkipped);
  const postMessages = channelOwnerMessages(reports);
  let notified: TgSendOutcome | null = null;
  const send = async (m: string): Promise<boolean> => {
    const sent = await notifyOwnerPartnerSites(m);
    if (notified === null || notified.ok) notified = sent;
    return sent.ok;
  };
  if (baseline !== null && await send(baseline)) {
    for (const s of newSkipped) {
      await pool.query(
        `INSERT INTO partner_channel_reads (partner_id, channel, outcome, failure, event)
         VALUES ($1::uuid, $2, 'failed', $3, 'skipped')`,
        [s.partnerId, cardKey(s.partnerId), s.reason === 'private' ? 'ссылка-приглашение: публичной ленты нет' : 'адрес канала не разбирается'],
      );
    }
  }
  let postsSent = postMessages.length > 0;
  for (const m of postMessages) postsSent = (await send(m)) && postsSent;
  // Сказано — отмечаем; не дошло — отметки нет, и следующий прогон скажет снова.
  if (postsSent) {
    for (const [channel, ids] of loudByChannel) {
      await pool.query(
        `UPDATE partner_channel_posts SET announced_at = NOW() WHERE channel = $1 AND post_id = ANY($2::text[])`,
        [channel, ids],
      );
    }
  }
  return {
    read: out.length, events, reports: out, skipped, deferred, notified,
    issues: channelIssues(reports, kamchatkaToday()),
  };
}
