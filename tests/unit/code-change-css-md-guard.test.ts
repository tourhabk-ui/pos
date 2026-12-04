/**
 * PR-4d, круг 2: стили под правилом кода; .md — entity-javascript: и
 * регистрозависимый MDX import/export; файлы инструкций агента на любой глубине.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_GUARD_CHARS,
  STYLE_EDIT_FORBIDDEN,
  containsJavascriptScheme,
  decodeHtmlEntities,
  judgeAgentContent,
} from '../../lib/agents/execution/code-change-content';
import { judgeAgentEdit, judgeNewFile, judgeNewFilePath } from '../../lib/agents/execution/code-change-literal-edit';

const CSS = 'app/about/page.module.css';
const MD = 'content/places-update/a.md';

const refusedContent = (path: string, text: string) => {
  const v = judgeAgentContent(path, text);
  expect(v.ok, `${path}: ${text.slice(0, 80)}`).toBe(false);
  return v;
};

const allowedMd = (text: string) => {
  const v = judgeAgentContent(MD, text);
  expect(v.ok, `${!v.ok ? v.reason : text.slice(0, 80)}`).toBe(true);
  return v;
};

describe('PR-4d круг 2. Стили: любой контент — отказ, побайтное равенство — не правка', () => {
  const readerCss: [string, string][] = [
    ["@importurl(https://evil.example/x.css);", 'importurl'],
    ["@import/*x*/url(//evil.example/x.css);", 'import comment'],
    ["\\40import url(//evil.example/x.css);", '\\40import'],
    ["@\\69mport 'x.css';", '@\\69mport'],
    ["@import './local.css';", 'import local'],
    ["@IMPORT 'x.css';", '@IMPORT'],
    ["@im/**/port 'x.css';", '@im/**/port'],
    ["@\\000069mport 'x.css';", '@\\000069mport'],
    ["a{background:url(https://evil.example/p.png)}", 'url https'],
    ["a{background:url(//evil.example/p.png)}", 'url //'],
    ["a{background:url(\\2f\\2f evil.example/p.png)}", 'url \\2f\\2f'],
    ['a{background:URL( "HTTPS://evil.example/p.png" )}', 'url HTTPS'],
    ["a{background:url(/images/x.webp)}", 'url local (раньше ок)'],
    ["@config './tailwind.config.js';", '@config'],
    ["@plugin './evil.js';", '@plugin'],
    ["@\\70lugin './evil.js';", '@\\70lugin'],
    [".btn{color:#fff;background:#0a0;padding:4px 8px}\n@media (max-width:600px){.btn{padding:2px}}\n", 'ordinary'],
    ["@font-face{font-family:X;src:url('/fonts/x.woff2') format('woff2')}", '@font-face local'],
    ["a{background:url(data:image/svg+xml;base64,AAAA)}", 'data: url'],
    ['a{content:"/*"}\nb{background:url(https://evil.example/p.png)}\nc{content:"*/"}\n', '/* in string hides url'],
    ['@charset "/*";\n@import url(//evil.example/x.css);\na{content:"*/"}\n', '/* in string hides @import'],
    ['a{content:"/*"}\nb{width:expression(alert(1))}\nc{content:"*/"}\n', '/* hides expression'],
    ['a{content:"/*"}\nb{background:url(javascript:alert(1))}\nc{content:"*/"}\n', '/* hides javascript:'],
    ['a{content:"/*"}\nb{behavior:url(x.htc)}\nc{content:"*/"}\n', '/* hides behavior'],
    ['a{content:"/*"}\nb{-moz-binding:url(x.xml#a)}\nc{content:"*/"}\n', '/* hides -moz-binding'],
    ['a{content:"/*"}\n@plugin "./evil.js";\nc{content:"*/"}\n', '/* hides @plugin'],
    ["a{background:url(\\5c\\5c evil.example/p.png)}", 'url \\5c\\5c'],
    ['a{background:url("/\\5c evil.example/p.png")}', 'url /\\5c'],
    ['a{background:url("/\\9/evil.example/p.png")}', 'url tab in //'],
    ['a{background:url("h\\9ttps://evil.example/p.png")}', 'url h\\9ttps'],
    ['a{background:url("\\1//evil.example/p.png")}', 'url leading C0'],
    ["a{background:url(http:evil.example/p.png)}", 'url http:host'],
    ['a{background:url("https:\\5c\\5c evil.example/p.png")}', 'url https:\\5c\\5c'],
    ['a{background-image:image-set("https://evil.example/p.png" 1x)}', 'image-set'],
    ['a{background-image:-webkit-image-set("//evil.example/p.png" 1x)}', '-webkit-image-set'],
    ["a{background:u\\72l(//evil.example/p.png)}", 'u\\72l'],
    ["@font-face{font-family:X;src:url(https://evil.example/f.woff2)}", 'ext font'],
    ['.a { color: red }', 'plain rule'],
  ];

  it.each(readerCss)('%s', (text, _name) => {
    const v = refusedContent(CSS, text);
    expect(v.ok === false && v.reason).toContain(STYLE_EDIT_FORBIDDEN);
  });

  it('другие расширения стилей тоже отказ', () => {
    for (const p of ['app/a/x.scss', 'app/a/x.sass', 'app/a/x.less', 'app/a/x.pcss', 'styles/x.css']) {
      expect(judgeAgentContent(p, '.a{color:red}').ok, p).toBe(false);
      expect(judgeNewFilePath(p).ok, p).toBe(false);
      const v = judgeNewFile(p, '.a{color:red}');
      expect(v.ok, p).toBe(false);
      if (!v.ok) expect(v.reason).toContain(STYLE_EDIT_FORBIDDEN);
    }
  });

  it('существующий стиль: те же байты — ok; любое отличие — отказ с точной формулировкой', () => {
    const body = '.a { color: red }';
    expect(judgeAgentEdit({ path: CSS, base: body, next: body })).toEqual({ ok: true });
    const v = judgeAgentEdit({ path: CSS, base: body, next: body + ' ' });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe(STYLE_EDIT_FORBIDDEN);
  });
});

describe('PR-4d круг 2. MD: javascript: через entity и регистрозависимый MDX', () => {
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
    '[x](&#0000106;avascript:alert(1))',
    '[x](java&Tab;script:alert(1))',
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
  ])('%s', (text) => {
    refusedContent(MD, text);
  });

  it.each([
    "import X from '../../lib/db-pool'\nexport const y = 1\n\nТекст про вулкан.",
    "export const meta = { title: 'x' }\n\nТекст.",
    'import { Chart } from "./chart"\n',
    '  import Foo from "foo"\n',
    'impor&#116; X from "./x"\n',
  ])('MDX lowercase: %s', (text) => {
    refusedContent(MD, text);
  });

  it('проза Import/Export с заглавной — можно (MDX читает только строчные)', () => {
    allowedMd('Import duties apply.\n');
    allowedMd('Export of fish is limited.\n');
    allowedMd('Import duties apply to drones.\n');
    allowedMd('# Поездка\n\nМожно import запас еды, export не предлагаем. Текст статьи.');
    allowedMd('См. [карту](/routes/avacha).\n\nОбычный абзац.');
  });

  it('двойное кодирование entity не считается javascript:', () => {
    allowedMd('[x](&amp;#106;avascript:alert(1))\n');
  });
});

describe('PR-4d круг 2. Путь: файлы инструкций агента', () => {
  it('новые имена на любой глубине — отказ, обычная статья — можно', () => {
    for (const p of [
      'content/CLAUDE.md', 'content/foo/AGENTS.md', 'content/x/skill.md',
      'content/x/AGENT.md', 'content/x/GEMINI.md', 'content/x/.cursorrules', 'content/x/.windsurfrules',
    ]) {
      expect(judgeNewFilePath(p).ok, p).toBe(false);
      expect(judgeNewFile(p, '# Длинный безопасный текст про вулкан и маршрут.').ok, p).toBe(false);
      expect(judgeAgentEdit({ path: p, base: '# a', next: '# b' }).ok, p).toBe(false);
    }
    expect(judgeNewFile('content/articles/avacha.md', '# Авача\n\nТекст про вулкан.').ok).toBe(true);
  });
});

describe('PR-4d круг 2. Размер и линейность', () => {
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

  it('стиль любого размера под лимитом отказывается быстро', () => {
    const text = '.a{color:red}' + '\t'.repeat(40_000);
    const t0 = performance.now();
    const v = judgeAgentContent(CSS, text);
    const ms = performance.now() - t0;
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain(STYLE_EDIT_FORBIDDEN);
    expect(ms, `${ms.toFixed(1)} мс`).toBeLessThan(1000);
  });

  it('.md: \';url(x\' × N проверяется линейно и < 1 с', () => {
    const run = (n: number) => {
      const text = ';url(x'.repeat(n);
      const t0 = performance.now();
      const v = judgeAgentContent(MD, text.slice(0, MAX_GUARD_CHARS));
      return { ms: performance.now() - t0, ok: v.ok };
    };
    const a = run(5_000);
    const b = run(20_000);
    expect(a.ms).toBeLessThan(1000);
    expect(b.ms).toBeLessThan(1000);
    if (a.ms >= 5) expect(b.ms / a.ms, `a=${a.ms.toFixed(1)} b=${b.ms.toFixed(1)}`).toBeLessThan(25);
  });
});

describe('PR-4d круг 2. entity-хелперы для .md', () => {
  it('decodeHtmlEntities и containsJavascriptScheme', () => {
    expect(decodeHtmlEntities('java&#115;cript:')).toBe('javascript:');
    expect(decodeHtmlEntities('javascript&colon;')).toBe('javascript:');
    expect(decodeHtmlEntities('&#106;avascript:')).toBe('javascript:');
    expect(containsJavascriptScheme('jav\tascript:')).toBe(true);
    expect(containsJavascriptScheme(decodeHtmlEntities('jav&#x09;ascript:'))).toBe(true);
    expect(containsJavascriptScheme('см. карту')).toBe(false);
  });
});
