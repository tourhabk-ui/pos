/**
 * Исход вызова публичного инструмента — один на оба протокольных входа:
 * MCP (`tools/call` в app/api/mcp/route.ts) и A2A (lib/a2a, app/api/a2a,
 * 12.10). Лимиты, журнал, стражи записи и ссылка «продолжить в Ведаре»
 * считаются один раз в `runPublicTool`; каждый вход только переводит исход на
 * свой язык: JSON-RPC-результат MCP или состояние Task в A2A. Правило,
 * реализованное дважды, разошлось бы (§12 CLAUDE.md).
 *
 * Тип живёт в lib, а не в роуте, чтобы A2A-слой не импортировал роут ради
 * типа: исполнение подставляет роут A2A, диспетчер (lib/a2a/handle) знает
 * только форму исхода.
 */
/**
 * Что стало с записью заявки — от самих мест записи, а не из текста ответа
 * (#4466): `true` — строка есть, `false` — до записи не дошло или её нет, null —
 * запись начата, а чем кончилась, неизвестно. У читающих инструментов поля нет.
 */
export interface WriteTrace { recorded?: boolean | null }

export type PublicToolOutcome =
  /** Предел выбран: сколько ждать — числом; полями — где форма ответа это допускает (lib/mcp/rate-refusal, #4722). */
  | { kind: 'rate_limited'; text: string; retryAfterSeconds: number; structured?: Record<string, unknown> }
  | { kind: 'unknown_tool'; message: string; data: { available: string[]; suggestion: string | null } }
  /**
   * Инструмент ответил отказом по входу (McpUserError) — агент передал не то.
   * `code` — причина машинным кодом (тот же, что в журнале вызовов MCP):
   * `no_consent`, `bad_phone`, `invalid_args:<поле>`, `write_guard`… По нему
   * журнал A2A называет причину отказа, не читая текст (13.11).
   */
  | ({
    kind: 'refused'; text: string; code?: string;
    /** У заявок — тот же отказ полями (`error.code`, #4466): агент не разбирает текст. */
    structured?: Record<string, unknown>;
  } & WriteTrace)
  /** Наш код упал или не смог получить данные — сбой, не «ничего нет». */
  | ({ kind: 'failed'; text: string } & WriteTrace)
  /**
   * `structured` — тот же ответ объектом, когда инструмент отдаёт JSON
   * (search/fetch для коннекторов ChatGPT): MCP кладёт его в structuredContent,
   * A2A — в DataPart. У текстовых инструментов поля нет.
   */
  | ({ kind: 'ok'; text: string; handoffUrl: string | null; structured?: Record<string, unknown> } & WriteTrace);
