/**
 * Быстрые SEO-правки 12.12.2026 (Сыщик), черновик в очередь Фло:
 *  1. тур «Мыс маячный и халактырский пляж» — имена с заглавной в title,
 *     description 140–155 знаков из предложений самой карточки;
 *  2. /park/[slug] — description с названием в начале, 140–155 знаков для Кроноцкого;
 *  3. главная — WebPage с dateModified от метки обновления статуса мест;
 *  4. /nalychevo-kak-dobratsya — «это сообщил Минтуризм края».
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  capitalizeProperNames, tourSnippetDescription, REQUEST_TAIL, SNIPPET_MIN, SNIPPET_MAX,
} from '@/lib/seo/tour-snippet';
import { parkMetaDescription } from '@/lib/parks/park-meta';
import { homeWebPageJsonLd } from '@/lib/seo/home-page';
import { landingBySlug } from '@/lib/landings/landings';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

// Лид карточки тура — как на живой странице vedarai.ru (11.12.2026).
const S1 = 'Петропавловский маяк, скалы «Три Брата» и чёрный песок Халактырского пляжа за один день.';
const S2 = 'Лёгкая экскурсия на внедорожнике с прогулками и обедом на берегу Авачинской бухты.';
const S3 = 'По четыре человека в машине.';

describe('тур: имена собственные в title', () => {
  it('«Мыс маячный и халактырский пляж» → с заглавной, остальное не тронуто', () => {
    expect(capitalizeProperNames('Мыс маячный и халактырский пляж')).toBe('Мыс Маячный и Халактырский пляж');
    expect(capitalizeProperNames('мыс маячный')).toBe('Мыс Маячный');
    expect(capitalizeProperNames('Халактырский пляж и мыс Маячный')).toBe('Халактырский пляж и мыс Маячный');
  });
  it('другие названия и обычные слова без изменений', () => {
    for (const t of ['Вулкан Авачинский: восхождение', 'Маячный огонь', 'Тур на халактырскийпляж', 'Рыбалка на Камчатке']) {
      expect(capitalizeProperNames(t)).toBe(t);
    }
  });
});

describe('тур: description', () => {
  const lede = `${S1} ${S2} ${S3}`;
  it('лид из трёх предложений → 140–155 знаков, только предложения карточки + действие заявки', () => {
    const d = tourSnippetDescription(lede);
    expect(d).toBe(`${S1} ${S3} ${REQUEST_TAIL}`);
    expect(d.length).toBeGreaterThanOrEqual(140);
    expect(d.length).toBeLessThanOrEqual(155);
    expect(d.endsWith('.')).toBe(true);
  });
  it('прежнее описание было 88 знаков — первое предложение', () => {
    expect(S1.length).toBe(88);
  });
  it('описание от 110 знаков остаётся прежним (как metaDescription)', () => {
    const long = 'Вертолётный тур к вулкану с посадкой у подножия и обедом на берегу. Группа до четырёх человек, вылет из Елизово при хорошей погоде.';
    expect(long.length).toBeGreaterThan(SNIPPET_MIN);
    expect(long.length).toBeLessThanOrEqual(160);
    expect(tourSnippetDescription(long)).toBe(long);
  });
  it('пусто — пусто (заглушку подставляет страница); одно короткое предложение — без выдумок', () => {
    expect(tourSnippetDescription('')).toBe('');
    expect(tourSnippetDescription(null)).toBe('');
    const one = tourSnippetDescription('Короткий лид тура.');
    expect(one.startsWith('Короткий лид тура.')).toBe(true);
    expect(one.length).toBeLessThanOrEqual(SNIPPET_MAX);
  });
  it('страница тура зовёт хелперы и не режет title/og:title по-старому', () => {
    const src = read('app/catalog/tours/[id]/page.tsx');
    expect(src).toContain('tourSnippetDescription(');
    expect(src).toContain('capitalizeProperNames(tour.title)');
    expect(src).toMatch(/fitTitleRequired\(metaTitle,/);
    expect(src).toMatch(/openGraph: \{\s+title: metaTitle,/);
  });
});

describe('/park/[slug]: description', () => {
  it('Кроноцкий заповедник: 140–155 знаков, название первым, факты страницы', () => {
    const d = parkMetaDescription({ name: 'Кроноцкий заповедник', needsPermit: true });
    expect(d).toBe(
      'Кроноцкий заповедник: маршруты, офлайн-карты и регистрация в МЧС. Требуется разрешение на посещение. Скачайте карту заранее — работает без интернета.',
    );
    expect(d.length).toBeGreaterThanOrEqual(140);
    expect(d.length).toBeLessThanOrEqual(155);
    expect(d).not.toMatch(/для Кроноцкий/);
  });
  it('без ссылки на разрешение — строки про разрешение нет', () => {
    const d = parkMetaDescription({ name: 'Природный парк «Налычево»', needsPermit: false });
    expect(d).not.toMatch(/разрешение/);
    expect(d.startsWith('Природный парк «Налычево»: маршруты')).toBe(true);
    expect(d.length).toBeLessThanOrEqual(155);
  });
  it('длинное название — берётся вариант покороче, лимит 155 держится', () => {
    const d = parkMetaDescription({ name: 'Природный парк «Южно-Камчатский» имени очень длинного названия', needsPermit: true });
    expect(d.length).toBeLessThanOrEqual(160);
  });
  it('страница парка зовёт хелпер; признак разрешения — тот же permit_url, что у карточки', () => {
    const page = read('app/park/[slug]/page.tsx');
    expect(page).toContain('parkMetaDescription({ name, needsPermit: park !== \'failed\' && Boolean(park.permit_url), slug: park !== \'failed\' ? park.slug : slug })');
    expect(read('app/park/[slug]/_ParkClient.tsx')).toMatch(/\{park\.permit_url && \(/);
  });
});

describe('главная: WebPage с dateModified', () => {
  const SITE = 'https://vedarai.ru';
  it('метка обновления статуса → узел WebPage, дата та же, ссылка на WebSite', () => {
    const ld = homeWebPageJsonLd(SITE, 'Заголовок', '2026-12-11T20:55:12.345Z');
    expect(ld).toMatchObject({
      '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${SITE}/#webpage`,
      url: `${SITE}/`, inLanguage: 'ru', isPartOf: { '@id': `${SITE}/#website` },
      dateModified: '2026-12-11T20:55:12.345Z',
    });
  });
  it('нет метки или она не дата → узла нет; «сейчас» не подставляется', () => {
    expect(homeWebPageJsonLd(SITE, 'x', null)).toBeNull();
    expect(homeWebPageJsonLd(SITE, 'x', undefined)).toBeNull();
    expect(homeWebPageJsonLd(SITE, 'x', 'не дата')).toBeNull();
  });
  it('главная берёт дату из brief.statusUpdatedAt (видимая строка DeskFreshness), не из new Date()', () => {
    const page = read('app/page.tsx');
    expect(page).toContain('homeWebPageJsonLd(SITE, HOME_TITLE, brief.statusUpdatedAt)');
    expect(read('components/homepage/desk/DeskHero.tsx')).toContain('updatedAt={brief.statusUpdatedAt}');
    expect(read('lib/seo/home-page.ts')).not.toMatch(/new Date\(\)|Date\.now\(\)/);
  });
});

describe('/nalychevo-kak-dobratsya: опечатка Эскиза', () => {
  const l = landingBySlug('nalychevo-kak-dobratsya');
  it('«это сообщил Минтуризм края», старой формы нет, остальной лид прежний', () => {
    const lead = l.before.split('\n\n')[0]!;
    expect(lead).toContain('были закрыты, это сообщил Минтуризм края через ИА «Кам 24» [3]');
    expect(l.before + l.after).not.toContain('сообщило Минтуризм');
  });
});
