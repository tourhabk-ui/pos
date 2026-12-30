/**
 * Вечерняя сверка SEO 29.09: внешний аудит против кода и живой пробы с
 * раннера. Каждый блок называет, что было на проде и почему это дефект.
 *
 * Заголовки проверяются ПОВЕДЕНИЕМ, а не видом строки: сопоставление путей
 * повторяет рантайм Next (server/lib/router-utils/filesystem.js,
 * buildCustomRoute: getPathMatch со strict, removeUnnamedParams и
 * modifyRouteRegex). Сторож Н13 утреннего аудита смотрел только meta и
 * robots.ts и зеленел, пока заголовок закрывал страницу, — держал половину
 * связки (§10.09).
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

// Заголовок каталога собирает generateMetadata (год — из свободных дат,
// 11.11), поэтому он судится вызовом, а не строкой исходника. База — пустая:
// дат нет, заголовок без года.
vi.mock('@/lib/db-pool', () => ({ pool: { query: async () => ({ rows: [] }) } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/marketplace/MarketplaceClient', () => ({ default: () => null }));
vi.mock('@/components/marketplace/CatalogFooter', () => ({ CatalogFooter: () => null }));
vi.mock('@/components/shared/KuzmichContacts', () => ({ default: () => null }));

async function catalogTitle(): Promise<string> {
  const { generateMetadata } = await import('@/app/catalog/(list)/page');
  return String((await generateMetadata()).title);
}

const ROOT = process.cwd();
const req = createRequire(join(ROOT, 'package.json'));
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

type HeaderRule = { source: string; headers: { key: string; value: string }[] };
type Matcher = (path: string) => false | Record<string, unknown>;

const { getPathMatch } = req('next/dist/shared/lib/router/utils/path-match') as {
  getPathMatch: (source: string, opts: Record<string, unknown>) => Matcher;
};
const { modifyRouteRegex } = req('next/dist/lib/redirect-status') as {
  modifyRouteRegex: (regex: string, restricted?: string[]) => string;
};

async function loadRules(): Promise<{ rule: HeaderRule; match: Matcher }[]> {
  const cfg = req(join(ROOT, 'next.config.js')) as { headers: () => Promise<HeaderRule[]> };
  const rules = await cfg.headers();
  return rules.map((rule) => ({
    rule,
    match: getPathMatch(rule.source, {
      strict: true,
      removeUnnamedParams: true,
      regexModifier: (r: string) => modifyRouteRegex(r),
    }),
  }));
}

/** Действующее значение заголовка: из совпавших записей побеждает последняя. */
async function effective(path: string, key: string): Promise<string | null> {
  let value: string | null = null;
  for (const { rule, match } of await loadRules()) {
    if (match(path) === false) continue;
    for (const h of rule.headers) if (h.key.toLowerCase() === key.toLowerCase()) value = h.value;
  }
  return value;
}

describe('посадочная «Рыбалка» не закрыта заголовком', () => {
  it('/hub/fishing без X-Robots-Tag noindex — meta «index» больше не спорит с заголовком', async () => {
    expect(await effective('/hub/fishing', 'X-Robots-Tag')).toBeNull();
  });

  it('остальной кабинет закрыт, в том числе адреса, похожие на рыбалку', async () => {
    for (const p of ['/hub', '/hub/safety', '/hub/admin', '/hub/admin/finance', '/hub/operator', '/hub/fishingx', '/hub/fishing-drafts']) {
      expect(await effective(p, 'X-Robots-Tag'), p).toMatch(/noindex/);
    }
  });

  it('ни один статический адрес sitemap не получает noindex заголовком', async () => {
    const src = read('lib/seo/sitemap-entries.ts');
    const paths = [...src.matchAll(/`\$\{BASE\}(\/[^`$]*)`/g)].map((m) => m[1]);
    expect(paths).toContain('/hub/fishing');
    expect(paths.length).toBeGreaterThan(30);
    for (const p of paths) {
      expect(await effective(p, 'X-Robots-Tag'), p).toBeNull();
    }
  });
});

describe('машинные файлы отдаются со своим Cache-Control', () => {
  it('sitemap, robots, llms.txt и ленты не попадают под общий no-store', async () => {
    for (const p of ['/sitemap.xml', '/robots.txt', '/llms.txt', '/llms-full.txt', '/api/channels/avito/feed', '/api/channels/yandex/feed']) {
      expect(await effective(p, 'Cache-Control'), p).toBeNull();
    }
  });

  it('обещанный ими кэш объявлен в самих роутах — и только для полного ответа', () => {
    // Поведение (урезанный ответ → no-store) держит sitemap-degraded-no-cache.test.ts.
    expect(code('app/sitemap.xml/route.ts')).toMatch(/'Cache-Control': degraded\.length > 0\s*\?\s*'no-store'\s*:\s*'public,[^']*s-maxage=3600/);
    expect(code('app/llms.txt/route.ts')).toMatch(/'Cache-Control': degraded \? 'no-store' : 'public,/);
    expect(code('app/llms-full.txt/route.ts')).toMatch(/'Cache-Control': degraded \? 'no-store' : 'public,/);
  });

  it('HTML по-прежнему no-store — статус дня и личные данные не из кэша прокси', async () => {
    for (const p of ['/', '/places/vulkan-gorelyj', '/catalog/tours/6', '/hub/fishing', '/sitemap.xml.bak', '/api/places/x']) {
      expect(await effective(p, 'Cache-Control'), p).toMatch(/no-store/);
    }
  });
});

describe('/routes и /places — разные страницы с разными заголовками', () => {
  const titleOf = (p: string) => code(p).match(/const BASE_METADATA[\s\S]*?title:\s*'([^']+)'/)?.[1] ?? '';

  it('title /routes говорит «маршруты» и не совпадает с /places', () => {
    const routes = titleOf('app/routes/(list)/page.tsx');
    const places = titleOf('app/places/page.tsx');
    expect(routes).toMatch(/^Маршруты/);
    expect(places).toMatch(/^Места/);
    expect(routes).not.toBe(places);
  });

  it('H1 каталога называет раздел, а не одно слово «Камчатка»', () => {
    const client = code('app/routes/_RoutesPageClient.tsx');
    expect(client).not.toMatch(/<h1[^>]*>\s*Камчатка\s*<\/h1>/);
    expect(client).toMatch(/heading: 'Маршруты к вулканам, источникам и озёрам Камчатки'/);
    expect(client).toMatch(/heading: 'Места Камчатки'/);
    expect(client).toMatch(/<h1[^>]*>\{KIND_TABS\.find\(t => t\.value === kind\)\?\.heading/);
  });
});

describe('главная, каталог и рыбалка называют спрос', () => {
  it('title главной называет туры, описание — без цифр, рублей, года и непроверенных обещаний', () => {
    const src = code('app/page.tsx');
    const title = src.match(/const HOME_TITLE = '([^']+)'/)?.[1] ?? '';
    const desc = src.match(/const HOME_DESCRIPTION = '([^']+)'/)?.[1] ?? '';
    expect(title).toMatch(/^Туры и маршруты по Камчатке/);
    expect(title).toMatch(/Ведар/);
    expect(desc).toMatch(/Туры на Камчатку/);
    expect(desc.length).toBeGreaterThan(110);
    for (const s of [title, desc]) {
      expect(s).not.toMatch(/\d|₽|руб/);
      expect(s).not.toMatch(/проверенн|регистрац/i);
    }
  });

  it('точную фразу «Туры на Камчатку» в начале title держит каталог, а не главная; планы — «Маршрут по Камчатке» (Сыщик, 22.11)', async () => {
    expect(await catalogTitle()).toMatch(/^Туры на Камчатку /);
    expect(code('app/plans/page.tsx')).toMatch(/title: 'Маршрут по Камчатке на 5, 7, 10 и 14 дней'/);
    expect(code('app/page.tsx')).not.toMatch(/HOME_TITLE = 'Туры на Камчатку/);
  });

  it('og и twitter главной совпадают с title и description', () => {
    const src = code('app/page.tsx');
    expect(src).toMatch(/title: HOME_TITLE,\s*description: HOME_DESCRIPTION,\s*openGraph:/);
    expect(src).toMatch(/openGraph: \{[\s\S]*?title: HOME_TITLE,\s*description: HOME_DESCRIPTION,/);
    expect(src).toMatch(/twitter: \{[^}]*title: HOME_TITLE, description: HOME_DESCRIPTION/);
  });

  it('H1 героя главной не тронут — решение владельца 14.08', () => {
    expect(code('components/homepage/desk/DeskHero.tsx')).toMatch(/Соберите безопасную поездку на Камчатку/);
  });

  it('H1 и title каталога туров — «Туры на Камчатку»', async () => {
    expect(code('components/marketplace/MarketplaceClient.tsx')).toMatch(/<h1[\s\S]{0,200}>\s*Туры на Камчатку\s*<\/h1>/);
    expect(await catalogTitle()).toMatch(/^Туры на Камчатку /);
  });

  it('/hub/fishing: H1 — про туры («Рыбалка на Камчатке» — H1 /fish, #4589), у ссылки есть картинка', async () => {
    expect(code('app/hub/fishing/_FishingPageClient.tsx')).toMatch(/<h1[^>]*>\s*Рыболовные туры на Камчатке\s*<\/h1>/);
    const { generateMetadata } = await import('@/app/hub/fishing/page');
    const meta = await generateMetadata();
    const [image] = meta.openGraph?.images as Array<{ url: string; width: number; height: number }>;
    expect(meta.twitter?.images).toEqual([image!.url]);
    const file = await sharp(join(process.cwd(), 'public', image!.url)).toBuffer({ resolveWithObject: true });
    expect([file.info.width, file.info.height]).toEqual([image!.width, image!.height]);
    // Легче предела картинок для ссылок (30.12): было 353 КБ.
    expect(readFileSync(join(process.cwd(), 'public', image!.url)).length).toBeLessThanOrEqual(280 * 1024);
  });
});

describe('/hub/fishing открыта индексу — на ней нет обещаний без источника', () => {
  const client = code('app/hub/fishing/_FishingPageClient.tsx');
  const page = code('app/hub/fishing/page.tsx');

  it('туры — по настоящему адресу /catalog/tours/{id}, в разметке и в карточках', () => {
    expect(page).not.toMatch(/hub\/marketplace/);
    expect((page.match(/\$\{SITE\}\$\{tourPath\(t\)\}/g) ?? []).length).toBe(3);
    expect(client).toMatch(/tourPath\(tour\)/);
    expect(client).not.toMatch(/\/marketplace\/tours/);
  });

  it('нет номера без источника, стажа, года основания, «всё включено» и «дни × 4 человека»', () => {
    for (const bad of [/264444/, /10\+ лет/, /2010/, /Всё включено/, /моторных лод/, /maxDays \* 4/]) {
      expect(client, String(bad)).not.toMatch(bad);
    }
  });

  it('сводка считается из строк туров и не выводится при пустом списке', () => {
    expect(client).toMatch(/const minPrice\s+= hasTours \?/);
    expect(client).toMatch(/\{minPrice !== null && \(/);
    expect(client).toMatch(/\{hasTours && \(/);
  });
});

describe('размеры картинки для ссылок совпадают с файлом', () => {
  /** Ширина и высота JPEG из маркера SOF — без зависимостей. */
  function jpegSize(buf: Buffer): { w: number; h: number } | null {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return null;
  }

  // hero-light.jpeg объявлялся 1200×630 на четырёх страницах, а файл 1024×1024:
  // превью в мессенджерах и выдаче обрезало бы картинку по чужим размерам.
  it('каждое объявление { url: /images/….jpg, width, height } в метаданных равно файлу', () => {
    // Картинка по умолчанию с 01.10 объявлена в lib/seo/og-image.ts — её
    // берут layout и все страницы со своим openGraph.
    const files = ['app/page.tsx', 'lib/seo/og-image.ts', 'app/plans/[slug]/page.tsx', 'app/trip/[token]/page.tsx', 'app/hub/fishing/page.tsx'];
    let checked = 0;
    for (const f of files) {
      const src = read(f);
      for (const m of src.matchAll(/url:\s*'(\/images\/[^']+\.jpe?g)',\s*width:\s*(\d+),\s*height:\s*(\d+)/g)) {
        const size = jpegSize(readFileSync(join(ROOT, 'public', m[1])));
        expect(size, m[1]).not.toBeNull();
        expect(`${size!.w}x${size!.h}`, `${f}: ${m[1]}`).toBe(`${m[2]}x${m[3]}`);
        checked++;
      }
    }
    // 02.10: размеры объявлены ОДИН раз — в og-image.ts (1200×630 из героя);
    // страницы берут defaultOgImages() и своих чисел не держат.
    expect(checked).toBeGreaterThanOrEqual(1);
    for (const f of ['app/page.tsx', 'app/plans/[slug]/page.tsx', 'app/trip/[token]/page.tsx']) {
      expect(read(f), f).not.toMatch(/url:\s*'\/images\/[^']+\.jpe?g',\s*width:/);
    }
  });
});

describe('ссылки на маршрут — в пространстве id карточки', () => {
  // /routes/[id] ищет маршрут по UUID как COALESCE(ark_id, id) (VIEW
  // agent_route_knowledge). Голый kr.id у записи с ark_id там не находится.
  it('sitemap отдаёт id маршрута из пространства VIEW', () => {
    expect(code('lib/seo/sitemap-entries.ts')).toMatch(/SELECT COALESCE\(kr\.ark_id, kr\.id\) AS id, kr\.slug, kr\.updated_at\s+FROM kamchatka_routes kr/);
  });

  it('карточка места: id из VIEW и ссылка по ЧПУ, если он есть', () => {
    // Отбор маршрутов места — общий модуль (03.10), карточка берёт его оттуда.
    expect(code('lib/places/place-routes.ts')).toMatch(/SELECT COALESCE\(kr\.ark_id, kr\.id\) AS id, kr\.slug, kr\.title/);
    expect(code('lib/places/place-detail.ts')).toContain('PLACE_ROUTES_SQL');
    expect(code('lib/places/place-detail.ts')).toMatch(/slug: \(rt\.slug as string \| null\) \?\? null/);
    expect(code('app/places/[id]/_PlaceDetailClient.tsx')).toMatch(/href=\{routeSlugPath\(r\.slug \?\? r\.id\)\}/); // kl-* — сразу на статью (21.11)
  });

  it('туры с карточки места — прямо на /catalog, без 308 через /marketplace', () => {
    expect(code('components/places/PlaceTours.tsx')).toMatch(/href=\{tourPath\(t\)\}/);
  });

  it('пинг IndexNow после импорта паспортов — тоже id из VIEW', () => {
    const src = code('app/api/admin/import/route-passports/route.ts');
    expect(src).toMatch(/SELECT id, COALESCE\(ark_id, id\)::text AS view_id/);
    expect(src).toMatch(/pingRoutesChanged\([^;]*r\.slug \?\? r\.view_id\)/);
  });

  it('ссылка «забронировать» у планера и Кузьмича ведёт на тур, а не на маршрут', () => {
    for (const f of ['lib/planner/compose.ts', 'lib/agents/sdk/tourist-tools.ts']) {
      const src = code(f);
      expect(src, f).toMatch(/booking_url: tourPath\(/);
      expect(src, f).not.toMatch(/booking_url: `\/routes\//);
    }
  });

  it('резолвер страницы по-прежнему ищет UUID в пространстве VIEW', () => {
    expect(code('app/routes/[id]/page.tsx')).toMatch(/FROM kamchatka_routes WHERE COALESCE\(ark_id, id\)::text = \$1/);
  });
});

describe('публичный блог читает из общей памяти агентов только дайджесты', () => {
  // agent_knowledge хранит и оценки ответов Кузьмича — outcome_kuz_<chatId>_<n>
  // с текстом туриста. Страница поста искала по одному slug и отдавала их
  // анонимно (152-ФЗ). Проверено на PostgreSQL: без условия строка находится.
  it('правило одно и не пропускает оценки ответов', () => {
    const scope = code('lib/blog/digest-scope.ts');
    expect(scope).toMatch(/type = 'digest'/);
    expect(scope).toMatch(/slug LIKE 'digest\/%'/);
    expect(scope).not.toMatch(/proposals\/%/);
    expect(scope).not.toMatch(/'decision'/);
    expect(scope).not.toMatch(/outcome/);
  });

  // 25.12 /blog объединён с /articles (слово владельца «вариант 2»):
  // публичных страниц блога больше нет, поэтому agent_knowledge наружу не
  // отдаёт ни одна страница сайта. Утечка outcome_kuz_<chatId>_<n> (152-ФЗ)
  // закрыта тем, что читать эту таблицу публично стало некому.
  it('публичных страниц блога больше нет, и agent_knowledge не читает ни одна страница app/ вне api и кабинетов', () => {
    expect(existsSync(join(ROOT, 'app/blog'))).toBe(false);
    const pages = readdirSync(join(ROOT, 'app'), { recursive: true, encoding: 'utf8' })
      .map((f) => `app/${f.split('\\').join('/')}`)
      .filter((f) => /\.(tsx?|jsx?)$/.test(f) && !f.startsWith('app/api/') && !f.startsWith('app/hub/admin/'));
    expect(pages.length).toBeGreaterThan(50);
    const readers = pages.filter((f) => /agent_knowledge/.test(code(f)));
    expect(readers).toEqual([]);
  });
});

describe('блог не обещает того, чего SOS не делает', () => {
  it('сигнал уходит дежурному Ведара, а в МЧС — звонок 112', () => {
    // 25.12 статья перенесена из app/blog/page.tsx в lib/articles/static-articles.ts.
    const sos = read('lib/articles/static-articles.ts');
    expect(sos.length).toBeGreaterThan(500);
    expect(sos).not.toMatch(/отправятся в МЧС/);
    expect(sos).not.toMatch(/передаёт маршрут экстренным службам/);
    expect(sos).toMatch(/В МЧС сигнал сам не передаётся — туда звоните 112/);
    // После выката #4618: пункты 1–4 без пустых строк — один <ol>, а не
    // четыре «1.»; шаги при ЧС — markdown-список «- », а не тире «— ».
    expect(sos).toMatch(/GPS\.\n2\. /);
    expect(sos).not.toMatch(/\n— /);
    expect(sos).not.toMatch(/IndexedDB|Background Sync/);
    // Так и в коде: роут пишет дежурному в Telegram и сам велит звонить 112.
    const route = read('app/api/safety/sos/route.ts');
    expect(route).toMatch(/sendMessage/);
    expect(route).toMatch(/Звоните 112/);
  });
});
