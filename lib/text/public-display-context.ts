import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';
import { hideGroupSizeData, hideGroupSizeText as hideOne } from '@/lib/text/hide-group-size';

interface DisplayContext {
  enabled: boolean;
  route: string;
  originals: Map<string, string | null>;
}
const KEY = Symbol.for('vedar.public-display-context.v1');
type Global = typeof globalThis & { [KEY]?: { storage: AsyncLocalStorage<DisplayContext>; installed: boolean } };
const g = globalThis as Global;
const state = g[KEY] ??= { storage: new AsyncLocalStorage<DisplayContext>(), installed: false };

const under = (p: string, base: string) => p === base || p.startsWith(base + '/');

/** Главная, кабинеты и внутренние обработчики получают исходные данные. */
export function isPublicDisplayRequest(url: string, method = 'GET', host = ''): boolean {
  let p = (url || '/').split('?')[0].split('#')[0];
  try { p = decodeURIComponent(p); } catch { /* оставляем как есть */ }
  if (p.length > 1) p = p.replace(/\/+$/, '');

  const hostname = host.toLowerCase().split(':')[0].replace(/^www\./, '');
  if (p === '/' && hostname !== 'fishingkam.ru') return false;

  const privatePaths = [
    '/api/home', '/admin', '/hub/admin', '/hub/operator', '/hub/guide', '/hub/agent',
    '/hub/carrier', '/hub/stay', '/partner', '/partners', '/profile', '/auth', '/api/auth',
    '/api/admin', '/api/cron', '/api/operator', '/api/guide', '/api/hub', '/api/agents/operator',
    '/api/mcp/partner', '/api/partners', '/api/internal', '/api/payments', '/api/health',
    '/api/analytics', '/api/client-errors', '/api/telegram/admin', '/api/max/setup',
    '/sos', '/api/safety', '/m/sos', '/m/cabinet', '/_next', '/api/import',
  ];
  if (privatePaths.some((b) => under(p, b))) return false;

  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD') return true;

  // POST, которыми читают данные или разговаривают с помощником.
  const readPosts = [
    '/api/mcp', '/mcp', '/api/a2a', '/api/chat', '/api/assistant', '/api/ai', '/api/alice',
    '/api/max/kuzmich', '/api/telegram/webhook', '/api/miniapp', '/api/search',
    '/api/planner', '/api/availability', '/api/collections',
  ];
  return readPosts.some((b) => under(p, b));
}

export function withPublicDisplay<T>(enabled: boolean, route: string, fn: () => T): T {
  return state.storage.run({ enabled, route, originals: new Map() }, fn);
}

export function isPublicDisplay(): boolean {
  return state.storage.getStore()?.enabled === true;
}

export function withoutPublicDisplay<T>(fn: () => T): T {
  const current = state.storage.getStore();
  if (!current) return fn();
  return state.storage.run({ ...current, enabled: false }, fn);
}

export function installPublicDisplayContext(): void {
  if (state.installed) return;
  state.installed = true;
  const proto = http.Server.prototype as unknown as {
    emit: (event: string | symbol, ...args: unknown[]) => boolean;
  };
  const original = proto.emit;
  proto.emit = function (this: unknown, event: string | symbol, ...args: unknown[]) {
    if (event === 'request') {
      const req = args[0] as http.IncomingMessage | undefined;
      if (req && typeof req.url === 'string') {
        const forwarded = req.headers['x-forwarded-host'];
        const host = String((Array.isArray(forwarded) ? forwarded[0] : forwarded) || req.headers.host || '');
        // Заголовок next-action приходит от клиента и не отключает фильтр.
        const enabled = isPublicDisplayRequest(req.url, req.method || 'GET', host);
        return withPublicDisplay(enabled, req.url.split('?')[0], () => original.call(this, event, ...args));
      }
    }
    return original.call(this, event, ...args);
  };
}

const CONTENT = /\b(?:operator_tours|tours|partners|guides|guide_profiles|accommodations|accommodation_[a-z_]+|stays|kamchatka_routes|routes|route_passports|places|collections|agent_route_knowledge|tour_promotions|tour_price_tiers|search_documents|knowledge_[a-z_]+|articles)\b/i;

function sqlOf(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof arg === 'object' && typeof (arg as { text?: unknown }).text === 'string') {
    return (arg as { text: string }).text;
  }
  return '';
}

function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*--.*$/gm, ' ').trim();
}

function isRead(sql: string): boolean {
  const s = stripComments(sql);
  if (!/^(?:SELECT|WITH|TABLE)\b/i.test(s)) return false;
  if (/\b(?:INSERT|UPDATE|DELETE|MERGE)\b/i.test(s.replace(/'(?:''|[^'])*'/g, "''"))) return false;
  if (/\bFOR\s+(?:UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE)\b/i.test(s)) return false;
  return true;
}

function isWrite(sql: string): boolean {
  return /^(?:INSERT|UPDATE|DELETE|MERGE|WITH)\b/i.test(stripComments(sql)) && !isRead(sql);
}

function remember(map: Map<string, string | null>, filtered: string, original: string): void {
  if (!map.has(filtered)) {
    map.set(filtered, original);
    return;
  }
  if (map.get(filtered) !== original) map.set(filtered, null);
}

function record(original: unknown, filtered: unknown, map: Map<string, string | null>): void {
  if (original === filtered) return;
  if (typeof original === 'string' && typeof filtered === 'string') {
    // Пустое значение восстанавливается только для того же столбца.
    if (filtered) remember(map, filtered, original);
    return;
  }
  if (!original || !filtered || typeof original !== 'object' || typeof filtered !== 'object') return;
  if (Array.isArray(original) && Array.isArray(filtered)) {
    if (original.length === filtered.length) {
      original.forEach((v, i) => record(v, filtered[i], map));
    } else {
      const kept = original.filter((v) => typeof v !== 'string' || hideOne(v) !== '' || v === '');
      kept.forEach((v, i) => record(v, filtered[i], map));
    }
    return;
  }
  for (const k of Object.keys(original as Record<string, unknown>)) {
    record((original as Record<string, unknown>)[k], (filtered as Record<string, unknown>)[k], map);
  }
}

function restore(value: unknown, map: Map<string, string | null>, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') {
    // Только точное совпадение: чужой текст, который лишь содержит показанную фразу, не переписывается.
    if (map.has(value)) {
      const original = map.get(value);
      return original == null ? value : original;
    }
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const parsed: unknown = JSON.parse(value);
        const next = restore(parsed, map, seen);
        return next === parsed ? value : JSON.stringify(next);
      } catch {
        return value;
      }
    }
    return value;
  }
  if (!value || typeof value !== 'object') return value;
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    const next = value.map((v) => restore(v, map, seen));
    return next.some((v, i) => v !== value[i]) ? next : value;
  }
  const src = value as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  let changed = false;
  for (const [k, v] of Object.entries(src)) {
    next[k] = restore(v, map, seen);
    if (next[k] !== v) changed = true;
  }
  return changed ? next : value;
}

/** Возвращает исходные тексты, если код пытается записать показанную копию. */
export function publicDisplayArgs(args: unknown[]): unknown[] {
  const ctx = state.storage.getStore();
  if (!ctx || !ctx.originals.size) return args;
  const sql = sqlOf(args[0]);
  if (!isWrite(sql)) return args;

  // Восстанавливаем тексты только при записи в таблицы контента.
  const targets = [...sql.matchAll(/\b(?:UPDATE|INSERT\s+INTO)\s+(?:ONLY\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi)].map((m) => m[1]);
  if (!targets.some((t) => CONTENT.test(t))) return args;

  const next = args.slice();
  if (typeof args[0] !== 'string') {
    const cfg = { ...(args[0] as Record<string, unknown>) };
    if (Array.isArray(cfg.values)) cfg.values = restore(cfg.values, ctx.originals);
    next[0] = cfg;
  }
  if (Array.isArray(args[1])) next[1] = restore(args[1], ctx.originals);
  return next;
}

export function publicDisplayResult<T>(args: unknown[], result: T, ctx = state.storage.getStore()): T {
  if (!ctx?.enabled || !result || typeof result !== 'object') return result;
  const sql = sqlOf(args[0]);
  if (!isRead(sql) || !CONTENT.test(sql)) return result;
  const r = result as unknown as { rows?: unknown[] };
  if (!Array.isArray(r.rows)) return result;
  const rows = r.rows.map((row) => {
    const next = hideGroupSizeData(row);
    if (next !== row) record(row, next, ctx.originals);
    return next;
  });
  if (rows.every((row, i) => row === r.rows![i])) return result;
  r.rows = rows;
  return result;
}

export function currentDisplayContext(): DisplayContext | undefined {
  return state.storage.getStore();
}

/** Кэш хранит исходные данные; каждый читатель получает свой вариант. */
export function displayCached<T>(value: T): T {
  const ctx = state.storage.getStore();
  if (!ctx?.enabled) return value;
  const next = hideGroupSizeData(value);
  if (next !== value) record(value, next, ctx.originals);
  return next;
}
