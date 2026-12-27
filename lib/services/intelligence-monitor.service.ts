/**
 * lib/services/intelligence-monitor.service.ts
 *
 * Automated intelligence monitoring — Вариант Б: идеи для фич.
 * Отслеживаем что делают лидеры travel-AI индустрии и какие паттерны
 * можно внедрить в TourHab.
 *
 * Мониторинг:
 *   1. Travel-AI продукты и фичи (PhocusWire, Skift, HN, PH)
 *   2. AI & Tech — новые модели/паттерны (OpenAI, Anthropic, a16z)
 *   3. Конкуренты — Камчатка, TravelPayouts (Kamgov, RATA, Tourdom)
 *
 * Runs via /api/cron/intelligence every 6 hours.
 * Stores findings in agent_memory (evo agent) and ai_actions_log.
 * Sends critical findings to Telegram immediately.
 *
 * Data sources (all RF-accessible):
 *   - RSS: habr.com, openai.com, huggingface.co, anthropic.com, rata-news.ru, tourprom.ru
 *   - Search: Tavily (if key set), Brave Search (if key set)
 *   - Fallback: RSS-only (zero-cost, zero-key)
 */

import { callAIWithModelDirect } from '@/lib/ai/providers';
import { agentMemory } from '@/lib/agents/memory/agent-memory';
import { knowledgeBase } from '@/lib/agents/memory/agent-knowledge';
import { pool } from '@/lib/db-pool';
import { bridgeMonitorFindings } from '@/lib/agents/evo/intel-bridge';
import { triageActionItems } from '@/lib/agents/intel/action-quality';
import { extractPageLinks } from '@/lib/services/intelligence/page-links';
import { pickFreshSignals, mergeSeenUrls, readSeenUrls, MODEL_SIGNAL_LIMIT } from '@/lib/services/intelligence/fresh-signals';
import {
  judgeEmptyGather, classifyFeedBody, describeFeedBody,
  type GatherCensus, type FeedBodyKind,
} from '@/lib/agents/intel-gather-census';
import type { ChatMessage } from '@/lib/ai/prompts';
import { stripTags } from '@/lib/html/text';

// ── Types ────────────────────────────────────────────────────────────────────

interface RawSignal {
  title:   string;
  url:     string;
  snippet: string;
  source:  string;
  /** Адрес ленты или страницы: у одного хоста их бывает несколько. */
  feed?:   string;
}

/** Hacker News Algolia search result */
interface HNHit {
  objectID: string;
  title: string;
  url: string;
  points: number;
  num_comments: number;
  author: string;
  _highlightResult?: {
    story_text?: { value: string };
  };
}

/** HN Algolia API search response */
interface HNResponse {
  hits: HNHit[];
}

export interface IntelligenceFinding {
  domain:     'ai_tech' | 'travel_industry' | 'competitors' | 'travel_ai';
  summary:    string;
  signals:    RawSignal[];
  urgency:    'critical' | 'notable' | 'informational';
  action_items: string[];
}

export interface IntelligenceReport {
  timestamp:  string;
  domains:    IntelligenceFinding[];
  raw_count:  number;
  duration_ms: number;
  /**
   * Почему домены не набрались. null — набрались, объяснять нечего.
   *
   * Watchdog 23.08: «Intelligence Monitor — 4 прогонов подряд без результата,
   * ПРИЧИНА ПРОПУСКА НЕ ЗАПИСАНА». Это и был дефект: пустой цикл отчитывался
   * `partial` молча, и «сходил впустую» было неотличимо от «сходил и честно
   * не нашёл ничего применимого» — а второе прямо предусмотрено промптом
   * («сказать об этом — правильный ответ, а не провал задачи»).
   */
  skip_reason: IntelligenceSkipReason | null;
  /** Сколько доменов отвалилось. Прежде в историю прогонов писался жёсткий 0. */
  errors_count: number;
  /** Разбор по доменам: сколько каких исходов. Для панели и разбора. */
  outcomes: Record<IntelligenceOutcome, number>;
  /**
   * Довёл ли цикл дело до конца: каждый домен дал вердикт — находку или
   * честное «не применимо». Отсюда статус прогона; по числу находок его
   * считать нельзя, иначе законная тишина выглядит поломкой (06.09).
   */
  conclusive: boolean;
  /**
   * Почему у домена вышло пусто — словами, поимённо.
   *
   * Код называет КЛАСС беды, а чинят конкретную ленту. Тот же довод, по
   * которому 29.08 к отказу судьи разведчика приложили сами утверждения:
   * без содержания причину выбирают гаданием.
   */
  empty_reasons: string[];
}

/**
 * Чем закончился один домен. Различать их обязательно: «модель промолчала» —
 * это провайдер, «ничего применимого» — это правильный ответ модели, и
 * чинятся они в разных местах.
 */
export type IntelligenceOutcome =
  | 'finding'          // домен дал находку
  | 'gather_failed'    // сбор сигналов упал (сеть, источник)
  | 'no_signals'       // источники ответили, но пусто
  | 'model_mute'       // модель не ответила вовсе — провайдер
  | 'model_malformed'  // ответ есть, JSON в нём нет
  | 'nothing_relevant' // модель посмотрела и честно сказала «не применимо»
  // Все собранные сигналы модель уже видела в прошлых прогонах — звать её не
  // за чем (22.12, lib/services/intelligence/fresh-signals.ts). Законная
  // тишина, как и «не применимо», но говорит другое: смотреть было не на что.
  | 'nothing_new';

export type IntelligenceSkipReason = Exclude<IntelligenceOutcome, 'finding'> | 'no_domains_configured';

// ── RSS Sources ──────────────────────────────────────────────────────────────

interface DomainSource {
  label:   string;
  rss:     string[];
  /**
   * Страницы-ленты: источник публикует записи обычным HTML, ленты у него нет
   * (случай Anthropic — замер 06.09). Читаются детерминированным разбором,
   * см. lib/services/intelligence/page-links.ts.
   *
   * `prefix` — путь, под которым лежат записи. У Anthropic он совпадает с
   * путём самой страницы (/news → /news/...), у taaft НЕТ, поэтому он
   * хранится отдельной колонкой, а не выводится из адреса. NULL — «путь
   * самой страницы».
   */
  pages?:  Array<{ url: string; prefix: string | null }>;
  search_query: string;
  ai_filter: string;
}

// ── Hardcoded fallback (used when intelligence_sources table doesn't exist yet) ─

// ── Travel-AI specific RSS/search sources ────────────────────────────────────

/** Skift RSS feed (verified working) */
const SKIFT_RSS = 'https://skift.com/feed/';

/** Product Hunt main feed (Atom, verified working) */
const PRODUCTHUNT_FEED = 'https://www.producthunt.com/feed';

// Mindtrip, Amadeus, PhocusWire, TAAFT-рассылка через Firecrawl (обход
// Cloudflare) сняты 29.11.2026: правило честности — сайты не скрейпим.
// TAAFT остаётся страницей-источником из intelligence_sources (937/938).

/** HN Algolia API base */
const HN_ALGOLIA_API = 'https://hn.algolia.com/api/v1/search';

async function searchHackerNews(query: string): Promise<RawSignal[]> {
  try {
    const url = `${HN_ALGOLIA_API}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=10`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const data = await res.json() as HNResponse;
    return (data.hits ?? []).map((h) => ({
      title: h.title,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      snippet: h._highlightResult?.story_text?.value
        ? stripTags(h._highlightResult.story_text.value, ' ').substring(0, 400)
        : `${h.points} pts · ${h.num_comments} comments · by ${h.author}`,
      source: 'hackernews',
      feed: `hackernews:${query}`, // запросов два — и очереди две
    }));
  } catch {
    return [];
  }
}

// ── Hardcoded fallback (used when intelligence_sources table doesn't exist yet) ─

const FALLBACK_DOMAINS: Record<string, DomainSource> = {
  ai_tech: {
    label: 'AI & Technology',
    rss: [
      'https://habr.com/ru/rss/hub/artificial_intelligence/all/?fl=ru',
      'https://habr.com/ru/rss/hub/machine_learning/all/?fl=ru',
      'https://blog.google/technology/ai/rss/',
      'https://huggingface.co/blog/feed.xml',
      'https://openai.com/blog/rss.xml',
      'https://www.anthropic.com/rss.xml',
    ],
    search_query: 'AI agents travel platform automation LLM 2026',
    ai_filter: `Релевантные для туристической AI-платформы: новые LLM модели (особенно дешёвые/быстрые),
AI-агенты для бизнеса, автоматизация клиентского сервиса, RAG/поиск, мультимодальность,
инструменты для стартапов (Claude, GPT, DeepSeek, Gemini, open-source).
Игнорируй: чисто академические статьи, computer vision без применения к travel, робототехнику.`,
  },
  travel_industry: {
    label: 'Travel Industry',
    rss: [
      'https://rata-news.ru/feed/',
      'https://www.tourprom.ru/news/rss/',
      'https://ator.ru/rss.xml',
      'https://www.atorus.ru/rss/news.xml',
    ],
    search_query: 'туризм Россия Камчатка тренды регулирование 2026 онлайн бронирование',
    ai_filter: `Важно для туристической платформы Камчатки:
- Изменения в законодательстве/лицензировании туроператоров РФ
- Новые тренды внутреннего туризма (Камчатка, Байкал, Алтай)
- Ценовые изменения на авиабилеты в регионы
- Санкционные изменения влияющие на travel-сервисы
- Новые платформы/агрегаторы на российском рынке
Игнорируй: выездной туризм, пляжный отдых Турция/Египет, круизы.`,
  },
  competitors: {
    label: 'Competitors & Market',
    rss: [
      'https://www.kamgov.ru/news/rss',
    ],
    search_query: 'Камчатка туры бронирование explore-kamchatka kam.tours kamchatkaland 2026',
    ai_filter: `Прямые конкуренты TourHab (Камчатка):
- explore-kamchatka.ru — что нового? цены? функции?
- kam.tours — акции, новые маршруты?
- kamchatkaland.ru, kamchatka.guide — изменения?
- Федеральные: Tripster/Sputnik8/Avito Travel — Камчатка раздел
Ищи: новые маршруты, ценовые изменения, технологические фичи, маркетинговые кампании.
Игнорируй: общие новости Камчатского края не связанные с туризмом.`,
  },
  travel_ai: {
    label: 'Travel-AI (Western sources)',
    rss: [
      SKIFT_RSS,      // ✅ verified
      PRODUCTHUNT_FEED, // ✅ verified (main feed, AI filter will pick travel)
    ],
    search_query: 'travel AI agent itinerary planning booking automation 2026',
    ai_filter: `Ты анализируешь travel-tech новости для владельца AI-travel платформы.
Задача: найти новые фичи/паттерны которые можно реализовать у себя.

Для каждой релевантной новости:
1. Что конкретно внедрили? (1-2 предложения)
2. Какую пользовательскую боль это решает?
3. Можно ли это реализовать в Next.js + Claude API + Postgres?
4. Приоритет для нас: высокий / средний / низкий
5. Ссылка на источник

Игнорируй:
- Слияния/поглощения компаний (кроме стратегических сигналов)
- Кадровые новости
- Общие рыночные отчёты без конкретики
- AI-продукты для других отраслей
- Общие статьи про AI без привязки к travel`,
  },
};

// ── Load sources from DB (fallback to hardcoded) ────────────────────────────

async function loadDomainsFromDB(): Promise<Record<string, DomainSource>> {
  try {
    const { rows } = await pool.query<{
      url: string; source_type: string; domain: string;
      label: string; search_query: string | null; ai_filter: string | null;
      page_prefix: string | null;
    }>(
      `SELECT url, source_type, domain, label, search_query, ai_filter, page_prefix
       FROM intelligence_sources WHERE active = true ORDER BY domain, created_at`
    );

    if (rows.length === 0) return FALLBACK_DOMAINS;

    const domains: Record<string, DomainSource> = {};

    for (const row of rows) {
      if (!domains[row.domain]) {
        domains[row.domain] = { label: '', rss: [], pages: [], search_query: '', ai_filter: '' };
      }
      const d = domains[row.domain];

      if (row.source_type === 'rss') {
        d.rss.push(row.url);
        if (!d.label) d.label = row.domain.replace('_', ' ');
      } else if (row.source_type === 'page') {
        (d.pages ??= []).push({ url: row.url, prefix: row.page_prefix });
        if (!d.label) d.label = row.domain.replace('_', ' ');
      } else if (row.source_type.startsWith('search_')) {
        if (row.search_query) d.search_query = row.search_query;
        if (row.ai_filter) d.ai_filter = row.ai_filter;
        if (row.label) d.label = row.label;
      }
    }

    return domains;
  } catch (err) {
    console.error('[intelligence] loadDomainsFromDB failed, using fallback:', err instanceof Error ? err.message : err);
    return FALLBACK_DOMAINS;
  }
}

// Track fetch results per-source for DB update
async function updateSourceStatus(url: string, error: string | null): Promise<void> {
  try {
    if (error) {
      await pool.query(
        `UPDATE intelligence_sources
         SET last_error = $1, fetch_error_count = fetch_error_count + 1, updated_at = NOW()
         WHERE url = $2`,
        [error.substring(0, 500), url]
      );
    } else {
      await pool.query(
        `UPDATE intelligence_sources
         SET last_fetched_at = NOW(), last_error = NULL, fetch_error_count = 0, updated_at = NOW()
         WHERE url = $1`,
        [url]
      );
    }
  } catch {
    // non-critical — don't break the cycle
  }
}

// ── RSS Parser (reuses pattern from ExternalResearcher) ──────────────────────

export function parseRssItems(xml: string, limit = 8): Array<{ title: string; url: string; snippet: string }> {
  const items: Array<{ title: string; url: string; snippet: string }> = [];
  // `<item>` с атрибутами (rdf:about у RSS 1.0 и подобное) — тоже запись.
  // Голый `<item>` в регулярке молча выкидывал такие ленты целиком (03.09).
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const title   = (/<title[^>]*>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/i.exec(block) ?? [])[1]?.trim() ?? '';
    const link    = (/<link[^>]*>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/link>/i.exec(block) ?? [])[1]?.trim() ?? '';
    const descRaw = (/<description[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i.exec(block) ?? [])[1]?.trim() ?? '';
    const snippet = stripTags(descRaw, ' ').replace(/\s+/g, ' ').trim().substring(0, 400);

    if (title && link) {
      items.push({ title, url: link, snippet });
    }
  }
  return items;
}

// Also handle Atom feeds (used by some sources like HuggingFace)
export function parseAtomEntries(xml: string, limit = 8): Array<{ title: string; url: string; snippet: string }> {
  const items: Array<{ title: string; url: string; snippet: string }> = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;

  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const title   = (/<title[^>]*>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/i.exec(block) ?? [])[1]?.trim() ?? '';
    const linkMatch = /<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
    const link    = linkMatch?.[1]?.trim() ?? '';
    const summary = (/<summary[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/summary>/i.exec(block) ?? [])[1]?.trim() ?? '';
    const snippet = stripTags(summary, ' ').replace(/\s+/g, ' ').trim().substring(0, 400);

    if (title && link) {
      items.push({ title, url: link, snippet });
    }
  }
  return items;
}

async function fetchWithRetry(url: string, options: RequestInit, maxAttempts = 3): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(8000) });
    } catch (err) {
      lastErr = err;
      if (i < maxAttempts - 1) {
        await new Promise(r => setTimeout(r, 1000 * Math.pow(2, i)));
      }
    }
  }
  throw lastErr;
}

/** Ответ ленты вместе с тем, ЧТО пришло: статус, размер, род тела. */
export interface FeedFetch {
  items: Array<{ title: string; url: string; snippet: string }>;
  status: number;
  bytes: number;
  kind: FeedBodyKind;
}

/**
 * Отказ ленты — исключение, а не пустой список (03.09). Раньше `!res.ok`
 * возвращал `[]`, и 403/404/500 считались «лента ответила и пуста» — тем
 * самым классом, что обещает живой источник. Теперь HTTP-отказ уходит
 * наверх и попадает в отказы переписи под своим кодом.
 */
export async function fetchFeed(url: string): Promise<FeedFetch> {
  const res = await fetchWithRetry(url, {
    headers: { 'User-Agent': 'TourHab-Intelligence/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const kind = classifyFeedBody(xml);

  // Atom — по корню `<feed>` или по записям `<entry>`; прочее — как RSS.
  const items = kind === 'atom' || /<entry\b/i.test(xml)
    ? parseAtomEntries(xml)
    : parseRssItems(xml);
  return { items, status: res.status, bytes: xml.length, kind };
}

export interface PageFetch {
  items: Array<{ title: string; url: string; snippet: string }>;
  status: number;
  bytes: number;
  /** Сколько якорей было в теле — чтобы «вёрстка поменялась» не читалось как «новостей нет». */
  anchors: number;
  prefix: string;
}

/**
 * Страница-лента. Отказ HTTP уходит наверх исключением — как у `fetchFeed`.
 *
 * Пустой улов при живых якорях НЕ маскируется под тишину источника: число
 * якорей возвращается наверх, и перепись называет разницу словами (§4.0).
 */
export async function fetchPage(url: string, prefix?: string): Promise<PageFetch> {
  const res = await fetchWithRetry(url, {
    headers: { 'User-Agent': 'TourHab-Intelligence/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const extract = extractPageLinks(html, url, { prefix });
  return { items: extract.links, status: res.status, bytes: html.length, anchors: extract.anchors, prefix: extract.prefix };
}

// ── Search APIs (Tavily / Brave) ─────────────────────────────────────────────

async function searchTavily(query: string): Promise<RawSignal[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return [];
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: key,
        query,
        search_depth: 'basic',
        max_results: 5,
        include_domains: [],
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data = await res.json() as { results?: Array<{ title: string; url: string; content: string }> };
    return (data.results ?? []).map(r => ({
      title: r.title,
      url: r.url,
      snippet: r.content.substring(0, 400),
      source: 'tavily',
    }));
  } catch (err) {
    console.error('[intelligence] searchTavily failed:', err instanceof Error ? err.message : err);
    return [];
  }
}

async function searchBrave(query: string): Promise<RawSignal[]> {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return [];
  try {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=5&country=ru`;
    const res = await fetch(url, {
      headers: { 'X-Subscription-Token': key },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data = await res.json() as { web?: { results?: Array<{ title: string; url: string; description: string }> } };
    return (data.web?.results ?? []).map(r => ({
      title: r.title,
      url: r.url,
      snippet: r.description ?? '',
      source: 'brave',
    }));
  } catch (err) {
    console.error('[intelligence] searchBrave failed:', err instanceof Error ? err.message : err);
    return [];
  }
}

// Скрейп сайтов конкурентов через Firecrawl (explore-kamchatka.ru, kam.tours,
// kamchatkaland.ru) снят 29.11.2026: правило честности — чужие сайты не
// скрейпим (аудит пользы агентов). Домен competitors читает только публичные
// ленты и поиск из intelligence_sources.

// ── Core Intelligence Gathering ──────────────────────────────────────────────

/**
 * Улов домена вместе с ПЕРЕПИСЬЮ опроса.
 *
 * Перепись появилась 30.08: без неё пустой улов объявлялся как «источники
 * ответили, но пусто» — утверждение о живости источников, которого код не
 * мог подтвердить. Разбор — в lib/agents/intel-gather-census.ts.
 */
interface DomainHarvest {
  signals: RawSignal[];
  census: GatherCensus;
}

async function gatherDomain(config: DomainSource): Promise<DomainHarvest> {
  const signals: RawSignal[] = [];

  // 1. Try premium search APIs first
  const tavily = await searchTavily(config.search_query);
  if (tavily.length > 0) {
    signals.push(...tavily);
  } else {
    const brave = await searchBrave(config.search_query);
    signals.push(...brave);
  }

  // 2. Always fetch RSS (free, complementary data)
  //
  // Отказ ленты по-прежнему не роняет домен — но теперь и не исчезает:
  // раньше он превращался в пустой список, неотличимый от живой, но пустой
  // ленты, и наверху объявлялся как «источники ответили».
  type FeedResult =
    | { ok: true; items: RawSignal[]; empty: string | null }
    | { ok: false; error: string };
  const rssPromises: Array<Promise<FeedResult>> = config.rss.map(url =>
    fetchFeed(url).then((feed): FeedResult => {
      const host = new URL(url).hostname;
      // Пустая лента — не ошибка источника, но и не тишина: что именно
      // пришло, записываем поимённо, чтобы чинить ленту, а не класс.
      const empty = feed.items.length === 0
        ? describeFeedBody(host, feed.status, feed.bytes, feed.kind)
        : null;
      const notAFeed = feed.items.length === 0 && feed.kind !== 'rss' && feed.kind !== 'atom';
      void updateSourceStatus(url, notAFeed ? empty : null);

      // Тело НЕ ленты — это отказ источника, а не «лента ответила и пуста».
      //
      // 08.09, тревога Watchdog по домену competitors: единственная его лента
      // отдаёт HTTP 200 и девять килобайт HTML. Код засчитывал это ответом, и
      // вердикт выходил `no_signals` — «источники живы, новостей нет». То есть
      // мёртвая лента приходила владельцу как спокойная сводка о рынке.
      //
      // Разница не косметическая: `no_signals` чинить нечего, а `gather_failed`
      // с именем ленты говорит, что источник пора менять. Живая, но пустая
      // лента (kind rss/atom, ноль записей) ответом остаётся — это законная
      // тишина, и путать её с этим случаем нельзя.
      if (notAFeed) return { ok: false, error: empty as string };

      return { ok: true, items: feed.items.map(item => ({ ...item, source: host, feed: url })), empty };
    }).catch((err): FeedResult => {
      const message = err instanceof Error ? err.message : String(err);
      void updateSourceStatus(url, message);
      let host = url;
      try { host = new URL(url).hostname; } catch { /* адрес битый — покажем как есть */ }
      return { ok: false, error: `${host}: ${message}` };
    })
  );
  const rssResults = await Promise.allSettled(rssPromises);

  const census: GatherCensus = { attempted: config.rss.length, answered: 0, failed: 0, failures: [], empties: [] };
  for (const result of rssResults) {
    if (result.status !== 'fulfilled') {
      // Сюда попасть нельзя — оба исхода выше уже пойманы, — но считать
      // такой случай ответом было бы неправдой.
      census.failed++;
      census.failures.push('опрос ленты не состоялся');
      continue;
    }
    if (result.value.ok) {
      census.answered++;
      signals.push(...result.value.items);
      if (result.value.empty) census.empties!.push(result.value.empty);
    } else {
      census.failed++;
      census.failures.push(result.value.error);
    }
  }

  // 4. Страницы-ленты (источник без RSS — случай Anthropic, 06.09)
  const pages = config.pages ?? [];
  census.attempted += pages.length;
  const pageResults = await Promise.allSettled(pages.map(async ({ url, prefix }) => {
    const host = new URL(url).hostname;
    try {
      const page = await fetchPage(url, prefix ?? undefined);
      // Ноль записей при живых якорях — это смена вёрстки, а не молчание
      // источника. Разница названа словами, чтобы чинить разбор, а не список.
      const empty = page.items.length === 0
        ? `${host}: страница ответила (${page.bytes} б, якорей ${page.anchors}), но записей по пути ${page.prefix} не найдено`
        : null;
      void updateSourceStatus(url, empty);
      return { ok: true as const, items: page.items.map(item => ({ ...item, source: host, feed: url })), empty };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void updateSourceStatus(url, message);
      return { ok: false as const, error: `${host}: ${message}` };
    }
  }));
  for (const result of pageResults) {
    if (result.status !== 'fulfilled') {
      census.failed++;
      census.failures.push('опрос страницы не состоялся');
      continue;
    }
    if (result.value.ok) {
      census.answered++;
      signals.push(...result.value.items);
      if (result.value.empty) census.empties!.push(result.value.empty);
    } else {
      census.failed++;
      census.failures.push(result.value.error);
    }
  }

  return { signals, census };
}

// ── AI Analysis ──────────────────────────────────────────────────────────────

/** Итог разбора одного домена: находка либо ИМЕНОВАННАЯ причина её отсутствия. */
type AnalyzeResult =
  | { outcome: 'finding'; finding: IntelligenceFinding }
  // `gather_failed` больше не исключён: с 30.08 сюда доходит отказ лент,
  // который прежде тонул в пустом списке и объявлялся как `no_signals`.
  | { outcome: Exclude<IntelligenceOutcome, 'finding'>; emptyReason?: string };

async function analyzeSignals(
  domainKey: string,
  config: DomainSource,
  signals: RawSignal[],
  census: GatherCensus,
): Promise<AnalyzeResult> {
  if (signals.length === 0) {
    // Пусто — но почему? До 30.08 здесь всегда стояло `no_signals`, чей
    // словарь обещает «источники ответили»; подтвердить это код не мог.
    // Теперь судит перепись, и отказ сети больше не выдаётся за отсутствие
    // новостей (§4.0).
    const verdict = judgeEmptyGather(census);
    if (verdict.outcome === 'gather_failed') {
      console.error(`[intelligence] домен ${domainKey}: ${verdict.reason}`);
    }
    return { outcome: verdict.outcome, emptyReason: verdict.reason };
  }

  // Сколько модели и каких — решает вызывающий (pickFreshSignals); срез здесь
  // только потолок на случай прямого вызова.
  const snippets = signals
    .slice(0, MODEL_SIGNAL_LIMIT)
    .map((s, i) => `[${i + 1}] ${s.title}\n    ${s.snippet}\n    src: ${s.source}`)
    .join('\n\n');

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `Ты аналитик travel-tech индустрии. Работаешь на владельца AI-платформы TourHab (Камчатка, Россия).
Платформа: Next.js 15, рабочие AI-агенты (Watchdog, Editor, Scout Digest, Kuzmich-бот), маршруты и места Камчатки (сколько их — по переписи, не по памяти), маркетплейс операторов. Главный приоритет — безопасность туристов.
Стек: Next.js + PostgreSQL + Claude/GPT/Gemini API. Деплой на Timeweb.

Твоя задача: найти новые фичи/паттерны которые можно реализовать у себя.

ГЛАВНОЕ: большинство новостей к нашей платформе НЕ применимы, и сказать об
этом — правильный ответ, а не провал задачи. Связь с TourHab должна следовать
из САМОЙ новости, а не из того, что новость и платформа оказались рядом.
Не выводи применимость из соседства: демонстрация того, что видит модель на
картинке, не становится «валидацией безопасности маршрутов» оттого, что мы
возим людей к вулканам. Нет связи в источнике — верни summary "null".

Для каждой релевантной новости выдели:
1. Что конкретно внедрили? (1-2 предложения)
2. Какую пользовательскую боль это решает?
3. Можно ли реализовать в Next.js + Claude API + Postgres?
4. Приоритет для нас: высокий / средний / низкий

Критерии фильтрации:
${config.ai_filter}

Формат ответа (строго JSON):
{
  "summary": "Что внедрили + какую боль решает (1-2 предложения)",
  "urgency": "critical | notable | informational",
  "action_items": ["[высокий|средний|низкий] — конкретное действие для TourHab"]
}

Правила:
- "critical" = лидер внедрил фичу, мы теряем конкурентное преимущество
- "notable" = полезный паттерн, стоит рассмотреть в следующем спринте
- "informational" = контекст, без прямого действия
- action_items = максимум 3, начинаются с приоритета в квадратных скобках
- action_item — ДЕЙСТВИЕ, а не размышление. «Проанализировать возможность»,
  «Исследовать применение», «Оценить целесообразность» — это не пункты: сама
  находка уже есть предложение подумать. Нечего предложить делом — оставь
  action_items пустым, это честный ответ
- Игнорируй: слияния/поглощения (кроме стратегических), кадровые новости, общие отчёты без конкретики, AI-продукты для других отраслей
- Если ничего релевантного — верни {"summary": "null", "urgency": "informational", "action_items": []}
- Отвечай ТОЛЬКО JSON, без markdown-обёртки`,
    },
    {
      role: 'user',
      content: `Домен: ${config.label}\n\nСигналы:\n${snippets}`,
    },
  ];

  try {
    // Снятый Google gemini-2.0-flash-001 убран 29.11.2026: модель выбирает
    // водопад по каталогу провайдера (CLAUDE.md §8).
    const text = await callAIWithModelDirect(messages);
    // Модель не ответила — это ПРОВАЙДЕР, и чинится он не здесь. Прежде этот
    // исход был неотличим от «модель посмотрела и ничего не нашла».
    if (!text) {
      console.error(`[intelligence] ${domainKey}: модель не ответила`);
      return { outcome: 'model_mute' };
    }

    // Устойчивый разбор: если премиум-модель недоступна, callAIWithModelDirect
    // уходит в waterfall (свободные модели), а те часто добавляют prose/markdown
    // вокруг JSON. Вытягиваем первый объект {...}, а не парсим всю строку — иначе
    // любой текст вокруг ломал JSON.parse, и находка молча терялась (findings: 0).
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) {
      console.error(`[intelligence] ${domainKey}: нет JSON-объекта в ответе (len=${text.length}, head="${text.slice(0, 80)}")`);
      return { outcome: 'model_malformed' };
    }
    const parsed = JSON.parse(m[0]) as {
      summary?: unknown;
      urgency: string;
      action_items: string[];
    };

    // Объект без summary (например, тело ошибки провайдера) — не вердикт.
    // Засчитать его «не применимо» — значит больше не показать эти сигналы.
    if (parsed.summary !== null && typeof parsed.summary !== 'string') {
      console.error(`[intelligence] ${domainKey}: в ответе модели нет summary`);
      return { outcome: 'model_malformed' };
    }

    // Честный ответ модели «не применимо», а не сбой: промпт прямо этого и
    // просит. Отдельный исход, чтобы тревога не путала его с немотой.
    if (parsed.summary === 'null' || !parsed.summary) return { outcome: 'nothing_relevant' };

    const claimed = ['critical', 'notable', 'informational'].includes(parsed.urgency)
      ? parsed.urgency as IntelligenceFinding['urgency']
      : 'informational';

    /**
     * Отсев размышлений (23.08).
     *
     * «Проанализировать возможность интеграции» — не действие: находка сама
     * уже есть предложение подумать, и пункт «подумать над находкой» создаёт
     * вид работы. Два разбора эволюции подряд дали 34/48 и 33/47 вердиктов
     * «шум», и почти все шумные начинались именно так.
     *
     * Отсев ВИДЕН в логе: «пусто» и «отсеяли всё» — разные состояния (§4.0).
     * Находка, у которой не осталось ни одного дела, роняется до
     * informational: в Telegram и канал уходят только critical и notable,
     * значит человека она не разбудит, а в базе и в отчёте останется.
     */
    const raw = Array.isArray(parsed.action_items) ? parsed.action_items.slice(0, 3) : [];
    const triage = triageActionItems(raw);
    if (triage.dropped.length > 0) {
      console.error(
        `[intelligence] ${domainKey}: отсеяно размышлений ${triage.dropped.length} из ${raw.length}` +
        (triage.allResearch ? ' — дел не осталось, срочность снижена' : ''),
      );
    }
    const urgency: IntelligenceFinding['urgency'] = triage.allResearch ? 'informational' : claimed;

    return {
      outcome: 'finding',
      finding: {
        domain: domainKey as IntelligenceFinding['domain'],
        summary: parsed.summary,
        signals,
        urgency,
        action_items: triage.kept,
      },
    };
  } catch (err) {
    console.error(`[intelligence] ${domainKey}: разбор ответа упал:`, err instanceof Error ? err.message : err);
    return { outcome: 'model_malformed' };
  }
}

// ── Telegram Notification ────────────────────────────────────────────────────

/**
 * Внутренний отчёт разведки — во ВНУТРЕННЮЮ группу (TELEGRAM_CHAT_ID).
 *
 * Он содержит не новости, а наши планы: action_items вида «Проанализировать
 * документацию X для интеграции в TourHab», «Протестировать на агентах Watchdog
 * и Editor». Для подписчиков это бессмыслица, а для нас — публикация дорожной
 * карты и внутренних имён.
 *
 * 25.07.2026 такой отчёт увидели в публичном канале. Код был прав — виновата
 * конфигурация: TELEGRAM_CHAT_ID совпал с id канала. Поэтому здесь стоит
 * проверка: совпало — не отправляем и говорим, что именно перепутано. Ошибку
 * окружения нельзя исправить кодом, но можно не дать ей выйти на публику.
 */
function isPublicChannelId(chatId: string): string | null {
  const pairs: Array<[string, string | undefined]> = [
    ['TELEGRAM_AI_CHANNEL_ID', process.env.TELEGRAM_AI_CHANNEL_ID],
    ['TELEGRAM_CHANNEL_ID', process.env.TELEGRAM_CHANNEL_ID],
  ];
  for (const [name, value] of pairs) {
    if (value && value === chatId) return name;
  }
  return null;
}

async function sendTelegramAlert(findings: IntelligenceFinding[]): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;

  const clash = isPublicChannelId(chatId);
  if (clash) {
    console.error(
      `[intelligence] Внутренний отчёт НЕ отправлен: TELEGRAM_CHAT_ID совпадает с ${clash}. ` +
      'Отчёт содержит внутренние задачи и имена агентов — в публичный канал он не идёт. ' +
      'Разведите переменные: TELEGRAM_CHAT_ID — служебная группа, каналы — отдельные id.',
    );
    return;
  }

  const domainLabels: Record<string, string> = {
    ai_tech: 'AI & Tech',
    travel_industry: 'Travel',
    competitors: 'Competitors',
    travel_ai: 'Travel-AI Фичи',
  };

  const lines: string[] = ['<b>Intelligence Report</b>', ''];

  for (const f of findings) {
    const icon = f.urgency === 'critical' ? '!' : f.urgency === 'notable' ? '*' : '-';
    lines.push(`<b>[${icon}] ${domainLabels[f.domain] ?? f.domain}</b>`);
    lines.push(f.summary);
    if (f.action_items.length > 0) {
      f.action_items.forEach(a => lines.push(`  -> ${a}`));
    }
    lines.push('');
  }

  await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: lines.join('\n').substring(0, 4000),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  }).catch(() => {});
}

// ── Main Service ─────────────────────────────────────────────────────────────

/** Память «что модель уже видела» по домену: agent_memory, agent 'intelligence'. */
const SEEN_MEMORY_TYPE = 'intel_seen';

async function rememberSeen(domain: string, urls: string[]): Promise<void> {
  await agentMemory.remember({
    agent_id: 'intelligence',
    memory_type: SEEN_MEMORY_TYPE,
    key: domain,
    value: { urls },
    source: 'intelligence_cron',
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });
}

export async function runIntelligenceCycle(): Promise<IntelligenceReport> {
  const start = Date.now();
  const findings: IntelligenceFinding[] = [];
  const emptyReasons: string[] = [];
  let rawCount = 0;

  // Load domains from DB (falls back to hardcoded if table doesn't exist)
  const intelligenceDomains = await loadDomainsFromDB();

  // Gather all domains in parallel
  const domainEntries = Object.entries(intelligenceDomains);

  // Счёт исходов по доменам. До 23.08 отклонённые обещания молча
  // выбрасывались, и цикл, у которого упали ВСЕ домены, выглядел так же,
  // как цикл, честно не нашедший ничего применимого.
  const outcomes: Record<IntelligenceOutcome, number> = {
    finding: 0, gather_failed: 0, no_signals: 0,
    model_mute: 0, model_malformed: 0, nothing_relevant: 0, nothing_new: 0,
  };

  // Адреса, по которым есть находка. Записываются в самом конце цикла: оборвись
  // он раньше, находка пропала бы, а её сигналы больше не показались бы.
  const seenAfterFindings = new Map<string, string[]>();

  const gatherResults = await Promise.allSettled(
    domainEntries.map(async ([key, config]) => {
      const { signals, census } = await gatherDomain(config);

      // ── travel_ai enrichment: HN Algolia (публичный API, без скрейпа) ──
      if (key === 'travel_ai') {
        const extraSignals = await gatherTravelAIExtra();
        signals.push(...extraSignals);
        rawCount += extraSignals.length;
      }

      rawCount += signals.length;
      if (signals.length === 0) return analyzeSignals(key, config, signals, census);

      // Модели — только то, чего она ещё не видела, поровну с источников
      // (22.12). Прежде шли первые 12 из ~40: пять одних и тех же результатов
      // поиска и начало первой ленты, остальные ленты до модели не доходили.
      const seenRead = await agentMemory.read('intelligence', SEEN_MEMORY_TYPE, key);
      const seenBefore = seenRead.ok ? readSeenUrls(seenRead.entry?.value) : [];
      const pick = pickFreshSignals(signals, new Set(seenBefore));
      if (pick.picked.length === 0) {
        return {
          outcome: 'nothing_new' as const,
          emptyReason: `все ${pick.repeated} сигналов модель уже видела в прошлых прогонах`,
        };
      }

      const result = await analyzeSignals(key, config, pick.picked, census);
      // «Видела» — только когда модель дала вердикт. Немота и битый ответ —
      // не вердикт: эти сигналы покажутся снова в следующем прогоне.
      // Память не прочиталась — не пишем: запись затёрла бы всю историю этими
      // двенадцатью адресами. Повторный показ дешевле.
      if (seenRead.ok) {
        const urls = mergeSeenUrls(seenBefore, pick.picked);
        if (result.outcome === 'nothing_relevant') await rememberSeen(key, urls);
        else if (result.outcome === 'finding') seenAfterFindings.set(key, urls);
      }
      return result;
    })
  );

  for (const [i, result] of gatherResults.entries()) {
    if (result.status === 'rejected') {
      // Отказ домена больше не тонет: без этого цикл с упавшей сетью
      // отчитывался нулём ошибок.
      outcomes.gather_failed++;
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
      console.error(`[intelligence] домен ${domainEntries[i]?.[0] ?? '?'} упал: ${reason}`);
      continue;
    }
    outcomes[result.value.outcome]++;
    if (result.value.outcome === 'finding') findings.push(result.value.finding);
    // Причина пустоты словами — чтобы владелец чинил конкретную ленту, а не
    // «разведку вообще». Код называет класс беды, чинят конкретное.
    else if (result.value.emptyReason) {
      emptyReasons.push(`${domainEntries[i]?.[0] ?? '?'}: ${result.value.emptyReason}`);
    }
  }

  /**
   * Довёл ли цикл дело до конца.
   *
   * ПОВОД (06.09). Watchdog каждые полчаса писал «Intelligence Monitor — 3
   * прогонов подряд без результата». Прогон на проде: 72 сигнала собрано,
   * модель по домену ai_tech честно ответила «ничего применимого» — то есть
   * работа СДЕЛАНА, а находок нет, и промпт прямо просит такой ответ. Статус
   * же считался по числу находок, и законная тишина выглядела поломкой.
   * Тревога, которую нельзя погасить работой, приучает пролистывать —
   * этот урок уже стоил вечного push_undelivered.
   *
   * Доведён — когда КАЖДЫЙ домен дал вердикт: находку или «не применимо».
   * Мёртвая лента, немота модели и битый ответ вердиктом не считаются: их
   * чинят, и молчать о них нельзя.
   */
  const conclusive = outcomes.gather_failed === 0
    && outcomes.no_signals === 0
    && outcomes.model_mute === 0
    && outcomes.model_malformed === 0
    && domainEntries.length > 0;

  /**
   * Что назвать причиной пустого цикла.
   *
   * Порядок не произволен: сначала то, что чинится (упавшие домены, немота
   * провайдера, битый ответ), и только потом «ничего применимого» — честный
   * ответ модели, которого промпт прямо и просит. Иначе один относящийся к
   * делу отказ спрячется за пятью законными «не применимо».
   */
  const skipReason: IntelligenceSkipReason | null =
    findings.length > 0 ? null
    : domainEntries.length === 0 ? 'no_domains_configured'
    : outcomes.gather_failed > 0 ? 'gather_failed'
    : outcomes.model_mute > 0 ? 'model_mute'
    : outcomes.model_malformed > 0 ? 'model_malformed'
    : outcomes.no_signals > 0 ? 'no_signals'
    : outcomes.nothing_relevant > 0 ? 'nothing_relevant'
    : 'nothing_new';

  // Store findings in agent_memory (evo agent)
  const dateKey = new Date().toISOString().slice(0, 13).replace('T', '_'); // e.g. 2026-03-31_12

  for (const f of findings) {
    const stored = await agentMemory.remember({
      agent_id: 'evo',
      memory_type: 'intelligence',
      key: `intel_${f.domain}_${dateKey}`,
      value: {
        domain: f.domain,
        summary: f.summary,
        urgency: f.urgency,
        action_items: f.action_items,
        signal_count: f.signals.length,
      },
      confidence: f.urgency === 'critical' ? 0.95 : f.urgency === 'notable' ? 0.8 : 0.6,
      source: 'intelligence_cron',
      expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
    });
    // Находка не сохранилась — её сигналы модель увидит снова.
    if (!stored) seenAfterFindings.delete(f.domain);

    // Write-through to permanent knowledge brain
    const intelSlug = `intel/${f.domain}/${new Date().toISOString().slice(0, 7)}`;
    await knowledgeBase.upsert({
      slug: intelSlug,
      type: 'intel',
      title: `${f.domain} intelligence ${new Date().toISOString().slice(0, 7)}`,
      compiled_truth: f.summary,
      metadata: { urgency: f.urgency, signal_count: f.signals.length, action_items: f.action_items },
      agent_id: 'evo',
    });
    await knowledgeBase.appendTimeline(intelSlug, `[${f.urgency}] ${f.summary.slice(0, 200)}`);
  }

  // Send Telegram if any critical or notable findings
  const important = findings.filter(f => f.urgency === 'critical' || f.urgency === 'notable');
  if (important.length > 0) {
    await sendTelegramAlert(important);
  }

  // Мост в эволюцию (владелец 08.08: KiloClaw выведен, рука одна — Claude
  // Code). Важные находки → evo_growth_issues('intel') → issue-reporter →
  // GitHub Issues. Без моста action items жили write-only в админке.
  // Сбой моста не роняет цикл разведки.
  try {
    await bridgeMonitorFindings(findings.map(f => ({
      domain: f.domain, urgency: f.urgency, summary: f.summary, action_items: f.action_items,
    })));
  } catch { /* мост некритичен для цикла */ }

  for (const [domain, urls] of seenAfterFindings) await rememberSeen(domain, urls);

  // Посты в каналы сняты 29.11.2026 (аудит пользы агентов): новости
  // тревел-индустрии в туристическом канале Ведара — не контент для туриста,
  // а ИИ-новости в @ai_hub_money публикует один scout-digest, без дублей.
  // Находки остаются в памяти, в алерте владельцу и в мосте evo.

  return {
    timestamp: new Date().toISOString(),
    domains: findings,
    raw_count: rawCount,
    duration_ms: Date.now() - start,
    skip_reason: skipReason,
    errors_count: outcomes.gather_failed + outcomes.model_mute + outcomes.model_malformed,
    outcomes,
    conclusive,
    empty_reasons: emptyReasons,
  };
}

// ── Manual Signal Injection ──────────────────────────────────────────────────

export interface ManualIntelResult {
  ok: boolean;
  domain: string;
  summary: string;
  urgency: string;
  action_items: string[];
  key: string;
}

/**
 * Inject manual intelligence signal (news, article, insights) into agent_memory.
 * Scout reads it on the next run and generates evolution proposals.
 *
 * @param content - raw text of the signal (news article, analysis, etc.)
 * @param topic   - label for the signal (e.g. "Anthropic April 2026")
 * @param domain  - domain classification (default: 'ai_tech')
 */
export async function injectManualIntel(
  content: string,
  topic: string,
  domain: 'ai_tech' | 'travel_industry' | 'competitors' | 'travel_ai' = 'ai_tech',
): Promise<ManualIntelResult> {
  const domainConfig = FALLBACK_DOMAINS[domain];

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `Ты аналитик travel-tech индустрии. Работаешь на владельца AI-платформы TourHab (Камчатка, Россия).
Платформа: Next.js 15, рабочие AI-агенты (Watchdog, Editor, Scout Digest, Kuzmich-бот), маршруты и места Камчатки (сколько их — по переписи, не по памяти), маркетплейс операторов. Главный приоритет — безопасность туристов.
Стек: Next.js + PostgreSQL + Claude/GPT/Gemini API. Деплой на Timeweb.

Из входящего текста найди фичи/паттерны которые можно реализовать у себя.

Для каждой релевантной идеи:
1. Что конкретно внедрили? (1-2 предложения)
2. Какую пользовательскую боль это решает?
3. Можно ли реализовать в Next.js + Claude API + Postgres?
4. Приоритет: высокий / средний / низкий

Формат ответа (строго JSON):
{
  "summary": "Что внедрили + какую боль решает (1-2 предложения)",
  "urgency": "critical | notable | informational",
  "action_items": ["[высокий|средний|низкий] — конкретное действие для TourHab"]
}

Правила:
- "critical" = лидер внедрил фичу, мы теряем конкурентное преимущество
- "notable" = полезный паттерн для следующего спринта
- "informational" = контекст
- Игнорируй: слияния, кадровые новости, общие отчёты без конкретики, AI для других отраслей
- action_items максимум 3, начинаются с приоритета в квадратных скобках
- Отвечай ТОЛЬКО JSON, без markdown-обёртки`,
    },
    {
      role: 'user',
      content: `Тема: ${topic}\nДомен: ${domainConfig?.label ?? domain}\n\nКонтент:\n${content.substring(0, 6000)}`,
    },
  ];

  const text = await callAIWithModelDirect(messages).catch(() => null);

  let summary = `Ручной сигнал: ${topic}`;
  let urgency: IntelligenceFinding['urgency'] = 'notable';
  let actionItems: string[] = [];

  if (text) {
    try {
      const jsonStr = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
      const parsed = JSON.parse(jsonStr) as { summary?: string; urgency?: string; action_items?: string[] };
      if (parsed.summary) summary = parsed.summary;
      if (['critical', 'notable', 'informational'].includes(parsed.urgency ?? '')) {
        urgency = parsed.urgency as IntelligenceFinding['urgency'];
      }
      if (Array.isArray(parsed.action_items)) {
        actionItems = parsed.action_items.slice(0, 3);
      }
    } catch { /* keep defaults */ }
  }

  const dateKey = new Date().toISOString().slice(0, 13).replace('T', '_');
  const key = `intel_manual_${domain}_${dateKey}`;

  await agentMemory.remember({
    agent_id: 'evo',
    memory_type: 'intelligence',
    key,
    value: {
      domain,
      summary,
      urgency,
      action_items: actionItems,
      signal_count: 1,
      source_topic: topic,
      injected_manually: true,
    },
    confidence: urgency === 'critical' ? 0.95 : urgency === 'notable' ? 0.85 : 0.7,
    source: 'manual_injection',
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
  });

  return { ok: true, domain, summary, urgency, action_items: actionItems, key };
}

/**
 * Extra gathering for travel_ai domain: HackerNews Algolia (публичный API).
 * Called after standard RSS gathering.
 */
async function gatherTravelAIExtra(): Promise<RawSignal[]> {
  const results: RawSignal[] = [];

  // 1. HN searches (Algolia API — no auth needed)
  const [hnTravel, hnAgent] = await Promise.allSettled([
    searchHackerNews('travel AI'),
    searchHackerNews('AI agent travel planning'),
  ]);

  if (hnTravel.status === 'fulfilled') results.push(...hnTravel.value);
  if (hnAgent.status === 'fulfilled') results.push(...hnAgent.value);

  return results;
}

/**
 * Get latest intelligence for Board of Directors context.
 * Reads from agent_memory (last 24h).
 */
export async function getLatestIntelligence(): Promise<string> {
  const memories = await agentMemory.recall('evo', 'intelligence', 10);

  if (!memories || memories.length === 0) {
    return 'Intelligence: no recent data.';
  }

  const lines: string[] = ['Recent Intelligence:'];
  for (const m of memories) {
    const v = m.value as { domain?: string; summary?: string; urgency?: string; action_items?: string[] };
    // Пустые записи без вывода не показываем: строки «?: no summary» только шумят в сводке.
    if (!v || typeof v.summary !== 'string' || v.summary.trim() === '') continue;
    const urgencyTag = v.urgency === 'critical' ? '[!]' : v.urgency === 'notable' ? '[*]' : '[-]';
    lines.push(`${urgencyTag} ${v.domain ?? '?'}: ${v.summary}`);
    if (v.action_items && v.action_items.length > 0) {
      v.action_items.forEach(a => lines.push(`  -> ${a}`));
    }
  }

  if (lines.length === 1) return 'Intelligence: no recent data.';
  return lines.join('\n');
}
