/**
 * Фильтр ссылок на снятые с витрины туры в markdown посадочных (30.11.2026).
 * Живой блок туров уже не показывает такие карточки; текст — снимок и без
 * фильтра оставлял 404.
 */
import { describe, expect, it } from 'vitest';
import { landingWithLiveText } from '@/lib/landings/live-text';
import { landingBySlug } from '@/lib/landings/landings';
import {
  CATALOG_HUB,
  FAMILY_TOURS_HUB,
  FISHING_TOURS_HUB,
  INACTIVE_TOUR_FALLBACKS,
  landingWithActiveTourLinks,
  rewriteInactiveTourLinks,
} from '@/lib/landings/inactive-tour-links';

const DEAD = [
  'nedelnyj-rybolovnyj-tur-7-dnej',
  'osennyaya-rybalka-oktyabr-noyabr',
  'semejnyj-nedelnyj-tur',
  'semejnyj-tur-vyhodnogo-dnya',
] as const;

const PAGES = [
  'kamchatka-s-detmi',
  'kamchatka-v-iyune',
  'kamchatka-v-iyule',
  'kamchatka-v-avguste',
  'kamchatka-v-sentyabre',
  'kamchatka-v-oktyabre',
  'kamchatka-v-noyabre',
] as const;

describe('rewriteInactiveTourLinks', () => {
  const live = new Set(['splav-bystraya', 'zimnyaya-rybalka-noyabr-yanvar']);

  it('не трогает ссылку на живой тур', () => {
    const md = 'см. [сплав](/catalog/tours/splav-bystraya) и https://vedarai.ru/catalog/tours/splav-bystraya';
    expect(rewriteInactiveTourLinks(md, live)).toBe(md);
  });

  it('рыболовный снятый тур ведёт на хаб рыбалки, семейный — на «с детьми»', () => {
    const md = [
      '[недельный](/catalog/tours/nedelnyj-rybolovnyj-tur-7-dnej)',
      '[осень](/tours/osennyaya-rybalka-oktyabr-noyabr)',
      '[неделя](/catalog/tours/semejnyj-nedelnyj-tur)',
      'источник: https://vedarai.ru/catalog/tours/semejnyj-tur-vyhodnogo-dnya',
    ].join('\n');
    const out = rewriteInactiveTourLinks(md, live);
    expect(out).toContain(`](${FISHING_TOURS_HUB})`);
    expect(out).toContain(`](${FAMILY_TOURS_HUB})`);
    expect(out).toContain(`источник: ${FAMILY_TOURS_HUB}`);
    expect(out).not.toMatch(/nedelnyj-rybolovnyj-tur-7-dnej|osennyaya-rybalka-oktyabr-noyabr|semejnyj-nedelnyj-tur|semejnyj-tur-vyhodnogo-dnya/);
  });

  it('неизвестный снятый тур ведёт в каталог, якорь отбрасывается', () => {
    const md = '[ушли](/catalog/tours/starogo-tura-uzhe-net#booking)';
    expect(rewriteInactiveTourLinks(md, live)).toBe(`[ушли](${CATALOG_HUB})`);
  });

  it('при отказе базы не переписывает текст', () => {
    const md = '[недельный](/catalog/tours/nedelnyj-rybolovnyj-tur-7-dnej)';
    expect(rewriteInactiveTourLinks(md, null)).toBe(md);
  });

  it('пустой каталог всё равно уводит известные снятые туры на запасной адрес', () => {
    const md = '[недельный](/catalog/tours/nedelnyj-rybolovnyj-tur-7-dnej)';
    expect(rewriteInactiveTourLinks(md, new Set())).toBe(`[недельный](${FISHING_TOURS_HUB})`);
  });
});

describe('тексты семи посадочных после правки 30.11', () => {
  it('в исходниках больше нет адресов четырёх снятых туров', () => {
    for (const slug of PAGES) {
      const l = landingBySlug(slug);
      const text = `${l.before}\n${l.after}`;
      for (const dead of DEAD) {
        expect(text, `${slug} ещё ссылается на ${dead}`).not.toContain(dead);
      }
    }
  });

  it('летние страницы держат живые летние туры по сезону карточки', () => {
    expect(landingBySlug('kamchatka-s-detmi').before).toContain('/catalog/tours/splav-bystraya');
    expect(landingBySlug('kamchatka-s-detmi').before).toMatch(/дети от 2 лет/);
    expect(landingBySlug('kamchatka-s-detmi').before).not.toMatch(/семейные туры на неделю и выходные/);

    const june = `${landingBySlug('kamchatka-v-iyune').before}`;
    expect(june).toContain('/catalog/tours/letnyaya-rybalka-na-chavychu-i-nerku');
    expect(june).not.toMatch(/открываются семейные программы/);

    const july = landingBySlug('kamchatka-v-iyule').before;
    expect(july).toContain('/catalog/tours/splav-bystraya');
    expect(july).toContain('/catalog/tours/letnyaya-rybalka-na-chavychu-i-nerku');

    const aug = landingBySlug('kamchatka-v-avguste').before;
    expect(aug).toContain('/catalog/tours/mnogodnevnyj-letnij-tur-5-dnej');
    expect(aug).toContain('/catalog/tours/letnyaya-rybalka-na-kizhucha');
    expect(aug).toContain('/catalog/tours/splav-bystraya');

    const sep = landingBySlug('kamchatka-v-sentyabre').before;
    expect(sep).toContain('/catalog/tours/mnogodnevnyj-letnij-tur-5-dnej');
    expect(sep).toContain('/catalog/tours/letnyaya-rybalka-na-kizhucha');
    expect(sep).toContain('/catalog/tours/splav-bystraya');

    expect(landingBySlug('kamchatka-v-oktyabre').before).toContain(FISHING_TOURS_HUB);
    expect(landingBySlug('kamchatka-v-noyabre').before).toContain('/catalog/tours/zimnyaya-rybalka-noyabr-yanvar');
  });

  it('фильтр на случай следующего снятия с витрины уводит неизвестный тур в каталог', () => {
    const l = landingBySlug('kamchatka-v-avguste');
    // Порядок страницы: сначала живые числа и сезоны, потом ссылки.
    const live = [{ slug: 'splav-bystraya', season_start: '2027-07-01', season_end: '2027-10-01' }];
    const rewritten = landingWithActiveTourLinks(landingWithLiveText(l, live), live);
    expect(rewritten.before).not.toContain('mnogodnevnyj-letnij-tur-5-dnej');
    expect(rewritten.before).toContain(CATALOG_HUB);
    expect(rewritten.before).toContain('тур сейчас не опубликован');
    expect(rewritten.before).toContain('| 1 июля — 1 октября |');
    expect(rewritten.before).toContain('/catalog/tours/splav-bystraya');
  });

  it('запасы для четырёх известных слагов заданы явно', () => {
    expect(INACTIVE_TOUR_FALLBACKS['nedelnyj-rybolovnyj-tur-7-dnej']).toBe(FISHING_TOURS_HUB);
    expect(INACTIVE_TOUR_FALLBACKS['osennyaya-rybalka-oktyabr-noyabr']).toBe(FISHING_TOURS_HUB);
    expect(INACTIVE_TOUR_FALLBACKS['semejnyj-nedelnyj-tur']).toBe(FAMILY_TOURS_HUB);
    expect(INACTIVE_TOUR_FALLBACKS['semejnyj-tur-vyhodnogo-dnya']).toBe(FAMILY_TOURS_HUB);
  });
});
