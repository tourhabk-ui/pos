/**
 * Шапка мобильной главной после «SOS · 112» (#4359): на 360 px «5+
 * предупреждений» не влезала. До 389 px предупреждения пишутся коротко
 * («5+ предупр.») — целым словом, без многоточия (обрезка статуса запрещена,
 * 833120d). SOS остаётся «SOS · 112» и ведёт на /sos. Пиксели меряет
 * scripts/measure-header-budget.mjs.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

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

function renderHome(safety: Partial<HomeV8Data['safety']>) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  const data: HomeV8Data = {
    safety: { activeCount: 0, maxSeverity: 0, alerts: [], volcanoes: [], updatedAt: new Date().toISOString(), ...safety },
    seismic: { events: [], source: 'none', updatedAt: null, checkedAt: null },
    radar: { hazards: [], center: { lat: 53.04, lng: 158.65, label: 'Петропавловск-Камчатский' } },
    zones: { open: 0, total: 0, updatedAt: null },
    plates: [], transfer: null, stay: null, explore: [], feed: [], stats: [], elements: [],
  };
  return render(<HomeV8Client data={data} weather={NO_WEATHER} />).container;
}

describe('шапка мобильной главной: короткая форма предупреждений на узком экране', () => {
  it('«5+ предупреждений»: полный текст и короткая форма «5+ предупр.» рядом', () => {
    const c = renderHome({ activeCount: 5, maxSeverity: 1 });
    const pill = c.querySelector('.v7 .topbar a.pill')!;
    expect(pill.className).toContain('pill-warning');
    expect(pill.querySelector('.pt-full')?.textContent).toBe('5+ предупреждений');
    expect(pill.querySelector('.pt-short')?.textContent).toBe('5+ предупр.');
  });

  it('«2 предупреждения» → «2 предупр.»', () => {
    const c = renderHome({ activeCount: 2, maxSeverity: 1 });
    const pill = c.querySelector('.v7 .topbar a.pill')!;
    expect(pill.querySelector('.pt-short')?.textContent).toBe('2 предупр.');
  });

  it('«Опасность» не сокращается', () => {
    const c = renderHome({ activeCount: 1, maxSeverity: 2 });
    const pill = c.querySelector('.v7 .topbar a.pill')!;
    expect(pill.textContent).toBe('Опасность');
    expect(pill.querySelector('.pt-short')).toBeNull();
  });

  it('CSS: короткая форма только до 389 px, без многоточия', () => {
    const c = renderHome({ activeCount: 5, maxSeverity: 1 });
    const css = [...c.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
    expect(css).toMatch(/@media \(max-width:389px\)\{\.v7 \.pill \.pt-full\{display:none\}\.v7 \.pill \.pt-short\{display:inline\}\}/);
    const pillRule = /\.v7 \.pill\{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(pillRule).not.toContain('text-overflow');
  });

  it('SOS не тронута: «SOS · 112», /sos', () => {
    const c = renderHome({ activeCount: 5, maxSeverity: 1 });
    const sos = c.querySelector('.v7 .topbar a[data-emergency-action]')!;
    expect(sos.textContent).toBe('SOS · 112');
    expect(sos.getAttribute('href')).toBe('/sos');
  });
});
