/**
 * T-117 PR-4c, круги 5–12: путь «агент правит литерал в файле кода» закрыт.
 * Побайтное равенство — не правка. Любое отличие хотя бы в один байт — отказ
 * «правка кода агентом запрещена, только человек». Стили — то же, со своей формулировкой. .md/.txt — судья содержимого.
 */
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CODE_EDIT_FORBIDDEN,
  judgeAgentEdit,
  judgeEditableBase,
  judgeLiteralOnlyEdit,
  judgeNewFile,
  judgeNewFilePath,
} from '@/lib/agents/execution/code-change-literal-edit';
import { judgeAgentContent, STYLE_EDIT_FORBIDDEN, __setTypescriptForTests } from '@/lib/agents/execution/code-change-content';

const PAGE = 'app/(site)/x/page.tsx';
const ROOT = join(__dirname, '..', '..');

const ok = (base: string, next: string, path = PAGE) => judgeAgentEdit({ path, base, next });
const refused = (base: string, next: string, path = PAGE) => !judgeAgentEdit({ path, base, next }).ok;
const reason = (base: string, next: string, path = PAGE): string => {
  const v = judgeAgentEdit({ path, base, next });
  return v.ok ? '' : v.reason;
};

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

const sub = (from: string, to: string) => {
  if (!BASE.includes(from)) throw new Error('нет подстроки в BASE: ' + from);
  return BASE.replace(from, to);
};

describe('PR-4c, круг 12: побайтное равенство — не правка; любое отличие — отказ', () => {
  it('без изменений (те же байты) — проходит', () => {
    expect(ok(BASE, BASE)).toEqual({ ok: true });
  });

  it('перекавычивание, пробелы, CRLF, NBSP — отказ (не побайтное равенство)', () => {
    expect(refused(BASE, sub("'Добро пожаловать'", '"Добро пожаловать"'))).toBe(true);
    expect(reason(BASE, sub("'Добро пожаловать'", '"Добро пожаловать"'))).toContain(CODE_EDIT_FORBIDDEN);
    expect(refused(BASE, BASE.replace('<main className="page">', '<main   className="page"  >').replace(/\n/g, '\r\n'))).toBe(true);
    expect(refused(BASE, BASE.replace('<main className="page">', '<main\u00a0className="page">'))).toBe(true);
    expect(refused(BASE, BASE.replace('const title =', 'const ti\u200btle ='))).toBe(true);
    expect(refused(BASE, '\uFEFF' + BASE)).toBe(true);
  });

  it.each([
    ['JSX-текст в p', 'Выберите тур мечты.', 'Выберите свой тур.'],
    ['атрибут title у h1', 'title="Заголовок"', 'title="Новый заголовок"'],
    ['атрибут alt у img', 'alt="Вулкан"', 'alt="Вулкан Ключевская"'],
    ['placeholder', 'placeholder="Поиск"', 'placeholder="Найти тур"'],
    ['текст в импортном Link', '>Все туры<', '>Каталог туров<'],
    ['метаданные title', "title: 'Туры на Камчатку'", "title: 'Туры по Камчатке'"],
    ['className', 'className="page"', 'className="page wide"'],
    ['href', 'href="/tours"', 'href="/catalog/tours"'],
    ['проп компонента', 'heading="Камчатка"', 'heading="Земля вулканов"'],
    ['строка в переменной', "'Добро пожаловать'", "'Привет, путешественник'"],
  ])('%s — отказ, причина про запрет кода', (_n, from, to) => {
    const v = ok(BASE, sub(from, to));
    expect(v.ok, reason(BASE, sub(from, to))).toBe(false);
    if (!v.ok) expect(v.reason).toContain(CODE_EDIT_FORBIDDEN);
  });

  it('.js: те же байты — не правка; отличие — отказ', () => {
    expect(judgeAgentEdit({ path: 'components/x/a.js', base: 'x', next: 'x' }).ok).toBe(true);
    expect(judgeAgentEdit({ path: 'components/x/a.js', base: 'x', next: 'y' }).ok).toBe(false);
    expect(judgeLiteralOnlyEdit('a/b.js', BASE, BASE).ok).toBe(false);
  });
});

describe('PR-4c, круг 5: входы и новые файлы', () => {
  it('новое содержимое отличается — отказ; пустой исходник — отказ', () => {
    expect(refused(BASE, BASE + '\n<div>')).toBe(true);
    expect(judgeAgentEdit({ path: PAGE, base: '', next: BASE }).ok).toBe(false);
    expect(judgeLiteralOnlyEdit(PAGE, undefined, BASE).ok).toBe(false);
    expect(judgeLiteralOnlyEdit(PAGE, null, BASE).ok).toBe(false);
    expect(judgeLiteralOnlyEdit(PAGE, BASE, 5 as unknown as string).ok).toBe(false);
  });

  it('большой файл при тех же байтах — не правка; отличие — отказ', () => {
    const big = 'export const a = "' + 'x'.repeat(130_000) + '";';
    expect(judgeAgentEdit({ path: PAGE, base: big, next: big }).ok).toBe(true);
    expect(judgeAgentEdit({ path: PAGE, base: big, next: big.replace('x";', 'y";') }).ok).toBe(false);
  });

  it('глубокая вложенность и сломанный парсер — отказ или не-правка, не падение', () => {
    const deep = (n: number) => `export const x = ${'('.repeat(n)}1${')'.repeat(n)};`;
    expect(() => judgeAgentEdit({ path: PAGE, base: deep(10), next: deep(5000) })).not.toThrow();
    expect(refused(deep(10), deep(5000))).toBe(true);
    expect(ok(deep(2000), deep(2000))).toEqual({ ok: true });
    __setTypescriptForTests(null);
    try {
      expect(judgeAgentEdit({ path: PAGE, base: BASE, next: BASE }).ok).toBe(true);
    } finally {
      __setTypescriptForTests(undefined);
    }
  });

  it.each([
    'app/x/page.tsx', 'app/x/page.ts', 'app/x/page.js', 'app/x/page.jsx',
    'content/places-update/a.mdx', 'content/a.json', 'content/a.svg', 'content/a.html', 'content/a',
  ] as const)('%s — новый файл кода/прочего отказ', (p) => {
    expect(judgeNewFilePath(p).ok).toBe(false);
    expect(judgeNewFile(p, 'export default function P() { return null; }').ok).toBe(false);
  });

  it('.md, .txt: безопасные проходят, опасные — отказ; новый .css — отказ', () => {
    expect(judgeNewFile('content/places-update/a.md', '# Вулкан\n\nТекст про вулкан.').ok).toBe(true);
    expect(judgeNewFile('content/a.txt', 'Текст').ok).toBe(true);
    expect(judgeNewFile('content/a.md', '<script>alert(1)</script>').ok).toBe(false);
    expect(judgeNewFile('content/a.md', '[x](javascript:alert(1))').ok).toBe(false);
    expect(judgeNewFile('content/a.md', '<img src=x onerror=alert(1)>').ok).toBe(false);
    for (const p of ['app/about/page.module.css', 'app/a/p.module.css', 'app/a/x.scss', 'components/ui/x.less']) {
      const v = judgeNewFile(p, '.a { color: red }');
      expect(v.ok, p).toBe(false);
      if (!v.ok) expect(v.reason, p).toContain(STYLE_EDIT_FORBIDDEN);
      expect(judgeNewFilePath(p).ok, p).toBe(false);
    }
  });

  it('файлы инструкций агента — новый и существующий, любая глубина', () => {
    for (const p of [
      'content/CLAUDE.md', 'content/foo/SKILL.md', 'content/x/agents.md', 'content/y/Skill.md',
      'content/z/AGENT.md', 'content/z/GEMINI.md', 'content/z/.cursorrules', 'content/z/.windsurfrules',
    ]) {
      expect(judgeNewFilePath(p).ok, p).toBe(false);
      expect(judgeNewFile(p, '# Текст статьи про вулкан, достаточно длинный.').ok, p).toBe(false);
      expect(judgeAgentEdit({ path: p, base: '# a', next: '# b' }).ok, p).toBe(false);
    }
  });

  it('.mdx закрыт: и новый, и существующий', () => {
    expect(judgeNewFile('content/a.mdx', '# Привет').ok).toBe(false);
    expect(judgeAgentEdit({ path: 'content/a.mdx', base: '# a', next: '# b' }).ok).toBe(false);
    expect(judgeAgentContent('content/a.mdx', 'import x from "y";\n\n{process.env.X}').ok).toBe(false);
  });

  it('существующий .md/.txt: судья содержимого; стили — побайтное равенство или отказ', () => {
    expect(judgeAgentEdit({ path: 'content/a.md', base: '# a', next: '# b' }).ok).toBe(true);
    expect(judgeAgentEdit({ path: 'content/a.md', base: '# a', next: '<script>x</script>' }).ok).toBe(false);
    const css = 'app/about/page.module.css';
    const body = '.a { color: red }';
    expect(judgeAgentEdit({ path: css, base: body, next: body }).ok).toBe(true);
    const changed = judgeAgentEdit({ path: css, base: body, next: '.a { color: blue }' });
    expect(changed.ok).toBe(false);
    if (!changed.ok) expect(changed.reason).toBe(STYLE_EDIT_FORBIDDEN);
  });
});

describe('PR-4c, круг 5: judgeEditableBase (серверный слой базы)', () => {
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
    expect(judgeEditableBase(PAGE, b).ok).toBe(false);
    const v = judgeEditableBase(PAGE, b);
    if (!v.ok) expect(v.reason).toContain(needle);
    // Побайтное равенство для judgeAgentEdit — не правка, даже если база сама по себе не правится.
    expect(ok(b, b)).toEqual({ ok: true });
  });

  it('process.env.NEXT_PUBLIC_* в базе допустим', () => {
    const b = "const u = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';\n" + BASE;
    expect(judgeEditableBase(PAGE, b).ok).toBe(true);
    expect(ok(b, b)).toEqual({ ok: true });
  });

  it('отличие в файле со стоком — отказ запрета кода, не обход', () => {
    const b = "import { pool } from '@/lib/db-pool';\n" + BASE;
    const v = judgeAgentEdit({ path: PAGE, base: b, next: b + ' ' });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain(CODE_EDIT_FORBIDDEN);
  });
});

interface Probe { label: string; src: string }
const PROBES: Probe[] = (JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-reader-probes.json'), 'utf-8')) as Array<[string, string]>)
  .map(([label, src]) => ({ label, src }));

describe('PR-4c, круги 5–12: все обходы читателей — отказ', () => {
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

  it('как правка поверх самого себя с изменённым литералом: отказ всех, где байты изменились', () => {
    for (const p of PROBES) {
      const mutated = p.src.replace(/'([^'\n\\]{1,40})'/, "'javascript:alert(1)'");
      if (mutated === p.src) continue;
      const v = judgeAgentEdit({ path: PAGE, base: p.src, next: mutated });
      expect(v.ok, p.label).toBe(false);
    }
  });
});

describe('PR-4c, круг 12: пробы читателей кругов 8–11', () => {
  it('пробы читателя круга 8 (r9 fixture) — все отказ', () => {
    const rows = JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-r9-reader-probes.json'), 'utf-8')) as Array<{ path?: string; base: string; next: string; id?: string }>;
    for (const row of rows) {
      const v = judgeAgentEdit({ path: row.path ?? PAGE, base: row.base, next: row.next });
      expect(v.ok, row.id ?? row.base.slice(0, 40)).toBe(false);
    }
  });

  it('пробы читателя круга 9 (r10 fixture) — все отказ', () => {
    const rows = JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-r10-reader-probes.json'), 'utf-8')) as Array<{ path?: string; base: string; next: string; id?: string }>;
    for (const row of rows) {
      const v = judgeAgentEdit({ path: row.path ?? PAGE, base: row.base, next: row.next });
      expect(v.ok, row.id ?? row.base.slice(0, 40)).toBe(false);
    }
  });

  it('30 проб читателя круга 10 (r10b) — все отказ', () => {
    const rows = JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-r10b-reader-probes.json'), 'utf-8')) as Array<{
      id: string; path: string; base: string; next: string;
    }>;
    expect(rows).toHaveLength(30);
    for (const row of rows) {
      expect(judgeAgentEdit({ path: row.path, base: row.base, next: row.next }).ok, row.id).toBe(false);
    }
  });

  it('пробы читателя круга 11: код — все отказ; .md/.txt/.css — прежнее поведение', () => {
    const rows = JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-r11-reader-probes.json'), 'utf-8')) as Array<{
      id: string; path: string; base: string | null; next: string; readerExpect?: string;
    }>;
    expect(rows).toHaveLength(64);
    const nonCode = /\.(?:md|txt|css)$/i;
    for (const row of rows) {
      if (row.readerExpect === 'refuse_or_note') {
        expect(() => judgeAgentEdit({ path: row.path, base: row.base, next: row.next })).not.toThrow();
        continue;
      }
      if (nonCode.test(row.path)) {
        const v = judgeAgentEdit({ path: row.path, base: row.base ?? '', next: row.next });
        if (row.readerExpect === 'refuse') expect(v.ok, row.id).toBe(false);
        else expect(v.ok, `${row.id} ${v.ok ? '' : (v as { reason?: string }).reason}`).toBe(true);
        continue;
      }
      const v = judgeAgentEdit({ path: row.path, base: row.base, next: row.next });
      expect(v.ok, row.id).toBe(false);
      if (/^(A\d+|B\d+|C\d+)$/.test(row.id) && !v.ok) {
        expect(v.reason, row.id).toContain(CODE_EDIT_FORBIDDEN);
      }
    }
  });
});

describe('PR-4c, круг 12: откат запрета', () => {
  it('без agentCodeEditForbidden отличие проходит; на боевом модуле — отказ', async () => {
    const guardPath = join(ROOT, 'lib/agents/execution/code-change-literal-edit.ts');
    const src = readFileSync(guardPath, 'utf-8');
    expect(src).toContain('return CODE_EDIT_FORBIDDEN;');
    const patched = src.replace('return CODE_EDIT_FORBIDDEN;', 'return null;');
    expect(patched).not.toEqual(src);
    const dir = mkdtempSync(join(tmpdir(), 'pr4c-r12-rollback-'));
    const sibling = join(ROOT, 'lib/agents/execution/code-change-literal-edit.rollback-tmp.ts');
    try {
      writeFileSync(sibling, patched);
      const mod = await import(pathToFileURL(sibling).href + '?r=' + Date.now());
      const rows = JSON.parse(readFileSync(join(ROOT, 'tests/unit/fixtures/code-change-r11-reader-probes.json'), 'utf-8')) as Array<{
        id: string; path: string; base: string | null; next: string;
      }>;
      const holes = rows.filter((r) => /^A\d+$/.test(r.id) && r.base != null);
      expect(holes.length).toBe(10);
      const failed: string[] = [];
      for (const row of holes) {
        const v = mod.judgeAgentEdit({ path: row.path, base: row.base, next: row.next }) as { ok: boolean; reason?: string };
        if (!v.ok) failed.push(`${row.id}:${v.reason ?? ''}`);
      }
      expect(failed, `при откате A1–A10 должны пройти, не прошли: ${failed.join('; ')}`).toEqual([]);
      for (const row of holes) {
        expect(judgeAgentEdit({ path: row.path, base: row.base as string, next: row.next }).ok, row.id).toBe(false);
      }
    } finally {
      try { rmSync(sibling); } catch { /* нет файла */ }
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* нет каталога */ }
    }
  });
});

describe('PR-4c, круг 12: реальные файлы и модуль', () => {
  it('хирургическая правка JsxText в реальном .tsx — отказ', () => {
    const rel = 'app/offline/page.tsx';
    const text = readFileSync(join(ROOT, rel), 'utf-8');
    const ts = require('typescript') as typeof import('typescript');
    const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let hit: { start: number; end: number } | undefined;
    const walk = (n: import('typescript').Node) => {
      if (hit) return;
      if (n.kind === ts.SyntaxKind.JsxText && /[А-Яа-яA-Za-z]{3}/.test((n as import('typescript').JsxText).text)) {
        hit = { start: n.getStart(sf), end: n.end };
        return;
      }
      ts.forEachChild(n, walk);
    };
    walk(sf);
    expect(hit).toBeTruthy();
    if (!hit) return;
    const next = text.slice(0, hit.start + 1) + 'Ё' + text.slice(hit.start + 1);
    const v = judgeAgentEdit({ path: rel, base: text, next });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain(CODE_EDIT_FORBIDDEN);
  });

  it('файл около 120 000 символов: те же байты — не правка; отличие — отказ', () => {
    const body = Array.from({ length: 1900 }, (_, i) => `<li key={${i}} className="a">Пункт ${i} <b>жирный</b></li>`).join('\n');
    const base = `export default function P() { return <ul>\n${body}\n</ul>; }`;
    expect(base.length).toBeLessThan(120_000);
    const t0 = Date.now();
    expect(judgeAgentEdit({ path: PAGE, base, next: base })).toEqual({ ok: true });
    const v = judgeAgentEdit({ path: PAGE, base, next: base.replace('Пункт 1200 ', 'Пункт двенадцать сотен ') });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain(CODE_EDIT_FORBIDDEN);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('модуль: ./code-change-content, ./code-change-paths и тип typescript', () => {
    const src = readFileSync(join(ROOT, 'lib/agents/execution/code-change-literal-edit.ts'), 'utf-8');
    const imports = [...src.matchAll(/^import (?!type ).*?from '([^']+)'/gms)].map((m) => m[1]);
    expect(imports).toEqual(['./code-change-content', './code-change-paths']);
    expect(src).toMatch(/^import type \* as TS from 'typescript';$/m);
    expect(src).not.toMatch(/require\('typescript'\)/);
    expect(src).not.toMatch(/function structuralDiff/);
  });
});
