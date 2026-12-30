#!/usr/bin/env node
/**
 * Страницы собранного сайта не тянут скрипты главной (30.12).
 *
 * Правило держит `scripts/next-shared-chunks-plugin.js`, а он правит
 * внутренний список Next. Обновится Next, сменится формат — правило молча
 * перестанет работать, и каждая страница снова потяжелеет на ~150 КБ. Поэтому
 * судим результат: в списке клиентских модулей страницы не должно быть модуля,
 * который лежит в макете сайта, а указывает на куски чужой страницы.
 *
 * Что лежит в макете, говорят его собственные куски (`/layout` в
 * `app-build-manifest.json`): номера модулей читаются разбором, не поиском.
 * Списков нет или они не разбираются — «не смог проверить», красный (§4.0).
 *
 * Запуск: `node scripts/check-foreign-chunks.mjs [каталог .next]` — шаг CI
 * после сборки. Сторож правила — tests/unit/shared-chunks-plugin.test.ts.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parse } from 'acorn';

const { foreignPage, PAGE_CHUNK } = createRequire(import.meta.url)('./next-shared-chunks-plugin.js');

/** Номера модулей куска: `push([[номера кусков],{модуль: функция, …}])`. */
export function moduleIds(source) {
  const ids = new Set();
  for (const node of parse(source, { ecmaVersion: 'latest' }).body) {
    const seq = node.type === 'ExpressionStatement' && node.expression.type === 'SequenceExpression'
      ? node.expression.expressions : [node.expression];
    for (const call of seq) {
      const table = call?.type === 'CallExpression' ? call.arguments[0]?.elements?.[1] : null;
      if (table?.type !== 'ObjectExpression') continue;
      for (const p of table.properties) ids.add(String(p.key?.value ?? p.key?.name));
    }
  }
  return ids;
}

/** Список клиентских модулей страницы из файла Next; null — формат не тот. */
export function readManifest(text) {
  const m = /__RSC_MANIFEST\[("(?:[^"\\]|\\.)*")\]=(\{[\s\S]*\});?\s*$/.exec(text);
  if (!m) return null;
  try {
    const manifest = JSON.parse(m[2]);
    return manifest.clientModules ? { page: `app${JSON.parse(m[1])}`, modules: manifest.clientModules } : null;
  } catch { return null; }
}

function manifestFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) manifestFiles(p, out);
    else if (name.endsWith('page_client-reference-manifest.js')) out.push(p);
  }
  return out;
}

/** Проверка каталога `.next`; возвращает код выхода. */
export function runCheck(nextDir) {
  const unchecked = [];
  const bad = [];
  let layoutIds = new Set();
  try {
    const files = JSON.parse(readFileSync(join(nextDir, 'app-build-manifest.json'), 'utf8')).pages['/layout'] ?? [];
    for (const f of files) if (f.endsWith('.js')) layoutIds = new Set([...layoutIds, ...moduleIds(readFileSync(join(nextDir, f), 'utf8'))]);
  } catch (err) {
    unchecked.push(`макет сайта: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (layoutIds.size === 0) unchecked.push('в макете сайта не найдено ни одного модуля');

  let pages = 0;
  let pageChunks = 0;
  for (const file of manifestFiles(join(nextDir, 'server/app'))) {
    const found = readManifest(readFileSync(file, 'utf8'));
    if (!found) { unchecked.push(`список не разобран: ${relative(nextDir, file)}`); continue; }
    pages += 1;
    for (const [key, mod] of Object.entries(found.modules)) {
      if (mod.chunks.some((c) => PAGE_CHUNK.test(c))) pageChunks += 1;
      const foreign = foreignPage(mod.chunks, found.page);
      if (foreign && layoutIds.has(String(mod.id))) bad.push({ page: found.page, foreign, module: key.split('/').slice(-3).join('/') });
    }
  }
  if (pages === 0) unchecked.push('списков страниц ноль');
  // Ни одного куска страницы не узнано — сменились имена кусков, и чужих не видно тоже.
  else if (pageChunks === 0) unchecked.push('ни один модуль не указывает на кусок страницы');

  console.log(`Проверено страниц: ${pages}, модулей в макете: ${layoutIds.size}.`);
  const pagesBad = new Set(bad.map((b) => b.page));
  for (const b of bad.slice(0, 20)) console.log(`ЧУЖИЕ СКРИПТЫ ${b.page}: ${b.module} тянет ${b.foreign}`);
  if (bad.length > 20) console.log(`… ещё ${bad.length - 20}`);
  for (const u of unchecked) console.log(`НЕ СМОГ ПРОВЕРИТЬ: ${u}`);
  const failed = bad.length > 0 || unchecked.length > 0;
  console.log(failed ? `Итог: красный, страниц с чужими скриптами: ${pagesBad.size}.` : 'Итог: общие части берутся из макета.');
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runCheck(resolve(process.argv[2] ?? '.next')));
}
