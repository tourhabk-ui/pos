// @vitest-environment jsdom
/**
 * Отметки состояния пути в наблюдении (#5040, часть 2): снег, брод, дорога.
 *
 * Связка целиком: каждую отметку формы принимает приёмник (Zod) и знает
 * CHECK миграции 1676; отметка уходит без описания под своим названием, а
 * без сети ложится в очередь на телефоне. Что CHECK её пропускает на
 * настоящем сервере — tests/integration/route-observations.pg.test.ts.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NextRequest } from 'next/server';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import type { TrailObservationDraft } from '@/lib/offline/db';
import { REPORT_TYPE_LABELS, TRAIL_CONDITION_TYPES, TRAIL_CONDITIONS_CLEAR, isTrailCondition, showsOnHazardRadar } from '@/lib/safety/report-type-labels';

const disk = vi.hoisted(() => ({ obs: new Map<string, unknown>() }));
vi.mock('@/lib/offline/db', () => ({
  listTrailObservations: async () => [...disk.obs.values()],
  queueTrailObservation: async (i: { id: string }) => { disk.obs.set(i.id, i); },
  deleteTrailObservation: async (id: string) => { disk.obs.delete(id); },
  listFieldChecks: async () => [],
  queueFieldCheck: async () => undefined,
  deleteFieldCheck: async () => undefined,
}));

const queryMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => queryMock(...a) }));
vi.mock('@/lib/rate-limit', () => ({ createRateLimiter: () => ({ check: () => true }), getClientIp: () => '10.0.0.1' }));
vi.mock('@/lib/services/profanity-filter', () => ({ containsProfanity: async () => false }));

import { ObservationSheet } from '@/components/field/ObservationSheet';
import { POST } from '@/app/api/safety/reports/route';

const CONDITIONS = [...TRAIL_CONDITION_TYPES];
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const stored = () => [...disk.obs.values()] as TrailObservationDraft[];

beforeEach(() => {
  cleanup();
  disk.obs.clear();
  fetchMock.mockReset();
  queryMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

describe('названия отметок', () => {
  it('девять отметок, у каждой название «группа: ступень»', () => {
    expect(CONDITIONS).toHaveLength(9);
    expect(REPORT_TYPE_LABELS.ford_knee).toBe('Брод: по колено');
    expect(REPORT_TYPE_LABELS.snow_patchy).toBe('Снег на тропе: местами');
    expect(REPORT_TYPE_LABELS.road_4x4).toBe('Дорога: только 4x4');
    for (const c of CONDITIONS) expect(isTrailCondition(c) && REPORT_TYPE_LABELS[c]).toBeTruthy();
    expect(TRAIL_CONDITIONS_CLEAR).toEqual(['snow_none', 'ford_ankle', 'road_car']);
    expect(isTrailCondition('bear')).toBe(false);
    expect(isTrailCondition('toString')).toBe(false);
  });

  it('радар опасностей: «снега нет», «брод по щиколотку», «проходит легковая» — не точка; остальное — точка', () => {
    expect(TRAIL_CONDITION_TYPES.filter((t) => !showsOnHazardRadar(t))).toEqual(['snow_none', 'ford_ankle', 'road_car']);
    for (const t of ['bear', 'rockfall', 'trail', 'ford_no', 'road_4x4', 'snow_full']) expect(showsOnHazardRadar(t), t).toBe(true);
  });

  it('каждую отметку знает CHECK миграции 1676', () => {
    const m = readFileSync(join(process.cwd(), 'migrations/1676_trail_report_conditions.sql'), 'utf8');
    for (const c of [...CONDITIONS, 'bear', 'rockfall', 'weather', 'other', 'animal', 'plant', 'hazard', 'trail']) {
      expect(m).toContain(`'${c}'`);
    }
  });
});

describe('приёмник /api/safety/reports', () => {
  it('принимает каждую отметку и пишет её как есть', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 'r1' }] });
    for (const c of CONDITIONS) {
      const res = await POST(new Request('http://localhost/api/safety/reports', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ report_type: c, text: REPORT_TYPE_LABELS[c], lat: 53.2, lng: 158.8 }),
      }) as unknown as NextRequest);
      expect(res.status, c).toBe(201);
    }
    const types = queryMock.mock.calls.map((call) => (call[1] as unknown[])[0]);
    expect(types).toEqual(CONDITIONS);
  });

  it('неизвестная отметка — 400', async () => {
    const res = await POST(new Request('http://localhost/api/safety/reports', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ report_type: 'ford_waist', text: 'Брод по пояс', lat: 53.2, lng: 158.8 }),
    }) as unknown as NextRequest);
    expect(res.status).toBe(400);
  });
});

describe('форма наблюдения', () => {
  const open = () => render(<ObservationSheet open onClose={() => {}} lat={53.1} lng={158.6} />);

  it('«Брод: по колено» без описания уходит под названием отметки', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, data: { id: 'srv-1' } }), { status: 201 }));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Брод: по колено' }));
    expect(screen.getByText('Подробности, если есть')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Отправить наблюдение/ }));
    await screen.findByText('Наблюдение отправлено');
    const post = fetchMock.mock.calls.find(([url]) => url === '/api/safety/reports');
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ report_type: 'ford_knee', text: 'Брод: по колено', lat: 53.1, lng: 158.6 });
  });

  it('без сети отметка ложится в очередь на телефоне и ждёт связи', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Снег на тропе: сплошной' }));
    fireEvent.click(screen.getByRole('button', { name: /Сохранить — отправится/ }));
    await screen.findByText('Сохранено на телефоне');
    await waitFor(() => expect(stored()).toHaveLength(1));
    expect(stored()[0]).toMatchObject({ reportType: 'snow_full', text: 'Снег на тропе: сплошной' });
    expect(stored()[0]?.rejected).toBeUndefined();
  });

  it('обычная категория без описания по-прежнему просит описать', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /Медведь/ }));
    fireEvent.click(screen.getByRole('button', { name: /Отправить наблюдение/ }));
    expect(screen.getByText('Опишите наблюдение — хотя бы пару слов')).toBeTruthy();
    expect(stored()).toHaveLength(0);
  });
});
