/**
 * PR-студия: площадки публикаций и их правила — одна таблица на сервер и экран.
 *
 * Здесь только то, что студия исполняет сама: метка utm_medium, оговорка,
 * запреты линтера и формат ссылок. Лимитов знаков и «правил модерации»
 * площадок таблица не называет: источника для них в проекте нет, а
 * выдуманный лимит помощник принял бы за факт (§4.0).
 *
 * Модуль без базы и без node-зависимостей: его читает и браузер.
 */
import type { VedarUtmMedium } from './utm';

export const PR_PLATFORMS = [
  'articles', 'dzen', 'vc', 'dtf', 'tenchat', 'max', 'x', 'habr', 'devto', 'iaiforum',
] as const;
export type PrPlatform = (typeof PR_PLATFORMS)[number];

export interface PrPlatformRule {
  code: PrPlatform;
  label: string;
  /** utm_medium ссылок на vedarai.ru; null — статья на самом сайте, меток нет. */
  medium: VedarUtmMedium | null;
  /** Язык публикации. */
  lang: 'ru' | 'en';
  /** Правила площадки словами: их видит редактор и получает помощник адаптации. */
  rules: readonly string[];
}

/** Короткая оговорка внешних постов — дословно, как её ждёт линтер. */
export const SHORT_DISCLAIMER = 'Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр.';
export const SHORT_DISCLAIMER_EN = 'A request is not a booking: Vedar takes no payment, the partner confirms.';
/** Полная оговорка — для статьи на самом сайте. */
export const FULL_DISCLAIMER = 'Ведар — информационная система, не туроператор и не турагент, оплату не принимает.';

const EXTERNAL_RU = [
  'Ссылки на vedarai.ru — только с метками utm_source, utm_medium и utm_campaign; utm_content и utm_term не ставятся.',
  `В конце — оговорка: «${SHORT_DISCLAIMER}»`,
] as const;

export const PR_PLATFORM_RULES: Readonly<Record<PrPlatform, PrPlatformRule>> = {
  articles: {
    code: 'articles', label: 'Статья на vedarai.ru', medium: null, lang: 'ru',
    rules: [
      'Ссылки на страницы сайта — без UTM.',
      `В конце — полная оговорка: «${FULL_DISCLAIMER}»`,
    ],
  },
  dzen: { code: 'dzen', label: 'Дзен', medium: 'article', lang: 'ru', rules: EXTERNAL_RU },
  vc: { code: 'vc', label: 'vc.ru', medium: 'article', lang: 'ru', rules: EXTERNAL_RU },
  dtf: { code: 'dtf', label: 'DTF', medium: 'article', lang: 'ru', rules: EXTERNAL_RU },
  tenchat: { code: 'tenchat', label: 'TenChat', medium: 'social', lang: 'ru', rules: EXTERNAL_RU },
  max: {
    code: 'max', label: 'MAX', medium: 'social', lang: 'ru',
    rules: [
      ...EXTERNAL_RU,
      'Ссылки — только в виде markdown: [текст](адрес).',
      'Строку «Текст подготовлен с помощью ИИ.» не ставить.',
      'Нужен диплинк мини-приложения: https://max.ru/id4101147649_bot?startapp=<слаг>.',
    ],
  },
  x: { code: 'x', label: 'X', medium: 'social', lang: 'ru', rules: EXTERNAL_RU },
  habr: { code: 'habr', label: 'Хабр', medium: 'article', lang: 'ru', rules: EXTERNAL_RU },
  devto: {
    code: 'devto', label: 'dev.to', medium: 'article', lang: 'en',
    rules: [
      'Текст на английском.',
      'Ссылки на vedarai.ru — только с метками utm_source, utm_medium и utm_campaign; utm_content и utm_term не ставятся.',
      `В конце — оговорка: «${SHORT_DISCLAIMER_EN}»`,
    ],
  },
  iaiforum: { code: 'iaiforum', label: 'IAI Forum', medium: 'forum', lang: 'ru', rules: EXTERNAL_RU },
};

/** Короткая оговорка на языке площадки; статье на сайте — полная. */
export function disclaimerFor(platform: PrPlatform): string {
  if (platform === 'articles') return FULL_DISCLAIMER;
  return PR_PLATFORM_RULES[platform].lang === 'en' ? SHORT_DISCLAIMER_EN : SHORT_DISCLAIMER;
}

export function isPrPlatform(v: unknown): v is PrPlatform {
  return typeof v === 'string' && (PR_PLATFORMS as readonly string[]).includes(v);
}

/**
 * Справочник площадок реестра: код в базе, подпись для человека и имена, под
 * которыми площадку пишут в списке и в utm_source. Шире PR_PLATFORMS: туда
 * студия пишет сама, а в реестре лежит всё, что когда-либо вышло.
 *
 * names сравниваются с именем целиком или с его началом до границы слова, без
 * учёта регистра. Порядок важен: первый подошедший выигрывает, «Каталоги» — в конце.
 */
interface DirectoryEntry {
  code: string;
  label: string;
  names: readonly string[];
  hosts?: readonly string[];
}

const PLATFORM_DIRECTORY: readonly DirectoryEntry[] = [
  { code: 'articles', label: 'Статья на vedarai.ru', names: ['articles', 'статья на vedarai.ru', 'vedarai.ru'] },
  { code: 'vk', label: 'ВКонтакте', names: ['vk', 'вк', 'вконтакте', 'vkontakte', 'vk клипы', 'vk clips', 'vk клип', 'вк клип', 'клип вк'], hosts: ['vk.com', 'vk.ru', 'vkvideo.ru'] },
  { code: 'youtube_shorts', label: 'YouTube Shorts', names: ['youtube shorts', 'youtube_shorts', 'yt shorts', 'shorts'] },
  { code: 'youtube', label: 'YouTube', names: ['youtube', 'ютуб'], hosts: ['youtube.com', 'youtu.be'] },
  { code: 'max', label: 'MAX', names: ['max', 'макс'], hosts: ['max.ru'] },
  { code: 'dzen', label: 'Дзен', names: ['дзен', 'dzen', 'яндекс дзен', 'zen'], hosts: ['dzen.ru', 'zen.yandex.ru'] },
  { code: 'vc', label: 'vc.ru', names: ['vc.ru', 'vc', 'vcru', 'vc_ru'], hosts: ['vc.ru'] },
  { code: 'dtf', label: 'DTF', names: ['dtf', 'dtf.ru'], hosts: ['dtf.ru'] },
  { code: 'tenchat', label: 'TenChat', names: ['tenchat', 'тенчат'], hosts: ['tenchat.ru'] },
  { code: 'habr', label: 'Хабр', names: ['хабр', 'habr', 'habr.com', 'хабрахабр'], hosts: ['habr.com'] },
  { code: 'devto', label: 'dev.to', names: ['dev.to', 'devto', 'dev_to'], hosts: ['dev.to'] },
  { code: 'iaiforum', label: 'IAI Forum', names: ['iai forum', 'iaiforum', 'iai_forum', 'iai'] },
  { code: 'oa0', label: 'OA0', names: ['oa0'] },
  { code: 'telegram', label: 'Telegram', names: ['telegram', 'телеграм', 'tg'], hosts: ['t.me', 'telegram.org', 'telegram.me', 'org.telegram.messenger'] },
  { code: 'bluesky', label: 'Bluesky', names: ['bluesky', 'bsky'], hosts: ['bsky.app'] },
  { code: 'mastodon', label: 'Mastodon', names: ['mastodon'] },
  { code: 'threads', label: 'Threads', names: ['threads'], hosts: ['threads.net', 'threads.com'] },
  { code: 'linkedin', label: 'LinkedIn', names: ['linkedin'], hosts: ['linkedin.com'] },
  { code: 'reddit', label: 'Reddit', names: ['reddit'], hosts: ['reddit.com'] },
  { code: 'hackernews', label: 'Hacker News', names: ['hacker news', 'hackernews', 'hn'], hosts: ['news.ycombinator.com'] },
  { code: 'ok', label: 'Одноклассники', names: ['одноклассники', 'ok.ru', 'ok'], hosts: ['ok.ru'] },
  { code: 'rutube', label: 'RUTUBE', names: ['rutube', 'рутуб'], hosts: ['rutube.ru'] },
  { code: 'pikabu', label: 'Пикабу', names: ['пикабу', 'pikabu'], hosts: ['pikabu.ru'] },
  { code: 'medium', label: 'Medium', names: ['medium'], hosts: ['medium.com'] },
  { code: 'hashnode', label: 'Hashnode', names: ['hashnode'] },
  { code: 'substack', label: 'Substack', names: ['substack'] },
  { code: 'wordpress_com', label: 'WordPress.com', names: ['wordpress.com', 'wordpress', 'wordpress_com'] },
  { code: 'mataroa', label: 'Mataroa', names: ['mataroa'] },
  { code: 'qiita', label: 'Qiita', names: ['qiita'], hosts: ['qiita.com'] },
  { code: 'zenn', label: 'Zenn', names: ['zenn'], hosts: ['zenn.dev'] },
  { code: 'hatena', label: 'Hatena', names: ['hatena'] },
  { code: 'matters', label: 'Matters', names: ['matters'], hosts: ['matters.town'] },
  { code: 'ranken', label: 'Ranken', names: ['ranken'] },
  { code: 'vava8', label: 'Vava8', names: ['vava8'], hosts: ['vava8.com'] },
  { code: 'github', label: 'GitHub', names: ['github'], hosts: ['github.com'] },
  { code: 'x', label: 'X', names: ['x', 'twitter', 'x.com', 'твиттер'], hosts: ['x.com', 'twitter.com'] },
  { code: 'catalog', label: 'Каталоги', names: ['catalog', 'каталог', 'каталоги'], hosts: ['mcp.tc'] },
  { code: 'other', label: 'Площадка не названа', names: ['other'] },
];

/** Каталоги узнаются и по слову внутри имени: «MCP Registry», «AI Tools Directory». */
const CATALOG_RE = /каталог|directory|registry|^glama|^mcp|smithery|future tools|insidr|ai tools|tourist\.com|ai agent pages|маркетплейс|lobehub|agentpeering|dsh plugin|nerdlyst/iu;
const WORD = /[\p{L}\p{N}_]/u;

function nameFits(label: string, name: string): boolean {
  if (label === name) return true;
  if (!label.startsWith(name)) return false;
  const next = label.slice(name.length);
  // «X · тред» — X; «xAI Docs», «x.ai» и «max-kb» — нет.
  return !WORD.test(next[0]) && !/^[.-][\p{L}\p{N}]/u.test(next);
}

/** Код площадки по имени из справочника; null — имени в справочнике нет. */
function knownPlatform(rawLabel: string): string | null {
  const full = rawLabel.trim().toLowerCase();
  const bare = full.replace(/\([^)]*\)?/g, ' ').replace(/\s+/g, ' ').trim();
  // Самое длинное подошедшее имя: «youtube shorts» раньше «youtube».
  let best: { code: string; length: number } | null = null;
  for (const e of PLATFORM_DIRECTORY) {
    for (const n of e.names) if (nameFits(bare, n) && n.length > (best?.length ?? 0)) best = { code: e.code, length: n.length };
  }
  if (best) return best.code;
  return CATALOG_RE.test(full) ? 'catalog' : null;
}

function bareHost(host: string): string {
  return host.trim().toLowerCase().replace(/^(www|m)\./, '');
}

function hostFits(host: string, known: string): boolean {
  return host === known || host.endsWith(`.${known}`);
}

/** Площадка по хосту без схемы; Shorts по одному хосту не отличить от YouTube. */
export function platformOfHostName(host: string | null): string | null {
  if (!host) return null;
  const bare = bareHost(host);
  if (!bare) return null;
  return PLATFORM_DIRECTORY.find((e) => e.hosts?.some((h) => hostFits(bare, h)))?.code ?? null;
}

function platformOfHost(url: string | null): string | null {
  if (!url || !URL.canParse(url)) return null;
  const u = new URL(url);
  const host = bareHost(u.hostname);
  if (host.endsWith('youtube.com') && u.pathname.startsWith('/shorts/')) return 'youtube_shorts';
  return platformOfHostName(host);
}

/**
 * Код площадки записи реестра. Имя из списка важнее адреса; имени нет в
 * справочнике — смотрим на адрес; не помогло — слаг имени, чтобы незнакомая
 * площадка не смешалась с другими.
 */
export function platformCode(label: string, url: string | null = null): string {
  const known = knownPlatform(label);
  const byHost = platformOfHost(url);
  if (known === 'youtube' && byHost === 'youtube_shorts') return byHost;
  if (known) return known;
  if (byHost) return byHost;
  const slug = label.trim().toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9а-яё]+/giu, '_')
    .replace(/^_+|_+$/g, '');
  return slug || 'other';
}

/**
 * Источники переходов, которых нет среди площадок публикаций: ответы ИИ,
 * поиск, каталоги запусков. ИИ стоит раньше поиска: gemini.google.com — не Google.
 */
interface TrafficEntry {
  code: string;
  label: string;
  names: readonly string[];
  hosts?: readonly string[];
  /** Сам поиск на домене страны: google.kz, yandex.com.tr. Поддомен — другой сервис (alice.yandex.kz), его не берём. */
  countryHosts?: RegExp;
}

const TRAFFIC_DIRECTORY: readonly TrafficEntry[] = [
  { code: 'chatgpt', label: 'ChatGPT', names: ['chatgpt', 'chatgpt.com', 'chat.openai.com', 'openai', 'openai.com'], hosts: ['chatgpt.com', 'chat.openai.com', 'openai.com'] },
  { code: 'perplexity', label: 'Perplexity', names: ['perplexity', 'perplexity.ai'], hosts: ['perplexity.ai'] },
  { code: 'claude', label: 'Claude', names: ['claude', 'claude.ai'], hosts: ['claude.ai'] },
  { code: 'gemini', label: 'Gemini', names: ['gemini', 'gemini.google.com', 'bard', 'bard.google.com'], hosts: ['gemini.google.com', 'bard.google.com'] },
  { code: 'copilot', label: 'Copilot', names: ['copilot', 'copilot.microsoft.com'], hosts: ['copilot.microsoft.com'] },
  { code: 'deepseek', label: 'DeepSeek', names: ['deepseek', 'chat.deepseek.com', 'deepseek.com'], hosts: ['chat.deepseek.com', 'deepseek.com'] },
  { code: 'alice', label: 'Алиса', names: ['alice', 'алиса', 'alice.yandex.ru'], hosts: ['alice.yandex.ru'] },
  { code: 'gigachat', label: 'GigaChat', names: ['gigachat', 'giga.chat'], hosts: ['giga.chat'] },
  { code: 'grok', label: 'Grok', names: ['grok', 'grok.com'], hosts: ['grok.com'] },
  { code: 'producthunt', label: 'Product Hunt', names: ['producthunt', 'product hunt', 'producthunt.com', 'product_hunt'], hosts: ['producthunt.com'] },
  { code: 'yandex', label: 'Яндекс', names: ['yandex', 'яндекс', 'ya.ru', 'yandex.ru'], hosts: ['ya.ru', 'yandex.ru', 'yandex.com'], countryHosts: /^yandex\.(?:com?\.)?[a-z]{2}$/ },
  { code: 'google', label: 'Google', names: ['google', 'google.com', 'google.ru'], hosts: ['google.com', 'google.ru', 'com.google.android.googlequicksearchbox'], countryHosts: /^google\.(?:com?\.)?[a-z]{2}$/ },
  { code: 'bing', label: 'Bing', names: ['bing', 'bing.com'], hosts: ['bing.com'] },
  { code: 'duckduckgo', label: 'DuckDuckGo', names: ['duckduckgo', 'duckduckgo.com'], hosts: ['duckduckgo.com'] },
];

function trafficOf(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  const host = bareHost(s);
  for (const e of TRAFFIC_DIRECTORY) {
    if (e.code === s || e.names.includes(s) || e.names.includes(host)) return e.code;
    if (e.hosts?.some((h) => hostFits(host, h)) || e.countryHosts?.test(host)) return e.code;
  }
  return null;
}

/** Площадка по значению utm_source; null — такого источника справочник не знает. */
export function platformOfSource(source: string | null): string | null {
  const s = source?.trim().toLowerCase();
  if (!s) return null;
  const named = PLATFORM_DIRECTORY.find((e) => e.code === s || e.names.includes(s))?.code ?? null;
  if (named) return named;
  return platformOfHostName(s) ?? trafficOf(s);
}

/**
 * Площадка перехода для аналитики: известное имя склеивается, неизвестный
 * источник остаётся своим рядом, а не пропадает в «прочих».
 */
export function analyticsPlatform(raw: string | null): string | null {
  if (!raw?.trim()) return null;
  return platformOfSource(raw) ?? bareHost(raw);
}

/** Подпись площадки или источника перехода. */
export function analyticsPlatformLabel(code: string, rawLabel: string | null = null): string {
  const traffic = TRAFFIC_DIRECTORY.find((e) => e.code === code);
  if (traffic) return traffic.label;
  return platformLabel(code, rawLabel);
}

/** Одна ли это площадка для меток: в ссылках роликов источник пишут «youtube», а площадка — YouTube Shorts. */
export function samePlatform(a: string, b: string): boolean {
  const family = (c: string) => (c === 'youtube_shorts' ? 'youtube' : c);
  return family(a) === family(b);
}

/**
 * Имя площадки для человека. Кода нет в справочнике — имя, как оно записано в
 * списке (без пояснения в скобках), а если и его нет — сам код.
 */
export function platformLabel(code: string, rawLabel: string | null = null): string {
  const known = PLATFORM_DIRECTORY.find((e) => e.code === code);
  if (known) return known.label;
  return rawLabel?.replace(/\([^)]*\)?/g, ' ').replace(/\s+/g, ' ').trim() || code;
}
