/**
 * Подпись автора на карточке места → фотолента `/foto/<slug>` (PR A фотоленты, 02.12).
 * Ссылка — только автору, чья лента реально есть; флаг AUTHOR_PHOTO_FEED=off её снимает;
 * чужая ссылка кадра (файл Викисклада, страница партнёра) не затирается.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attributionWithFeed, feedHrefFor, rightsWithFeed } from '@/lib/places/photo-feed-links';
import { authorFeedSlug } from '@/lib/media/author-credit';
import { AUTHOR_FEED_SQL, groupFeeds } from '@/lib/media/author-feed';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const ALINA = 'Алина Гусакова';
const feeds = new Set([authorFeedSlug(ALINA)!]);
const NO_RIGHTS = { license: null, licenseUrl: null, sourceUrl: null };

afterEach(() => { delete process.env.AUTHOR_PHOTO_FEED; });

describe('feedHrefFor — когда имя ведёт на ленту', () => {
  it('автор с лентой → /foto/<транслит>', () => {
    expect(feedHrefFor(ALINA, feeds)).toBe('/foto/alina-gusakova');
    expect(feedHrefFor(`  ${ALINA} `, feeds)).toBe('/foto/alina-gusakova');
  });

  it('«владелец платформы», автор Викисклада и партнёр без ленты — не ссылка', () => {
    expect(feedHrefFor('владелец платформы', feeds)).toBeNull();
    expect(feedHrefFor('Rost.galis', feeds)).toBeNull();
    expect(feedHrefFor('Местечко Камчатка', feeds)).toBeNull();
    expect(feedHrefFor(null, feeds)).toBeNull();
    expect(feedHrefFor('', feeds)).toBeNull();
    expect(feedHrefFor(ALINA, new Set())).toBeNull();
  });

  it('флаг off, 0, false — ссылки нет даже у автора с лентой', () => {
    for (const v of ['off', '0', 'false', 'OFF']) {
      process.env.AUTHOR_PHOTO_FEED = v;
      expect(feedHrefFor(ALINA, feeds)).toBeNull();
    }
    process.env.AUTHOR_PHOTO_FEED = 'on';
    expect(feedHrefFor(ALINA, feeds)).toBe('/foto/alina-gusakova');
  });
});

describe('rightsWithFeed — кадры галереи', () => {
  const credits = { '/g/1': ALINA, '/g/2': 'владелец платформы', '/g/3': ALINA, '/g/4': null, '/g/5': ALINA };
  const rights = {
    '/g/3': { license: 'CC BY-SA 4.0', licenseUrl: 'https://cc/4', sourceUrl: 'https://commons.wikimedia.org/File:X' },
    '/g/5': { license: 'с разрешения туроператора', licenseUrl: null, sourceUrl: null },
  };
  const out = rightsWithFeed(credits, rights, feeds);

  it('кадр автора с лентой получает ссылку', () => expect(out['/g/1']).toEqual({ ...NO_RIGHTS, sourceUrl: '/foto/alina-gusakova' }));
  it('владелец платформы и кадр без автора — без записи', () => {
    expect(out['/g/2']).toBeUndefined();
    expect(out['/g/4']).toBeUndefined();
  });
  it('своя ссылка кадра (файл Викисклада) не затирается', () => expect(out['/g/3']).toEqual(rights['/g/3']));
  it('лицензия без ссылки сохраняется и дополняется лентой', () => {
    expect(out['/g/5']).toEqual({ license: 'с разрешения туроператора', licenseUrl: null, sourceUrl: '/foto/alina-gusakova' });
  });
  it('исходный объект не меняется', () => expect(rights['/g/5'].sourceUrl).toBeNull());
  it('флаг off — права приходят как были', () => {
    process.env.AUTHOR_PHOTO_FEED = 'off';
    expect(rightsWithFeed(credits, rights, feeds)).toEqual(rights);
  });
});

describe('attributionWithFeed — главный кадр', () => {
  const hero = { author: ALINA, license: null, licenseUrl: null, sourceUrl: null };
  it('автор с лентой → sourceUrl на ленту', () => expect(attributionWithFeed(hero, feeds)?.sourceUrl).toBe('/foto/alina-gusakova'));
  it('есть своя ссылка — она остаётся', () => {
    const own = { ...hero, sourceUrl: 'https://commons.wikimedia.org/File:Y' };
    expect(attributionWithFeed(own, feeds)).toBe(own);
  });
  it('владелец платформы / нет подписи — без изменений', () => {
    const owner = { ...hero, author: 'владелец платформы' };
    expect(attributionWithFeed(owner, feeds)).toBe(owner);
    expect(attributionWithFeed(null, feeds)).toBeNull();
  });
});

describe('карточка: вёрстка не менялась, ссылку несёт sourceUrl', () => {
  it('PhotoCredit рисует локальный /… как ссылку в той же вкладке; PlaceHero и клиент карточки не тронуты', () => {
    expect(read('components/places/PhotoCredit.tsx')).toMatch(/\/\^\\\/\(\?!\\\/\)\/\.test\(sourceUrl\)/);
    const src = read('lib/places/place-detail.ts');
    expect(src).toContain('rightsWithFeed(photoCredits');
    expect(src).toContain('attributionWithFeed(photoAttributionOf(r), feedSlugs)');
    expect(src).toContain('loadPlaceTourPhotos(placePk, { feedSlugs: feedSlugList })');
    expect(src).toContain('String(r.place_pk)');
  });
});

describe('лента: кадры галереи — уменьшенная копия', () => {
  it('SQL ленты просит size=card у кадра галереи', () => {
    expect(AUTHOR_FEED_SQL).toContain("'?size=card&v='");
  });
  it('адрес остаётся ключом дедупликации', () => {
    const row = { author: ALINA, url: '/api/images/place-gallery/a/1?size=card&v=1', alt: 'Место', href: '/places/x', license: null };
    const f = groupFeeds([row, { ...row }]);
    expect(f.get('alina-gusakova')!.photos).toHaveLength(1);
  });
  it('раздача кадра знает size=card и уменьшает до 480 px', () => {
    const route = read('app/api/images/place-gallery/[arkId]/[position]/route.ts');
    expect(route).toContain("searchParams.get('size') === 'card'");
    expect(route).toContain('toCardWebp');
  });
});
