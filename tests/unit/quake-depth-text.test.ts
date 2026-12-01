/**
 * #3904 (слово владельца 30.11: «3б») — землетрясение называется с глубиной
 * очага, а сводка по краю не зовёт «вне ленты туриста» толчок, по которому
 * место уже предупреждено.
 *
 * Что было 28.11. Толчок ML 6.2, очаг на глубине 189 км. Сводка называла его
 * заголовком «Землетрясение ML 6.2 — 72 км от Петропавловска-Камчатского» —
 * расстояние до эпицентра есть, глубины нет. Та же сводка писала «Остальные 7
 * — вне ленты туриста: землетрясения — 1», а перевал, кордон и парк в ту же
 * минуту стояли красными именно по нему.
 *
 * Сторож — вызовом (правило 13.10): фраза глубины, строка тревоги, текст
 * сводки для агента и настоящий `getCurrentSafetyStatus` на подставных
 * строках базы. Двойник фразы в SQL и строку места в пересчёте держит
 * tests/integration/alert-place-scope.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fx = vi.hoisted(() => ({
  query: async (_sql: string, _params?: unknown[]): Promise<{ rows: unknown[] }> => ({ rows: [] }),
}));

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('@/lib/database', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/database')>()),
  query: vi.fn(async (sql: string, params?: unknown[]) => fx.query(sql, params)),
}));

import {
  alertLineWithQuakeDepth, knownQuakeDepthKm, quakeDepthPhrase, quakeTextNamesDepth, QUAKE_ALERT_TYPE,
} from '@/lib/safety/quake-depth';
import { parseSafetyText } from '@/lib/quality/channel-parity';
import { alertLineIsTitle } from '@/lib/safety/alert-line';
import { MAX_HYPOCENTER_DEPTH_KM, hypocentralKm } from '@/lib/services/safety/shaking';
import {
  formatSafetyStatusForAgent, getCurrentSafetyStatus, outsideFeedLine, quakesOnPlacesLine,
  type CurrentSafetyStatus,
} from '@/lib/safety/current-status';

const QUAKE = 'Землетрясение ML 6.2 — 72 км от Петропавловска-Камчатского';
const NOW = Date.parse('2026-11-28T19:40:00Z');

describe('глубина очага словами', () => {
  it('число из базы — целыми километрами; NUMERIC приходит строкой', () => {
    expect(quakeDepthPhrase(189.1)).toBe('глубина очага 189 км');
    expect(quakeDepthPhrase('40.5')).toBe('глубина очага 41 км');
    expect(quakeDepthPhrase(MAX_HYPOCENTER_DEPTH_KM)).toBe(`глубина очага ${MAX_HYPOCENTER_DEPTH_KM} км`);
  });

  it('мельче полукилометра — «менее 1 км», а не «0 км»', () => {
    expect(quakeDepthPhrase(0.4)).toBe('глубина очага менее 1 км');
    expect(quakeDepthPhrase(0.5)).toBe('глубина очага 1 км');
  });

  it('глубины нет — фразы нет: ноль, минус, глубже потолка, пусто, не число', () => {
    for (const v of [null, undefined, '', '  ', 0, -12, MAX_HYPOCENTER_DEPTH_KM + 0.1, Number.NaN, Number.POSITIVE_INFINITY, 'сто', {}]) {
      expect(knownQuakeDepthKm(v), String(v)).toBeNull();
      expect(quakeDepthPhrase(v), String(v)).toBeNull();
    }
  });

  it('«известна» — то же правило, по которому глубина входит в расчёт балла', () => {
    // Глубина, которую текст называет, обязана быть той, что считалась:
    // иначе строка говорит «189 км», а место красилось как от мелкого толчка.
    for (const d of [0, -5, 0.1, 33, 189.1, MAX_HYPOCENTER_DEPTH_KM, MAX_HYPOCENTER_DEPTH_KM + 1]) {
      const usedInScore = hypocentralKm(72, d) !== 72;
      expect(knownQuakeDepthKm(d) !== null, String(d)).toBe(usedInScore);
    }
  });
});

describe('глубина названа в тексте самой записи', () => {
  it('в описании или в заголовке, с любой буквы', () => {
    expect(quakeTextNamesDepth(QUAKE, 'Эпицентр в 80 км от города, на глубине 60 км.')).toBe(true);
    // Бюллетень EQKam: слово с заглавной, ноль в колонку не пишется.
    expect(quakeTextNamesDepth(QUAKE, 'Глубина (КМ): 0')).toBe(true);
    expect(quakeTextNamesDepth('Землетрясение ML 6.2 — к востоку от города на глубине', null)).toBe(true);
    expect(quakeTextNamesDepth('ГЛУБИНА 40', '')).toBe(true);
  });

  it('не названа — false; пустые поля не мешают', () => {
    expect(quakeTextNamesDepth(QUAKE, 'Эпицентр в 80 км от города.')).toBe(false);
    expect(quakeTextNamesDepth(QUAKE, null)).toBe(false);
    expect(quakeTextNamesDepth(null, undefined)).toBe(false);
    expect(quakeTextNamesDepth()).toBe(false);
  });
});

describe('строка тревоги: заголовок землетрясения с глубиной', () => {
  it('землетрясение с записанной глубиной — «заголовок: глубина очага N км»', () => {
    expect(alertLineWithQuakeDepth(QUAKE, QUAKE_ALERT_TYPE, 189.1)).toBe(`${QUAKE}: глубина очага 189 км`);
  });

  it('глубина не записана или тревога не землетрясение — заголовок как есть', () => {
    expect(alertLineWithQuakeDepth(QUAKE, QUAKE_ALERT_TYPE, null)).toBe(QUAKE);
    expect(alertLineWithQuakeDepth('Штормовое предупреждение', 'weather', 40)).toBe('Штормовое предупреждение');
    expect(alertLineWithQuakeDepth('Цунами', null, 40)).toBe('Цунами');
  });

  it('строка с глубиной узнаётся по заголовку тем же правилом, что строка закрытия парка', () => {
    const line = alertLineWithQuakeDepth(QUAKE, QUAKE_ALERT_TYPE, 40);
    expect(line).not.toBe(QUAKE);
    expect(alertLineIsTitle(line, QUAKE)).toBe(true);
  });
});

/** Сцена 28.11: 12 активных, 5 в ленте, вне ленты — одно землетрясение и шесть повторов. */
const STATUS: CurrentSafetyStatus = {
  hasAlert: true,
  maxSeverity: 2,
  activeCount: 12,
  topTitle: QUAKE,
  topType: QUAKE_ALERT_TYPE,
  topDepthKm: 189.1,
  dataUpdatedAt: '2026-11-28T19:30:47.000Z',
  source: 'КФ ФИЦ ЕГС РАН (EQKam)',
  feedCount: 5,
  feedTitles: [],
  outsideFeed: { byType: [{ type: QUAKE_ALERT_TYPE, count: 1 }], repeats: 6 },
  quakesOnPlaces: 1,
};

describe('сводка по краю: верхняя тревога с глубиной', () => {
  const top = (s: CurrentSafetyStatus) =>
    formatSafetyStatusForAgent(s, undefined, NOW).split('\n').find((l) => l.startsWith('Наиболее значимое:'));

  it('землетрясение — заголовок, род и глубина очага', () => {
    expect(top(STATUS)).toBe(`Наиболее значимое: ${QUAKE} (earthquake), глубина очага 189 км.`);
  });

  it('глубина не записана — так и сказано, а не пропущено', () => {
    expect(top({ ...STATUS, topDepthKm: null })).toBe(`Наиболее значимое: ${QUAKE} (earthquake), глубина очага не записана.`);
  });

  it('не землетрясение — о глубине ни слова, даже если число пришло', () => {
    expect(top({ ...STATUS, topTitle: 'Штормовое предупреждение', topType: 'weather', topDepthKm: 40 }))
      .toBe('Наиболее значимое: Штормовое предупреждение (weather).');
  });

  it('поле не задано (статус собран руками по-старому) — строка прежняя', () => {
    const { topDepthKm: _unset, ...old } = STATUS;
    expect(top(old)).toBe(`Наиболее значимое: ${QUAKE} (earthquake).`);
  });

  it('сверка каналов читает из новой строки тот же заголовок и род: глубина в них не попадает', () => {
    const { topDepthKm: _unset, ...old } = STATUS;
    const variants: CurrentSafetyStatus[] = [
      STATUS,
      { ...STATUS, topDepthKm: 0.4 },
      { ...STATUS, topDepthKm: null },
      old,
    ];
    for (const s of variants) {
      const text = formatSafetyStatusForAgent(s, undefined, NOW);
      const facts = parseSafetyText(text);
      expect(facts?.top_alert?.text, text).toBe(QUAKE);
      expect(facts?.top_alert?.kind, text).toBe('earthquake');
    }
    // Погодная верхняя тревога разбирается как прежде.
    const weather = parseSafetyText(formatSafetyStatusForAgent(
      { ...STATUS, topTitle: 'Штормовое предупреждение: ветер до 25 м/с', topType: 'weather' }, undefined, NOW,
    ));
    expect(weather?.top_alert).toMatchObject({ text: 'Штормовое предупреждение: ветер до 25 м/с', kind: 'weather' });
  });
});

describe('сводка по краю: землетрясение в предупреждениях мест — не «вне ленты туриста»', () => {
  it('сцена 28.11: толчок стоит у мест — своя строка, в остатке его нет', () => {
    expect(quakesOnPlacesLine(STATUS))
      .toBe('Землетрясений в предупреждениях мест сейчас: 1. В ленту края они не входят; что с конкретным местом — get_guardian_context.');
    expect(outsideFeedLine(STATUS)).toBe('Остальные 6 — вне ленты туриста: повторы уже названной темы — 6.');

    const lines = formatSafetyStatusForAgent(STATUS, undefined, NOW).split('\n');
    const iPlaces = lines.findIndex((l) => l.startsWith('Землетрясений в предупреждениях мест сейчас: 1.'));
    const iRest = lines.findIndex((l) => l.startsWith('Остальные 6'));
    expect(iPlaces).toBeGreaterThan(0);
    expect(iRest).toBe(iPlaces + 1);
    expect(lines.join('\n')).not.toMatch(/вне ленты туриста[^\n]*землетрясени/);
  });

  it('окно окраски прошло, у мест толчка нет — он снова в остатке, отдельной строки нет', () => {
    const s = { ...STATUS, quakesOnPlaces: 0 };
    expect(quakesOnPlacesLine(s)).toBeNull();
    expect(outsideFeedLine(s)).toBe('Остальные 7 — вне ленты туриста: землетрясения — 1, повторы уже названной темы — 6.');
  });

  it('из трёх землетрясений у мест стоит одно — два остаются в остатке', () => {
    const s = {
      ...STATUS, activeCount: 14,
      outsideFeed: { byType: [{ type: QUAKE_ALERT_TYPE, count: 3 }], repeats: 6 },
    };
    expect(quakesOnPlacesLine(s)).toMatch(/^Землетрясений в предупреждениях мест сейчас: 1\./);
    expect(outsideFeedLine(s)).toBe('Остальные 8 — вне ленты туриста: землетрясения — 2, повторы уже названной темы — 6.');
  });

  it('проверить не удалось — землетрясение не объявлено безусловно «вне ленты»; отдельной строки нет', () => {
    for (const unknown of [null, undefined]) {
      const s = { ...STATUS, quakesOnPlaces: unknown };
      expect(quakesOnPlacesLine(s)).toBeNull();
      expect(outsideFeedLine(s)).toBe(
        'Остальные 7 — вне ленты туриста: землетрясения — 1 (стоят ли они сейчас в предупреждениях мест, проверить не удалось), повторы уже названной темы — 6.',
      );
    }
  });

  it('весь остаток — землетрясения у мест: строки «остальные» нет', () => {
    const s = { ...STATUS, activeCount: 6, outsideFeed: { byType: [{ type: QUAKE_ALERT_TYPE, count: 1 }], repeats: 0 } };
    expect(quakesOnPlacesLine(s)).toMatch(/: 1\./);
    expect(outsideFeedLine(s)).toBeNull();
  });

  it('счёт по местам не превышает ни землетрясений, ни остатка (два запроса читают базу в разные мгновения)', () => {
    const s = { ...STATUS, quakesOnPlaces: 5 };
    expect(quakesOnPlacesLine(s)).toMatch(/: 1\./);
    expect(outsideFeedLine(s)).toBe('Остальные 6 — вне ленты туриста: повторы уже названной темы — 6.');
    expect(quakesOnPlacesLine({ ...STATUS, quakesOnPlaces: -3 })).toBeNull();
  });

  it('разбивку по типам не посчитали, а у мест толчок стоит — он всё равно назван своей строкой', () => {
    const s = { ...STATUS, outsideFeed: null };
    expect(quakesOnPlacesLine(s)).toMatch(/: 1\./);
    expect(outsideFeedLine(s)).toBe('Остальные 6 — вне ленты туриста; разбивку по типам посчитать не удалось.');
  });

  it('не посчитали ни разбивку, ни счёт у мест — названо и то, и другое', () => {
    for (const unknown of [null, undefined]) {
      const s = { ...STATUS, outsideFeed: null, quakesOnPlaces: unknown };
      expect(quakesOnPlacesLine(s)).toBeNull();
      expect(outsideFeedLine(s)).toBe(
        'Остальные 7 — вне ленты туриста; разбивку по типам посчитать не удалось, и стоят ли среди них землетрясения в предупреждениях мест — тоже.',
      );
    }
  });

  it('остатка нет или лента не прочитана — ни одной из двух строк', () => {
    expect(quakesOnPlacesLine({ ...STATUS, activeCount: 5 })).toBeNull();
    expect(quakesOnPlacesLine({ ...STATUS, feedCount: null })).toBeNull();
    expect(outsideFeedLine({ ...STATUS, feedCount: null })).toBeNull();
  });

  it('другие роды остатка называются как раньше', () => {
    const s = {
      ...STATUS, activeCount: 9, quakesOnPlaces: 1,
      outsideFeed: { byType: [{ type: 'info', count: 2 }, { type: QUAKE_ALERT_TYPE, count: 2 }], repeats: 0 },
    };
    expect(outsideFeedLine(s)).toBe('Остальные 3 — вне ленты туриста: сводки и сообщения — 2, землетрясения — 1.');
  });
});

describe('статус из базы: глубина верхней тревоги и землетрясения у мест', () => {
  // Строки так, как их вернул бы PostgreSQL; сам запрос на настоящей базе
  // (своя строка записи, окно окраски, истёкшие записи) держит
  // tests/integration/safety-status-feed.pg.test.ts.
  const RECOMPUTED = '2026-11-28T19:30:47.000Z';
  interface OnPlaces { n: number; in_window: number; newest_iso: string | null }
  const route = (o: {
    top: Record<string, unknown>;
    onPlaces: 'fail' | 'no-row' | OnPlaces;
    recomputed?: string | null;
  }) => async (sql: string, params?: unknown[]) => {
    if (sql.includes('MAX(severity)')) return { rows: [{ max_severity: '2', active_count: '12' }] };
    if (sql.includes('ORDER BY (title ~* $1)')) {
      // Глубину верхней тревоги обязан просить сам запрос.
      return { rows: [sql.includes('depth_km') ? o.top : { ...o.top, depth_km: undefined }] };
    }
    if (sql.includes('unnest(lrs.active_alerts)')) {
      expect(params).toEqual([QUAKE_ALERT_TYPE]);
      if (o.onPlaces === 'fail') throw new Error('canceling statement due to statement timeout');
      return { rows: o.onPlaces === 'no-row' ? [] : [o.onPlaces] };
    }
    if (sql.includes('FROM location_real_time_status')) {
      return { rows: [{ last_update: o.recomputed === undefined ? RECOMPUTED : o.recomputed }] };
    }
    if (sql.includes('DISTINCT ON (lower(title))')) return { rows: [] };
    if (sql.includes('GROUP BY alert_type')) return { rows: [{ alert_type: 'weather', n: 5 }, { alert_type: QUAKE_ALERT_TYPE, n: 1 }] };
    return { rows: [] };
  };
  const QUAKE_TOP = {
    title: QUAKE, alert_type: QUAKE_ALERT_TYPE, external_id: 'eqkam/1', source_url: null, affected_zones: [],
    depth_km: '189.1', description: 'Эпицентр в 72 км от Петропавловска-Камчатского.',
  };
  /** Толчок в 19:24, пересчёт мест в 19:30:47 — после него. */
  const SEEN: OnPlaces = { n: 1, in_window: 1, newest_iso: '2026-11-28T19:24:00.000Z' };

  // «Сейчас» — 19:40, через десять минут после пересчёта мест.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  it('глубина верхнего землетрясения читается из колонки; счёт у мест — из строк мест', async () => {
    fx.query = route({ top: QUAKE_TOP, onPlaces: SEEN });
    const status = await getCurrentSafetyStatus();
    expect(status?.topDepthKm).toBe(189.1);
    expect(status?.quakesOnPlaces).toBe(1);
  });

  it('глубина не записана — null; у не-землетрясения глубины нет, что бы ни лежало в колонке', async () => {
    fx.query = route({ top: { ...QUAKE_TOP, depth_km: null }, onPlaces: SEEN });
    expect((await getCurrentSafetyStatus())?.topDepthKm).toBeNull();
    fx.query = route({ top: { ...QUAKE_TOP, alert_type: 'weather', depth_km: '40.0', description: 'на глубине 40 км' }, onPlaces: SEEN });
    const weather = await getCurrentSafetyStatus();
    expect(weather?.topDepthKm).toBeNull();
    expect('topDepthKm' in (weather ?? {})).toBe(true);
  });

  it('глубина названа в тексте записи, а колонкой не записана — о глубине ответ молчит, а не говорит «не записана»', async () => {
    // Пост, разобранный из свободного текста: «…на глубине 60 км» в описании.
    fx.query = route({ top: { ...QUAKE_TOP, depth_km: null, description: 'Произошло в 72 км от города на глубине 60 км.' }, onPlaces: SEEN });
    const status = await getCurrentSafetyStatus();
    expect(status).not.toBeNull();
    expect('topDepthKm' in status!).toBe(false);
    const top = formatSafetyStatusForAgent(status, undefined, NOW).split('\n').find((l) => l.startsWith('Наиболее значимое:'));
    expect(top).toBe(`Наиболее значимое: ${QUAKE} (earthquake).`);
    // Глубина только в заголовке (обрезанная фраза поста) — тоже молчим.
    fx.query = route({ top: { ...QUAKE_TOP, title: `${QUAKE} на глубине`, depth_km: null, description: null }, onPlaces: SEEN });
    expect('topDepthKm' in (await getCurrentSafetyStatus())!).toBe(false);
    // Бюллетень с нулём: «Глубина (КМ): 0», в колонку ноль не пишется.
    fx.query = route({ top: { ...QUAKE_TOP, depth_km: null, description: 'Глубина (КМ): 0' }, onPlaces: SEEN });
    expect('topDepthKm' in (await getCurrentSafetyStatus())!).toBe(false);
    // Колонка заполнена — называется она, что бы ни стояло в тексте.
    fx.query = route({ top: { ...QUAKE_TOP, description: 'на глубине 60 км' }, onPlaces: SEEN });
    expect((await getCurrentSafetyStatus())?.topDepthKm).toBe(189.1);
  });

  it('счёт у мест не прочитан — null и отказ в логе; остальной статус на месте', async () => {
    fx.query = route({ top: QUAKE_TOP, onPlaces: 'fail' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const status = await getCurrentSafetyStatus();
    expect(status?.activeCount).toBe(12);
    expect(status?.quakesOnPlaces).toBeNull();
    expect(err).toHaveBeenCalledWith(
      '[current-status] землетрясения в предупреждениях мест не посчитаны:', 'canceling statement due to statement timeout',
    );
    err.mockRestore();
  });

  it('запрос вернул пусто — это «не знаю», а не ноль', async () => {
    fx.query = route({ top: QUAKE_TOP, onPlaces: 'no-row' });
    expect((await getCurrentSafetyStatus())?.quakesOnPlaces).toBeNull();
  });

  it('пересчёт мест устарел, а толчок в окне окраски есть — счёт не выдаётся: строки мест уже не про сейчас', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Три часа и одна минута без пересчёта: место само в этом состоянии цвет не показывает.
    fx.query = route({ top: QUAKE_TOP, onPlaces: { n: 0, in_window: 1, newest_iso: '2026-11-28T16:00:00.000Z' }, recomputed: '2026-11-28T16:39:00.000Z' });
    expect((await getCurrentSafetyStatus())?.quakesOnPlaces).toBeNull();
    // Ровно на пороге — ещё свежий.
    fx.query = route({ top: QUAKE_TOP, onPlaces: { n: 1, in_window: 1, newest_iso: '2026-11-28T16:00:00.000Z' }, recomputed: '2026-11-28T16:40:00.000Z' });
    expect((await getCurrentSafetyStatus())?.quakesOnPlaces).toBe(1);
    // Времени пересчёта нет вовсе.
    for (const recomputed of [null, 'не дата']) {
      fx.query = route({ top: QUAKE_TOP, onPlaces: SEEN, recomputed });
      expect((await getCurrentSafetyStatus())?.quakesOnPlaces, String(recomputed)).toBeNull();
    }
    expect(err).toHaveBeenCalledWith(
      '[current-status] землетрясения в предупреждениях мест: пересчёт мест устарел или не видел новый толчок — счёт не выдан',
    );
    err.mockRestore();
  });

  it('пересчёт ещё не видел самый новый толчок — ноль не выдаётся за «у мест не стоит»', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Толчок в 19:35, пересчёт был в 19:30:47.
    fx.query = route({ top: QUAKE_TOP, onPlaces: { n: 0, in_window: 1, newest_iso: '2026-11-28T19:35:00.000Z' } });
    const status = await getCurrentSafetyStatus();
    expect(status?.quakesOnPlaces).toBeNull();
    expect(formatSafetyStatusForAgent(status, undefined, NOW))
      .toContain('землетрясения — 1 (стоят ли они сейчас в предупреждениях мест, проверить не удалось)');
    err.mockRestore();
  });

  it('толчков в окне окраски нет — у мест их нет по правилу, давность пересчёта не важна', async () => {
    fx.query = route({ top: QUAKE_TOP, onPlaces: { n: 0, in_window: 0, newest_iso: null }, recomputed: '2026-11-27T00:00:00.000Z' });
    expect((await getCurrentSafetyStatus())?.quakesOnPlaces).toBe(0);
    fx.query = route({ top: QUAKE_TOP, onPlaces: { n: 0, in_window: 0, newest_iso: null }, recomputed: null });
    expect((await getCurrentSafetyStatus())?.quakesOnPlaces).toBe(0);
  });
});
