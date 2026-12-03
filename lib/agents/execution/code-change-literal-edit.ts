/**
 * Режим «только литералы» (PR-4c, круг 6). Агент не пишет и не меняет КОД.
 *
 * Правка существующего .tsx/.ts проходит, только если дерево разбора файла ДО и ПОСЛЕ
 * структурно одинаково, а различаются лишь значения строковых литералов, JSX-текста и
 * шаблонов без подстановок — и только в «презентационных» позициях. «До» — это текст
 * файла из базовой ветки репозитория (его берёт исполнитель у GitHub по ref=main),
 * а не ввод агента. Нет исходника, не разобрался хоть один из двух текстов, структура
 * не совпала, что-то выбросило исключение — отказ (fail-closed).
 *
 * Почему так. Четыре круга подряд независимые читатели находили новый приёмник в
 * «белом списке кода» (obj[k], Object.assign, spread, setAttribute, location, тег из
 * переменной, <script> с двумя type, preinit, ownerDocument…). Белый список
 * произвольного TSX статически не закрывается, поэтому код агенту больше не доступен.
 *
 * Что сравнивается. Дерево обходится парами вместе с токенами (getChildren: ключевые слова,
 * знаки, `;`, `,`, `?.`, `!`), поэтому не видимые forEachChild поля вроде оператора
 * префиксного выражения тоже сверяются. Лист должен совпасть по виду и тексту. Исключения —
 * три вида листьев: StringLiteral, NoSubstitutionTemplateLiteral, JsxText; у всех остальных
 * (идентификаторы, числа, регэкспы, шаблоны с подстановками TemplateHead/Middle/Tail,
 * атрибуты, импорты, типы, declare) текст обязан совпасть. Комментарии (в том числе
 * директивы @ts-ignore, @jsx, eslint-disable, /// <reference>) в каждом листе обязаны
 * совпасть дословно; пробелы и переносы между токенами — нет (структура от них не зависит).
 *
 * Какой литерал можно менять (isEditablePosition). Только значение в позиции текста:
 *   - JsxText (кроме содержимого script/style/iframe/object/embed/link/meta/base/… и
 *     элемента с dangerouslySetInnerHTML);
 *   - строка в значении JSX-атрибута;
 *   - строка в цепочке «значение»: поле объекта, элемент массива, инициализатор
 *     переменной, ветка ?:, правый операнд ||, ??, &&, as/satisfies/скобки, return, тело
 *     стрелки, `{'текст'}` в JSX.
 * Всё прочее заморожено: аргумент вызова (import(), require, fetch, new URL, preinit*,
 * setAttribute…), сравнения и case, ключи, типы, директивы «use client/server»,
 * спецификаторы import/export, параметры по умолчанию, склейка «+» и шаблоны с ${}.
 * Заморожены также атрибуты и поля type, as, rel, httpEquiv, name, value, method, target,
 * content, srcDoc, sandbox, on…, style, key, ref, dangerouslySetInnerHTML/__html,
 * metadata.verification / metadata.other, атрибуты values/from/to/by у animate/set,
 * xlink:href, и конфиг сегмента Next (dynamic, runtime, revalidate, contentType, …):
 * они не текст, а поведение.
 *
 * Анализ по месту использования (круг 6). Собираются идентификаторы и доступы к полям
 * (включая параметры компонентов, объявленных в файле, и деструктуризацию props), которые
 * встречаются внутри замороженной позиции: <script src>, preinit/preload (и preinitModule, preloadModule), содержимое
 * <script>/<style>, <link href>, <meta content>/httpEquiv, <iframe src>,
 * dangerouslySetInnerHTML, location.href/assign/replace, window.open, а также проп
 * компонента этого файла, который туда попадает. Литералы в объявлении такого
 * идентификатора (инициализатор const/let, поля объекта, литеральные пропсы, которые
 * этому компоненту передают в том же файле) не меняются. Если поток нельзя проследить
 * уверенно (spread, вызов неизвестной функции в замороженной позиции, переприсваивание,
 * импорт из другого файла) — отказ всей правки файла. Исключение: jsonLdHtml из
 * @/lib/seo/json-ld-html — экранирует «<» как \\u003c и U+2028/U+2029, закрыть </script>
 * через её вывод нельзя; вызов в замороженной позиции файл не закрывает.
 *
 * Новое значение литерала проходит проверки (literalValueProblem), и сырое, и после
 * снятия экранирования JS и HTML-сущностей:
 *   - нет javascript:/vbscript:/livescript:, data:/blob:/file:/about: и т. п. (с пробелами,
 *     табами, регистром, NFKC, сущностями &#106; и \u006a);
 *   - нет HTML-тегов «<x», on…=, NUL и bidi-управляющих;
 *   - значение, равное script/iframe/object/embed/base/style/link/meta (до или после),
 *     не меняется — иначе литерал мог бы стать именем тега;
 *   - адреса и пути разбираются через new URL(value, 'https://vedarai.ru') с
 *     нормализацией pathname (decodeURIComponent один раз, без двойного кодирования;
 *     «.» и «..»). Обратный слэш, табы и управляющие в адресе — отказ. После
 *     нормализации пути /api и /_next — отказ. Если значение не начинается с разрешённой
 *     схемы («/», «#», https://, http://, mailto:, tel:) и origin не https://vedarai.ru —
 *     отказ. В позиции href/src/action/formAction/srcSet/poster/data и полей …Href/…Url/…Src/
 *     …Link значение — пустое либо начинается с разрешённой схемы; action/formAction —
 *     только свой сайт.
 *
 * Новые файлы кода (.ts/.tsx/.js/.jsx/.mjs/.cjs и любые не из списка) — отказ целиком;
 * новые .md/.txt/.css проходят прежним судьёй (judgeAgentContent); .mdx — отказ:
 * в MDX внутри текста исполняются import/export и {выражения}, надёжно проверить это
 * без компилятора MDX нельзя.
 *
 * Слой круга 4 (judgeAgentContent) не ослаблен: и базовый файл, и новое содержимое
 * обязаны его пройти. Если база слой круга 4 не проходит, правка отказывается
 * (мягкий только-серверный judgeEditableBase к базе больше не применяется как замена).
 * judgeEditableBase остаётся дополнительной проверкой серверного слоя.
 *
 * Что режим НЕ ловит (остаточный риск): смысл текста (фишинговая ссылка https://evil.example
 * в href, ложное обещание в заголовке, подмена телефона) — это видит человек на мерже.
 * Пропсы импортированного компонента, тело которого в этом файле не видно. Собственная
 * обёртка, не входящая в список замороженных позиций (например, loadScript(url) из const).
 */
import type * as TS from 'typescript';
import {
  MAX_GUARD_CHARS,
  containsServerDirective,
  forbiddenImportReason,
  judgeAgentContent,
  loadTypescript,
  type CodeChangeContentVerdict,
} from './code-change-content';

const MAX_NODES = 400_000;
const MAX_DEPTH = 600;
const MAX_LITERAL_CHARS = 20_000;

const TS_FILE = /\.tsx?$/i;
const NON_CODE_NEW = /\.(?:md|txt|css)$/i;
const NON_CODE_EDIT = /\.(?:md|txt|css)$/i;

/** Тег, внутри которого литералы заморожены (имя без регистра, последний сегмент после точки). */
const FROZEN_TAGS: ReadonlySet<string> = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'link', 'meta', 'base',
  'template', 'applet', 'portal', 'noscript',
]);

/** Компоненты с теми же правами (Script из next/script, Style, IFrame, Helmet). */
const FROZEN_COMPONENTS: ReadonlySet<string> = new Set(['script', 'style', 'iframe', 'frame', 'object', 'embed', 'helmet']);

/** Значение литерала, которое не должно появляться и исчезать: имя опасного тега. */
const DANGEROUS_TAG_VALUES: ReadonlySet<string> = new Set([
  'script', 'iframe', 'object', 'embed', 'base', 'style', 'link', 'meta', 'frame', 'frameset', 'applet', 'portal',
]);

/**
 * Значение литерала, равное имени опасного свойства или глобала: базовый код может использовать
 * строку как ключ (`el[KEY]`) или имя, поэтому такое значение не появляется и не исчезает.
 */
const DANGEROUS_WORDS: ReadonlySet<string> = new Set([
  'innerhtml', 'outerhtml', 'insertadjacenthtml', 'srcdoc', 'constructor', '__proto__', 'prototype', 'eval', 'function',
  'document', 'cookie', 'location', 'write', 'writeln', 'dangerouslysetinnerhtml', 'createelement', 'setattribute',
  'execcommand', 'import', 'require', 'process', 'globalthis', 'window', 'onerror', 'onclick', 'onload', 'href', 'src', 'action',
]);

/** Имена атрибутов и полей (нижний регистр), значения которых — поведение, а не текст. */
const FROZEN_NAMES: ReadonlySet<string> = new Set([
  'type', 'as', 'rel', 'httpequiv', 'http-equiv', 'name', 'value', 'defaultvalue', 'method', 'enctype',
  'target', 'content', 'charset', 'srcdoc', 'sandbox', 'allow', 'integrity', 'crossorigin',
  'referrerpolicy', 'is', 'ref', 'key', 'dangerouslysetinnerhtml', '__html', 'style', 'slot', 'form',
  'formmethod', 'formtarget', 'formenctype', 'autocomplete', 'pattern', 'accept', 'inputmode',
  'dynamic', 'dynamicparams', 'runtime', 'revalidate', 'fetchcache', 'preferredregion', 'maxduration',
  'experimental_ppr', 'is', 'component', 'tag', 'tagname', 'element', 'elementtype', 'htmltag',
  'verification', 'xlinkhref', 'xlink:href', 'contenttype',
]);

/** Имена, значения которых — адрес (нижний регистр). */
const URL_NAMES: ReadonlySet<string> = new Set([
  'href', 'src', 'action', 'formaction', 'srcset', 'poster', 'data', 'xlinkhref', 'xlink:href', 'ping',
  'cite', 'background', 'manifest', 'codebase', 'usemap', 'longdesc', 'to', 'url', 'uri', 'link',
  'canonical', 'imagesrcset', 'imagesizes', 'redirect', 'redirecturl', 'callbackurl',
]);
const URL_NAME_SUFFIX = /(?:href|src|url|uri|link|srcset|action|poster)$/i;
const EVENT_NAME = /^on[a-z]/i;

const NO_POSITION = 'позиция литерала не текстовая (аргумент вызова, сравнение, ключ, тип, директива, импорт…)';

type Verdict = CodeChangeContentVerdict;
const no = (reason: string): Verdict => ({ ok: false, reason });

// ── Нормализация значения литерала ────────────────────────────────────────────

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', colon: ':', tab: '\t', newline: '\n',
  lpar: '(', rpar: ')', sol: '/', bsol: '\\', period: '.', comma: ',', semi: ';', excl: '!', num: '#',
  percnt: '%', plus: '+', equals: '=', quest: '?', commat: '@', lsqb: '[', rsqb: ']', lbrack: '[',
  rbrack: ']', lcub: '{', rcub: '}', lbrace: '{', rbrace: '}', verbar: '|', vert: '|', grave: '`',
  dollar: '$', ast: '*', midast: '*', lowbar: '_', hyphen: '-', dash: '-',
};

/** Снимает HTML-сущности: числовые (с ; и без) и именованные из списка. */
export function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]{1,8});?/gi, (m, h: string) => fromCode(parseInt(h, 16), m))
    .replace(/&#(\d{1,9});?/g, (m, d: string) => fromCode(parseInt(d, 10), m))
    .replace(/&([a-z]{2,10});?/gi, (m, n: string) => NAMED_ENTITIES[n] ?? NAMED_ENTITIES[n.toLowerCase()] ?? m);
}

function fromCode(cp: number, fallback: string): string {
  if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return fallback;
  try { return String.fromCodePoint(cp); } catch { return fallback; }
}

/** Для поиска схем: NFKC, без пробелов, управляющих и невидимых, нижний регистр. */
function squash(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[\u0000-\u0020\u007f-\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff]/g, '')
    .toLowerCase();
}

function forms(value: string): string[] {
  const d1 = decodeHtmlEntities(value);
  const d2 = decodeHtmlEntities(d1);
  return Array.from(new Set([value, d1, d2]));
}

const URL_OK = /^(?:\/(?![/\\])|#|https:\/\/|http:\/\/|mailto:|tel:)/i;
const URL_RESERVED = /^\/(?:api|_next)(?:[/?#]|$)/i;

export interface LiteralContext {
  /** позиция адреса: href, src, …Url */
  urlClass: boolean;
  /** action/formAction: данные формы уходят туда — только свой сайт */
  sameOriginOnly?: boolean;
  /** файл сам ходит в сеть (fetch, WebSocket…): абсолютный адрес вне href/src не допускается */
  noAbsoluteUrl?: boolean;
}

/** Причина отказа для НОВОГО значения литерала или null. */
export function literalValueProblem(value: string, ctx: boolean | LiteralContext): string | null {
  const c: LiteralContext = typeof ctx === 'boolean' ? { urlClass: ctx } : ctx;
  const urlClass = c.urlClass;
  if (value.length > MAX_LITERAL_CHARS) return `литерал длиннее ${MAX_LITERAL_CHARS} символов`;
  for (const f of forms(value)) {
    const n = squash(f);
    if (/javascript:|vbscript:|livescript:/.test(n)) return 'в значении есть javascript:/vbscript:';
    if (/^(?:data|blob|file|filesystem|about|view-source|chrome|chrome-extension|moz-extension|jar|resource|wyciwyg|ms-[a-z-]+):/.test(n)) {
      return 'в значении схема data:/blob:/file:/about: и подобные';
    }
    if (/<[a-z!/?]/i.test(f)) return 'в значении HTML-тег («<…»)';
    if (/(?:^|[\s"'`/<>=;])on[a-z]{3,}\s*=/i.test(f)) return 'в значении обработчик on…=';
    if (/[\u0000\u202a-\u202e\u2066-\u2069]/.test(f)) return 'в значении управляющие символы (NUL, bidi)';
    if (/url\s*\(\s*['"]?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(f) || /@import|expression\s*\(/i.test(f)) return 'в значении внешний url(…), @import или expression()';
    const addr = addressProblem(f, c);
    if (addr) return addr;
  }
  return null;
}

const SITE_ORIGIN = 'https://vedarai.ru';
const CTRL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;

function looksLikeAddress(s: string): boolean {
  const t = s.replace(/^[\u0000-\u0020]+/, '');
  return /^(?:[a-z][a-z0-9+.-]*:|[/\\]|#)/i.test(t);
}

/** Один decodeURIComponent + разбор «.»/«..». Двойное кодирование (%252e) — отказ. */
function normalizePathname(pathname: string): string | null {
  let p = pathname;
  let decoded: string;
  try { decoded = decodeURIComponent(p); } catch { return null; }
  if (decoded !== p) {
    let again: string;
    try { again = decodeURIComponent(decoded); } catch { return null; }
    if (again !== decoded) return null;
    p = decoded;
  }
  if (CTRL_OR_BACKSLASH.test(p) || /\t/.test(p)) return null;
  try {
    const path = p.startsWith('/') ? p : `/${p}`;
    return new URL(path, SITE_ORIGIN).pathname;
  } catch {
    return null;
  }
}

function urlPieces(raw: string, urlClass: boolean): string[] {
  const t = raw.replace(/^[\u0000-\u0020]+/, '');
  if (!urlClass || t === '') return [t];
  if (!/,/.test(t) && !/(?:\d+(?:\.\d+)?x|\d+w)\s*$/i.test(t)) return [t];
  return t.split(',').map((part) => part.trim().split(/\s+/)[0] ?? '').filter((s) => s !== '');
}

function addressProblem(f: string, c: LiteralContext): string | null {
  const urlClass = c.urlClass === true;
  const inspect = urlClass || c.noAbsoluteUrl === true || looksLikeAddress(f);
  if (!inspect) return null;
  const pieces = urlClass ? urlPieces(f, true) : [f.replace(/^[\u0000-\u0020]+/, '')];
  for (const piece of pieces) {
    if (piece === '') {
      if (urlClass) continue;
      continue;
    }
    if (CTRL_OR_BACKSLASH.test(piece) || /\t/.test(piece)) {
      return 'в адресе обратный слэш, табы или управляющие символы';
    }
    if (urlClass && /&#|&[a-z]{2,10};/i.test(piece)) return 'в адресе остались HTML-сущности';
    let url: URL;
    try {
      url = new URL(piece, SITE_ORIGIN);
    } catch {
      if (urlClass) return 'адрес не разбирается';
      if (c.noAbsoluteUrl && looksLikeAddress(piece)) return 'файл ходит в сеть: адрес не разбирается';
      continue;
    }
    const path = normalizePathname(url.pathname);
    if (path === null) return 'адрес не нормализуется (кодирование, «\\» или управляющие)';
    if (URL_RESERVED.test(path)) return 'адреса /api и /_next агент не задаёт';
    const startsAllowed = URL_OK.test(piece);
    const webOrigin = url.protocol === 'http:' || url.protocol === 'https:';
    const own = url.origin === SITE_ORIGIN;
    if (!startsAllowed && webOrigin && !own) return 'абсолютный адрес ведёт на чужой сайт';
    if (urlClass && !startsAllowed) {
      return 'адрес должен быть пустым или начинаться с «/», «#», https://, http://, mailto: или tel:';
    }
    if (c.sameOriginOnly && !/^(?:\/(?![/\\])|#)/.test(piece)) {
      return 'адрес action/formAction — только «/путь» или «#» своего сайта';
    }
    if (c.noAbsoluteUrl && webOrigin && !own) {
      return 'файл ходит в сеть: абсолютный адрес в значении допустим только в href/src';
    }
  }
  return null;
}

// ── Разбор ────────────────────────────────────────────────────────────────────

function parse(ts: typeof TS, path: string, text: string): { sf: TS.SourceFile } | string {
  let sf: TS.SourceFile;
  try {
    sf = ts.createSourceFile(
      path, text, ts.ScriptTarget.Latest, true, /\.tsx$/i.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
  } catch (err) {
    return `разбор упал: ${err instanceof Error ? err.message.slice(0, 100) : 'ошибка'}`;
  }
  const diags = (sf as unknown as { parseDiagnostics?: readonly TS.Diagnostic[] }).parseDiagnostics;
  if (!Array.isArray(diags)) return 'разбор не дал диагностики';
  if (diags.length > 0) return `код не разбирается: ${ts.flattenDiagnosticMessageText(diags[0].messageText, ' ').slice(0, 100)}`;
  return { sf };
}

function isJsDoc(ts: typeof TS, n: TS.Node): boolean {
  return n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode;
}

/** Комментарии из пробельной «шапки» токена; null — в шапке не только пробелы и комментарии. */
function commentsOf(trivia: string): string[] | null {
  const out: string[] = [];
  const rest = trivia.replace(/\/\/[^\n\r]*|\/\*[\s\S]*?\*\//g, (m) => { out.push(m); return ' '; });
  if (/\S/.test(rest.replace(/^#!.*/, ''))) return null;
  return out;
}

interface ChangedLiteral { oldNode: TS.Node; newNode: TS.Node; oldText: string; newText: string; jsx: boolean }

/** Вид листа, значение которого можно сравнивать как текст. */
function isLiteralLeaf(ts: typeof TS, k: TS.SyntaxKind): boolean {
  return k === ts.SyntaxKind.StringLiteral || k === ts.SyntaxKind.NoSubstitutionTemplateLiteral || k === ts.SyntaxKind.JsxText;
}

function structuralDiff(
  ts: typeof TS, a: TS.SourceFile, b: TS.SourceFile, ta: string, tb: string,
): { changed: ChangedLiteral[] } | string {
  const changed: ChangedLiteral[] = [];
  const stack: Array<[TS.Node, TS.Node, number]> = [[a, b, 0]];
  let count = 0;
  while (stack.length > 0) {
    const [x, y, depth] = stack.pop() as [TS.Node, TS.Node, number];
    if (++count > MAX_NODES) return 'файл слишком большой для сравнения';
    if (depth > MAX_DEPTH) return 'вложенность глубже предела сравнения';
    if (x.kind !== y.kind) return `структура изменена: ${ts.SyntaxKind[x.kind]} → ${ts.SyntaxKind[y.kind]}`;
    const cx = x.getChildren(a).filter((n) => !isJsDoc(ts, n));
    const cy = y.getChildren(b).filter((n) => !isJsDoc(ts, n));
    if (cx.length !== cy.length) return `структура изменена: у ${ts.SyntaxKind[x.kind]} другое число частей (${cx.length} → ${cy.length})`;
    if (cx.length > 0) {
      for (let i = cx.length - 1; i >= 0; i--) stack.push([cx[i], cy[i], depth + 1]);
      continue;
    }
    // лист: шапка из комментариев
    if (x.kind !== ts.SyntaxKind.JsxText) {
      const ca = commentsOf(ta.slice(x.getFullStart(), x.getStart(a)));
      const cb = commentsOf(tb.slice(y.getFullStart(), y.getStart(b)));
      if (ca === null || cb === null) return 'между токенами есть что-то кроме пробелов и комментариев';
      if (ca.length !== cb.length || ca.some((c, i) => c !== cb[i])) return 'изменён комментарий (комментарии, в том числе директивы, не меняются)';
    }
    if (isLiteralLeaf(ts, x.kind)) {
      const jsx = x.kind === ts.SyntaxKind.JsxText;
      const oldText = (x as TS.LiteralLikeNode).text;
      const newText = (y as TS.LiteralLikeNode).text;
      const rawOld = jsx ? oldText : x.getText(a);
      const rawNew = jsx ? newText : y.getText(b);
      if (rawOld !== rawNew) changed.push({ oldNode: x, newNode: y, oldText, newText, jsx });
      continue;
    }
    if (x.getText(a) !== y.getText(b)) return `изменён токен ${ts.SyntaxKind[x.kind]}: «${x.getText(a).slice(0, 40)}» → «${y.getText(b).slice(0, 40)}»`;
  }
  return { changed };
}

// ── Позиция литерала ──────────────────────────────────────────────────────────

/** Заморожен ли тег: <script>, <link>, <iframe>… и компоненты Script/Style/IFrame (но не next/link `Link`). */
function isFrozenTag(tag: TS.JsxTagNameExpression, sf: TS.SourceFile): boolean {
  const t = tag.getText(sf);
  if (/^[a-z][a-z0-9-]*$/.test(t)) return FROZEN_TAGS.has(t);
  const last = t.split(/[.:]/).pop() ?? t;
  if (/^[a-z]/.test(last)) return FROZEN_TAGS.has(last);
  return FROZEN_COMPONENTS.has(last.toLowerCase());
}

function attrName(_ts: typeof TS, a: TS.JsxAttribute, sf: TS.SourceFile): string {
  return a.name.getText(sf);
}

function openingOf(ts: typeof TS, n: TS.Node): TS.JsxOpeningLikeElement | null {
  if (ts.isJsxElement(n)) return n.openingElement;
  if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) return n;
  return null;
}

function hasDsih(ts: typeof TS, el: TS.JsxOpeningLikeElement, sf: TS.SourceFile): boolean {
  return el.attributes.properties.some((p) => ts.isJsxAttribute(p) && attrName(ts, p, sf).toLowerCase() === 'dangerouslysetinnerhtml');
}

/** Заморожен ли JSX-предок: script/style/iframe/…, либо элемент с dangerouslySetInnerHTML. */
function frozenByJsxAncestors(ts: typeof TS, node: TS.Node, sf: TS.SourceFile): string | null {
  for (let p: TS.Node | undefined = node; p; p = p.parent) {
    const op = openingOf(ts, p);
    if (!op) continue;
    if (isFrozenTag(op.tagName, sf)) return `внутри <${op.tagName.getText(sf)}> литералы не меняются`;
    if (hasDsih(ts, op, sf)) return 'элемент с dangerouslySetInnerHTML: литералы не меняются';
  }
  return null;
}

interface Position { problem: string | null; urlClass: boolean; sameOriginOnly: boolean; attrTerminal: string | null }

function propertyNameText(ts: typeof TS, n: TS.PropertyName, sf: TS.SourceFile): string | null {
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n)) return n.text;
  if (ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  return null; // вычисляемый ключ
}

function classifyName(name: string): 'frozen' | 'url' | 'plain' {
  const l = name.toLowerCase();
  if (FROZEN_NAMES.has(l) || EVENT_NAME.test(name)) return 'frozen';
  if (URL_NAMES.has(l) || URL_NAME_SUFFIX.test(name)) return 'url';
  return 'plain';
}

function positionOf(ts: typeof TS, node: TS.Node, sf: TS.SourceFile): Position {
  const frozen = (why: string): Position => ({ problem: why, urlClass: false, sameOriginOnly: false, attrTerminal: null });
  const anc = frozenByJsxAncestors(ts, node, sf);
  if (anc) return frozen(anc);
  if (node.kind === ts.SyntaxKind.JsxText) return { problem: null, urlClass: false, sameOriginOnly: false, attrTerminal: null };

  const names: string[] = [];
  let cur: TS.Node = node;
  let hops = 0;
  let attrTerminal: string | null = null;
  for (;;) {
    if (++hops > 64) return frozen('цепочка значения слишком длинная');
    const p: TS.Node | undefined = cur.parent;
    if (!p) return frozen(NO_POSITION);
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isNonNullExpression(p) || ts.isTypeAssertionExpression(p)) {
      if ((p as { expression?: TS.Node }).expression !== cur) return frozen(NO_POSITION);
      cur = p; continue;
    }
    if (ts.isConditionalExpression(p)) {
      if (p.whenTrue !== cur && p.whenFalse !== cur) return frozen(NO_POSITION);
      cur = p; continue;
    }
    if (ts.isBinaryExpression(p)) {
      const op = p.operatorToken.kind;
      if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) { cur = p; continue; }
      if (op === ts.SyntaxKind.AmpersandAmpersandToken && p.right === cur) { cur = p; continue; }
      return frozen(NO_POSITION);
    }
    if (ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p)) { cur = p; continue; }
    if (ts.isPropertyAssignment(p)) {
      if (p.initializer !== cur) return frozen(NO_POSITION);
      const nm = propertyNameText(ts, p.name, sf);
      if (nm === null) return frozen('вычисляемый ключ поля');
      names.push(nm); cur = p; continue;
    }
    if (ts.isVariableDeclaration(p)) {
      if (p.initializer !== cur) return frozen(NO_POSITION);
      if (ts.isIdentifier(p.name)) names.push(p.name.text);
      break;
    }
    if (ts.isReturnStatement(p)) break;
    if (ts.isArrowFunction(p)) { if (p.body !== cur) return frozen(NO_POSITION); break; }
    if (ts.isJsxExpression(p)) {
      const pp = p.parent;
      if (pp && ts.isJsxAttribute(pp)) { cur = p; continue; }
      if (pp && (ts.isJsxElement(pp) || ts.isJsxFragment(pp))) break;
      return frozen(NO_POSITION);
    }
    if (ts.isJsxAttribute(p)) {
      if (p.initializer !== cur) return frozen(NO_POSITION);
      names.push(attrName(ts, p, sf));
      attrTerminal = attrName(ts, p, sf).toLowerCase();
      break;
    }
    return frozen(NO_POSITION);
  }
  if (isExportedRouteSegment(ts, node, sf)) {
    return frozen('export const конфиг сегмента маршрута (contentType, dynamic, alt, size, …) не меняется');
  }
  const jsxTag = jsxTagOfAttr(ts, node, sf);
  if (jsxTag && ANIMATE_TAGS.has(jsxTag) && attrTerminal !== null && ANIMATE_ATTRS.has(attrTerminal)) {
    return frozen(`атрибут «${attrTerminal}» у <${jsxTag}> не меняется`);
  }
  if (names.some((n) => n.toLowerCase() === 'verification')) {
    return frozen('поле metadata.verification (токен поисковика) не меняется');
  }
  if (names.some((n) => n.toLowerCase() === 'other') && names.some((n) => n.toLowerCase() === 'metadata')) {
    return frozen('поле metadata.other не меняется');
  }
  let urlClass = false;
  let sameOriginOnly = false;
  for (const n of names) {
    const c = classifyName(n);
    if (c === 'frozen') return frozen(`поле/атрибут «${n}» — поведение, а не текст`);
    if (c === 'url') urlClass = true;
    if (/^(?:action|formaction)$/i.test(n)) sameOriginOnly = true;
  }
  return { problem: null, urlClass, sameOriginOnly, attrTerminal };
}

const ANIMATE_TAGS: ReadonlySet<string> = new Set(['animate', 'set', 'animatemotion', 'animatetransform']);
const ANIMATE_ATTRS: ReadonlySet<string> = new Set(['values', 'from', 'to', 'by', 'href', 'xlink:href', 'xlinkhref']);
const ROUTE_SEGMENT_EXPORTS: ReadonlySet<string> = new Set([
  'dynamic', 'dynamicparams', 'runtime', 'revalidate', 'fetchcache', 'preferredregion', 'maxduration',
  'experimental_ppr', 'contenttype', 'alt', 'size', 'metadatabase',
]);

function jsxTagOfAttr(ts: typeof TS, node: TS.Node, sf: TS.SourceFile): string | null {
  for (let p: TS.Node | undefined = node; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) {
      const host = p.parent?.parent;
      if (host && (ts.isJsxOpeningElement(host) || ts.isJsxSelfClosingElement(host))) {
        const t = host.tagName.getText(sf);
        const last = (t.split(/[.:]/).pop() ?? t).toLowerCase();
        return last;
      }
    }
  }
  return null;
}

function isExportedRouteSegment(ts: typeof TS, node: TS.Node, _sf: TS.SourceFile): boolean {
  for (let p: TS.Node | undefined = node; p; p = p.parent) {
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && ROUTE_SEGMENT_EXPORTS.has(p.name.text.toLowerCase())) {
      const list = p.parent;
      if (list && ts.isVariableDeclarationList(list) && list.parent && ts.isVariableStatement(list.parent)) {
        return list.parent.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true;
      }
    }
  }
  return false;
}

/** Файл сам ходит в сеть, уводит пользователя или открывает окна: fetch, preinit/preload (и preinitModule, preloadModule), <script>/<link>, location, redirect, router.push, window.open. */
function hasNetworkSink(ts: typeof TS, sf: TS.SourceFile): boolean {
  const NAMES = new Set([
    'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon',
    'Worker', 'SharedWorker', 'importScripts', 'redirect', 'permanentRedirect',
    'preinit', 'preinitModule', 'preload', 'preloadModule', 'preconnect', 'prefetchDNS', 'prefetch',
  ]);
  let found = false;
  const walk = (n: TS.Node, d: number): void => {
    if (found || d > MAX_DEPTH) { found = true; return; }
    if (ts.isIdentifier(n) && NAMES.has(n.text) && n.parent && (ts.isCallExpression(n.parent) || ts.isNewExpression(n.parent) || ts.isPropertyAccessExpression(n.parent))) found = true;
    else if (ts.isPropertyAccessExpression(n) && NAMES.has(n.name.text) && n.parent && (ts.isCallExpression(n.parent) || ts.isNewExpression(n.parent))) found = true;
    else if (ts.isPropertyAccessExpression(n) && /^(?:push|replace|prefetch)$/.test(n.name.text) && ts.isIdentifier(n.expression) && /^router$/i.test(n.expression.text)) found = true;
    else if (ts.isPropertyAccessExpression(n) && n.name.text === 'open' && isWindowLike(ts, n.expression, sf)) found = true;
    else if (isLocationHrefOrNav(ts, n, sf)) found = true;
    else {
      const op = openingOf(ts, n);
      if (op && isIntrinsicTag(op.tagName, sf, 'script')) {
        if (!isSanctionedJsonLdOpening(ts, op, sf)) found = true;
      } else if (op && isIntrinsicTag(op.tagName, sf, 'link')) found = true;
      else ts.forEachChild(n, (c) => walk(c, d + 1));
    }
  };
  walk(sf, 0);
  return found;
}

function isIntrinsicTag(tag: TS.JsxTagNameExpression, sf: TS.SourceFile, name: string): boolean {
  const t = tag.getText(sf);
  return t === name;
}

function isWindowLike(ts: typeof TS, e: TS.Expression, sf: TS.SourceFile): boolean {
  const t = e.getText(sf);
  return /^(?:window|globalThis|self|document)$/.test(t);
}

function isLocationObject(ts: typeof TS, e: TS.Expression, sf: TS.SourceFile): boolean {
  if (ts.isIdentifier(e) && e.text === 'location') return true;
  if (ts.isPropertyAccessExpression(e) && e.name.text === 'location') return true;
  return /(?:^|[.])location$/.test(e.getText(sf));
}

function isLocationHrefOrNav(ts: typeof TS, n: TS.Node, sf: TS.SourceFile): boolean {
  if (ts.isPropertyAccessExpression(n) && /^(?:href|assign|replace)$/.test(n.name.text) && isLocationObject(ts, n.expression, sf)) return true;
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    if (ts.isIdentifier(n.left) && n.left.text === 'location') return true;
    if (ts.isPropertyAccessExpression(n.left) && (n.left.name.text === 'location' || (n.left.name.text === 'href' && isLocationObject(ts, n.left.expression, sf)))) return true;
  }
  return false;
}

function attrOf(ts: typeof TS, el: TS.JsxOpeningLikeElement, sf: TS.SourceFile, name: string): TS.JsxAttribute | undefined {
  return el.attributes.properties.find((p): p is TS.JsxAttribute => ts.isJsxAttribute(p) && attrName(ts, p, sf).toLowerCase() === name);
}

function staticAttrString(ts: typeof TS, attr: TS.JsxAttribute | undefined): string | null {
  if (!attr || !attr.initializer) return null;
  if (ts.isStringLiteralLike(attr.initializer)) return attr.initializer.text;
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression && ts.isStringLiteralLike(attr.initializer.expression)) {
    return attr.initializer.expression.text;
  }
  return null;
}

const JSON_LD_TYPE = 'application/ld+json';
const JSON_LD_MODULE = '@/lib/seo/json-ld-html';

function isSanctionedJsonLdOpening(ts: typeof TS, el: TS.JsxOpeningLikeElement, sf: TS.SourceFile): boolean {
  if (!isIntrinsicTag(el.tagName, sf, 'script')) return false;
  if (staticAttrString(ts, attrOf(ts, el, sf, 'type')) !== JSON_LD_TYPE) return false;
  if (attrOf(ts, el, sf, 'src') || attrOf(ts, el, sf, 'href')) return false;
  const dsih = attrOf(ts, el, sf, 'dangerouslysetinnerhtml');
  if (!dsih || !dsih.initializer || !ts.isJsxExpression(dsih.initializer) || !dsih.initializer.expression) return false;
  return isJsonLdHtmlValue(ts, dsih.initializer.expression, sf) !== false;
}


// ── Анализ по месту использования ─────────────────────────────────────────────

const PREINIT_NAMES: ReadonlySet<string> = new Set([
  'preinit', 'preinitModule', 'preload', 'preloadModule', 'preconnect', 'prefetchDNS', 'prefetch',
]);
const JSON_LD_NAME = 'jsonLdHtml';

interface Binding {
  kind: 'const' | 'let' | 'var' | 'param' | 'import' | 'function';
  name: string;
  module?: string;
  importedName?: string;
  init?: TS.Expression;
  /** Для деструктуризации: откуда взято (выражение + путь полей). */
  source?: TS.Expression;
  path: string[];
  ownerFn?: TS.FunctionLikeDeclaration | TS.ArrowFunction | TS.FunctionExpression | TS.MethodDeclaration;
  reassigned: boolean;
}

interface Scope {
  parent: Scope | null;
  bindings: Map<string, Binding>;
}

interface TaintResult {
  untraceable: string | null;
  frozenStarts: Set<number>;
}

interface FnTaint {
  fn: TS.Node;
  props: Set<string>;
}

function analyzeUseSites(ts: typeof TS, sf: TS.SourceFile): TaintResult {
  const frozenStarts = new Set<number>();
  let untraceable: string | null = null;
  const markBad = (why: string): void => { if (untraceable === null) untraceable = why; };
  const freeze = (n: TS.Node): void => { frozenStarts.add(n.getStart(sf)); };

  const jsonLdAliases = new Set<string>();
  const jsonLdNamespaces = new Set<string>();

  const root: Scope = { parent: null, bindings: new Map() };
  const scopeOf = new Map<TS.Node, Scope>();
  const fnOfNode = new Map<TS.Node, TS.Node>();
  const reassigned = new Set<Binding>();

  const declare = (scope: Scope, b: Binding): void => { scope.bindings.set(b.name, b); };
  const lookup = (scope: Scope, name: string): Binding | undefined => {
    for (let s: Scope | null = scope; s; s = s.parent) {
      const b = s.bindings.get(name);
      if (b) return b;
    }
    return undefined;
  };

  function addPattern(
    scope: Scope, name: TS.BindingName, opts: Omit<Binding, 'name' | 'reassigned' | 'path'> & { path?: string[] },
  ): void {
    if (ts.isIdentifier(name)) {
      declare(scope, { ...opts, name: name.text, path: opts.path ?? [], reassigned: false });
      return;
    }
    if (ts.isObjectBindingPattern(name)) {
      for (const el of name.elements) {
        if (el.dotDotDotToken) {
          // rest: если позже попадёт в сток — не проследим
          addPattern(scope, el.name, { ...opts, kind: opts.kind === 'import' ? 'const' : opts.kind, path: [...(opts.path ?? []), '*'] });
          continue;
        }
        const key = el.propertyName
          ? (ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName) || ts.isNumericLiteral(el.propertyName) ? el.propertyName.text : '*')
          : (ts.isIdentifier(el.name) ? el.name.text : '*');
        addPattern(scope, el.name, { ...opts, path: [...(opts.path ?? []), key] });
      }
      return;
    }
    if (ts.isArrayBindingPattern(name)) {
      name.elements.forEach((el, i) => {
        if (ts.isOmittedExpression(el)) return;
        const key = el.dotDotDotToken ? '*' : String(i);
        addPattern(scope, el.name, { ...opts, path: [...(opts.path ?? []), key] });
      });
    }
  }

  function addParams(scope: Scope, fn: TS.FunctionLikeDeclaration | TS.ArrowFunction | TS.FunctionExpression | TS.MethodDeclaration): void {
    for (const p of fn.parameters) {
      addPattern(scope, p.name, { kind: 'param', init: p.initializer, ownerFn: fn, source: undefined });
    }
  }

  function recordImport(decl: TS.ImportDeclaration, scope: Scope): void {
    if (!decl.importClause || !ts.isStringLiteralLike(decl.moduleSpecifier)) return;
    const mod = decl.moduleSpecifier.text;
    const ic = decl.importClause;
    if (ic.name) declare(scope, { kind: 'import', name: ic.name.text, module: mod, importedName: 'default', path: [], reassigned: false });
    const nb = ic.namedBindings;
    if (!nb) return;
    if (ts.isNamespaceImport(nb)) {
      declare(scope, { kind: 'import', name: nb.name.text, module: mod, importedName: '*', path: [], reassigned: false });
      if (mod === JSON_LD_MODULE) jsonLdNamespaces.add(nb.name.text);
    } else {
      for (const el of nb.elements) {
        const imported = (el.propertyName ?? el.name).text;
        declare(scope, { kind: 'import', name: el.name.text, module: mod, importedName: imported, path: [], reassigned: false });
        if (mod === JSON_LD_MODULE && imported === JSON_LD_NAME) jsonLdAliases.add(el.name.text);
      }
    }
  }

  function isAssignTarget(n: TS.Node): boolean {
    const p = n.parent;
    if (!p) return false;
    if (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) {
      return p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken;
    }
    if (ts.isBinaryExpression(p) && p.left === n && (
      p.operatorToken.kind === ts.SyntaxKind.EqualsToken
      || p.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken
      || p.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken
      || p.operatorToken.kind === ts.SyntaxKind.AsteriskEqualsToken
      || p.operatorToken.kind === ts.SyntaxKind.SlashEqualsToken
      || p.operatorToken.kind === ts.SyntaxKind.PercentEqualsToken
      || p.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken
      || p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken
      || p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken
    )) return true;
    return false;
  }

  const build = (n: TS.Node, scope: Scope, fn: TS.Node | null, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    scopeOf.set(n, scope);
    if (fn) fnOfNode.set(n, fn);

    if (ts.isImportDeclaration(n)) { recordImport(n, scope); ts.forEachChild(n, (c) => build(c, scope, fn, depth + 1)); return; }

    const isFn = ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n);
    if (isFn) {
      if (ts.isFunctionDeclaration(n) && n.name) {
        declare(scope, { kind: 'function', name: n.name.text, init: undefined, path: [], reassigned: false, ownerFn: n });
      }
      const inner: Scope = { parent: scope, bindings: new Map() };
      const self = n;
      addParams(inner, n as TS.FunctionLikeDeclaration | TS.ArrowFunction | TS.FunctionExpression | TS.MethodDeclaration);
      ts.forEachChild(n, (c) => build(c, inner, self, depth + 1));
      return;
    }

    if (ts.isBlock(n) || ts.isModuleBlock(n) || ts.isSourceFile(n) || ts.isCaseClause(n) || ts.isDefaultClause(n)) {
      const inner = ts.isSourceFile(n) ? scope : { parent: scope, bindings: new Map() };
      ts.forEachChild(n, (c) => build(c, inner, fn, depth + 1));
      return;
    }

    if (ts.isVariableDeclaration(n)) {
      const list = n.parent;
      let kind: Binding['kind'] = 'const';
      if (list && ts.isVariableDeclarationList(list)) {
        if (list.flags & ts.NodeFlags.Let) kind = 'let';
        else if (!(list.flags & ts.NodeFlags.Const)) kind = 'var';
      }
      addPattern(scope, n.name, { kind, init: n.initializer, source: n.initializer });
      ts.forEachChild(n, (c) => build(c, scope, fn, depth + 1));
      return;
    }

    if (ts.isIdentifier(n) && isAssignTarget(n)) {
      const b = lookup(scope, n.text);
      if (b) { b.reassigned = true; reassigned.add(b); }
    }

    ts.forEachChild(n, (c) => build(c, scope, fn, depth + 1));
  };
  build(sf, root, null, 0);

  function isJsonLdHtmlCall(e: TS.Expression): boolean {
    if (!ts.isCallExpression(e)) return false;
    const cal = e.expression;
    if (ts.isIdentifier(cal)) {
      if (jsonLdAliases.has(cal.text)) return true;
      const b = lookup(scopeOf.get(cal) ?? root, cal.text);
      return !!b && b.kind === 'import' && b.module === JSON_LD_MODULE && b.importedName === JSON_LD_NAME;
    }
    if (ts.isPropertyAccessExpression(cal) && cal.name.text === JSON_LD_NAME) {
      if (ts.isIdentifier(cal.expression) && jsonLdNamespaces.has(cal.expression.text)) return true;
      const b = lookup(scopeOf.get(cal.expression) ?? root, ts.isIdentifier(cal.expression) ? cal.expression.text : '');
      return !!b && b.kind === 'import' && b.module === JSON_LD_MODULE && b.importedName === '*';
    }
    return false;
  }

  const seen = new Set<string>();
  const taintedParams = new Map<TS.Node, Set<string>>();

  function pickProp(obj: TS.ObjectLiteralExpression, key: string): TS.Expression | 'untraceable' | undefined {
    let found: TS.Expression | undefined;
    let spreadAfter = false;
    let sawSpread = false;
    for (const p of obj.properties) {
      if (ts.isSpreadAssignment(p)) {
        sawSpread = true;
        if (found) spreadAfter = true;
        continue;
      }
      if (ts.isPropertyAssignment(p)) {
        const nm = propertyNameText(ts, p.name, sf);
        if (nm === key) { found = p.initializer; spreadAfter = false; }
      }
    }
    if (spreadAfter) return 'untraceable';
    if (!found && sawSpread) return 'untraceable';
    return found;
  }

  function trace(e: TS.Expression, path: string[], depth: number): void {
    if (untraceable && depth > 0) { /* still collect other sinks */ }
    if (depth > 64) { markBad('цепочка использования слишком длинная'); return; }
    const id = `${e.getStart(sf)}:${path.join('.')}`;
    if (seen.has(id)) return;
    seen.add(id);

    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) {
      trace(e.expression, path, depth + 1); return;
    }
    if (ts.isConditionalExpression(e)) { trace(e.whenTrue, path, depth + 1); trace(e.whenFalse, path, depth + 1); return; }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken || (op === ts.SyntaxKind.AmpersandAmpersandToken)) {
        if (op !== ts.SyntaxKind.AmpersandAmpersandToken) trace(e.left, path, depth + 1);
        trace(e.right, path, depth + 1); return;
      }
      if (op === ts.SyntaxKind.PlusToken) { trace(e.left, path, depth + 1); trace(e.right, path, depth + 1); return; }
      markBad('в замороженной позиции вычисляемое выражение'); return;
    }
    if (ts.isStringLiteralLike(e) || e.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
      if (path.length === 0) freeze(e);
      return;
    }
    if (ts.isTemplateExpression(e)) {
      for (const s of e.templateSpans) trace(s.expression, path, depth + 1);
      return;
    }
    if (ts.isArrayLiteralExpression(e)) {
      if (e.elements.some((el) => ts.isSpreadElement(el))) { markBad('spread массива в замороженной позиции'); return; }
      if (path.length > 0 && /^\d+$/.test(path[0] ?? '')) {
        const i = Number(path[0]);
        const el = e.elements[i];
        if (el && !ts.isSpreadElement(el)) trace(el, path.slice(1), depth + 1);
        return;
      }
      if (path.length === 0) {
        for (const el of e.elements) { if (!ts.isOmittedExpression(el) && !ts.isSpreadElement(el)) trace(el, [], depth + 1); }
      }
      return;
    }
    if (ts.isObjectLiteralExpression(e)) {
      if (e.properties.some((p) => ts.isSpreadAssignment(p))) {
        if (path.length === 0) { markBad('spread объекта в замороженной позиции'); return; }
        const key = path[0] ?? '';
        const found = pickProp(e, key);
        if (found === 'untraceable' || !found) { markBad('spread объекта: поле для замороженной позиции не прослеживается'); return; }
        trace(found, path.slice(1), depth + 1); return;
      }
      if (path.length > 0) {
        const found = pickProp(e, path[0] ?? '');
        if (found === 'untraceable') { markBad('spread объекта: поле для замороженной позиции не прослеживается'); return; }
        if (found) trace(found, path.slice(1), depth + 1);
        return;
      }
      for (const p of e.properties) {
        if (ts.isPropertyAssignment(p)) trace(p.initializer, [], depth + 1);
        else if (ts.isShorthandPropertyAssignment(p)) {
          const bScope = scopeOf.get(p) ?? root;
          const b = lookup(bScope, p.name.text);
          if (!b) { markBad(`сокращённое поле «${p.name.text}» не разрешается`); return; }
          traceBinding(b, [], depth + 1);
        } else {
          markBad('непрослеживаемое поле объекта в замороженной позиции'); return;
        }
      }
      return;
    }
    if (ts.isCallExpression(e)) {
      if (isJsonLdHtmlCall(e)) return; // вывод экранирован, в сток безопасно
      markBad('вызов неизвестной функции в замороженной позиции'); return;
    }
    if (ts.isNewExpression(e) || ts.isAwaitExpression(e) || ts.isYieldExpression(e)) {
      markBad('вызов/await в замороженной позиции не прослеживается'); return;
    }
    if (ts.isPropertyAccessExpression(e)) {
      trace(e.expression, [e.name.text, ...path], depth + 1); return;
    }
    if (ts.isElementAccessExpression(e)) {
      const arg = e.argumentExpression;
      if (arg && (ts.isStringLiteralLike(arg) || ts.isNumericLiteral(arg))) {
        trace(e.expression, [arg.text, ...path], depth + 1); return;
      }
      markBad('вычисляемый доступ к полю в замороженной позиции'); return;
    }
    if (ts.isIdentifier(e)) {
      const b = lookup(scopeOf.get(e) ?? root, e.text);
      if (!b) { markBad(`идентификатор «${e.text}» в замороженной позиции не объявлен в файле`); return; }
      traceBinding(b, path, depth + 1); return;
    }
    if (e.kind === ts.SyntaxKind.ThisKeyword || e.kind === ts.SyntaxKind.SuperKeyword) {
      markBad('this/super в замороженной позиции не прослеживается'); return;
    }
    // литералы-не-строки, JSX и прочее, что не даёт строку из объявления файла
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) {
      markBad('JSX в замороженной позиции не прослеживается'); return;
    }
    // identifier-less: skip primitives (true, null, numbers) — no string to edit
  }

  function traceBinding(b: Binding, path: string[], depth: number): void {
    if (b.reassigned) { markBad(`«${b.name}» переприсваивается, поток в замороженную позицию не прослеживается`); return; }
    if (b.kind === 'import') { markBad(`«${b.name}» импортирован из другого файла, поток не прослеживается`); return; }
    if (b.path.includes('*')) { markBad(`«${b.name}» получен через rest/spread, поток не прослеживается`); return; }
    const full = [...b.path, ...path];
    if (b.kind === 'param') {
      const prop = full[0];
      if (!prop || !b.ownerFn) { markBad(`параметр «${b.name}» в замороженной позиции не прослеживается`); return; }
      const set = taintedParams.get(b.ownerFn) ?? new Set();
      set.add(prop);
      taintedParams.set(b.ownerFn, set);
      if (b.init) trace(b.init, full.slice(b.path.length === 0 ? 1 : full.length - path.length), depth + 1);
      // default of destructured param: freeze initializer if present on the pattern — handled via b.init only for ident defaults
      return;
    }
    if (b.kind === 'function') { markBad(`функция «${b.name}» в замороженной позиции не прослеживается`); return; }
    if (b.init) { trace(b.init, full, depth + 1); return; }
    if (b.source) { trace(b.source, full, depth + 1); return; }
    markBad(`«${b.name}» без инициализатора в замороженной позиции`);
  }

  function calleeName(e: TS.Expression): string | null {
    if (ts.isIdentifier(e)) return e.text;
    if (ts.isPropertyAccessExpression(e)) return e.name.text;
    return null;
  }

  function sinkExpr(e: TS.Expression | undefined): void {
    if (!e) return;
    trace(e, [], 0);
  }

  function walkSinks(n: TS.Node, depth: number): void {
    if (depth > MAX_DEPTH) return;

    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name && PREINIT_NAMES.has(name)) {
        for (const a of n.arguments) sinkExpr(a);
      }
      if (ts.isPropertyAccessExpression(n.expression) && /^(?:assign|replace)$/.test(n.expression.name.text) && isLocationObject(ts, n.expression.expression, sf)) {
        sinkExpr(n.arguments[0]);
      }
      if (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'open' && isWindowLike(ts, n.expression.expression, sf)) {
        sinkExpr(n.arguments[0]);
      }
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'href' && isLocationObject(ts, n.left.expression, sf)) sinkExpr(n.right);
      if (ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'location') sinkExpr(n.right);
      if (ts.isIdentifier(n.left) && n.left.text === 'location') sinkExpr(n.right);
    }

    const op = openingOf(ts, n);
    if (op) {
      const frozenTag = isFrozenTag(op.tagName, sf);
      const dsih = hasDsih(ts, op, sf);
      const tag = op.tagName.getText(sf);
      const last = (tag.split(/[.:]/).pop() ?? tag).toLowerCase();
      for (const p of op.attributes.properties) {
        if (ts.isJsxSpreadAttribute(p)) {
          if (frozenTag || dsih) markBad('spread атрибутов на замороженном теге');
          continue;
        }
        if (!ts.isJsxAttribute(p) || !p.initializer) continue;
        const an = attrName(ts, p, sf).toLowerCase();
        const isAnim = ANIMATE_TAGS.has(last) && ANIMATE_ATTRS.has(an);
        const isFrozenAttr = frozenTag || dsih || an === 'dangerouslysetinnerhtml' || an === '__html' || isAnim;
        if (!isFrozenAttr) continue;
        if (ts.isStringLiteralLike(p.initializer)) freeze(p.initializer);
        else if (ts.isJsxExpression(p.initializer) && p.initializer.expression) sinkExpr(p.initializer.expression);
      }
      if ((frozenTag || dsih) && ts.isJsxElement(n)) {
        for (const ch of n.children) {
          if (ts.isJsxExpression(ch) && ch.expression) sinkExpr(ch.expression);
        }
      }
    }

    if (ts.isPropertyAssignment(n) && propertyNameText(ts, n.name, sf)?.toLowerCase() === '__html') sinkExpr(n.initializer);

    ts.forEachChild(n, (c) => walkSinks(c, depth + 1));
  }
  walkSinks(sf, 0);

  // Литеральные пропсы компонентов этого файла, чьи параметры попали в сток.
  if (taintedParams.size > 0) {
    const fnByName = new Map<string, TS.Node[]>();
    const collectFns = (n: TS.Node): void => {
      if (ts.isFunctionDeclaration(n) && n.name) {
        const arr = fnByName.get(n.name.text) ?? [];
        arr.push(n); fnByName.set(n.name.text, arr);
      }
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
        const arr = fnByName.get(n.name.text) ?? [];
        arr.push(n.initializer); fnByName.set(n.name.text, arr);
      }
      ts.forEachChild(n, collectFns);
    };
    collectFns(sf);

    const resolveTagFn = (tag: TS.JsxTagNameExpression): TS.Node | undefined => {
      if (!ts.isIdentifier(tag)) return undefined;
      const b = lookup(scopeOf.get(tag) ?? root, tag.text);
      if (!b) return undefined;
      if (b.kind === 'function' && b.ownerFn) return b.ownerFn;
      if (b.init && (ts.isArrowFunction(b.init) || ts.isFunctionExpression(b.init))) return b.init;
      const listed = fnByName.get(tag.text);
      return listed && listed.length === 1 ? listed[0] : undefined;
    };

    const walkCalls = (n: TS.Node): void => {
      const op = openingOf(ts, n);
      if (op) {
        const fn = resolveTagFn(op.tagName);
        const props = fn ? taintedParams.get(fn) : undefined;
        if (props && props.size > 0) {
          let spread = false;
          for (const p of op.attributes.properties) {
            if (ts.isJsxSpreadAttribute(p)) { spread = true; continue; }
            if (!ts.isJsxAttribute(p) || !p.initializer) continue;
            if (!props.has(attrName(ts, p, sf))) continue;
            if (ts.isStringLiteralLike(p.initializer)) freeze(p.initializer);
            else if (ts.isJsxExpression(p.initializer) && p.initializer.expression) sinkExpr(p.initializer.expression);
          }
          if (spread) markBad(`spread пропсов в <${op.tagName.getText(sf)}>, параметр которого попадает в замороженную позицию`);
        }
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const b = lookup(scopeOf.get(n.expression) ?? root, n.expression.text);
        const fn = b?.ownerFn ?? (b?.init && (ts.isArrowFunction(b.init) || ts.isFunctionExpression(b.init)) ? b.init : undefined);
        const props = fn ? taintedParams.get(fn) : undefined;
        if (props && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
          if (n.arguments[0].properties.some((p) => ts.isSpreadAssignment(p))) {
            markBad(`spread аргумента вызова «${n.expression.text}», параметр которого попадает в замороженную позицию`);
          } else {
            for (const p of n.arguments[0].properties) {
              if (ts.isPropertyAssignment(p)) {
                const nm = propertyNameText(ts, p.name, sf);
                if (nm && props.has(nm)) sinkExpr(p.initializer);
              }
            }
          }
        } else if (props && n.arguments[0]) {
          markBad(`аргумент вызова «${n.expression.text}» в замороженной позиции не прослеживается`);
        }
      }
      ts.forEachChild(n, walkCalls);
    };
    walkCalls(sf);
  }

  return { untraceable, frozenStarts };
}

function isJsonLdHtmlValue(ts: typeof TS, e: TS.Expression, sf: TS.SourceFile): boolean {
  // Узкая проверка для hasNetworkSink / sanctioned script (без полного scope).
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) {
    return isJsonLdHtmlValue(ts, e.expression, sf);
  }
  if (ts.isObjectLiteralExpression(e)) {
    const html = e.properties.find((p) => ts.isPropertyAssignment(p) && propertyNameText(ts, p.name, sf)?.toLowerCase() === '__html');
    if (html && ts.isPropertyAssignment(html)) return isJsonLdHtmlValue(ts, html.initializer, sf);
    return false;
  }
  if (ts.isCallExpression(e)) {
    const cal = e.expression;
    if (ts.isIdentifier(cal) && cal.text === JSON_LD_NAME) return true;
    if (ts.isPropertyAccessExpression(cal) && cal.name.text === JSON_LD_NAME) return true;
  }
  return false;
}


// ── Режим литералов ───────────────────────────────────────────────────────────

/** Правка существующего .ts/.tsx: структура та же, меняются только допустимые литералы. */
export function judgeLiteralOnlyEdit(path: string, base: unknown, next: unknown): Verdict {
  try {
    if (typeof path !== 'string' || !TS_FILE.test(path)) return no('режим литералов: только .ts/.tsx');
    if (typeof base !== 'string' || base === '') return no('исходник из базовой ветки не получен — правка невозможна, отказ');
    if (typeof next !== 'string') return no('новое содержимое не строка');
    if (base.length > MAX_GUARD_CHARS || next.length > MAX_GUARD_CHARS) return no(`файл больше ${MAX_GUARD_CHARS} символов — не сравнивается, отказ`);
    const ts = loadTypescript();
    if (!ts) return no('парсер кода (typescript) недоступен — правка не проверена, отказ');
    const pa = parse(ts, path, base);
    if (typeof pa === 'string') return no(`исходник из базовой ветки: ${pa}`);
    const pb = parse(ts, path, next);
    if (typeof pb === 'string') return no(`новое содержимое: ${pb}`);
    const diff = structuralDiff(ts, pa.sf, pb.sf, base, next);
    if (typeof diff === 'string') return no(`новое содержимое: ${diff}`);

    const networkFile = hasNetworkSink(ts, pa.sf);
    const taint = analyzeUseSites(ts, pa.sf);
    const changed = diff.changed.filter((c) => c.oldText !== c.newText);
    if (changed.length > 0 && taint.untraceable) {
      return no(`поток данных в замороженную позицию не прослеживается: ${taint.untraceable} — правка файла отказана`);
    }
    for (const c of diff.changed) {
      if (c.oldText === c.newText) continue; // перекавычивание того же значения
      if (taint.frozenStarts.has(c.oldNode.getStart(pa.sf))) {
        return no(`литерал ${JSON.stringify(c.newText.slice(0, 50))}: значение используется в замороженной позиции, не меняется`);
      }
      const pos = positionOf(ts, c.oldNode, pa.sf);
      const posNew = positionOf(ts, c.newNode, pb.sf);
      const why = pos.problem ?? posNew.problem;
      const shown = JSON.stringify(c.newText.slice(0, 50));
      if (why) return no(`литерал ${shown}: ${why}`);
      for (const v of [c.oldText, c.newText]) {
        const word = squash(decodeHtmlEntities(v));
        if (DANGEROUS_TAG_VALUES.has(word)) return no(`литерал ${shown}: значение «${word}» — имя опасного тега, не меняется`);
        if (DANGEROUS_WORDS.has(word)) return no(`литерал ${shown}: значение «${word}» — имя опасного свойства или глобала, не меняется`);
      }
      const absOk = pos.attrTerminal !== null && /^(?:href|src|srcset|poster|xlinkhref|xlink:href)$/.test(pos.attrTerminal);
      const bad = literalValueProblem(c.newText, {
        urlClass: pos.urlClass || posNew.urlClass,
        sameOriginOnly: pos.sameOriginOnly || posNew.sameOriginOnly,
        noAbsoluteUrl: networkFile && !absOk,
      });
      if (bad) return no(`литерал ${shown}: ${bad}`);
    }
    return { ok: true };
  } catch (err) {
    return no(`режим литералов упал, отказ: ${err instanceof Error ? err.message.slice(0, 100) : 'ошибка'}`);
  }
}

function isTimerCall(ts: typeof TS, n: TS.CallExpression): boolean {
  const e = n.expression;
  const name = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '';
  return name === 'setTimeout' || name === 'setInterval' || name === 'setImmediate' || name === 'execScript';
}

function isFunctionArg(ts: typeof TS, a: TS.Expression | undefined, stringConsts: ReadonlySet<string>): boolean {
  if (!a) return false;
  if (ts.isArrowFunction(a) || ts.isFunctionExpression(a)) return true;
  if (ts.isIdentifier(a)) return !stringConsts.has(a.text);
  if (ts.isPropertyAccessExpression(a)) return true;
  if (ts.isCallExpression(a)) return ts.isPropertyAccessExpression(a.expression) && a.expression.name.text === 'bind';
  return false;
}

// ── Базовый файл: серверный слой ──────────────────────────────────────────────

const SINK_IDENTIFIERS: ReadonlySet<string> = new Set(['eval', 'Function', 'execScript']);
const SINK_PROPERTIES: ReadonlySet<string> = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML']);

/**
 * Файл, который агент вообще может править: не тянет серверный слой. Проверка того же
 * класса, что был на main (импорты lib/auth, db-pool, payments…, process.env, «use server»),
 * плюс eval/Function/innerHTML: литералы такого файла могут стать кодом.
 */
export function judgeEditableBase(path: string, base: unknown): Verdict {
  const pre = 'текущий файл: ';
  try {
    if (typeof base !== 'string' || base === '') return no(`${pre}исходник из базовой ветки не получен`);
    if (base.length > MAX_GUARD_CHARS) return no(`${pre}больше ${MAX_GUARD_CHARS} символов — не проверяется, отказ`);
    if (containsServerDirective(base)) return no(`${pre}есть «use server» (серверные действия)`);
    if (!TS_FILE.test(path)) return { ok: true };
    const ts = loadTypescript();
    if (!ts) return no(`${pre}парсер кода (typescript) недоступен, отказ`);
    const pa = parse(ts, path, base);
    if (typeof pa === 'string') return no(`${pre}${pa}`);
    const sf = pa.sf;
    let reason: string | null = null;
    let count = 0;
    const stringConsts = new Set<string>();
    const collect = (n: TS.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer
        && (ts.isStringLiteralLike(n.initializer) || ts.isTemplateExpression(n.initializer) || ts.isBinaryExpression(n.initializer))) stringConsts.add(n.name.text);
      ts.forEachChild(n, collect);
    };
    try { collect(sf); } catch { return no(`${pre}файл слишком вложенный для проверки`); }
    const checkSpec = (spec: TS.Expression | undefined, kind: string): void => {
      if (!spec || !ts.isStringLiteralLike(spec)) { reason = `${kind} с несмотримым адресом`; return; }
      const why = forbiddenImportReason(spec.text, path);
      if (why) reason = `${kind} серверного слоя «${spec.text}» (${why})`;
    };
    const visit = (n: TS.Node, depth: number): void => {
      if (reason !== null) return;
      if (++count > MAX_NODES || depth > MAX_DEPTH) { reason = 'файл слишком большой или вложенный для проверки'; return; }
      if (ts.isImportDeclaration(n)) checkSpec(n.moduleSpecifier, 'импорт');
      else if (ts.isExportDeclaration(n) && n.moduleSpecifier) checkSpec(n.moduleSpecifier, 'export … from');
      else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) checkSpec(n.moduleReference.expression, 'import = require()');
      else if (ts.isCallExpression(n)) {
        if (n.expression.kind === ts.SyntaxKind.ImportKeyword) checkSpec(n.arguments[0], 'динамический import()');
        else if (ts.isIdentifier(n.expression) && n.expression.text === 'require') reason = 'require()';
        else if (isTimerCall(ts, n) && !isFunctionArg(ts, n.arguments[0], stringConsts)) reason = 'таймер со строкой или непонятным первым аргументом (выполнение строки)';
      } else if (ts.isIdentifier(n)) {
        const parent = n.parent;
        const isMemberName = parent && ((ts.isPropertyAccessExpression(parent) && parent.name === n) || (ts.isPropertyAssignment(parent) && parent.name === n));
        if (SINK_IDENTIFIERS.has(n.text) && !isMemberName && !ts.isTypeReferenceNode(parent)) reason = `${n.text} (выполнение строки)`;
        else if (n.text === 'process' && !isMemberName) {
          const ok = parent && ts.isPropertyAccessExpression(parent) && parent.expression === n
            && parent.parent && ts.isPropertyAccessExpression(parent.parent)
            && parent.getText(sf) === 'process.env' && /^NEXT_PUBLIC_\w+$/.test(parent.parent.name.text)
            && !(parent.parent.parent && ts.isBinaryExpression(parent.parent.parent) && parent.parent.parent.left === parent.parent
              && parent.parent.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken);
          if (!ok) reason = 'process.env (секреты окружения)';
        }
        if (reason === null && isMemberName && ts.isPropertyAccessExpression(parent) && SINK_PROPERTIES.has(n.text)) reason = `.${n.text} (сырой HTML)`;
      } else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && SINK_PROPERTIES.has(n.argumentExpression.text)) {
        reason = `['${n.argumentExpression.text}'] (сырой HTML)`;
      }
      if (reason === null) ts.forEachChild(n, (c) => visit(c, depth + 1));
    };
    visit(sf, 0);
    return reason === null ? { ok: true } : no(`${pre}${reason}`);
  } catch (err) {
    return no(`${pre}проверка упала, отказ: ${err instanceof Error ? err.message.slice(0, 100) : 'ошибка'}`);
  }
}

// ── Точки входа ───────────────────────────────────────────────────────────────

/** Новый файл по расширению: код — отказ целиком; .md/.txt/.css — можно; .mdx и прочее — отказ. */
export function judgeNewFilePath(path: string): Verdict {
  if (typeof path !== 'string' || path === '') return no('новый файл: пустой путь');
  if (/\.mdx$/i.test(path)) return no('новый файл: .mdx закрыт — в MDX исполняются import/export и {выражения}, проверить без компилятора MDX нельзя');
  if (!NON_CODE_NEW.test(path)) return no('новый файл: агент не создаёт файлы кода (.ts/.tsx/.js/.jsx/.mjs/.cjs и прочее) — только .md, .txt, .css');
  return { ok: true };
}

/** Новый файл: расширение, затем прежний судья содержимого (.md/.txt/.css). */
export function judgeNewFile(path: string, content: unknown): Verdict {
  const byPath = judgeNewFilePath(path);
  if (!byPath.ok) return byPath;
  return judgeAgentContent(path, content as string, 'новое содержимое');
}

/**
 * Единая точка для исполнителя. `base` — текст файла в базовой ветке (null — файла нет:
 * это новый файл). Для кода — режим литералов; для .md/.txt/.css — прежний судья.
 */
export function judgeAgentEdit(input: { path: string; base: string | null; next: string }): Verdict {
  try {
    const { path, base, next } = input;
    if (base === null) return judgeNewFile(path, next);
    if (typeof path !== 'string' || path === '') return no('пустой путь');
    if (/\.mdx$/i.test(path)) return no('.mdx закрыт: в MDX исполняются import/export и {выражения}');
    if (NON_CODE_EDIT.test(path)) return judgeAgentContent(path, next, 'новое содержимое');
    if (!TS_FILE.test(path)) return no('правка допустима только для .ts/.tsx и текстов (.md, .txt, .css)');
    const eb = judgeEditableBase(path, base);
    if (!eb.ok) return eb;
    // Слой круга 4 обязателен и для базы, и для нового содержимого (не ослабляется).
    const baseR4 = judgeAgentContent(path, base, 'текущий файл');
    if (!baseR4.ok) return baseR4;
    const nextR4 = judgeAgentContent(path, next, 'новое содержимое');
    if (!nextR4.ok) return nextR4;
    return judgeLiteralOnlyEdit(path, base, next);
  } catch (err) {
    return no(`сторож упал, отказ: ${err instanceof Error ? err.message.slice(0, 100) : 'ошибка'}`);
  }
}
