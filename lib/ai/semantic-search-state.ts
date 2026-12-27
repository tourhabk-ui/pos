/**
 * Поиск по смыслу: флаг SEMANTIC_SEARCH и состояние локальной модели
 * эмбеддингов (аудит 15.10, A21, решение (б) главной сессии по карт-бланшу
 * владельца).
 *
 * Модель MiniLM грузится лениво прямо в веб-процессе (lib/ai/embeddings.ts),
 * а прод — 2 ядра и 4 ГБ на всё (§6.1). Загружается ли она там вообще и
 * сколько памяти берёт, не измерял никто: зовущие глушили отказ в пустоту, а
 * health не говорил ни о модели, ни о памяти. Решение (б) завело флаг и числа
 * в health. По этим числам 24.12 модель выключена по умолчанию (причина — у
 * ON_VALUES ниже); включается она переменной в панели Timeweb.
 *
 * Модуль лёгкий намеренно: его читает /api/health, и тянуть туда базу или
 * @huggingface/transformers ради трёх полей нельзя.
 */

/** Имя переменной окружения. Задаётся в панели Timeweb, не в коде. */
export const SEMANTIC_SEARCH_ENV = 'SEMANTIC_SEARCH';

/**
 * Значения, которые ВКЛЮЧАЮТ поиск по смыслу. Всё прочее — выключен.
 *
 * До 24.12 умолчание было обратным: ждали чисел с прода. Они получены: модель
 * не загрузилась ни в одном замере (prod-check 139–140 от 15.10, health 24.12
 * — ERR_DLOPEN_FAILED: onnxruntime-node собран под glibc, образ — на musl), а
 * поиск в шапке отвечал «временно недоступен», хотя недоступен он постоянно.
 * Маршруты и места ищутся по словам (lib/search/geo-query). Включать — вместе
 * с моделью, которая в образе загружается.
 */
const ON_VALUES: ReadonlySet<string> = new Set(['1', 'true', 'on']);

export function parseSemanticSearchFlag(raw: string | null | undefined): boolean {
  return ON_VALUES.has((raw ?? '').trim().toLowerCase());
}

export function semanticSearchEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseSemanticSearchFlag(env[SEMANTIC_SEARCH_ENV]);
}

/**
 * Модель попросили при выключенном флаге. Отдельный класс, чтобы зовущий,
 * забывший проверить флаг, получил отказ, а не тихую загрузку модели.
 */
export class SemanticSearchDisabledError extends Error {
  constructor() {
    super(`поиск по смыслу выключен флагом ${SEMANTIC_SEARCH_ENV}`);
    this.name = 'SemanticSearchDisabledError';
  }
}

// ── Состояние модели ─────────────────────────────────────────────────────

/** Что health говорит о модели. «Не загружена» — никто ещё не искал. */
export type EmbeddingModelState = 'disabled' | 'not_loaded' | 'loading' | 'loaded' | 'load_failed';

type LoadPhase = Exclude<EmbeddingModelState, 'disabled'>;

interface ModelRecord {
  phase: LoadPhase;
  /** Когда фаза началась (ISO). null — ещё ни разу не грузили. */
  since: string | null;
  /** Сколько длилась загрузка, мс; null — не кончилась или не начиналась. */
  load_ms: number | null;
  /** Почему не загрузилась — первые 200 знаков; null — не падала. */
  error: string | null;
  /**
   * Род отказа без текста: код ошибки Node (`MODULE_NOT_FOUND`,
   * `ERR_DLOPEN_FAILED`) или имя класса ошибки. Его можно показать в открытом
   * /api/health: путей, адресов и данных в нём нет, а «модель не грузится
   * из-за нативного модуля» отличить от «упала на скачивании» уже можно.
   */
  error_code: string | null;
}

// Состояние живёт на globalThis, а не в переменной модуля: /api/health и
// поиск — разные бандлы роутов, и копия модуля в одном из них сказала бы
// «не загружена» при загруженной модели. Тот же приём —
// lib/mesh/signaling-store.ts.
const MODEL_KEY = Symbol.for('vedar.embeddingModel');
type Holder = typeof globalThis & { [MODEL_KEY]?: ModelRecord };

function modelRecord(): ModelRecord {
  const g = globalThis as Holder;
  let r = g[MODEL_KEY];
  if (!r) {
    r = { phase: 'not_loaded', since: null, load_ms: null, error: null, error_code: null };
    g[MODEL_KEY] = r;
  }
  return r;
}

export function markModelLoading(at: Date = new Date()): void {
  Object.assign(modelRecord(), { phase: 'loading', since: at.toISOString(), load_ms: null, error: null, error_code: null });
}

export function markModelLoaded(loadMs: number, at: Date = new Date()): void {
  Object.assign(modelRecord(), { phase: 'loaded', since: at.toISOString(), load_ms: loadMs, error: null, error_code: null });
}

/**
 * Род отказа загрузки без текста ошибки. Код берётся, только если он похож на
 * код (заглавные буквы, цифры, подчёркивание), имя класса — только буквы:
 * всё прочее — «unknown», а не кусок сообщения.
 */
export function loadFailureCode(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,59}$/.test(code)) return code;
    const name = (err as { name?: unknown }).name;
    if (typeof name === 'string' && /^[A-Za-z]{1,40}$/.test(name)) return name;
  }
  return 'unknown';
}

export function markModelLoadFailed(err: unknown, loadMs: number, at: Date = new Date()): void {
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 200);
  Object.assign(modelRecord(), {
    phase: 'load_failed', since: at.toISOString(), load_ms: loadMs, error: message, error_code: loadFailureCode(err),
  });
}

export interface EmbeddingModelStatus {
  enabled: boolean;
  state: EmbeddingModelState;
  since: string | null;
  load_ms: number | null;
  error: string | null;
  error_code: string | null;
}

/**
 * Состояние для health. Флаг выключен — «disabled»: модель в этом процессе
 * не грузится вовсе (lib/ai/embeddings.ts отказывает до импорта).
 */
export function embeddingModelStatus(env: NodeJS.ProcessEnv = process.env): EmbeddingModelStatus {
  const enabled = semanticSearchEnabled(env);
  const r = modelRecord();
  if (!enabled) return { enabled, state: 'disabled', since: null, load_ms: null, error: null, error_code: null };
  return { enabled, state: r.phase, since: r.since, load_ms: r.load_ms, error: r.error, error_code: r.error_code };
}

// ── Строка в лог при выключенном флаге ───────────────────────────────────

const notedOff = new Set<string>();

/**
 * Зовущий пошёл по совпадению слов, потому что флаг выключен. Это решение, а
 * не отказ, — но молча его делать нельзя: «по смыслу ничего не нашлось» и «по
 * смыслу не искали» — разные факты (§4.0). Одна строка на процесс и место:
 * флаг за жизнь процесса не меняется, и строка на каждый запрос была бы шумом.
 */
export function noteSemanticSearchOff(scope: string): void {
  if (notedOff.has(scope)) return;
  notedOff.add(scope);
  console.warn(`[${scope}] поиск по смыслу выключен флагом ${SEMANTIC_SEARCH_ENV} — ищу по совпадению слов`);
}
