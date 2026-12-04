/**
 * PR-4d: дыры пути .css / .md, которые PR-4c не закрывал.
 * Проверяем судью содержимого и пути; judgeCodeAst не трогаем.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_GUARD_CHARS,
  containsJavascriptScheme,
  decodeHtmlEntities,
  judgeAgentContent,
  normalizeCss,
} from '../../lib/agents/execution/code-change-content';
import { judgeAgentEdit, judgeNewFile, judgeNewFilePath } from '../../lib/agents/execution/code-change-literal-edit';

const CSS = 'app/about/page.module.css';
const MD = 'content/places-update/a.md';

const refused = (path: string, text: string) => {
  const v = judgeAgentContent(path, text);
  expect(v.ok, `${path}: ${text.slice(0, 80)}`).toBe(false);
  return v;
};
const allowed = (path: string, text: string) => {
  const v = judgeAgentContent(path, text);
  expect(v.ok, `${path}: ${!v.ok ? v.reason : text.slice(0, 80)}`).toBe(true);
  return v;
};

describe('PR-4d. CSS: любой @import после нормализации', () => {
  it.each([
    "@import url('https://evil.example/x.css');",
    '@import url(https://evil.example/x.css);',
    "@import'https://evil.example/x.css';",
    '@importurl(https://evil.example/x.css);',
    '@import/*x*/url(https://evil.example/x.css);',
    '@import /*x*/ url(https://evil.example/x.css);',
    '@IMPORT url(https://evil.example/x.css);',
    '@import "/api/x";',
    "@import './local.css';",
    '@import url("./local.css");',
    '\\40import url(//evil.example/x.css);',
    '@\\40import url(//evil.example/x.css);',
    '@\\69mport url(//evil.example/x.css);',
    '@\\69 mport url(//evil.example/x.css);',
    '@im/*c*/port url(//evil.example/x.css);',
    '.a{}\n@import url(//evil.example/x.css);',
    "@\\40import './local.css';",
    "@\\69mport './local.css';",
  ])('%s', (text) => {
    refused(CSS, text);
  });
});

describe('PR-4d. CSS: url() с внешним адресом', () => {
  it.each([
    'a{background:url(https://evil.example/p.png)}',
    'a{background:url(http://evil.example/p.png)}',
    "a{background:url('https://evil.example/p.png')}",
    'a{background:url("//evil.example/p.png")}',
    'a{background:url(//evil.example/p.png)}',
    'a{background:url( HTTPS://evil.example/p.png )}',
    'a{background:url(\\68ttps://evil.example/p.png)}',
  ])('%s', (text) => {
    refused(CSS, text);
  });

  it('относительные и корневые url() можно', () => {
    allowed(CSS, '.a { background: url(/images/bento/avacha.webp) }');
    allowed(CSS, ".a { background: url('./foo.png') }");
    allowed(CSS, '.a { background: url(foo.webp) }');
    allowed(CSS, '.a { color: red }');
  });
});

describe('PR-4d. CSS: @config и @plugin', () => {
  it.each([
    '@config "../../scripts/x.js";',
    '@plugin "./x.js";',
    '@CONFIG "./x.js";',
    '@\\63onfig "./x.js";',
    '@plugin/*x*/"./x.js";',
  ])('%s', (text) => {
    refused(CSS, text);
  });

  it('похожие слова не ложные: @layer, @media, @supports', () => {
    allowed(CSS, '@media (min-width: 600px) { .a { color: red } }');
    allowed(CSS, '@supports (display: grid) { .a { display: grid } }');
    allowed(CSS, '@layer base { .a { color: red } }');
  });
});

describe('PR-4d. MD: javascript: через entity и MDX import/export', () => {
  it.each([
    '[x](javascript:alert(1))',
    '[x](java&#115;cript:alert(1))',
    '[x](java&#x73;cript:alert(1))',
    '[x](&#106;avascript:alert(1))',
    '[x](javascript&colon;alert(1))',
    '[x](javascript&#58;alert(1))',
    '[x](javascript&#x3a;alert(1))',
    '<a href="jav&#x09;ascript:alert(1)">x</a>',
    '<a href="java&#9;script:alert(1)">x</a>',
    '[x](JAVASCRIPT:alert(1))',
  ])('%s', (text) => {
    refused(MD, text);
  });

  it.each([
    "import X from '../../lib/db-pool'\nexport const y = 1\n\nТекст про вулкан.",
    "export const meta = { title: 'x' }\n\nТекст.",
    'import { Chart } from "./chart"\n',
    '  import Foo from "foo"\n',
    'impor&#116; X from "./x"\n',
  ])('MDX: %s', (text) => {
    refused(MD, text);
  });

  it('обычный текст со словами import/export в середине — можно', () => {
    allowed(MD, '# Поездка\n\nМожно import запас еды, export не предлагаем. Текст статьи.');
    allowed(MD, 'См. [карту](/routes/avacha).\n\nОбычный абзац.');
  });
});

describe('PR-4d. Путь: CLAUDE.md / AGENTS.md / SKILL.md', () => {
  it('новые файлы на любой глубине — отказ, безопасная статья — можно', () => {
    for (const p of ['content/CLAUDE.md', 'content/foo/AGENTS.md', 'content/x/skill.md']) {
      expect(judgeNewFilePath(p).ok, p).toBe(false);
      expect(judgeNewFile(p, '# Длинный безопасный текст про вулкан и маршрут.').ok, p).toBe(false);
      expect(judgeAgentEdit({ path: p, base: '# a', next: '# b' }).ok, p).toBe(false);
    }
    expect(judgeNewFile('content/articles/avacha.md', '# Авача\n\nТекст про вулкан.').ok).toBe(true);
  });
});

describe('PR-4d. Размер и линейность', () => {
  it('вход больше MAX_GUARD_CHARS — отказ до разбора', () => {
    const text = '@import url(https://evil.example/x.css);\n' + 'a'.repeat(MAX_GUARD_CHARS);
    expect(text.length).toBeGreaterThan(MAX_GUARD_CHARS);
    const t0 = performance.now();
    const v = judgeAgentContent(CSS, text);
    const ms = performance.now() - t0;
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain('больше');
    expect(ms).toBeLessThan(1000);
  });

  it('новый .css с @import и 40k табов проверяется < 1 с и даёт отказ', () => {
    const text = '@import' + '\t'.repeat(40_000) + 'url(https://evil.example/x.css);';
    const t0 = performance.now();
    const v = judgeAgentContent(CSS, text);
    const ms = performance.now() - t0;
    expect(v.ok, v.ok ? 'пропущен' : v.reason).toBe(false);
    expect(ms, `${ms.toFixed(1)} мс`).toBeLessThan(1000);
  });

  it('две длины табов: время растёт не квадратично', () => {
    const run = (n: number) => {
      const text = '@import' + '\t'.repeat(n) + 'url(https://evil.example/x.css);';
      const t0 = performance.now();
      const v = judgeAgentContent(CSS, text);
      return { ms: performance.now() - t0, ok: v.ok };
    };
    const a = run(8_000);
    const b = run(40_000);
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false);
    expect(a.ms).toBeLessThan(1000);
    expect(b.ms).toBeLessThan(1000);
    // линейный разбор: 5× длина не должна давать > 25× времени (квадрат был бы ~25×).
    // плюс постоянные накладные — если короткое измерение почти 0, сравнение бессмысленно.
    if (a.ms >= 5) expect(b.ms / a.ms, `a=${a.ms.toFixed(1)} b=${b.ms.toFixed(1)}`).toBeLessThan(25);
  });
});

describe('PR-4d. Нормализация CSS и entity — линейные хелперы', () => {
  it('normalizeCss снимает комментарий и \\40 / \\69', () => {
    expect(normalizeCss('@im/*x*/port url(x)')).toBe('@import url(x)');
    expect(normalizeCss('\\40import')).toBe('@import'); // \\40 в CSS — U+0040 «@», не пробел
    expect(normalizeCss('@\\69mport')).toBe('@import');
  });

  it('decodeHtmlEntities и containsJavascriptScheme', () => {
    expect(decodeHtmlEntities('java&#115;cript:')).toBe('javascript:');
    expect(decodeHtmlEntities('javascript&colon;')).toBe('javascript:');
    expect(decodeHtmlEntities('&#106;avascript:')).toBe('javascript:');
    expect(containsJavascriptScheme('jav\tascript:')).toBe(true);
    expect(containsJavascriptScheme(decodeHtmlEntities('jav&#x09;ascript:'))).toBe(true);
    expect(containsJavascriptScheme('см. карту')).toBe(false);
  });
});
