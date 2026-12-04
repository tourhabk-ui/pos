// @vitest-environment node
/**
 * PDF на проде: шрифты pdfkit обязаны попасть в standalone-сборку.
 *
 * Скрин владельца 11.10: /api/leads/<id>/proposal/pdf ответил «Cannot find
 * module '#standard-fonts/Helvetica'». С pdfkit 0.20 стандартные шрифты —
 * модули, которые узел находит по полю "imports" в package.json пакета
 * (`#standard-fonts/*` → `./js/standard-fonts/*.cjs`). С pdfkit 0.21 поле
 * imports шрифтов больше не содержит: сборка node грузит их сама,
 * require('./standard-fonts/Helvetica.cjs'). Трассировка Next standalone
 * такой require по шаблону не видит, и каталога в образе не было.
 *
 * Второй обрыв — бандл. pdfkit 0.21 читает sRGB-профиль через
 * new URL(..., import.meta.url) и отказывается работать, если пакет
 * забандлили: на сборке PR #3947 страница PDF упала «Received an instance
 * of URL». Пакет обязан стоять в serverExternalPackages.
 *
 * Сторож не держит список руками: он смотрит, КАК шрифты грузит
 * УСТАНОВЛЕННЫЙ pdfkit, и требует эти каталоги в outputFileTracingIncludes.
 * Обновят пакет и сменится путь — красный до деплоя.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const PDFKIT = join(ROOT, 'node_modules/pdfkit');
const pkg = JSON.parse(readFileSync(join(PDFKIT, 'package.json'), 'utf8')) as { version: string; imports?: Record<string, unknown> };
const nodeBuild = readFileSync(join(PDFKIT, 'js/pdfkit.node.mjs'), 'utf8');

const require = createRequire(import.meta.url);
const config = require(join(ROOT, 'next.config.js')) as {
  outputFileTracingIncludes?: Record<string, string[]>;
  serverExternalPackages?: string[];
};
const includes = Object.values(config.outputFileTracingIncludes ?? {}).flat();

/** Каталог цели подпутевого импорта: './js/standard-fonts/*.cjs' → 'node_modules/pdfkit/js/standard-fonts'. */
function targetDir(target: string): string {
  return posix.join('node_modules/pdfkit', posix.dirname(target.replace(/^\.\//, '')));
}

/** Каталоги шрифтов установленного pdfkit: поле imports (0.20) или require из сборки node (0.21). */
function fontDirs(): string[] {
  const dirs = new Set<string>();
  for (const [key, target] of Object.entries(pkg.imports ?? {})) {
    if (!key.startsWith('#standard-fonts')) continue;
    dirs.add(targetDir(String(target)));
  }
  for (const match of nodeBuild.matchAll(/require\$1\('\.\/(standard-fonts\/[^']+)'\)/g)) {
    dirs.add(posix.join('node_modules/pdfkit/js', posix.dirname(match[1])));
  }
  return [...dirs];
}

describe('pdfkit: шрифты едут в standalone, пакет не бандлится', () => {
  const dirs = fontDirs();

  it('pdfkit помечен внешним для сборки Next', () => {
    expect(
      config.serverExternalPackages ?? [],
      'без serverExternalPackages вебпак бандлит pdfkit, и сборка PDF падает на пути-URL',
    ).toContain('pdfkit');
  });

  it('установленный pdfkit грузит стандартные шрифты способом, который сторож понимает', () => {
    const viaImport = nodeBuild.includes("'#standard-fonts/Helvetica'");
    const viaRelative = nodeBuild.includes("require$1('./standard-fonts/Helvetica.cjs')");
    expect(
      viaImport || viaRelative,
      `pdfkit ${pkg.version}: сборка node не грузит Helvetica ни через #standard-fonts, ни через ./standard-fonts — сторож смотрит не туда`,
    ).toBe(true);
    expect(dirs.length, `pdfkit ${pkg.version}: каталог шрифтов не найден`).toBeGreaterThan(0);
  });

  it('каждый каталог шрифтов включён в outputFileTracingIncludes', () => {
    for (const dir of dirs) {
      expect(existsSync(join(ROOT, dir)), `каталога ${dir} нет в установленном pdfkit ${pkg.version}`).toBe(true);
      const covered = includes.some((g) => g.replace(/^\.\//, '').replace(/\/\*\*$/, '') === dir);
      expect(covered, `${dir}: нет в outputFileTracingIncludes next.config.js — PDF упадёт на проде «Cannot find module»`).toBe(true);
    }
  });

  it('шрифт Helvetica (им пишут все наши PDF) и его общий модуль глифов на месте', () => {
    const helv = join(PDFKIT, 'js/standard-fonts/Helvetica.cjs');
    expect(existsSync(helv)).toBe(true);
    // Шрифт тянет соседний chunks/standardGlyphNames-*.cjs: он в том же каталоге, include его покрывает.
    const dep = /require\('(\.\/chunks\/[^']+)'\)/.exec(readFileSync(helv, 'utf8'))?.[1];
    expect(dep).toBeTruthy();
    expect(existsSync(join(dirname(helv), dep!))).toBe(true);
  });
});
