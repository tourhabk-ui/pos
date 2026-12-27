/**
 * Какие сигналы разведки показать модели (22.12, слово владельца «Свежие новости»).
 *
 * ── Повод ─────────────────────────────────────────────────────────────────
 *
 * Монитор разведки (lib/services/intelligence-monitor.service.ts) собирает по
 * домену около сорока сигналов, а модели отдавал первые двенадцать. Первыми в
 * списке стояли пять результатов поиска по тому же неизменному запросу, затем
 * записи первой ленты. Логи 03.12–22.12: 40 прогонов по 128 сигналов, находок
 * две. Модель три недели смотрела почти одно и то же и честно отвечала «не
 * применимо», а записи остальных лент до неё не доходили вовсе.
 *
 * ── Правило ───────────────────────────────────────────────────────────────
 *
 * 1. Что модель уже видела в прошлых прогонах — не показывается снова.
 *    «Видела» значит: прогон дошёл до вердикта модели (находка или «не
 *    применимо»). Немота и битый ответ вердиктом не считаются — такие
 *    сигналы покажутся снова.
 * 2. Из нового берётся поровну с каждого источника: по одной записи с каждой
 *    ленты по кругу, в порядке самой ленты (свежие сверху). Так одна лента или
 *    поиск не занимают все места.
 * 3. Нового нет — модель не зовём и называем исход словами: «всё уже видено»
 *    — не то же, что «модель посмотрела и не нашла» (§4.0).
 *
 * Модуль чистый: память прошлых прогонов читает и пишет сервис.
 */

export interface SignalLike {
  title: string;
  url: string;
  snippet: string;
  source: string;
  /**
   * Адрес ленты. `source` — только хост, а у одного хоста лент бывает
   * несколько (Habr: ИИ и машинное обучение). Нет адреса — делим по `source`.
   */
  feed?: string;
}

/** Сколько сигналов домена уходит модели за прогон — как было до правки. */
export const MODEL_SIGNAL_LIMIT = 12;

/**
 * Сколько адресов помнить на домен. Сорок сигналов за прогон, четыре прогона в
 * сутки: 400 — около двух с половиной суток полного сбора. Запись, выпавшая из
 * ленты, к тому времени уже не вернётся; запись, оставшаяся в ленте дольше,
 * будет показана модели повторно — это допустимо, не скрыто.
 */
export const SEEN_URLS_KEEP = 400;

const TRACKING_PARAM = /^(utm_|fbclid$|gclid$|yclid$|mc_|ref$|ref_src$)/i;

/**
 * Один адрес — одна запись, как бы его ни пометили. Хвост `#…`, метки
 * рекламы и конечный слэш на сравнение не влияют. Не разобрался как адрес —
 * сравнивается строкой как есть.
 */
export function normalizeSignalUrl(url: string): string {
  const raw = url.trim();
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const name of [...u.searchParams.keys()]) {
      if (TRACKING_PARAM.test(name)) u.searchParams.delete(name);
    }
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
    const query = u.searchParams.toString();
    return `${u.protocol}//${u.host.toLowerCase()}${path}${query ? `?${query}` : ''}`;
  } catch {
    return raw;
  }
}

export interface FreshPick<T extends SignalLike> {
  /** Что отдать модели: не больше limit, поровну с источников. */
  picked: T[];
  /** Новых (не виденных) сигналов было всего, до среза по limit. */
  fresh: number;
  /** Сколько сигналов отсеяно как уже виденные. */
  repeated: number;
}

export function pickFreshSignals<T extends SignalLike>(
  signals: readonly T[],
  seen: ReadonlySet<string>,
  limit = MODEL_SIGNAL_LIMIT,
): FreshPick<T> {
  const taken = new Set<string>();
  const bySource = new Map<string, T[]>();
  let repeated = 0;
  let fresh = 0;

  for (const s of signals) {
    const key = normalizeSignalUrl(s.url);
    if (taken.has(key)) continue; // дубль внутри прогона — не повтор и не новое
    taken.add(key);
    if (seen.has(key)) { repeated++; continue; }
    fresh++;
    const origin = s.feed ?? s.source;
    const list = bySource.get(origin);
    if (list) list.push(s);
    else bySource.set(origin, [s]);
  }

  const queues = [...bySource.values()];
  const picked: T[] = [];
  for (let round = 0; picked.length < limit; round++) {
    let any = false;
    for (const q of queues) {
      if (round < q.length) {
        any = true;
        picked.push(q[round]);
        if (picked.length >= limit) break;
      }
    }
    if (!any) break;
  }

  return { picked, fresh, repeated };
}

/**
 * Память после прогона: показанное сейчас — в начало, старое — следом, без
 * дублей, не больше keep адресов.
 */
export function mergeSeenUrls(
  previous: readonly string[],
  shown: readonly SignalLike[],
  keep = SEEN_URLS_KEEP,
): string[] {
  const out: string[] = [];
  const has = new Set<string>();
  for (const url of [...shown.map((s) => normalizeSignalUrl(s.url)), ...previous]) {
    if (has.has(url)) continue;
    has.add(url);
    out.push(url);
    if (out.length >= keep) break;
  }
  return out;
}

/** Разбор сохранённого значения памяти: что угодно, кроме списка строк, — пусто. */
export function readSeenUrls(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const urls = (value as { urls?: unknown }).urls;
  if (!Array.isArray(urls)) return [];
  return urls.filter((u): u is string => typeof u === 'string');
}
