'use strict';
/**
 * lib/agents/evo/stale-reserved-names.js — имена, которые индекс символов
 * манифеста не пишет, а скан устаревших находок не судит.
 *
 * Модуль намеренно CommonJS (тот же приём, что lib/html/text.js): его читает
 * писатель манифеста на сборке (`scripts/write-repo-manifest.js`, голый node)
 * и статическим импортом — проверяльщик в приложении
 * (`lib/agents/evo/stale-findings.ts`). Один файл на обоих: два списка
 * разошлись бы, и имя, которое писатель выбросил, проверяльщик счёл бы
 * «отсутствующим в репозитории».
 */
// Закрытый набор. Писатель индекса и проверяльщик читают его отсюда же.
// Не расширять «и т.п.»: новое имя — отдельное осознанное изменение.
const STALE_RESERVED_NAMES = Object.freeze([
  // Ключевые и зарезервированные слова JS/TS
  'abstract', 'accessor', 'as', 'asserts', 'async', 'await',
  'break', 'case', 'catch', 'class', 'const', 'constructor', 'continue',
  'debugger', 'declare', 'default', 'delete', 'do',
  'else', 'enum', 'export', 'extends',
  'false', 'finally', 'for', 'from', 'function',
  'if', 'implements', 'import', 'in', 'infer', 'instanceof', 'interface',
  'keyof',
  'let',
  'module',
  'namespace', 'new', 'null',
  'of', 'override',
  'package', 'private', 'protected', 'public',
  'readonly', 'return',
  'satisfies', 'static', 'super', 'switch',
  'this', 'throw', 'true', 'try', 'type', 'typeof',
  'var', 'void',
  'while', 'with',
  'yield',
  // Очень частые общие методы (закрытый набор)
  'add', 'apply', 'assign', 'at',
  'bind',
  'call', 'clear', 'concat', 'copyWithin', 'create',
  'defineProperty',
  'entries', 'every',
  'fill', 'filter', 'find', 'findIndex', 'flat', 'flatMap', 'forEach', 'freeze',
  'get',
  'has', 'hasOwnProperty',
  'includes', 'indexOf', 'isPrototypeOf',
  'join',
  'keys',
  'lastIndexOf',
  'map',
  'next',
  'parse', 'pop', 'propertyIsEnumerable', 'push',
  'reduce', 'reduceRight', 'reverse',
  'set', 'shift', 'slice', 'some', 'sort', 'splice', 'stringify',
  'then', 'toJSON', 'toLocaleString', 'toString',
  'unshift',
  'valueOf', 'values',
]);
const STALE_FILE_EXTS = Object.freeze([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'sql', 'json', 'md', 'css', 'html', 'yml', 'yaml',
]);
module.exports = { STALE_RESERVED_NAMES, STALE_FILE_EXTS };
