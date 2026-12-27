/**
 * Аргументы tools/call: что пришло и что из этого прочитано (08.10).
 *
 * Перепись журнала за 30 дней (prod-check run 98): двенадцать отказов
 * `invalid_args` у четырёх читающих инструментов с ПУСТЫМ главным аргументом.
 * `primaryArg` отвечает пустотой только на пустой объект — то есть после
 * разбора от аргументов не оставалось ничего. Роут превращал в `{}` всё, что
 * не объект, и строку JSON тоже: мост из формата OpenAI, где
 * `function.arguments` — строка, присылает `"{\"name\":\"Авачинский\"}"`, мы
 * её выбрасывали и отвечали «нужно указать name» — агенту, который name указал.
 *
 * Здесь два правила:
 *  - строка, в которой лежит JSON-объект, читается как объект: спецификация
 *    требует объект, но наказывать агента за чужой мост не за что;
 *  - всё прочее не-объектное по-прежнему читается как `{}` (инструменты без
 *    обязательных полей так и работали, ломать их незачем), но ФОРМА
 *    запоминается: если схема потом откажет, отказ скажет, что именно
 *    пришло, а журнал — коду `invalid_args:<форма>`. Пустота и «не объект»
 *    в журнале больше не одна строка.
 */
import { oneLine } from '@/lib/security/one-line';

export type ArgumentsShape = 'object' | 'absent' | 'json_string' | 'string' | 'array' | 'other';

export interface ReadArguments {
  args: Record<string, unknown>;
  shape: ArgumentsShape;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function readToolArguments(raw: unknown): ReadArguments {
  if (raw === undefined || raw === null) return { args: {}, shape: 'absent' };
  if (isPlainObject(raw)) return { args: raw, shape: 'object' };
  if (typeof raw === 'string') {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Не JSON — не сбой, а ответ: форма 'string' уходит в отказ и в журнал.
      parsed = null;
    }
    return isPlainObject(parsed) ? { args: parsed, shape: 'json_string' } : { args: {}, shape: 'string' };
  }
  return { args: {}, shape: Array.isArray(raw) ? 'array' : 'other' };
}

/** Поля заявки, у которых строки — не уловка: пожелания пишут абзацами. Имя судит своя схема. */
const MULTILINE_ARGS: ReadonlySet<string> = new Set(['comment', 'name']);

/**
 * Короткие поля заявки — одной строкой. Название тура, жильё, перевозчик,
 * машина и направление возвращаются в ответе и в черновике на /confirm, где
 * каждая строка что-то значит: перенос внутри названия вписал бы туда чужую
 * сводку «Поездка TRIP-…: создано» (ревью безопасности #4473). Правило стоит
 * на входе вызова, а не в схеме каждого инструмента: поездка целиком берёт
 * поля до схем своих частей.
 */
export function oneLineArgs(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [
    k,
    typeof v === 'string' && !MULTILINE_ARGS.has(k) ? oneLine(v).replace(/\s+/gu, ' ') : v,
  ]));
}

const SHAPE_RU: Partial<Record<ArgumentsShape, string>> = {
  string: 'строкой, и в ней не JSON-объект',
  array: 'массивом',
  other: 'числом или логическим значением',
};

/**
 * Аргументы пришли не объектом (массив, число, строка не с JSON-объектом) —
 * фраза об этом; иначе null. Одна на читающие инструменты и на заявки: без
 * неё агент услышит «укажите name» и повторит тот же нечитаемый вызов.
 */
export function unreadableArgsNote(shape: ArgumentsShape): string | null {
  const what = SHAPE_RU[shape];
  return what ? `Аргументы пришли ${what} — их нельзя прочитать: arguments должен быть объектом JSON.` : null;
}

/**
 * Отказ схемы — текст агенту и код журнала. Текст схемы (какое поле нужно)
 * остаётся целиком; спереди — что пришло, если пришло не то, что можно
 * прочитать: иначе агент, передавший name, услышит «укажите name» и
 * повторит тот же вызов.
 */
export function argsRefusal(read: ReadArguments, schemaError: string): { message: string; code: string } {
  const unreadable = unreadableArgsNote(read.shape);
  if (unreadable) {
    return { message: `${unreadable} ${schemaError}`, code: `invalid_args:${read.shape}` };
  }
  if (Object.keys(read.args).length === 0) {
    return { message: `Аргументы не пришли: объект arguments пуст. ${schemaError}`, code: 'invalid_args:empty' };
  }
  return { message: schemaError, code: 'invalid_args' };
}
