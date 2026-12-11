// @vitest-environment node
/**
 * Сторож на дизайн-линтер (`scripts/design-lint.mjs`, 12.12.2026).
 *
 * Линтер читает исходники `app/**` и `components/**` и ловит то, что DESIGN.md
 * запрещает текстом: стекло в элементах безопасности, 3D, сырой красный вне
 * тревог. Проверяется на фикстурах (строки), а не на живом репо: снимок
 * находок живёт в allowlist, и тест не должен краснеть от чужой правки вёрстки.
 * От живого репо берётся только то, что про сам линтер: allowlist читается,
 * у каждой записи есть причина, долг MapThreatChip записан.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  lintSource,
  stripComments,
  globToRegExp,
  matchesAny,
  applyAllowlist,
  allowlistProblems,
  buildAllowlist,
  cssBlurSelectors,
  SAFETY_GLOBS,
  LEVELS,
  ALLOWLIST_PATH,
} from '../../scripts/design-lint.mjs';

const lint = (file: string, text: string, rules?: string[]) => lintSource({ file, text, rules });
const rulesOf = (r: Array<{ rule: string }>) => r.map((x) => x.rule);

describe('design-lint: разбор текста', () => {
  it('комментарии не считаются, номера строк сохраняются', () => {
    const src = ['// perspective(10px)', '/* preserve-3d', ' perspective: 1 */', 'const a = 1; // rotateX(3deg)', 'x = "perspective(1px)";'].join('\n');
    const clean = stripComments(src);
    expect(clean.split('\n')).toHaveLength(5);
    expect(clean).not.toMatch(/preserve-3d/);
    expect(clean).not.toMatch(/rotateX/);
    expect(clean).toMatch(/perspective\(1px\)/); // строка-литерал — не комментарий
  });

  it('`//` в URL не режет строку', () => {
    expect(stripComments("const u = 'https://vedarai.ru/x'; // хвост")).toMatch(/https:\/\/vedarai\.ru\/x/);
  });

  it('glob: ** и точные пути, скобки [id] буквальные', () => {
    expect(globToRegExp('components/safety/**').test('components/safety/a/B.tsx')).toBe(true);
    expect(globToRegExp('app/catalog/tours/[id]/x.tsx').test('app/catalog/tours/[id]/x.tsx')).toBe(true);
    expect(globToRegExp('app/catalog/tours/[id]/x.tsx').test('app/catalog/tours/i/x.tsx')).toBe(false);
    expect(matchesAny('components/map/MapThreatChip.tsx', SAFETY_GLOBS)).toBe(true);
    expect(matchesAny('components/map/MapWeatherChip.tsx', SAFETY_GLOBS)).toBe(false);
  });
});

describe('L1: стекло в элементах безопасности (ошибка)', () => {
  it('ловит fx-glass-dense в файле безопасности', () => {
    const r = lint('components/map/MapThreatChip.tsx', '<div className="fx-glass-dense p-2">обстановка</div>');
    expect(rulesOf(r)).toContain('L1');
    expect(r.find((x) => x.rule === 'L1')?.level).toBe('error');
  });

  it('ловит backdrop-blur и backdropFilter в SOS и закрытиях', () => {
    expect(rulesOf(lint('components/shared/EmergencyAction.tsx', '<a className="backdrop-blur-md">SOS</a>', ['L1']))).toEqual(['L1']);
    expect(rulesOf(lint('components/routes/ClosureNotice.tsx', "style={{ backdropFilter: 'blur(8px)' }}", ['L1']))).toEqual(['L1']);
    expect(rulesOf(lint('components/tours/tour-safety-fold.css', '.a{-webkit-backdrop-filter:blur(4px)}', ['L1']))).toEqual(['L1']);
  });

  it('стекло вне безопасности разрешено (владелец, 11.12)', () => {
    expect(lint('components/home/Hero.tsx', '<div className="fx-glass backdrop-blur-md bg-[var(--bg-card)]" />', ['L1'])).toEqual([]);
  });

  it('элемент с data-emergency-action ловится и вне файлов безопасности', () => {
    const src = '<a\n  data-emergency-action\n  href="/sos"\n  className="fx-glass"\n>SOS</a>';
    expect(rulesOf(lint('components/home/Foo.tsx', src, ['L1']))).toEqual(['L1']);
    // соседний элемент со стеклом — не тот же тег
    const other = '<a data-emergency-action href="/sos">SOS</a>\n<div className="fx-glass" />';
    expect(lint('components/home/Foo.tsx', other, ['L1'])).toEqual([]);
  });

  it('строка с design-lint-allow и причиной пропускается; без причины — нет', () => {
    const ok = '<div className="fx-glass" /> {/* design-lint-allow: временно, #123 */}';
    expect(lint('components/safety/X.tsx', ok, ['L1'])).toEqual([]);
    const bad = '<div className="fx-glass" /> // design-lint-allow:';
    expect(rulesOf(lint('components/safety/X.tsx', bad, ['L1']))).toEqual(['L1']);
  });
});

describe('L2: у стекла есть сплошной запасной фон (предупреждение)', () => {
  const GOOD = `
.g { backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); background: rgba(0,0,0,.4); }
@supports not (backdrop-filter: blur(1px)) { .g { background: var(--bg-card); } }
@media (prefers-reduced-transparency: reduce) { .g { background: var(--bg-card); } }
`;
  it('css с обоими запасными блоками чист', () => {
    expect(lint('components/x/x.css', GOOD, ['L2'])).toEqual([]);
  });
  it('css без запасных блоков — одно предупреждение на класс', () => {
    const r = lint('components/x/x.css', '.g { backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }', ['L2']);
    expect(rulesOf(r)).toEqual(['L2']);
    expect(r[0].level).toBe('warn');
  });
  it('css: нет только одного из блоков', () => {
    const only = GOOD.replace(/@media[^\n]*\n/, '');
    expect(rulesOf(lint('components/x/x.css', only, ['L2']))).toEqual(['L2']);
  });
  it('внутри запасных блоков backdrop-filter сам не считается стеклом', () => {
    const css = '@media (prefers-reduced-transparency: reduce) { .g { backdrop-filter: blur(0); background: var(--bg-card); } }';
    expect(cssBlurSelectors(css).every((f) => f.inFallback)).toBe(true);
  });
  it('tailwind: backdrop-blur с полупрозрачным фоном — предупреждение, со сплошным — нет', () => {
    expect(rulesOf(lint('components/x/A.tsx', '<div className="backdrop-blur-md bg-black/40" />', ['L2']))).toEqual(['L2']);
    expect(lint('components/x/A.tsx', '<div className="backdrop-blur-md bg-[var(--bg-card)]" />', ['L2'])).toEqual([]);
    expect(lint('components/x/A.tsx', '<div className="backdrop-blur-md fx-glass" />', ['L2'])).toEqual([]);
  });
  it('hover:bg-… не считается запасным фоном', () => {
    expect(rulesOf(lint('components/x/A.tsx', '<b className="backdrop-blur-md hover:bg-[var(--bg-hover)] bg-[color-mix(in_srgb,var(--bg-card)_62%,transparent)]" />', ['L2']))).toEqual(['L2']);
  });
  it('инлайн backdropFilter с полупрозрачным фоном — предупреждение', () => {
    const src = "const s = {\n  background: 'color-mix(in srgb, var(--bg-card) 88%, transparent)',\n  backdropFilter: 'blur(18px)',\n};";
    expect(rulesOf(lint('components/x/A.tsx', src, ['L2']))).toEqual(['L2']);
  });
});

describe('L3: 3D (ошибка)', () => {
  it.each([
    ['css', 'components/x/a.css', '.a { transform-style: preserve-3d; }'],
    ['css', 'components/x/a.css', '.a { perspective: 800px; }'],
    ['tsx', 'components/x/A.tsx', "style={{ transform: 'rotateY(20deg)' }}"],
    ['tsx', 'components/x/A.tsx', "style={{ transform: 'translateZ(10px)' }}"],
    ['tsx', 'components/x/A.tsx', "style={{ transform: 'translate3d(0, 0, 5px)' }}"],
    ['tsx', 'components/x/A.tsx', "style={{ transform: 'perspective(500px) rotateX(10deg)' }}"],
    ['tw', 'components/x/A.tsx', '<div className="perspective-1000 rotate-x-12 transform-3d" />'],
  ])('ловит 3D (%s)', (_k, file, src) => {
    const r = lint(file, src, ['L3']);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x) => x.rule === 'L3' && x.level === 'error')).toBe(true);
  });
  it('плоские трансформации и translate3d без Z не трогает', () => {
    expect(lint('components/x/A.tsx', "style={{ transform: 'translate3d(0, 4px, 0) scale(1.02)' }}", ['L3'])).toEqual([]);
    expect(lint('components/x/A.tsx', '<div className="translate-y-1 rotate-3 transform-gpu" />', ['L3'])).toEqual([]);
    expect(lint('components/x/a.css', '.a { transform: translateZ(0); transform-style: flat; }', ['L3'])).toEqual([]);
  });
});

describe('L4: сырой красный вне безопасности (ошибка)', () => {
  it('ловит hex, rgb и tailwind', () => {
    expect(rulesOf(lint('components/gear/Form.tsx', "color: '#DC2626'", ['L4']))).toEqual(['L4']);
    expect(rulesOf(lint('components/gear/Form.tsx', "boxShadow: '0 0 0 rgba(220, 38, 38, .2)'", ['L4']))).toEqual(['L4']);
    const tw = lint('components/gear/Form.tsx', '<p className="text-red-600 bg-red-50 border-red-200" />', ['L4']);
    expect(tw).toHaveLength(3);
  });
  it('в файлах безопасности и в определениях токенов красный разрешён', () => {
    expect(lint('components/routes/ClosureNotice.tsx', "color: '#B03A2E'", ['L4'])).toEqual([]);
    expect(lint('app/globals.css', '--danger: #B91C1C;', ['L4'])).toEqual([]);
    expect(lint('app/m/miniapp.css', '--vm-sos: #dc2626;', ['L4'])).toEqual([]);
  });
  it('токен var(--danger) красным литералом не считается', () => {
    expect(lint('components/gear/Form.tsx', '<p className="text-[var(--danger)]" />', ['L4'])).toEqual([]);
  });
});

describe('L5–L8: предупреждения', () => {
  it('L5: сырой hex в компоненте; в файле токенов и в якорях — нет', () => {
    expect(rulesOf(lint('components/x/A.tsx', "const c = '#123abc';", ['L5']))).toEqual(['L5']);
    expect(rulesOf(lint('components/x/A.tsx', '<div className="bg-[#fff]" />', ['L5']))).toEqual(['L5']);
    expect(lint('app/globals.css', ':root { --a: #123abc; }', ['L5'])).toEqual([]);
    expect(lint('components/x/A.tsx', '<a href="#abc">к якорю</a>', ['L5'])).toEqual([]);
    expect(lint('components/x/A.tsx', 'const s = "&#39;"; // #123abc', ['L5'])).toEqual([]);
  });
  it('L5: цвета из allowlist токен-гейта пропускаются', () => {
    const r = lintSource({ file: 'components/x/A.tsx', text: "c='#0f172a'", allowedColors: new Set(['#0f172a']), rules: ['L5'] });
    expect(r).toEqual([]);
  });
  it('L6: числа без tabular-nums на числовом экране', () => {
    expect(rulesOf(lint('components/weather/W.tsx', '<span>12:30 · 5°</span>', ['L6']))).toEqual(['L6']);
    expect(lint('components/weather/W.tsx', '<span className="tabular-nums">12:30 · 5°</span>', ['L6'])).toEqual([]);
    expect(lint('components/home/H.tsx', '<span>12:30</span>', ['L6'])).toEqual([]); // не числовой экран
  });
  it('L6: tabular-nums в подключённом css засчитывается', () => {
    const r = lintSource({
      file: 'components/flights/F.tsx',
      text: "import './f.css';\n<b>12:30</b>",
      siblingCss: () => '.t { font-variant-numeric: tabular-nums; }',
      rules: ['L6'],
    });
    expect(r).toEqual([]);
  });
  it('L7: вторая главная кнопка в файле страницы', () => {
    const src = '<button className="ds-btn ds-btn-primary">A</button>\n<button className="ds-btn-primary">B</button>';
    const r = lint('app/x/page.tsx', src, ['L7']);
    expect(rulesOf(r)).toEqual(['L7']);
    expect(r[0].line).toBe(2);
    expect(lint('components/x/Card.tsx', src, ['L7'])).toEqual([]); // не файл страницы
  });
  it('L8: второй <h1> в файле страницы', () => {
    const src = '<h1>A</h1>\n{x && <h1 className="a">B</h1>}';
    expect(rulesOf(lint('app/x/page.tsx', src, ['L8']))).toEqual(['L8']);
    expect(lint('app/x/page.tsx', '<h1>A</h1><header />', ['L8'])).toEqual([]);
  });
  it('уровни: L1, L3, L4 — ошибки; остальные — предупреждения', () => {
    expect(LEVELS).toEqual({ L1: 'error', L2: 'warn', L3: 'error', L4: 'error', L5: 'warn', L6: 'warn', L7: 'warn', L8: 'warn' });
  });
});

describe('allowlist: храповик', () => {
  const f = (file: string, line: number, rule = 'L4') => ({ file, line, rule, level: LEVELS[rule as keyof typeof LEVELS], text: 't' });
  const allowlist = { rules: { L4: { reason: 'снимок', files: { 'a.tsx': 2, 'b.tsx': { count: 1, reason: 'свой' } } } } };

  it('в пределах числа — известные, сверх — новые', () => {
    const { known, fresh } = applyAllowlist([f('a.tsx', 1), f('a.tsx', 2), f('a.tsx', 3), f('c.tsx', 1)], allowlist);
    expect(known).toHaveLength(2);
    expect(fresh.map((x: { file: string; line: number }) => `${x.file}:${x.line}`)).toEqual(['a.tsx:3', 'c.tsx:1']);
  });
  it('устаревшие записи (в коде стало меньше) подсказываются', () => {
    const { stale } = applyAllowlist([f('a.tsx', 1)], allowlist);
    expect(stale).toEqual(expect.arrayContaining([{ rule: 'L4', file: 'a.tsx', allowed: 2, have: 1 }]));
  });
  it('запись без причины или с нулём — проблема', () => {
    expect(allowlistProblems({ rules: { L4: { files: { 'a.tsx': 1 } } } })).toHaveLength(1);
    expect(allowlistProblems({ rules: { L4: { reason: 'x', files: { 'a.tsx': 0 } } } })).toHaveLength(1);
    expect(allowlistProblems({ rules: { L9: { reason: 'x', files: {} } } })).toHaveLength(1);
    expect(allowlistProblems(allowlist)).toEqual([]);
  });
  it('снимок сохраняет прежние причины и считает находки', () => {
    const next = buildAllowlist([f('a.tsx', 1), f('a.tsx', 2), f('b.tsx', 1)], allowlist);
    expect(next.rules.L4.files['a.tsx']).toBe(2);
    expect(next.rules.L4.files['b.tsx']).toEqual({ count: 1, reason: 'свой' });
    expect(next.rules.L4.reason).toBe('снимок');
  });
});

describe('живой allowlist', () => {
  const allowlist = JSON.parse(readFileSync(join(process.cwd(), ALLOWLIST_PATH), 'utf-8'));
  it('читается, у каждой записи есть причина', () => {
    expect(allowlistProblems(allowlist)).toEqual([]);
  });
  it('MapThreatChip записан как долг, ждущий решения владельца', () => {
    const v = allowlist.rules.L1.files['components/map/MapThreatChip.tsx'];
    expect(v).toBeGreaterThanOrEqual(1);
    expect(allowlist.rules.L1.reason).toMatch(/долг/i);
    // L1 — это и есть единственное известное стекло на безопасности
    expect(Object.keys(allowlist.rules.L1.files)).toEqual(['components/map/MapThreatChip.tsx']);
  });
  it('3D в снимке нет: правило стартует чистым', () => {
    expect(allowlist.rules.L3).toBeUndefined();
  });
});
