/**
 * «Факты проверены» на посадочной — только день ручной сверки (23.12, §0).
 *
 * Страница пропуска «Устой-М» писала «факты проверены 23 декабря», хотя пропуск
 * сверяли 19-го: в строку вставала дата свежей погоды или опроса МЧС. Живые
 * данные теперь названы рядом и поимённо. Судится рендером настоящих страниц.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { LandingContent } from '@/components/landings/LandingContent';
import { landingBySlug } from '@/lib/landings/landings';
import { liveDataNote } from '@/lib/landings/live-data-note';
import { buildPropuskStatus } from '@/lib/landings/propusk-status';
import { buildAvachinskyStatus } from '@/lib/landings/avachinsky-status';
import { buildKlyuchevskayaStatus } from '@/lib/landings/klyuchevskaya-status';
import { BERINGIYA_2027_CHECKED } from '@/components/landings/BeringiyaStatus';
import { KOMANDORY_CHECKED } from '@/components/landings/KomandoryContext';
import { formatRecordDate } from '@/lib/seo/record-modified';
import type { VolcanoInput } from '@/lib/kuzmich/volcano-tool';
import type { CurrentSafetyStatus } from '@/lib/safety/current-status';

const seen = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock('@/components/landings/LandingPage', () => ({
  LandingPage: (p: Record<string, unknown>) => { seen.props = p; return null; },
  landingPageMetadata: () => ({}),
}));

afterEach(cleanup);

const LIVE = '2026-12-23T05:00:00.000Z';
const safety = { dataUpdatedAt: LIVE, feedTitles: [], feedCount: 0, hasAlert: false, maxSeverity: 0, topTitle: null } as unknown as CurrentSafetyStatus;
const volcano = (name: string): VolcanoInput => ({
  kvert: [{ ark: null, place_name: null, name, acc: 'green', ash_height_m: null, observed_at: null, polled_at: LIVE }], kfegsDate: null, kfegs: [],
});
const kvert = volcano('Ключевской');

function line(slug: string, p: Partial<React.ComponentProps<typeof LandingContent>>) {
  const { container } = render(<LandingContent landing={landingBySlug(slug)} tours={null} {...p} />);
  return { container, el: container.querySelector('[data-record-modified]')! };
}

describe('дата сверки и дата живых данных — разные', () => {
  it('пропуск «Устой-М»: сверено 26 декабря, свежая сводка МЧС — отдельно; в разметке — время снимка', () => {
    const s = buildPropuskStatus({ weather: null, safety, closure: null });
    const { el, container } = line('propusk-ustoj-m-vilyuchinskij-pereval', { liveModifiedAt: s.dateModified, liveData: s.liveData });
    expect(el.textContent).toBe('Редакция Vedar · факты проверены 26 декабря 2026 · сводка МЧС — на 23 декабря 2026');
    // Сверка 26.12.2026 позже снимка МЧС 23.12 — в разметке дата сверки.
    expect(container.innerHTML).toContain(`"dateModified":"2026-12-26T00:00:00.000Z"`);
  });

  it('Авачинский и Ключевская: дата сверки не едет за опросом', () => {
    const a = buildAvachinskyStatus({ volcano: null, weather: null, safety, closure: null });
    expect(line('voshozhdenie-na-avachinskij-vulkan', { liveModifiedAt: a.dateModified, liveData: a.liveData }).el.textContent)
      .toMatch(/факты проверены 19 декабря 2026 · сводка МЧС — на 23 декабря 2026$/);
    cleanup();
    const k = buildKlyuchevskayaStatus(kvert, Date.parse(LIVE));
    const landing = landingBySlug('klyuchevskaya-sopka-izverzhenie');
    expect(line('klyuchevskaya-sopka-izverzhenie', { liveModifiedAt: k.dateModified, liveData: k.liveData }).el.textContent)
      .toBe(`Редакция Vedar · факты проверены ${formatRecordDate(landing.date)} · код KVERT — на 23 декабря 2026`);
  });

  it('ответил опрос другого вулкана — дата кода этого вулкана не говорится', () => {
    const other = volcano('Карымский');
    expect(buildKlyuchevskayaStatus(other, Date.parse(LIVE)).liveData).toBeNull();
    expect(buildAvachinskyStatus({ volcano: other, weather: null, safety: null, closure: null }).liveData).toBeNull();
  });

  it('ни один источник не ответил — подписи о свежих данных нет', () => {
    const s = buildPropuskStatus({ weather: null, safety: null, closure: null });
    expect(s.liveData).toBeNull();
    expect(line('propusk-ustoj-m-vilyuchinskij-pereval', { liveModifiedAt: s.dateModified, liveData: s.liveData }).el.textContent)
      .toBe('Редакция Vedar · факты проверены 26 декабря 2026');
  });

  it('названы только источники самого позднего дня', () => {
    expect(liveDataNote([{ name: 'погода', at: LIVE }, { name: 'сводка МЧС', at: '2026-12-20T05:00:00Z' }]))
      .toEqual({ label: 'погода — на', at: LIVE });
    expect(liveDataNote([{ name: 'погода', at: LIVE }, { name: 'сводка МЧС', at: LIVE }])!.label).toBe('погода, сводка МЧС — на');
  });

  it('Берингия и Командоры: сверенный вручную день виден, как и был', async () => {
    for (const [mod, day] of [
      [await import('@/app/gonka-beringiya/page'), BERINGIYA_2027_CHECKED],
      [await import('@/app/komandorskie-ostrova-kak-popast/page'), KOMANDORY_CHECKED],
    ] as const) {
      seen.props = null;
      render(await (mod.default as () => React.ReactElement | Promise<React.ReactElement>)());
      expect(seen.props!.factsCheckedAt).toBe(day);
      cleanup();
      const { el } = line(String(seen.props!.slug), { factsCheckedAt: seen.props!.factsCheckedAt as string });
      expect(el.textContent).toBe(`Редакция Vedar · факты проверены ${formatRecordDate(day)}`);
    }
  });
});
