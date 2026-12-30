/**
 * Тексты посадочных страниц в браузер не уходят (30.12).
 *
 * Карточка тура — клиентский компонент — сама рисовала подвал, подвал берёт
 * список ссылок из реестра посадочных, а реестр держит их тексты целиком.
 * Каждый турист скачивал тексты всех посадочных сайта: кусок на 585 КБ, 210 в
 * сжатом виде. Подвал теперь собирает сервер и отдаёт карточке готовым.
 *
 * Сторож идёт по импортам от каждого файла с 'use client' и краснеет, если
 * доходит до текстов. Импорт типов не считается: в сборку он не попадает.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
/** Большие тексты, которые читает только сервер. */
const SERVER_TEXTS = /^(lib\/landings\/texts[\w-]*\.ts|content\/tour-faq\/)/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) files(rel, out);
    else if (/\.tsx?$/.test(name)) out.push(rel);
  }
  return out;
}

function resolveImport(spec: string, from: string): string | null {
  // Без `@/` и точки — тоже свой файл, если он есть от корня: `baseUrl` в tsconfig.
  const base = spec.startsWith('@/') ? spec.slice(2) : spec.startsWith('.') ? relative(ROOT, join(ROOT, dirname(from), spec)) : spec;
  for (const ext of ['', '.ts', '.tsx', '.json', '/index.ts', '/index.tsx']) {
    const p = join(ROOT, base + ext);
    if (existsSync(p) && statSync(p).isFile()) return base + ext;
  }
  return null;
}

const cache = new Map<string, string[]>();
/** Что файл подключает на деле: без импортов типов, с `import()`, `require` и реэкспортом. */
function imports(file: string): string[] {
  const known = cache.get(file);
  if (known) return known;
  const out = file.endsWith('.json') ? [] : importsOf(file, readFileSync(join(ROOT, file), 'utf-8'));
  cache.set(file, out);
  return out;
}

function importsOf(file: string, text: string): string[] {
  const out: string[] = [];
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const add = (node: ts.Node | undefined) => {
    const target = node && ts.isStringLiteralLike(node) ? resolveImport(node.text, file) : null;
    if (target) out.push(target);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const c = node.importClause;
      const named = c?.namedBindings && ts.isNamedImports(c.namedBindings) ? c.namedBindings.elements : null;
      const onlyTypes = c?.isTypeOnly || (!!c && !c.name && !!named && named.length > 0 && named.every((e) => e.isTypeOnly));
      if (!onlyTypes) add(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly) add(node.moduleSpecifier);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return out;
}

/** Путь импортов от файла до текстов или null. */
function pathToTexts(start: string): string[] | null {
  const queue: string[][] = [[start]];
  const seen = new Set([start]);
  for (let path = queue.shift(); path; path = queue.shift()) {
    const last = path[path.length - 1];
    if (SERVER_TEXTS.test(last)) return path;
    for (const next of imports(last)) if (!seen.has(next)) { seen.add(next); queue.push([...path, next]); }
  }
  return null;
}

describe('тексты посадочных остаются на сервере', () => {
  it('путь от серверной страницы сторож видит — значит, видит и от клиентской', () => {
    expect(pathToTexts('components/layout/Footer.tsx')).toContain('lib/landings/landings.ts');
  });

  it('импорт узнаётся в любой записи, которую понимает сборка; импорт типа — нет', () => {
    const seen = (code: string) => importsOf('app/x.tsx', code);
    for (const code of [
      "import { LANDING_TEXTS } from '@/lib/landings/texts';",
      "import { LANDING_TEXTS } from 'lib/landings/texts';",
      "import { LANDING_TEXTS } from '../lib/landings/texts';",
      "export * from '@/lib/landings/texts';",
      "const t = require('@/lib/landings/texts');",
      'const t = import(`@/lib/landings/texts`);',
    ]) expect(seen(code), code).toEqual(['lib/landings/texts.ts']);
    expect(seen("import type { LandingText } from '@/lib/landings/texts';")).toEqual([]);
    expect(seen("import React from 'react';")).toEqual([]);
  });

  it('ни один клиентский файл до текстов не доходит', () => {
    const client = ['app', 'components', 'contexts', 'hooks', 'lib'].flatMap((d) => files(d))
      .filter((f) => /^\s*(\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*['"]use client['"]/.test(readFileSync(join(ROOT, f), 'utf-8')));
    expect(client.length).toBeGreaterThan(100);
    expect(client.map(pathToTexts).filter(Boolean).map((p) => p!.join(' → '))).toEqual([]);
  });
});
