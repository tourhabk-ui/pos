/**
 * Прогон наблюдения за сайтами партнёров: какие страницы, чтение, снимок,
 * сообщение владельцу. Правила сравнения — в `site-watch.ts`.
 *
 * Кого читаем (ответ владельца 22.10 «всех с сайтом, сами»): партнёра, у
 * которого записан сайт и чей хоть один тур стоит у нас на витрине (шлюз
 * `publicTourSql`: черновик туриста не обманывает) или который проверен
 * владельцем, или чей сайт ведём мы сами (1312: слово владельца 22.10 про
 * fishingkam.ru). Записан ли у тура адрес страницы-источника, для отбора не
 * важно: у «Камчатской рыбалки» его нет (1106 сверяла туры с одностраничным
 * сайтом), а сайт её — тот, с которого собраны карточки. Без условия витрины
 * в очередь попал бы весь справочник операторов, импортированный с
 * visitkamchatka, — чужие сайты, к нашим карточкам отношения не имеющие.
 * Страницы — главная сайта и страницы-источники его туров на витрине
 * (`operator_tours.source_url`) на его же домене.
 *
 * Как читаем: `safeFetchText` — каждый адрес и каждое перенаправление
 * судятся заново (SSRF: адрес сайта оператор вписывает в кабинете сам),
 * представляемся своим именем, robots.txt сайта соблюдаем, страницы одного
 * сайта читаем подряд с паузой. Не чаще раза в сутки на страницу.
 *
 * Страница больше потолка чтения (`WATCH_BODY_LIMIT`, `TEXT_CAP`) — «не смог
 * прочитать», а не «прочитал»: обрезанный текст не сохраняется и не
 * сравнивается (отчёт 10.11 — хвост обрезанной страницы ушёл владельцу
 * «пропавшими» строками). Сколько знаков прочитано, пишется в `body_chars`.
 */
import { pool } from '@/lib/db-pool';
import { safeFetchText } from '@/lib/agents/scout-fetch';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { notifyOwnerPartnerSites } from '@/lib/telegram/admin-notify';
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import type { TgSendOutcome } from '@/lib/notifications/tg-send';
import {
  OWN_SITE_HOSTS, TEXT_CAP, WATCH_BODY_LIMIT, WATCH_USER_AGENT, baselineMessage, cutSnapshotDiff, fullPageText, legacyReadWasCut, meaningfulDiff,
  ownerMessages, partnerIssues, robotsDisallows, sameDepartureTimes, textHash, watchEvent,
  type PageOutcome, type PageReport, type PartnerIssue, type Snapshot, type TextDiff, type WatchedPage,
} from '@/lib/partners/site-watch';

/** Сколько страниц за прогон. Очередь идёт от дольше всех не читанных. */
export const PAGES_PER_RUN = 60;
/** Пауза между запросами к одному сайту, мс. */
const PAUSE_MS = 1_000;

export interface WatchedRow extends WatchedPage { partnerId: string }

/**
 * Страницы под наблюдением. Домен — без «www.»; источник тура на чужом
 * домене (visitkamchatka, Telegram) сайтом партнёра не считается.
 */
export async function watchedPages(limit = PAGES_PER_RUN): Promise<WatchedRow[]> {
  const { rows } = await pool.query<{ partner_id: string; partner_name: string; url: string; tours: string[]; managed: boolean }>(
    `WITH site AS (
       SELECT p.id, p.name,
              NULLIF(btrim(COALESCE(NULLIF(btrim(p.website), ''),
                                    CASE WHEN jsonb_typeof(p.contacts) = 'object' THEN p.contacts->>'website' END,
                                    CASE WHEN jsonb_typeof(p.contact) = 'object' THEN p.contact->>'website' END)), '') AS website,
              COALESCE(p.is_verified, FALSE) AS verified,
              p.site_managed_by_platform AS managed
         FROM partners p
     ), live AS (
       SELECT t.operator_id, t.title::text AS title, btrim(t.source_url) AS url
         FROM operator_tours t
        WHERE ${publicTourSql('t')}
     ), watched_all AS (
       SELECT s.id, s.name, s.managed,
              CASE WHEN s.website ~* '^https?://' THEN s.website ELSE 'https://' || s.website END AS home,
              lower(regexp_replace(substring(s.website from '^(?:[a-zA-Z]+://)?([^/:?#]+)'), '^www\\.', '')) AS host
         FROM site s
        WHERE s.website IS NOT NULL
          AND (s.verified OR s.managed OR EXISTS (SELECT 1 FROM live l WHERE l.operator_id = s.id))
     ), watched AS (
       -- Сайт Ведара — не сайт партнёра (OWN_SITE_HOSTS).
       SELECT * FROM watched_all WHERE host IS NULL OR host <> ALL($1::text[])
     ), pages AS (
       SELECT w.id AS partner_id, w.name AS partner_name, w.managed, l.url, array_agg(DISTINCT l.title) AS tours
         FROM watched w
         JOIN live l ON l.operator_id = w.id
        WHERE l.url ~* '^https?://'
          AND lower(regexp_replace(substring(l.url from '^[a-zA-Z]+://([^/:?#]+)'), '^www\\.', '')) = w.host
        GROUP BY w.id, w.name, w.managed, l.url
       UNION ALL
       SELECT w.id, w.name, w.managed, w.home, ARRAY[]::text[] FROM watched w
     )
     SELECT DISTINCT ON (pg.url) pg.partner_id::text AS partner_id, pg.partner_name, pg.url, pg.tours, pg.managed
       FROM pages pg
      ORDER BY pg.url, cardinality(pg.tours) DESC`,
    [[...OWN_SITE_HOSTS]],
  );
  const last = await pool.query<{ url: string; at: string }>(
    `SELECT url, MAX(checked_at)::text AS at FROM partner_page_snapshots GROUP BY url`,
  );
  const lastAt = new Map(last.rows.map((r) => [r.url, r.at]));
  // Партнёры со страницами туров под наблюдением — по всему списку, до среза
  // по `limit`: главная остаётся главной такого партнёра, даже если страницы
  // его туров читаются в другой прогон.
  const withTourPages = new Set(rows.filter((r) => (r.tours ?? []).length > 0).map((r) => r.partner_id));
  // Ни разу не читанные — первыми, затем дольше всех не читанные.
  return rows
    .map((r) => ({
      partnerId: r.partner_id, partnerName: r.partner_name, url: r.url, tours: r.tours ?? [], managedByUs: r.managed,
      datesOnTourPages: (r.tours ?? []).length === 0 && withTourPages.has(r.partner_id),
    }))
    .sort((a, b) => (lastAt.get(a.url) ?? '').localeCompare(lastAt.get(b.url) ?? ''))
    .slice(0, limit);
}

interface History {
  prev: Snapshot | null; prev2: Snapshot | null; okHash: string | null; okText: string | null;
  /** Последний удачный снимок снят до 1418: размер прочитанного не записан, чтение могло быть обрезано. */
  okLegacy: boolean;
}

async function history(url: string): Promise<History> {
  const recent = await pool.query<{ outcome: PageOutcome; text_hash: string | null }>(
    `SELECT outcome, text_hash FROM partner_page_snapshots WHERE url = $1 ORDER BY checked_at DESC, id DESC LIMIT 2`,
    [url],
  );
  const ok = await pool.query<{ text_hash: string; text: string | null; body_chars: number | null }>(
    `SELECT text_hash, text, body_chars FROM partner_page_snapshots
      WHERE url = $1 AND outcome = 'ok' ORDER BY checked_at DESC, id DESC LIMIT 1`,
    [url],
  );
  // Текст хранится только при смене: ищется последний сохранённый — он же
  // равен последнему удачному, пока хэш не менялся.
  const okText = ok.rows[0]
    ? (ok.rows[0].text ?? (await pool.query<{ text: string }>(
      `SELECT text FROM partner_page_snapshots
        WHERE url = $1 AND outcome = 'ok' AND text IS NOT NULL AND text_hash = $2
        ORDER BY checked_at DESC, id DESC LIMIT 1`,
      [url, ok.rows[0].text_hash],
    )).rows[0]?.text ?? null)
    : null;
  const snap = (r?: { outcome: PageOutcome; text_hash: string | null }): Snapshot | null =>
    r ? { outcome: r.outcome, hash: r.text_hash } : null;
  return {
    prev: snap(recent.rows[0]), prev2: snap(recent.rows[1]), okHash: ok.rows[0]?.text_hash ?? null, okText,
    okLegacy: ok.rows[0] !== undefined && ok.rows[0].body_chars === null,
  };
}

/** За сколько дней назад ищется прошлый сдвиг часов: позже второй сдвиг — уже новость, а не возврат. */
export const CLOCK_RETURN_DAYS = 14;

/**
 * Текст страницы до сбоя часов: первого сдвига после последнего возврата.
 * Первого, а не последнего: возврат, который не узнали, записан сдвигом, и
 * снимок перед ним — со сбитым временем (ревью #4901). Записи без `returned`
 * не берутся по той же причине. Сбоя недавно не было — null.
 */
async function textBeforeShift(url: string): Promise<string | null> {
  const { rows } = await pool.query<{ text: string }>(
    `SELECT b.text
       FROM (SELECT id, url, checked_at FROM partner_page_snapshots
              WHERE url = $1 AND event = 'changed' AND diff->'clock'->>'returned' = 'false'
                AND checked_at > NOW() - make_interval(days => $2::int)
                AND checked_at > COALESCE((SELECT MAX(r.checked_at) FROM partner_page_snapshots r
                                            WHERE r.url = $1 AND r.diff->'clock'->>'returned' = 'true'), '-infinity')
              ORDER BY checked_at, id LIMIT 1) s
       JOIN partner_page_snapshots b
         ON b.url = s.url AND b.outcome = 'ok' AND b.text IS NOT NULL AND (b.checked_at, b.id) < (s.checked_at, s.id)
      ORDER BY b.checked_at DESC, b.id DESC LIMIT 1`,
    [url, CLOCK_RETURN_DAYS],
  );
  return rows[0]?.text ?? null;
}

/** Почему страница не сравнивалась, хотя открылась. Пишется в снимок. */
export const TOO_BIG_FAILURE = 'страница больше потолка чтения — прочитана не целиком и не сравнивалась';

interface PageRead {
  outcome: PageOutcome; status: number | null; text: string | null; failure: string | null;
  /** Сколько знаков HTML прочитано; null — до тела не дошло. */
  bodyChars: number | null;
  /** Открылась, но больше потолка чтения. */
  tooBig: boolean;
}

/** Одно чтение: исход, код и текст. Robots — по своему ответу на сайт за прогон. */
async function readPage(url: string, robotsCache: Map<string, string | null>): Promise<PageRead> {
  const none = { bodyChars: null, tooBig: false };
  let origin: string;
  let path: string;
  try {
    const u = new URL(url);
    origin = u.origin;
    path = `${u.pathname}${u.search}`;
  } catch {
    return { outcome: 'failed', status: null, text: null, failure: 'адрес не разбирается', ...none };
  }
  if (!robotsCache.has(origin)) {
    const r = await safeFetchText(`${origin}/robots.txt`, { userAgent: WATCH_USER_AGENT });
    robotsCache.set(origin, r.ok ? r.body : null);
  }
  if (robotsDisallows(robotsCache.get(origin) ?? null, path)) {
    return { outcome: 'robots', status: null, text: null, failure: 'robots.txt сайта запрещает чтение', ...none };
  }
  const res = await safeFetchText(url, { userAgent: WATCH_USER_AGENT, bodyLimit: WATCH_BODY_LIMIT });
  if (res.ok) {
    // Обрезанное тело не разбирается вовсе; текст длиннее своего потолка — тоже «не смог».
    const text = res.truncated ? null : fullPageText(res.body);
    if (text === null || text.length > TEXT_CAP) {
      // Обрезанное не сохраняем и не сравниваем: его хвост завтра выглядел бы «пропавшим».
      console.error(`[partner-site-watch] страница больше потолка чтения, не сравнивалась: ${url}`);
      return { outcome: 'failed', status: 200, text: null, failure: TOO_BIG_FAILURE, bodyChars: res.body.length, tooBig: true };
    }
    return { outcome: 'ok', status: 200, text, failure: null, bodyChars: res.body.length, tooBig: false };
  }
  if (res.status === 404 || res.status === 410) return { outcome: 'gone', status: res.status, text: null, failure: res.reason, ...none };
  return { outcome: 'failed', status: res.status ?? null, text: null, failure: res.reason, ...none };
}

export interface WatchRunResult {
  pages: number;
  events: Record<string, number>;
  reports: Array<{ url: string; partner: string; outcome: PageOutcome; event: string; status: number | null; tooBig?: true }>;
  /** Исход сообщений владельцу: первый отказ, если был; null — сообщать было нечего. */
  notified: TgSendOutcome | null;
  /** Задачи по партнёрам для GitHub: заводит их workflow наблюдения (scripts/partner-site-watch-issues.mjs). */
  issues: PartnerIssue[];
}

/**
 * Прогон. `sleep` подменяется в сторожах, чтобы не ждать паузы между
 * запросами; сеть подменяется подменой fetch.
 */
export async function runSiteWatch(opts: { sleep?: (ms: number) => Promise<void> } = {}): Promise<WatchRunResult> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pages = await watchedPages();
  const firstEver = (await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM partner_page_snapshots`)).rows[0].n === '0';
  const robotsCache = new Map<string, string | null>();
  // Сегодня по Камчатке: выезд этого дня и раньше сайт снимает сам, это не правка партнёра.
  const today = kamchatkaToday();
  const reports: PageReport[] = [];
  const out: WatchRunResult['reports'] = [];
  let lastOrigin = '';

  for (const page of pages) {
    const origin = (() => { try { return new URL(page.url).origin; } catch { return ''; } })();
    if (origin && origin === lastOrigin) await sleep(PAUSE_MS);
    lastOrigin = origin;

    const h = await history(page.url);
    const read = await readPage(page.url, robotsCache);
    const hash = read.text !== null ? textHash(read.text) : null;
    let event = watchEvent({ outcome: read.outcome, hash }, h.prev, h.prev2, h.okHash);
    let diff: TextDiff | undefined;
    const diffOpts = { datesOnTourPages: page.datesOnTourPages === true };
    if (event.kind === 'changed' && read.text !== null) {
      if (h.okLegacy && legacyReadWasCut(read.bodyChars ?? 0, read.text.length)) {
        // Прошлый снимок снят старым чтением, а оно такую страницу обрезало:
        // в нём не вся страница, и её хвост сейчас выглядел бы «появившимся».
        // Сравнивается только то, что старое чтение видело; там перемен нет —
        // первое полное чтение становится новой точкой отсчёта.
        const d = cutSnapshotDiff(h.okText ?? '', read.text, today, diffOpts);
        if (d) diff = d; else event = { kind: 'baseline' };
      } else {
        // Хэш другой, а строки те же (капча, перестановка, повтор) — «без
        // перемен». Новый текст всё равно сохраняется ниже: он становится
        // точкой сравнения, и завтра тот же шум не всплывёт снова.
        const d = meaningfulDiff(h.okText ?? '', read.text, today, diffOpts);
        if (d) diff = d; else event = { kind: 'same' };
      }
    }
    if (diff?.clock && read.text !== null) {
      const before = await textBeforeShift(page.url);
      diff = { ...diff, clock: { ...diff.clock, returned: before !== null && sameDepartureTimes(before, read.text) } };
    }
    // Текст — при первом чтении и при смене; одинаковый не копится.
    const keepText = read.outcome === 'ok' && (h.okHash === null || hash !== h.okHash);
    await pool.query(
      `INSERT INTO partner_page_snapshots
         (partner_id, url, outcome, http_status, text_hash, text, diff, event, failure, body_chars)
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
      [page.partnerId, page.url, read.outcome, read.status, hash, keepText ? read.text : null,
        diff ? JSON.stringify({ removed: diff.removed.slice(0, 200), added: diff.added.slice(0, 200), ...(diff.clock ? { clock: diff.clock } : {}) }) : null,
        event.kind, read.failure, read.bodyChars],
    );
    reports.push({ page, event: event.kind, diff, httpStatus: read.status, tooBig: read.tooBig, textHash: hash });
    out.push({
      url: page.url, partner: page.partnerName, outcome: read.outcome, event: event.kind, status: read.status,
      ...(read.tooBig ? { tooBig: true as const } : {}),
    });
  }

  const events: Record<string, number> = {};
  for (const r of out) events[r.event] = (events[r.event] ?? 0) + 1;

  // Первый прогон — список, кого взяли под наблюдение: владелец сверяет его
  // со своими партнёрами. Дальше — только изменения (и в первом прогоне
  // тоже: страница тура, которой уже нет, ждать второго дня не должна).
  const messages = [firstEver ? baselineMessage(pages) : null, ...ownerMessages(reports)]
    .filter((m): m is string => m !== null);
  let notified: TgSendOutcome | null = null;
  for (const m of messages) {
    const sent = await notifyOwnerPartnerSites(m);
    if (notified === null || notified.ok) notified = sent;
  }
  return { pages: pages.length, events, reports: out, notified, issues: partnerIssues(reports, today) };
}
