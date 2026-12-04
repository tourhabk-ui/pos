#!/usr/bin/env node
/**
 * Манифест файлов репозитория для Scout-Innovator и скана устаревших находок Evo.
 *
 * На проде образ standalone: исходников app/ и lib/ в нём нет, и сканер
 * файлов агента возвращал пусто. Модель не видела реальной структуры и
 * выдумывала пути (/api/map/pack, schema-usage.ts — issues #2898/#2904).
 * Сборка пишет список путей сюда, Dockerfile копирует его в образ, а
 * lib/agents/scout-path-guard.ts сверяет с ним каждое предложение.
 *
 * Поля сверх `generated_at` и `files` (их формат не меняется, Scout читает их
 * как есть) нужны скану устаревших находок (lib/agents/evo/stale-findings.ts):
 * - `commit_sha` / `commit_sha_reason` — sha сборки тем же resolveBuildSha,
 *   что пишет public/version.json; сегодня на проде он неизвестен (#1762);
 * - `walk_ok` / `walk_errors` — обошёлся ли каждый каталог. Прежний обход
 *   глотал ошибку чтения пустым catch, и упавший каталог выглядел пустым: по
 *   такому манифесту все находки про него сошли бы за «файла нет»;
 * - `symbols` (`symbols_v: 1`) — имена по файлам, грубо, регэкспами.
 *
 * Падение этого скрипта — упавший деплой (Dockerfile, RUN), поэтому всё
 * новое сидит в try и выход всегда 0: невалидный манифест чистка просто не
 * использует, а упавшая сборка остановила бы выкат целиком.
 */
const { readdirSync, readFileSync, writeFileSync } = require('fs');
const { join, relative } = require('path');

const DIRS = ['app', 'lib', 'components', 'migrations', 'scripts', 'hooks'];
/** Каталоги, из которых собираются имена (migrations — голый SQL, без них). */
const SYMBOL_DIRS = ['app/', 'lib/', 'components/', 'hooks/', 'scripts/'];
const SKIP = new Set(['node_modules', '.next', '.git']);
const CODE_RE = /\.(tsx?|jsx?|mjs)$/;
const SYMBOLS_MAX_BYTES_DEFAULT = 6000000;

/** Писатель и проверяльщик читают один и тот же закрытый список. */
function loadNameFilters() {
  const { STALE_RESERVED_NAMES, STALE_FILE_EXTS } = require('../lib/agents/evo/stale-reserved-names.js');
  return {
    reserved: new Set(STALE_RESERVED_NAMES.map((n) => n.toLowerCase())),
    exts: new Set(STALE_FILE_EXTS.map((n) => n.toLowerCase())),
  };
}

/**
 * Имена из текста файла: объявления, цели вызова (`foo(`, `.connect(`),
 * чтения свойств (`result.rowCount`), имена импорта и экспорта. Слово из
 * комментария попадает сюда, только если стоит в одной из этих форм.
 */
function extractNames(text, filters) {
  const out = new Set();
  const add = (name) => {
    if (typeof name !== 'string' || name.length < 3) return;
    const low = name.toLowerCase();
    if (filters.reserved.has(low) || filters.exts.has(low)) return;
    out.add(name);
  };
  for (const m of text.matchAll(/\b(?:function\*?|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g)) add(m[1]);
  for (const m of text.matchAll(/([A-Za-z_$][\w$]{2,})\s*\(/g)) add(m[1]);
  for (const m of text.matchAll(/\.([A-Za-z_$][\w$]{2,})\b/g)) add(m[1]);
  for (const m of text.matchAll(/\bimport\s+(?:type\s+)?([A-Za-z_$][\w$]*)\s*(?:,|\s+from\b)/g)) add(m[1]);
  for (const m of text.matchAll(/\bimport\s+\*\s+as\s+([A-Za-z_$][\w$]*)/g)) add(m[1]);
  for (const m of text.matchAll(/\b(?:import|export)\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      for (const n of part.replace(/^\s*type\s+/, '').split(/\s+as\s+/)) add(n.trim());
    }
  }
  return [...out].sort();
}

function main() {
  const ROOT = process.cwd();
  const files = [];
  let walkErrors = 0;

  function walk(dir) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      // Каталог не прочитался — это не «пустой каталог». Отсутствие любого
      // из шести верхних (ENOENT) — тоже ошибка: на настоящей сборке они есть.
      walkErrors++;
      console.error(`repo-manifest: обход ${relative(ROOT, dir) || dir} не выполнен (${err && err.code ? err.code : 'нет кода'})`);
      return;
    }
    for (const e of entries) {
      if (SKIP.has(e.name)) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(tsx?|jsx?|mjs|sql)$/.test(e.name)) files.push(relative(ROOT, full).split('\\').join('/'));
    }
  }
  for (const d of DIRS) walk(join(ROOT, d));
  files.sort();

  const manifest = { generated_at: new Date().toISOString(), files };

  try {
    const { resolveBuildSha } = require('./write-version.js');
    const r = resolveBuildSha(process.env, join(ROOT, '.git'));
    const sha = typeof r.sha === 'string' && /^[0-9a-f]{7,40}$/.test(r.sha) ? r.sha : null;
    manifest.commit_sha = sha;
    manifest.commit_sha_reason = String(r.reason);
  } catch (err) {
    console.error(`repo-manifest: sha сборки не определён (${err && err.message ? err.message : String(err)})`);
    manifest.commit_sha = null;
    manifest.commit_sha_reason = 'resolver_failed';
  }
  manifest.walk_ok = walkErrors === 0;
  manifest.walk_errors = walkErrors;

  let note = '';
  try {
    const filters = loadNameFilters();
    const codeFiles = files.filter((f) => CODE_RE.test(f) && SYMBOL_DIRS.some((d) => f.startsWith(d)));
    // Корневые файлы (instrumentation.ts, next.config.js) дают имена, но в
    // `files` не идут: правило файла про них сознательно не судит.
    for (const e of readdirSync(ROOT, { withFileTypes: true })) {
      if (!e.isDirectory() && CODE_RE.test(e.name) && !e.name.endsWith('.d.ts')) codeFiles.push(e.name);
    }
    const symbols = {};
    let names = 0;
    for (const f of codeFiles.sort()) {
      const list = extractNames(readFileSync(join(ROOT, f), 'utf-8'), filters);
      symbols[f] = list;
      names += list.length;
    }
    const limitRaw = Number(process.env.REPO_MANIFEST_SYMBOLS_MAX_BYTES);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : SYMBOLS_MAX_BYTES_DEFAULT;
    const size = Buffer.byteLength(JSON.stringify({ ...manifest, symbols_v: 1, symbols }));
    if (size > limit) {
      note = `, symbols пропущены: ${size} байт больше порога ${limit}`;
    } else {
      manifest.symbols_v = 1;
      manifest.symbols = symbols;
      note = `, symbols: ${names} имён в ${codeFiles.length} файлах, ${size} байт`;
    }
  } catch (err) {
    // Неполный индекс хуже отсутствующего: имя из непрочитанного файла сошло
    // бы за «нет в репозитории». Поэтому поле опускается целиком.
    console.error(`repo-manifest: symbols не собраны (${err && err.code ? err.code : err && err.message ? err.message : String(err)})`);
    note = ', symbols не собраны';
  }

  writeFileSync(join(ROOT, 'repo-manifest.json'), JSON.stringify(manifest));
  console.log(`repo-manifest.json: ${files.length} files, walk_ok=${manifest.walk_ok}${note}`);
}

// Для теста «писатель и проверяльщик читают один список».
module.exports = { loadNameFilters };

if (require.main === module) {
  try {
    main();
  } catch (err) {
    // Сборка не падает из-за манифеста: Dockerfile копирует файл, и без него
    // упадёт COPY с понятной причиной, а Scout и скан честно скажут «нет».
    console.error(`repo-manifest: не записан (${err && err.message ? err.message : String(err)})`);
  }
}
