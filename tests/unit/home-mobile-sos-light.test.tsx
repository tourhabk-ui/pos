/**
 * Мобильная главная `/` несёт свою шапку `.v7 .topbar`, а не общий Header.
 * После #4356 там оставалась контурная «SOS» без 112. Теперь — та же
 * светлая «SOS · 112» из EmergencyAction light: белая, обводка 2 px #E11D2E,
 * текст #C8102E, 44 px, ссылка /sos; офлайн-ветка (инлайн-панель) прежняя.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

import HomeV8Client from '@/app/_home/_HomeV8Client';
import type { HomeV8Data } from '@/app/_home/data';
import type { HomeWeather } from '@/lib/weather/home-widget-types';

const NO_WEATHER: HomeWeather = { kind: 'failed' };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('мобильная главная: своя шапка .topbar', () => {
  it('SOS — светлая «SOS · 112», ведёт на /sos', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const data: HomeV8Data = {
      safety: { activeCount: 0, maxSeverity: 0, alerts: [], volcanoes: [], updatedAt: null },
      seismic: { events: [], source: 'none', updatedAt: null, checkedAt: null },
      radar: { hazards: [], center: { lat: 53.04, lng: 158.65, label: 'Петропавловск-Камчатский' } },
      zones: { open: 0, total: 0, updatedAt: null },
      plates: [], transfer: null, stay: null, explore: [], feed: [], stats: [], elements: [],
    };
    const { container } = render(<HomeV8Client data={data} weather={NO_WEATHER} />);
    const bar = container.querySelector('.v7 .topbar');
    expect(bar).not.toBeNull();
    const all = bar!.querySelectorAll('a[data-emergency-action]');
    expect(all.length).toBe(1);
    const sos = all[0] as HTMLAnchorElement;
    expect(sos.textContent).toBe('SOS · 112');
    expect(sos.getAttribute('href')).toBe('/sos');
    expect(sos.style.background).toMatch(/#fff|255,\s*255,\s*255/i);
    expect(sos.style.border).toMatch(/^2px solid/);
    expect(sos.style.border).toMatch(/#e11d2e|225,\s*29,\s*46/i);
    expect(sos.style.color).toMatch(/#c8102e|200,\s*16,\s*46/i);
    expect(sos.style.height).toBe('44px');
    expect(sos.style.minHeight).toBe('44px');
  });

  it('офлайн-ветка главной (инлайн-панель) не тронута', () => {
    const src = readFileSync('app/_home/_HomeV8Client.tsx', 'utf8');
    expect(src).toContain('<EmergencyAction light onOfflineFallback={() => setSosOpen(true)} />');
  });
});
