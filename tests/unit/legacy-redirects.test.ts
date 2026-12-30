/**
 * Старые адреса живут строкой в next.config, а не папкой в app/.
 *
 * Перепись страниц 01.10 нашла девять папок, в которых page.tsx делал ровно
 * одно — redirect() на новый адрес. Папка ради редиректа — это роут в сборке,
 * строка в переписи и место, где следующий автор решит, что «страница есть».
 * Правило next.config отвечает 308 до роутера и не выглядит страницей.
 *
 * Та же перепись: /marketplace и /marketplace/tours/[id] уже редиректили в
 * next.config (правило `/marketplace/:path*`), а их page.tsx лежали мёртвыми —
 * до них не доходил ни один запрос, держали их только тесты. Компонент
 * карточки тура переехал к единственной странице, которая его рендерит.
 *
 * Сторож держит связку целиком: правило есть, папки нет. Вернуть папку —
 * красный; убрать правило — красный.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const ROOT = process.cwd();
const CONFIG = readFileSync(join(ROOT, 'next.config.js'), 'utf-8');

/** Старый адрес → куда ведёт; папка в app/, которой больше не должно быть. */
const LEGACY: ReadonlyArray<{ source: string; destination: string; dir: string }> = [
  { source: '/auth/register-operator', destination: '/operators/join',          dir: 'app/auth/register-operator' },
  { source: '/hub/operator/register',  destination: '/operators/join',          dir: 'app/hub/operator/register' },
  { source: '/cart',                   destination: '/hub/tourist/cart',        dir: 'app/cart' },
  { source: '/hub/tourist/eco-points', destination: '/hub/tourist/loyalty',     dir: 'app/hub/tourist/eco-points' },
  { source: '/hub/agent/leads',        destination: '/hub/agent/clients',       dir: 'app/hub/agent/leads' },
  { source: '/hub/admin/leads/:id',    destination: '/hub/operator/leads/:id',  dir: 'app/hub/admin/leads/[id]' },
  { source: '/kuzmich/hub',            destination: '/',                        dir: 'app/kuzmich/hub' },
  { source: '/on-route',               destination: '/planning?mode=trail',     dir: 'app/on-route' },
  { source: '/routes/detail/:id',      destination: '/routes/:id',              dir: 'app/routes/detail' },
  { source: '/marketplace/:path*',     destination: '/catalog/:path*',          dir: 'app/marketplace' },
  // 28.11: список «Приложения в дорогу» переехал на /prilozheniya.
  { source: '/ai-tools',               destination: '/prilozheniya',            dir: 'app/ai-tools' },
  // 30.11: угаданный русский адрес китайского зимнего гида отдавал 404.
  { source: '/kamchatka-zimoj',        destination: '/articles/zima',           dir: 'app/kamchatka-zimoj' },
];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('старые адреса: правило в next.config, папки в app/ нет', () => {
  for (const { source, destination, dir } of LEGACY) {
    it(`${source} → ${destination}`, () => {
      const rule = new RegExp(`source:\\s*'${esc(source)}',\\s*destination:\\s*'${esc(destination)}',\\s*permanent:\\s*true`);
      expect(CONFIG, `нет правила для ${source}`).toMatch(rule);
      expect(existsSync(join(ROOT, dir)), `${dir} должна быть удалена: адрес обслуживает next.config`).toBe(false);
    });
  }

  // Карточки прежнего каталога — сразу на новый список, не через /ai-tools.
  it('/ai-tools/:slug → /prilozheniya одним хопом, папки app/ai-tools нет', () => {
    expect(CONFIG).toMatch(/source:\s*'\/ai-tools\/:slug',\s*destination:\s*'\/prilozheniya',\s*permanent:\s*true/);
    expect(existsSync(join(ROOT, 'app/ai-tools'))).toBe(false);
  });

  // Аудит AI-видимости 30.10: /marketplace/tours уходил в /catalog/tours (404),
  // /tury-na-kamchatku отдавал мягкий 404. Все три — в /catalog одним хопом:
  // точные правила стоят выше `/marketplace/:path*`, иначе первым сработает он.
  for (const source of ['/marketplace/tours', '/catalog/tours', '/tury-na-kamchatku']) {
    it(`${source} → /catalog одним хопом`, () => {
      const rule = new RegExp(`source:\\s*'${esc(source)}',\\s*destination:\\s*'/catalog',\\s*permanent:\\s*true`);
      expect(CONFIG).toMatch(rule);
      expect(CONFIG.search(rule)).toBeLessThan(CONFIG.indexOf("source: '/marketplace/:path*'"));
    });
  }
  it('у /catalog/tours и /tury-na-kamchatku нет страниц-папок', () => {
    expect(existsSync(join(ROOT, 'app/catalog/tours/page.tsx'))).toBe(false);
    expect(existsSync(join(ROOT, 'app/tury-na-kamchatku'))).toBe(false);
  });

  it('карточка тура живёт у единственной страницы, которая её рендерит', () => {
    expect(existsSync(join(ROOT, 'app/catalog/tours/[id]/_TourDetailClient.tsx'))).toBe(true);
    const page = readFileSync(join(ROOT, 'app/catalog/tours/[id]/page.tsx'), 'utf-8');
    expect(page).toMatch(/from '\.\/_TourDetailClient'/);
  });

  it('листинг операторов живёт у /operators', () => {
    expect(existsSync(join(ROOT, 'app/operators/_OperatorsClient.tsx'))).toBe(true);
    const page = readFileSync(join(ROOT, 'app/operators/page.tsx'), 'utf-8');
    expect(page).toMatch(/from '\.\/_OperatorsClient'/);
  });
});

describe('дизайн-аудит 18.10, вариант А: короткие адреса', () => {
  it('/en → /en/kamchatka-tours и /booking → страница заявок, без папок-редиректов', () => {
    expect(CONFIG).toMatch(/source:\s*'\/en',\s*destination:\s*'\/en\/kamchatka-tours',\s*permanent:\s*true/);
    expect(CONFIG).toMatch(/source:\s*'\/booking',\s*destination:\s*'\/bronirovanie-turov-kamchatka',\s*permanent:\s*true/);
  });

  it('404 ведёт в туры, карту и SOS, а не только на главную', async () => {
    const { default: NotFound } = await import('@/app/not-found');
    const html = renderToStaticMarkup(createElement(NotFound));
    for (const href of ['/', '/catalog', '/map', '/sos']) expect(html).toContain(`href="${href}"`);
  });
});

describe('30.11: снятые туры «Камчатской рыбалки» — постоянный редирект выше общего /tours/:slug', () => {
  const fishing = [
    '/tours/nedelnyj-rybolovnyj-tur-7-dnej',
    '/catalog/tours/nedelnyj-rybolovnyj-tur-7-dnej',
    '/zh/tours/nedelnyj-rybolovnyj-tur-7-dnej',
    '/zh/catalog/tours/nedelnyj-rybolovnyj-tur-7-dnej',
    '/tours/osennyaya-rybalka-oktyabr-noyabr',
    '/catalog/tours/osennyaya-rybalka-oktyabr-noyabr',
    '/zh/tours/osennyaya-rybalka-oktyabr-noyabr',
    '/zh/catalog/tours/osennyaya-rybalka-oktyabr-noyabr',
  ] as const;
  const family = [
    '/tours/semejnyj-nedelnyj-tur',
    '/catalog/tours/semejnyj-nedelnyj-tur',
    '/zh/tours/semejnyj-nedelnyj-tur',
    '/zh/catalog/tours/semejnyj-nedelnyj-tur',
    '/tours/semejnyj-tur-vyhodnogo-dnya',
    '/catalog/tours/semejnyj-tur-vyhodnogo-dnya',
    '/zh/tours/semejnyj-tur-vyhodnogo-dnya',
    '/zh/catalog/tours/semejnyj-tur-vyhodnogo-dnya',
  ] as const;

  const general = CONFIG.indexOf("source: '/tours/:slug'");

  it('общее правило /tours/:slug на месте', () => {
    expect(general).toBeGreaterThan(0);
  });

  for (const source of fishing) {
    it(`${source} → /rybalka-na-kamchatke-tury выше /tours/:slug`, () => {
      const rule = new RegExp(`source:\\s*'${esc(source)}',\\s*destination:\\s*'/rybalka-na-kamchatke-tury',\\s*permanent:\\s*true`);
      expect(CONFIG, `нет правила для ${source}`).toMatch(rule);
      expect(CONFIG.search(rule)).toBeLessThan(general);
    });
  }

  for (const source of family) {
    it(`${source} → /kamchatka-s-detmi выше /tours/:slug`, () => {
      const rule = new RegExp(`source:\\s*'${esc(source)}',\\s*destination:\\s*'/kamchatka-s-detmi',\\s*permanent:\\s*true`);
      expect(CONFIG, `нет правила для ${source}`).toMatch(rule);
      expect(CONFIG.search(rule)).toBeLessThan(general);
    });
  }
});

describe('02.12: снятый тур «Погружение в культуру Севера» — постоянный редирект на «Дух Камчатки»', () => {
  const ru = [
    '/tours/lagexp-pogruzhenie-v-kulturu-severa',
    '/catalog/tours/lagexp-pogruzhenie-v-kulturu-severa',
  ] as const;
  const zh = [
    '/zh/tours/lagexp-pogruzhenie-v-kulturu-severa',
    '/zh/catalog/tours/lagexp-pogruzhenie-v-kulturu-severa',
  ] as const;

  const general = CONFIG.indexOf("source: '/tours/:slug'");

  it('общее правило /tours/:slug на месте', () => {
    expect(general).toBeGreaterThan(0);
  });

  for (const source of ru) {
    it(`${source} → /catalog/tours/lagexp-dukh-kamchatki выше /tours/:slug`, () => {
      const rule = new RegExp(`source:\\s*'${esc(source)}',\\s*destination:\\s*'/catalog/tours/lagexp-dukh-kamchatki',\\s*permanent:\\s*true`);
      expect(CONFIG, `нет правила для ${source}`).toMatch(rule);
      expect(CONFIG.search(rule)).toBeLessThan(general);
    });
  }

  for (const source of zh) {
    it(`${source} → /zh/tours/lagexp-dukh-kamchatki выше /tours/:slug`, () => {
      const rule = new RegExp(`source:\\s*'${esc(source)}',\\s*destination:\\s*'/zh/tours/lagexp-dukh-kamchatki',\\s*permanent:\\s*true`);
      expect(CONFIG, `нет правила для ${source}`).toMatch(rule);
      expect(CONFIG.search(rule)).toBeLessThan(general);
    });
  }
});

describe('04.12: угаданный /routes/dachnye-istochniki — 301 на карточку места', () => {
  const rule = /source:\s*'\/routes\/dachnye-istochniki',\s*destination:\s*'\/places\/dachnye-goryachie-istochniki',\s*statusCode:\s*301/;

  it('точный путь ведёт на /places/dachnye-goryachie-istochniki кодом 301', () => {
    expect(CONFIG, 'нет правила для /routes/dachnye-istochniki').toMatch(rule);
  });

  it('соседние живые /routes/dachnye-* этим правилом не задеты', () => {
    for (const source of [
      '/routes/dachnye-goryachie-istochniki-marshrut',
      '/routes/dachnye-termalnye-istochniki-malaya-dolina-gejzerov',
    ]) {
      expect(CONFIG, source).not.toMatch(new RegExp(`source:\\s*'${esc(source)}'`));
    }
  });
});

