// @vitest-environment jsdom
/**
 * Закрытие дороги, после которого движение возобновили (01.01.2027): закрытие
 * остаётся в списке, под ним — пометка. Шапка — lib/safety/reopened-later.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { Svodka } from '@/lib/svodka/svodka';

const loaded = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/lib/svodka/svodka', async (orig) => ({
  ...(await orig<typeof import('@/lib/svodka/svodka')>()),
  loadSvodka: async () => loaded.value,
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));

import SvodkaPage from '@/app/svodka/page';
import { svodkaText } from '@/lib/svodka/svodka';
import { formatSafetyStatusForAgent, type CurrentSafetyStatus } from '@/lib/safety/current-status';
import { namedPlaceStems, reopenedLater } from '@/lib/safety/reopened-later';

afterEach(cleanup);

const CLOSED = 'Дорога закрыта до утра. Надеемся, вам сегодня ночью не нужно в Усть-Камчатск';
const OPEN = 'На Камчатке возобновлено движение на участке автодороги Мильково — Ключи — Усть-Камчатск';
const EVENING = '2026-12-31T10:58:00Z';
const MORNING = '2026-12-31T22:30:00Z';
const pair = (closed: string, open: string, closedAt: string | null = EVENING, openAt: string | null = MORNING) =>
  reopenedLater([open, closed], [{ createdAt: openAt }, { createdAt: closedAt }]);

describe('когда под закрытием стоит пометка', () => {
  it('движение возобновили позже и назвали то же место — у закрытия, не у открытия', () => {
    expect(pair(CLOSED, OPEN)).toEqual([false, true]);
  });
  it('место узнаётся в другом падеже', () => {
    expect(pair('Дорога на Палану остаётся закрытой', 'На автозимнике возобновили движение между Воямполкой и Паланой')).toEqual([false, true]);
    expect(pair('Дорога на Октябрьский закрыта', 'Возобновили движение между селом Усть-Большерецк и посёлком Октябрьским')).toEqual([false, true]);
  });
  it('закрыли снова после открытия — пометки нет', () => {
    expect(pair(CLOSED, OPEN, MORNING, EVENING)).toEqual([false, false]);
  });
  it('другое место, место не названо или время не записано — пометки нет', () => {
    expect(pair('Дорога на Усть-Большерецк закрыта', OPEN)).toEqual([false, false]);
    expect(pair('Закрыт проезд к вулкану Ключевской', 'Возобновлено движение на участке Мильково — Ключи')).toEqual([false, false]);
    expect(pair('Движение закрыто из-за метели', 'Движение возобновлено в полном объёме')).toEqual([false, false]);
    expect(pair(CLOSED, OPEN, null)).toEqual([false, false]);
    expect(pair(CLOSED, OPEN, EVENING, null)).toEqual([false, false]);
    expect(reopenedLater([OPEN, CLOSED], null)).toEqual([false, false]);
  });
  it('обещание открыть и не дорожная строка — не открытие и не закрытие', () => {
    expect(pair(CLOSED, 'Движение до Усть-Камчатска будет возобновлено после расчистки')).toEqual([false, false]);
    expect(pair('В Усть-Камчатске ожидается метель', OPEN)).toEqual([false, false]);
  });
  it('край, страна, ведомство и слово после двоеточия местом не считаются', () => {
    expect(namedPlaceStems('Закрыт проезд на Камчатке, в Камчатском крае')).toEqual([]);
    expect(pair('МЧС России: Дорога на Палану закрыта, сообщило Министерство транспорта', 'МЧС России: Дорога до Усть-Камчатска, движение возобновлено. Об этом пишет Министерство транспорта')).toEqual([false, false]);
  });
});

const safety = {
  hasAlert: true, maxSeverity: 2, activeCount: 2, topTitle: OPEN, topType: 'road_closure', dataUpdatedAt: null,
  source: 'МЧС России по Камчатскому краю', feedCount: 2, feedTitles: [OPEN, CLOSED],
  feedWhen: [{ createdAt: MORNING, expiresAt: null, manual: false }, { createdAt: EVENING, expiresAt: null, manual: false }],
} as CurrentSafetyStatus;
const svodka: Svodka = { dateLabel: '1 января', generatedAt: '2027-01-01T06:00:00.000Z', safety, volcanoes: null, weather: [] };
const NOTE = /позже пришло сообщение, что движение возобновили/i;

describe('где её видно', () => {
  it('на странице — внутри строки закрытия, само закрытие на месте', async () => {
    loaded.value = svodka;
    render(await SvodkaPage());
    const closed = screen.getAllByRole('listitem').find((li) => li.textContent?.startsWith(CLOSED));
    expect(closed?.textContent).toMatch(NOTE);
    const open = screen.getAllByRole('listitem').find((li) => li.textContent?.startsWith(OPEN));
    expect(open?.textContent).toBe(OPEN);
  });
  it('в тексте пересылки и в ответе ИИ-агенту — строкой под закрытием', () => {
    for (const text of [svodkaText(svodka), formatSafetyStatusForAgent(safety, null, Date.parse('2027-01-01T06:00:00Z'))]) {
      const lines = text.split('\n');
      const at = lines.findIndex((l) => l.includes(CLOSED));
      expect(lines.slice(at + 1, at + 3).join(' ')).toMatch(NOTE);
      expect(lines.filter((l) => NOTE.test(l))).toHaveLength(1);
    }
  });
});
