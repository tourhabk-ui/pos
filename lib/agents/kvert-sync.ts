/**
 * KVERT ACC sync — тянет авиационные цветовые коды вулканов из KVERT VONA
 * и пишет в volcano_status (migration 728). Смена авиационного кода (не повтор того же цвета) дополнительно уходит в external_alerts — иначе Scout Digest не видит VONA в разделе «Камчатка». Сопоставляет вулкан с точкой
 * places (location_type='volcano') по русскому имени.
 *
 * Сетевая выборка идёт с прод-сервера (российский IP Timeweb — KVERT доступен;
 * с других IP отдаёт 403). Парсинг — в lib/services/kvert-vona.ts (чистый, тестируемый).
 *
 * Источник настраивается через env KVERT_VONA_URL (дефолт — лента VONA KVERT).
 *
 * ДОМЕН СМЕНИЛСЯ (01.08.2026): старый www.kscnet.ru/ivs/kvert отдаёт 404 —
 * KVERT переехал на kvert.febras.net (тот же путь /van/index.php?type=). Крон
 * падал подряд с 26.07 именно из-за мёртвого домена. Путь и параметр type
 * сохранены прежними; если новый домен на type=3 отдаст не VONA, парсер
 * упадёт громко (502, fetched:0) — как сейчас, без регресса, а диагностика
 * (source_type/source_sample) покажет, что пришло. Ручной путь (setVolcanoAcc
 * через PATCH /api/admin/safety/kvert-sync) работает независимо.
 */

import { pool } from '@/lib/db-pool';
import { parseVonaFeed, parseAccSummary, parseActivitySections, normalizeVolcanoName, latestVonaNumber, type AccColor, type ParsedVona } from '@/lib/services/safety/kvert-vona';
import { buildKvertColorAlert, isAccColor, kvertAlertIdPrefix } from '@/lib/services/safety/kvert-color-alerts';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { saveEvent } from '@/lib/services/safety/seismic-parser';
import { describeActivityRu, describeVonaRu } from '@/lib/services/safety/kvert-activity-ru';
import { brightDataFetch, brightDataAvailable } from '@/lib/services/ingest/brightdata-unlocker';
import {
  buildVolcanoIndex, matchVolcanoPlace, type VolcanoIndex,
} from '@/lib/services/safety/volcano-match';

/**
 * Лента кодов, английская версия.
 *
 * `lend=en` — не косметика. Русская версия той же страницы отдаётся в
 * однобайтовой кодировке, и разбор развалился бы молча: цветовые слова
 * (латиница) продолжали бы находиться, а имена вулканов — нет, то есть синк
 * отчитался бы разобранной пустотой вместо явного отказа. Именно так эта
 * страница и выглядела в пробе 10.08: шесть ORANGE и восемь YELLOW при нуле
 * найденных имён. Английская версия снимает вопрос кодировки целиком и не
 * зависит от того, какой язык сайт решит отдать по умолчанию.
 */
const DEFAULT_KVERT_URL = 'http://kvert.febras.net/van/index.php?type=3&lend=en';

/**
 * Лента отдельных бюллетеней VONA. Недельная сводка (type=3) выходит раз в
 * неделю, а между ней KVERT выпускает VONA по каждому событию: выброс пепла,
 * смена кода. 08.10 у всех вулканов стояло «6 дней назад», а понижение
 * Чикурачки до зелёного 05.10 не дошло вовсе — читалась только сводка.
 */
const VONA_LIST_URL = 'http://kvert.febras.net/van/index.php?type=6&lend=en';
const vonaUrl = (n: number) => `http://kvert.febras.net/van/?vn=${n}&lend=en`;
/** Последний бюллетень ленты: какой он и за какое время. */
export interface VonaLatest { number: number; issuedAt: string; volcano: string }
/** Не больше стольких выпусков назад за прогон: страница бюллетеня весит ~2 МБ. */
const VONA_MAX_BACK = 8;

async function fetchText(url: string): Promise<string | null> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'TourHabKamchatka/1.0 (safety monitoring)' },
    signal: AbortSignal.timeout(20_000),
  });
  return res.ok ? res.text() : null;
}

/**
 * Бюллетени VONA новее `since`, по одному последнему на вулкан.
 *
 * Лента показывает целиком только последний бюллетень и цитирует его номер
 * (`?vn=163`); прежние лежат по своим номерам. Идём назад, пока бюллетень не
 * окажется старше сводки: старше — значит сводка его уже учла.
 */
export async function fetchVonaSince(
  since: Date | null,
  get: (url: string) => Promise<string | null> = fetchText,
): Promise<{ latest: number; latestIssued: VonaLatest | null; read: number; failed: number[]; truncated: boolean; items: (ParsedVona & { sourceUrl: string })[] }> {
  const list = await get(VONA_LIST_URL);
  if (!list) throw new Error('лента VONA не ответила');
  const latest = latestVonaNumber(list);
  const items: (ParsedVona & { sourceUrl: string })[] = [];
  // Страница ответила, а номера на ней нет — сменилась вёрстка. До 24.12 это
  // был `read: 0` при зелёном прогоне, неотличимый от «нового нет» (#4541).
  if (latest == null) throw new Error('на странице ленты VONA нет номера последнего бюллетеня');
  let latestIssued: VonaLatest | null = null;

  let read = 0;
  // Номера, которые не прочитались: один недоступный выпуск не отменяет
  // остальные, но и не исчезает молча — он назван в ответе синка.
  const failed: number[] = [];
  let reachedOlder = false;
  for (let n = latest; n > 0 && n > latest - VONA_MAX_BACK; n--) {
    // Последний бюллетень уже на странице ленты — второй раз не качаем.
    let page: string | null = list;
    if (n !== latest) {
      try {
        page = await get(vonaUrl(n));
      } catch (err) {
        console.error(`[kvert-sync] VONA ${n}:`, err instanceof Error ? err.message : String(err));
        page = null;
      }
    }
    if (!page) { failed.push(n); continue; }
    const v = parseVonaFeed(page)[0];
    // Не разобран или без даты — «новее» о нём не сказать: это непрочитанный
    // выпуск, а не отсутствующий.
    if (!v || !v.observedAt) { failed.push(n); continue; }
    read++;
    if (n === latest) latestIssued = { number: n, issuedAt: v.observedAt.toISOString(), volcano: v.nameRu ?? v.volcanoName };
    if (since && v.observedAt <= since) { reachedOlder = true; break; }
    items.push({ ...v, sourceUrl: vonaUrl(n) });
  }
  if (read === 0) throw new Error(`ни один бюллетень VONA не разобран (последний номер ${latest})`);
  // Потолок дошёл раньше, чем бюллетень старше сводки: дальше не смотрели,
  // и у вулкана, чей последний выпуск глубже, останется код сводки. Это
  // сказано в ответе, а не выдано за «больше бюллетеней не было».
  const truncated = !reachedOlder && latest - VONA_MAX_BACK > 0;
  return { latest, latestIssued, read, failed, truncated, items };
}

/**
 * Свести сводку и бюллетени: по каждому вулкану — более свежее наблюдение.
 * Бюллетень без даты сводку не перебивает: «новее» о нём не сказать.
 */
export function mergeVonaOverSummary<T extends ParsedVona>(summary: T[], vonas: T[]): { merged: T[]; applied: string[] } {
  const bySlug = new Map<string, T>();
  const rest: T[] = [];
  for (const v of summary) {
    if (v.nameSlug) bySlug.set(v.nameSlug, v); else rest.push(v);
  }
  const applied: string[] = [];
  // Бюллетени идут от нового к старому: первый по вулкану — последний.
  const seen = new Set<string>();
  for (const v of vonas) {
    if (!v.nameSlug || !v.observedAt || seen.has(v.nameSlug)) continue;
    seen.add(v.nameSlug);
    const cur = bySlug.get(v.nameSlug);
    if (!cur || !cur.observedAt || v.observedAt > cur.observedAt) {
      bySlug.set(v.nameSlug, v);
      applied.push(v.volcanoName);
    }
  }
  return { merged: [...bySlug.values(), ...rest], applied };
}

type ActivitySection = ReturnType<typeof parseActivitySections>[number];

/**
 * Что пишется в запись вулкана: высота пепла, русская фраза, английская
 * улика происхождения, адрес источника.
 *
 * Высота на экране читается как «пепел до N км», и по ней же считает риск
 * `danger-analyst`. Для Шивелуча там стоит предупреждение недельной сводки:
 * «взрывы до 12 км возможны в любое время» — постоянная оговорка KVERT при
 * оранжевом коде. Бюллетень называет наблюдённый выброс («облако до 6,5
 * км»). Подставить его вместо предупреждения значило бы показать угрозу
 * почти вдвое меньше, чем говорит сам KVERT. Поэтому:
 *  - код бюллетеня тот же, что в сводке — предупреждение сводки в силе:
 *    высота большая из двух, в тексте обе фразы, каждая со своей цифрой;
 *  - код сменился — описание сводки писалось для другого кода и устарело
 *    целиком: только бюллетень.
 * Код сравнивается с цветом СВОДКИ, а не с полем «прежний код» бюллетеня:
 * этого поля может не быть, а сводка — то, что описание и писало.
 */
export function composeVolcanoRecord(p: {
  v: ParsedVona;
  vonaSource: string | null;
  weeklyColor: AccColor | null;
  section: ActivitySection | undefined;
}): { ashHeightM: number | null; summary: string | null; activityLevel: string | null; sourceUrl: string | null } {
  const { v, vonaSource, weeklyColor } = p;
  if (vonaSource == null) {
    const sec = p.section;
    // Подробности ДОПОЛНЯЮТ, а не переписывают: у блоков VONA свои высота и
    // текст, и они точнее — там источник говорит про конкретный выброс.
    const ashHeightM = (v.ashHeightM ?? sec?.ashHeightM ?? null);
    // На экран идёт русская фраза, собранная разговорником из формул выпуска;
    // английский оригинал остаётся в activity_level как улика происхождения.
    const summary = v.summary
      ?? (sec ? describeActivityRu({ hazardEn: sec.hazardEn, activityEn: sec.activityEn, ashHeightM }) : null);
    return {
      ashHeightM,
      summary,
      activityLevel: (sec?.hazardEn ?? v.summary)?.slice(0, 200) ?? null,
      sourceUrl: sec?.sourceUrl ?? null,
    };
  }

  const sameCode = weeklyColor != null && weeklyColor === v.color;
  const sec = sameCode ? p.section : undefined;
  const weeklyAsh = sec?.ashHeightM ?? null;
  const ashHeightM = v.ashHeightM != null && weeklyAsh != null
    ? Math.max(v.ashHeightM, weeklyAsh)
    : (v.ashHeightM ?? weeklyAsh);
  // Фраза сводки — со СВОЕЙ цифрой: формула «возможны в любое время» с
  // наблюдённой высотой бюллетеня сказала бы то, чего KVERT не говорил.
  const weeklyRu = sec
    ? describeActivityRu({ hazardEn: sec.hazardEn, activityEn: sec.activityEn, ashHeightM: weeklyAsh })
    : null;
  const summary = [weeklyRu, describeVonaRu(v)].filter(Boolean).join(' ') || null;
  return {
    ashHeightM,
    summary,
    activityLevel: v.summary?.slice(0, 200) ?? null,
    sourceUrl: vonaSource,
  };
}

export interface KvertSyncResult {
  fetched: number;    // распознано VONA-блоков
  /**
   * Сколько вулканов получили подробности из разделов активности выпуска
   * (высота пепла, текст). Отдельно от `fetched`: коды могут разбираться, а
   * разделы — нет, и тогда экран покажет цвет без слов. Молчание об этом
   * означало бы, что мы не заметили половины поломки.
   */
  detailed?: number;
  upserted: number;   // записано в volcano_status
  matched: number;    // сопоставлено с точкой places
  unmatched: string[]; // имена вулканов без привязки к точке
  /**
   * ПОЧЕМУ не привязался — по именам. Раньше все четыре причины сливались в
   * один список, и «в каталоге нет места» было неотличимо от «упал upsert».
   * Чинятся они в разных местах, поэтому и названы порознь (§4.0).
   */
  unmatched_reasons?: {
    /** Имя из KVERT не в таблице алиасов — не знаем, как оно по-русски. */
    unknown_name: string[];
    /** Алиас есть, места в каталоге нет. Пробел каталога, а не синка. */
    no_place: string[];
    /** Основа совпала с несколькими точками: гадать нельзя. */
    ambiguous: string[];
    /** Запись в базу не удалась. Это отказ, а не отсутствие места. */
    failed: string[];
  };
  /**
   * Лента отдельных бюллетеней VONA (type=6): сколько свежее сводки
   * разобрано и у скольких вулканов они перебили код сводки. `error` —
   * лента не прочиталась; сводка при этом записывается как раньше.
   */
  vona?: { latest: number | null; latestIssued?: VonaLatest | null; read: number; newer: number; applied: string[]; failed: number[]; truncated?: boolean; error?: string };
  /** Точек-вулканов в каталоге. Ноль — сопоставлять не с чем, и это отказ. */
  places_indexed?: number;
  /** Каким путём получены данные: 'direct' (прямой fetch) или 'brightdata' (Unlocker-фолбэк). */
  via?: string;
  /** Диагностика при fetched=0: сколько байт отдал источник. */
  source_bytes?: number;
  /** Диагностика при fetched=0: Content-Type ответа — сразу видно HTML это или текст. */
  source_type?: string | null;
  /** Диагностика при fetched=0: сырое начало ответа — видно, что пришло вместо VONA. */
  source_sample?: string;
  /**
   * Сколько новых строк попало в external_alerts из-за смены авиакода
   * (повтор того же цвета не считается). Отдельно от upserted: цвет в
   * volcano_status мог обновиться, а алерт для разведки — нет.
   */
  alerts_inserted?: number;
  /** Вулканы, чьё событие о смене кода записано без зоны: их нет в карте зон. */
  alerts_unzoned?: string[];
}

/**
 * Указатель «основа имени → точка каталога», собираемый ОДИН раз за прогон.
 *
 * Прежде на каждый из 68 вулканов шёл отдельный запрос с префиксным ILIKE, и
 * он не находил почти ничего: в каталоге записи называются «Вулкан Горелый»,
 * а искалось имя, НАЧИНАЮЩЕЕСЯ с «Горелый». Разбор — в volcano-match.ts.
 *
 * Пустой указатель — не повод продолжать молча: без каталога сопоставлять
 * не с чем, и это надо сказать вызывающему (§4.0), а не отчитаться нулём
 * совпадений, который выглядит как «вулканы не совпали».
 */
export async function loadVolcanoIndex(): Promise<VolcanoIndex> {
  const { rows } = await pool.query<{ ark_id: string; name: string }>(
    `SELECT ark_id::text AS ark_id, name FROM places
      WHERE location_type = 'volcano' AND ark_id IS NOT NULL
        AND merged_into_id IS NULL`,
  );
  return buildVolcanoIndex(rows.map((r) => ({ arkId: r.ark_id, name: r.name })));
}

/** UPSERT одной записи по name_normalized. Идемпотентно. */
async function upsertStatus(params: {
  slug: string;
  volcanoName: string;
  nameRu: string | null;
  placeArkId: string | null;
  color: AccColor;
  activityLevel: string | null;
  ashHeightM: number | null;
  summary: string | null;
  sourceUrl: string | null;
  observedAt: Date | null;
}): Promise<void> {
  await pool.query(
    `INSERT INTO volcano_status
       (place_ark_id, volcano_name, name_normalized, aviation_color_code,
        activity_level, ash_height_m, summary, source_url, source_name, observed_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'KVERT', $9, NOW())
     ON CONFLICT (name_normalized) DO UPDATE SET
       place_ark_id        = COALESCE(EXCLUDED.place_ark_id, volcano_status.place_ark_id),
       volcano_name        = EXCLUDED.volcano_name,
       aviation_color_code = EXCLUDED.aviation_color_code,
       activity_level      = EXCLUDED.activity_level,
       ash_height_m        = EXCLUDED.ash_height_m,
       summary             = EXCLUDED.summary,
       source_url          = EXCLUDED.source_url,
       observed_at         = EXCLUDED.observed_at,
       updated_at          = NOW()`,
    [
      params.placeArkId, params.volcanoName, params.slug, params.color,
      params.activityLevel, params.ashHeightM, params.summary, params.sourceUrl, params.observedAt,
    ]
  );
}

/** Полный синк: fetch → parse → resolve → upsert. Non-fatal по каждому вулкану. */
/**
 * Текущие авиакоды из volcano_status — чтобы отличить смену цвета от
 * повторной записи того же кода. Ключ — name_normalized (slug).
 */
async function loadAviationColors(): Promise<Map<string, AccColor>> {
  const { rows } = await pool.query<{ name_normalized: string; aviation_color_code: string | null }>(
    `SELECT name_normalized, aviation_color_code FROM volcano_status`,
  );
  const map = new Map<string, AccColor>();
  for (const r of rows) {
    const c = r.aviation_color_code;
    if (isAccColor(c)) {
      map.set(r.name_normalized, c);
    }
  }
  return map;
}

/**
 * Смена цвета (или первый жёлтый/оранжевый/красный) → external_alerts.
 * Ошибка записи алерта не откатывает уже сохранённый volcano_status:
 * код на карточке важнее, чем строка в ленте разведки.
 */
export async function maybeInsertColorAlert(opts: {
  slug: string;
  volcanoName: string;
  prev: AccColor | null;
  next: AccColor;
  sourceUrl: string | null;
  observedAt: Date | null;
  summary: string | null;
  ashHeightM: number | null;
}): Promise<{ inserted: boolean; unzoned: boolean }> {
  const event = buildKvertColorAlert(opts);
  if (!event) return { inserted: false, unzoned: false };
  const unzoned = event.affected_zones.length === 0;
  try {
    const st = await saveEvent(event);
    // Код вернулся к прежнему («красный → зелёный → красный» с той же датой
    // наблюдения): событие с таким id уже есть и погашено сменой кода —
    // вставка его не трогает. Без оживления красный код остался бы без строки.
    const revived = st === 'inserted' ? false : await reviveColorAlert(event);
    // Код сменился — прежнее событие этого вулкана больше не правда. Без
    // этого после «красный → зелёный» строка «красный код» жила в ленте ещё
    // до пяти суток рядом со строкой «зелёный» (23.11).
    await retractPreviousColorAlerts(opts.slug, event.source_id);
    return { inserted: st === 'inserted' || revived, unzoned };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[kvert-sync] ${opts.volcanoName}: алерт в external_alerts не записался:`, msg);
    return { inserted: false, unzoned: false };
  }
}

/**
 * Оживляет погашенное событие о коде: срок — от «сейчас», слова — нынешней
 * смены. Живое событие не трогает (его срок ведёт `saveEvent`). Отметка
 * отправленного пуша остаётся: второй раз тот же код людям не уходит.
 */
export async function reviveColorAlert(event: {
  source_id: string; expires_hours: number; title: string; description: string;
}): Promise<boolean> {
  const r = await pool.query<{ id: string }>(
    `UPDATE external_alerts
        SET expires_at = ${UTC_WALL_NOW_SQL} + make_interval(hours => $2::int),
            title = $3::text,
            description = $4::text
      WHERE external_id = $1::text
        AND expires_at <= ${UTC_WALL_NOW_SQL}
      RETURNING id::text`,
    [event.source_id, event.expires_hours, event.title, event.description],
  );
  return r.rows.length > 0;
}

/**
 * Гасит прежние события о коде вулкана: срок действия сокращается до
 * «сейчас», строка остаётся в базе (приём `retractStaticAlerts` в
 * wildfire-firms). Сравнение по началу `external_id` без LIKE: в имени
 * вулкана бывает подчёркивание, а для LIKE это подстановочный знак.
 */
export async function retractPreviousColorAlerts(slug: string, keepExternalId: string): Promise<number> {
  const prefix = kvertAlertIdPrefix(slug);
  const r = await pool.query<{ id: string }>(
    `UPDATE external_alerts
        SET expires_at = ${UTC_WALL_NOW_SQL}
      WHERE LEFT(external_id, LENGTH($1::text)) = $1::text
        AND external_id <> $2::text
        AND expires_at > ${UTC_WALL_NOW_SQL}
      RETURNING id::text`,
    [prefix, keepExternalId],
  );
  return r.rows.length;
}

export async function syncKvertAcc(): Promise<KvertSyncResult> {
  const url = process.env.KVERT_VONA_URL || DEFAULT_KVERT_URL;

  // Прямой fetch — основной путь (прод РФ IP тянет KVERT сам, бесплатно).
  let text = '';
  let via = 'direct';
  let sourceType: string | null = null;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'TourHabKamchatka/1.0 (safety monitoring)' },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) { text = await res.text(); sourceType = res.headers.get('content-type'); }
  } catch { /* прямой путь недоступен — попробуем Unlocker ниже */ }

  // Два формата ленты, и оба живые. Блоки VONA — исторический; с 28.07.2026
  // KVERT отдаёт недельный выпуск со сводной таблицей кодов. Пробуем сначала
  // VONA (он богаче: высота пепла, предыдущий код, текст), затем сводку.
  // Порядок важен: сводка есть и в тех выпусках, где блоки VONA тоже есть, а
  // терять из-за неё детали не за чем.
  let parsed = parseVonaFeed(text);
  if (parsed.length === 0) parsed = parseAccSummary(text);

  // Фолбэк Bright Data Web Unlocker: только если прямой путь не дал VONA
  // (блок по IP / CAPTCHA / geo-заглушка) И ключ задан. Платный, потому строго
  // резервный — на успешном прямом прогоне не вызывается, кредиты не жжём.
  if (parsed.length === 0 && brightDataAvailable()) {
    const unlocked = await brightDataFetch(url, { country: 'ru', timeoutMs: 30_000 });
    if (unlocked) {
      const vona = parseVonaFeed(unlocked);
      const viaParsed = vona.length > 0 ? vona : parseAccSummary(unlocked);
      if (viaParsed.length > 0) { text = unlocked; parsed = viaParsed; via = 'brightdata'; sourceType = 'brightdata/raw'; }
    }
  }

  if (!text) throw new Error('KVERT недоступен: прямой fetch и Unlocker не дали ответа');
  const result: KvertSyncResult = { fetched: parsed.length, upserted: 0, matched: 0, alerts_inserted: 0, unmatched: [], via };

  // Бюллетени между сводками. Отказ ленты не роняет синк: сводка всё равно
  // пишется, а отказ назван в ответе и в логе — не выдан за «бюллетеней нет».
  // Какие записи прогона взяты из бюллетеня — по самому объекту, а не по
  // имени: у вулкана из сводки и из бюллетеня одно имя, а описания разные.
  const fromVonaUrl = new Map<ParsedVona, string>();
  // Цвет по сводке — до того, как бюллетени её перекроют: по нему решается,
  // в силе ли описание сводки (composeVolcanoRecord).
  const weeklyColor = new Map<string, AccColor>();
  for (const v of parsed) if (v.nameSlug) weeklyColor.set(v.nameSlug, v.color);
  if (parsed.length > 0) {
    const since = parsed.reduce<Date | null>((m, v) => (v.observedAt && (!m || v.observedAt > m) ? v.observedAt : m), null);
    try {
      const vona = await fetchVonaSince(since);
      const { merged, applied } = mergeVonaOverSummary<ParsedVona>(parsed, vona.items);
      for (const v of vona.items) fromVonaUrl.set(v, v.sourceUrl);
      parsed = merged;
      result.vona = { latest: vona.latest, latestIssued: vona.latestIssued, read: vona.read, newer: vona.items.length, applied, failed: vona.failed, truncated: vona.truncated };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[kvert-sync] лента VONA:', msg);
      result.vona = { latest: null, read: 0, newer: 0, applied: [], failed: [], error: msg.slice(0, 200) };
    }
  }

  // Ноль распознанных блоков — это НЕ «сегодня тихо»: KVERT публикует ACC по
  // всем действующим вулканам постоянно. Значит либо страница отдала не то
  // (сменилась вёрстка, ушёл адрес, прилетела заглушка), либо парсер устарел.
  // Прогоны 26-28.07 возвращали fetched: 0 при HTTP 200 и зелёном статусе —
  // слой авиационных кодов стоял мёртвым ровно тогда, когда Шивелуч выбросил
  // пепел на 12 км. Поэтому здесь диагностика: что именно пришло вместо VONA.
  if (parsed.length === 0) {
    result.source_bytes = text.length;
    result.source_type = sourceType;
    // Сырое начало ответа, без попыток «почистить HTML».
    //
    // Сперва тут стояла регулярка, выкусывающая <script>/<style>, и CodeQL
    // дважды показал, почему это тупик: закрывающий тег бывает и «</script >»,
    // и «</script foo>», и догонять его шаблоном можно бесконечно. А главное —
    // фильтровать нечего: для ответа на вопрос «что пришло вместо VONA» первые
    // же символы и есть ответ. «<!DOCTYPE html>» скажет, что это веб-страница,
    // «403 Forbidden» — что нас не пустили, обрывок VONA — что сломался парсер.
    // Управляющие символы схлопываем, чтобы строка читалась в логе.
    result.source_sample = text
      .slice(0, 300)
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Разделы активности того же выпуска: сводка даёт только цвет, а высота
  // пепла и текст лежат ниже, по вулканам (владелец 06.09 — на экране у всех
  // кодов было пусто). Ключ — канонический slug; вулкан без раздела просто
  // остаётся без подробностей.
  const details = new Map<string, ReturnType<typeof parseActivitySections>[number]>();
  for (const sec of parseActivitySections(text)) {
    if (sec.nameSlug && !details.has(sec.nameSlug)) details.set(sec.nameSlug, sec);
  }
  result.detailed = details.size;

  // Указатель каталога — один раз на прогон, а не запрос на каждый вулкан.
  const index = await loadVolcanoIndex();
  const prevColors = await loadAviationColors();
  const reasons = { unknown_name: [] as string[], no_place: [] as string[],
                    ambiguous: [] as string[], failed: [] as string[] };
  result.places_indexed = index.size;

  for (const v of parsed) {
    if (!v.nameSlug || !v.nameRu) {
      // Имени нет в таблице алиасов: по-русски вулкан не назван, и искать в
      // каталоге нечего. Это не «места нет» — это «мы не знаем, чьё место».
      reasons.unknown_name.push(v.volcanoName);
      result.unmatched.push(v.volcanoName);
      continue;
    }
    const m = matchVolcanoPlace(index, v.nameRu);
    const placeArkId = m.kind === 'matched' ? m.arkId : null;
    const rec = composeVolcanoRecord({
      v,
      vonaSource: fromVonaUrl.get(v) ?? null,
      weeklyColor: weeklyColor.get(v.nameSlug) ?? null,
      section: details.get(v.nameSlug),
    });
    try {
      await upsertStatus({
        slug: v.nameSlug,
        volcanoName: v.volcanoName,
        nameRu: v.nameRu,
        placeArkId,
        color: v.color,
        activityLevel: rec.activityLevel,
        ashHeightM: rec.ashHeightM,
        summary: rec.summary,
        sourceUrl: rec.sourceUrl ?? url,
        observedAt: v.observedAt,
      });
      result.upserted++;
      if (m.kind === 'matched') {
        result.matched++;
      } else {
        result.unmatched.push(v.volcanoName);
        if (m.kind === 'ambiguous') {
          // Кандидатов несколько — привязать наугад значит повесить код на
          // соседний конус. Имена кандидатов в отчёте: чинится уточнением.
          reasons.ambiguous.push(`${v.volcanoName} → ${m.candidates.join(' / ')}`);
        } else {
          reasons.no_place.push(`${v.volcanoName} (${v.nameRu})`);
        }
      }
      const prev = prevColors.get(v.nameSlug) ?? null;
      prevColors.set(v.nameSlug, v.color);
      const alert = await maybeInsertColorAlert({
        slug: v.nameSlug,
        volcanoName: v.nameRu,
        prev,
        next: v.color,
        sourceUrl: rec.sourceUrl ?? url,
        observedAt: v.observedAt,
        summary: rec.summary,
        ashHeightM: rec.ashHeightM,
      });
      if (alert.inserted) result.alerts_inserted = (result.alerts_inserted ?? 0) + 1;
      // Вулкана нет в карте зон: событие записано без зоны — это названо, а
      // не спрятано (зону не выдумываем).
      if (alert.unzoned) (result.alerts_unzoned ??= []).push(v.nameRu);
    } catch (err) {
      // Пустой catch здесь превращал отказ записи в «места нет» — а это
      // разные беды и чинятся они в разных местах.
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[kvert-sync] ${v.volcanoName}: запись не удалась:`, msg);
      reasons.failed.push(`${v.volcanoName}: ${msg.slice(0, 120)}`);
      result.unmatched.push(v.volcanoName);
    }
  }

  result.unmatched_reasons = reasons;

  return result;
}

/**
 * Ручная установка цвета одного вулкана (админ). Работает независимо от KVERT-фетча —
 * коды меняются редко, поэтому ручной путь надёжен и доступен сразу.
 */
export async function setVolcanoAcc(params: {
  volcanoName: string;
  color: AccColor;
  ashHeightM?: number | null;
  summary?: string | null;
}): Promise<{ ok: boolean; matched: boolean }> {
  const norm = normalizeVolcanoName(params.volcanoName);
  const slug = norm?.slug ?? params.volcanoName.trim().toLowerCase().replace(/\s+/g, '-');
  const nameRu = norm?.ru ?? params.volcanoName.trim();
  // Тот же указатель, что и у синка: два способа найти место разошлись бы,
  // и ручная правка привязывала бы не туда, куда автоматическая.
  const m = matchVolcanoPlace(await loadVolcanoIndex(), nameRu);
  const placeArkId = m.kind === 'matched' ? m.arkId : null;

  const prevColors = await loadAviationColors();
  const prev = prevColors.get(slug) ?? null;
  const observedAt = new Date();
  await upsertStatus({
    slug,
    volcanoName: params.volcanoName.trim(),
    nameRu,
    placeArkId,
    color: params.color,
    activityLevel: params.summary ?? null,
    ashHeightM: params.ashHeightM ?? null,
    summary: params.summary ?? null,
    sourceUrl: null,
    observedAt,
  });
  await maybeInsertColorAlert({
    slug,
    volcanoName: nameRu,
    prev,
    next: params.color,
    sourceUrl: null,
    observedAt,
    summary: params.summary ?? null,
    ashHeightM: params.ashHeightM ?? null,
  });

  return { ok: true, matched: !!placeArkId };
}
