/**
 * Режим «только литералы» (PR-4c, круг 10). Агент не пишет и не меняет КОД.
 *
 * Правка существующего .tsx/.ts проходит, только если дерево разбора файла ДО и ПОСЛЕ
 * структурно одинаково, файл — статичная разметка (и база, и новое содержимое), в файле
 * нет опасного стока с нелитеральным значением (круг 7), база и новое содержимое проходят
 * слой круга 4, и изменились лишь литералы в белом списке позиций круга 9. «До» — текст
 * из базовой ветки репозитория (исполнитель берёт у GitHub по ref=main), не ввод агента.
 * Нет исходника, не разобрался хоть один из двух текстов, структура не совпала, файл не
 * статичная разметка, что-то выбросило исключение — отказ (fail-closed).
 *
 * Что сравнивается. Дерево обходится парами вместе с токенами (getChildren). Лист должен
 * совпасть по виду и тексту. Исключения — StringLiteral, NoSubstitutionTemplateLiteral,
 * JsxText. Комментарии в каждом листе обязаны совпасть дословно; пробелы между токенами — нет.
 *
 * Круг 10: текст правится только в файле-СТАТИЧНОЙ РАЗМЕТКЕ (проверка на base и на new).
 * Отказ файла, если есть: директива 'use client' или 'use server'; JSX-атрибут on[A-Z]*,
 * ref, action, formAction, dangerouslySetInnerHTML, suppress*; вызов use[A-Z]* или use();
 * комментарии-директивы @jsx, @jsxFrag, @jsxRuntime, @jsxImportSource; идентификаторы или
 * свойства из блок-списка (textContent, innerHTML, props, children, fetch, document,
 * window, JSON, cloneElement, Children, createElement, router, redirect, eval, Function,
 * setTimeout, setInterval, currentTarget, target, parentElement, querySelector*, dataset,
 * getAttribute, location, globalThis, self и родственные — полный набор в коде);
 * вызов или не-теговая ссылка на локальную именованную функцию/стрелку, которая возвращает JSX.
 *
 * Предки через границу функции: для компонента, в чьём JSX правка, все места его
 * использования как JSX-тега в этом файле тоже должны проходить цепочку предков
 * (рекурсивно, с защитой от циклов). Межфайловый скан импортёров не делается: судья
 * видит только один файл, а «До» чужих файлов должно быть из main, не из рабочего
 * дерева. Поэтому править можно только неэкспортируемые компоненты этого файла и
 * default export файлов app/** page.tsx и app/** layout.tsx (их нельзя вставить в
 * чужой option как обычный импорт страницы).
 *
 * Правка недопустима, если у элемента или любого предка есть itemProp/itemScope/itemType/
 * content, hidden, aria-hidden, className с sr-only/hidden/invisible (по литералу) или
 * нелитеральный className/style.
 *
 * Белый список позиций (круг 9, сохранён): (a) JsxText; (b) {'текст'} как ребёнок JSX;
 * (c) alt у img/area; title, aria-label, aria-description у текстовых тегов; placeholder
 * у input. Родитель — встроенный строчный тег из списка. Компоненты, фрагменты, member,
 * namespace — отказ. Цепочка предков — текстовые теги или main/nav/ul/ol/table/tr/tbody/thead
 * (form нельзя). Никогда: script/style/noscript/template/textarea/title/iframe/object.
 * Корень JSX — в return или теле стрелки, не в переменной/аргументе/массиве/объекте.
 *
 * Новое значение — чистый текст: без < > { } `, без управляющих и bidi, без url(, без
 * ../ и ./, без подстроки /api, без ведущего /, без // \\ /\, без текста, целиком похожего
 * на имя хоста. Двоеточие в обычном тексте можно, если сразу после него пробел или конец
 * строки (в исходном тексте) и перед ним не опасная схема (javascript, data, vbscript,
 * http, https, file, blob и т.п. — после вырезания пробелов/управляющих и NFKC).
 * href, className, src, metadata, const — заморожены. Ссылки и классы меняет человек.
 * Словари лендингов агенту не доступны.
 *
 * Круг 9 сузил позиции до встроенных тегов, но не смотрел, куда текст уходит во время
 * выполнения (DOM, JSX как данные без .props, предки через границу функции, @jsx).
 * Круг 7 (сток с нелитералом, импорты react-dom / next/script / next/head) и слой круга 4
 * сохранены. Новые файлы кода — отказ; .md/.txt/.css — прежний судья; .mdx — отказ.
 *
 * Что режим НЕ ловит: смысл видимого текста; identity-правка файла со стоком или с
 * нарушением статичности проходит, менять в нём ничего нельзя; компонент из правимого
 * page.tsx теоретически можно импортировать в другой файл — для default export страницы
 * это нештатно, последняя преграда — человек на мерже.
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

const TS_FILE = /\.tsx?$/i;
const NON_CODE_NEW = /\.(?:md|txt|css)$/i;
const NON_CODE_EDIT = /\.(?:md|txt|css)$/i;

/** Тег, внутри которого литералы заморожены (имя без регистра, последний сегмент после точки). */
const DANGEROUS_TAG_VALUES: ReadonlySet<string> = new Set([
  'script', 'iframe', 'object', 'embed', 'base', 'style', 'link', 'meta', 'frame', 'frameset', 'applet', 'portal',
]);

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

function propertyNameText(ts: typeof TS, n: TS.PropertyName, sf: TS.SourceFile): string | null {
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n)) return n.text;
  if (ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  return null; // вычисляемый ключ
}

const ANIMATE_TAGS: ReadonlySet<string> = new Set(['animate', 'set', 'animatemotion', 'animatetransform']);
const ANIMATE_ATTRS: ReadonlySet<string> = new Set(['values', 'from', 'to', 'by', 'href', 'xlink:href', 'xlinkhref']);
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
const JSON_LD_NAME = 'jsonLdHtml';

// ── Круг 7: сток с нелитеральным значением закрывает весь файл ────────────────

const BANNED_SINK_MODULES: ReadonlySet<string> = new Set(['react-dom', 'next/script', 'next/head']);
const SINK_TAGS: ReadonlySet<string> = new Set([
  'script', 'style', 'link', 'meta', 'iframe', 'object', 'embed', 'base',
  'form', 'animate', 'set', 'animatemotion', 'animatetransform',
]);
const ANIMATE_SINK_ATTRS: ReadonlySet<string> = ANIMATE_ATTRS;
const CREATE_ELEMENT_NAMES: ReadonlySet<string> = new Set([
  'createElement', 'createFactory', 'cloneElement', 'jsx', 'jsxs', 'jsxDEV', 'jsxsDEV',
]);

function isBannedSinkModule(spec: string): boolean {
  const s = spec.replace(/\\/g, '/');
  if (BANNED_SINK_MODULES.has(s)) return true;
  return s.startsWith('react-dom/');
}

function unwrapExpr(ts: typeof TS, e: TS.Expression): TS.Expression {
  let cur: TS.Expression = e;
  for (let i = 0; i < 16; i++) {
    if (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isNonNullExpression(cur) || ts.isTypeAssertionExpression(cur)) {
      cur = cur.expression;
      continue;
    }
    break;
  }
  return cur;
}

function isDirectLiteralExpr(ts: typeof TS, e: TS.Expression | undefined): boolean {
  if (!e) return false;
  const x = unwrapExpr(ts, e);
  return ts.isStringLiteralLike(x)
    || x.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral
    || ts.isNumericLiteral(x)
    || x.kind === ts.SyntaxKind.TrueKeyword
    || x.kind === ts.SyntaxKind.FalseKeyword
    || x.kind === ts.SyntaxKind.NullKeyword;
}

function jsxAttrIsDirectLiteral(ts: typeof TS, init: TS.JsxAttribute['initializer']): boolean {
  if (!init) return false;
  if (ts.isStringLiteralLike(init)) return true;
  if (ts.isJsxExpression(init)) return isDirectLiteralExpr(ts, init.expression ?? undefined);
  return false;
}

function moduleOfImportSpecifier(ts: typeof TS, n: TS.ImportSpecifier): string | null {
  let p: TS.Node | undefined = n.parent;
  while (p && !ts.isImportDeclaration(p)) p = p.parent;
  if (!p || !ts.isImportDeclaration(p) || !ts.isStringLiteralLike(p.moduleSpecifier)) return null;
  return p.moduleSpecifier.text;
}

/** jsonLdHtml — ровно одна непереименованная импортная привязка из модуля и ни одного затенения. */
function jsonLdHtmlIsUniqueImport(ts: typeof TS, sf: TS.SourceFile): boolean {
  let imports = 0;
  let shadows = 0;
  const visit = (n: TS.Node): void => {
    if (ts.isImportSpecifier(n) && n.name.text === JSON_LD_NAME) {
      const renamed = n.propertyName !== undefined && n.propertyName.text !== JSON_LD_NAME;
      const mod = moduleOfImportSpecifier(ts, n);
      if (!renamed && mod === JSON_LD_MODULE && !n.isTypeOnly) imports += 1;
      else shadows += 1;
      ts.forEachChild(n, visit);
      return;
    }
    const isValueName = (id: TS.Identifier): void => {
      const p = id.parent;
      if (!p) return;
      if (ts.isImportSpecifier(p) && (p.name === id || p.propertyName === id)) return;
      if (ts.isImportClause(p) && p.name === id) { shadows += 1; return; }
      if (ts.isNamespaceImport(p) && p.name === id) { shadows += 1; return; }
      if ((ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)) && p.name === id) { shadows += 1; return; }
      if (ts.isVariableDeclaration(p) && p.name === id) { shadows += 1; return; }
      if (ts.isParameter(p) && p.name === id) { shadows += 1; return; }
      if (ts.isBindingElement(p) && p.name === id) { shadows += 1; return; }
      if (ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)) return;
    };
    if (ts.isIdentifier(n) && n.text === JSON_LD_NAME) isValueName(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return imports === 1 && shadows === 0;
}

function isJsonLdHtmlCallUnique(ts: typeof TS, e: TS.Expression, sf: TS.SourceFile): boolean {
  if (!jsonLdHtmlIsUniqueImport(ts, sf)) return false;
  const x = unwrapExpr(ts, e);
  if (ts.isObjectLiteralExpression(x)) {
    const html = x.properties.find((p) => ts.isPropertyAssignment(p) && propertyNameText(ts, p.name, sf)?.toLowerCase() === '__html');
    if (!html || !ts.isPropertyAssignment(html) || x.properties.some((p) => ts.isSpreadAssignment(p))) return false;
    return isJsonLdHtmlCallUnique(ts, html.initializer, sf);
  }
  if (!ts.isCallExpression(x)) return false;
  const cal = x.expression;
  return ts.isIdentifier(cal) && cal.text === JSON_LD_NAME;
}

function isSanctionedJsonLdSink(ts: typeof TS, el: TS.JsxOpeningLikeElement, sf: TS.SourceFile): boolean {
  if (!isIntrinsicTag(el.tagName, sf, 'script')) return false;
  if (staticAttrString(ts, attrOf(ts, el, sf, 'type')) !== JSON_LD_TYPE) return false;
  if (attrOf(ts, el, sf, 'src') || attrOf(ts, el, sf, 'href')) return false;
  const dsih = attrOf(ts, el, sf, 'dangerouslysetinnerhtml');
  if (!dsih || !dsih.initializer || !ts.isJsxExpression(dsih.initializer) || !dsih.initializer.expression) return false;
  return isJsonLdHtmlCallUnique(ts, dsih.initializer.expression, sf);
}

function collectValueNames(ts: typeof TS, sf: TS.SourceFile): { imports: Set<string>; components: Set<string> } {
  const imports = new Set<string>();
  const components = new Set<string>();
  const visit = (n: TS.Node): void => {
    if (ts.isImportClause(n) && n.name) imports.add(n.name.text);
    if (ts.isNamespaceImport(n)) imports.add(n.name.text);
    if (ts.isImportSpecifier(n)) imports.add(n.name.text);
    if (ts.isFunctionDeclaration(n) && n.name) components.add(n.name.text);
    if (ts.isClassDeclaration(n) && n.name) components.add(n.name.text);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const init = unwrapExpr(ts, n.initializer);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || ts.isClassExpression(init)) components.add(n.name.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { imports, components };
}

function isKnownComponentTag(ts: typeof TS, tag: TS.JsxTagNameExpression, sf: TS.SourceFile, names: { imports: Set<string>; components: Set<string> }): boolean {
  const t = tag.getText(sf);
  if (/^[a-z][A-Za-z0-9-]*$/.test(t)) return true; // интринсик, включая SVG camelCase (linearGradient, clipPath)
  if (ts.isJsxNamespacedName?.(tag) || (tag as { kind?: number }).kind === (ts.SyntaxKind as unknown as { JsxNamespacedName?: number }).JsxNamespacedName) {
    return /^[a-z]/.test(t); // svg:animate и т.п.
  }
  if (ts.isIdentifier(tag)) return names.imports.has(tag.text) || names.components.has(tag.text);
  // <Icons.Star>: только если корень — импорт (не локальная таблица T.S)
  let e: TS.Expression | TS.JsxTagNameExpression = tag;
  while (ts.isPropertyAccessExpression(e)) e = e.expression;
  if (ts.isIdentifier(e) && names.imports.has(e.text)) return true;
  return false; // T.S, T[k], тернарник, as-проп — отказ файла
}

function attrIsSinkOnTag(tag: string, attr: string): boolean {
  if (tag === 'form') return attr === 'action' || attr === 'formaction';
  if (ANIMATE_TAGS.has(tag)) return ANIMATE_SINK_ATTRS.has(attr);
  return SINK_TAGS.has(tag);
}

function objectHasVerificationOtherOrSpread(ts: typeof TS, e: TS.Expression, sf: TS.SourceFile): boolean {
  const x = unwrapExpr(ts, e);
  if (ts.isObjectLiteralExpression(x)) {
    for (const p of x.properties) {
      if (ts.isSpreadAssignment(p)) return true;
      if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) {
        const nm = ts.isShorthandPropertyAssignment(p) ? p.name.text : propertyNameText(ts, p.name, sf);
        if (nm && /^(?:verification|other)$/i.test(nm)) return true;
        if (ts.isPropertyAssignment(p) && objectHasVerificationOtherOrSpread(ts, p.initializer, sf)) return true;
      }
    }
    return false;
  }
  if (ts.isConditionalExpression(x)) {
    return objectHasVerificationOtherOrSpread(ts, x.whenTrue, sf) || objectHasVerificationOtherOrSpread(ts, x.whenFalse, sf);
  }
  if (ts.isCallExpression(x) || ts.isNewExpression(x)) {
    return (x.arguments ?? []).some((a) => objectHasVerificationOtherOrSpread(ts, a, sf));
  }
  if (ts.isArrayLiteralExpression(x)) {
    for (const el of x.elements) {
      if (ts.isOmittedExpression(el)) continue;
      if (ts.isSpreadElement(el) || objectHasVerificationOtherOrSpread(ts, el, sf)) return true;
    }
    return false;
  }
  return false;
}

function isDirectObjectLiteral(ts: typeof TS, e: TS.Expression): boolean {
  const x = unwrapExpr(ts, e);
  return ts.isObjectLiteralExpression(x) && !x.properties.some((p) => ts.isSpreadAssignment(p));
}

function returnExprs(ts: typeof TS, fn: TS.FunctionLikeDeclaration | TS.ArrowFunction | TS.FunctionExpression, acc: TS.Expression[]): void {
  const body = fn.body;
  if (!body) return;
  if (!ts.isBlock(body)) { acc.push(body); return; }
  const walk = (n: TS.Node): void => {
    if (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)) return;
    if (ts.isReturnStatement(n) && n.expression) acc.push(n.expression);
    ts.forEachChild(n, walk);
  };
  walk(body);
}

function calleeName(ts: typeof TS, e: TS.Expression): string | null {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
}

function isDocumentRoot(ts: typeof TS, e: TS.Expression, sf: TS.SourceFile): boolean {
  const t = e.getText(sf);
  return t === 'document' || /(?:^|[.])document$/.test(t);
}

/**
 * Если в файле есть опасный сток с нелитеральным значением — причина отказа всего файла, иначе null.
 */
function fileLevelSinkProblem(ts: typeof TS, sf: TS.SourceFile): string | null {
  const names = collectValueNames(ts, sf);
  let reason: string | null = null;
  const fail = (why: string): void => { if (reason === null) reason = why; };

  const checkImportSpec = (spec: TS.Expression | undefined, kind: string): void => {
    if (!spec || !ts.isStringLiteralLike(spec)) return;
    if (isBannedSinkModule(spec.text)) fail(`импорт ${kind} «${spec.text}» закрывает правку файла (react-dom / next/script / next/head)`);
  };

  const visit = (n: TS.Node, depth: number): void => {
    if (reason !== null || depth > MAX_DEPTH) return;
    if (ts.isImportDeclaration(n)) checkImportSpec(n.moduleSpecifier, 'from');
    else if (ts.isExportDeclaration(n) && n.moduleSpecifier) checkImportSpec(n.moduleSpecifier, 'export … from');
    else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) checkImportSpec(n.moduleReference.expression, 'import = require()');
    else if (ts.isCallExpression(n)) {
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword) checkImportSpec(n.arguments[0], 'import()');
      else if (ts.isIdentifier(n.expression) && n.expression.text === 'require') checkImportSpec(n.arguments[0], 'require()');

      const cn = calleeName(ts, n.expression);
      if (cn && CREATE_ELEMENT_NAMES.has(cn)) {
        const first = n.arguments[0];
        if (!first) fail(`вызов ${cn}() без тега — отказ файла`);
        else if (!isDirectLiteralExpr(ts, first)) fail(`вызов ${cn}(…) с нелитеральным тегом — отказ файла`);
        else {
          const lit = unwrapExpr(ts, first);
          const text = ts.isStringLiteralLike(lit) || ts.isNumericLiteral(lit) ? String((lit as TS.LiteralLikeNode).text) : '';
          if (SINK_TAGS.has(text.toLowerCase()) || DANGEROUS_TAG_VALUES.has(text.toLowerCase())) {
            fail(`вызов ${cn}('${text}') с тегом-стоком — отказ файла`);
          }
        }
      }

      if (cn && (cn === 'eval' || cn === 'Function' || cn === 'execScript')) {
        if (n.arguments.some((a) => !isDirectLiteralExpr(ts, a))) fail(`вызов ${cn}(…) с нелитеральным аргументом — отказ файла`);
      }
      if (cn && (cn === 'setTimeout' || cn === 'setInterval' || cn === 'setImmediate') && n.arguments[0]) {
        const first = unwrapExpr(ts, n.arguments[0]);
        if (ts.isStringLiteralLike(first) || first.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
          fail('таймер со строкой — отказ файла');
        } else if (!ts.isArrowFunction(first) && !ts.isFunctionExpression(first)) {
          fail('таймер с нелитеральным / не-функцией аргументом — отказ файла');
        }
      }

      if (ts.isPropertyAccessExpression(n.expression)) {
        const acc = n.expression;
        if (acc.name.text === 'open' && isWindowLike(ts, acc.expression, sf)) {
          if (n.arguments[0] && !isDirectLiteralExpr(ts, n.arguments[0])) fail('window.open(…) с нелитеральным адресом — отказ файла');
        }
        if (isLocationObject(ts, acc.expression, sf) && /^(?:assign|replace)$/.test(acc.name.text)) {
          if (n.arguments[0] && !isDirectLiteralExpr(ts, n.arguments[0])) fail(`location.${acc.name.text}(…) с нелитеральным адресом — отказ файла`);
        }
        if (isDocumentRoot(ts, acc.expression, sf)) {
          if (n.arguments.some((a) => !isDirectLiteralExpr(ts, a))) fail(`document.${acc.name.text}(…) с нелитеральным аргументом — отказ файла`);
        }
      }
    } else if (ts.isNewExpression(n)) {
      const cn = calleeName(ts, n.expression);
      if (cn === 'Function' && (n.arguments ?? []).some((a) => !isDirectLiteralExpr(ts, a))) fail('new Function(…) с нелитеральным аргументом — отказ файла');
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'href' && isLocationObject(ts, n.left.expression, sf) && !isDirectLiteralExpr(ts, n.right)) {
        fail('присваивание location.href не литералом — отказ файла');
      }
      if (ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'location' && !isDirectLiteralExpr(ts, n.right)) {
        fail('присваивание location не литералом — отказ файла');
      }
      if (ts.isIdentifier(n.left) && n.left.text === 'location' && !isDirectLiteralExpr(ts, n.right)) {
        fail('присваивание location не литералом — отказ файла');
      }
      if (ts.isPropertyAccessExpression(n.left) && isDocumentRoot(ts, n.left.expression, sf) && !isDirectLiteralExpr(ts, n.right)) {
        fail(`присваивание document.${n.left.name.text} не литералом — отказ файла`);
      }
    }

    const op = openingOf(ts, n);
    if (op) {
      if (!isKnownComponentTag(ts, op.tagName, sf, names)) {
        fail(`динамический тег <${op.tagName.getText(sf)}> — отказ файла (не импорт и не компонент этого файла)`);
      }
      const tagText = op.tagName.getText(sf);
      // Только интринсик-теги (div, link, script…). Компонент Link из next/link — не <link>.
      const intrinsic = /^[a-z][A-Za-z0-9-]*$/.test(tagText) || (/^[a-z][A-Za-z0-9-]*[.:]/.test(tagText) && /^[a-z]/.test((tagText.split(/[.:]/).pop() ?? tagText)));
      const last = intrinsic ? (tagText.split(/[.:]/).pop() ?? tagText).toLowerCase() : '';
      const sanctioned = isSanctionedJsonLdSink(ts, op, sf);
      const wholeTagIsSink = SINK_TAGS.has(last) && last !== 'form' && last !== 'animate' && last !== 'set' && last !== 'animatemotion' && last !== 'animatetransform';
      if (wholeTagIsSink || last === 'form' || ANIMATE_TAGS.has(last) || hasDsih(ts, op, sf)) {
        for (const p of op.attributes.properties) {
          if (ts.isJsxSpreadAttribute(p)) {
            if (sanctioned) { fail('spread атрибутов на <script type="application/ld+json"> — отказ файла'); continue; }
            if (wholeTagIsSink || (last === 'form') || ANIMATE_TAGS.has(last) || hasDsih(ts, op, sf)) {
              fail(`spread атрибутов на <${tagText}> — отказ файла`);
              continue;
            }
          }
          if (!ts.isJsxAttribute(p)) continue;
          const an = attrName(ts, p, sf).toLowerCase();
          const thisIsSink = attrIsSinkOnTag(last, an) || an === 'dangerouslysetinnerhtml' || (wholeTagIsSink && an !== 'type' /* type тоже сток для script */);
          const typeOnScript = last === 'script' && an === 'type';
          if (!thisIsSink && !typeOnScript && !(wholeTagIsSink)) continue;
          if (wholeTagIsSink || thisIsSink || typeOnScript) {
            if (sanctioned && (an === 'dangerouslysetinnerhtml' || an === 'type')) continue; // type литерал уже проверен, dsih — jsonLdHtml
            if (!p.initializer) continue;
            if (!jsxAttrIsDirectLiteral(ts, p.initializer)) {
              fail(`в <${tagText}> атрибут «${an}» не прямой литерал — отказ файла`);
            }
          }
        }
        if ((wholeTagIsSink || last === 'style' || last === 'script') && ts.isJsxElement(n) && !sanctioned) {
          for (const ch of n.children) {
            if (ts.isJsxText(ch)) continue;
            if (ts.isJsxExpression(ch)) {
              if (!ch.expression) continue;
              if (!isDirectLiteralExpr(ts, ch.expression)) fail(`содержимое <${tagText}> не прямой литерал — отказ файла`);
              continue;
            }
            fail(`содержимое <${tagText}> не прямой литерал — отказ файла`);
          }
        }
      }
    }

    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'metadata' && n.initializer) {
      const init = n.initializer;
      if (!isDirectObjectLiteral(ts, init) && objectHasVerificationOtherOrSpread(ts, init, sf)) {
        fail('metadata собрана не прямым объектным литералом и содержит verification/other или spread — отказ файла');
      }
      if (ts.isObjectLiteralExpression(unwrapExpr(ts, init)) && unwrapExpr(ts, init) && ts.isObjectLiteralExpression(unwrapExpr(ts, init)) && (unwrapExpr(ts, init) as TS.ObjectLiteralExpression).properties.some((p) => ts.isSpreadAssignment(p))) {
        fail('metadata содержит spread — отказ файла');
      }
    }
    if ((ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n)) && (
      (ts.isFunctionDeclaration(n) && n.name?.text === 'generateMetadata')
      || (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'generateMetadata')
    )) {
      const fn: TS.FunctionLikeDeclaration | TS.ArrowFunction | TS.FunctionExpression | undefined = ts.isFunctionDeclaration(n)
        ? n
        : (n.initializer && (ts.isArrowFunction(unwrapExpr(ts, n.initializer)) || ts.isFunctionExpression(unwrapExpr(ts, n.initializer))) ? unwrapExpr(ts, n.initializer) as TS.ArrowFunction | TS.FunctionExpression : undefined);
      if (fn) {
        const rets: TS.Expression[] = [];
        returnExprs(ts, fn, rets);
        for (const r of rets) {
          if (!isDirectObjectLiteral(ts, r) && objectHasVerificationOtherOrSpread(ts, r, sf)) {
            fail('generateMetadata возвращает не прямой объектный литерал с verification/other или spread — отказ файла');
          }
          const u = unwrapExpr(ts, r);
          if (ts.isObjectLiteralExpression(u) && u.properties.some((p) => ts.isSpreadAssignment(p))) {
            fail('generateMetadata возвращает объект со spread — отказ файла');
          }
        }
      }
    }

    ts.forEachChild(n, (c) => visit(c, depth + 1));
  };
  visit(sf, 0);
  return reason;
}


// ── Круг 9–10: белый список позиций + статичная разметка ──────────────────────

/**
 * Круг 9: белый список позиций. Круг 10: файл должен быть статичной разметкой.
 * Словари лендингов (lib/landings/texts-batch*.ts) агенту не доступны.
 */
const TEXT_TAGS: ReadonlySet<string> = new Set([
  'p', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'a', 'strong', 'em', 'b', 'i', 'small',
  'div', 'section', 'article', 'header', 'footer', 'td', 'th', 'dt', 'dd', 'label', 'button',
  'figcaption', 'blockquote', 'summary', 'caption', 'legend',
]);
/** Предки до корня JSX: текстовые теги плюс эти контейнеры. form — нельзя. */
const ANCESTOR_TAGS: ReadonlySet<string> = new Set([
  ...TEXT_TAGS, 'main', 'nav', 'ul', 'ol', 'table', 'tr', 'tbody', 'thead',
]);
const NEVER_TEXT_TAGS: ReadonlySet<string> = new Set([
  'script', 'style', 'noscript', 'template', 'textarea', 'title', 'iframe', 'object',
]);
const INERT_ATTRS: ReadonlySet<string> = new Set([
  'alt', 'title', 'aria-label', 'aria-description', 'placeholder',
]);
const INTRINSIC_IDENT = /^[a-z][a-z0-9-]*$/;
const MAX_WHITELIST_TEXT_CHARS = 2000;
const FOLD_STRIP = /[\u0000-\u0020\u007f-\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff]/g;

function isIntrinsicIdent(ts: typeof TS, tag: TS.JsxTagNameExpression): tag is TS.Identifier {
  return ts.isIdentifier(tag) && INTRINSIC_IDENT.test(tag.text);
}

function jsxOpening(ts: typeof TS, n: TS.JsxElement | TS.JsxSelfClosingElement): TS.JsxOpeningLikeElement {
  return ts.isJsxElement(n) ? n.openingElement : n;
}

function jsxTreeRoot(ts: typeof TS, node: TS.Node): TS.JsxElement | TS.JsxFragment | TS.JsxSelfClosingElement | null {
  let root: TS.JsxElement | TS.JsxFragment | TS.JsxSelfClosingElement | null = null;
  for (let p: TS.Node | undefined = node; p; p = p.parent) {
    if (ts.isJsxElement(p) || ts.isJsxFragment(p) || ts.isJsxSelfClosingElement(p)) root = p;
  }
  return root;
}

/** Снимает скобки, as/satisfies, тернарник и &&/||/?? — позиция использования корня JSX. */
function unwrapJsxUse(ts: typeof TS, node: TS.Node): TS.Node {
  let cur: TS.Node = node;
  for (let i = 0; i < 32; i++) {
    const p: TS.Node | undefined = cur.parent;
    if (!p) return cur;
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)
      || ts.isNonNullExpression(p) || ts.isTypeAssertionExpression(p)) {
      if ((p as { expression?: TS.Node }).expression !== cur) return cur;
      cur = p;
      continue;
    }
    if (ts.isConditionalExpression(p) && (p.whenTrue === cur || p.whenFalse === cur)) {
      cur = p;
      continue;
    }
    if (ts.isBinaryExpression(p)) {
      const op = p.operatorToken.kind;
      if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
        cur = p;
        continue;
      }
      if (op === ts.SyntaxKind.AmpersandAmpersandToken && p.right === cur) {
        cur = p;
        continue;
      }
    }
    return cur;
  }
  return cur;
}

function jsxRootUseProblem(ts: typeof TS, root: TS.Node): string | null {
  const used = unwrapJsxUse(ts, root);
  const p = used.parent;
  if (!p) return 'корень JSX-выражения не в return-позиции — отказ';
  if (ts.isVariableDeclaration(p) && p.initializer === used) return 'JSX присвоен переменной — отказ';
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    return 'JSX присвоен переменной — отказ';
  }
  if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
    const args = p.arguments;
    if (args && args.some((a) => a === used)) return 'JSX передан аргументом — отказ';
  }
  if (ts.isTaggedTemplateExpression(p)) return 'JSX передан аргументом — отказ';
  if (ts.isArrayLiteralExpression(p)) return 'JSX лежит в массиве — отказ';
  if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isJsxAttribute(p)
    || ts.isSpreadAssignment(p)) {
    return 'JSX лежит в объекте или свойстве — отказ';
  }
  if (ts.isReturnStatement(p) && p.expression === used) return null;
  if (ts.isArrowFunction(p) && p.body === used) return null;
  return 'корень JSX-выражения не в return-позиции функции и не тело стрелки — отказ';
}

/**
 * Цепочка JSX-предков: только встроенные строчные теги.
 * forText: непосредственный родитель обязан быть из TEXT_TAGS (кроме пробельного JsxText).
 * Хост атрибута (hostTag) сам может быть img/input — ANCESTOR_TAGS применяется к предкам выше него.
 */
function jsxAncestorChainProblem(
  ts: typeof TS, node: TS.Node, sf: TS.SourceFile,
  opts: { forText: boolean; whitespaceOnly: boolean; hostTag?: string },
): string | null {
  let first = true;
  for (let p: TS.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isJsxFragment(p)) return 'текст внутри фрагмента не меняется';
    if (!ts.isJsxElement(p) && !ts.isJsxSelfClosingElement(p)) continue;
    const op = jsxOpening(ts, p);
    const tagNode = op.tagName;
    const shown = tagNode.getText(sf);
    if (ts.isJsxNamespacedName(tagNode) || ts.isPropertyAccessExpression(tagNode)) {
      return `имя тега <${shown}> — member или namespace, отказ`;
    }
    if (!isIntrinsicIdent(ts, tagNode)) {
      return `текст внутри <${shown}>: не встроенный строчный тег — отказ`;
    }
    const name = tagNode.text;
    if (NEVER_TEXT_TAGS.has(name)) return `текст внутри <${name}> не меняется`;
    const isHost = first;
    first = false;
    if (isHost && opts.forText && !opts.whitespaceOnly && !TEXT_TAGS.has(name)) {
      return `текст внутри <${name}> не в белом списке текстовых тегов`;
    }
    if (isHost && opts.hostTag && name !== opts.hostTag) {
      return `атрибут не на ожидаемом теге <${opts.hostTag}>`;
    }
    if (isHost && opts.hostTag) continue; // хост атрибута проверен отдельно; предки — ниже
    if (!isHost || opts.whitespaceOnly || !opts.forText) {
      if (!ANCESTOR_TAGS.has(name) && !(isHost && opts.forText && TEXT_TAGS.has(name))) {
        // хост текстового тега уже проверен; для пробелов и предков нужен ANCESTOR_TAGS
        if (!ANCESTOR_TAGS.has(name)) return `среди JSX-предков есть <${name}>, не из списка контейнеров — отказ`;
      }
    }
    if (!isHost && !ANCESTOR_TAGS.has(name)) {
      return `среди JSX-предков есть <${name}>, не из списка контейнеров — отказ`;
    }
  }
  const root = jsxTreeRoot(ts, node);
  if (!root) return 'нет корня JSX-выражения — отказ';
  return jsxRootUseProblem(ts, root);
}

function jsxParentOf(ts: typeof TS, node: TS.Node): TS.JsxElement | TS.JsxFragment | TS.JsxSelfClosingElement | null {
  for (let p: TS.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isJsxElement(p) || ts.isJsxFragment(p) || ts.isJsxSelfClosingElement(p)) return p;
  }
  return null;
}

function isDirectStringInJsxChild(ts: typeof TS, node: TS.Node): boolean {
  if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return false;
  let e: TS.Node = node;
  for (let i = 0; i < 8; i++) {
    const p = e.parent;
    if (!p) return false;
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)
      || ts.isNonNullExpression(p) || ts.isTypeAssertionExpression(p)) {
      if ((p as { expression?: TS.Node }).expression !== e) return false;
      e = p;
      continue;
    }
    if (ts.isJsxExpression(p) && p.expression === e) {
      const gp = p.parent;
      return !!(gp && (ts.isJsxElement(gp) || ts.isJsxFragment(gp)));
    }
    return false;
  }
  return false;
}

function jsxAttrOfDirectString(ts: typeof TS, node: TS.Node): TS.JsxAttribute | null {
  if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return null;
  const p = node.parent;
  if (!p) return null;
  if (ts.isJsxAttribute(p) && p.initializer === node) return p;
  if (ts.isJsxExpression(p) && p.expression === node && p.parent && ts.isJsxAttribute(p.parent)
    && p.parent.initializer === p) return p.parent;
  return null;
}

function hostOpeningOfAttr(ts: typeof TS, attr: TS.JsxAttribute): TS.JsxOpeningLikeElement | null {
  const host = attr.parent?.parent;
  if (host && (ts.isJsxOpeningElement(host) || ts.isJsxSelfClosingElement(host))) return host;
  return null;
}

function inertAttrProblem(ts: typeof TS, attr: TS.JsxAttribute, sf: TS.SourceFile): string | null {
  const name = attrName(ts, attr, sf).toLowerCase();
  if (!INERT_ATTRS.has(name)) {
    return `атрибут «${name}» не в белом списке (менять можно только alt, title, aria-label, aria-description, placeholder)`;
  }
  const props = attr.parent?.properties;
  if (!props) return 'не удалось проверить атрибуты';
  let seen = 0;
  let idx = -1;
  for (let i = 0; i < props.length; i++) {
    const pr = props[i];
    if (pr === attr) idx = i;
    if (ts.isJsxAttribute(pr) && attrName(ts, pr, sf).toLowerCase() === name) seen += 1;
  }
  if (seen > 1) return `дубликат атрибута «${name}» — отказ`;
  if (idx < 0) return 'не удалось найти атрибут среди свойств элемента';
  for (let i = idx + 1; i < props.length; i++) {
    if (ts.isJsxSpreadAttribute(props[i])) return `после «${name}» есть spread атрибутов — отказ`;
  }
  const host = hostOpeningOfAttr(ts, attr);
  if (!host) return 'не удалось определить элемент атрибута';
  const tagNode = host.tagName;
  const shown = tagNode.getText(sf);
  if (ts.isJsxNamespacedName(tagNode) || ts.isPropertyAccessExpression(tagNode) || !isIntrinsicIdent(ts, tagNode)) {
    return `атрибут «${name}» на <${shown}>: нужен встроенный строчный тег, не компонент`;
  }
  const tag = tagNode.text;
  if (NEVER_TEXT_TAGS.has(tag)) return `атрибуты у <${tag}> не меняются`;
  if (name === 'alt' && tag !== 'img' && tag !== 'area') return 'alt можно менять только у <img> и <area>';
  if ((name === 'title' || name === 'aria-label' || name === 'aria-description') && !TEXT_TAGS.has(tag)) {
    return `«${name}» можно менять только у встроенных текстовых тегов, не у <${tag}>`;
  }
  if (name === 'placeholder' && tag !== 'input') return 'placeholder можно менять только у <input>';
  return jsxAncestorChainProblem(ts, attr, sf, { forText: false, whitespaceOnly: false, hostTag: tag });
}

function controlOrBidiProblem(s: string): string | null {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(s)) return 'в тексте есть управляющий символ';
  if (/[\u202A-\u202E\u2066-\u2069\u200B-\u200F\u061C\uFEFF]/.test(s)) return 'в тексте есть bidi- или невидимый символ';
  return null;
}

function textVariants(s: string): string[] {
  const folded = s.normalize('NFKC');
  return [s, folded, decodeHtmlEntities(s), decodeHtmlEntities(folded)];
}

function foldedPlain(s: string): string {
  return s.normalize('NFKC').replace(FOLD_STRIP, '').toLowerCase();
}

function looksLikeHostname(s: string): boolean {
  const t = s.trim();
  if (!HOSTNAME_LIKE.test(t)) return false;
  return HOSTNAME_TLD.test(t);
}

function colonProblem(original: string): string | null {
  const folded = foldedPlain(original);
  if (DANGEROUS_SCHEMES.test(folded)) return 'в тексте есть опасная схема (javascript:, data:, http:, https: …)';
  const re = /[a-z][a-z0-9+.-]*:/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(original))) {
    const after = original[m.index + m[0].length];
    if (after !== undefined && after !== ' ' && after !== '\t' && after !== '\n' && after !== '\r') {
      return 'в тексте есть схема без пробела после двоеточия';
    }
  }
  return null;
}

function pureTextProblem(s: string): string | null {
  if (s.length > MAX_WHITELIST_TEXT_CHARS) return `текст длиннее ${MAX_WHITELIST_TEXT_CHARS} символов`;
  for (const v of textVariants(s)) {
    if (/[<>{}`]/.test(v)) return 'в тексте есть <, >, {, } или `';
    const cb = controlOrBidiProblem(v);
    if (cb) return cb;
    if (/\burl\s*\(/i.test(v)) return 'в тексте есть url(';
    if (v.includes('../') || v.includes('./')) return 'в тексте есть путь ../ или ./';
    if (/\/api/i.test(v) || /\/api/i.test(foldedPlain(v))) return 'в тексте есть /api';
    const n = foldedPlain(v);
    if (n.includes('//') || n.includes('\\\\') || n.includes('/\\')) return 'в тексте есть //, \\\\ или /\\';
    if (n.startsWith('/')) return 'в тексте есть ведущий / (путь или адрес)';
    if (looksLikeHostname(v) || looksLikeHostname(n)) return 'текст целиком похож на имя хоста';
    const col = colonProblem(v);
    if (col) return col;
  }
  return null;
}

function isWhitespaceOnlyJsxText(ts: typeof TS, node: TS.Node, text: string): boolean {
  return ts.isJsxText(node) && /^[\s\u00a0]*$/.test(text);
}


const BANNED_FILE_NAMES: ReadonlySet<string> = new Set([
  'textContent', 'innerText', 'innerHTML', 'outerHTML', 'outerText',
  'currentTarget', 'target', 'parentElement', 'parentNode', 'children', 'props',
  'dataset', 'getAttribute', 'getAttributeNS', 'setAttribute', 'setAttributeNS',
  'removeAttribute', 'hasAttribute',
  'querySelector', 'querySelectorAll',
  'getElementById', 'getElementsByTagName', 'getElementsByClassName', 'getElementsByName', 'getElementsByTagNameNS',
  'document', 'window', 'globalThis', 'self', 'location', 'history', 'navigator',
  'JSON', 'cloneElement', 'Children', 'createElement', 'createFactory', 'createPortal',
  'hydrate', 'hydrateRoot', 'flushSync', 'isValidElement',
  'fetch', 'XMLHttpRequest', 'EventSource', 'WebSocket', 'sendBeacon', 'Request', 'Response',
  'router', 'useRouter', 'redirect', 'permanentRedirect', 'notFound',
  'revalidatePath', 'revalidateTag',
  'eval', 'Function', 'execScript', 'setTimeout', 'setInterval', 'setImmediate',
  'Image', 'Worker', 'SharedWorker', 'ServiceWorker', 'importScripts',
  'insertAdjacentHTML', 'write', 'writeln', 'execCommand',
  'classList', 'postMessage', 'localStorage', 'sessionStorage', 'cookie',
  'MutationObserver', 'DOMParser', 'FormData',
  'preinit', 'preinitModule', 'preload', 'preloadModule', 'preconnect', 'prefetchDNS',
  'jsx', 'jsxs', 'jsxDEV', 'jsxsDEV',
  'structuredClone', 'showModal', 'requestSubmit',
]);
const BANNED_ATTRS: ReadonlySet<string> = new Set([
  'ref', 'action', 'formaction', 'dangerouslysetinnerhtml',
]);
const VISIBILITY_ATTRS: ReadonlySet<string> = new Set([
  'itemprop', 'itemscope', 'itemtype', 'content', 'hidden', 'aria-hidden',
]);
const DANGEROUS_SCHEMES = /(?:javascript|vbscript|livescript|data|http|https|file|blob|about|mailto|tel|ftp):/i;
const HOSTNAME_LIKE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\.?$/i;
const HOSTNAME_TLD = /\.([a-z]{2,24})$/i;
const JSX_PRAGMA = /@(?:jsx|jsxFrag|jsxRuntime|jsxImportSource)\b/;
const HIDE_CLASS = /(?:^|\s|:)!*(?:sr-only|hidden|invisible)(?=\s|$)/;

function isPageOrLayoutPath(path: string): boolean {
  const p = path.replace(/\\/g, '/');
  return /(^|\/)app\/(?:.*\/)?(?:page|layout)\.tsx$/.test(p);
}

function hasModifier(n: TS.Node, kind: TS.SyntaxKind): boolean {
  const mods = (n as TS.HasModifiers).modifiers;
  return !!mods?.some((m) => m.kind === kind);
}

function inTypePosition(ts: typeof TS, n: TS.Node): boolean {
  for (let p: TS.Node | undefined = n; p; p = p.parent) {
    if (ts.isTypeNode(p) || ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)
      || ts.isTypeParameterDeclaration(p) || ts.isIndexSignatureDeclaration(p)) {
      return true;
    }
    if (ts.isImportClause(p) && p.isTypeOnly) return true;
    if (ts.isImportSpecifier(p) && (p.isTypeOnly || (p.parent?.parent && ts.isImportClause(p.parent.parent) && p.parent.parent.isTypeOnly))) {
      return true;
    }
    if (ts.isImportDeclaration(p) || ts.isSourceFile(p) || ts.isFunctionDeclaration(p)
      || ts.isFunctionExpression(p) || ts.isArrowFunction(p) || ts.isBlock(p)
      || ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isExpressionStatement(p)) {
      return false;
    }
  }
  return false;
}

function isDirectiveString(ts: typeof TS, sf: TS.SourceFile): string | null {
  for (const st of sf.statements) {
    if (!ts.isExpressionStatement(st)) continue;
    const e = st.expression;
    if ((ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e))
      && (e.text === 'use client' || e.text === 'use server')) {
      return `директива '${e.text}' — файл не статичная разметка, отказ`;
    }
  }
  return null;
}

function isDirectClassOrStyleLiteral(ts: typeof TS, attr: TS.JsxAttribute): boolean | null {
  const init = attr.initializer;
  if (!init) return true; // boolean attr, не className
  if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) return true;
  if (ts.isJsxExpression(init) && init.expression
    && (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression))) {
    return true;
  }
  return false;
}

function staticAttrText(ts: typeof TS, attr: TS.JsxAttribute): string | null {
  const init = attr.initializer;
  if (!init) return '';
  if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) return init.text;
  if (ts.isJsxExpression(init) && init.expression
    && (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression))) {
    return init.expression.text;
  }
  return null;
}

function visibilityProblem(ts: typeof TS, node: TS.Node, sf: TS.SourceFile): string | null {
  for (let p: TS.Node | undefined = node; p; p = p.parent) {
    const op = openingOf(ts, p) ?? (ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p) ? p : null);
    if (!op) continue;
    for (const prop of op.attributes.properties) {
      if (!ts.isJsxAttribute(prop)) continue;
      const raw = attrName(ts, prop, sf);
      const name = raw.toLowerCase();
      if (VISIBILITY_ATTRS.has(name)) {
        return `у элемента или предка есть атрибут «${raw}» — отказ`;
      }
      if (name === 'classname') {
        const lit = isDirectClassOrStyleLiteral(ts, prop);
        if (!lit) return 'нелитеральный className — не знаем, виден ли текст, отказ';
        const val = staticAttrText(ts, prop) ?? '';
        if (HIDE_CLASS.test(val)) return 'className скрывает текст (sr-only/hidden/invisible) — отказ';
      }
      if (name === 'style') {
        if (!isDirectClassOrStyleLiteral(ts, prop)) return 'нелитеральный style — не знаем, виден ли текст, отказ';
      }
    }
  }
  return null;
}

function enclosingFunction(ts: typeof TS, node: TS.Node): TS.FunctionLikeDeclaration | null {
  for (let p: TS.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isArrowFunction(p)
      || ts.isMethodDeclaration(p) || ts.isConstructorDeclaration(p)
      || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) {
      return p;
    }
  }
  return null;
}

function fnBoundName(ts: typeof TS, fn: TS.FunctionLikeDeclaration): string | null {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const p = fn.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  return null;
}

function collectExportNames(ts: typeof TS, sf: TS.SourceFile): { all: Set<string>; defaults: Set<string> } {
  const all = new Set<string>();
  const defaults = new Set<string>();
  const markDefaultExpr = (e: TS.Expression): void => {
    const u = unwrapExpr(ts, e);
    if (ts.isIdentifier(u)) {
      all.add(u.text);
      defaults.add(u.text);
    }
  };
  for (const st of sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
      all.add(st.name.text);
      if (hasModifier(st, ts.SyntaxKind.DefaultKeyword)) defaults.add(st.name.text);
    }
    if (ts.isVariableStatement(st) && hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) all.add(d.name.text);
      }
    }
    if (ts.isExportAssignment(st) && !st.isExportEquals) markDefaultExpr(st.expression);
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) all.add(el.name.text);
    }
  }
  return { all, defaults };
}

function enclosingClassName(ts: typeof TS, fn: TS.FunctionLikeDeclaration): string | null {
  const p = fn.parent;
  if (p && (ts.isClassDeclaration(p) || ts.isClassExpression(p)) && p.name) return p.name.text;
  return null;
}

function isFnDefaultExport(ts: typeof TS, fn: TS.FunctionLikeDeclaration, exports: { all: Set<string>; defaults: Set<string> }): boolean {
  if (ts.isFunctionDeclaration(fn) && hasModifier(fn, ts.SyntaxKind.DefaultKeyword)) return true;
  if ((ts.isFunctionExpression(fn) || ts.isArrowFunction(fn)) && fn.parent && ts.isExportAssignment(fn.parent)) return true;
  const name = fnBoundName(ts, fn);
  if (name && exports.defaults.has(name)) return true;
  const cls = enclosingClassName(ts, fn);
  if (cls && exports.defaults.has(cls)) return true;
  return false;
}

function isFnExported(ts: typeof TS, fn: TS.FunctionLikeDeclaration, exports: { all: Set<string>; defaults: Set<string> }): boolean {
  if (ts.isFunctionDeclaration(fn) && (hasModifier(fn, ts.SyntaxKind.ExportKeyword) || hasModifier(fn, ts.SyntaxKind.DefaultKeyword))) {
    return true;
  }
  const name = fnBoundName(ts, fn);
  if (name && exports.all.has(name)) return true;
  const cls = enclosingClassName(ts, fn);
  if (cls && exports.all.has(cls)) return true;
  if ((ts.isFunctionExpression(fn) || ts.isArrowFunction(fn)) && fn.parent && ts.isExportAssignment(fn.parent)) return true;
  return false;
}

function exprContainsJsx(ts: typeof TS, n: TS.Node): boolean {
  let found = false;
  const visit = (x: TS.Node): void => {
    if (found) return;
    if (ts.isJsxElement(x) || ts.isJsxFragment(x) || ts.isJsxSelfClosingElement(x)) {
      found = true;
      return;
    }
    ts.forEachChild(x, visit);
  };
  visit(n);
  return found;
}

function functionReturnsJsx(ts: typeof TS, fn: TS.FunctionLikeDeclaration): boolean {
  const acc: TS.Expression[] = [];
  returnExprs(ts, fn, acc);
  return acc.some((e) => exprContainsJsx(ts, e));
}

function isJsxTagIdentifier(ts: typeof TS, id: TS.Identifier): boolean {
  const p = id.parent;
  if (!p) return false;
  if (ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p) || ts.isJsxClosingElement(p)) {
    return p.tagName === id;
  }
  return false;
}

function isExportReference(ts: typeof TS, id: TS.Identifier): boolean {
  const p = id.parent;
  if (!p) return false;
  if (ts.isExportAssignment(p) && p.expression === id) return true;
  if (ts.isExportSpecifier(p)) return true;
  return false;
}

function isDeclName(ts: typeof TS, id: TS.Identifier): boolean {
  const p = id.parent;
  if (!p) return false;
  if ((ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)
    || ts.isMethodDeclaration(p)) && p.name === id) return true;
  if (ts.isVariableDeclaration(p) && p.name === id) return true;
  return false;
}

function namedJsxFnProblem(ts: typeof TS, sf: TS.SourceFile): string | null {
  const named = new Map<string, TS.FunctionLikeDeclaration>();
  const visitFn = (n: TS.Node): void => {
    if (ts.isFunctionDeclaration(n) && n.name && functionReturnsJsx(ts, n)) named.set(n.name.text, n);
    if ((ts.isFunctionExpression(n) || ts.isArrowFunction(n)) && functionReturnsJsx(ts, n)) {
      const p = n.parent;
      if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) named.set(p.name.text, n);
    }
    ts.forEachChild(n, visitFn);
  };
  visitFn(sf);
  if (named.size === 0) return null;
  let reason: string | null = null;
  const visit = (n: TS.Node): void => {
    if (reason) return;
    if (ts.isIdentifier(n) && named.has(n.text) && !inTypePosition(ts, n) && !isDeclName(ts, n)
      && !isJsxTagIdentifier(ts, n) && !isExportReference(ts, n)) {
      reason = `ссылка на функцию «${n.text}», возвращающую JSX, не как на тег — файл не статичная разметка, отказ`;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return reason;
}

function jsxUsagesOf(ts: typeof TS, sf: TS.SourceFile, name: string): Array<TS.JsxOpeningLikeElement> {
  const out: TS.JsxOpeningLikeElement[] = [];
  const visit = (n: TS.Node): void => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      if (ts.isIdentifier(n.tagName) && n.tagName.text === name) out.push(n);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function componentUseChainProblem(
  ts: typeof TS, fn: TS.FunctionLikeDeclaration, sf: TS.SourceFile, path: string,
  exports: { all: Set<string>; defaults: Set<string> },
  seen: Set<TS.FunctionLikeDeclaration>,
): string | null {
  if (seen.has(fn)) return null;
  seen.add(fn);
  if (isFnExported(ts, fn, exports) && !(isFnDefaultExport(ts, fn, exports) && isPageOrLayoutPath(path))) {
    const name = fnBoundName(ts, fn) ?? enclosingClassName(ts, fn) ?? 'компонент';
    return `правка в экспортируемом «${name}»: только default export app/** page.tsx или layout.tsx, иначе отказ (нет скана импортёров)`;
  }
  const name = fnBoundName(ts, fn) ?? enclosingClassName(ts, fn);
  if (!name) return null;
  for (const use of jsxUsagesOf(ts, sf, name)) {
    const chain = jsxAncestorChainProblem(ts, use, sf, { forText: false, whitespaceOnly: false });
    if (chain) return `использование <${name}>: ${chain}`;
    const vis = visibilityProblem(ts, use, sf);
    if (vis) return `использование <${name}>: ${vis}`;
    const outer = enclosingFunction(ts, use);
    if (outer && outer !== fn) {
      const rec = componentUseChainProblem(ts, outer, sf, path, exports, seen);
      if (rec) return rec;
    }
  }
  return null;
}

function enclosingFunctions(ts: typeof TS, node: TS.Node): TS.FunctionLikeDeclaration[] {
  const out: TS.FunctionLikeDeclaration[] = [];
  for (let p: TS.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isArrowFunction(p)
      || ts.isMethodDeclaration(p) || ts.isConstructorDeclaration(p)
      || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) {
      out.push(p);
    }
  }
  return out;
}

function editContextProblem(ts: typeof TS, node: TS.Node, sf: TS.SourceFile, path: string): string | null {
  const vis = visibilityProblem(ts, node, sf);
  if (vis) return vis;
  const fns = enclosingFunctions(ts, node);
  if (fns.length === 0) return 'правка вне функции-компонента — отказ';
  const exports = collectExportNames(ts, sf);
  for (const fn of fns) {
    if (isFnExported(ts, fn, exports) && !(isFnDefaultExport(ts, fn, exports) && isPageOrLayoutPath(path))) {
      const name = fnBoundName(ts, fn) ?? enclosingClassName(ts, fn) ?? 'компонент';
      return `правка в экспортируемом «${name}»: только default export app/** page.tsx или layout.tsx, иначе отказ (нет скана импортёров)`;
    }
  }
  const start = fns.find((fn) => fnBoundName(ts, fn) || enclosingClassName(ts, fn)) ?? fns[0];
  return componentUseChainProblem(ts, start, sf, path, exports, new Set());
}

function staticMarkupProblem(ts: typeof TS, sf: TS.SourceFile, text: string): string | null {
  if (JSX_PRAGMA.test(text)) return 'в файле есть директива @jsx / @jsxFrag / @jsxRuntime / @jsxImportSource — отказ файла';
  const dir = isDirectiveString(ts, sf);
  if (dir) return dir;
  let reason: string | null = null;
  const visit = (n: TS.Node): void => {
    if (reason) return;
    if (ts.isJsxAttribute(n)) {
      const raw = attrName(ts, n, sf);
      const name = raw.toLowerCase();
      if (/^on[A-Z]/.test(raw) || BANNED_ATTRS.has(name) || name.startsWith('suppress')) {
        reason = `атрибут «${raw}» — файл не статичная разметка, отказ`;
        return;
      }
    }
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const cal = n.expression;
      let callName: string | null = null;
      if (ts.isIdentifier(cal)) callName = cal.text;
      else if (ts.isPropertyAccessExpression(cal)) callName = cal.name.text;
      if (callName && (/^use[A-Z]/.test(callName) || callName === 'use')) {
        reason = `вызов ${callName}(…) — файл не статичная разметка, отказ`;
        return;
      }
    }
    if (ts.isIdentifier(n) && BANNED_FILE_NAMES.has(n.text) && !inTypePosition(ts, n)) {
      reason = `в файле есть «${n.text}» — файл не статичная разметка, отказ`;
      return;
    }
    if (ts.isPropertyAccessExpression(n) && !ts.isPrivateIdentifier(n.name) && BANNED_FILE_NAMES.has(n.name.text)
      && !inTypePosition(ts, n)) {
      reason = `в файле есть доступ .${n.name.text} — файл не статичная разметка, отказ`;
      return;
    }
    if (ts.isElementAccessExpression(n) && n.argumentExpression
      && (ts.isStringLiteral(n.argumentExpression) || ts.isNoSubstitutionTemplateLiteral(n.argumentExpression))
      && BANNED_FILE_NAMES.has(n.argumentExpression.text)) {
      reason = `в файле есть доступ ['${n.argumentExpression.text}'] — файл не статичная разметка, отказ`;
      return;
    }
    if ((ts.isBindingElement(n) || ts.isParameter(n)) && n.name && ts.isIdentifier(n.name)
      && (n.name.text === 'props' || n.name.text === 'children' || n.name.text === 'target'
        || BANNED_FILE_NAMES.has(n.name.text)) && !inTypePosition(ts, n)) {
      // Parameter with name props — function Page(props)
      reason = `в файле есть привязка «${n.name.text}» — файл не статичная разметка, отказ`;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (reason) return reason;
  return namedJsxFnProblem(ts, sf);
}


/**
 * Если литерал можно менять — null, иначе причина отказа.
 */
function whitelistPositionProblem(ts: typeof TS, node: TS.Node, sf: TS.SourceFile, path: string): string | null {
  let why: string | null = null;
  if (ts.isJsxText(node)) {
    const parent = jsxParentOf(ts, node);
    if (!parent) return 'JsxText без JSX-родителя — отказ';
    why = jsxAncestorChainProblem(ts, node, sf, { forText: true, whitespaceOnly: false });
  } else if (isDirectStringInJsxChild(ts, node)) {
    const parent = jsxParentOf(ts, node);
    if (!parent) return '{\'текст\'} без JSX-родителя — отказ';
    why = jsxAncestorChainProblem(ts, node, sf, { forText: true, whitespaceOnly: false });
  } else {
    const attr = jsxAttrOfDirectString(ts, node);
    if (attr) why = inertAttrProblem(ts, attr, sf);
    else return 'позиция не в белом списке (можно менять только JSX-текст, {\'текст\'} и alt/title/aria-label/aria-description/placeholder на разрешённых тегах)';
  }
  if (why) return why;
  return editContextProblem(ts, node, sf, path);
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

    const sinkBase = fileLevelSinkProblem(ts, pa.sf);
    const sinkNext = fileLevelSinkProblem(ts, pb.sf);
    const sinkWhy = sinkBase ?? sinkNext;
    const changed = diff.changed.filter((c) => c.oldText !== c.newText);
    if (changed.length > 0 && sinkWhy) {
      return no(sinkWhy);
    }
    if (changed.length > 0) {
      const st = staticMarkupProblem(ts, pa.sf, base) ?? staticMarkupProblem(ts, pb.sf, next);
      if (st) return no(st);
    }
    for (const c of changed) {
      const shown = JSON.stringify(c.newText.slice(0, 50));
      if (isWhitespaceOnlyJsxText(ts, c.oldNode, c.oldText) && isWhitespaceOnlyJsxText(ts, c.newNode, c.newText)) {
        const why = jsxAncestorChainProblem(ts, c.oldNode, pa.sf, { forText: true, whitespaceOnly: true })
          ?? jsxAncestorChainProblem(ts, c.newNode, pb.sf, { forText: true, whitespaceOnly: true })
          ?? editContextProblem(ts, c.oldNode, pa.sf, path)
          ?? editContextProblem(ts, c.newNode, pb.sf, path);
        if (why) return no(`литерал ${shown}: ${why}`);
        continue;
      }
      const why = whitelistPositionProblem(ts, c.oldNode, pa.sf, path)
        ?? whitelistPositionProblem(ts, c.newNode, pb.sf, path);
      if (why) return no(`литерал ${shown}: ${why}`);
      const bad = pureTextProblem(c.newText);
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
