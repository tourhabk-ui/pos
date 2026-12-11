#!/usr/bin/env node
/**
 * Дизайн-линтер Ведара: правила DESIGN.md, которые видны в исходниках.
 *
 * Дополняет рантайм-гейты: `scripts/token-gate.mjs` и `scripts/design-token-gate.mjs`
 * смотрят вычисленные стили в Chromium, а этот скрипт читает текст `app/**` и
 * `components/**`. Один файл на стандартной библиотеке Node, без зависимостей
 * (ТЗ Эскиза LINTER-SPEC.md, принято владельцем 12.12.2026; правила — DESIGN.md §9).
 *
 * Режим храповика, как у токен-гейта: текущие находки снимаются в
 * `scripts/design-lint.allowlist.json` (файл + правило + число, с причиной), и
 * скрипт падает только на НОВЫХ ошибках. Иначе CI был бы красным с первого дня.
 *
 * Правила (подробности — в DESIGN.md §4–§8):
 *   L1 ошибка      стекло в элементах безопасности (SOS, 112, МЧС, закрытия, предупреждения)
 *   L2 предупр.    у стекла нет непрозрачного запасного фона
 *   L3 ошибка      3D (preserve-3d, perspective, rotateX/Y, translateZ…)
 *   L4 ошибка      сырой красный вне безопасности
 *   L5 предупр.    сырые hex-цвета вместо токенов
 *   L6 предупр.    нет tabular-nums на живых числах
 *   L7 предупр.    несколько главных кнопок в одном экране
 *   L8 предупр.    несколько <h1> в одном файле страницы
 *
 * Строка с `design-lint-allow: <причина>` пропускается (причина обязательна).
 * Комментарии не считаются.
 *
 * Запуск:
 *   node scripts/design-lint.mjs                    # ошибка кода 1 только на новых ошибках
 *   node scripts/design-lint.mjs --warn-only        # печатать всё, выходить с 0 (первая неделя)
 *   node scripts/design-lint.mjs --write-allowlist  # пересобрать снимок (причины сохраняются)
 *   node scripts/design-lint.mjs --all              # показать и находки из allowlist
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWLIST_PATH = 'scripts/design-lint.allowlist.json';

/** Уровень каждого правила. */
export const LEVELS = {
  L1: 'error',
  L2: 'warn',
  L3: 'error',
  L4: 'error',
  L5: 'warn',
  L6: 'warn',
  L7: 'warn',
  L8: 'warn',
};

/** Каталоги и расширения, которые читаем. */
export const SCAN_DIRS = ['app', 'components'];
export const SCAN_EXT = /\.(?:tsx|ts|css)$/;
const SKIP_DIR = new Set(['node_modules', '.next', '_archive', 'tests', 'test', '__tests__', 'public', 'coverage']);
const SKIP_FILE = /\.(?:test|spec)\.[tj]sx?$/;

/**
 * Файлы безопасности (L1, L4). Список явный, правится вручную: добавляя
 * новый экран тревоги, добавь его сюда.
 */
export const SAFETY_GLOBS = [
  'components/shared/EmergencyAction.tsx',
  'components/shared/ErrorEmergencyLinks.tsx',
  'components/safety/**',
  'components/routes/ClosureNotice.tsx',
  'components/tours/tour-safety-fold.css',
  'components/miniapp/**',
  'app/m/**',
  'app/sos/**',
  'app/emergency/**',
  'app/safety/**',
  'components/map/MapThreatChip.tsx',
];

/** Файлы, где красный живёт по праву (определения токенов). */
export const RED_OK_GLOBS = ['app/globals.css', 'app/m/miniapp.css'];

/** Файлы токенов: сырые цвета в них — определения, а не нарушения (L5). */
export const TOKEN_FILE_GLOBS = [
  'app/globals.css',
  'app/home-variables.css',
  'app/m/miniapp.css',
  'components/flights/flights-board.css',
];

/** Числовые экраны (L6). */
export const NUMERIC_GLOBS = [
  'components/weather/**',
  'app/weather/**',
  'components/flights/**',
  'app/flights/**',
  'app/catalog/tours/[id]/_TourDetailClient.tsx',
  'components/tours/**',
];

// ─── утилиты ─────────────────────────────────────────────────────────────

/** `dir/**`, `*` и точное имя → RegExp. Скобки `[id]` — буквальные. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; } else re += '[^/]*';
    } else if ('\\^$.|?+()[]{}'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp('^' + re + '$');
}

export function matchesAny(file, globs) {
  return globs.some((g) => globToRegExp(g).test(file));
}

/**
 * Убирает комментарии, сохраняя номера строк: блочные (включая JSX-комментарии в
 * фигурных скобках) заменяются пробелами и переводами строк; для не-CSS режутся
 * хвосты после двойного слэша. Строки-литералы грубо уважаются: двойной слэш
 * внутри кавычек (URL) не комментарий.
 */
export function stripComments(text, { css = false } = {}) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (quote) {
      out += c;
      if (c === '\\' && !css) { out += n ?? ''; i += 2; continue; }
      if (c === quote || c === '\n') quote = null;
      i++;
      continue;
    }
    if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    if (!css && c === '/' && n === '/') {
      // `//` после `:` — это URL (`https://`), не комментарий.
      if (text[i - 1] === ':') { out += c; i++; continue; }
      while (i < text.length && text[i] !== '\n') { out += ' '; i++; }
      continue;
    }
    if (c === '"' || c === "'" || (c === '`' && !css)) quote = c;
    out += c;
    i++;
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/** Строки с `design-lint-allow: причина` (причина обязательна). */
export function allowedLines(rawText) {
  const set = new Set();
  rawText.split('\n').forEach((l, i) => {
    if (/design-lint-allow:\s*\S+/.test(l)) set.add(i + 1);
  });
  return set;
}

/**
 * Границы JSX-тега вокруг позиции: от ближайшего `<` слева до первого `>` справа
 * на нулевой глубине фигурных скобок (стрелка `=>` не считается).
 */
export function tagAround(text, index) {
  const start = text.lastIndexOf('<', index);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start + 1; i < text.length && i < start + 4000; i++) {
    const c = text[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth <= 0 && text[i - 1] !== '=') return { start, end: i + 1 };
  }
  return null;
}

// ─── правила ─────────────────────────────────────────────────────────────

const GLASS_RE =
  /(?:-webkit-)?backdrop-filter|\bbackdropFilter\b|\bWebkitBackdropFilter\b|(?<![\w-])backdrop-blur(?![\w])|(?<![\w-])(?:fx-glass(?:-dense)?|wx-glass(?:-soft)?|admin-glass)(?![\w-])/g;

const THREE_D_RE = [
  /preserve-3d/g,
  /transform-style\s*:\s*3d/g,
  /\bperspective\s*\(/g,
  /\bperspective\s*:/g,
  /\brotate[XY]\s*\(/g,
  /\brotate3d\s*\(/g,
  /\btranslateZ\s*\((?!\s*0(?:px|rem|em)?\s*\))[^)]*\)/g,
  /\btranslate3d\s*\(\s*[^,)]+,[^,)]+,(?!\s*0(?:px|rem|em)?\s*\))[^)]+\)/g,
  /(?<![\w-])(?:perspective-[\w\[\]-]+|-?rotate-[xy]-[\w\[\]-]+|transform-3d)(?![\w])/g,
];

const RED_HEX = [
  '#dc2626', '#ef4444', '#f87171', '#b91c1c', '#f85149', '#c0392b', '#b03a2e',
  '#991b1b', '#7f1d1d', '#fca5a5', '#fecaca', '#fee2e2', '#d32f2f', '#e53935', '#ff3b30', '#dc3545',
];
const RED_HEX_RE = new RegExp(`(?<![\\w&])(?:${RED_HEX.join('|')})(?![0-9a-f])`, 'gi');
const RED_RGB_RE = /rgba?\(\s*(?:220\s*,\s*38\s*,\s*38|239\s*,\s*68\s*,\s*68|248\s*,\s*113\s*,\s*113|185\s*,\s*28\s*,\s*28|192\s*,\s*57\s*,\s*43|176\s*,\s*58\s*,\s*46|248\s*,\s*81\s*,\s*73)\b/g;
const RED_TW_RE = /(?<![\w-])(?:text|bg|border|ring|from|to|via|fill|stroke|outline|divide|decoration|shadow)-red-\d{2,3}(?![\w])/g;

const HEX_RE = /(?<![\w&/#"'=-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![\w-])/g;
const HEX_QUOTED_RE = /(?<=["'(\s:`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![\w-])/g;

function pushMatches(out, rule, file, text, re, message, allow, filter) {
  re.lastIndex = 0;
  for (const m of text.matchAll(re)) {
    const line = lineOf(text, m.index);
    if (allow.has(line)) continue;
    if (filter && !filter(m, line)) continue;
    out.push({ file, line, rule, level: LEVELS[rule], text: message(m[0]) });
  }
}

/** L1 */
function ruleL1(file, text, allow, out) {
  const isSafety = matchesAny(file, SAFETY_GLOBS);
  const msg = (s) => `стекло в элементе безопасности: «${s}» (SOS, 112, МЧС, закрытия и предупреждения всегда сплошные)`;
  if (isSafety) {
    pushMatches(out, 'L1', file, text, GLASS_RE, msg, allow);
    return;
  }
  // Вне файлов безопасности: элемент с data-emergency-action / data-route-closure.
  for (const m of text.matchAll(/data-(?:emergency-action|route-closure)\b/g)) {
    const tag = tagAround(text, m.index);
    if (!tag) continue;
    const body = text.slice(tag.start, tag.end);
    GLASS_RE.lastIndex = 0;
    for (const g of body.matchAll(GLASS_RE)) {
      const line = lineOf(text, tag.start + g.index);
      if (allow.has(line)) continue;
      out.push({ file, line, rule: 'L1', level: LEVELS.L1, text: msg(g[0]) });
    }
  }
}

/** Прокручивает CSS и зовёт cb для деклараций backdrop-filter с blur. */
export function cssBlurSelectors(cssText) {
  const found = []; // { selector, index, inFallback }
  const stack = [];
  let headStart = 0;
  for (let i = 0; i < cssText.length; i++) {
    const c = cssText[i];
    if (c === '{') {
      stack.push(cssText.slice(headStart, i).trim());
      headStart = i + 1;
    } else if (c === '}') {
      stack.pop();
      headStart = i + 1;
    } else if (c === ';') {
      const decl = cssText.slice(headStart, i);
      if (/(?:-webkit-)?backdrop-filter\s*:[^;]*blur\(/i.test(decl)) {
        const inFallback = stack.some((h) => /^@media[^{]*prefers-reduced-transparency|^@supports\s+not/i.test(h));
        const sel = [...stack].reverse().find((h) => h && !h.startsWith('@')) ?? '';
        found.push({ selector: sel, index: headStart, inFallback });
      }
      headStart = i + 1;
    }
  }
  return found;
}

/** Тела блоков at-правила, чьё начало подходит под `headRe`. */
function atBlocks(cssText, headRe) {
  const blocks = [];
  const re = new RegExp(headRe.source, 'gi');
  for (const m of cssText.matchAll(re)) {
    const open = cssText.indexOf('{', m.index);
    if (open < 0) continue;
    let depth = 0;
    for (let i = open; i < cssText.length; i++) {
      if (cssText[i] === '{') depth++;
      else if (cssText[i] === '}' && --depth === 0) { blocks.push(cssText.slice(open + 1, i)); break; }
    }
  }
  return blocks;
}

const OPAQUE_TW_RE = /(?<![\w:-])bg-(?:\[var\(--[\w-]+\)\](?!\/)|white(?!\/)|black(?!\/)|card(?!\/)|\[#[0-9a-fA-F]{3,6}\](?!\/))/;

/** L2 */
function ruleL2(file, text, allow, out) {
  const isCss = file.endsWith('.css');
  if (isCss) {
    const found = cssBlurSelectors(text).filter((f) => !f.inFallback && f.selector);
    if (!found.length) return;
    const reduced = atBlocks(text, /@media[^{]*prefers-reduced-transparency[^{]*/);
    const supports = atBlocks(text, /@supports\s+not[^{]*backdrop-filter[^{]*/);
    const seenSel = new Set();
    for (const f of found) {
      if (seenSel.has(f.selector)) continue; // -webkit- и обычная декларация — одно стекло
      seenSel.add(f.selector);
      const line = lineOf(text, f.index);
      if (allow.has(line)) continue;
      const cls = (f.selector.match(/\.[\w-]+/) ?? [f.selector])[0];
      const covers = (blocks) => blocks.some((b) => b.includes(cls) && /background/.test(b));
      const miss = [];
      if (!covers(reduced)) miss.push('@media (prefers-reduced-transparency: reduce)');
      if (!covers(supports)) miss.push('@supports not (backdrop-filter: …)');
      if (miss.length) {
        out.push({ file, line, rule: 'L2', level: LEVELS.L2, text: `у стекла «${f.selector}» нет сплошного background в ${miss.join(' и ')}` });
      }
    }
    return;
  }
  // Инлайн-стили: `backdropFilter: 'blur(…)'` — смотрим соседние строки объекта стиля.
  const lines = text.split('\n');
  for (const m of text.matchAll(/(?<![\w])backdropFilter\s*:\s*[^\n]*blur\(/g)) {
    const line = lineOf(text, m.index);
    if (allow.has(line)) continue;
    const win = lines.slice(Math.max(0, line - 9), line + 8).join('\n');
    const bg = /\bbackground(?:Color)?\s*:\s*([^\n]+)/.exec(win);
    const translucent = !bg || /color-mix|transparent|rgba\(|hsla\(|\/\s*0?\.\d|\d%\s*\)/i.test(bg[1]);
    if (translucent) {
      out.push({ file, line, rule: 'L2', level: LEVELS.L2, text: '«backdropFilter» без сплошного запасного фона рядом (фон полупрозрачный или не задан)' });
    }
  }
  for (const m of text.matchAll(/(?<![\w-])backdrop-blur(?:-[\w\[\]]+)?(?![\w-])/g)) {
    const line = lineOf(text, m.index);
    if (allow.has(line)) continue;
    const tag = tagAround(text, m.index);
    const body = tag ? text.slice(tag.start, tag.end) : text.slice(Math.max(0, m.index - 200), m.index + 200);
    if (OPAQUE_TW_RE.test(body)) continue;
    if (/(?<![\w-])(?:fx-glass(?:-dense)?|wx-glass(?:-soft)?|admin-glass|ds-card)(?![\w-])/.test(body)) continue; // запасной фон даёт класс
    out.push({ file, line, rule: 'L2', level: LEVELS.L2, text: `«${m[0]}» без непрозрачного запасного фона (bg-[var(--bg-card)] и т. п. или класс .fx-glass)` });
  }
}

/** L3 */
function ruleL3(file, text, allow, out) {
  for (const re of THREE_D_RE) {
    pushMatches(out, 'L3', file, text, re, (s) => `3D запрещено: «${s.trim()}»`, allow);
  }
}

/** L4 */
function ruleL4(file, text, allow, out) {
  if (matchesAny(file, SAFETY_GLOBS) || matchesAny(file, RED_OK_GLOBS)) return;
  const msg = (s) => `сырой красный «${s}» вне безопасности (красный — только тревога МЧС, закрытие со словом, 112)`;
  for (const re of [RED_HEX_RE, RED_RGB_RE, RED_TW_RE]) pushMatches(out, 'L4', file, text, re, msg, allow);
}

/** L5 */
function ruleL5(file, text, allow, out, ctx) {
  if (matchesAny(file, TOKEN_FILE_GLOBS)) return;
  const known = ctx.allowedColors;
  const seen = new Set();
  const lines = text.split('\n');
  const reds = new Set(RED_HEX);
  for (const re of [HEX_RE, HEX_QUOTED_RE]) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (seen.has(m.index)) continue;
      seen.add(m.index);
      const hex = m[0].toLowerCase();
      if (reds.has(hex) || known.has(hex)) continue; // красные ведёт L4, известные — гейт
      const line = lineOf(text, m.index);
      if (allow.has(line)) continue;
      const ls = lines[line - 1] ?? '';
      if (/\bhref\s*=\s*["']#|\bid\s*=\s*["']#|url\(\s*#/.test(ls)) continue; // якоря и SVG-ссылки
      out.push({ file, line, rule: 'L5', level: LEVELS.L5, text: `сырой цвет «${m[0]}» вместо токена (var(--…))` });
    }
  }
}

/** L6: tabular-nums на числовых экранах. `siblingCss` — текст подключённых css. */
function ruleL6(file, text, allow, out, ctx) {
  if (!matchesAny(file, NUMERIC_GLOBS) || file.endsWith('.css')) return;
  const numeric = /\b\d{1,2}:\d{2}\b|°|₽|\{\s*[\w.]*(?:temp|price|time)[\w.]*\s*\}/i;
  const m = numeric.exec(text);
  if (!m) return;
  const tab = /tabular-nums/;
  if (tab.test(text) || (ctx.siblingCss?.(file, text) ?? '').match(tab)) return;
  const line = lineOf(text, m.index);
  if (allow.has(line)) return;
  out.push({ file, line, rule: 'L6', level: LEVELS.L6, text: 'числовой блок без tabular-nums (font-variant-numeric: tabular-nums), цифры будут дёргать строку' });
}

const PAGE_FILE = /(?:^|\/)(?:page\.tsx|_[\w-]*Client\.tsx)$/;

/** L7 */
function ruleL7(file, text, allow, out) {
  if (!PAGE_FILE.test(file)) return;
  const re = /(?<![\w-])ds-btn-primary(?![\w-])|bg-\[var\(--accent\)\](?!\/)/g;
  const hits = [...text.matchAll(re)];
  if (hits.length <= 1) return;
  for (const h of hits.slice(1)) {
    const line = lineOf(text, h.index);
    if (allow.has(line)) continue;
    out.push({ file, line, rule: 'L7', level: LEVELS.L7, text: `главных кнопок в файле: ${hits.length}; одна главная кнопка на экран` });
  }
}

/** L8 */
function ruleL8(file, text, allow, out) {
  if (!PAGE_FILE.test(file)) return;
  const hits = [...text.matchAll(/<h1(?![\w-])/g)];
  if (hits.length <= 1) return;
  for (const h of hits.slice(1)) {
    const line = lineOf(text, h.index);
    if (allow.has(line)) continue;
    out.push({ file, line, rule: 'L8', level: LEVELS.L8, text: `<h1> в файле: ${hits.length}; на странице ровно один <h1>` });
  }
}

/**
 * Находки по одному файлу. `file` — путь от корня репо с «/».
 * @param {{file:string, text:string, allowedColors?:Set<string>, siblingCss?:(file:string,text:string)=>string, rules?:string[]}} p
 */
export function lintSource({ file, text, allowedColors = new Set(), siblingCss, rules }) {
  const css = file.endsWith('.css');
  const allow = allowedLines(text);
  const clean = stripComments(text, { css });
  const out = [];
  const ctx = { allowedColors, siblingCss };
  const run = (id, fn) => { if (!rules || rules.includes(id)) fn(file, clean, allow, out, ctx); };
  run('L1', ruleL1);
  run('L2', ruleL2);
  run('L3', ruleL3);
  run('L4', ruleL4);
  run('L5', ruleL5);
  run('L6', ruleL6);
  run('L7', ruleL7);
  run('L8', ruleL8);
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule));
}

// ─── обход репозитория ───────────────────────────────────────────────────

export function listFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const rel = `${dir}/${name}`;
      const st = statSync(join(root, rel));
      if (st.isDirectory()) {
        if (SKIP_DIR.has(name)) continue;
        walk(rel);
      } else if (SCAN_EXT.test(name) && !SKIP_FILE.test(name) && !name.endsWith('.d.ts')) files.push(rel);
    }
  };
  for (const d of SCAN_DIRS) if (existsSync(join(root, d))) walk(d);
  return files.sort();
}

/** Подключённые из файла css (`import './x.css'`). */
function makeSiblingCss(root) {
  return (file, text) => {
    let css = '';
    for (const m of text.matchAll(/import\s+['"](\.{1,2}\/[^'"]+\.css)['"]/g)) {
      const p = resolve(root, dirname(file), m[1]);
      if (existsSync(p)) css += readFileSync(p, 'utf8');
    }
    return css;
  };
}

export function loadAllowedColors(root) {
  const p = join(root, 'scripts/design-token-gate.allowlist.json');
  if (!existsSync(p)) return new Set();
  try {
    return new Set(Object.keys(JSON.parse(readFileSync(p, 'utf8')).colors ?? {}).map((c) => c.toLowerCase()));
  } catch { return new Set(); }
}

export function lintRepo(root) {
  const allowedColors = loadAllowedColors(root);
  const siblingCss = makeSiblingCss(root);
  const findings = [];
  for (const file of listFiles(root)) {
    const text = readFileSync(join(root, file), 'utf8');
    findings.push(...lintSource({ file, text, allowedColors, siblingCss }));
  }
  return findings;
}

// ─── allowlist (храповик) ────────────────────────────────────────────────

/**
 * Формат allowlist:
 * { rules: { L1: { reason: "…", files: { "path": 1, "path2": { count: 2, reason: "…" } } } } }
 */
export function entryOf(allowlist, rule, file) {
  const r = allowlist?.rules?.[rule];
  const v = r?.files?.[file];
  if (v == null) return null;
  const count = typeof v === 'number' ? v : v.count;
  const reason = (typeof v === 'object' && v.reason) || r.reason || '';
  return { count, reason };
}

/** Делит находки на «известные» (в пределах allowlist) и «новые»; считает устаревшие записи. */
export function applyAllowlist(findings, allowlist) {
  const groups = new Map();
  for (const f of findings) {
    const k = `${f.rule}\u0000${f.file}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  const known = [];
  const fresh = [];
  for (const [k, list] of groups) {
    const [rule, file] = k.split('\u0000');
    const allowed = entryOf(allowlist, rule, file)?.count ?? 0;
    known.push(...list.slice(0, allowed));
    fresh.push(...list.slice(allowed));
  }
  const stale = [];
  for (const [rule, r] of Object.entries(allowlist?.rules ?? {})) {
    for (const file of Object.keys(r.files ?? {})) {
      const have = groups.get(`${rule}\u0000${file}`)?.length ?? 0;
      const allowed = entryOf(allowlist, rule, file).count;
      if (have < allowed) stale.push({ rule, file, allowed, have });
    }
  }
  return { known, fresh, stale };
}

/** Проверяет, что у каждой записи allowlist есть причина (пустая запрещена). */
export function allowlistProblems(allowlist) {
  const bad = [];
  for (const [rule, r] of Object.entries(allowlist?.rules ?? {})) {
    if (!LEVELS[rule]) bad.push(`неизвестное правило ${rule}`);
    for (const [file, v] of Object.entries(r.files ?? {})) {
      const reason = (typeof v === 'object' && v.reason) || r.reason;
      if (!reason || !String(reason).trim()) bad.push(`${rule} ${file}: нет причины`);
      const count = typeof v === 'number' ? v : v?.count;
      if (!Number.isInteger(count) || count < 1) bad.push(`${rule} ${file}: число должно быть целым ≥ 1`);
    }
  }
  return bad;
}

export const DEFAULT_REASONS = {
  L1: 'долг, ждёт решения владельца: стекло на элементе безопасности',
  L2: 'известно на момент внедрения (12.12.2026): у стекла нет сплошного запасного фона в том же элементе; чинить по мере правок файла',
  L3: '3D запрещено; запись быть не должна',
  L4: 'известно на момент внедрения (12.12.2026): сырой красный вне безопасности; заменять токеном или цветом без «тревожного» смысла по мере правок файла',
  L5: 'известно на момент внедрения (12.12.2026): сырой hex вместо токена; переводить на var(--…) по мере правок файла',
  L6: 'известно на момент внедрения (12.12.2026): эвристика, проверить числа руками',
  L7: 'известно на момент внедрения (12.12.2026): несколько ds-btn-primary в файле (часть — состояния одной кнопки)',
  L8: 'известно на момент внедрения (12.12.2026): несколько <h1> в файле (часть — взаимоисключающие состояния); проверить, что в DOM один',
};

/** Снимок: сохраняет существующие причины, считает текущие находки. */
export function buildAllowlist(findings, previous) {
  const rules = {};
  const counts = new Map();
  for (const f of findings) {
    const k = `${f.rule}\u0000${f.file}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  for (const [k, count] of [...counts].sort()) {
    const [rule, file] = k.split('\u0000');
    const prev = previous?.rules?.[rule];
    rules[rule] ??= { reason: prev?.reason || DEFAULT_REASONS[rule], files: {} };
    const old = prev?.files?.[file];
    const oldReason = typeof old === 'object' ? old.reason : undefined;
    rules[rule].files[file] = oldReason ? { count, reason: oldReason } : count;
  }
  return {
    _: 'Известные находки scripts/design-lint.mjs. Храповик: линтер краснеет только на НОВЫХ ошибках сверх числа в записи. Причина обязательна (у правила или у файла). Убрал нарушение из кода — уменьши число или удали запись. Не добавляй сюда новое, чтобы «позеленить» CI.',
    _snapshot: 'Снято 2026-12-12 с origin/main 193cefea1 (внедрение по LINTER-SPEC.md Эскиза, решение владельца 12.12.2026).',
    rules,
  };
}

// ─── вывод и запуск ──────────────────────────────────────────────────────

export const formatFinding = (f) => `${f.file}:${f.line} ${f.rule} ${f.level === 'error' ? 'ошибка' : 'предупреждение'} ${f.text}`;

export function run(argv, { root = process.cwd(), log = console.log } = {}) {
  const flags = new Set(argv);
  const allowPath = join(root, ALLOWLIST_PATH);
  const previous = existsSync(allowPath) ? JSON.parse(readFileSync(allowPath, 'utf8')) : { rules: {} };
  const findings = lintRepo(root);

  if (flags.has('--write-allowlist')) {
    const next = buildAllowlist(findings, previous);
    writeFileSync(allowPath, JSON.stringify(next, null, 2) + '\n');
    log(`design-lint: снимок записан в ${ALLOWLIST_PATH} (${findings.length} находок)`);
    return 0;
  }

  const problems = allowlistProblems(previous);
  const { known, fresh, stale } = applyAllowlist(findings, previous);
  if (flags.has('--all')) for (const f of known) log(formatFinding(f) + ' [в allowlist]');
  for (const f of fresh) log(formatFinding(f));
  for (const p of problems) log(`${ALLOWLIST_PATH}: ${p}`);
  for (const s of stale) log(`подсказка: ${s.rule} ${s.file} — в allowlist ${s.allowed}, найдено ${s.have}; уменьши число (храповик идёт вниз)`);

  const newErrors = fresh.filter((f) => f.level === 'error');
  const newWarns = fresh.length - newErrors.length;
  log(`design-lint: в allowlist ${known.length}, новых ошибок ${newErrors.length}, новых предупреждений ${newWarns}`);
  if (flags.has('--warn-only')) {
    if (newErrors.length || problems.length) log('design-lint: режим --warn-only, код выхода 0 (ошибки пока только предупреждают)');
    return 0;
  }
  return newErrors.length || problems.length ? 1 : 0;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  process.exit(run(process.argv.slice(2), { root }));
}
