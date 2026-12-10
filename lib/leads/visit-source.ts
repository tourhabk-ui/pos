/**
 * lib/leads/visit-source.ts — откуда человек пришёл на Ведар в визите, в
 * котором оставил заявку с формы сайта (#4237, слово владельца 10.12 «да 1»).
 *
 * ── Повод ──────────────────────────────────────────────────────────────────
 *
 * 6 декабря пришла первая заявка от незнакомого человека, и на вопрос «какой
 * канал усиливать до сезона» учёт отвечал только входом: форма сайта. Откуда
 * человек попал на сайт — из Дзена, из поиска, по ссылке из ответа ИИ, —
 * не знал никто. Карточка лида и уведомление были готовы показать метки
 * источника, но клала их одна форма (заявка с маршрута), запоминались они
 * только на странице маршрута, а адрес источника хранился целиком — с
 * параметрами, где бывает что угодно.
 *
 * ── Что хранится — и только это ────────────────────────────────────────────
 *
 *  - `referrer_host` — имя хоста страницы, с которой пришли (без `www.`), но
 *    не адрес: путь и параметры чужой страницы — не наше дело (152-ФЗ);
 *  - `utm_source` / `utm_medium` / `utm_campaign` — метки ссылки;
 *  - `landing_page` — путь первой страницы визита на Ведаре, без query и hash,
 *    телефоны и почта в сегментах заменены метками (правило виджета).
 *
 * Ни IP, ни полного адреса, ни идентификатора посетителя. Запоминает это
 * браузер на время визита (sessionStorage, как sessionId счётчика просмотров:
 * длинного профиля посетителя платформа не строит), форма кладёт в заявку, а
 * сервер чистит заново: присланное браузером — ввод анонима, и в базу идёт
 * только то, что прошло эти правила. Вход заявки (`entry`) отсюда не берётся
 * никогда — его пишет только граница вызова (lib/leads/entry-context, #3157).
 *
 * Свой домен источником не считается: переход внутри Ведара — не канал.
 */
import { normalizeWidgetHost, normalizeWidgetPath } from '@/lib/embed/widget-origin';
import { stripPathToken } from '@/lib/analytics/token-path';
import { OWN_REFERRER_HOSTS } from '@/lib/analytics/bot-detect';

export interface VisitSource {
  referrer_host?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  landing_page?: string;
}

/** Ключи источника визита в `source_data` заявки. */
export const VISIT_SOURCE_KEYS = ['referrer_host', 'utm_source', 'utm_medium', 'utm_campaign', 'landing_page'] as const;

/**
 * Ключи, которые клал прежний трекер (до 10.12, localStorage `th_source`):
 * полный адрес источника и время. Закэшированная у посетителя форма может
 * прислать их и сейчас — сервер их не хранит, из адреса берёт только хост.
 */
const LEGACY_VISIT_KEYS = ['referrer', 'timestamp'] as const;

/** Длина метки ссылки: с запасом на настоящую кампанию, но не на портянку. */
export const UTM_MAX = 80;

/**
 * Свой сайт: переход с него — не источник, а навигация внутри Ведара. Список
 * тот же, что у счётчика визитов (`OWN_REFERRER_HOSTS`): прежние имена
 * платформы приводят людей перенаправлением на vedarai.ru и каналом не
 * считаются (находка Bugbot на #4260). Поддомены — тоже свои.
 */
function isOwnHost(host: string): boolean {
  return OWN_REFERRER_HOSTS.some((own) => host === own || host.endsWith(`.${own}`));
}

function text(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/** Хост без `www.`; свой сайт и не-хост — null. */
export function visitHost(raw: unknown): string | null {
  const host = normalizeWidgetHost(raw);
  if (!host) return null;
  const bare = host.startsWith('www.') ? host.slice(4) : host;
  if (!bare || isOwnHost(bare)) return null;
  return bare.length > 100 ? null : bare;
}

/** Хост из адреса страницы-источника (document.referrer); не http(s) — null. */
export function referrerHost(referrer: unknown): string | null {
  const raw = text(referrer);
  if (!raw || raw.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // Не адрес — источника нет; это исход, а не сбой: адрес прислал браузер
    // или закэшированная форма, и отказ разбора значит «хоста нет».
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return visitHost(url.hostname);
}

/** Метка ссылки: строка без управляющих символов, пробелы схлопнуты, не длиннее UTM_MAX. */
export function utmValue(raw: unknown): string | null {
  const s = text(raw);
  if (!s) return null;
  const clean = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > UTM_MAX ? clean.slice(0, UTM_MAX) : clean;
}

/** Путь первой страницы визита: без query, hash, токенов ссылок и ПД в сегментах. */
export function landingPath(raw: unknown): string | null {
  const p = normalizeWidgetPath(raw);
  return p ? stripPathToken(p) : null;
}

/**
 * Источник визита из того, что прислал браузер, — только прошедшее правила.
 * Прежний ключ `referrer` (полный адрес) превращается в хост. Нечего
 * записать — null: «источник визита не записан», а не «прямой заход».
 */
export function cleanVisitSource(raw: Record<string, unknown> | null | undefined): VisitSource | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: VisitSource = {};
  const host = visitHost(raw.referrer_host) ?? referrerHost(raw.referrer);
  if (host) out.referrer_host = host;
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign'] as const) {
    const v = utmValue(raw[key]);
    if (v) out[key] = v;
  }
  const page = landingPath(raw.landing_page);
  if (page) out.landing_page = page;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * `source_data` заявки с вычищенным источником визита: присланные ключи
 * источника (и прежние `referrer`, `timestamp`) убираются, на их место
 * ложится то, что прошло правила. Прочие ключи формы не трогаются.
 */
export function withCleanVisitSource(sd: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!sd) return sd;
  const visit = cleanVisitSource(sd);
  const rest = Object.fromEntries(Object.entries(sd).filter(([k]) =>
    !(VISIT_SOURCE_KEYS as readonly string[]).includes(k) && !(LEGACY_VISIT_KEYS as readonly string[]).includes(k)));
  return visit ? { ...rest, ...visit } : rest;
}

/**
 * Источник визита словами — для строки «Откуда» и уведомления:
 * «пришёл с dzen.ru, метка ссылки «dzen / article»». Не записан — null.
 */
export function visitSourceWords(sd: Record<string, unknown> | null | undefined): string | null {
  const visit = cleanVisitSource(sd ?? null);
  if (!visit) return null;
  const parts: string[] = [];
  if (visit.referrer_host) parts.push(`пришёл с ${visit.referrer_host}`);
  const utm = [visit.utm_source, visit.utm_medium, visit.utm_campaign].filter(Boolean).join(' / ');
  if (utm) parts.push(`метка ссылки «${utm}»`);
  return parts.length > 0 ? parts.join(', ') : null;
}
