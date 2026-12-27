/**
 * Счёт аналитики PR-студии: UTM без публикации всё равно у своей площадки,
 * варианты имени складываются, визит не двоится, переходы без меток идут
 * отдельно по внешнему сайту.
 */
import { describe, expect, it } from 'vitest';
import {
  keyOwners, platformRows, referrersPart, visitPlatform, visitsPart, type Periods, type ReferrerFact, type VisitFact,
} from '@/lib/pr-studio/analytics-calc';
import { analyticsPlatform, analyticsPlatformLabel, platformOfSource } from '@/lib/pr-studio/platforms';
import type { Publication } from '@/lib/pr-studio/registry';
import { utmKey } from '@/lib/pr-studio/utm-sets';

const PERIODS: Periods = { current: ['2026-12-20', '2026-12-21'], previous: ['2026-12-18', '2026-12-19'] };

const pub = (over: Partial<Publication> & Pick<Publication, 'id' | 'platform'>): Publication => ({
  title: `Публикация ${over.id}`, platformLabel: null, status: 'published', date: '2026-12-20', url: null, utmSets: [], ...over,
});

const visit = (source: string, campaign: string, visits: number, day = '2026-12-20'): VisitFact => {
  const set = { source, medium: 'social', campaign };
  return { ...set, key: utmKey(set), day, landing: '/', visits };
};

describe('источник перехода и варианты имени', () => {
  it('YouTube, youtube.com и ютуб — одна площадка; ChatGPT и Product Hunt узнаются', () => {
    expect(platformOfSource('YouTube')).toBe('youtube');
    expect(platformOfSource('youtube.com')).toBe('youtube');
    expect(platformOfSource('ютуб')).toBe('youtube');
    expect(analyticsPlatform('chatgpt.com')).toBe('chatgpt');
    expect(analyticsPlatform('Product Hunt')).toBe('producthunt');
    expect(analyticsPlatformLabel('chatgpt')).toBe('ChatGPT');
    expect(analyticsPlatform('unknown-board')).toBe('unknown-board');
  });

  it('Google и Яндекс узнаются на доменах стран, похожие чужие сайты — нет', () => {
    for (const h of ['google.kz', 'www.google.de', 'google.co.jp', 'google.com.tr']) expect(analyticsPlatform(h), h).toBe('google');
    for (const h of ['yandex.by', 'yandex.kz', 'yandex.com.tr']) expect(analyticsPlatform(h), h).toBe('yandex');
    expect(analyticsPlatform('alice.yandex.ru')).toBe('alice');
    expect(analyticsPlatform('zen.yandex.ru')).toBe('dzen');
    for (const h of ['notgoogle.de', 'google.evil.ru', 'google-analytics.com', 'myyandex.kz', 'alice.yandex.kz']) expect(analyticsPlatform(h), h).toBe(h);
  });
});

describe('UTM без публикации', () => {
  const pubs = [pub({ id: 1, platform: 'youtube', utmSets: [{ source: 'youtube', medium: 'social', campaign: 'clip' }] })];
  const facts = [
    visit('youtube', 'clip', 7),
    visit('YouTube', 'other', 10),
    visit('youtube.com', 'more', 4),
    visit('chatgpt.com', 'none', 13),
    visit('dzen', 'zima', 1),
  ];
  const owners = keyOwners(facts, pubs);

  it('все визиты источника входят в площадку, связь с публикацией считается отдельно, визит не двоится', () => {
    const part = visitsPart(facts, owners, PERIODS, null, false);
    expect(part.visits.current).toBe(35);
    expect(part.linked).toBe(7);
    expect(part.platforms.current).toBe(3);
    expect(visitPlatform(facts[1], owners)).toBe('youtube');
    expect(visitPlatform(facts[2], owners)).toBe('youtube');

    const rows = platformRows(pubs, facts, owners, PERIODS, null);
    expect(rows.find((r) => r.platform === 'youtube')).toMatchObject({ visits: 21, linked: 7, unlinked: 14 });
    expect(rows.find((r) => r.platform === 'chatgpt')).toMatchObject({ visits: 13, linked: 0, unlinked: 13, publishedTotal: 0 });
    expect(rows.find((r) => r.platform === 'dzen')).toMatchObject({ visits: 1, linked: 0, unlinked: 1 });
    expect(rows.reduce((n, r) => n + (r.visits ?? 0), 0)).toBe(35);
  });

  it('фильтр площадки берёт тот же источник, что таблица и итог', () => {
    const part = visitsPart(facts, owners, PERIODS, 'youtube', false);
    const rows = platformRows(pubs, facts, owners, PERIODS, 'youtube');
    expect(part.visits.current).toBe(21);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ platform: 'youtube', visits: 21, linked: 7, unlinked: 14 });
    expect(part.days.every((d) => d.series === 'youtube')).toBe(true);
  });

  it('фильтр Shorts не забирает визиты YouTube, а без реестра связь с публикацией неизвестна', () => {
    const shorts = [
      pub({ id: 1, platform: 'youtube', utmSets: [{ source: 'youtube', medium: 'social', campaign: 'clip' }] }),
      pub({ id: 2, platform: 'youtube_shorts', utmSets: [{ source: 'youtube', medium: 'social', campaign: 'short' }] }),
    ];
    const mixed = [visit('youtube', 'clip', 3), visit('youtube', 'short', 2), visit('youtube', 'loose', 4)];
    const ownersMixed = keyOwners(mixed, shorts);
    expect(visitsPart(mixed, ownersMixed, PERIODS, 'youtube_shorts', false).visits.current).toBe(2);
    expect(platformRows(shorts, mixed, ownersMixed, PERIODS, 'youtube_shorts').map((r) => r.platform)).toEqual(['youtube_shorts']);
    expect(platformRows(shorts, mixed, ownersMixed, PERIODS, 'youtube').find((r) => r.platform === 'youtube')).toMatchObject({ visits: 7, linked: 3, unlinked: 4 });

    const unread = platformRows([], facts, keyOwners(facts, []), PERIODS, null, false);
    expect(unread.every((r) => r.linked === null && r.unlinked === null)).toBe(true);
    expect(unread.find((r) => r.platform === 'youtube')?.visits).toBe(21);
    // Реестр не прочитался — «ничего не вышло» не утверждается.
    expect(unread.every((r) => r.published === null && r.publishedTotal === null && r.linked === null)).toBe(true);
  });

  it('доля выбранной площадки — от всех переходов, а не от её собственных', () => {
    const facts = [visit('youtube', 'clip', 30), visit('chatgpt.com', 'x', 10), visit('vk', 'y', 60)];
    const share = (platform: string | null) => platformRows([], facts, keyOwners(facts, []), PERIODS, platform).find((r) => r.platform === 'youtube')?.share;
    expect(share(null)).toBeCloseTo(0.3);
    expect(share('youtube')).toBeCloseTo(0.3);
  });

  it('старый адрес Дзена — Дзен, а не Яндекс; Telegram узнаётся по сайту и приложению', () => {
    expect(['zen.yandex.ru', 'yandex.ru', 'web.telegram.org', 'org.telegram.messenger', 'com.google.android.googlequicksearchbox'].map(analyticsPlatform))
      .toEqual(['dzen', 'yandex', 'telegram', 'telegram', 'google']);
  });

  it('площадка без меток и без визитов не показывает нулевую долю как факт', () => {
    const rows = platformRows(
      [pub({ id: 9, platform: 'vava8', utmSets: [] })],
      [visit('youtube', 'clip', 1)],
      keyOwners([visit('youtube', 'clip', 1)], []),
      PERIODS,
      null,
    );
    expect(rows.find((r) => r.platform === 'vava8')).toMatchObject({ tagged: false, visits: 0, perPublication: null, share: null });
  });
});

describe('переходы без UTM', () => {
  const facts: ReferrerFact[] = [
    { day: '2026-12-20', host: 'vk.com', visits: 3 },
    { day: '2026-12-20', host: 'm.vk.com', visits: 1 },
    { day: '2026-12-21', host: 'dzen.ru', visits: 2 },
    { day: '2026-12-21', host: 'max.ru', visits: 1 },
    { day: '2026-12-21', host: 'chatgpt.com', visits: 4 },
    { day: '2026-12-21', host: null, visits: 5 },
  ];

  it('считает внешние сайты, склеивает хосты одной площадки и не смешивает с неизвестным сайтом', () => {
    const part = referrersPart(facts, PERIODS, null, false);
    expect(part.visits.current).toBe(11);
    expect(part.unknown).toBe(5);
    expect(part.hosts.find((h) => h.platform === 'vk')).toMatchObject({ label: 'ВКонтакте', visits: 4 });
    expect(part.hosts.find((h) => h.platform === 'dzen')?.visits).toBe(2);
    expect(part.hosts.find((h) => h.platform === 'max')?.visits).toBe(1);
    expect(part.hosts.find((h) => h.platform === 'chatgpt')).toMatchObject({ label: 'ChatGPT', visits: 4 });
  });

  it('фильтр площадки сужает и итог, и список сайтов', () => {
    const part = referrersPart(facts, PERIODS, 'vk', false);
    expect(part.visits.current).toBe(4);
    expect(part.hosts.map((h) => h.platform)).toEqual(['vk']);
    expect(part.unknown).toBe(0);
  });
});
