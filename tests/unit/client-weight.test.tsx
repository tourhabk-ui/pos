/**
 * Лишний вес в браузерном коде (30.12).
 *
 * Перепись живого сайта нашла две цепочки. Карточка тура подключала подвал, тот —
 * реестр посадочных, и на каждой странице тура ехали тексты всех посадочных:
 * 933 КБ. А подвал каркаса и подвал главной делили одни клиентские части: Next
 * сводит записи layout и страницы «/» в одну, побеждает «/», и 366 страниц из 370
 * грузили код главной. Третья: ради имён и сезонов рыб карточки тура и маршрута
 * везли полные разборы видов — 109 КБ (лёгкая часть — lib/fish/species-index).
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
  it('тексты посадочных, разборы рыб и поисковые тексты мест недостижимы из файлов с «use client»', () => {
    const clients = ['app', 'components', 'lib', 'hooks'].flatMap((d) => files(d)).filter(isClient);
    expect(clients.length).toBeGreaterThan(50);
    const from = new Map<string, string | null>(clients.map((c) => [c, null]));
    const queue = [...clients]; const bad: string[] = [];
    for (let i = 0; i < queue.length; i++) {
      const f = queue[i]!;
      if (/^lib\/(landings\/texts|fish-species\.ts$|seo\/place-search-meta)/.test(relative(ROOT, f))) {
        const chain: string[] = [];
        for (let x: string | null = f; x; x = from.get(x) ?? null) chain.unshift(relative(ROOT, x));
        bad.push(chain.join(' → '));
      }
      for (const n of importsOf(f)) if (n.startsWith(ROOT) && /\.tsx?$/.test(n) && !from.has(n)) { from.set(n, f); queue.push(n); }
    }
    expect(bad).toEqual([]);
  });

  it('форма брони на карточке маршрута и в календаре — только по нажатию', () => {
    const reach = (start: string) => {
      const seen = new Set([join(ROOT, start)]);
      for (const f of seen) for (const n of importsOf(f)) if (n.startsWith(ROOT) && /\.tsx?$/.test(n)) seen.add(n);
      return new Set([...seen].map((f) => relative(ROOT, f)));
    };
    for (const page of ['app/routes/[id]/_RouteDetailClient.tsx', 'app/calendar/_CalendarClient.tsx']) {
      const files = reach(page);
      expect(files, page).toContain('components/booking/TourPaymentModal.tsx');
      expect(files, page).not.toContain('components/marketplace/BookingFormClient.tsx');
    }
  });

  // Каркас и экран 404 вшиты в каждую страницу; Next записывает их части в одну группу с «/».
  it('у каркаса сайта и экрана 404 нет клиентских частей, общих с главной', () => {
    const layout = new Set([...clientParts('app/layout.tsx'), ...clientParts('app/not-found.tsx')]);
    const home = clientParts('app/page.tsx');
    expect(layout).toContain('components/shared/NotFoundLinks.tsx');
    expect(layout).toContain('components/layout/SiteFooter.tsx');
    expect(home.size).toBeGreaterThan(5);
    expect([...layout].filter((p) => home.has(p))).toEqual([]);
  });

  it('список ссылок подвала совпадает с посадочными: адрес, порядок, подпись', () => {
    expect(FEATURED_GUIDE_LINKS).toEqual(featuredGuideLandings().map((l) => ({ path: l.path, label: guideAnchor(l) })));
    const html = renderToStaticMarkup(<Footer />);
    for (const l of FEATURED_GUIDE_LINKS) expect(html).toContain(`href="${l.path}"`);
  });

  it('знак рубля — своим лёгким семейством, раньше Inter', () => {
    const globals = readFileSync(join(ROOT, 'app/globals.css'), 'utf-8');
    const stack = /--font-outfit:\s*([^;]+);/.exec(globals)?.[1]?.split(',').map((x) => x.trim().replace(/'/g, '')) ?? [];
    expect(stack.slice(0, 2)).toEqual(['Inter Ruble', 'Inter Variable']);
    expect(importsOf(join(ROOT, 'app/layout.tsx')).map((x) => relative(ROOT, x))).toContain('app/fonts/inter-ruble.css');
    expect(readFileSync(join(ROOT, 'app/fonts/inter-ruble.css'), 'utf-8')).toMatch(/font-family: 'Inter Ruble'[\s\S]*unicode-range: U\+20BD;/);
    expect(statSync(join(ROOT, 'app/fonts/inter-ruble-wght-normal.woff2')).size).toBeLessThan(3000);
  });
});
