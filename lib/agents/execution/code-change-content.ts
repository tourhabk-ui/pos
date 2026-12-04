/**
 * Сторож СОДЕРЖИМОГО правок агента (PR-4b → PR-4c). Путь проверяет
 * code-change-paths.ts; здесь — что лежит внутри файла, который агент читает и пишет.
 *
 * Зачем. Разрешённые page.tsx, layout.tsx, opengraph-image.tsx и прочие файлы
 * App Router выполняются НА СЕРВЕРЕ, клиентские — в браузере туриста. Правка
 * «презентации» не должна дотянуться до платежей, базы, входа, секретов
 * окружения и до выполнения произвольного кода.
 *
 * КРУГ 5: основной сторож правок кода — code-change-literal-edit.ts (режим «только
 * литералы»: структура файла до и после одинакова, меняется лишь текст). Этот файл —
 * ВТОРАЯ ЛИНИЯ: судья круга 4 (белый список кода ниже) гоняется по новому тексту, если
 * базовый файл его проходит; для новых и существующих .md/.txt/.css он по-прежнему
 * основной. Он не стал мягче: всё, что отказывал на круге 4, он отказывает и сейчас.
 *
 * PR-4c: регэкспы по тексту заменены разбором кода (TypeScript compiler API,
 * только синтаксис, без программы и типов). Независимый читатель показал, что
 * текстовый просмотр обходится: регэксп-литерал с кавычкой сбивает вырезание
 * комментариев, `.constructor` даёт Function, globalThis уходит в массив или
 * `as any`, а один из шаблонов давал ReDoS (97 с на 4 КБ). Разбор не видит
 * комментариев и строк там, где их нет, и не знает катастрофического возврата.
 *
 * Схема — белый список: разрешено только известное, неизвестное — отказ.
 *   0. Вход больше MAX_GUARD_CHARS — отказ; не строка — отказ; файл с ошибкой
 *      разбора — отказ; парсер не загрузился — отказ (fail-closed).
 *   1. «use server» — отказ: в любой строке кода (после раскрытия экранирования
 *      самим парсером) и, консервативно, в сыром тексте любого файла.
 *   2. Импорты (статические, export…from, import x = require, import()):
 *      только строковый литерал и только из белого списка — пакеты UI
 *      (BARE_ALLOWED), алиас @/ и относительные пути в корнях ALLOWED_ROOTS, кроме
 *      серверного слоя FORBIDDEN_IMPORT_PREFIXES. data:, http(s):, node:*, модули
 *      Node и всё незнакомое — отказ.
 *   3. process — отказ при любом упоминании, кроме ровно process.env.NEXT_PUBLIC_*
 *      (через точку, без ?. и скобок). import.meta — отказ целиком.
 *   4. eval, Function, require, module, exports, Reflect, __webpack_require__ и
 *      подобные — отказ при любом упоминании как значения (в типах — можно).
 *   5. globalThis / global / window / self / top / parent / frames и document —
 *      только `X.имя`, `X['литерал']`, `typeof X`, `'k' in X` (через скобки, as, !).
 *      `const w = window` (имя объявлено один раз) — псевдоним только для чтения:
 *      `w.имя` можно, вызов метода, запись, delete, передача значением — отказ.
 *      Иначе значение (массив, spread, аргумент) и вычисляемый ключ — отказ.
 *   6. Запретные имена свойств (constructor, __proto__, prototype, getPrototypeOf,
 *      getOwnPropertyDescriptor(s), process, eval, Function, innerHTML, outerHTML,
 *      srcdoc, insertAdjacentHTML, createElement, cloneElement, document.write…) —
 *      отказ через точку, литеральный или свёрнутый ключ, деструктуризацию,
 *      строковый литерал-аргумент и каждое имя ключа литерала объекта.
 *   7. obj[expr] (круги 2–3): ключ — литерал, свёртка в известную незапретную
 *      строку или заведомое число. Неизвестный ключ можно только прочитать в
 *      безвредное место (текст и атрибут JSX, шаблон, сравнение, String()/Number());
 *      вызов, передача, return, массив — отказ. Запись `acc[k] = v` — только на
 *      свежий `{}` / Object.create(null) этой же функции или аккумулятор reduce.
 *      Для таблицы-литерала файла можно отдать значение компоненту и положить в
 *      поле объекта. Свёртка и обход AST имеют явную глубину (MAX_FOLD_DEPTH /
 *      MAX_WALK_DEPTH): при превышении — отказ, а не переполнение стека.
 *   8. setTimeout / setInterval / setImmediate / execScript — первым аргументом
 *      только стрелка, function-выражение, функция файла или resolve из new Promise.
 *      new Function закрыт как Function. with — отказ. Строка «javascript:» — отказ.
 *   9. <script> в JSX — только type="application/ld+json"; iframe/object/embed/base
 *      и next/script — отказ, в том числе когда имя тега берётся из переменной,
 *      в значении которой есть такой тег (`const Tag = u ? 'div' : 'script'`).
 *      dangerouslySetInnerHTML — ТОЛЬКО на <script type="application/ld+json">
 *      с { __html: jsonLdHtml(…) } из @/lib/seo/json-ld-html (JSON.stringify не
 *      экранирует «<»: на div это XSS, в script — выход через </script>).
 *  10. КРУГ 4 — запрет СЕМЕЙСТВ возможностей целиком (а не отдельных приёмов):
 *      a. Строковые декодеры как класс: atob, btoa, decodeURIComponent, decodeURI,
 *         unescape, escape, String.fromCharCode/fromCodePoint, TextDecoder,
 *         JSON.parse, structuredClone (в любой записи: window.atob, JSON['parse'],
 *         псевдоним, деструктуризация, свёрнутый ключ). Разрешены JSON.stringify и
 *         encodeURIComponent — они кодируют, но не превращают данные в имена.
 *      b. JSX-spread — только объектный литерал со статическими проверенными
 *         ключами (`{...{className: 'a'}}`); идентификатор, вызов, let/const,
 *         параметр, вложенный spread — отказ.
 *      c. createElement / React.createElement / cloneElement — отказ целиком.
 *      d. Object.assign — только со свежим литералом первым аргументом прямо в
 *         вызове (`Object.assign({}, a, b)`); цель-идентификатор/элемент — отказ.
 *      e. setAttribute / setAttributeNS — только литеральное имя из белого списка:
 *         class, id, role, title, alt, tabindex, aria-*, data-*; не вызовом
 *         (псевдоним, деструктуризация) — отказ.
 *      f. location (location, window.location, document.location, globalThis…):
 *         только чтение полей (pathname, search, hash, origin…) и location.reload()
 *         без аргументов. Присваивание, ++/compound, деструктуризация-запись,
 *         assign/replace, псевдоним и передача значением — отказ.
 *      g. URL.createObjectURL, Blob, DOMParser, document.createElement(NS),
 *         document.write/writeln, execCommand, append/insertBefore/replaceWith и
 *         подобные с узлом из createElement — отказ.
 *      Разрешение имён Object / JSON / atob / location / document идёт по
 *      лексической области (resolvesToGlobal): объявление параметра `Object`
 *      или `location` где-то в файле больше НЕ отключает проверку в другом месте.
 *
 * Обычный текст, JSX-текст, комментарии, имена атрибутов и типы отказов не дают.
 *
 * Тексты (.md, .txt) и стили (.css) не код: в них ищется опасная
 * разметка (script, iframe, on*=, javascript: в том числе через HTML-entity,
 * expression()). Для .css сначала линейно снимаются комментарии и CSS-escape
 * (\40, \69mport), затем отказ на любой @import, на url() с внешним адресом
 * (http/https или //), на @config и @plugin (tailwind исполняет JS при сборке).
 * В .md — ещё MDX import/export в начале строки. Вход больше MAX_GUARD_CHARS —
 * отказ до разбора. .mdx разобрать нечем — отказ.
 *
 * Чего сторож НЕ ловит (и не может, статически): URL-приёмники —
 * `<a href={location.hash.slice(1)}>` (javascript: по клику), window.open(x),
 * router.push(x), `el.href = x`, формы action; отправку данных на чужой адрес
 * (fetch, <img src>, <link>); данные из `.json()`; динамический тег из параметра
 * (`<props.as>`); логику, которая вредна, но написана обычным кодом. Закрыть
 * URL-приёмники правилом «значение начинается с литерала» сломало бы 139 из 380
 * разрешённых .tsx-файлов, поэтому они остаются остаточным риском.
 * Последняя преграда — человек, который мержит PR агента.
 *
 * typescript в рабочей сборке — devDependency. Чтобы он доехал до образа,
 * next.config.js явно держит его во внешних серверных пакетах
 * (serverExternalPackages) и добавляет lib/typescript.js в трассировку
 * (outputFileTracingIncludes) маршрутов, которые зовут исполнитель агента.
 * Загружается лениво: если модуля всё же нет, сторож отказывает на любую правку
 * (агент перестаёт править, но не роняет исполнитель и очередь ядра).
 *
 * Файл лежит в lib/agents/execution/** — агенту закрыт.
 * Импортируется только серверным обработчиком; клиентским компонентам нельзя
 * (тест «сторож не попадает в клиентский код»).
 */
import { posix } from 'node:path';
import type * as TS from 'typescript';

export type CodeChangeContentVerdict = { ok: true } | { ok: false; reason: string };

/** Предел входа сторожа (символов). Исполнитель режет AI-файлы на 40 000. */
export const MAX_GUARD_CHARS = 120_000;
/** Явная глубина свёртки и обхода AST: при превышении — отказ, не переполнение стека. */
const MAX_FOLD_DEPTH = 50;
const MAX_WALK_DEPTH = 200;

/** Код, который разбирается парсером. */
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/i;
const MDX_FILE = /\.mdx$/i;
const TEXT_FILE = /\.(?:md|txt)$/i;
const CSS_FILE = /\.css$/i;

// ── Парсер ────────────────────────────────────────────────────────────────────

let tsModule: typeof TS | null | undefined;

/** Ленивая загрузка typescript; null — модуля нет (тогда отказ, не падение). */
export function loadTypescript(): typeof TS | null {
  if (tsModule !== undefined) return tsModule;
  try {
    tsModule = require('typescript') as typeof TS;
    if (typeof tsModule?.createSourceFile !== 'function') tsModule = null;
  } catch {
    tsModule = null;
  }
  return tsModule;
}

/** Только для тестов: подменить загрузчик (проверка fail-closed). */
export function __setTypescriptForTests(mod: typeof TS | null | undefined): void {
  tsModule = mod;
}

// ── Экранирование и «use server» ─────────────────────────────────────────────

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

/** Невидимые и управляющие символы убираются, совместимые формы приводятся (NFKC). */
function plain(s: string): string {
  return s.normalize('NFKC').replace(/[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu, '');
}

/** Текст для просмотра: исходник + раскрытое экранирование (дважды). */
function views(text: string): string[] {
  const decoded = decodeEscapes(text);
  return [plain(text), plain(decoded), plain(decodeEscapes(decoded))];
}

/** Без вложенных квантификаторов: время линейно от длины. */
const SERVER_DIRECTIVE = /(['"`])\s*use\s+server\s*\1/i;
const SERVER_WORDS = /^\s*use\s+server\s*$/i;

/**
 * Есть ли в тексте строка «use server» (директива серверных действий), в том
 * числе записанная через экранирование. Проверяется где угодно в файле, а не
 * только в начале: чуть строже спецификации, зато без обходов.
 */
export function containsServerDirective(text: string): boolean {
  return views(text).some((v) => SERVER_DIRECTIVE.test(v));
}

// ── Импорты: белый список ─────────────────────────────────────────────────────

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
  // PR-4c: агенты, админка, почта, брони и прочее, что действует, а не показывает.
  'lib/agent', // agent, agents, agent-cabinet
  'lib/admin',
  'lib/email',
  'lib/booking', // booking, bookings
  'lib/ai',
  'lib/gigachat',
  'lib/notifications',
  'lib/telegram',
  'lib/max',
  'lib/leads',
  'lib/crm',
  'lib/account',
  'lib/storage',
  'lib/scraping',
  'lib/integrations',
  'lib/octo',
  'lib/support',
  'lib/moderation',
  'lib/mesh',
  'lib/manager-queue',
  'lib/loyalty',
  'lib/sales',
  'lib/a2a',
  'lib/compute-fund',
  'lib/platform-settings',
  'lib/rate-limit',
]);

/** Корни репозитория, из которых агенту можно импортировать (по @/ и относительно). */
export const ALLOWED_ROOTS: readonly string[] = Object.freeze(['app', 'components', 'hooks', 'contexts', 'lib', 'types']);

/** Пакеты, которые можно импортировать по голому имени: UI и Next. Остальное — отказ. */
export const BARE_ALLOWED: ReadonlySet<string> = new Set([
  'react',
  'react-dom',
  'next',
  'next/link',
  'next/navigation',
  'next/image',
  'next/dynamic',
  'next/og',
  'next/headers',
  'next/server',
  'next/cache',
  'next/font/google',
  'next/font/local',
  'lucide-react',
  'framer-motion',
  'leaflet',
  'leaflet.markercluster',
  'maplibre-gl',
  'lottie-web',
]);

/** Пакеты, из которых можно брать только файлы стилей (`pkg/…/x.css`). */
const CSS_PACKAGES: readonly string[] = ['leaflet', 'leaflet.markercluster', 'maplibre-gl'];

/** Модули Node и клиенты баз: причина отказа называет их прямо. */
const FORBIDDEN_BARE_MODULES: ReadonlySet<string> = new Set([
  'fs', 'fs/promises', 'child_process', 'net', 'tls', 'http', 'https', 'os', 'dns', 'cluster',
  'worker_threads', 'vm', 'process', 'module', 'pg', 'postgres', 'mysql', 'mysql2', 'ioredis', 'redis',
]);

/** Причина отказа для одного спецификатора импорта или null (разрешён). */
export function forbiddenImportReason(spec: string, filePath: string): string | null {
  const raw = plain(spec).trim();
  if (raw === '') return 'пустой путь импорта';
  if (raw.length > 300) return 'слишком длинный путь импорта';
  if (raw.includes('${')) return `импорт с подстановкой: ${raw}`;
  const lower = raw.toLowerCase();
  if (/^[a-z][a-z0-9+.-]*:/.test(lower)) {
    if (lower.startsWith('node:')) return `модуль Node «${raw}»`;
    return `импорт по схеме URL «${raw.slice(0, 60)}» (data:, http(s): и прочие закрыты)`;
  }
  if (lower.startsWith('//')) return `импорт по сетевому адресу «${raw.slice(0, 60)}»`;
  if (FORBIDDEN_BARE_MODULES.has(lower)) return `серверный модуль «${raw}»`;
  if (/[?#\\]/.test(lower)) return `импорт с ?, # или обратной косой: ${raw}`;

  let norm: string;
  if (lower.startsWith('./') || lower.startsWith('../') || lower === '.' || lower === '..') {
    norm = posix.normalize(posix.join(posix.dirname(filePath.replace(/\\/g, '/')), lower));
    if (norm.startsWith('../') || norm === '..') return `относительный импорт выходит за корень: ${raw}`;
  } else if (lower.startsWith('@/')) {
    norm = posix.normalize(lower.slice(2));
    if (norm.startsWith('../') || norm === '..') return `импорт выходит за корень: ${raw}`;
  } else if (lower.startsWith('/')) {
    return `абсолютный путь импорта: ${raw}`;
  } else {
    // Голое имя пакета: только белый список.
    if (BARE_ALLOWED.has(raw)) return null;
    for (const pkg of CSS_PACKAGES) {
      if (raw.startsWith(`${pkg}/`) && /^[A-Za-z0-9_./-]+\.css$/.test(raw) && !raw.includes('..')) return null;
    }
    return `пакет «${raw}» не в белом списке импортов агента`;
  }

  norm = norm.replace(/^(?:src\/)/, '').replace(/\.(?:[cm]?[jt]sx?|json)$/, '');
  for (const prefix of FORBIDDEN_IMPORT_PREFIXES) {
    if (norm === prefix || norm.startsWith(prefix)) return `импорт серверного слоя «${raw}» (${prefix})`;
  }
  const root = norm.split('/')[0];
  if (!ALLOWED_ROOTS.includes(root)) return `импорт из «${root}/» не в белом списке корней агента`;
  return null;
}

// ── Запретные имена ───────────────────────────────────────────────────────────

/** Имена, которые как значение (не в типах) упоминать нельзя вовсе. */
const BANNED_IDENTIFIERS: ReadonlySet<string> = new Set([
  'eval', 'Function', 'require', 'module', 'exports', 'Reflect',
  '__non_webpack_require__', '__webpack_require__', '__webpack_modules__', '__dirname', '__filename',
  'importScripts', 'execScript', 'AsyncFunction', 'GeneratorFunction',
  // Создание элементов: агент меняет JSX, а не строит DOM/React-элементы по данным.
  'createElement', 'cloneElement', 'createElementNS',
]);

/**
 * Глобальные имена семейств «строковые декодеры» и «сборка DOM из данных». Упоминание
 * значения, которое разрешается в глобальное имя (не в локальное объявление), — отказ.
 * JSON и Object, location разбирает отдельная логика (допустимо только .stringify, .member
 * и чтение полей).
 */
const FAMILY_GLOBALS: ReadonlySet<string> = new Set([
  'atob', 'btoa', 'decodeURIComponent', 'decodeURI', 'unescape', 'escape', 'TextDecoder', 'structuredClone',
  'Blob', 'DOMParser',
]);

/** Установщики атрибутов: только литеральное имя из короткого белого списка. */
const ATTR_SETTERS: ReadonlySet<string> = new Set(['setAttribute', 'setAttributeNS']);
const SAFE_ATTR_NAME = /^(?:class|id|role|title|alt|tabindex|aria-[a-z0-9-]+|data-[a-z0-9-]+)$/;

/** Части location, которые можно читать (запись, вызов, передача значением — отказ). */
const LOCATION_READ_PROPS: ReadonlySet<string> = new Set(['hash', 'search', 'pathname', 'host', 'hostname', 'origin', 'port', 'protocol', 'href']);

/** Глобальный объект и его псевдонимы: только доступ к свойству по имени или литералу. */
const GLOBAL_ALIASES: ReadonlySet<string> = new Set(['globalThis', 'global', 'window', 'self', 'top', 'parent', 'frames']);

/**
 * Псевдонимы, которые часто бывают обычными локальными именами (const top = rect.top).
 * Если файл сам объявляет такое имя, правило псевдонима к нему не применяется:
 * получить в него глобальный объект нельзя — все пути к нему закрыты выше.
 */
const SOFT_ALIASES: ReadonlySet<string> = new Set(['self', 'top', 'parent', 'frames']);

/** Безопасный помощник JSON-LD репозитория: экранирует </script> и прочее. */
const SAFE_HTML_HELPERS: readonly { module: string; name: string }[] = [{ module: '@/lib/seo/json-ld-html', name: 'jsonLdHtml' }];

/** Имена свойств, закрытые через точку, литеральный ключ, деструктуризацию и строку. */
const BANNED_PROPS: ReadonlySet<string> = new Set([
  'constructor', '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
  'getPrototypeOf', 'setPrototypeOf', 'getOwnPropertyDescriptor', 'getOwnPropertyDescriptors',
  'getOwnPropertyNames', 'defineProperty', 'defineProperties', 'caller', 'callee', 'prototype',
  'process', 'eval', 'Function', 'require', 'globalThis', 'global', 'mainModule', 'binding', 'dlopen',
  'defaultView', 'contentWindow', 'contentDocument', 'opener', 'frames',
  'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'srcdoc', 'createContextualFragment',
  'fromCharCode', 'fromCodePoint', 'execScript', 'importScripts', 'dangerouslySetInnerHTML', '__html',
  // Строковые декодеры: ключ или адрес, собранный из данных во время выполнения.
  'atob', 'btoa', 'decodeURIComponent', 'decodeURI', 'unescape', 'TextDecoder', 'structuredClone',
  // Создание узлов и документов, ссылки на Blob, разбор HTML в документ, execCommand.
  'createElement', 'createElementNS', 'cloneElement', 'createObjectURL', 'Blob', 'DOMParser', 'parseFromString',
  'importNode', 'adoptNode', 'createHTMLDocument', 'createDocument', 'execCommand', 'setHTMLUnsafe', 'parseHTMLUnsafe',
  'setAttributeNode', 'setAttributeNodeNS', 'setNamedItem', 'setNamedItemNS', 'createAttribute', 'createAttributeNS',
]);

/** Теги, которые нельзя создавать ни в JSX, ни через createElement. */
const DANGEROUS_TAGS: ReadonlySet<string> = new Set(['script', 'iframe', 'object', 'embed', 'frame', 'frameset', 'base']);

/** Схемы, исполняющие код из строки-адреса. */
const SCRIPT_URL = /(?:java|vb)script\s*:/i;

/** Свойства, закрытые только у document (write/writeln — обычные слова у других объектов). */
const BANNED_DOCUMENT_PROPS: ReadonlySet<string> = new Set(['write', 'writeln', 'open', 'domain', 'cookie']);

/**
 * Строковые значения, которые сами по себе — ключ к обходу (let k = 'constructor'; f[k]).
 * 'process', 'eval' и подобные сюда НЕ входят: как обычные слова они встречаются в
 * данных, а ключом к глобальному объекту их не применить — вычисляемый ключ у
 * globalThis/window закрыт, Reflect закрыт.
 */
const BANNED_STRING_VALUES: ReadonlySet<string> = new Set([
  'constructor', '__proto__', 'prototype', 'mainModule', '__html', 'dangerouslySetInnerHTML',
  'getPrototypeOf', 'getOwnPropertyDescriptor', 'getOwnPropertyDescriptors',
]);

const TIMER_CALLS: ReadonlySet<string> = new Set(['setTimeout', 'setInterval', 'setImmediate', 'execScript']);

const PUBLIC_ENV_NAME = /^NEXT_PUBLIC_[A-Za-z0-9_]+$/;

// ── Разбор ────────────────────────────────────────────────────────────────────

function scriptKind(ts: typeof TS, path: string): TS.ScriptKind {
  const p = path.toLowerCase();
  if (p.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (p.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(p)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

class Refusal extends Error {}

/**
 * Проверка кода разбором. Возвращает причину отказа или null. Любое исключение
 * внутри — отказ (fail-closed).
 */
export function judgeCodeAst(path: string, text: string): string | null {
  const ts = loadTypescript();
  if (!ts) return 'парсер кода (typescript) недоступен — правка не проверена, отказ';
  let sf: TS.SourceFile;
  try {
    sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(ts, path));
  } catch (err) {
    return `разбор кода упал: ${err instanceof Error ? err.message.slice(0, 120) : 'ошибка'}`;
  }
  const diags = (sf as unknown as { parseDiagnostics?: readonly TS.Diagnostic[] }).parseDiagnostics;
  if (!Array.isArray(diags)) return 'разбор кода не дал диагностики — отказ';
  if (diags.length > 0) {
    const d = diags[0];
    const msg = ts.flattenDiagnosticMessageText(d.messageText, ' ');
    return `код не разбирается (синтаксическая ошибка: ${msg.slice(0, 120)})`;
  }

  // const-строки файла: для свёртки ключей вида const k = 'constr' + 'uctor'; x[k].
  const constStrings = new Map<string, string>();
  // Имена, объявленные в файле, и источник импортированных имён.
  const declared = new Set<string>();
  // Сколько раз имя объявлено в файле (в любой области). Сворачивать и считать
  // псевдонимом можно только имя, объявленное ровно один раз: иначе тень
  // (`const k = 'a'` снаружи, `const k = atob(…)` внутри) подменит значение.
  const declCount = new Map<string, number>();
  const imported = new Map<string, { module: string; name: string }>();
  // Использования имён как значений (для проверки переменной с непроверяемым значением).
  const refsByName = new Map<string, TS.Identifier[]>();
  // const T = { … } / [ … ] — таблицы-литералы файла.
  const literalTables = new Set<string>();
  // const w = window / globalThis / document — псевдоним только для чтения свойств.
  const aliasVars = new Map<string, string>();
  // Функции файла, объявленные ровно один раз: function f() {} и const f = () => …
  const knownFunctions = new Set<string>();
  // const Tag = cond ? 'div' : 'script' — имя, у которого в значении встречается опасный тег.
  const dangerousTagVars = new Set<string>();
  // let/const acc = {} | Object.create(null) — «свежий мешок» той же функции.
  const freshBags = new Set<string>();
  const freshBagDecls = new Map<string, TS.Node>();
  const uniquelyDeclared = (name: string): boolean => (declCount.get(name) ?? 0) === 1;

  const refuse = (why: string): never => {
    throw new Refusal(why);
  };

  const idName = (n: TS.Identifier | TS.PrivateIdentifier): string => ts.idText(n as TS.Identifier);

  const strValue = (n: TS.Node): string | null => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    return null;
  };

  /** Свёртка строкового выражения в константу или null (не сворачивается). */
  const fold = (n: TS.Node, depth = 0): string | null => {
    if (depth > MAX_FOLD_DEPTH) refuse(`свёртка выражения глубже ${MAX_FOLD_DEPTH} — отказ`);
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n)) {
      return fold(n.expression, depth + 1);
    }
    const s = strValue(n);
    if (s !== null) return s;
    if (ts.isNumericLiteral(n)) return n.text;
    if (ts.isIdentifier(n)) return uniquelyDeclared(idName(n)) ? constStrings.get(idName(n)) ?? null : null;
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l = fold(n.left, depth + 1);
      const r = fold(n.right, depth + 1);
      return l !== null && r !== null ? l + r : null;
    }
    if (ts.isTemplateExpression(n)) {
      let out = n.head.text;
      for (const span of n.templateSpans) {
        const v = fold(span.expression, depth + 1);
        if (v === null) return null;
        out += v + span.literal.text;
      }
      return out;
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const method = idName(n.expression.name);
      if (method === 'join' && ts.isArrayLiteralExpression(n.expression.expression)) {
        const parts = n.expression.expression.elements.map((e) => fold(e, depth + 1));
        if (parts.some((p) => p === null)) return null;
        const sep = n.arguments.length === 0 ? ',' : fold(n.arguments[0], depth + 1);
        return sep === null ? null : parts.join(sep);
      }
      if (method === 'concat') {
        const base = fold(n.expression.expression, depth + 1);
        const args = n.arguments.map((a) => fold(a, depth + 1));
        return base !== null && args.every((a) => a !== null) ? base + args.join('') : null;
      }
      if (['toLowerCase', 'toUpperCase', 'trim', 'normalize'].includes(method)) {
        const base = fold(n.expression.expression, depth + 1);
        if (base === null) return null;
        if (method === 'toLowerCase') return base.toLowerCase();
        if (method === 'toUpperCase') return base.toUpperCase();
        if (method === 'trim') return base.trim();
        return base.normalize();
      }
    }
    return null;
  };

  const checkStringValue = (value: string, where: string) => {
    const v = plain(value);
    if (BANNED_STRING_VALUES.has(v.trim())) refuse(`строка «${v.trim()}» (${where}) — ключ к обходу сторожа`);
    if (SERVER_WORDS.test(v)) refuse('есть «use server» (серверные действия), в том числе через экранирование');
    if (SCRIPT_URL.test(v)) refuse('ссылка javascript: в правке агента закрыта');
  };

  /** Обёртки, через которые псевдоним глобального объекта остаётся «тем же объектом». */
  const unwrapUp = (n: TS.Node): TS.Node => {
    let cur = n;
    for (let i = 0; i < MAX_WALK_DEPTH && cur.parent; i++) {
      const p = cur.parent;
      if (!((ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) ||
        ts.isSatisfiesExpression(p) || ts.isTypeAssertionExpression(p)) && p.expression === cur)) break;
      cur = p;
    }
    return cur;
  };

  const inTypePosition = (n: TS.Node): boolean => {
    for (let p: TS.Node | undefined = n.parent; p; p = p.parent) {
      if (ts.isTypeNode(p) && !ts.isExpressionWithTypeArguments(p)) return true;
      if (ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)) return true;
      if (ts.isExpressionWithTypeArguments(p) && p.parent && ts.isHeritageClause(p.parent) && p.parent.token === ts.SyntaxKind.ImplementsKeyword) return true;
      if (ts.isStatement(p) || ts.isSourceFile(p)) return false;
    }
    return false;
  };

  /** Идентификатор в позиции, где он не значение (имя свойства, атрибута, метки, объявления). */
  const isNonValueName = (id: TS.Identifier): boolean => {
    const p = id.parent;
    if (!p) return false;
    if (ts.isPropertyAccessExpression(p) && p.name === id) return true;
    if (ts.isQualifiedName(p)) return true;
    if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) ||
      ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isGetAccessorDeclaration(p) ||
      ts.isSetAccessorDeclaration(p) || ts.isEnumMember(p)) && p.name === id) return true;
    if (ts.isJsxAttribute(p) && p.name === id) return true;
    if (ts.isJsxNamespacedName(p)) return true;
    if (ts.isLabeledStatement(p) || ts.isBreakStatement(p) || ts.isContinueStatement(p)) return true;
    if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isNamespaceExport(p)) return true;
    if (ts.isBindingElement(p) && p.propertyName === id) return true;
    if (ts.isMetaProperty(p)) return true;
    return false;
  };

  const isDeclarationName = (id: TS.Identifier): boolean => {
    const p = id.parent;
    if (!p) return false;
    return (
      ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) ||
        ts.isClassExpression(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isTypeParameterDeclaration(p) ||
        ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p) || ts.isEnumDeclaration(p) || ts.isModuleDeclaration(p)) &&
        (p as { name?: TS.Node }).name === id)
    );
  };

  // ── Разрешение имени: глобальное или локальное объявление в видимой области ──
  // Файловое declared.has(name) не годится: `function z(Object) {}` где-то в файле
  // отключало бы проверку везде. Здесь имя считается локальным, только если оно
  // объявлено в области, которая реально охватывает ссылку. Сомнение — глобальное.
  const scopeNamesCache = new Map<TS.Node, Set<string>>();
  const collectBindingNames = (b: TS.BindingName, out: Set<string>, depth = 0): void => {
    if (depth > MAX_WALK_DEPTH) refuse(`образец деструктуризации глубже ${MAX_WALK_DEPTH} — отказ`);
    if (ts.isIdentifier(b)) {
      out.add(idName(b));
      return;
    }
    for (const el of b.elements) if (ts.isBindingElement(el)) collectBindingNames(el.name, out, depth + 1);
  };
  const collectStatementNames = (stmts: readonly TS.Statement[], out: Set<string>): void => {
    for (const st of stmts) {
      if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) collectBindingNames(d.name, out);
      else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) out.add(idName(st.name));
      else if (ts.isModuleDeclaration(st) && ts.isIdentifier(st.name)) out.add(idName(st.name));
      else if (ts.isImportEqualsDeclaration(st)) out.add(idName(st.name));
      else if (ts.isImportDeclaration(st) && st.importClause) {
        const c = st.importClause;
        if (c.name) out.add(idName(c.name));
        if (c.namedBindings) {
          if (ts.isNamespaceImport(c.namedBindings)) out.add(idName(c.namedBindings.name));
          else for (const el of c.namedBindings.elements) out.add(idName(el.name));
        }
      }
    }
  };
  /** var-объявления поднимаются до функции/файла: ищем их, не заходя во вложенные функции. */
  const collectVarNames = (n: TS.Node, out: Set<string>, depth = 0): void => {
    if (depth > MAX_WALK_DEPTH) refuse(`обход var-объявлений глубже ${MAX_WALK_DEPTH} — отказ`);
    if (ts.isVariableDeclarationList(n) && !(n.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const))) {
      for (const d of n.declarations) collectBindingNames(d.name, out);
    }
    ts.forEachChild(n, (c) => {
      if (ts.isFunctionLike(c) || ts.isClassLike(c)) return;
      collectVarNames(c, out, depth + 1);
    });
  };
  const namesOfScope = (scope: TS.Node): Set<string> | null => {
    const cached = scopeNamesCache.get(scope);
    if (cached) return cached;
    let out: Set<string> | null = null;
    if (ts.isSourceFile(scope)) {
      out = new Set();
      collectStatementNames(scope.statements, out);
      collectVarNames(scope, out);
    } else if (ts.isBlock(scope) || ts.isModuleBlock(scope)) {
      out = new Set();
      collectStatementNames(scope.statements, out);
    } else if (ts.isCaseBlock(scope)) {
      out = new Set();
      for (const c of scope.clauses) collectStatementNames(c.statements, out);
    } else if (ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) {
      out = new Set();
      const init = scope.initializer;
      if (init && ts.isVariableDeclarationList(init)) for (const d of init.declarations) collectBindingNames(d.name, out);
    } else if (ts.isCatchClause(scope)) {
      out = new Set();
      if (scope.variableDeclaration) collectBindingNames(scope.variableDeclaration.name, out);
    } else if (ts.isFunctionLike(scope)) {
      out = new Set();
      for (const prm of scope.parameters) collectBindingNames(prm.name, out);
      if ((ts.isFunctionExpression(scope)) && scope.name) out.add(idName(scope.name));
      if ('body' in scope && scope.body) collectVarNames(scope.body as TS.Node, out);
    } else if ((ts.isClassExpression(scope) || ts.isClassDeclaration(scope)) && scope.name) {
      out = new Set([idName(scope.name)]);
    }
    if (out) scopeNamesCache.set(scope, out);
    return out;
  };
  /** Ссылка `id` разрешается в глобальное имя (нет объявления в охватывающих областях). */
  const resolvesToGlobal = (id: TS.Identifier): boolean => {
    const name = idName(id);
    for (let a: TS.Node | undefined = id.parent, i = 0; a && i < 2000; a = a.parent, i++) {
      const names = namesOfScope(a);
      if (names && names.has(name)) return false;
    }
    return true;
  };
  /** Выражение — глобальный объект/документ или псевдоним на него (основа для .location и т. п.). */
  const isGlobalBase = (e: TS.Expression, depth = 0): boolean => {
    if (depth > 10) return false;
    const c = unwrapExprEarly(e);
    if (ts.isIdentifier(c)) {
      const nm = idName(c);
      if (aliasVars.has(nm)) return true;
      if (GLOBAL_ALIASES.has(nm)) return resolvesToGlobal(c) || !SOFT_ALIASES.has(nm);
      return nm === 'document' && resolvesToGlobal(c);
    }
    if (ts.isPropertyAccessExpression(c)) {
      const nm = idName(c.name);
      return (GLOBAL_ALIASES.has(nm) || nm === 'document') && isGlobalBase(c.expression, depth + 1);
    }
    return false;
  };
  const unwrapExprEarly = (e: TS.Expression): TS.Expression => {
    let cur = e;
    for (let i = 0; i < MAX_WALK_DEPTH; i++) {
      if (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur) ||
        ts.isSatisfiesExpression(cur) || ts.isTypeAssertionExpression(cur)) cur = cur.expression;
      else break;
    }
    return cur;
  };

  /**
   * `const w = window` (можно через as/!/скобки): имя объявлено в файле ровно один
   * раз и дальше используется только для чтения свойств (checkAliasVarUse).
   */
  const isReadOnlyAliasDeclaration = (top: TS.Node): boolean => {
    const d = top.parent;
    if (!d || !ts.isVariableDeclaration(d) || d.initializer !== top || !ts.isIdentifier(d.name)) return false;
    if (!d.parent || !ts.isVariableDeclarationList(d.parent) || !(d.parent.flags & ts.NodeFlags.Const)) return false;
    return aliasVars.has(idName(d.name));
  };

  /**
   * Использование псевдонима глобального объекта: только чтение свойства по имени
   * или литералу (не из запретных), typeof и `in`. Вызов метода через псевдоним,
   * присваивание, delete, ++/-- на любом звене цепочки (w.a.b() и w.a.b = … тоже),
   * передача значением, вычисляемый ключ — отказ.
   * Так псевдоним не умеет ничего сверх прямого `window.имя`, а то, что умеет,
   * проверяется теми же правилами.
   */
  const checkAliasVarUse = (id: TS.Identifier, alias: string, of: string) => {
    const top = unwrapUp(id);
    const p = top.parent;
    const label = `${alias} (= ${of})`;
    if (!p) refuse(`${label} как значение`);
    if (ts.isTypeOfExpression(p)) return;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword && p.right === top) return;
    let access: TS.Node | null = null;
    let prop: string | null = null;
    if (ts.isPropertyAccessExpression(p) && p.expression === top) {
      access = p;
      prop = idName(p.name);
    } else if (ts.isElementAccessExpression(p) && p.expression === top) {
      access = p;
      prop = strValue(p.argumentExpression) ?? (ts.isNumericLiteral(p.argumentExpression) ? p.argumentExpression.text : null);
      if (prop === null) refuse(`${label}[…] с вычисляемым ключом в правке агента закрыт`);
    }
    if (!access || prop === null) refuse(`${label} как значение (в переменной, аргументе, spread) в правке агента закрыт — только чтение свойств`);
    const k = plain(prop as string);
    if (BANNED_PROPS.has(k) || GLOBAL_ALIASES.has(k) || BANNED_IDENTIFIERS.has(k) || BANNED_STRING_VALUES.has(k) ||
      (of === 'document' && BANNED_DOCUMENT_PROPS.has(k))) {
      refuse(`${label}.${k} в правке агента закрыт`);
    }
    // Вся цепочка от псевдонима: w.a.b.c(…) и w.a.b = … тоже вызов и запись через него.
    let a = unwrapUp(access as TS.Node);
    while (a.parent && ((ts.isPropertyAccessExpression(a.parent) || ts.isElementAccessExpression(a.parent)) && a.parent.expression === a)) {
      a = unwrapUp(a.parent);
    }
    const ap = a.parent;
    if (ap && (ts.isCallExpression(ap) || ts.isNewExpression(ap) || ts.isTaggedTemplateExpression(ap)) && (ap as { expression?: TS.Node }).expression === a) {
      refuse(`вызов через псевдоним ${label} в правке агента закрыт — только чтение`);
    }
    if (ap && ts.isBinaryExpression(ap) && ap.left === a && ap.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && ap.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      refuse(`присваивание через псевдоним ${label} в правке агента закрыто`);
    }
    if (ap && (ts.isDeleteExpression(ap) || ((ts.isPrefixUnaryExpression(ap) || ts.isPostfixUnaryExpression(ap)) &&
      (ap.operator === ts.SyntaxKind.PlusPlusToken || ap.operator === ts.SyntaxKind.MinusMinusToken)))) {
      refuse(`изменение через псевдоним ${label} в правке агента закрыто`);
    }
    if (k === 'document') checkDocumentUse(access as TS.Node, `${alias}.document`);
  };

  const checkGlobalAliasUse = (id: TS.Identifier, name: string) => {
    const top = unwrapUp(id);
    const p = top.parent;
    if (!p) refuse(`${name} как значение`);
    if (ts.isTypeOfExpression(p)) return;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword && p.right === top) return;
    if (ts.isPropertyAccessExpression(p) && p.expression === top) {
      const prop = idName(p.name);
      if (BANNED_PROPS.has(prop) || GLOBAL_ALIASES.has(prop) || BANNED_IDENTIFIERS.has(prop)) refuse(`${name}.${prop} в правке агента закрыт`);
      if (prop === 'document') checkDocumentUse(p, `${name}.document`);
      return;
    }
    if (isReadOnlyAliasDeclaration(top)) return;
    if (ts.isElementAccessExpression(p) && p.expression === top) {
      const key = strValue(p.argumentExpression) ?? (ts.isNumericLiteral(p.argumentExpression) ? p.argumentExpression.text : null);
      if (key === null) refuse(`${name}[…] с вычисляемым ключом в правке агента закрыт (обход запрета на process)`);
      const k = plain(key as string);
      if (BANNED_PROPS.has(k) || GLOBAL_ALIASES.has(k) || BANNED_IDENTIFIERS.has(k) || BANNED_STRING_VALUES.has(k)) refuse(`${name}['${k}'] в правке агента закрыт`);
      return;
    }
    refuse(`${name} как значение (в переменной, массиве, spread, аргументе, as) в правке агента закрыт — обход запрета на process`);
  };

  /**
   * document (и window.document): как и глобальный объект — только `.имя` не из
   * запретных, литеральный ключ, typeof и `in`. В переменную — нельзя, иначе
   * `const d = document; d.write(…)` обходит запрет на document.write.
   */
  const checkDocumentUse = (node: TS.Node, label: string) => {
    const top = unwrapUp(node);
    const p = top.parent;
    if (!p) refuse(`${label} как значение`);
    if (ts.isTypeOfExpression(p)) return;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword && p.right === top) return;
    if (label === 'document' && isReadOnlyAliasDeclaration(top)) return;
    if (ts.isPropertyAccessExpression(p) && p.expression === top) {
      const prop = idName(p.name);
      if (BANNED_DOCUMENT_PROPS.has(prop) || BANNED_PROPS.has(prop)) refuse(`${label}.${prop} в правке агента закрыт`);
      return;
    }
    if (ts.isElementAccessExpression(p) && p.expression === top) {
      const key = strValue(p.argumentExpression);
      if (key === null) refuse(`${label}[…] с вычисляемым ключом в правке агента закрыт`);
      const k = plain(key as string);
      if (BANNED_DOCUMENT_PROPS.has(k) || BANNED_PROPS.has(k)) refuse(`${label}['${k}'] в правке агента закрыт`);
      return;
    }
    refuse(`${label} как значение (в переменной, аргументе, as) в правке агента закрыт`);
  };

  const checkProcessUse = (id: TS.Identifier) => {
    const p = id.parent;
    if (
      p && ts.isPropertyAccessExpression(p) && p.expression === id && !p.questionDotToken && idName(p.name) === 'env' &&
      p.parent && ts.isPropertyAccessExpression(p.parent) && p.parent.expression === p && !p.parent.questionDotToken &&
      PUBLIC_ENV_NAME.test(idName(p.parent.name)) &&
      // Ровно запись process.env.NEXT_PUBLIC_X: без пробелов и комментариев внутри.
      p.parent.getText(sf) === `process.env.${idName(p.parent.name)}`
    ) {
      const outer = p.parent.parent;
      // Публичное значение нельзя переприсвоить или удалить.
      if (outer && ts.isBinaryExpression(outer) && outer.left === p.parent && outer.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && outer.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        refuse('присваивание в process.env в правке агента закрыто');
      }
      if (outer && ts.isDeleteExpression(outer)) refuse('delete process.env… в правке агента закрыт');
      return;
    }
    refuse('доступ к process.env (переменные окружения и секреты) в правке агента закрыт; можно только process.env.NEXT_PUBLIC_*');
  };

  const MEMBER_WHERES: ReadonlySet<string> = new Set(['через точку', 'литеральный ключ', 'свёрнутый ключ']);
  const checkPropName = (name: string, where: string, objectNode?: TS.Node) => {
    const n = plain(name);
    if (BANNED_PROPS.has(n)) refuse(`свойство «${n}» (${where}) в правке агента закрыто`);
    // setAttribute как значение, ключ литерала, деструктуризация — нельзя: только вызов
    // с именем из белого списка (checkAttrSetter).
    if (ATTR_SETTERS.has(n) && !MEMBER_WHERES.has(where)) refuse(`${n} (${where}) в правке агента закрыт`);
    const isDocObject = !!objectNode && ((ts.isIdentifier(objectNode) && idName(objectNode) === 'document') ||
      (ts.isPropertyAccessExpression(objectNode) && idName(objectNode.name) === 'document'));
    if (isDocObject && BANNED_DOCUMENT_PROPS.has(n)) {
      refuse(`document.${n} в правке агента закрыт`);
    }
  };

  const checkImportSpec = (spec: TS.Expression | undefined, kind: string) => {
    if (!spec) return;
    const s = strValue(spec);
    if (s === null) refuse(`${kind} не из строкового литерала`);
    const why = forbiddenImportReason(s as string, path);
    if (why) refuse(why);
  };

  /** Литерал объекта/массива стоит слева от присваивания (в том числе вложенно) или в for…of/in. */
  const isAssignmentTarget = (lit: TS.Node): boolean => {
    let cur: TS.Node = lit;
    for (let i = 0; i < 100 && cur.parent; i++) {
      const p: TS.Node = cur.parent;
      if (ts.isBinaryExpression(p)) return p.left === cur && p.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === cur) return true;
      if (ts.isParenthesizedExpression(p) || ts.isObjectLiteralExpression(p) || ts.isArrayLiteralExpression(p) ||
        ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isSpreadAssignment(p) || ts.isSpreadElement(p)) {
        cur = p;
        continue;
      }
      return false;
    }
    return false;
  };

  const calleeName = (e: TS.Expression): string | null => {
    let cur: TS.Expression = e;
    while (ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur) || ts.isAsExpression(cur)) cur = cur.expression;
    if (ts.isIdentifier(cur)) return idName(cur);
    if (ts.isPropertyAccessExpression(cur)) return idName(cur.name);
    if (ts.isElementAccessExpression(cur)) return strValue(cur.argumentExpression);
    return null;
  };

  /** Код-строка как аргумент таймера: литерал, шаблон, склейка. */
  const isStringy = (n: TS.Node): boolean => {
    let cur = n;
    while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur)) cur = cur.expression;
    if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur) || ts.isTemplateExpression(cur)) return true;
    if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.PlusToken) return isStringy(cur.left) || isStringy(cur.right) || fold(cur) !== null;
    if (ts.isIdentifier(cur) && constStrings.has(idName(cur))) return true;
    if (ts.isCallExpression(cur) && calleeName(cur.expression) === 'String') return true;
    if (ts.isCallExpression(cur) && ['join', 'concat', 'toString', 'repeat', 'replace', 'slice'].includes(calleeName(cur.expression) ?? '')) return true;
    return false;
  };

  /**
   * Первый аргумент таймера: стрелка, function-выражение, функция файла,
   * объявленная ровно один раз, или resolve/reject из `new Promise((resolve) => …)`.
   * Всё прочее (строка, atob(…), свойство, параметр) — неизвестно, отказ.
   */
  const isKnownFunction = (n: TS.Node): boolean => {
    let cur = n;
    while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur) || ts.isSatisfiesExpression(cur)) cur = cur.expression;
    if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) return true;
    if (!ts.isIdentifier(cur)) return false;
    const name = idName(cur);
    if (knownFunctions.has(name) && uniquelyDeclared(name)) return true;
    // resolve в new Promise((resolve, reject) => …): параметр исполнителя Promise.
    if (!uniquelyDeclared(name) || declared.has('Promise')) return false;
    for (let p: TS.Node | undefined = cur.parent; p; p = p.parent) {
      if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p))) {
        const idx = p.parameters.findIndex((prm) => ts.isIdentifier(prm.name) && idName(prm.name) === name);
        if (idx === -1) continue;
        const call = p.parent;
        return idx <= 1 && !!call && ts.isNewExpression(call) && call.arguments?.[0] === p &&
          ts.isIdentifier(call.expression) && idName(call.expression) === 'Promise';
      }
    }
    return false;
  };

  /** Идентификатор — счётчик `for (let i = <число>; …; i++)`, который в цикле не переприсваивается и не затеняется. */
  const isLoopCounter = (id: TS.Identifier): boolean => {
    const name = idName(id);
    for (let p: TS.Node | undefined = id.parent; p; p = p.parent) {
      if (ts.isFunctionLike(p) && p.parameters.some((prm) => bindsName(prm.name, name))) return false;
      if (!ts.isForStatement(p)) continue;
      const init = p.initializer;
      if (!init || !ts.isVariableDeclarationList(init) || !(init.flags & ts.NodeFlags.Let)) continue;
      const decl = init.declarations.find((d) => ts.isIdentifier(d.name) && idName(d.name) === name);
      if (!decl) continue;
      if (init.declarations.length !== 1 || !decl.initializer || !isNumericExpr(decl.initializer, null)) return false;
      const inc = p.incrementor;
      const incOk = !!inc && (
        ((ts.isPostfixUnaryExpression(inc) || ts.isPrefixUnaryExpression(inc)) &&
          (inc.operator === ts.SyntaxKind.PlusPlusToken || inc.operator === ts.SyntaxKind.MinusMinusToken) &&
          ts.isIdentifier(inc.operand) && idName(inc.operand) === name) ||
        (ts.isBinaryExpression(inc) && ts.isIdentifier(inc.left) && idName(inc.left) === name &&
          (inc.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken || inc.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken) &&
          ts.isNumericLiteral(inc.right)));
      if (!incOk) return false;
      // В условии и теле — ни присваивания, ни повторного объявления этого имени.
      let tainted = false;
      const scan = (m: TS.Node): void => {
        if (tainted) return;
        if (ts.isBinaryExpression(m) && m.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && m.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
          if (assignsName(m.left, name)) tainted = true;
        }
        if (ts.isIdentifier(m) && idName(m) === name && isDeclarationName(m)) tainted = true;
        ts.forEachChild(m, scan);
      };
      if (p.condition) scan(p.condition);
      scan(p.statement);
      return !tainted;
    }
    return false;
  };

  const bindsName = (b: TS.BindingName, name: string): boolean => {
    if (ts.isIdentifier(b)) return idName(b) === name;
    return b.elements.some((e) => !ts.isOmittedExpression(e) && bindsName(e.name, name));
  };

  const assignsName = (target: TS.Node, name: string): boolean => {
    let found = false;
    const walk = (m: TS.Node): void => {
      if (found) return;
      if (ts.isIdentifier(m) && idName(m) === name) {
        const pp = m.parent;
        if (!(pp && ts.isPropertyAccessExpression(pp) && pp.name === m)) found = true;
      }
      if (ts.isElementAccessExpression(m) || ts.isPropertyAccessExpression(m)) return; // a[i] = … меняет a, не i
      ts.forEachChild(m, walk);
    };
    walk(target);
    return found;
  };

  /**
   * Выражение, чьё значение — заведомо число (или BigInt): числовой литерал,
   * счётчик цикла, унарные + - ~, арифметика и побитовые операции (их результат
   * всегда число), `+` только между такими же, тернарный оператор из таких же,
   * Math.*(…) и Number/parseInt/parseFloat(…) при незатенённых именах.
   */
  const isNumericExpr = (n: TS.Node, _ctx: null): boolean => {
    let cur = n;
    while (ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur)) cur = cur.expression;
    if (ts.isNumericLiteral(cur) || ts.isBigIntLiteral(cur)) return true;
    if (ts.isIdentifier(cur)) return isLoopCounter(cur);
    if (ts.isPrefixUnaryExpression(cur)) {
      if (cur.operator === ts.SyntaxKind.PlusToken || cur.operator === ts.SyntaxKind.MinusToken || cur.operator === ts.SyntaxKind.TildeToken) return true;
      return false;
    }
    if (ts.isBinaryExpression(cur)) {
      const k = cur.operatorToken.kind;
      const arith = [
        ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken, ts.SyntaxKind.PercentToken,
        ts.SyntaxKind.AsteriskAsteriskToken, ts.SyntaxKind.BarToken, ts.SyntaxKind.AmpersandToken, ts.SyntaxKind.CaretToken,
        ts.SyntaxKind.LessThanLessThanToken, ts.SyntaxKind.GreaterThanGreaterThanToken, ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
      ];
      if (arith.includes(k)) return true;
      if (k === ts.SyntaxKind.PlusToken) return isNumericExpr(cur.left, null) && isNumericExpr(cur.right, null);
      return false;
    }
    if (ts.isConditionalExpression(cur)) return isNumericExpr(cur.whenTrue, null) && isNumericExpr(cur.whenFalse, null);
    if (ts.isCallExpression(cur)) {
      const e = cur.expression;
      if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && idName(e.expression) === 'Math' && !declared.has('Math')) return true;
      if (ts.isIdentifier(e) && ['Number', 'parseInt', 'parseFloat'].includes(idName(e)) && !declared.has(idName(e))) return true;
    }
    return false;
  };

  const unwrapExpr = (e: TS.Expression): TS.Expression => {
    let cur = e;
    for (let i = 0; i < MAX_WALK_DEPTH; i++) {
      if (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur) ||
        ts.isSatisfiesExpression(cur) || ts.isTypeAssertionExpression(cur)) {
        cur = cur.expression;
        continue;
      }
      break;
    }
    return cur;
  };

  /** Свежий пустой объект: `{}` (через as/!) или `Object.create(null)`. */
  const isFreshEmptyObject = (e: TS.Expression): boolean => {
    const cur = unwrapExpr(e);
    if (ts.isObjectLiteralExpression(cur) && cur.properties.length === 0) return true;
    if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression) &&
      ts.isIdentifier(cur.expression.expression) && idName(cur.expression.expression) === 'Object' &&
      idName(cur.expression.name) === 'create' && resolvesToGlobal(cur.expression.expression) &&
      cur.arguments.length === 1 && cur.arguments[0].kind === ts.SyntaxKind.NullKeyword) return true;
    return false;
  };

  const functionOf = (n: TS.Node): TS.Node | null => {
    for (let p: TS.Node | undefined = n.parent, i = 0; p && i < MAX_WALK_DEPTH; p = p.parent, i++) {
      if (ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isArrowFunction(p) ||
        ts.isMethodDeclaration(p) || ts.isConstructorDeclaration(p) || ts.isGetAccessorDeclaration(p) ||
        ts.isSetAccessorDeclaration(p)) return p;
    }
    return null;
  };

  const isReassignedIn = (name: string, scope: TS.Node): boolean => {
    for (const ref of refsByName.get(name) ?? []) {
      if (!(ref.pos >= scope.pos && ref.end <= scope.end)) continue;
      const top = unwrapUp(ref);
      const p = top.parent;
      if (!p) continue;
      if (ts.isBinaryExpression(p) && p.left === top && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return true;
      if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
        (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) return true;
    }
    return false;
  };

  /** Имя — первый параметр reduce/reduceRight, начальное значение — свежий `{}` / Object.create(null). */
  const isReduceFreshAcc = (id: TS.Identifier): boolean => {
    const name = idName(id);
    const fn = functionOf(id);
    if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return false;
    const first = fn.parameters[0];
    if (!first || !ts.isIdentifier(first.name) || idName(first.name) !== name) return false;
    if (declaredInside(fn, name) !== 1) return false;
    const top = unwrapUp(fn);
    const call = top.parent;
    if (!call || !ts.isCallExpression(call) || call.arguments[0] !== top) return false;
    const method = calleeName(call.expression);
    if (method !== 'reduce' && method !== 'reduceRight') return false;
    if (call.arguments.length < 2 || !isFreshEmptyObject(call.arguments[1])) return false;
    if (isReassignedIn(name, fn)) return false;
    return true;
  };

  const isFreshBagRef = (e: TS.Expression): boolean => {
    const cur = unwrapExpr(e);
    if (isFreshEmptyObject(cur)) return true;
    if (!ts.isIdentifier(cur)) return false;
    const name = idName(cur);
    if (isReduceFreshAcc(cur)) return true;
    if (!freshBags.has(name) || !uniquelyDeclared(name)) return false;
    const decl = freshBagDecls.get(name);
    const fn = functionOf(cur);
    if (!decl || !fn || functionOf(decl) !== fn) return false;
    if (isReassignedIn(name, fn)) return false;
    return true;
  };

  const isFunctionLikeExpr = (e: TS.Expression): boolean => {
    const cur = unwrapExpr(e);
    if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur) || ts.isClassExpression(cur)) return true;
    if (ts.isIdentifier(cur) && knownFunctions.has(idName(cur))) return true;
    return false;
  };

  const objectKeyText = (name: TS.PropertyName): string | null => {
    if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return idName(name);
    if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) || ts.isNumericLiteral(name)) return name.text;
    if (ts.isComputedPropertyName(name)) return fold(name.expression);
    return null;
  };

  /**
   * Объектный литерал, у которого все ключи статические (литерал или сворачиваются
   * в строку; их проверяет visit через checkPropName), а вложенный spread — тоже
   * такой литерал. Идентификатор, вызов, параметр, let — не источник: объект мог
   * быть изменён после объявления (Object.assign(bag, …), bag[k] = …).
   */
  const isStaticObjectLiteral = (e: TS.Expression, depth = 0): boolean => {
    if (depth > 20) return false;
    const cur = unwrapExpr(e);
    if (!ts.isObjectLiteralExpression(cur)) return false;
    for (const prop of cur.properties) {
      if (ts.isSpreadAssignment(prop)) {
        if (!isStaticObjectLiteral(prop.expression, depth + 1)) return false;
        continue;
      }
      if (ts.isShorthandPropertyAssignment(prop) || ts.isPropertyAssignment(prop) ||
        ts.isMethodDeclaration(prop) || ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
        if (!prop.name || objectKeyText(prop.name) === null) return false;
        continue;
      }
      return false;
    }
    return true;
  };

  /** Object.<method>: `Object` разрешается в глобальное имя (не локальное объявление). */
  const isObjectMethodCall = (e: TS.Expression, method: string): boolean => {
    const cur = unwrapExpr(e);
    let obj: TS.Expression | null = null;
    let key: string | null = null;
    if (ts.isPropertyAccessExpression(cur)) {
      obj = unwrapExpr(cur.expression);
      key = idName(cur.name);
    } else if (ts.isElementAccessExpression(cur)) {
      obj = unwrapExpr(cur.expression);
      key = strValue(cur.argumentExpression) ?? fold(cur.argumentExpression);
    }
    if (!obj || !ts.isIdentifier(obj) || idName(obj) !== 'Object' || key !== method) return false;
    return resolvesToGlobal(obj);
  };

  /** Object.assign / fromEntries / create — только вызовом (не как значение). */
  const checkObjectMemberValue = (access: TS.PropertyAccessExpression | TS.ElementAccessExpression) => {
    for (const m of ['assign', 'fromEntries', 'create']) {
      if (!isObjectMethodCall(access, m)) continue;
      const top = unwrapUp(access);
      const parent = top.parent;
      if (!(parent && ts.isCallExpression(parent) && parent.expression === top)) refuse(`Object.${m} как значение в правке агента закрыт`);
    }
  };

  /** Изменяется ли выражение: запись, ++/--, delete, вызов как функции, цель деструктуризации. */
  const isWriteTarget = (top: TS.Node): boolean => {
    const p = top.parent;
    if (!p) return false;
    if (ts.isBinaryExpression(p) && p.left === top && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return true;
    if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) return true;
    if (ts.isDeleteExpression(p)) return true;
    if ((ts.isCallExpression(p) || ts.isNewExpression(p) || ts.isTaggedTemplateExpression(p)) && (p as { expression: TS.Node }).expression === top) return true;
    if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === top) return true;
    if (ts.isArrayLiteralExpression(p) && isAssignmentTarget(p)) return true;
    if (ts.isSpreadElement(p) && p.parent && ts.isArrayLiteralExpression(p.parent) && isAssignmentTarget(p.parent)) return true;
    if (ts.isPropertyAssignment(p) && p.initializer === top && ts.isObjectLiteralExpression(p.parent) && isAssignmentTarget(p.parent)) return true;
    if (ts.isShorthandPropertyAssignment(p) && ts.isObjectLiteralExpression(p.parent) && isAssignmentTarget(p.parent)) return true;
    return false;
  };

  /**
   * location (глобальный, window.location, document.location, self/top/parent.location):
   * только чтение hash, search, pathname, host, hostname, origin, port, protocol, href
   * и `location.reload()` без аргументов. Запись, assign, replace, передача значением —
   * отказ: так уходят на javascript:/data: адрес.
   */
  const checkLocationUse = (L: TS.Node) => {
    const top = unwrapUp(L);
    const p = top.parent;
    if (!p) refuse('location как значение в правке агента закрыт');
    if (ts.isTypeOfExpression(p)) return;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword && p.right === top) return;
    let name: string | null = null;
    let access: TS.Node | null = null;
    if (ts.isPropertyAccessExpression(p) && p.expression === top) {
      name = idName(p.name);
      access = p;
    } else if (ts.isElementAccessExpression(p) && p.expression === top) {
      name = strValue(p.argumentExpression) ?? fold(p.argumentExpression);
      access = p;
    }
    if (name === null || access === null) refuse('location как значение (переменная, аргумент, запись, деструктуризация) в правке агента закрыт — только чтение полей');
    const top2 = unwrapUp(access as TS.Node);
    if (name === 'reload') {
      const c = top2.parent;
      if (c && ts.isCallExpression(c) && c.expression === top2 && c.arguments.length === 0) return;
      refuse('location.reload — только вызов без аргументов');
    }
    if (!LOCATION_READ_PROPS.has(plain(name as string))) refuse(`location.${name} (навигация или значение) в правке агента закрыт`);
    if (isWriteTarget(top2)) refuse(`запись или вызов location.${name} в правке агента закрыты`);
  };

  /** setAttribute(name, …) / setAttributeNS(null, name, …): только литеральное имя из белого списка. */
  const checkAttrSetter = (access: TS.Node, name: string) => {
    const top = unwrapUp(access);
    const c = top.parent;
    if (!c || !ts.isCallExpression(c) || c.expression !== top) refuse(`${name} не вызовом (как значение) в правке агента закрыт`);
    const call = c as TS.CallExpression;
    if (call.arguments.some((a) => ts.isSpreadElement(a))) refuse(`${name} со spread-аргументами в правке агента закрыт`);
    let idx = 0;
    if (name === 'setAttributeNS') {
      idx = 1;
      const ns = call.arguments[0];
      if (!ns || unwrapExpr(ns).kind !== ts.SyntaxKind.NullKeyword) refuse('setAttributeNS — только с пространством null');
    }
    const a = call.arguments[idx];
    const v = a ? fold(a) : null;
    if (v === null) refuse(`${name} с именем, которое нельзя проверить до выполнения, в правке агента закрыт`);
    const lv = plain(v as string);
    if (!SAFE_ATTR_NAME.test(lv)) refuse(`${name}('${lv.slice(0, 40)}') в правке агента закрыт: можно class, id, role, title, alt, tabindex, aria-*, data-*`);
  };

  /** dangerouslySetInnerHTML — только на <script type="application/ld+json">. */
  const isLdJsonScript = (el: TS.Node | undefined): boolean => {
    if (!el || !(ts.isJsxOpeningElement(el) || ts.isJsxSelfClosingElement(el))) return false;
    if (!ts.isIdentifier(el.tagName) || idName(el.tagName) !== 'script') return false;
    if (el.attributes.properties.some((a) => ts.isJsxSpreadAttribute(a))) return false;
    const t = el.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'type');
    return !!t && ts.isJsxAttribute(t) && !!t.initializer && ts.isStringLiteral(t.initializer) && t.initializer.text === 'application/ld+json';
  };

  /**
   * Единственный разрешённый { __html: … }: `{ __html: jsonLdHtml(…) }` (jsonLdHtml из
   * @/lib/seo/json-ld-html, объявлен один раз) как значение dangerouslySetInnerHTML
   * у <script type="application/ld+json">. Голый JSON.stringify не экранирует «<»:
   * на <div> он даёт DOM-XSS, в script — выход через </script>.
   */
  const isSanctionedHtmlObject = (obj: TS.Node): boolean => {
    if (!ts.isObjectLiteralExpression(obj) || obj.properties.length !== 1) return false;
    const prop = obj.properties[0];
    if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name) || idName(prop.name) !== '__html') return false;
    const v = unwrapExpr(prop.initializer);
    if (!ts.isCallExpression(v) || !ts.isIdentifier(v.expression)) return false;
    const local = idName(v.expression);
    const src = imported.get(local);
    if (!src || !uniquelyDeclared(local) || !SAFE_HTML_HELPERS.some((h) => h.module === src.module && h.name === src.name)) return false;
    let c: TS.Node = obj;
    while (c.parent && ts.isParenthesizedExpression(c.parent)) c = c.parent;
    const je = c.parent;
    if (!je || !ts.isJsxExpression(je)) return false;
    const attr = je.parent;
    if (!attr || !ts.isJsxAttribute(attr) || attr.name.getText(sf) !== 'dangerouslySetInnerHTML' || attr.initializer !== je) return false;
    const el = attr.parent && attr.parent.parent;
    return isLdJsonScript(el);
  };

  const isSafeFromEntries = (e: TS.Expression): boolean => {
    const cur = unwrapExpr(e);
    if (!ts.isArrayLiteralExpression(cur)) return false;
    for (const el of cur.elements) {
      if (ts.isSpreadElement(el)) return false;
      const pair = unwrapExpr(el);
      if (!ts.isArrayLiteralExpression(pair) || pair.elements.length < 1) return false;
      const k = pair.elements[0];
      if (ts.isSpreadElement(k)) return false;
      const folded = strValue(k) ?? fold(k);
      if (folded !== null) checkPropName(folded, 'ключ Object.fromEntries');
      else if (!(ts.isNumericLiteral(unwrapExpr(k)) || isNumericExpr(k, null))) return false;
    }
    return true;
  };

  /**
   * Ключ obj[expr]: литерал, свёртка в известную строку (не запретную) или число.
   * Всё прочее — отказ: ключ, собранный во время выполнения (atob, decodeURIComponent,
   * split/reverse/join, параметр, свойство), может оказаться 'constructor',
   * '__proto__' или 'innerHTML'.
   */
  /** Особые члены, доступные и через точку, и через свёрнутый ключ. */
  const memberHooks = (access: TS.ElementAccessExpression, key: string) => {
    const k = plain(key);
    if (ATTR_SETTERS.has(k)) checkAttrSetter(access, k);
    if (k === 'location' && isGlobalBase(access.expression)) checkLocationUse(access);
  };

  const checkElementKey = (n: TS.ElementAccessExpression) => {
    const arg = n.argumentExpression;
    checkObjectMemberValue(n);
    const lit = strValue(arg);
    if (lit !== null) {
      checkPropName(lit, 'литеральный ключ', n.expression);
      memberHooks(n, lit);
      return;
    }
    if (ts.isNumericLiteral(arg)) return;
    const folded = fold(arg);
    if (folded !== null) {
      checkPropName(folded, 'свёрнутый ключ', n.expression);
      checkStringValue(folded, 'свёрнутый ключ');
      memberHooks(n, folded);
      return;
    }
    if (isNumericExpr(arg, null)) return;
    if (guardedByHasOwn(n)) return;
    // Ключ неизвестен. Значение такого чтения может оказаться чем угодно из
    // прототипа (Function через 'constructor', Object.prototype через '__proto__').
    // Безвредно оно, только пока его не вызывают, не пишут в него, не отдают
    // наружу: тогда чтение разрешено (checkTaintedUse). Запись obj[k] = … — отказ.
    const why = taintedUseProblem(n, 0, new Set(), isLiteralTable(n.expression));
    if (why === null) return;
    refuse(`obj[…] с ключом, который нельзя проверить до выполнения (${arg.getText(sf).slice(0, 60)}), в правке агента закрыт: ${why}. Можно литерал, свёрнутую строку, число, счётчик for; неизвестный ключ — только для чтения в разметку, шаблон или сравнение`);
  };

  const COMPARE_OPS: readonly TS.SyntaxKind[] = [
    ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken,
    ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanEqualsToken,
    ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken,
    ts.SyntaxKind.PercentToken, ts.SyntaxKind.AsteriskAsteriskToken,
  ];
  const PASS_OPS: readonly TS.SyntaxKind[] = [
    ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken,
  ];
  const SAFE_CONVERTERS: ReadonlySet<string> = new Set(['String', 'Number', 'Boolean', 'isNaN', 'isFinite', 'parseInt', 'parseFloat']);

  /** Тег JSX — встроенный элемент (div, span, img…), не компонент. */
  const intrinsicTag = (el: TS.Node | undefined): boolean => {
    if (!el || !(ts.isJsxOpeningElement(el) || ts.isJsxSelfClosingElement(el))) return false;
    return ts.isIdentifier(el.tagName) && /^[a-z]/.test(idName(el.tagName));
  };

  /**
   * Куда уходит значение E, прочитанное по неизвестному ключу. null — безвредно,
   * иначе причина. Разрешено: дочерний текст и атрибут встроенного элемента JSX
   * (кроме on*, ref, dangerouslySetInnerHTML), шаблонная строка без тега,
   * сравнение и арифметика, условие, typeof/!/void, String()/Number()…, чтение
   * свойства (оно наследует ту же проверку), const-переменная (проверяется каждое её
   * использование). Вызов, new, запись, delete, ++, передача в функцию, return,
   * spread, массив и объект — отказ.
   */
  /**
   * Объект — таблица-литерал файла: `const T = { … }` или `[ … ]` (через as const /
   * satisfies), имя объявлено ровно один раз. Чтение T[k] по неизвестному ключу даёт
   * либо значение из литерала (его проверил сторож), либо член Object.prototype /
   * Array.prototype (Object, Array, toString…) — не Function и не произвольный код.
   */
  /** Область const-объявления: ближайший блок, тело функции, case или файл. */
  const declScope = (d: TS.Node): TS.Node | null => {
    for (let q: TS.Node | undefined = d.parent; q; q = q.parent) {
      if (ts.isBlock(q) || ts.isSourceFile(q) || ts.isCaseClause(q) || ts.isDefaultClause(q) || ts.isModuleBlock(q) ||
        ts.isForStatement(q) || ts.isForOfStatement(q) || ts.isForInStatement(q)) return q;
    }
    return null;
  };

  /** Сколько раз имя объявлено внутри узла (с вложенными областями). */
  const declaredInside = (scope: TS.Node, name: string): number => {
    let c = 0;
    const walk = (m: TS.Node, depth = 0): void => {
      if (depth > MAX_WALK_DEPTH) refuse(`обход области глубже ${MAX_WALK_DEPTH} — отказ`);
      if (ts.isIdentifier(m) && idName(m) === name && isDeclarationName(m)) c++;
      ts.forEachChild(m, (ch) => walk(ch, depth + 1));
    };
    walk(scope);
    return c;
  };

  /**
   * Санкционированный вид для неизвестного ключа: `Object.hasOwn(T, k) ? T[k] : …`
   * или `Object.hasOwn(T, k) && T[k]`. Собственное свойство — не член прототипа:
   * ни 'constructor' → Function, ни '__proto__' → Object.prototype. T и k — простые
   * имена, совпадают текстом; Object не затенён.
   */
  const guardedByHasOwn = (n: TS.ElementAccessExpression): boolean => {
    if (declared.has('Object')) return false;
    // Только простые имена: у цепочки через точку может быть геттер, который во
    // второй раз вернёт другой объект или другой ключ.
    if (!ts.isIdentifier(n.expression) || !ts.isIdentifier(n.argumentExpression)) return false;
    const objText = n.expression.getText(sf);
    const keyText = n.argumentExpression.getText(sf);
    const isGuard = (c: TS.Expression): boolean => {
      while (ts.isParenthesizedExpression(c)) c = c.expression;
      return ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) &&
        ts.isIdentifier(c.expression.expression) && idName(c.expression.expression) === 'Object' &&
        idName(c.expression.name) === 'hasOwn' && c.arguments.length === 2 &&
        c.arguments[0].getText(sf) === objText && c.arguments[1].getText(sf) === keyText;
    };
    let cur: TS.Node = n;
    while (cur.parent && (ts.isParenthesizedExpression(cur.parent) || ts.isAsExpression(cur.parent) || ts.isNonNullExpression(cur.parent))) cur = cur.parent;
    const p = cur.parent;
    if (!p) return false;
    if (ts.isConditionalExpression(p) && p.whenTrue === cur) return isGuard(p.condition);
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && p.right === cur) return isGuard(p.left);
    return false;
  };

  const isLiteralTable = (obj: TS.Expression): boolean => {
    let o: TS.Expression = obj;
    while (ts.isParenthesizedExpression(o) || ts.isNonNullExpression(o) || ts.isAsExpression(o)) o = o.expression;
    if (!ts.isIdentifier(o)) return false;
    const name = idName(o);
    return literalTables.has(name) && uniquelyDeclared(name);
  };

  const taintedUseProblem = (expr: TS.Node, depth: number, seen: Set<string>, table: boolean): string | null => {
    if (depth > 30) return `цепочка использования глубже 30 — отказ`;
    let cur: TS.Node = expr;
    for (;;) {
      const p = cur.parent;
      if (!p) return 'значение без места';
      if ((ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertionExpression(p)) && p.expression === cur) { cur = p; continue; }
      if (ts.isBinaryExpression(p) && PASS_OPS.includes(p.operatorToken.kind)) { cur = p; continue; }
      if (ts.isConditionalExpression(p) && p.condition !== cur) { cur = p; continue; }
      break;
    }
    const p = cur.parent as TS.Node;
    if (ts.isConditionalExpression(p)) return null; // условие
    if (ts.isJsxExpression(p)) {
      const host = p.parent;
      if (host && ts.isJsxAttribute(host)) {
        const attr = host.name.getText(sf);
        if (/^on[A-Z]/.test(attr) || attr === 'ref' || attr === 'dangerouslySetInnerHTML') return `атрибут ${attr}`;
        if (attr === 'key') return null; // key React не передаёт компоненту
        return intrinsicTag(host.parent?.parent) || table ? null : `атрибут компонента (${attr}) — компонент может вызвать значение`;
      }
      if (host && ts.isJsxElement(host)) return intrinsicTag(host.openingElement) || table ? null : 'дочерний элемент компонента (может быть вызван как функция)';
      if (host && ts.isJsxFragment(host)) return null;
      return 'JSX';
    }
    if (ts.isTemplateSpan(p)) {
      const tpl = p.parent;
      return tpl && tpl.parent && ts.isTaggedTemplateExpression(tpl.parent) ? 'тег шаблона получает значение' : null;
    }
    if (ts.isBinaryExpression(p)) {
      const k = p.operatorToken.kind;
      if (k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment) {
        if (p.left === cur) {
          // acc[k] = v безопасно, только если acc — свежий `{}` / Object.create(null)
          // этой же функции (или аккумулятор reduce с таким началом), а v не функция.
          let left: TS.Expression = p.left;
          left = unwrapExpr(left);
          if (ts.isElementAccessExpression(left) && isFreshBagRef(left.expression) && !isFunctionLikeExpr(p.right)) return null;
          return 'запись';
        }
        return 'присваивание значения';
      }
      if (COMPARE_OPS.includes(k)) return null;
      if (k === ts.SyntaxKind.InKeyword && p.left === cur) return null;
      return `операция ${ts.SyntaxKind[k]}`;
    }
    if (ts.isTypeOfExpression(p) || ts.isVoidExpression(p)) return null;
    if (ts.isPrefixUnaryExpression(p)) {
      if (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken) {
        const op = unwrapExpr(p.operand);
        if (ts.isElementAccessExpression(op) && isFreshBagRef(op.expression)) return null;
        return 'изменение';
      }
      return null;
    }
    if (ts.isPostfixUnaryExpression(p)) {
      const op = unwrapExpr(p.operand);
      if (ts.isElementAccessExpression(op) && isFreshBagRef(op.expression)) return null;
      return 'изменение';
    }
    if (ts.isDeleteExpression(p)) return 'изменение';
    // lookup-карта: значение из таблицы-литерала в поле объекта (style, группировка).
    // Ключ поля проверяет checkPropName; Function из 'constructor' у литерала объекта
    // не получается (T[k] даёт Object или значение таблицы, не Function).
    if (table && ts.isPropertyAssignment(p) && p.initializer === cur) return null;
    if (table && ts.isShorthandPropertyAssignment(p) && p.name === cur) return null;
    if ((ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p) || ts.isSwitchStatement(p) || ts.isCaseClause(p)) && p.expression === cur) return null;
    if (ts.isForStatement(p) && p.condition === cur) return null;
    if (ts.isExpressionStatement(p)) return null;
    if (ts.isPropertyAccessExpression(p) && p.expression === cur) {
      return taintedUseProblem(p, depth + 1, seen, false); // имя свойства проверяет checkPropName
    }
    if (ts.isElementAccessExpression(p) && p.argumentExpression === cur) return null; // ключ проверяется отдельно
    if (ts.isElementAccessExpression(p) && p.expression === cur) return taintedUseProblem(p, depth + 1, seen, false);
    // <Icon /> из таблицы-литерала: React вызовет либо компонент из литерала, либо
    // член прототипа (Object, toString…) — исполнить строку так нельзя.
    if (table && (ts.isJsxSelfClosingElement(p) || ts.isJsxOpeningElement(p) || ts.isJsxClosingElement(p)) && p.tagName === cur) return null;
    if (ts.isCallExpression(p)) {
      if (p.expression === cur) return 'вызов';
      const callee = p.expression;
      if (ts.isIdentifier(callee) && SAFE_CONVERTERS.has(idName(callee)) && !declared.has(idName(callee))) return null;
      return `передача в ${callee.getText(sf).slice(0, 30)}(…)`;
    }
    if (ts.isVariableDeclaration(p) && p.initializer === cur) {
      const list = p.parent;
      if (!list || !ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const)) return 'let/var-переменная';
      const names: string[] = [];
      if (ts.isIdentifier(p.name)) names.push(idName(p.name));
      else if (ts.isObjectBindingPattern(p.name)) {
        for (const el of p.name.elements) {
          if (el.dotDotDotToken || !ts.isIdentifier(el.name)) return 'деструктуризация с остатком или вложением';
          if (el.propertyName && !ts.isIdentifier(el.propertyName)) return 'деструктуризация с вычисляемым ключом';
          names.push(idName(el.name));
        }
      } else return 'деструктуризация массива';
      for (const name of names) {
        const scope = declScope(p);
        if (!scope) return `область имени ${name} не найдена`;
        if (declaredInside(scope, name) !== 1) return `имя ${name} затенено в своей области`;
        const key = `${name}@${scope.pos}`;
        if (seen.has(key)) continue;
        seen.add(key);
        for (const ref of refsByName.get(name) ?? []) {
          if (!(ref.pos >= scope.pos && ref.end <= scope.end)) continue;
          const why = taintedUseProblem(ref, depth + 1, seen, table);
          if (why) return `${name}: ${why}`;
        }
      }
      return null;
    }
    return `${ts.SyntaxKind[p.kind]}`;
  };

  // Сбор const-строк (до обхода: объявление может стоять ниже использования в функции).
  // Первый проход: только счёт объявлений (нужен свёртке во втором).
  const collectDecls = (n: TS.Node, depth = 0): void => {
    if (depth > MAX_WALK_DEPTH) refuse(`обход объявлений глубже ${MAX_WALK_DEPTH} — отказ`);
    if (ts.isIdentifier(n) && isDeclarationName(n)) bump(idName(n));
    if (ts.isImportDeclaration(n) && n.importClause) {
      if (n.importClause.name) bump(idName(n.importClause.name));
      const nb = n.importClause.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) bump(idName(nb.name));
      if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) bump(idName(el.name));
    }
    ts.forEachChild(n, (c) => collectDecls(c, depth + 1));
  };
  const bump = (name: string) => declCount.set(name, (declCount.get(name) ?? 0) + 1);
  const collect = (n: TS.Node, depth = 0): void => {
    if (depth > MAX_WALK_DEPTH) refuse(`обход объявлений глубже ${MAX_WALK_DEPTH} — отказ`);
    if (ts.isIdentifier(n) && isDeclarationName(n)) declared.add(idName(n));
    if (ts.isFunctionDeclaration(n) && n.name) knownFunctions.add(idName(n.name));
    if (ts.isIdentifier(n) && !isDeclarationName(n) && !isNonValueName(n) && !inTypePosition(n)) {
      const list = refsByName.get(idName(n)) ?? [];
      list.push(n);
      refsByName.set(idName(n), list);
    } else if (ts.isShorthandPropertyAssignment(n)) {
      const list = refsByName.get(idName(n.name)) ?? [];
      list.push(n.name);
      refsByName.set(idName(n.name), list);
    }
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.importClause) {
      const mod = n.moduleSpecifier.text;
      const nb = n.importClause.namedBindings;
      if (n.importClause.name) declared.add(idName(n.importClause.name));
      if (nb && ts.isNamespaceImport(nb)) declared.add(idName(nb.name));
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          const local = idName(el.name);
          declared.add(local);
          imported.set(local, { module: mod, name: el.propertyName ? (ts.isIdentifier(el.propertyName) ? idName(el.propertyName) : el.propertyName.text) : local });
        }
      }
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && n.parent && ts.isVariableDeclarationList(n.parent) && (n.parent.flags & ts.NodeFlags.Const)) {
      const v = fold(n.initializer);
      if (v !== null) constStrings.set(idName(n.name), v);
      let init: TS.Expression = n.initializer;
      while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isNonNullExpression(init) || ts.isSatisfiesExpression(init) || ts.isTypeAssertionExpression(init)) init = init.expression;
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) knownFunctions.add(idName(n.name));
      if (ts.isObjectLiteralExpression(init) || ts.isArrayLiteralExpression(init)) literalTables.add(idName(n.name));
      if (ts.isIdentifier(init) && (GLOBAL_ALIASES.has(idName(init)) || idName(init) === 'document')) aliasVars.set(idName(n.name), idName(init));
    }
    if ((ts.isVariableDeclaration(n) || ts.isBindingElement(n) || ts.isParameter(n)) && ts.isIdentifier(n.name) && n.initializer) {
      const hasDangerousTag = (m: TS.Node, d = 0): boolean => {
        if (d > 20) return true;
        if (ts.isStringLiteral(m) || ts.isNoSubstitutionTemplateLiteral(m)) return DANGEROUS_TAGS.has(plain(m.text).trim().toLowerCase());
        let found = false;
        ts.forEachChild(m, (c) => { if (!found && hasDangerousTag(c, d + 1)) found = true; });
        return found;
      };
      if (hasDangerousTag(n.initializer)) dangerousTagVars.add(idName(n.name));
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isFreshEmptyObject(n.initializer)) {
      freshBags.add(idName(n.name));
      freshBagDecls.set(idName(n.name), n);
    }
    ts.forEachChild(n, (c) => collect(c, depth + 1));
  };

  const visit = (n: TS.Node, depth = 0): void => {
    if (depth > MAX_WALK_DEPTH) refuse(`обход AST глубже ${MAX_WALK_DEPTH} — отказ`);
    switch (n.kind) {
      case ts.SyntaxKind.WithStatement:
        refuse('with в правке агента закрыт');
        break;
      case ts.SyntaxKind.MetaProperty: {
        const m = n as TS.MetaProperty;
        if (m.keywordToken === ts.SyntaxKind.ImportKeyword) refuse('import.meta (в том числе import.meta.env) в правке агента закрыт');
        break;
      }
      default:
        break;
    }

    if (ts.isImportDeclaration(n)) checkImportSpec(n.moduleSpecifier, 'импорт');
    else if (ts.isExportDeclaration(n) && n.moduleSpecifier) checkImportSpec(n.moduleSpecifier, 'export … from');
    else if (ts.isImportEqualsDeclaration(n)) {
      if (ts.isExternalModuleReference(n.moduleReference)) checkImportSpec(n.moduleReference.expression, 'import = require()');
    } else if (ts.isImportTypeNode(n)) {
      // import('x') в позиции типа: только тип, но путь проверяем так же.
      const arg = n.argument;
      if (ts.isLiteralTypeNode(arg)) checkImportSpec(arg.literal as TS.Expression, 'import() типа');
    }

    if (ts.isCallExpression(n)) {
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword) {
        checkImportSpec(n.arguments[0], 'динамический import()');
        if (n.arguments.length === 0) refuse('динамический import() без пути');
      }
      const name = calleeName(n.expression);
      if (name === 'createElement' && n.arguments.length > 0) {
        // DOM (document.createElement) — тег только литералом; React.createElement
        // принимает и компонент: вычисляемый не-строковый аргумент — это компонент.
        const callee = n.expression;
        const onDocument = ts.isPropertyAccessExpression(callee) &&
          ((ts.isIdentifier(callee.expression) && idName(callee.expression) === 'document') ||
            (ts.isPropertyAccessExpression(callee.expression) && idName(callee.expression.name) === 'document'));
        const tag = fold(n.arguments[0]);
        const unknownTag = tag === null && (onDocument || isStringy(n.arguments[0]));
        if (unknownTag || (tag !== null && DANGEROUS_TAGS.has(plain(tag).trim().toLowerCase()))) {
          refuse(`createElement(${tag === null ? 'вычисляемый тег' : `'${tag}'`}) в правке агента закрыт (script, iframe и подобные)`);
        }
      }
      if (name && TIMER_CALLS.has(name) && n.arguments.length > 0 && !isKnownFunction(n.arguments[0])) {
        refuse(`${name}: первым аргументом — только функция или стрелка (строка или неизвестное выражение — то же, что eval)`);
      }
      if (isObjectMethodCall(n.expression, 'assign')) {
        // Мутация существующего объекта (Object.assign(el, …), Object.assign(bag, …)) закрыта:
        // агент меняет JSX, а не объекты и DOM. Первый аргумент — свежий литерал прямо в вызове.
        if (n.arguments.length === 0 || ts.isSpreadElement(n.arguments[0]) || !ts.isObjectLiteralExpression(unwrapExpr(n.arguments[0]))) {
          refuse('Object.assign: первым аргументом только свежий литерал {…} прямо в вызове (Object.assign(el, …) и Object.assign(bag, …) мутируют существующий объект — закрыто)');
        }
      }
      if (isObjectMethodCall(n.expression, 'fromEntries')) {
        if (n.arguments.length === 0 || !isSafeFromEntries(n.arguments[0])) {
          refuse('Object.fromEntries: только литерал пар с проверяемыми ключами, иначе можно собрать innerHTML');
        }
      }
      if (isObjectMethodCall(n.expression, 'create') &&
        !(n.arguments.length === 1 && n.arguments[0].kind === ts.SyntaxKind.NullKeyword)) {
        refuse('Object.create в правке агента — только Object.create(null)');
      }
    }
    if (ts.isNewExpression(n)) {
      const name = calleeName(n.expression);
      if (name === 'Worker' || name === 'SharedWorker') refuse(`new ${name} в правке агента закрыт`);
    }

    if (ts.isIdentifier(n)) {
      const name = idName(n);
      if (!inTypePosition(n) && !isNonValueName(n)) {
        if (name === 'process') {
          if (isDeclarationName(n)) refuse('объявлять имя process в правке агента нельзя');
          checkProcessUse(n);
        } else if (BANNED_IDENTIFIERS.has(name)) {
          refuse(`${name} в правке агента закрыт (динамическое выполнение и обход запрета на process.env и импорты)`);
        } else if (aliasVars.has(name) && !isDeclarationName(n)) {
          checkAliasVarUse(n, name, aliasVars.get(name) as string);
        } else if (GLOBAL_ALIASES.has(name) && !(SOFT_ALIASES.has(name) && !resolvesToGlobal(n))) {
          if (isDeclarationName(n)) refuse(`объявлять имя ${name} в правке агента нельзя`);
          checkGlobalAliasUse(n, name);
        } else if (name === 'document' && resolvesToGlobal(n)) {
          checkDocumentUse(n, 'document');
        }
        // Семейства возможностей, закрытые целиком (круг 4). Имя должно разрешаться в
        // глобальное (локальная переменная escape/location не мешает).
        if (!isDeclarationName(n) && resolvesToGlobal(n)) {
          if (FAMILY_GLOBALS.has(name)) {
            refuse(`${name} в правке агента закрыт: строковые декодеры и сборка DOM из данных (atob, btoa, decodeURI*, unescape, escape, TextDecoder, structuredClone, Blob, DOMParser) агенту не нужны`);
          }
          if (name === 'JSON') {
            const top = unwrapUp(n);
            const jp = top.parent;
            if (!(jp && ts.isPropertyAccessExpression(jp) && jp.expression === top && idName(jp.name) === 'stringify')) {
              refuse('JSON в правке агента — только JSON.stringify (JSON.parse закрыт: разбор данных в объект даёт ключи, которых нет в тексте)');
            }
          }
          if (name === 'Object') {
            const top = unwrapUp(n);
            const op = top.parent;
            const okUse = !!op && (
              ((ts.isPropertyAccessExpression(op) || ts.isElementAccessExpression(op)) && op.expression === top) ||
              (ts.isBinaryExpression(op) && op.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && op.right === top) ||
              ts.isTypeOfExpression(op));
            if (!okUse) refuse('Object как значение (псевдоним, деструктуризация, аргумент, вызов) в правке агента закрыт — только Object.имя');
          }
          if (name === 'location') checkLocationUse(n);
        }
      }
    }

    if (ts.isImportSpecifier(n) || ts.isExportSpecifier(n)) {
      const imp = (n.propertyName ?? n.name);
      const nm = ts.isIdentifier(imp) ? idName(imp) : imp.text;
      if (nm === 'createElement' || nm === 'cloneElement' || nm === 'createElementNS') refuse(`импорт ${nm} в правке агента закрыт (создание элементов по данным)`);
    }

    if (ts.isPropertyAccessExpression(n)) {
      checkPropName(idName(n.name), 'через точку', n.expression);
      checkObjectMemberValue(n);
      if (ATTR_SETTERS.has(idName(n.name))) checkAttrSetter(n, idName(n.name));
      if (idName(n.name) === 'location' && isGlobalBase(n.expression)) checkLocationUse(n);
      // x.document (кроме window.document, которое проверено выше) — как document.
      if (idName(n.name) === 'document' && !(ts.isIdentifier(n.expression) && (GLOBAL_ALIASES.has(idName(n.expression)) || aliasVars.has(idName(n.expression))))) {
        checkDocumentUse(n, `${n.expression.getText(sf).slice(0, 40)}.document`);
      }
    } else if (ts.isElementAccessExpression(n)) {
      checkElementKey(n);
    } else if (ts.isBindingElement(n) && n.propertyName) {
      const pn = n.propertyName;
      if (ts.isIdentifier(pn)) checkPropName(idName(pn), 'деструктуризация');
      else if (ts.isStringLiteral(pn)) checkPropName(pn.text, 'деструктуризация');
      else if (ts.isComputedPropertyName(pn)) {
        const v = fold(pn.expression);
        if (v === null) refuse('деструктуризация с вычисляемым ключом в правке агента закрыта');
        else checkPropName(v, 'деструктуризация');
      }
    } else if (ts.isBindingElement(n) && !n.propertyName && ts.isIdentifier(n.name) && n.parent && ts.isObjectBindingPattern(n.parent)) {
      checkPropName(idName(n.name), 'деструктуризация');
    } else if ((ts.isShorthandPropertyAssignment(n) || ts.isPropertyAssignment(n) ||
      ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n)) &&
      n.parent && ts.isObjectLiteralExpression(n.parent) && n.name) {
      const key = objectKeyText(n.name);
      // ({ constructor: F } = x) — присваивание-деструктуризация: то же, что F = x.constructor.
      if (isAssignmentTarget(n.parent)) {
        if (key === null) refuse('деструктуризация с вычисляемым ключом в правке агента закрыта');
        else checkPropName(key, 'деструктуризация');
      } else if (key !== null) {
        // Каждый ключ литерала — как доступ через точку. Исключение: санкционированный
        // сырой HTML React ({ __html: JSON.stringify(…) } / jsonLdHtml).
        const k = plain(key);
        if (k === '__html') {
          if (!isSanctionedHtmlObject(n.parent)) refuse('{ __html: … } в правке агента — только { __html: jsonLdHtml(…) } у <script type="application/ld+json">');
        } else {
          checkPropName(key, 'ключ литерала объекта');
        }
      }
      // Несворачиваемый вычисляемый ключ сам по себе не отказываем: иначе
      // reduce/группировка `{[k]: v}` даст ложный отказ. Такой объект нельзя
      // копировать на чужой (Object.assign, spread в JSX) — isSafeObjectSource.
    }

    // Строки: литералы и свёртки. Значения атрибутов JSX (обычный текст) не трогаем.
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      const inJsxAttr = n.parent && ts.isJsxAttribute(n.parent);
      const isModuleSpec = n.parent && (ts.isImportDeclaration(n.parent) || ts.isExportDeclaration(n.parent) || ts.isExternalModuleReference(n.parent) || ts.isLiteralTypeNode(n.parent));
      const isPropKeyName = n.parent && (ts.isPropertyAssignment(n.parent) || ts.isPropertySignature(n.parent)) && (n.parent as TS.PropertyAssignment).name === n;
      if (!isModuleSpec && !inTypePosition(n)) {
        const v = plain(n.text);
        if (SERVER_WORDS.test(v)) refuse('есть «use server» (серверные действия), в том числе через экранирование');
        if (SCRIPT_URL.test(v)) refuse('ссылка javascript: в правке агента закрыта');
        if (!inJsxAttr && !isPropKeyName) checkStringValue(n.text, 'строковый литерал');
      }
    } else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      if (SCRIPT_URL.test(plain(n.text))) refuse('ссылка javascript: в правке агента закрыта');
    }
    if ((ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) || ts.isTemplateExpression(n) ||
      (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['join', 'concat'].includes(idName(n.expression.name)))) {
      const v = fold(n);
      if (v !== null) checkStringValue(v, 'склеенная строка');
    }

    // JSX: <script> и dangerouslySetInnerHTML.
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText(sf);
      const attrs = n.attributes.properties;
      if (ts.isIdentifier(n.tagName) && dangerousTagVars.has(idName(n.tagName)) && !DANGEROUS_TAGS.has(tag.toLowerCase())) {
        refuse(`<${tag}>: имя тега получает значение script/iframe/object/embed/base — в правке агента закрыто`);
      }
      if (DANGEROUS_TAGS.has(tag.toLowerCase()) || tag === 'Script') {
        const typeAttr = attrs.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'type');
        const typeVal = typeAttr && ts.isJsxAttribute(typeAttr) && typeAttr.initializer && ts.isStringLiteral(typeAttr.initializer) ? typeAttr.initializer.text : null;
        if (!(tag === 'script' && typeVal === 'application/ld+json')) refuse(`<${tag}> в правке агента закрыт (кроме <script type="application/ld+json">)`);
        if (attrs.some((a) => ts.isJsxSpreadAttribute(a))) refuse(`<${tag} {...props}> в правке агента закрыт`);
      }
      for (const a of attrs) {
        if (ts.isJsxAttribute(a) && a.name.getText(sf) === 'dangerouslySetInnerHTML') {
          const init = a.initializer;
          const ex = init && ts.isJsxExpression(init) && init.expression ? unwrapExpr(init.expression) : null;
          if (!ex || !isSanctionedHtmlObject(ex)) {
            refuse('dangerouslySetInnerHTML в правке агента — только { __html: jsonLdHtml(…) } у <script type="application/ld+json">');
          }
        }
        if (ts.isJsxAttribute(a) && /^on[A-Z]/.test(a.name.getText(sf)) && a.initializer && ts.isStringLiteral(a.initializer)) {
          refuse('обработчик события строкой в правке агента закрыт');
        }
      }
    }
    if (ts.isJsxSpreadAttribute(n)) {
      // Spread в JSX — вход любого атрибута, в том числе dangerouslySetInnerHTML. Только
      // литерал {…} со статическими проверенными ключами; идентификатор, вызов, параметр,
      // let — отказ (объект мог собраться из JSON.parse, location.hash или мутации).
      if (!isStaticObjectLiteral(n.expression)) {
        refuse('spread в JSX ({...x}) в правке агента закрыт, кроме объектного литерала со статическими ключами');
      }
    }

    ts.forEachChild(n, (c) => visit(c, depth + 1));
  };

  try {
    collectDecls(sf);
    collect(sf);
    // Псевдоним действует, только если имя объявлено ровно один раз.
    for (const name of [...aliasVars.keys()]) if (!uniquelyDeclared(name)) aliasVars.delete(name);
    for (const name of [...freshBags]) if (!uniquelyDeclared(name)) { freshBags.delete(name); freshBagDecls.delete(name); }
    visit(sf);
  } catch (err) {
    if (err instanceof Refusal) return err.message;
    return `проверка кода упала (${err instanceof Error ? err.message.slice(0, 120) : 'ошибка'}) — отказ`;
  }
  return null;
}

// ── Тексты и стили ───────────────────────────────────────────────────────────

/** Опасная разметка в тексте (md/txt): линейные шаблоны без вложенных квантификаторов. */
const TEXT_DANGER: readonly { re: RegExp; why: string }[] = [
  { re: /<\s*(?:script|iframe|object|embed|style|link|meta|base|form)\b/i, why: 'HTML-тег script/iframe/object/embed/style/link/meta/base/form' },
  { re: /\bon[a-z]{3,20}\s*=/i, why: 'обработчик события on…=' },
  { re: /javascript\s*:/i, why: 'ссылка javascript:' },
  { re: /\bdata\s*:\s*text\/html/i, why: 'data:text/html' },
];

/** После нормализации CSS: те же прежние запреты, кроме @import — его ловит линейный разбор. */
const CSS_DANGER: readonly { re: RegExp; why: string }[] = [
  { re: /javascript\s*:/i, why: 'javascript: в стилях' },
  { re: /\bexpression\s*\(/i, why: 'expression() в стилях' },
  { re: /\bbehavior\s*:/i, why: 'behavior: в стилях' },
  { re: /-moz-binding/i, why: '-moz-binding в стилях' },
];

const CSS_HEX = /[0-9a-fA-F]/;
const CSS_WS = /[\t\n\f\r ]/;

/**
 * Один проход, линейно от длины: вырезает блочные комментарии CSS и раскрывает
 * CSS-escape (`\40` → пробел, `\69` → i, продолжение строки после `\`).
 * Сборка через массив — не квадратичная конкатенация.
 */
export function normalizeCss(text: string): string {
  const out: string[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 0x2f /* / */ && i + 1 < n && text.charCodeAt(i + 1) === 0x2a /* * */) {
      i += 2;
      while (i < n && !(text.charCodeAt(i) === 0x2a && i + 1 < n && text.charCodeAt(i + 1) === 0x2f)) i += 1;
      if (i < n) i += 2;
      continue;
    }
    if (c === 0x5c /* \ */) {
      i += 1;
      if (i >= n) break;
      const nlc = text.charCodeAt(i);
      if (nlc === 0x0a || nlc === 0x0c) { i += 1; continue; }
      if (nlc === 0x0d) { i += 1; if (i < n && text.charCodeAt(i) === 0x0a) i += 1; continue; }
      if (CSS_HEX.test(text[i]!)) {
        const start = i;
        i += 1;
        while (i - start < 6 && i < n && CSS_HEX.test(text[i]!)) i += 1;
        const cp = parseInt(text.slice(start, i), 16);
        if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) out.push('\uFFFD');
        else out.push(String.fromCodePoint(cp));
        if (i < n && CSS_WS.test(text[i]!)) {
          if (text.charCodeAt(i) === 0x0d && i + 1 < n && text.charCodeAt(i + 1) === 0x0a) i += 2;
          else i += 1;
        }
        continue;
      }
      out.push(text[i]!);
      i += 1;
      continue;
    }
    out.push(text[i]!);
    i += 1;
  }
  return out.join('');
}

const ENTITY_NAMES: Readonly<Record<string, string>> = {
  colon: ':',
  tab: '\t',
  newline: '\n',
  nbsp: '\u00a0',
  thinsp: '\u2009',
  ensp: '\u2002',
  emsp: '\u2003',
  shy: '\u00ad',
  zwj: '\u200d',
  zwnj: '\u200c',
  zwnbsp: '\ufeff',
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

/**
 * Линейно раскрывает числовые и известные именованные HTML-entity
 * (`&#106;`, `&#x6a;`, `&colon;`), в том числе без завершающей точки с запятой,
 * если дальше не буква.
 */
export function decodeHtmlEntities(text: string): string {
  const out: string[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (text.charCodeAt(i) !== 0x26 /* & */) {
      out.push(text[i]!);
      i += 1;
      continue;
    }
    if (i + 1 < n && text.charCodeAt(i + 1) === 0x23 /* # */) {
      let j = i + 2;
      let radix = 10;
      if (j < n && (text[j] === 'x' || text[j] === 'X')) { radix = 16; j += 1; }
      const start = j;
      if (radix === 16) {
        while (j < n && CSS_HEX.test(text[j]!)) j += 1;
      } else {
        while (j < n && text.charCodeAt(j) >= 0x30 && text.charCodeAt(j) <= 0x39) j += 1;
      }
      if (j > start) {
        const cp = parseInt(text.slice(start, j), radix);
        if (j < n && text.charCodeAt(j) === 0x3b /* ; */) j += 1;
        if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) out.push('\uFFFD');
        else out.push(String.fromCodePoint(cp));
        i = j;
        continue;
      }
    } else {
      let j = i + 1;
      while (j < n) {
        const cc = text.charCodeAt(j);
        if ((cc >= 0x41 && cc <= 0x5a) || (cc >= 0x61 && cc <= 0x7a)) j += 1;
        else break;
      }
      if (j > i + 1) {
        const name = text.slice(i + 1, j).toLowerCase();
        const mapped = ENTITY_NAMES[name];
        const semi = j < n && text.charCodeAt(j) === 0x3b;
        if (mapped !== undefined && (semi || j === n || !/[A-Za-z0-9]/.test(text[j]!))) {
          out.push(mapped);
          i = semi ? j + 1 : j;
          continue;
        }
      }
    }
    out.push('&');
    i += 1;
  }
  return out.join('');
}

/** Пробелы и форматные символы, которыми в URL разбивают «javascript:». */
function isSchemeNoise(c: string): boolean {
  const code = c.charCodeAt(0);
  if (code <= 0x20 || code === 0x7f) return true;
  if (code === 0xa0 || code === 0xfeff || code === 0xad) return true;
  if (code >= 0x2000 && code <= 0x200f) return true;
  if (code >= 0x2028 && code <= 0x202f) return true;
  if (code >= 0x205f && code <= 0x206f) return true;
  if (code === 0x3000) return true;
  return false;
}

/** «javascript:» без учёта регистра, с шумом между буквами (`jav\\tascript:`, entity после декодирования). */
export function containsJavascriptScheme(text: string): boolean {
  const target = 'javascript';
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i]!;
    if (ch === 'j' || ch === 'J') {
      let k = i + 1;
      let t = 1;
      while (t < target.length && k < n) {
        const c = text[k]!;
        if (isSchemeNoise(c)) { k += 1; continue; }
        if (c.toLowerCase() !== target[t]) break;
        t += 1;
        k += 1;
      }
      if (t === target.length) {
        while (k < n && isSchemeNoise(text[k]!)) k += 1;
        if (k < n && text[k] === ':') return true;
      }
    }
    i += 1;
  }
  return false;
}

const MD_IMPORT_EXPORT = /^(?:[\t ]*)(?:import|export)\b/im;

function cssIdentBoundary(s: string, i: number): boolean {
  if (i >= s.length) return true;
  const c = s.charCodeAt(i);
  return !((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x5f || c === 0x2d);
}

function hasCssAtRule(lower: string, name: string): boolean {
  let from = 0;
  while (from < lower.length) {
    const at = lower.indexOf('@', from);
    if (at < 0) return false;
    // После снятия комментариев `@import/*x*/url()` склеивается в `@importurl()`.
    // Имя ловим как префикс: `@importurl` — это @import без пробела (задача PR-4d).
    const j = skipCssWs(lower, at + 1);
    if (lower.startsWith(name, j)) return true;
    from = at + 1;
  }
  return false;
}

function skipCssWs(s: string, i: number): number {
  while (i < s.length && CSS_WS.test(s[i]!)) i += 1;
  return i;
}

/** url() с внешним адресом: http:, https: или протокол-относительный //. */
function hasExternalCssUrl(lower: string): boolean {
  let from = 0;
  while (from < lower.length) {
    const u = lower.indexOf('url(', from);
    if (u < 0) return false;
    // буква/цифра перед url( — это не функция url() (`myurl(`).
    if (u > 0 && !cssIdentBoundary(lower, u - 1)) { from = u + 1; continue; }
    let j = skipCssWs(lower, u + 4);
    let start: number;
    let end: number;
    if (j < lower.length && (lower[j] === '"' || lower[j] === "'")) {
      const q = lower[j]!;
      j += 1;
      start = j;
      while (j < lower.length && lower[j] !== q) j += 1;
      end = j;
    } else {
      start = j;
      while (j < lower.length && lower[j] !== ')' && !CSS_WS.test(lower[j]!)) j += 1;
      end = j;
    }
    const arg = lower.slice(start, end).trim();
    if (arg.startsWith('//') || arg.startsWith('http://') || arg.startsWith('https://')) return true;
    from = u + 1;
  }
  return false;
}

function cssForbiddenReason(text: string): string | null {
  const normalized = normalizeCss(text);
  const lower = normalized.toLowerCase();
  if (hasCssAtRule(lower, 'import')) return '@import в стилях в любой форме закрыт';
  if (hasCssAtRule(lower, 'config')) return '@config в стилях закрыт (tailwind исполняет JS при сборке)';
  if (hasCssAtRule(lower, 'plugin')) return '@plugin в стилях закрыт (tailwind исполняет JS при сборке)';
  if (hasExternalCssUrl(lower)) return 'url() с внешним адресом (http/https или //) в стилях закрыт';
  if (containsJavascriptScheme(normalized) || containsJavascriptScheme(lower)) return 'javascript: в стилях закрыт';
  for (const { re, why } of CSS_DANGER) if (re.test(normalized) || re.test(lower)) return `${why} в правке агента закрыт`;
  return null;
}

function textForbiddenReason(path: string, text: string): string | null {
  const entityViews = [
    ...views(text),
    plain(decodeHtmlEntities(text)),
    plain(decodeHtmlEntities(decodeEscapes(text))),
  ];
  for (const v of entityViews) {
    for (const { re, why } of TEXT_DANGER) if (re.test(v)) return `${why} в правке агента закрыт`;
    if (containsJavascriptScheme(v)) return 'ссылка javascript: в правке агента закрыт';
    if (TEXT_FILE.test(path) && /\.md$/i.test(path) && MD_IMPORT_EXPORT.test(v)) {
      return 'MDX import/export в .md в правке агента закрыт';
    }
  }
  return null;
}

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
  if (typeof path !== 'string' || path === '') return no('пустой путь');
  if (text.length > MAX_GUARD_CHARS) return no(`содержимое больше ${MAX_GUARD_CHARS} символов — сторож не проверяет, отказ`);
  if (containsServerDirective(text)) return no('есть «use server» (серверные действия), в том числе через экранирование');
  if (MDX_FILE.test(path)) return no('MDX сторож разобрать не может (код внутри текста) — правка .mdx агенту закрыта');
  if (CSS_FILE.test(path)) {
    const why = cssForbiddenReason(text);
    return why ? no(why) : { ok: true };
  }
  if (TEXT_FILE.test(path)) {
    const why = textForbiddenReason(path, text);
    return why ? no(why) : { ok: true };
  }
  if (!CODE_FILE.test(path)) return { ok: true };
  const why = judgeCodeAst(path, text);
  return why ? no(why) : { ok: true };
}
