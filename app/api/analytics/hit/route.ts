/**
 * POST /api/analytics/hit
 * Публичный endpoint для трекинга просмотров страниц.
 * Вызывается клиентским компонентом PageViewTracker.
 *
 * Возвращает id записи: клиент досылает по нему время на странице
 * (POST /api/analytics/dwell) в момент ухода. Без этого «поведение» свелось бы
 * к факту захода, а вопрос «где человек застрял и где ушёл» остался бы без
 * ответа.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { pool } from '@/lib/db-pool';
import { createRateLimiter, getClientIp, getTrustedClientIpOrNull } from '@/lib/rate-limit';
import { visitorHash, currentDay, ipHash } from '@/lib/analytics/visitor-hash';
import { isSelfVisit } from '@/lib/analytics/self-visit';
import { isStaffOwnVisit } from '@/lib/analytics/staff-visit';
import { isPlatformBoxIp } from '@/lib/analytics/box-ip';
import { classifyPageHit } from '@/lib/analytics/visit-class';
import { stripPathToken, stripUrlToken } from '@/lib/analytics/token-path';
import { classifyAddressBurst, ENGAGED_DWELL_MS } from '@/lib/analytics/address-burst';
import { kamchatkaDayBounds } from '@/lib/analytics/kamchatka-day';
import { deviceClass } from '@/lib/analytics/visit-sources';
import { pageViewUtm } from '@/lib/analytics/utm';
import { targetStepForPath } from '@/lib/analytics/target-step';
import { handleAiCrawlerReport } from '@/lib/analytics/ai-crawler-report';
import { INTERNAL_REPORT_HEADER } from '@/lib/analytics/internal-report-key';
import { COHORT_WEEK_RE, RETURN_BUCKETS } from '@/lib/analytics/return-visit';

const HitSchema = z.object({
  path:      z.string().min(1).max(500),
  referrer:  z.string().max(500).optional(),
  /** Случайный id визита из sessionStorage: живёт до закрытия вкладки. */
  sessionId: z.string().min(8).max(64).optional(),
  /** Предыдущий путь в этом же визите — ребро карты переходов. */
  fromPath:  z.string().max(500).optional(),
  /** Заход на несуществующий адрес: ошибка поведения, а не просто просмотр. */
  notFound:  z.boolean().optional(),
  /** Маяк PageViewTracker. Нет поля — вызов не из браузера человека. */
  beacon:    z.boolean().optional(),
  /** navigator.webdriver: автоматический браузер сам это сообщает. */
  webdriver: z.boolean().optional(),
  /**
   * Первые метки визита (first-touch, sessionStorage). Длина с запасом:
   * негодную метку отбрасывает очистка, а не отказ всему просмотру.
   */
  utmSource:   z.string().max(300).optional(),
  utmMedium:   z.string().max(300).optional(),
  utmCampaign: z.string().max(300).optional(),
  /** Клик по ссылке в MAX на текущей странице: не новый просмотр, а пометка строки. */
  maxClick:    z.boolean().optional(),
  /** id строки текущего просмотра для пометки клика MAX. */
  viewId:      z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).optional(),
  /** Маркер 404 появился в разметке после отправки просмотра: пометить строку. */
  notFoundFix: z.boolean().optional(),
  /**
   * Экран SOS показал сервис-воркер вместо страницы без сети (/sos#from=…),
   * а не открыл человек (#4944). Принимается только для пути /sos.
   */
  offlineSos:  z.boolean().optional(),
  /**
   * Возврат без идентификатора (#4945): ярлык «через сколько вернулся» и
   * неделя первого визита — только у первого просмотра визита. Дат и
   * идентификатора браузер не присылает. Негодный ярлык отбрасывается сам,
   * а не роняет просмотр: счётчик важнее метки.
   */
  returnBucket: z.enum(RETURN_BUCKETS).optional().catch(undefined),
  cohortWeek:   z.string().regex(COHORT_WEEK_RE).optional().catch(undefined),
});

const hitLimiter = createRateLimiter({ windowMs: 10_000, max: 20 });

export async function POST(req: NextRequest) {
  // Доклад прокси start.js об ответе сервера (срез ИИ-краулеров, 21.12).
  // Идёт через уже публичный приём hit, чтобы не открывать новый публичный путь.
  if (req.headers.has(INTERNAL_REPORT_HEADER)) return handleAiCrawlerReport(req);
  // Базовая защита от флуда (ботов она не отсекает — для них ниже is_bot)
  const ip = getClientIp(req.headers);
  if (!hitLimiter.check(ip)) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }

  let body: unknown;
  try { body = await req.json(); }
  catch { return NextResponse.json({ ok: false }, { status: 400 }); }

  const parsed = HitSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });

  // Ключ из адреса (/vote/<токен>) в аналитику не пишется — и от старого клиента тоже.
  const path = stripPathToken(parsed.data.path);
  const referrer = stripUrlToken(parsed.data.referrer);
  const fromPath = stripPathToken(parsed.data.fromPath);
  const { sessionId, notFound } = parsed.data;

  // Не трекаем системные и админские пути
  if (path.startsWith('/api/') || path.startsWith('/_next/') || path.startsWith('/hub/admin')) {
    return NextResponse.json({ ok: true });
  }

  // Поздний маркер 404: поправить строку, нового просмотра не создавать.
  // Строка правится, только если она принадлежит этому же посетителю
  // (ревью безопасности 21.12): id последовательный, и без этой проверки
  // чужой просмотр можно было пометить 404 подбором viewId.
  if (parsed.data.notFoundFix === true) {
    if (parsed.data.viewId !== undefined) {
      await markOwnView(
        `UPDATE page_views SET is_not_found = TRUE
          WHERE id = $1 AND path = $2
            AND visitor_hash = ANY($3::text[])`,
        [String(parsed.data.viewId), path, ownVisitorHashes(req)],
        'флаг 404 не поправлен',
      );
    }
    return NextResponse.json({ ok: true });
  }

  // Клик MAX: пометить строку просмотра, нового просмотра не создавать.
  // Страницы тура, заявки и Кузьмича уже несут свой шаг — клик дописывается
  // к нему через «+» (tour+max), а не теряется. Повторный клик не дублирует.
  // Принадлежность строки — как у поправки 404.
  if (parsed.data.maxClick === true) {
    if (parsed.data.viewId !== undefined) {
      await markOwnView(
        `UPDATE page_views
            SET target_step = CASE
              WHEN target_step IS NULL OR target_step = '' THEN 'max'
              WHEN 'max' = ANY(string_to_array(target_step, '+')) THEN target_step
              ELSE target_step || '+max'
            END
          WHERE id = $1 AND path = $2
            AND visitor_hash = ANY($3::text[])`,
        [String(parsed.data.viewId), path, ownVisitorHashes(req)],
        'клик MAX не отмечен',
      );
    }
    return NextResponse.json({ ok: true });
  }

  const utmSource = pageViewUtm(parsed.data.utmSource);
  const utmMedium = pageViewUtm(parsed.data.utmMedium);
  const utmCampaign = pageViewUtm(parsed.data.utmCampaign);
  const targetStep = targetStepForPath(path);

  const userAgent = req.headers.get('user-agent') ?? '';
  const cookie = req.headers.get('cookie');

  // Суточный хэш посетителя вместо сырых IP/UA (152-ФЗ) — считаем
  // уникальных за день, длинного профиля не строим by design
  const hash = visitorHash(
    ip,
    userAgent,
    currentDay(),
    process.env.CRON_SECRET ?? 'vedar',
  );

  // Строку бота и своего НЕ выбрасываем, а помечаем. «Люди» на витрине —
  // audience person: не бот, не ИИ-краулер, не свой, и маяк был.
  // Адрес для «свой» — только если заголовок его назвал. Нет заголовка —
  // не коробка (getClientIp подставил бы 127.0.0.1 всем таким запросам).
  const trustedIp = getTrustedClientIpOrNull(req.headers);
  const classified = classifyPageHit({
    userAgent,
    webdriver: parsed.data.webdriver === true,
    clientBeacon: parsed.data.beacon === true,
    own: isSelfVisit(req.headers.get('cookie'))
      || await isStaffOwnVisit(cookie)
      || isPlatformBoxIp(trustedIp),
  });
  let isBot = classified.isBot;
  const isSelf = classified.isSelf;
  let audience = classified.audience;

  // Суточный хэш адреса — отдельно от visitor_hash (тот мешает адрес с UA).
  // Нет доверенного адреса — NULL, а не 127.0.0.1: запасной адрес лимита
  // склеил бы всех без заголовка в один «адрес».
  const bounds = kamchatkaDayBounds();
  const salt = process.env.CRON_SECRET ?? 'vedar';
  const addressHash = trustedIp ? ipHash(trustedIp, bounds.day, salt) : null;
  const stats = addressHash ? await addressDayStats(addressHash, bounds.start, bounds.end, sessionId ?? null) : null;
  const address = stats
    ? classifyAddressBurst({
        isBot,
        isSelf,
        priorHits: stats.hits,
        priorInteraction: stats.interaction,
        fromPath,
      })
    : null;
  let anomaly = false;
  if (address?.anomaly) {
    isBot = true;
    audience = 'bot';
    anomaly = true;
  }

  // Класс устройства (mobile / tablet / desktop) — не сам UA (152-ФЗ).
  // Боту класс не пишем: иначе автопроверка с компьютера попадает в «компьютер».
  const device = isBot ? null : deviceClass(userAgent);
  const base = [path, referrer ?? null, hash, sessionId ?? null, fromPath ?? null, isBot, notFound === true, isSelf];

  // Метки и целевой шаг — новые колонки (миграция 1565). Нет их — 42703, и
  // просмотр пишется прежним составом ниже: счётчик важнее меток.
  let res = await pool.query<{ id: string }>(
    `INSERT INTO page_views (path, referrer, visitor_hash, session_id, from_path, is_bot, is_not_found, is_self, device, ua_family, client_beacon, ip_hash, anomaly_bot, utm_source, utm_medium, utm_campaign, target_step)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     RETURNING id`,
    [...base, device, classified.family, parsed.data.beacon === true, addressHash, anomaly, utmSource, utmMedium, utmCampaign, targetStep],
  ).catch((e: { code?: string; message?: string }) => {
    if (e?.code === '42703') return undefined;
    console.error('[analytics/hit] запись с метками не удалась:', e?.code ?? 'нет SQLSTATE', (e?.message ?? '').slice(0, 200));
    return null;
  });
  if (res === undefined) res = await pool.query<{ id: string }>(
    `INSERT INTO page_views (path, referrer, visitor_hash, session_id, from_path, is_bot, is_not_found, is_self, device, ua_family, client_beacon, ip_hash, anomaly_bot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id`,
    [...base, device, classified.family, parsed.data.beacon === true, addressHash, anomaly],
  ).catch((e: { code?: string; message?: string }) => {
    if (e?.code === '42703') return undefined;
    console.error('[analytics/hit] запись не удалась:', e?.code ?? 'нет SQLSTATE', (e?.message ?? '').slice(0, 200));
    return null;
  });
  // Колонки появляются по одной миграции. Нет ip_hash — пишем класс
  // просмотра как раньше. Нет и его — прежним составом. is_bot и is_self
  // уже выставлены, «люди» не раздуваются.
  if (res === undefined) {
    res = await pool.query<{ id: string }>(
      `INSERT INTO page_views (path, referrer, visitor_hash, session_id, from_path, is_bot, is_not_found, is_self, device, ua_family, client_beacon)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [...base, device, classified.family, parsed.data.beacon === true],
    ).catch((e: { code?: string; message?: string }) => {
      if (e?.code === '42703') return undefined;
      console.error('[analytics/hit] запись без хэша адреса не удалась:', e?.code ?? 'нет SQLSTATE', (e?.message ?? '').slice(0, 200));
      return null;
    });
  }
  if (res === undefined) {
    res = await pool.query<{ id: string }>(
      `INSERT INTO page_views (path, referrer, visitor_hash, session_id, from_path, is_bot, is_not_found, is_self, device)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [...base, device],
    ).catch((e: { code?: string; message?: string }) => {
      if (e?.code === '42703') return undefined;
      console.error('[analytics/hit] запись без семейства не удалась:', e?.code ?? 'нет SQLSTATE', (e?.message ?? '').slice(0, 200));
      return null;
    });
  }
  if (res === undefined) {
    res = await pool.query<{ id: string }>(
      `INSERT INTO page_views (path, referrer, visitor_hash, session_id, from_path, is_bot, is_not_found, is_self)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      base,
    ).catch((e: { code?: string; message?: string }) => {
      console.error('[analytics/hit] запись прежним составом не удалась:', e?.code ?? 'нет SQLSTATE', (e?.message ?? '').slice(0, 200));
      return null;
    });
  }

  // Всплеск метит строки адреса, у визита которых нет взаимодействия;
  // взаимодействие снимает метку только своего визита. Короткое время на
  // странице трекер шлёт сам при уходе — это не взаимодействие.
  // Бота по адресу браузера (is_bot без anomaly_bot) и свой заход не трогает
  // ни то, ни другое.
  const reclass = res && addressHash ? address?.reclass ?? null : null;
  const releaseSession = reclass === 'release' ? sessionId ?? null : null;
  if (reclass === 'burst' || releaseSession) {
    const sql = reclass === 'burst'
      ? `UPDATE page_views AS p
            SET is_bot = TRUE, anomaly_bot = TRUE
          WHERE p.ip_hash = $1
            AND NOT p.is_self
            AND NOT p.is_bot
            AND p.created_at >= $2
            AND p.created_at < $3
            AND p.from_path IS NULL
            AND (p.dwell_ms IS NULL OR p.dwell_ms < $4)
            AND NOT EXISTS (
              SELECT 1 FROM page_views AS seen
               WHERE seen.ip_hash = p.ip_hash
                 AND seen.session_id = p.session_id
                 AND seen.created_at >= $2
                 AND seen.created_at < $3
                 AND (seen.from_path IS NOT NULL OR seen.dwell_ms >= $4)
            )`
      : `UPDATE page_views
            SET is_bot = FALSE, anomaly_bot = FALSE
          WHERE ip_hash = $1
            AND anomaly_bot
            AND NOT is_self
            AND created_at >= $2
            AND created_at < $3
            AND session_id = $4`;
    const params = reclass === 'burst'
      ? [addressHash, bounds.start, bounds.end, ENGAGED_DWELL_MS]
      : [addressHash, bounds.start, bounds.end, releaseSession];
    await pool.query(sql, params).catch((e: { code?: string }) => {
      if (e?.code === '42703') return;
      console.error('[analytics/hit] метка адреса не обновлена:', e?.code ?? 'нет SQLSTATE');
    });
  }

  // Показ SOS вместо страницы без сети — пометка строки, а не новый просмотр.
  // Нет колонки (миграция 1661 не накатана) — просмотр уже записан, метки нет.
  const newId = res?.rows[0]?.id ?? null;
  if (newId && parsed.data.offlineSos === true && isSosPath(path)) {
    await pool.query(`UPDATE page_views SET via_offline_sos = TRUE WHERE id = $1`, [newId])
      .catch((e: { code?: string; message?: string }) => {
        console.error('[analytics/hit] метка SOS без сети не записана:', e?.code ?? 'нет SQLSTATE', (e?.message ?? '').slice(0, 200));
      });
  }

  // Ярлык возврата — пометка той же строки (миграция 1662). Нет колонок —
  // просмотр уже записан, ярлыка нет, и это пишется в лог.
  if (newId && parsed.data.returnBucket) {
    await pool.query(`UPDATE page_views SET return_bucket = $2, cohort_week = $3 WHERE id = $1`,
      [newId, parsed.data.returnBucket, parsed.data.cohortWeek ?? null])
      .catch((e: { code?: string; message?: string }) => {
        console.error('[analytics/hit] ярлык возврата не записан:', e?.code ?? 'нет SQLSTATE', (e?.message ?? '').slice(0, 200));
      });
  }

  return NextResponse.json({ ok: true, id: newId, audience });
}

/** Экран SOS: только сюда сервис-воркер переадресует без сети. */
function isSosPath(path: string): boolean {
  return path.split('?')[0].split('#')[0].replace(/\/+$/, '') === '/sos';
}

function sqlState(e: unknown): string {
  if (typeof e === 'object' && e && 'code' in e && typeof (e as { code?: unknown }).code === 'string') {
    return (e as { code: string }).code;
  }
  return 'нет SQLSTATE';
}

/**
 * Сколько просмотров этого адреса уже лежит в камчатских сутках и было ли
 * взаимодействие в ЭТОМ визите. Без sessionId визит — одна новая строка,
 * прежнего взаимодействия у неё нет. null — колонки ещё нет или запрос не
 * выполнился: порог не выдумываем.
 */
async function addressDayStats(
  hash: string,
  start: Date,
  end: Date,
  session: string | null,
): Promise<{ hits: number; interaction: boolean } | null> {
  try {
    const res = await pool.query<{ hits: number | string; interaction: unknown }>(
      `SELECT COUNT(*)::int AS hits,
              COALESCE(bool_or(session_id = $4 AND (from_path IS NOT NULL OR dwell_ms >= $5)), FALSE) AS interaction
         FROM page_views
        WHERE ip_hash = $1
          AND created_at >= $2
          AND created_at < $3`,
      [hash, start, end, session, ENGAGED_DWELL_MS],
    );
    const hits = Number(res.rows[0]?.hits);
    if (!Number.isFinite(hits)) return null;
    const interaction = res.rows[0]?.interaction;
    return { hits, interaction: interaction === true || interaction === 't' || interaction === 'true' };
  } catch (e) {
    const code = sqlState(e);
    if (code !== '42703') console.error('[analytics/hit] сутки адреса не прочитаны:', code);
    return null;
  }
}

/**
 * Суточные хэши посетителя этого запроса: сегодняшние сутки UTC и вчерашние —
 * поправка 404 или клик MAX могут прийти сразу после смены суток, когда строка
 * просмотра записана ещё вчерашним хэшем.
 */
function ownVisitorHashes(req: NextRequest): string[] {
  const ip = getClientIp(req.headers);
  const ua = req.headers.get('user-agent') ?? '';
  const salt = process.env.CRON_SECRET ?? 'vedar';
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return [visitorHash(ip, ua, currentDay(now), salt), visitorHash(ip, ua, currentDay(yesterday), salt)];
}

/**
 * Поправка уже записанной строки просмотра (404, клик MAX). Условие запроса
 * требует совпадения visitor_hash с хэшем этого запроса
 * (ревью безопасности 21.12): чужая строка по подобранному viewId не меняется.
 * Колонки ещё нет — 42703, просмотр важнее пометки.
 */
async function markOwnView(sql: string, params: unknown[], what: string): Promise<void> {
  await pool.query(sql, params).catch((e: { code?: string }) => {
    if (e?.code === '42703') return;
    console.error(`[analytics/hit] ${what}:`, e?.code ?? 'нет SQLSTATE');
  });
}
