/**
 * Режим «только литералы» (PR-4c, круг 5). Агент не пишет и не меняет КОД.
 *
 * Правка существующего .tsx/.ts проходит, только если дерево разбора файла ДО и ПОСЛЕ
 * структурно одинаково, а различаются лишь значения строковых литералов, JSX-текста и
 * шаблонов без подстановок — и только в «презентационных» позициях. «До» — это текст
 * файла из базовой ветки репозитория (его берёт исполнитель у GitHub по ref=main),
 * а не ввод агента. Нет исходника, не разобрался хоть один из двух текстов, структура
 * не совпала, что-то выбросило исключение — отказ (fail-closed).
 *
 * Почему так. Три круга подряд независимые читатели находили новый приёмник в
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
 * content, srcDoc, sandbox, on…, style, key, ref, dangerouslySetInnerHTML/__html и
 * конфиг сегмента Next (dynamic, runtime, revalidate…): они не текст, а поведение.
 *
 * Новое значение литерала проходит проверки (literalValueProblem), и сырое, и после
 * снятия экранирования JS и HTML-сущностей:
 *   - нет javascript:/vbscript:/livescript:, data:/blob:/file:/about: и т. п. (с пробелами,
 *     табами, регистром, NFKC, сущностями &#106; и \u006a);
 *   - нет HTML-тегов «<x», on…=, NUL и bidi-управляющих;
 *   - значение, равное script/iframe/object/embed/base/style/link/meta (до или после),
 *     не меняется — иначе литерал мог бы стать именем тега;
 *   - в позиции href/src/action/formAction/srcSet/poster/data и полей …Href/…Url/…Src/
 *     …Link значение — пустое либо начинается с «/» (не «//», не «/\»), «#», https://,
 *     http://, mailto:, tel:; пути /api и /_next не меняются.
 *
 * Новые файлы кода (.ts/.tsx/.js/.jsx/.mjs/.cjs и любые не из списка) — отказ целиком;
 * новые .md/.txt/.css проходят прежним судьёй (judgeAgentContent); .mdx — отказ:
 * в MDX внутри текста исполняются import/export и {выражения}, надёжно проверить это
 * без компилятора MDX нельзя.
 *
 * Слой круга 4 (judgeAgentContent) остаётся второй линией: если базовый файл его
 * проходит, новый текст обязан пройти тоже. Базовый файл при этом проверяется только на
 * серверный слой (judgeEditableBase): импорт lib/auth, db-pool, payments…, process.env,
 * «use server», eval/Function — файл с такой логикой агент не правит, как и на main.
 *
 * Что режим НЕ ловит (остаточный риск): смысл текста. Фишинговая ссылка
 * https://evil.example в href, ложное обещание в заголовке, подмена телефона. Это видит
 * только человек, который мержит PR агента. Также: значение литерала, которое базовый код
 * сам превращает в действие (например, «const API = '/x'; fetch(API)» — путь /api/ и
 * /_next заблокированы, остальные собственные пути — нет).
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
    if (c.noAbsoluteUrl && /^[\s\u0000-\u0020]*(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(f)) return 'файл ходит в сеть: абсолютный адрес в значении допустим только в href/src';
  }
  if (urlClass) {
    for (const f of forms(value)) {
      const t = f.replace(/^[\u0000-\u0020]+/, '').replace(/[\t\n\r]/g, '');
      if (/&#|&[a-z]{2,10};/i.test(t)) return 'в адресе остались HTML-сущности';
      if (t !== '' && !URL_OK.test(t)) {
        return 'адрес должен быть пустым или начинаться с «/», «#», https://, http://, mailto: или tel:';
      }
      if (URL_RESERVED.test(t)) return 'адреса /api и /_next агент не задаёт';
      if (c.sameOriginOnly && t !== '' && !/^(?:\/(?![/\\])|#)/.test(t)) return 'адрес action/formAction — только «/путь» или «#» своего сайта';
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

/** Файл сам ходит в сеть, уводит пользователя или открывает окна: fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon, Worker, redirect, router.push, window.open. */
function hasNetworkSink(ts: typeof TS, sf: TS.SourceFile): boolean {
  const NAMES = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'Worker', 'SharedWorker', 'importScripts', 'redirect', 'permanentRedirect']);
  let found = false;
  const walk = (n: TS.Node, d: number): void => {
    if (found || d > MAX_DEPTH) { found = true; return; }
    if (ts.isIdentifier(n) && NAMES.has(n.text) && n.parent && (ts.isCallExpression(n.parent) || ts.isNewExpression(n.parent) || ts.isPropertyAccessExpression(n.parent))) found = true;
    else if (ts.isPropertyAccessExpression(n) && /^(?:push|replace|prefetch)$/.test(n.name.text) && ts.isIdentifier(n.expression) && /^router$/i.test(n.expression.text)) found = true;
    else if (ts.isPropertyAccessExpression(n) && n.name.text === 'open' && ts.isIdentifier(n.expression) && /^(?:window|globalThis|self)$/.test(n.expression.text)) found = true;
    else ts.forEachChild(n, (c) => walk(c, d + 1));
  };
  walk(sf, 0);
  return found;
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
    for (const c of diff.changed) {
      if (c.oldText === c.newText) continue; // перекавычивание того же значения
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
    // Вторая линия (круг 4): если базовый файл её проходит, новый обязан пройти тоже.
    if (judgeAgentContent(path, base, 'текущий файл').ok) {
      const second = judgeAgentContent(path, next, 'новое содержимое');
      if (!second.ok) return second;
    }
    return judgeLiteralOnlyEdit(path, base, next);
  } catch (err) {
    return no(`сторож упал, отказ: ${err instanceof Error ? err.message.slice(0, 100) : 'ошибка'}`);
  }
}
