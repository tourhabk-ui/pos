/**
 * Клипы места (миграция 1570, владелец 23.12: «халатырские скалы мое видео
 * первые 6 секунд можно оставить»).
 *
 * - ключи хранилища становятся адресами тем же разбором, что у туров; чужой
 *   ключ и ненастроенное хранилище клипа не дают;
 * - на странице места ролик стоит на первом экране ниже предупреждений и
 *   фактов, с подписью, без звука и без файла, пока до него не дошли;
 * - клипов нет — нет и блока;
 * - миграция ставит ровно те объекты, что стоят в маркере заливки; ролик —
 *   6 секунд, H.264, без звуковой дорожки.
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlaceData } from '@/components/places/types';
import { placeClips } from '@/lib/places/place-clips';
import { MARKER } from '../../scripts/media-to-s3';

vi.mock('next/dynamic', () => ({ default: () => { const Stub = () => <div />; Stub.displayName = 'Dyn'; return Stub; } }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/places' }));

beforeAll(() => {
  globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
});
afterEach(cleanup);

const BASE = 'https://s3.twcstorage.ru/bucket';
const KEY = 'videos/places/clip-khalaktyrskie-skaly.mp4';
const POSTER = 'videos/places/clip-khalaktyrskie-skaly.poster.jpg';
const LABEL = 'Вид с вершины скал: лес и домашние вулканы';

const PLACE = {
  id: '4d2f90b3-a7ca-44ce-9477-c3bc26ca39f8', name: 'Скалы Халактырские',
  description: null, descriptionSource: null, essence: null, category: 'rock', locationType: 'rock',
  lat: 52.99373, lng: 158.76623, zone: 'avachinsky', district: null,
  photoUrl: null, images: [], photoCount: 0, photoAttribution: null, photoCredits: {}, photoRights: {},
  bestSeason: null, seasonalNotes: null, accessInfo: null, sourceUrl: null, sourceName: null,
  updatedAt: null, kuzmichReview: null, chronicle: [], coordSource: 'surveyed', eco: null, indigenous: null,
  safety: {
    source: 'manual', difficultyLevel: null, altitudeM: null, altitudeDiffM: null, distanceKm: null, terrainType: null,
    nearestMedicalKm: null, emergencyAccess: null, phoneRangerMches: null, satCommunicatorRequired: false, rulesRequired: null,
    weatherThreshold: null, hazardTypes: [], capacityPerDay: null, optimalGroupSize: null, openFromDate: null, openToDate: null,
    requiredGear: [], connectivity: null, registrationRequired: false, medicalInfo: null,
  },
  volcanoStatus: null, realtime: null, routes: [], tours: [], toursState: 'empty',
  reviewsSummary: { total: 0, avg: null }, reviews: [], nearby: [],
} as unknown as PlaceData;

const CLOSURE = {
  closed: true, title: 'Проход закрыт (тест)', text: 'Причина', asOf: '23.12.2026', sources: [],
};

async function card(place: PlaceData, extra: Record<string, unknown> = {}) {
  const { default: PlaceDetailClient } = await import('@/app/places/[id]/_PlaceDetailClient');
  return render(<PlaceDetailClient id={place.id} slug="skaly-khalaktyrskie" initialPlace={place} {...extra} />).container;
}

describe('разбор клипов места', () => {
  it('ключи под videos/ становятся адресами; чужой ключ и пустое хранилище клипа не дают', () => {
    expect(placeClips([{ key: KEY, poster: POSTER, label: LABEL }], BASE)).toEqual([
      { url: `${BASE}/${KEY}`, poster: `${BASE}/${POSTER}`, label: LABEL },
    ]);
    expect(placeClips([{ key: 'https://evil.example/a.mp4', poster: POSTER, label: LABEL }], BASE)).toEqual([]);
    expect(placeClips([{ key: KEY, poster: POSTER, label: LABEL }], null)).toEqual([]);
    expect(placeClips(undefined, BASE)).toEqual([]);
  });

  it('клип без подписи назван видео места, а не тура', () => {
    expect(placeClips([{ key: KEY, poster: POSTER }], BASE)[0]?.label).toBe('Видео места');
  });
});

describe('ролик на странице места', () => {
  const withClip = { ...PLACE, clips: placeClips([{ key: KEY, poster: POSTER, label: LABEL }], BASE) } as PlaceData;

  it('стоит на первом экране с подписью; звука нет, файл заранее не качается', async () => {
    const page = await card(withClip);
    const video = page.querySelector<HTMLVideoElement>('[data-place-block="first-screen"] [data-place-clips] video')!;
    expect(video.getAttribute('aria-label')).toBe(LABEL);
    expect(video.getAttribute('poster')).toContain('clip-khalaktyrskie-skaly.poster');
    expect(video.muted).toBe(true);
    expect(video.getAttribute('preload')).toBe('none');
    expect(video.hasAttribute('src')).toBe(false);
    expect(page.querySelector('[data-place-clips] p')?.textContent).toBe(LABEL);
  });

  it('закрытие места и факты — выше видео', async () => {
    const page = await card(withClip, { closure: CLOSURE });
    const clips = page.querySelector('[data-place-clips]')!;
    const closure = [...page.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === CLOSURE.title)!;
    for (const above of [closure, page.querySelector('[data-place-facts]')!]) {
      expect(above.compareDocumentPosition(clips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('клипов нет или карточка из старого офлайн-кэша — блока нет', async () => {
    expect((await card({ ...PLACE, clips: [] } as PlaceData)).querySelector('[data-place-clips]')).toBeNull();
    cleanup();
    expect((await card(PLACE)).querySelector('[data-place-clips]')).toBeNull();
  });
});

describe('файл владельца', () => {
  const marker = JSON.parse(readFileSync(join(process.cwd(), MARKER), 'utf8')) as { items: Array<{ key: string; file: string }> };

  it('миграция 1570 ставит объекты из маркера заливки', () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1570_place_video_clips_khalaktyr_rocks.sql'), 'utf8');
    const keys = [...sql.matchAll(/'(videos\/[^']+)'/g)].map((m) => m[1]);
    expect(keys).toEqual([KEY, POSTER]);
    for (const k of keys) expect(marker.items.some((i) => i.key === k && i.file === `media/s3/${k}`), k).toBe(true);
  });

  it('ровно 6 секунд («первые 6 секунд»), H.264, без звуковой дорожки', () => {
    const bytes = readFileSync(join(process.cwd(), 'media/s3', KEY));
    const mvhd = bytes.indexOf('mvhd');
    expect(bytes.readUInt32BE(mvhd + 20) / bytes.readUInt32BE(mvhd + 16)).toBe(6);
    const text = bytes.toString('latin1');
    expect(text).toContain('avc1');
    expect(text).not.toMatch(/hdlr\0{8}soun/);
  });
});
