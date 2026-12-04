// @vitest-environment jsdom
/**
 * Свёрнутая лента /safety (05.12, после #4118): только действующие, без
 * дублей, 8–12 строк, цикл 40–60 с. Раскрытая — весь список. Закрытие парка
 * и ветер Росгидромета не выпадают ни при каком лимите.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AlertsTicker } from '@/components/safety/LiveStatus';
import type { SafetyAlert } from '@/app/_home/data';
import {
  compactTicker,
  dedupeAlerts,
  isLiftedNotice,
  tickerCycleSeconds,
  COMPACT_TICKER_MAX,
} from '@/lib/safety/ticker-compact';

const NOW = Date.parse('2026-12-04T21:00:00.000Z');
const row = (title: string, over: Partial<SafetyAlert> = {}): SafetyAlert => ({
  title, type: null, severity: 1, at: '2026-12-03T04:00:00.000Z', until: null,
  description: null, manual: false, basis: null, ...over,
});

const PARK = row('Природный парк «Налычево», «Вилючинский», «Южно-Камчатский», «Быстринский», «Ключевской» — маршруты закрыты', { type: 'park_closure', severity: 2, until: '2026-12-01T00:00:00.000Z' });
const WIND = row('Росгидромет: ветер — жёлтый уровень (север края)', { type: 'weather', severity: 1, at: '2026-12-04T20:20:00.000Z' });
const UST = row('Усть-Большерецк: проезд только для спецтранспорта', { type: 'road_closure', severity: 2 });
const KVERT = row('KVERT: Шивелуч — авиационный код красный (было: оранжевый)', { type: 'ash_cloud', severity: 3 });
const LIFTED = [
  row('На Камчатке возобновлено движение на закрытом ранее участке дороги «Анавгай — Палана»', { type: 'road_closure', at: '2026-11-28T00:00:00.000Z' }),
  row('На Камчатке полностью возобновили движение на закрытом ранее участке дороги «Анавгай — Палана»', { type: 'road_closure' }),
  row('Возобновлено движение для всех видов транспорта на участке с 230 по 321 км', { type: 'road_closure' }),
  row('Ограничение снято на участке Мильково — Ключи', { type: 'road_closure' }),
];

afterEach(() => cleanup());

describe('отбор «не в силе»', () => {
  it('снято / возобновлено / отменено — отбой', () => {
    for (const a of LIFTED) expect(isLiftedNotice(a)).toBe(true);
    expect(isLiftedNotice(row('Запрет отменён для легкового транспорта'))).toBe(true);
  });
  it('отрицание и тревоги — не отбой', () => {
    expect(isLiftedNotice(row('Движение не возобновлено, проезд закрыт'))).toBe(false);
    expect(isLiftedNotice(row('Авиарейсы отменены из-за метели'))).toBe(false);
    expect(isLiftedNotice(UST)).toBe(false);
    expect(isLiftedNotice(PARK)).toBe(false);
    expect(isLiftedNotice(row('Проезд закрыт до возобновления движения'))).toBe(false);
    expect(isLiftedNotice(row('Действует до снятия ограничений'))).toBe(false);
    expect(isLiftedNotice(row('Движение будет возобновлено после расчистки'))).toBe(false);
    expect(isLiftedNotice(row('Ограничения не сняты'))).toBe(false);
    expect(isLiftedNotice(row('Ограничение планируют снять в пятницу'))).toBe(false);
    expect(isLiftedNotice(WIND)).toBe(false);
  });
  it('технический срок закрытия парка не считается истёкшим; истёкший срок источника — да', () => {
    const r = compactTicker([PARK, row('Шторм до вечера', { type: 'weather', at: '2026-12-01T00:00:00.000Z', until: '2026-12-01T09:00:00.000Z' })], NOW);
    expect(r.shown).toEqual([PARK]);
  });
});

describe('дубли', () => {
  it('тот же текст с другой пунктуацией и регистром — одна запись, самая свежая', () => {
    const old = row('На побережье Алеутского округа возможно подтопление пирса', { at: '2026-12-01T00:00:00.000Z' });
    const fresh = row('на побережье алеутского округа — возможно подтопление пирса.', { at: '2026-12-04T00:00:00.000Z' });
    expect(dedupeAlerts([old, fresh])).toEqual([fresh]);
  });
  it('обрезанный заголовок («…») — дубль полного', () => {
    const full = row('Прогнозируется переливание песчаных кос морской водой и подтопление низменностей в Усть-Камчатском округе', { at: '2026-12-04T00:00:00.000Z' });
    const cut = row('Прогнозируется переливание песчаных кос морской водой и подтопление низменностей в…', { at: '2026-12-03T00:00:00.000Z' });
    expect(dedupeAlerts([cut, full])).toEqual([full]);
  });
  it('разные вулканы — разные записи', () => {
    expect(dedupeAlerts([row('Вулкан Шивелуч: не приближаться'), row('Вулкан Ключевской: не приближаться')])).toHaveLength(2);
  });
});

describe('лимит не теряет запреты и ветер', () => {
  const filler = Array.from({ length: 20 }, (_, i) => row(`Сводка ${i}: подтопление низменностей в районе ${i}`, { type: 'info', severity: 0 }));
  const feed = [...filler, ...LIFTED, KVERT, UST, PARK, WIND];

  it('не больше 12, сначала закрытия и опасность, остаток — в подписи', () => {
    const r = compactTicker(feed, NOW);
    expect(r.shown.length).toBe(COMPACT_TICKER_MAX);
    for (const a of [PARK, UST, WIND, KVERT]) expect(r.shown).toContain(a);
    for (const a of LIFTED) expect(r.shown).not.toContain(a);
    expect(r.more).toBe(r.active - COMPACT_TICKER_MAX);
  });

  it('цикл 40–60 с', () => {
    expect(tickerCycleSeconds(3)).toBe(40);
    expect(tickerCycleSeconds(10)).toBe(50);
    expect(tickerCycleSeconds(12)).toBe(60);
    expect(tickerCycleSeconds(31)).toBe(60);
  });

  it('свёрнутая лента: отбоев нет, подпись «ещё N»; раскрытая — весь список', () => {
    render(<AlertsTicker alerts={feed} activeOnly />);
    const visible = (re: RegExp) =>
      screen.queryAllByText(re).filter((el) => !el.closest('li')?.hasAttribute('aria-hidden'));
    expect(visible(/Налычево/)).toHaveLength(1);
    expect(visible(/Росгидромет/)).toHaveLength(1);
    expect(visible(/Усть-Большерецк/)).toHaveLength(1);
    expect(visible(/возобнов/i)).toHaveLength(0);
    const track = document.querySelector('.ticker-track') as HTMLElement;
    const sec = Number.parseFloat(track.style.animationDuration);
    expect(sec).toBeGreaterThanOrEqual(40);
    expect(sec).toBeLessThanOrEqual(60);
    const more = screen.getByTestId('ticker-more');
    expect(more.textContent).toMatch(/ещё \d+ — в полном списке/);
    fireEvent.click(more);
    expect(visible(/возобнов|снято/i).length).toBe(LIFTED.length);
    expect(document.querySelectorAll('.ticker-track > li').length).toBe(feed.length);
  });

  it('без activeOnly (главная) лента прежняя', () => {
    render(<AlertsTicker alerts={feed} lines={2} />);
    expect(screen.queryByTestId('ticker-more')).toBeNull();
    expect(screen.queryAllByText(/возобнов/i).length).toBeGreaterThan(0);
  });
});

describe('закрытие парков разными словами — одно событие', () => {
  it('тот же набор парков в другом порядке и с «на осенний период» схлопывается', () => {
    const a = row('Природный парк «Налычево», «Вилючинский», «Южно-Камчатский», «Быстринский», «Ключевской» — маршруты закрыты', { type: 'park_closure', at: '2026-12-03T00:00:00.000Z' });
    const b = row('Природный парк «Налычево», «Южно-Камчатский», «Быстринский», «Вилючинский» и «Ключевской» — маршруты закрыты на осенний период', { type: 'park_closure', at: '2026-11-20T00:00:00.000Z' });
    expect(dedupeAlerts([a, b])).toEqual([a]);
    const c = row('Природный парк «Налычево» — маршруты закрыты', { type: 'park_closure' });
    expect(dedupeAlerts([a, c])).toHaveLength(2);
  });
});
