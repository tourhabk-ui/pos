// @vitest-environment jsdom
/**
 * /en/safety (владелец 24.12). Судит рендером: «не прочиталось» не читается как
 * «спокойно», имена вулканов — латиницей, тревоги — словами источника, факты и
 * адреса источников — те же, что на русской /safety.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, within } from '@testing-library/react';

const status = vi.fn();
const input = vi.fn();
vi.mock('@/lib/safety/current-status', () => ({ getCurrentSafetyStatus: () => status() }));
vi.mock('@/lib/safety/ingest-run', () => ({ lastIngestAt: async () => '2026-12-24T03:00:00.000Z' }));
vi.mock('@/lib/kuzmich/volcano-tool', async (orig) => ({
  ...(await orig<typeof import('@/lib/kuzmich/volcano-tool')>()),
  loadVolcanoInput: () => input(),
}));

import { enApproachBan, enVolcanoName, loadEnSafetyLive } from '@/lib/safety/en-safety-live';
import { EnSafetyLive, enStamp } from '@/components/en/EnSafetyLive';
import { EN_SAFETY_CONTACTS, EN_SAFETY_LEAD, EN_SAFETY_SECTIONS, EN_SAFETY_SOURCES } from '@/lib/seo/en-safety-page';
import { SAFETY_SOURCES } from '@/lib/seo/safety-page';
import { KRONOTSKY_RULES, MCHS_REGISTRATION_LEAD } from '@/lib/facts/kamchatka';

const NOW = new Date('2026-12-24T04:00:00Z');
const AT = '2026-12-24T03:30:00.000Z';
const kvert = (o: Record<string, unknown> = {}) => ({
  ark: null, place_name: 'Вулкан Шивелуч', name: 'SHEVELUCH', acc: 'orange', ash_height_m: 8000, observed_at: '2026-12-23T00:00:00Z', polled_at: AT, ...o,
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  status.mockResolvedValue({ feedTitles: ['Вилючинский перевал закрыт'] });
  input.mockResolvedValue({ kvert: [kvert()], kfegsDate: '2026-12-23', kfegs: [{ ark: null, place_name: 'Вулкан Шивелуч', name: 'Шивелуч', name_en: 'SHEVELUCH', color: 'red', raw: '', seismicity: null }] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('живой блок', () => {
  it('вулкан — латиницей, обе шкалы словами; тревога — словами источника с lang=ru', async () => {
    const { container } = render(<EnSafetyLive live={await loadEnSafetyLive(NOW)} />);
    const rows = screen.getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows.join('|')).toContain('Sheveluch');
    expect(rows.join('|')).toContain('orange, ash up to 8 km');
    expect(rows.join('|')).not.toMatch(/[а-яё]/i);
    expect(within(container.querySelector('[lang="ru"]') as HTMLElement).getByText('Вилючинский перевал закрыт')).toBeInTheDocument();
    expect(container).toHaveTextContent('Data collected 24 December 2026, 15:30');
  });

  it('источники не ответили — «не загрузилось», слов о спокойствии нет', async () => {
    status.mockRejectedValue(new Error('db'));
    input.mockResolvedValue({ kvert: null, kfegsDate: null, kfegs: null });
    const live = await loadEnSafetyLive(NOW);
    expect(live).toMatchObject({ alerts: null, volcanoes: null });
    const { container } = render(<EnSafetyLive live={live} />);
    expect(container).toHaveTextContent('We could not load the alerts');
    expect(container).toHaveTextContent('We could not load the volcano codes');
    expect(container).not.toHaveTextContent(/no current alerts|No volcano is above normal/);
  });

  it('прочитана одна шкала — список с оговоркой о неполноте, а не «все в норме»', async () => {
    input.mockResolvedValue({ kvert: [kvert({ acc: 'green', ash_height_m: null })], kfegsDate: null, kfegs: null });
    const { container } = render(<EnSafetyLive live={await loadEnSafetyLive(NOW)} />);
    expect(container).toHaveTextContent('No raised codes in the data we have');
    expect(container).toHaveTextContent('We could not load the Geophysical Survey report. This list may be incomplete.');
  });

  it('запрет подходить к вулкану — по-английски, прочие и незнакомый вулкан — как опубликовано', async () => {
    expect(enApproachBan('Вулкан Мутновский: не приближаться')).toBe('Mutnovsky volcano: do not approach');
    expect(enApproachBan('Вулкан Шивелуч: не ближе 7,5 км к вершине')).toBe('Sheveluch volcano: stay at least 7.5 km from the summit');
    expect(enApproachBan('Вулкан Небывалый: не приближаться')).toBeNull();
    expect(enApproachBan('Вулкан Шивелуч: выброс пепла')).toBeNull();
    status.mockResolvedValue({ feedTitles: ['Вулкан Мутновский: не приближаться', 'Дорога закрыта'] });
    const { container } = render(<EnSafetyLive live={await loadEnSafetyLive(NOW)} />);
    const alerts = container.querySelector('[data-en-alerts]') as HTMLElement;
    expect(within(alerts).getByText('Mutnovsky volcano: do not approach')).toBeInTheDocument();
    expect(alerts).toHaveTextContent('1 more, shown in Russian');
    expect(alerts.querySelector('[lang="ru"]')).toHaveTextContent('Дорога закрыта');
    expect(alerts.querySelector('[lang="ru"]')).not.toHaveTextContent('Мутновский');
  });

  it('предупреждений больше, чем в списке, — сказано, сколько не показано', async () => {
    status.mockResolvedValue({ feedTitles: ['Дорога закрыта'], feedCount: 4 });
    const { container } = render(<EnSafetyLive live={await loadEnSafetyLive(NOW)} />);
    expect(container).toHaveTextContent('3 more alerts are in force and not shown here');
    // Лента этих предупреждений — на /safety; на /safety/incidents стоят места, а не лента.
    expect(within(container).getByRole('link', { name: /alert feed/ })).toHaveAttribute('href', '/safety');
    cleanup();
    status.mockResolvedValue({ feedTitles: ['Дорога закрыта'], feedCount: 1 });
    expect(render(<EnSafetyLive live={await loadEnSafetyLive(NOW)} />).container).not.toHaveTextContent('in force');
  });

  it('запрет подходить за пределом списка всё равно показан и не посчитан среди непоказанных', async () => {
    status.mockResolvedValue({
      feedTitles: ['Дорога закрыта', 'Вулкан Шивелуч: не приближаться'],
      approachBans: ['Вулкан Шивелуч: не приближаться', 'Вулкан Мутновский: не приближаться'],
      feedCount: 5,
    });
    const { container } = render(<EnSafetyLive live={await loadEnSafetyLive(NOW)} />);
    expect(screen.getAllByText('Sheveluch volcano: do not approach')).toHaveLength(1);
    expect(screen.getByText('Mutnovsky volcano: do not approach')).toBeInTheDocument();
    expect(container).toHaveTextContent('2 more alerts are in force and not shown here');
  });

  it('лента не прочиталась — одни запреты за неё не выдаются', async () => {
    status.mockResolvedValue({ feedTitles: null, approachBans: null, feedCount: null });
    expect((await loadEnSafetyLive(NOW)).alerts).toBeNull();
  });

  it('непрочитанная или устаревшая шкала — «unknown» и предупреждение, а не «кода нет»', async () => {
    input.mockResolvedValue({ kvert: [kvert({ polled_at: '2026-12-22T00:00:00Z' })], kfegsDate: '2026-11-01', kfegs: [] });
    const old = render(<EnSafetyLive live={await loadEnSafetyLive(NOW)} />).container;
    expect(old).toHaveTextContent('KVERT codes here are out of date');
    expect(old).toHaveTextContent('Geophysical Survey report is out of date');
    expect(old.querySelector('table')).toHaveTextContent('unknown');
    expect(old.querySelector('table')).not.toHaveTextContent('not listed');
    cleanup();
    input.mockResolvedValue({ kvert: null, kfegsDate: '2026-12-23', kfegs: [{ ark: null, place_name: null, name: 'Горелый', name_en: 'GORELY', color: 'yellow', raw: '', seismicity: null }] });
    const half = render(<EnSafetyLive live={await loadEnSafetyLive(NOW)} />).container;
    expect(half).toHaveTextContent('We could not load the KVERT codes');
    expect(half.querySelector('table')).not.toHaveTextContent('no code');
  });

  it('каждый вулкан из заголовков запрета назван латиницей', () => {
    for (const n of ['Шивелуч', 'Ключевской', 'Безымянный', 'Камень', 'Толбачик', 'Авачинский', 'Корякский', 'Козельский', 'Мутновский',
      'Горелый', 'Вилючинский', 'Карымский', 'Малый семячик', 'Кроноцкий', 'Узон', 'Жупановский', 'Крашенинникова', 'Ичинский', 'Алаид', 'Эбеко']) {
      expect(enApproachBan(`Вулкан ${n}: не приближаться`), n).toMatch(/^[A-Z][A-Za-z ]+ volcano: do not approach$/);
    }
  });

  it('имена вулканов', () => {
    expect(enVolcanoName({ name: 'Малый Семячик', aliases: ['MALY SEMYACHIK'] })).toBe('Maly Semyachik');
    expect(enVolcanoName({ name: 'Неизвестный', aliases: ['SOME PEAK (CAVW #1)'] })).toBe('Some Peak');
    expect(enVolcanoName({ name: 'Неизвестный', aliases: [] })).toBe('Неизвестный');
    expect(enStamp('2026-12-24T03:30:00.000Z')).toBe('24 December 2026, 15:30');
  });
});

describe('текст', () => {
  it('источники — те же адреса, что у русской /safety', () => {
    const ru = new Set(SAFETY_SOURCES.map((s) => s.href));
    expect(EN_SAFETY_SOURCES.length).toBeGreaterThan(5);
    for (const s of EN_SAFETY_SOURCES) if (s.href) expect(ru.has(s.href), s.href).toBe(true);
  });

  it('срок регистрации и дистанция — из реестра фактов, русских слов в правилах нет, кроме имени ведомства', () => {
    const text = [EN_SAFETY_LEAD, ...EN_SAFETY_SECTIONS.flatMap((s) => [s.heading, ...s.paragraphs]), ...EN_SAFETY_CONTACTS.map((c) => c.label)].join('\n');
    expect(text).toContain(`${MCHS_REGISTRATION_LEAD.value} working days`);
    expect(text).toContain(`${KRONOTSKY_RULES.animalDistanceM} metres`);
    expect(text.replace(/МЧС/g, '')).not.toMatch(/[а-яё]/i);
    expect(text).not.toMatch(/\b(completely safe|100%|guarantee)/i);
  });
});
