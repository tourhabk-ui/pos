/**
 * Измерение бюджета ширины шапки главной в реальном рендере (issue #893).
 *
 * Зачем скрипт, если есть юнит-сторож. Класс дефекта, из-за которого он написан,
 * текстом не ловится: `.v7 .icn` объявлял `width:44px;height:44px`, всё
 * формально верно, а фактическая зона нажатия сжималась до 19–37px дефолтным
 * `flex-shrink:1`. Видно это только layout'ом, то есть браузером.
 * `tests/unit/home-header-budget.test.ts` следит за декларациями, которые делают
 * сжатие невозможным; этот скрипт проверяет результат.
 *
 * Две вещи, без которых измерение было бы фантазией:
 *   1. CSS берётся ИЗ ИСХОДНИКА `_HomeV8Client.tsx`, не копируется руками —
 *      иначе стенд разойдётся с кодом и будет мерить свою фантазию;
 *   2. шрифт — настоящий из `.next`. Редизайн 31.07 перевёл шапку на
 *      var(--font-outfit), а эта переменная сегодня резолвится в Inter
 *      (документированный долг: замена Inter на настоящий Outfit — вне
 *      scope). Мерим Inter — то, что видит пользователь. Без сборки скрипт
 *      честно предупреждает, что мерит fallback-шрифтом.
 *
 * Запуск:
 *   npm run build                      # нужен один раз, за шрифтами
 *   node scripts/measure-header-budget.mjs
 *
 * Код возврата 1, если нарушен любой инвариант: зона нажатия < 44px,
 * горизонтальное переполнение, обрезанная пилюля статуса.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const MIN_TOUCH = 44;
// Ширины: 320 — крайний узкий, 360/390/412 — реальные телефоны,
// 480 — max-width полосы, 768 — планшет. Порога бренда больше нет:
// итерация north-star 31.07 убрала бренд из шапки целиком (вордмарк в герое).
const WIDTHS = [320, 360, 390, 412, 480, 768];

// Состояния пилюли из lib/home/safety-pill.ts. Худшее по ширине обязательно:
// именно оно определяет, сходится ли бюджет.
const PILLS = [
  { tone: 'calm', text: 'Спокойно' },
  { tone: 'danger', text: 'Опасность' },
  { tone: 'warning', text: '5+ предупреждений' },
  // Самое длинное состояние — сбой источника (#1090). Скрин владельца 02.09:
  // именно длинная пилюля уносила ЛК на вторую строку при flex-wrap.
  { tone: 'unknown', text: 'Нет данных' },
];

const SRC = readFileSync(join(ROOT, 'app/_home/_HomeV8Client.tsx'), 'utf-8');
const CSS = /const CSS = `([\s\S]*?)\n`;/.exec(SRC)?.[1];
if (!CSS) {
  console.error('Не разобран CSS из _HomeV8Client.tsx — изменилась форма `const CSS = ...`');
  process.exit(1);
}

/**
 * Настоящие @font-face из собранного CSS; URL → абсолютный file://.
 * ВАЖНО: next/font переименовывает семейства ('__Inter_abc123'), поэтому
 * стенд обязан использовать ФАКТИЧЕСКОЕ имя из @font-face, а не 'Inter' —
 * иначе браузер молча мерит fallback, и цифры выглядят правдоподобно, но
 * относятся к другому шрифту (поймано 31.07: замер «Inter» совпал с замером
 * «Manrope» до сотых — оба были system-ui).
 */
function fontFaces() {
  const cssDir = join(ROOT, '.next/static/css');
  if (!existsSync(cssDir)) return { css: '', family: null };
  let built = '';
  for (const f of readdirSync(cssDir)) {
    if (f.endsWith('.css')) built += readFileSync(join(cssDir, f), 'utf-8');
  }
  // data:-URI вместо file://: страница стенда живёт на about:blank, и запрос
  // file:// оттуда Chromium МОЛЧА блокирует — шрифт «как бы есть», а метрики
  // от system-ui (второй пойманный способ мерить фантазию, 31.07).
  const blocks = (built.match(/@font-face\{[^}]*Inter[^}]*\}/g) ?? [])
    .filter((b) => !/fallback/i.test(b))
    .map((r) => r.replace(/url\(\/_next\/static\/media\/([^)]+)\)/g, (_m, file) => {
      const buf = readFileSync(join(ROOT, '.next/static/media', file));
      return `url(data:font/woff2;base64,${buf.toString('base64')})`;
    }));
  const family = blocks.length
    ? (/font-family:\s*['"]?([^;'"]+)['"]?/.exec(blocks[0])?.[1] ?? null)
    : null;
  return { css: blocks.join('\n'), family };
}

const { css: faces, family: interFamily } = fontFaces();
if (!interFamily) {
  console.warn('ВНИМАНИЕ: Inter не найден в .next — мерим fallback-шрифтом.');
  console.warn('Абсолютные ширины будут неточны. Сначала `npm run build`.\n');
} else {
  console.log(`Шрифт стенда: ${interFamily} (реальный Inter из сборки)\n`);
}

// EmergencyAction, variant=header — инлайновые стили из компонента.
// EmergencyAction light — единая «SOS · 112» в шапке мобильной главной (#4359):
// инлайновые стили из components/shared/EmergencyAction.tsx.
const SOS_STYLE = [
  'display:inline-flex', 'align-items:center', 'justify-content:center',
  'min-width:44px', 'min-height:44px', 'flex-shrink:0', 'text-decoration:none',
  'font-weight:700', 'height:44px', 'padding:0 14px', 'border-radius:10px', 'font-size:14px',
  'letter-spacing:0.02em', 'text-transform:none', 'white-space:nowrap',
  'color:#C8102E', 'background:#FFFFFF', 'border:2px solid #E11D2E',
].join(';');
const ICON = '<svg class="li" viewBox="0 0 24 24" width="19" height="19"><path d="M12 3v2"/></svg>';

// Глобальные токены: после редизайна 31.07 CSS главной ссылается на них,
// а не на собственную палитру — стенд обязан их включить, иначе мерит
// прозрачные цвета. @import и @tailwind браузер в стенде игнорирует.
const GLOBALS = readFileSync(join(ROOT, 'app/globals.css'), 'utf-8')
  .replace(/@import[^;]+;/g, '')
  .replace(/@tailwind[^;]+;/g, '');

function html(pill, unconstrained = false) {
  return `<!doctype html><html data-theme="light"><head><meta charset="utf-8">
<style>${faces}
html,body{margin:0;padding:0}
/* next/font выставляет переменную на body; в стенде задаём тем же именем. */
:root{--font-outfit:'${interFamily ?? 'Inter'}';--font-playfair:'Playfair Display'}
${GLOBALS}
${CSS}</style></head>
<body><div class="v7"><div class="topbar">
<div class="in"${unconstrained ? ' style="max-width:none;flex-wrap:nowrap"' : ''}>
<span class="sp"></span>
<a class="pill pill-${pill.tone}" id="pill"><i></i>${pill.tone === 'warning' ? `<span class="pt-full">${pill.text}</span><span class="pt-short">${pill.text.replace(/предупреждени[йяе]$/, 'предупр.')}</span>` : pill.text}</a>
<a id="sos" href="/sos" style="${SOS_STYLE}"><span>SOS · 112</span></a>
<button class="icn" id="theme" aria-label="Тема">${ICON}</button>
<a class="icn" id="profile" href="/profile" aria-label="Личный кабинет">${ICON}</a>
</div></div></div></body></html>`;
}

// Браузер: сначала пробуем штатный, затем браузер образа (в CI-образах сборка
// может не совпадать с версией playwright — тогда `playwright install` не нужен).
async function launch() {
  const fallback = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
  try {
    return await chromium.launch();
  } catch (e) {
    if (!existsSync(fallback)) throw e;
    return await chromium.launch({ executablePath: fallback });
  }
}

const browser = await launch();

// ── Бюджет: натуральные ширины, без сжатия и без переноса ──────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 400 } });
  const p = await ctx.newPage();
  await p.setContent(html(PILLS[2], true), { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  const loaded = await p.evaluate((fam) => document.fonts.check(`700 12px '${fam}'`), interFamily ?? 'Inter');
  if (!loaded) {
    console.error('Шрифт стенда НЕ загрузился — замер был бы фантазией. Останов.');
    process.exit(1);
  }
  const n = await p.evaluate(() => {
    const w = (s) => +document.querySelector(s).getBoundingClientRect().width.toFixed(2);
    return { pill: w('#pill'), sos: w('#sos'), icn: w('#theme') };
  });
  // Ширины всех состояний пилюли. Переноса больше нет (02.09): бюджет обязан
  // сходиться на САМОМ ДЛИННОМ состоянии («5+ предупреждений»), иначе ЛК
  // уезжает за край. 320px — известный долг, в бюджет не входит.
  const pillW = {};
  for (const pl of PILLS) {
    await p.setContent(html(pl, true), { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    pillW[pl.text] = await p.evaluate(() => +document.querySelector('#pill').getBoundingClientRect().width.toFixed(2));
  }
  const gaps = 24; // 6px × 4 зазора между пятью детьми (бренда в шапке нет; 02.09 gap 12→6)
  const need = n.pill + n.sos + n.icn * 2 + gaps;
  console.log('Пилюли: ' + Object.entries(pillW).map(([t, w]) => `«${t}» ${w}`).join(' · '));
  console.log('=== БЮДЖЕТ ШИРИНЫ ШАПКИ (худшее состояние пилюли; бренд живёт в герое) ===');
  console.log(`пилюля статуса   ${n.pill.toFixed(2)}  НЕ сокращать: обрезка скрывала активную опасность (833120d)`);
  console.log(`SOS              ${n.sos.toFixed(2)}  НЕ сокращать: безопасность, min-width 44`);
  console.log(`иконки × 2       ${(n.icn * 2).toFixed(2)}  НЕ сокращать: §3 дизайн-языка`);
  console.log(`зазоры           ${gaps.toFixed(2)}`);
  console.log(`ИТОГО нужно      ${need.toFixed(2)}`);
  for (const vw of [360, 390, 412]) {
    const avail = vw - 28; // padding 14px × 2 (02.09)
    const d = need - avail;
    console.log(`  ${vw}px: доступно ${avail} → ${d > 0 ? `дефицит ${d.toFixed(2)}px` : 'сходится'}`);
  }
  await ctx.close();
}

// ── Инварианты по всем сочетаниям ─────────────────────────────────────────
console.log('\n=== ПРОВЕРКА (ширины × состояния пилюли) ===');
console.log('| vw | пилюля | иконка | SOS | высота шапки | переполнение | пилюля обрезана |');
console.log('|---:|---|---:|---:|---:|---|---|');
let failures = 0;
for (const width of WIDTHS) {
  for (const pill of PILLS) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const p = await ctx.newPage();
    await p.setContent(html(pill), { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    const m = await p.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const doc = document.documentElement;
      const pillEl = document.querySelector('#pill');
      return {
        icn: Math.min(r('#theme').width, r('#theme').height, r('#profile').width, r('#profile').height),
        sos: Math.min(r('#sos').width, r('#sos').height),
        barH: r('.topbar .in').height,
        over: doc.scrollWidth > doc.clientWidth,
        clipped: pillEl.scrollWidth > pillEl.clientWidth + 1,
      };
    });
    // 320px — крайний узкий: переполнение там известный долг (02.09), не нарушение.
    const bad = m.icn < MIN_TOUCH || m.sos < MIN_TOUCH || (m.over && width >= 360) || m.clipped;
    if (bad) failures++;
    console.log(`| ${width} | ${pill.text} | ${m.icn.toFixed(0)}${m.icn < MIN_TOUCH ? ' ✗' : ''} | ${m.sos.toFixed(0)}${m.sos < MIN_TOUCH ? ' ✗' : ''} | ${m.barH.toFixed(0)} | ${m.over ? 'ДА ✗' : 'нет'} | ${m.clipped ? 'ДА ✗' : 'нет'} |`);
    await ctx.close();
  }
}
await browser.close();

console.log(failures === 0
  ? '\nВсе инварианты соблюдены: зоны >= 44px, переполнения нет, статус читается целиком.'
  : `\nНАРУШЕНИЙ: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
