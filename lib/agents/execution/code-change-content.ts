/**
 * Сторож СОДЕРЖИМОГО правок агента (PR-4b). Путь проверяет code-change-paths.ts;
 * здесь — что лежит внутри файла, который агент читает и пишет.
 *
 * Зачем. Разрешённые page.tsx, layout.tsx, opengraph-image.tsx и прочие файлы
 * App Router выполняются НА СЕРВЕРЕ. Правка «презентации» могла бы подтянуть
 * платежи, базу, вход или секреты окружения. Поэтому в тексте файла (и в
 * текущем, и в новом) закрыто:
 *   1. серверные директивы «use server», в том числе с экранированием
 *      ('use\u0020server', "use\x20server", восьмеричные и \u{…});
 *   2. импорты серверного слоя: lib/payments, lib/db-pool, lib/database, lib/db,
 *      lib/auth*, lib/security, lib/encryption, lib/config, app/api — по
 *      алиасу @/, по голому lib/… (baseUrl «.») и по относительному пути; а также
 *      модули Node и клиенты баз (fs, child_process, node:*, pg…);
 *   3. динамический import()/require() не из строкового литерала;
 *   4. process.env (включая process['env'], переименование process и деструктуризацию);
 *      исключение — process.env.NEXT_PUBLIC_* (публичные значения, вшиваются в
 *      сборку и не секрет); import.meta.env закрыт целиком;
 *   5. eval, Function(…) / new Function(…), Reflect.get(globalThis…), доступ к
 *      globalThis[…] и сохранение globalThis в переменную — обход закрытого process;
 *   6. комментарии между словами импорта (`from /* x *\/ '@/lib/db-pool'`) не прячут
 *      импорт: проверяются и тексты без комментариев.
 *
 * Это не разбор синтаксиса, а консервативный просмотр текста после раскрытия
 * экранирования: лучше отказать лишний раз (например, из-за «use server» в
 * комментарии), чем пропустить обход. Модуль без зависимостей: typescript в
 * рабочей сборке — devDependency, на него опираться нельзя.
 *
 * Файл лежит в lib/agents/execution/** — агенту закрыт.
 * Импортируется только серверным обработчиком; клиентским компонентам нельзя
 * (тест «сторож не попадает в клиентский код»).
 */
import { posix } from 'node:path';

export type CodeChangeContentVerdict = { ok: true } | { ok: false; reason: string };

/** Расширения файлов, где проверяется код (css, md, txt, картинки — нет). */
const CODE_FILE = /\.(?:[cm]?[jt]sx?|mdx)$/i;

/** Раскрывает экранирование строк JS: \uXXXX, \u{…}, \xXX, восьмеричные, \n, продолжение строки. */
export function decodeEscapes(text: string): string {
  return text.replace(
    /\\(?:u\{([0-9a-fA-F]{1,8})\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([0-7]{1,3})|(\r\n|[\n\r\u2028\u2029])|([\s\S]))/g,
    (_m, braced, u4, x2, oct, cont, other) => {
      try {
        if (braced !== undefined) return String.fromCodePoint(parseInt(braced, 16));
        if (u4 !== undefined) return String.fromCharCode(parseInt(u4, 16));
        if (x2 !== undefined) return String.fromCharCode(parseInt(x2, 16));
        if (oct !== undefined) return String.fromCharCode(parseInt(oct, 8));
      } catch {
        return '';
      }
      if (cont !== undefined) return '';
      const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v' };
      return simple[other] ?? other;
    },
  );
}

/** Текст для просмотра: исходник + раскрытое экранирование; невидимые символы убраны. */
function views(text: string): string[] {
  const strip = (s: string) => s.normalize('NFKC').replace(/[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu, '');
  const decoded = decodeEscapes(text);
  // Двойное раскрытие: '\\u0075se server' → '\u0075se server' → 'use server'.
  return [strip(text), strip(decoded), strip(decodeEscapes(decoded))];
}

/**
 * Тексты без комментариев. Три разбора, потому что ни один не точен без
 * настоящего парсера, а нужен каждый: (а) с учётом строк и шаблонов, (б) просто
 * вырезать блочные комментарии, (в) вырезать блочные и строчные «//…» не глядя
 * на кавычки. Исходный текст проверяется всегда рядом с ними, так что лишний
 * разбор может только добавить отказ, но не снять.
 */
export function stripComments(text: string): string[] {
  let aware = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '*') {
      const end = text.indexOf('*/', i + 2);
      aware += ' ';
      i = end === -1 ? n : end + 2;
    } else if (c === '/' && d === '/') {
      while (i < n && text[i] !== '\n' && text[i] !== '\r' && text[i] !== '\u2028' && text[i] !== '\u2029') i++;
      aware += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n && text[j] !== c) {
        if (text[j] === '\\') j++;
        else if (c !== '`' && text[j] === '\n') break;
        j++;
      }
      aware += text.slice(i, j + 1);
      i = j + 1;
    } else {
      aware += c;
      i++;
    }
  }
  const noBlock = text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ');
  const noAny = noBlock.replace(/\/\/[^\n\r\u2028\u2029]*/g, ' ');
  return [aware, noBlock, noAny];
}

const SERVER_DIRECTIVE = /(['"`])\s*use\s+server\s*\1/i;

/**
 * Есть ли в тексте строка «use server» (директива серверных действий), в том
 * числе записанная через экранирование. Проверяется где угодно в файле, а не
 * только в начале: чуть строже спецификации, зато без обходов.
 */
export function containsServerDirective(text: string): boolean {
  return views(text).some((v) => SERVER_DIRECTIVE.test(v));
}

/** Корни модулей серверного слоя (после снятия @/ и расширения, в нижнем регистре). */
export const FORBIDDEN_IMPORT_PREFIXES: readonly string[] = Object.freeze([
  'lib/payments',
  'lib/db-pool',
  'lib/database',
  'lib/db',
  'lib/auth',
  'lib/security',
  'lib/encryption',
  'lib/config',
  'app/api',
]);

/** Модули Node и клиенты баз: в презентации им не место. */
const FORBIDDEN_BARE_MODULES: ReadonlySet<string> = new Set([
  'fs', 'fs/promises', 'child_process', 'net', 'tls', 'http', 'https', 'os', 'dns', 'cluster',
  'worker_threads', 'vm', 'process', 'pg', 'postgres', 'mysql', 'mysql2', 'ioredis', 'redis',
]);

/** Причина отказа для одного спецификатора импорта или null. */
export function forbiddenImportReason(spec: string, filePath: string): string | null {
  const raw = spec.trim();
  if (raw === '') return 'пустой путь импорта';
  if (raw.includes('${')) return `импорт с подстановкой: ${raw}`;
  const lower = raw.toLowerCase();
  if (lower.startsWith('node:')) return `модуль Node «${raw}»`;
  if (FORBIDDEN_BARE_MODULES.has(lower)) return `серверный модуль «${raw}»`;
  let norm: string;
  if (lower.startsWith('./') || lower.startsWith('../') || lower === '.' || lower === '..') {
    norm = posix.normalize(posix.join(posix.dirname(filePath.replace(/\\/g, '/')), lower));
    if (norm.startsWith('../')) return `относительный импорт выходит за корень: ${raw}`;
  } else if (lower.startsWith('@/')) {
    norm = posix.normalize(lower.slice(2));
  } else if (lower.startsWith('/')) {
    norm = posix.normalize(lower.replace(/^\/+/, ''));
  } else {
    norm = posix.normalize(lower);
  }
  norm = norm.replace(/^(?:src\/)/, '').replace(/\.(?:[cm]?[jt]sx?|json)$/, '');
  for (const prefix of FORBIDDEN_IMPORT_PREFIXES) {
    if (norm === prefix || norm.startsWith(prefix)) return `импорт серверного слоя «${raw}» (${prefix})`;
  }
  return null;
}

/** Все литералы-спецификаторы из import/export…from/import()/require() и признаки нелитеральных вызовов. */
function importSpecifiers(text: string): { specs: string[]; nonLiteral: string | null } {
  const specs: string[] = [];
  const q = `(['"\`])((?:(?!\\1)[^\\n])*?)\\1`;
  const patterns: RegExp[] = [
    new RegExp(`\\bfrom\\s*${q}`, 'g'),
    new RegExp(`\\bimport\\s*${q}`, 'g'),
    new RegExp(`\\bimport\\s*\\(\\s*${q}\\s*[,)]`, 'g'),
    new RegExp(`\\brequire\\s*\\(\\s*${q}\\s*[,)]`, 'g'),
    new RegExp(`\\brequire\\s*\\.\\s*resolve\\s*\\(\\s*${q}\\s*[,)]`, 'g'),
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) specs.push(m[2]);
  }
  let nonLiteral: string | null = null;
  if (/\bimport\s*\(\s*(?!(['"`])(?:(?!\1)[^\n])*?\1\s*[,)])/.test(text)) nonLiteral = 'динамический import() не из строкового литерала';
  else if (/\brequire\s*\(\s*(?!(['"`])(?:(?!\1)[^\n])*?\1\s*[,)])/.test(text)) nonLiteral = 'require() не из строкового литерала';
  else if (/\brequire\s*(?!\s*[.(])\b/.test(text) && /[=,(:]\s*require\s*[;,)\n]/.test(text)) nonLiteral = 'require передан как значение';
  return { specs, nonLiteral };
}

/**
 * Публичные значения: process.env.NEXT_PUBLIC_NAME. Next вшивает их в сборку,
 * секретов в них нет (по соглашению Next; секрет с таким префиксом — ошибка
 * автора, а не обход сторожа). Только точная запись без пробелов, без обращения
 * через `.process` объекта и без скобок: всё остальное — как раньше отказ.
 */
const PUBLIC_ENV = /(?<![\w$.])process\.env\.NEXT_PUBLIC_[A-Za-z0-9_]*(?![\w$])/g;

const PROCESS_ENV_PATTERNS: readonly RegExp[] = [
  /\bprocess\s*(?:\?\.|\.)\s*env\b/,
  /\bprocess\s*(?:\?\.)?\s*\[/,
  /\b(?:globalThis|global|window|self)\s*(?:\?\.|\.)\s*process\b/,
  /\b(?:globalThis|global|window|self)\s*(?:\?\.)?\s*\[\s*(['"`])process\1/,
  /[=(,:]\s*process\s*[;,)\n}]/,
  /\{[^}]*\benv\b[^}]*\}\s*=\s*process\b/,
  /\bimport\.meta\.env\b/,
];

/**
 * Динамическое выполнение и доступ к process в обход слова `process`:
 * eval, Function(…) / new Function(…), Reflect.get(globalThis…), globalThis[…]
 * (в том числе склейка строк внутри скобок) и globalThis, сохранённый в переменную.
 */
const DYNAMIC_EXEC_PATTERNS: readonly { re: RegExp; why: string }[] = [
  { re: /\beval\b/, why: 'eval' },
  { re: /\bFunction\b\s*(?:\(|\.|`)/, why: 'Function(…) / new Function(…)' },
  { re: /\bnew\s+Function\b/, why: 'new Function' },
  { re: /\bReflect\s*(?:\?\.|\.)\s*get\s*\(\s*(?:globalThis|global|window|self)\b/, why: 'Reflect.get(globalThis…)' },
  { re: /\b(?:globalThis|global)\s*(?:\?\.)?\s*\[/, why: 'globalThis[…]' },
  { re: /[=(,:]\s*(?:globalThis|global)\s*[;,)\n}]/, why: 'globalThis, сохранённый в переменную или переданный как значение' },
];

/**
 * Судья содержимого. `path` — нормализованный путь репозитория (нужен для
 * относительных импортов). `which` — подпись в причине: что именно проверяем.
 */
export function judgeAgentContent(
  path: string,
  text: string,
  which: 'текущий файл' | 'новое содержимое' = 'новое содержимое',
): CodeChangeContentVerdict {
  const no = (reason: string): CodeChangeContentVerdict => ({ ok: false, reason: `${which}: ${reason}` });
  if (typeof text !== 'string') return no('содержимое не строка');
  if (containsServerDirective(text)) return no('есть «use server» (серверные действия), в том числе через экранирование');
  if (!CODE_FILE.test(path)) return { ok: true };
  const base = views(text);
  // Исходные тексты проверяются всегда, версии без комментариев — сверх них.
  const all = [...base, ...base.flatMap((v) => stripComments(v))];
  for (const view of all) {
    const { specs, nonLiteral } = importSpecifiers(view);
    if (nonLiteral) return no(nonLiteral);
    for (const spec of specs) {
      const why = forbiddenImportReason(spec, path);
      if (why) return no(why);
    }
    for (const { re, why } of DYNAMIC_EXEC_PATTERNS) {
      if (re.test(view)) return no(`${why} в правке агента закрыто (обход запрета на process.env и импорты)`);
    }
    const noPublic = view.replace(PUBLIC_ENV, ' __PUBLIC_ENV__ ');
    for (const re of PROCESS_ENV_PATTERNS) {
      if (re.test(noPublic)) return no('доступ к process.env (переменные окружения и секреты) в правке агента закрыт');
    }
  }
  return { ok: true };
}
