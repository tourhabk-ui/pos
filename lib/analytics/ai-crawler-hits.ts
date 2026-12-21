/**
 * Серверный срез ИИ-краулеров без JS.
 *
 * page_views пишется маяком браузера, поэтому GPTBot, OAI-SearchBot, ClaudeBot,
 * PerplexityBot в журнале по нулям (разбор 21.12). Ответ сервера видит прокси
 * start.js: он сообщает сюда путь, семейство и код ответа каждого ответа, а
 * пишутся только семейства ИИ (`isAiFamily(botFamily(ua))`).
 *
 * Хранится счётчик: камчатские сутки × семейство × путь × код ответа.
 * Сырой IP и User-Agent не хранятся (152-ФЗ). Путь — без параметров, ключи
 * доступа в пути срезаны, несуществующие адреса схлопнуты в одну метку,
 * чтобы перебор адресов не плодил строки.
 */
import { pool } from '@/lib/db-pool';
import { botFamily, isAiFamily } from '@/lib/analytics/bot-detect';
import { stripPathToken } from '@/lib/analytics/token-path';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const AI_PATH_MAX = 200;
/** Метка для 404: адрес не существует, хранить каждый перебранный незачем. */
export const AI_NOT_FOUND_PATH = '(404)';

const STATIC_RE = /^\/(?:_next|icons|images|img|fonts|video)\/|\.(?:png|jpe?g|webp|gif|svg|ico|css|js|map|woff2?|ttf|mp4|webm|txt\.map)$/i;

/** Стоит ли вообще считать этот ответ: не статика, не служебное. */
export function isCountedAiPath(path: string): boolean {
  if (!path.startsWith('/')) return false;
  if (path.startsWith('/api/analytics/ai-crawler')) return false;
  if (path === '/api/health' || path === '/api/ready') return false;
  if (path.startsWith('/hub/admin') || path.startsWith('/api/admin')) return false;
  return !STATIC_RE.test(path);
}

/** Путь для агрегата: без query и hash, без ключей, обрезан; 404 — одна метка. */
export function aiCrawlerPath(rawPath: string, status: number): string {
  let p = rawPath.split('?')[0].split('#')[0] || '/';
  try { p = decodeURI(p); } catch { p = rawPath.split('?')[0] || '/'; }
  p = stripPathToken(p) ?? p;
  p = p.replace(/[\u0000-\u001f\u007f]/g, '');
  if (status === 404) return AI_NOT_FOUND_PATH;
  return p.length > AI_PATH_MAX ? p.slice(0, AI_PATH_MAX) : p;
}

export interface AiCrawlerHit {
  family: string;
  path: string;
  status: number;
}

/** Семейство ИИ и нормализованный путь, либо null — не ИИ-краулер или не считаем. */
export function classifyAiCrawlerHit(userAgent: string | null | undefined, rawPath: string, status: number): AiCrawlerHit | null {
  const family = botFamily(userAgent);
  if (!isAiFamily(family)) return null;
  const pathOnly = rawPath.split('?')[0] || '/';
  if (!isCountedAiPath(pathOnly)) return null;
  const st = Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0;
  return { family, path: aiCrawlerPath(rawPath, st), status: st };
}

/** Запись fire-and-forget: ответ клиенту уже ушёл, отказ базы только в лог. */
export function recordAiCrawlerHit(hit: AiCrawlerHit): void {
  void pool
    .query(
      `INSERT INTO ai_crawler_hits_daily (day, ua_family, path, status_code, hits)
       VALUES ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date, $1, $2, $3, 1)
       ON CONFLICT (day, ua_family, path, status_code)
       DO UPDATE SET hits = ai_crawler_hits_daily.hits + 1`,
      [hit.family, hit.path, hit.status],
    )
    .catch((err: unknown) => {
      logSwallowedFailure('ai-crawler-hits', 'запись среза ИИ-краулеров', err);
    });
}
