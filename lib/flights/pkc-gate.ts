/**
 * Выход на посадку и стойки регистрации вылета — с карточки рейса pkc.aero,
 * только когда турист раскрыл рейс на /flights (владелец, 05.12.2026:
 * «Только когда турист раскроет рейс»).
 *
 * Список табло (lib/flights/pkc-board) карточек не открывает, и это не
 * меняется: здесь ОДИН запрос на рейс и только по требованию. Оценка нагрузки
 * и риски — FLO-GATE-ESTIMATE.md. Рамки:
 *  - только вылет, который уходит в ближайшие 4 часа (`gateEligible`); прилёт,
 *    тип борта и окно регистрации не читаются;
 *  - id приходит от клиента, но адрес карточки строится из id, найденного в
 *    ТЕКУЩЕМ снимке табло, а не из строки клиента;
 *  - кэш 2,5 минуты и один запрос на рейс за раз (single-flight): гейт — живые
 *    данные, дольше держать нельзя;
 *  - потолок на весь аэропорт ~10 запросов в минуту и на клиента — свой;
 *  - таймаут 3 с; после серии сбоев (в том числе «шаблон не тот») карточки не
 *    трогаем 20 минут;
 *  - шаблон разбирается строго: чего не узнали — null, без догадок. Карточка
 *    обязана называть тот же рейс (скрытые поля формы NUM_ID и TYPE), иначе
 *    это не наша карточка.
 */
import { stripTags } from '@/lib/html/text';
import { decodeHtmlEntities } from '@/lib/html/entities';
import type { BoardFlight } from '@/lib/flights/pkc-board';

export const PKC_CARD_BASE = 'https://pkc.aero/board/';
/** Окно: вылет не дальше 4 часов вперёд и не раньше 15 минут назад (посадка идёт позже расписания). */
export const GATE_WINDOW_MS = 4 * 60 * 60 * 1000;
export const GATE_PAST_GRACE_MS = 15 * 60 * 1000;
export const GATE_TTL_MS = 150_000;
export const GATE_TIMEOUT_MS = 3_000;
export const GATE_AIRPORT_PER_MIN = 10;
export const GATE_CLIENT_PER_MIN = 12;
export const GATE_BREAKER_FAILS = 3;
export const GATE_BREAKER_MS = 20 * 60 * 1000;
/** Свой агент: сайт аэропорта видит, кто читает карточки. */
const USER_AGENT = 'Mozilla/5.0 (compatible; VedarBot/1.0; +https://vedarai.ru)';
/** Карточка весит ~60 КБ; больше — не наша страница. */
const MAX_BODY_CHARS = 400_000;

export const GATE_ID_RE = /^dep-[a-z0-9-]{1,80}$/;

/** Рейс можно раскрывать: вылет, не отменён, карточка известна, уходит в окне. */
export function gateEligible(f: BoardFlight, now: Date): boolean {
  if (f.direction !== 'dep' || f.statusKind === 'cancelled') return false;
  if (!f.cardId || !GATE_ID_RE.test(f.cardId)) return false;
  const at = Date.parse(f.expectedAt ?? f.scheduledAt);
  if (!Number.isFinite(at)) return false;
  const d = at - now.getTime();
  return d >= -GATE_PAST_GRACE_MS && d <= GATE_WINDOW_MS;
}

export interface GateInfo {
  /** «5»; null — табло ещё не назвало. */
  gate: string | null;
  /** «3, 4, 5»; null — не названы. */
  counters: string | null;
}

export type GateParse =
  | { kind: 'ok'; info: GateInfo }
  | { kind: 'mismatch'; reason: string };

function text(html: string): string {
  return decodeHtmlEntities(stripTags(html, ' ')).replace(/\s+/g, ' ').trim();
}

const GATE_LINE = /^Выход на посадку ([0-9A-Za-zА-Яа-я]{1,4})$/;
const COUNTERS_LINE = /^Стойки регистрации (\d{1,3}(?: ?[,–-] ?\d{1,3}){0,11})$/;

/**
 * Разбор карточки вылета. Блок «Расположение» — одна строка текста через <br>:
 * «Выход на посадку 5<br>Стойки регистрации 3,4,5». Пустой блок — табло ещё
 * ничего не назвало (это не сбой). Любая строка, которую не узнали, — сбой
 * шаблона.
 */
export function parseGateCard(html: string, cardId: string): GateParse {
  const tail = cardId.replace(/^dep-/, '').toUpperCase();
  const numId = /name="NUM_ID"\s+value="([^"]*)"/.exec(html);
  if (!numId || numId[1].trim().toUpperCase() !== tail) {
    return { kind: 'mismatch', reason: 'карточка не называет этот рейс (NUM_ID)' };
  }
  const type = /name="TYPE"\s+value="([^"]*)"/.exec(html);
  if (!type || type[1].trim().toLowerCase() !== 'dep') {
    return { kind: 'mismatch', reason: 'карточка не вылета (TYPE)' };
  }
  const block = /<div class="flight-item-subtitle">\s*Расположение\s*<\/div>\s*<div class="flight-item-text">([\s\S]*?)<\/div>/.exec(html);
  if (!block) return { kind: 'mismatch', reason: 'нет блока «Расположение»' };
  const lines = block[1].split(/<br\s*\/?>/i).map(text).filter(Boolean);
  let gate: string | null = null;
  let counters: string | null = null;
  for (const line of lines) {
    const g = GATE_LINE.exec(line);
    if (g && gate === null) { gate = g[1]; continue; }
    const c = COUNTERS_LINE.exec(line);
    if (c && counters === null) { counters = c[1].replace(/ ?, ?/g, ', ').replace(/ ?[–-] ?/g, '–'); continue; }
    return { kind: 'mismatch', reason: 'в блоке «Расположение» незнакомая строка' };
  }
  return { kind: 'ok', info: { gate, counters } };
}

export type GateRead =
  | { kind: 'ok'; gate: string | null; counters: string | null; fetchedAt: string }
  | { kind: 'unavailable'; reason: 'breaker' | 'airport_limit' | 'upstream' | 'mismatch' };

export interface GateServiceOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
}

interface Window { count: number; resetAt: number }

export function createGateService(opts: GateServiceOptions = {}) {
  const now = opts.now ?? (() => Date.now());
  const ttlMs = opts.ttlMs ?? GATE_TTL_MS;
  const timeoutMs = opts.timeoutMs ?? GATE_TIMEOUT_MS;

  const cache = new Map<string, { read: Extract<GateRead, { kind: 'ok' }>; expiresAt: number }>();
  const inflight = new Map<string, Promise<GateRead>>();
  const clients = new Map<string, Window>();
  let airport: Window = { count: 0, resetAt: 0 };
  let fails = 0;
  let openUntil = 0;

  function windowAllows(w: Window, max: number): { ok: boolean; next: Window } {
    const t = now();
    if (w.resetAt <= t) return { ok: true, next: { count: 1, resetAt: t + 60_000 } };
    if (w.count >= max) return { ok: false, next: w };
    return { ok: true, next: { count: w.count + 1, resetAt: w.resetAt } };
  }

  function fail(reason: 'upstream' | 'mismatch'): GateRead {
    fails += 1;
    if (fails >= GATE_BREAKER_FAILS) {
      openUntil = now() + GATE_BREAKER_MS;
      // После паузы одна неудачная проба снова размыкает выключатель.
      fails = GATE_BREAKER_FAILS - 1;
      console.error(`[pkc-gate] серия сбоев (${reason}): карточки не читаем ${GATE_BREAKER_MS / 60_000} мин`);
    }
    return { kind: 'unavailable', reason };
  }

  async function fetchCard(cardId: string): Promise<GateRead> {
    try {
      const res = await (opts.fetchImpl ?? fetch)(`${PKC_CARD_BASE}${cardId}/`, {
        headers: { 'user-agent': USER_AGENT, accept: 'text/html' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        console.error(`[pkc-gate] HTTP ${res.status}`);
        return fail('upstream');
      }
      const body = await res.text();
      if (body.length > MAX_BODY_CHARS) return fail('mismatch');
      const parsed = parseGateCard(body, cardId);
      if (parsed.kind === 'mismatch') {
        console.error(`[pkc-gate] шаблон: ${parsed.reason}`);
        return fail('mismatch');
      }
      fails = 0;
      const read = { kind: 'ok' as const, gate: parsed.info.gate, counters: parsed.info.counters, fetchedAt: new Date(now()).toISOString() };
      cache.set(cardId, { read, expiresAt: now() + ttlMs });
      return read;
    } catch (err: unknown) {
      console.error('[pkc-gate] не прочитано —', err instanceof Error ? err.message : String(err));
      return fail('upstream');
    }
  }

  return {
    /** Выход по id карточки, уже проверенному по снимку (id берёт вызывающий из снимка). */
    async read(cardId: string): Promise<GateRead> {
      const hit = cache.get(cardId);
      if (hit && hit.expiresAt > now()) return hit.read;
      const running = inflight.get(cardId);
      if (running) return running;
      if (openUntil > now()) return { kind: 'unavailable', reason: 'breaker' };
      const a = windowAllows(airport, GATE_AIRPORT_PER_MIN);
      if (!a.ok) return { kind: 'unavailable', reason: 'airport_limit' };
      airport = a.next;
      const p = fetchCard(cardId).finally(() => { inflight.delete(cardId); });
      inflight.set(cardId, p);
      return p;
    },
    /** Лимит на клиента: GATE_CLIENT_PER_MIN в минуту. */
    allowClient(key: string): boolean {
      const t = now();
      for (const [k, w] of clients) if (w.resetAt <= t) clients.delete(k);
      const r = windowAllows(clients.get(key) ?? { count: 0, resetAt: 0 }, GATE_CLIENT_PER_MIN);
      if (r.ok) clients.set(key, r.next);
      return r.ok;
    },
    reset(): void {
      cache.clear(); inflight.clear(); clients.clear();
      airport = { count: 0, resetAt: 0 }; fails = 0; openUntil = 0;
    },
  };
}

/** Один сервис на процесс — так же, как кэш табло и сводки. */
export const gateService = createGateService();
