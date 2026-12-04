/**
 * Режим правок агента (PR-4c, круг 12). Путь «агент правит литерал в файле кода»
 * закрыт целиком. Понятие identity-правки для кода снято.
 *
 * Для файла кода (по расширению .ts/.tsx/.js/.jsx и любой путь, который не
 * .md/.txt и не .mdx и не стиль) и для стилей (.css/.scss/.sass/.less/.pcss):
 * если новое содержимое побайтно равно старому — это не правка (ok; исполнитель
 * не создаёт ветку, коммит и PR). Любое отличие хотя бы в один байт — отказ
 * («правка кода агентом запрещена, только человек» или
 * «правка стилей агентом запрещена, только человек»).
 *
 * structuralDiff и сравнение AST удалены: они были нужны только для мягкой
 * identity и давали ложные проходы (тег-шаблоны raw vs cooked, пробельный
 * JsxText с NBSP/U+FEFF/<pre>).
 *
 * Новые файлы кода и стилей — отказ. Существующие .md/.txt — судья содержимого
 * (PR-4d: entity-javascript:, MDX import/export только в нижнем регистре;
 * файлы инструкций агента на любой глубине). .mdx — отказ.
 * judgeEditableBase и слой круга 4 сохранены: их зовёт исполнитель (база)
 * и судья не-кода / новых файлов.
 */
import type * as TS from 'typescript';
import {
  MAX_GUARD_CHARS,
  STYLE_EDIT_FORBIDDEN,
  STYLE_FILE,
  containsServerDirective,
  forbiddenImportReason,
  judgeAgentContent,
  loadTypescript,
  type CodeChangeContentVerdict,
} from './code-change-content';
import { isAgentInstructionPath } from './code-change-paths';

const MAX_NODES = 400_000;
const MAX_DEPTH = 600;

const TS_FILE = /\.tsx?$/i;
const NON_CODE = /\.(?:md|txt)$/i;

type Verdict = CodeChangeContentVerdict;
const no = (reason: string): Verdict => ({ ok: false, reason });

/** Причина отказа любой правки кода, если байты не совпали. Откат теста: тело agentCodeEditForbidden → `return null`. */
export const CODE_EDIT_FORBIDDEN = 'правка кода агентом запрещена, только человек';

/** Возвращает причину запрета правки кода. Откат: заменить тело на `return null`. */
export function agentCodeEditForbidden(): string | null {
  return CODE_EDIT_FORBIDDEN;
}

// ── Разбор (нужен judgeEditableBase, не для сравнения правок) ─────────────────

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



// ── Правка существующего файла кода ───────────────────────────────────────────

/** Существующий .ts/.tsx: побайтное равенство — не правка; любое отличие — отказ (кроме отката теста). */
export function judgeLiteralOnlyEdit(path: string, base: unknown, next: unknown): Verdict {
  try {
    if (typeof path !== 'string' || !TS_FILE.test(path)) return no('режим литералов: только .ts/.tsx');
    if (typeof base !== 'string' || base === '') return no('исходник из базовой ветки не получен — правка невозможна, отказ');
    if (typeof next !== 'string') return no('новое содержимое не строка');
    if (base === next) return { ok: true };
    const ban = agentCodeEditForbidden();
    if (ban) return no(ban);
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

/** Новый файл по расширению: код и стили — отказ; .md/.txt — можно; .mdx и прочее — отказ. */
export function judgeNewFilePath(path: string): Verdict {
  if (typeof path !== 'string' || path === '') return no('новый файл: пустой путь');
  if (isAgentInstructionPath(path)) return no('новый файл: файл инструкций агента закрыт на любой глубине');
  if (STYLE_FILE.test(path)) return no(STYLE_EDIT_FORBIDDEN);
  if (/\.mdx$/i.test(path)) return no('новый файл: .mdx закрыт — в MDX исполняются import/export и {выражения}, проверить без компилятора MDX нельзя');
  if (!NON_CODE.test(path)) return no('новый файл: агент не создаёт файлы кода (.ts/.tsx/.js/.jsx/.mjs/.cjs и прочее) — только .md и .txt');
  return { ok: true };
}

/** Новый файл: расширение, затем судья содержимого (.md/.txt). Стили — отказ. */
export function judgeNewFile(path: string, content: unknown): Verdict {
  const byPath = judgeNewFilePath(path);
  if (!byPath.ok) return byPath;
  return judgeAgentContent(path, content as string, 'новое содержимое');
}



/**
 * Единая точка для исполнителя. `base` — текст файла в базовой ветке (null — файла нет:
 * это новый файл). Для кода: побайтное равенство — не правка; любое отличие — отказ
 * «правка кода агентом запрещена». Для стилей — «правка стилей агентом запрещена, только человек».
 * Для .md/.txt — судья содержимого; файлы инструкций агента — отказ на любой глубине.
 */
export function judgeAgentEdit(input: { path: string; base: string | null; next: string }): Verdict {
  try {
    const { path, base, next } = input;
    if (typeof path === 'string' && isAgentInstructionPath(path)) return no('файл инструкций агента закрыт на любой глубине');
    if (base === null) return judgeNewFile(path, next);
    if (typeof path !== 'string' || path === '') return no('пустой путь');
    if (/\.mdx$/i.test(path)) return no('.mdx закрыт: в MDX исполняются import/export и {выражения}');
    if (NON_CODE.test(path)) return judgeAgentContent(path, next, 'новое содержимое');
    if (typeof next !== 'string') return no('новое содержимое не строка');
    if (typeof base !== 'string' || base === '') return no('исходник из базовой ветки не получен — правка невозможна, отказ');
    if (base === next) return { ok: true };
    if (STYLE_FILE.test(path)) return no(STYLE_EDIT_FORBIDDEN);
    const ban = agentCodeEditForbidden();
    if (ban) return no(ban);
    return { ok: true };
  } catch (err) {
    return no(`сторож упал, отказ: ${err instanceof Error ? err.message.slice(0, 100) : 'ошибка'}`);
  }
}
