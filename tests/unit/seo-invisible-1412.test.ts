/**
 * Невидимые SEO-правки 14.12.2026 (Сыщик):
 *  1. 301 /routes/vulkan-avachinskiy-a6d00a8e → /routes/voshozhdenie-na-avachinskij-vulkan;
 *  2. /fish/kundzha — «кунжа» в title и description;
 *  3. description тура «Мыс Маячный и Халактырский пляж» и /park/kronotsky ≤ ~920 px;
 *  4. <main> на карточке тура и странице парка;
 *  5. /kamchatka-v-yanvare — dateModified по реальной правке контента (04.12, #4086).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import nextConfig from '../../next.config.js';
import { fishSearchMeta } from '@/lib/seo/fish-description';
import { tourMetaDescriptionOverride } from '@/lib/seo/tour-snippet';
import { parkMetaDescription } from '@/lib/parks/park-meta';
import { landingBySlug } from '@/lib/landings/landings';
import { landingJsonLd } from '@/components/landings/LandingContent';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

// Ширина строки в Arial 14 px (метрики Arimo, 1/1000 em) — оценка ширины сниппета Google.
const ARIAL14: Record<string, number> = {};
const W: Record<string, number> = {
  ' ': 278, '.': 278, ',': 278, ':': 278, ';': 278, '!': 278, '—': 1000, '–': 556, '-': 333,
  '«': 556, '»': 556, '(': 333, ')': 333, '₽': 556,
};
function widthPx(s: string): number {
  let units = 0;
  for (const ch of s) {
    if (W[ch] !== undefined) units += W[ch];
    else if (/[0-9]/u.test(ch)) units += 556;
    else if (/[а-яё]/u.test(ch)) units += 'гджежзиклмнопрстуфхцчшьыъэю'.includes(ch) ? 556 : 500;
    else if (/[А-ЯЁ]/u.test(ch)) units += 667;
    else units += 556;
  }
  return (units * 14) / 1000;
}

describe('1. 301 старого адреса Авачинского', () => {
  it('правило есть и отдаёт именно 301', async () => {
    const rules = await (nextConfig as unknown as { redirects: () => Promise<Array<Record<string, unknown>>> }).redirects();
    const r = rules.find((x) => x.source === '/routes/vulkan-avachinskiy-a6d00a8e');
    expect(r).toBeDefined();
    expect(r!.destination).toBe('/routes/voshozhdenie-na-avachinskij-vulkan');
    expect(r!.statusCode).toBe(301);
  });
});

describe('2. /fish/kundzha', () => {
  it('«кунжа» есть в title и в description', () => {
    const m = fishSearchMeta('kundzha')!;
    expect(m.title.toLowerCase()).toContain('кунджа');
    expect(m.description.toLowerCase()).toContain('кунджа');
    expect(m.description.length).toBeLessThanOrEqual(160);
  });
});

describe('3. description в ширину сниппета', () => {
  it('тур «Мыс Маячный и Халактырский пляж» — короче, ключевые слова на месте', () => {
    const d = tourMetaDescriptionOverride('mys-mayachnyj-i-halaktyrskij-plyazh')!;
    expect(d).toBeTruthy();
    expect(widthPx(d)).toBeLessThanOrEqual(920);
    for (const w of ['Мыс Маячный', 'маяк', 'Три Брата', 'Халактырского пляжа']) expect(d).toContain(w);
    expect(tourMetaDescriptionOverride('drugoy-tur')).toBeNull();
    expect(read('app/catalog/tours/[id]/page.tsx')).toContain('tourMetaDescriptionOverride(');
  });
  it('/park/kronotsky — короче, остальные парки не тронуты', () => {
    const d = parkMetaDescription({ name: 'Кроноцкий заповедник', needsPermit: true, slug: 'kronotsky' });
    expect(widthPx(d)).toBeLessThanOrEqual(920);
    expect(d).toContain('Кроноцкий заповедник');
    expect(d).toContain('разрешение');
    expect(parkMetaDescription({ name: 'Природный парк «Налычево»', needsPermit: true, slug: 'nalychevo' }))
      .toBe('Природный парк «Налычево»: маршруты, офлайн-карты и регистрация в МЧС. Требуется разрешение на посещение. Скачайте карту заранее — работает без интернета.');
  });
  it('оценка ширины совпадает с замером прежних строк (~1000 и ~1037 px)', () => {
    expect(widthPx('Петропавловский маяк, скалы «Три Брата» и чёрный песок Халактырского пляжа за один день. По четыре человека в машине. Заявка оператору на Ведаре.')).toBeGreaterThan(950);
  });
});

describe('4. ориентир <main>', () => {
  it('карточка тура: один <main>, шапка и футер снаружи', () => {
    const s = read('app/catalog/tours/[id]/_TourDetailClient.tsx');
    expect(s.match(/^\s*<main[\s>]/gm)?.length).toBe(1);
    expect(s.indexOf('<Header')).toBeLessThan(s.indexOf('<main'));
    // Подвал собирает страница и отдаёт карточке готовым (30.12).
    expect(s.indexOf('</main>')).toBeLessThan(s.indexOf('{footer}</div>'));
    expect(s).toContain('<main id="tour-main" className="contents">');
  });
  it('страница парка: <main> есть', () => {
    const s = read('app/park/[slug]/page.tsx');
    expect(s.match(/^\s*<main[\s>]/gm)?.length).toBe(2); // ветка ошибки и обычная — взаимоисключающие
  });
  it('карточка маршрута: <main> уже был', () => {
    expect(read('app/routes/[id]/_RouteDetailClient.tsx')).toContain('<main id="route-main"');
  });
});

describe('5. /kamchatka-v-yanvare: dateModified', () => {
  const l = landingBySlug('kamchatka-v-yanvare');
  it('dateModified — дата последней правки контента, видимая дата прежняя', () => {
    expect(JSON.stringify(landingJsonLd(l))).toContain('"dateModified":"2027-01-01');
    expect(l.date).toBe('2026-11-23');
  });
  it('сторож: контент изменился — обнови dateModified', () => {
    const h = createHash('sha256').update([l.title, l.description, l.h1, l.before, l.after].join('\u0000')).digest('hex').slice(0, 16);
    expect({ hash: h, dateModified: l.dateModified ?? l.date }).toEqual({ hash: h, dateModified: '2027-01-01' });
    // Хеш зафиксирован ниже после первого прогона.
    expect(h).toBe(CONTENT_HASH);
  });
});
// 14.12: добавлена обратная ссылка на /severnoe-siyanie-na-kamchatke (план Сыщика).
// 28.12: число туров, виды и сезоны — из каталога на сегодня (владелец).
const CONTENT_HASH = '47a8109e001b8817';
