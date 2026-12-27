/**
 * Причина пустого каталога Grok — отдельно для OpenRouter и прямого xAI.
 *
 * Карточка «Модели эволюции» рисовала одну надпись «нет ключа или /v1/models
 * недоступен» на любой пустой список. Ключ, HTTP, геоблок, таймаут, сеть и
 * пустой ответ — разные беды (§4.0). Геоблок или отказ в доступе называется
 * только если статус или тело прямо говорят о регионе, стране или запрете
 * доступа. 403 сам по себе, таймаут и сеть — не геоблок.
 *
 * Наружу уходит готовая фраза. Тело ответа, ключ и заголовок авторизации
 * в неё не входят: тело может отразить ключ.
 */

export const GROK_CONNECTION_OPENROUTER = 'OpenRouter';
export const GROK_CONNECTION_XAI = 'Прямой xAI';

export type GrokCatalogKind =
  | 'no_key'
  | 'http'
  | 'geoblock'
  | 'timeout'
  | 'network'
  | 'empty'
  | 'unread'
  | 'ok'
  | 'skipped';

export interface GrokCatalogLeg {
  connection: string;
  reason: string;
  kind: GrokCatalogKind;
  http_status: number | null;
}

export interface GrokCatalogFacts {
  keyMissing: boolean;
  thrown: 'timeout' | 'network' | null;
  /** Короткое имя класса ошибки (TimeoutError, TypeError). Не сообщение. */
  errorClass: string | null;
  httpStatus: number | null;
  /**
   * Кусок тела только для классификации. В reason не копируется.
   */
  body: string;
  /** null — список моделей не разобран. */
  modelCount: number | null;
  grokCount: number | null;
}

/**
 * Явный признак в теле. «forbidden» и голое «blocked» не подходят:
 * так отвечает и релей, и обычный 403 без географии.
 */
const ACCESS_BODY_SIGNS: readonly RegExp[] = [
  /geo[-_\s]?block/i,
  /not available in (?:your |this |the )?(?:country|region)/i,
  /unavailable in (?:your |this |the )?(?:country|region)/i,
  /(?:country|region) (?:is )?not (?:supported|allowed|available)/i,
  /restricted (?:to|in) (?:your |this )?(?:country|region|location)/i,
  /\bembargo\b/i,
  /access denied/i,
  /access is denied/i,
  /denied by security/i,
  /security policy/i,
  /отказ в доступе/i,
  /доступ запрещ/i,
  /запрет доступа/i,
  /геоблок/i,
  /недоступ\S{0,16} в (?:вашей |этой |вашем )?стран/i,
  /запрещ\S{0,12} в (?:вашей |этой )?стран/i,
];

export function grokCatalogFacts(partial: Partial<GrokCatalogFacts> = {}): GrokCatalogFacts {
  return {
    keyMissing: false,
    thrown: null,
    errorClass: null,
    httpStatus: null,
    body: '',
    modelCount: null,
    grokCount: null,
    ...partial,
  };
}

/**
 * 451 — статус сам говорит о правовой недоступности (RFC 9110).
 * 403 без текста про регион, страну или запрет доступа — не признак.
 */
export function catalogShowsAccessDenial(status: number | null, body: string): boolean {
  if (status === 451) return true;
  return ACCESS_BODY_SIGNS.some((re) => re.test(body));
}

/** Имя класса, которое можно показать. Сообщение ошибки сюда не берём. */
export function safeErrorClass(name: string | null | undefined): string | null {
  if (!name || !/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(name)) return null;
  return name;
}

function hideSecrets(text: string): string {
  return text
    .replace(/\b(?:sk|xai|gsk|key)[-_][A-Za-z0-9_-]{8,}/gi, '<ключ скрыт>')
    .replace(/Bearer\s+\S+/gi, 'Bearer <ключ скрыт>');
}

function withClass(base: string, errorClass: string | null): string {
  return errorClass ? `${base} (${errorClass})` : base;
}

export function classifyGrokCatalogLeg(connection: string, facts: GrokCatalogFacts): GrokCatalogLeg {
  const http_status = facts.httpStatus;
  if (facts.keyMissing) {
    return { connection, reason: 'ключ не задан', kind: 'no_key', http_status: null };
  }
  if (facts.thrown === 'timeout') {
    return {
      connection,
      reason: hideSecrets(withClass('таймаут', facts.errorClass)),
      kind: 'timeout',
      http_status: null,
    };
  }
  if (facts.thrown === 'network') {
    return {
      connection,
      reason: hideSecrets(withClass('сетевая ошибка', facts.errorClass)),
      kind: 'network',
      http_status: null,
    };
  }
  if (http_status !== null && http_status >= 400) {
    if (catalogShowsAccessDenial(http_status, facts.body)) {
      return {
        connection,
        reason: `геоблок или отказ в доступе (HTTP ${http_status})`,
        kind: 'geoblock',
        http_status,
      };
    }
    return { connection, reason: `HTTP ${http_status}`, kind: 'http', http_status };
  }
  if (catalogShowsAccessDenial(http_status, facts.body)) {
    return {
      connection,
      reason: http_status !== null
        ? `геоблок или отказ в доступе (HTTP ${http_status})`
        : 'геоблок или отказ в доступе',
      kind: 'geoblock',
      http_status,
    };
  }
  if (facts.modelCount === null || facts.grokCount === null) {
    return {
      connection,
      reason: 'каталог ответил, но ответ не удалось разобрать',
      kind: 'unread',
      http_status,
    };
  }
  if (facts.grokCount > 0) {
    return { connection, reason: 'каталог ответил, модели Grok есть', kind: 'ok', http_status };
  }
  if (facts.modelCount === 0) {
    return { connection, reason: 'каталог ответил пустым списком', kind: 'empty', http_status };
  }
  return {
    connection,
    reason: 'каталог ответил, но моделей Grok в нём нет',
    kind: 'empty',
    http_status,
  };
}

export function skippedXaiLeg(): GrokCatalogLeg {
  return {
    connection: GROK_CONNECTION_XAI,
    reason: 'не запрашивали: в каталоге OpenRouter уже есть модели Grok',
    kind: 'skipped',
    http_status: null,
  };
}

/** Линейка Grok из каталога OpenRouter — тот же отбор, что у getGrokCatalog. */
export function openRouterGrokLine(ids: string[]): string[] {
  return ids.filter((id) => /grok/i.test(id) && /(^|\/)x-ai\//i.test(id));
}

/** Линейка Grok из прямого каталога xAI — тот же отбор, что у getGrokCatalog. */
export function directXaiGrokLine(ids: string[]): string[] {
  return ids.filter((id) => /grok/i.test(id));
}

/**
 * Таймаут этого запроса — AbortSignal.timeout. AbortError здесь тоже таймаут:
 * другого прерывания у вызова нет. Сообщение в причину не кладём.
 */
export function thrownCatalogFailure(err: unknown): { thrown: 'timeout' | 'network'; errorClass: string | null } {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : '';
  const errorClass = safeErrorClass(name);
  if (name === 'TimeoutError' || name === 'AbortError' || /timeout|timed out/i.test(message)) {
    return { thrown: 'timeout', errorClass };
  }
  return { thrown: 'network', errorClass };
}
