/**
 * Лишний вес в браузерном коде (30.12).
 *
 * Перепись живого сайта нашла две цепочки. Карточка тура подключала подвал, тот —
 * реестр посадочных, и на каждой странице тура ехали тексты всех посадочных:
 * 933 КБ. А подвал каркаса и подвал главной делили одни клиентские части: Next
 * сводит записи layout и страницы «/» в одну, побеждает «/», и 366 страниц из 370
 * грузили код главной.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { FEATURED_GUIDE_LINKS } from '@/lib/landings/guide-links';
import { featuredGuideLandings, guideAnchor } from '@/lib/landings/landings';
import { Footer } from '@/components/layout/Footer';

const ROOT = process.cwd();
const src = new Map<string, string>();
const read = (f: string) => { if (!src.has(f)) src.set(f, readFileSync(f, 'utf-8')); return src.get(f)!; };
const isClient = (f: string) => /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*['"]use client['"]/.test(read(f));

function files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    if (e.isDirectory()) files(join(dir, e.name), out);
    else if (/\.tsx?$/.test(e.name)) out.push(join(ROOT, dir, e.name));
  }
  return out;
}

/** Импорты файла: путь к нашему файлу или имя пакета. Импорты одних типов стираются. */
function importsOf(file: string): string[] {
  const out: string[] = [];
  for (const m of read(file).matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:([^'"]*?)\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
    const names = /^\s*\{([^}]*)\}\s*$/.exec(m[1] ?? '')?.[1];
    if (names?.split(',').map((x) => x.trim()).filter(Boolean).every((x) => x.startsWith('type '))) continue;
    const spec = m[2]!;
    if (!/^(@\/|\.)/.test(spec)) { out.push(spec); continue; }
    const base = spec.startsWith('@/') ? join(ROOT, spec.slice(2)) : resolve(dirname(file), spec);
    const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]
      .find((c) => existsSync(c) && statSync(c).isFile());
    if (hit) out.push(hit);
  }
  return out;
}

/** Клиентские части, на которые ссылается серверный файл: наши файлы с «use client», Link и иконки. */
function clientParts(entry: string): Set<string> {
  const parts = new Set<string>(); const seen = new Set<string>(); const queue = [join(ROOT, entry)];
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const n of importsOf(f)) {
      if (!n.startsWith(ROOT)) { if (/^(next\/link|next\/image|lucide-react)$/.test(n)) parts.add(n); }
      else if (!/\.tsx?$/.test(n)) continue;
      else if (isClient(n)) parts.add(relative(ROOT, n));
      else queue.push(n);
    }
  }
  return parts;
}

describe('браузеру не едет лишнее', () => {
  it('тексты посадочных недостижимы из файлов с «use client»', () => {
    const clients = ['app', 'components', 'lib', 'hooks'].flatMap((d) => files(d)).filter(isClient);
    expect(clients.length).toBeGreaterThan(50);
    const from = new Map<string, string | null>(clients.map((c) => [c, null]));
    const queue = [...clients]; const bad: string[] = [];
    for (let i = 0; i < queue.length; i++) {
      const f = queue[i]!;
      if (/^lib\/landings\/texts/.test(relative(ROOT, f))) {
        const chain: string[] = [];
        for (let x: string | null = f; x; x = from.get(x) ?? null) chain.unshift(relative(ROOT, x));
        bad.push(chain.join(' → '));
      }
      for (const n of importsOf(f)) if (n.startsWith(ROOT) && /\.tsx?$/.test(n) && !from.has(n)) { from.set(n, f); queue.push(n); }
    }
    expect(bad).toEqual([]);
  });

  it('у каркаса сайта нет клиентских частей, общих с главной', () => {
    const layout = clientParts('app/layout.tsx'); const home = clientParts('app/page.tsx');
    expect(layout).toContain('components/layout/SiteFooter.tsx');
    expect(home.size).toBeGreaterThan(5);
    expect([...layout].filter((p) => home.has(p))).toEqual([]);
  });

  it('список ссылок подвала совпадает с посадочными: адрес, порядок, подпись', () => {
    expect(FEATURED_GUIDE_LINKS).toEqual(featuredGuideLandings().map((l) => ({ path: l.path, label: guideAnchor(l) })));
    const html = renderToStaticMarkup(<Footer />);
    for (const l of FEATURED_GUIDE_LINKS) expect(html).toContain(`href="${l.path}"`);
  });

  it('знак рубля — отдельным лёгким файлом, объявленным после Inter', () => {
    const order = importsOf(join(ROOT, 'app/layout.tsx')).map((x) => relative(ROOT, x));
    const inter = order.findIndex((x) => x.endsWith('@fontsource-variable/inter/wght.css'));
    const ruble = order.indexOf('app/fonts/inter-ruble.css');
    expect(inter).toBeGreaterThanOrEqual(0);
    expect(ruble).toBeGreaterThan(inter);
    expect(statSync(join(ROOT, 'app/fonts/inter-ruble-wght-normal.woff2')).size).toBeLessThan(3000);
  });
});
