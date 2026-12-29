// @vitest-environment node
/**
 * Пункт 0.6 плана броней: еженедельная перепись готовности сезона
 * (lib/bookings/season-readiness-census.ts) — сборка из строк базы и текст
 * владельцу. Запросы здесь не судятся: что SQL выполняется и считает то, что
 * обещает, проверяет сцена на настоящем PostgreSQL
 * (tests/integration/partner-readiness.pg.test.ts). Здесь — что сборка
 * делает со строками: окно и неделя, лето, канал, автоподтверждение, цель,
 * отказ замера и что в текст не попадает лишнего.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOOKING_COUNTS_SQL, COMPANIES_SQL, DATE_EDITS_AFTER_VEDAR_ESTIMATES, GUEST_SAME_PHONE_SQL, MIGRATION_DATE_SOURCES, MIGRATIONS_WITH_PAST_DATES,
  RESPONSE_ROWS_SQL, SUMMER_DATES_SQL,
  autoConfirmOf, buildSeasonReadinessText, channelOf, isSeasonReadinessWindow, migrationParams, readSeasonReadiness,
  seasonReadinessCounts, seasonReadinessWeek, summerWindow, type CompanyRow, type SeasonReadiness,
} from '@/lib/bookings/season-readiness-census';
import { censusTextForPdCheck } from '../census-text-for-pd';
import { BOOKING_ANSWER_DEADLINE_HOURS } from '@/lib/bookings/answer-ladder';
import { BOOKING_DIRECT_CALL_SOURCE } from '@/lib/legal/pd-consent';

/** Понедельник 07.12.2026, 11:00 по Камчатке. */
const NOW = new Date('2026-12-06T23:00:00Z');

const company = (o: Partial<CompanyRow> & Pick<CompanyRow, 'partner_id' | 'name'>): CompanyRow => ({
  live_tours: 2, any_day_summer: 0, any_day_no_season: 0,
  telegram_chat_id: null, user_telegram_id: null, max_chat_id: 7001,
  has_account: true, settings_recorded: false, auto_confirm: null, ...o,
});

interface Fixture {
  companies: CompanyRow[];
  dates: Array<{ partner_id: string; origin: string; dates: unknown; tours: unknown }>;
  counts: Array<Record<string, unknown>>;
  guests: Array<{ partner_id: string; bookings: unknown }>;
  responses: Array<{ partner_id: string; created_at: Date | string; responded_at: Date | string | null }>;
  broken: Set<string>;
}

const fixture = (): Fixture => ({
  companies: [
    company({ partner_id: 'p-b', name: 'Бета', max_chat_id: null, telegram_chat_id: 12345 }),
    company({ partner_id: 'p-a', name: 'Альфа', settings_recorded: true, auto_confirm: true }),
    company({ partner_id: 'p-v', name: 'Вега <Тур>', max_chat_id: null, has_account: false, any_day_summer: 1, any_day_no_season: 2 }),
  ],
  dates: [
    { partner_id: 'p-a', origin: 'operator_chat', dates: 4, tours: 1 },
    { partner_id: 'p-a', origin: 'unknown', dates: 3, tours: 1 },
    { partner_id: 'p-b', origin: 'vedar_estimate', dates: '30', tours: '10' },
  ],
  counts: [
    { partner_id: 'p-a', new_over_24h: 1, new_next_days: 2, paid_without_paid_at: 1, consent_api: 1, test_bookings: 2 },
    { partner_id: 'p-b', new_over_24h: 0, new_next_days: 0, paid_without_paid_at: 0, consent_api: 0, test_bookings: 1 },
  ],
  guests: [{ partner_id: 'p-a', bookings: 2 }],
  responses: [],
  broken: new Set(),
});

let fx: Fixture;
const calls: Array<{ sql: string; params: unknown[] }> = [];
const fail = (code: string) => Object.assign(new Error('relation does not exist'), { code });
const db = {
  query: (async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    const rows = (r: unknown[]) => ({ rows: r, rowCount: r.length });
    if (sql === COMPANIES_SQL) { if (fx.broken.has('companies')) throw fail('57014'); return rows(fx.companies); }
    if (sql === SUMMER_DATES_SQL) { if (fx.broken.has('dates')) throw fail('42P01'); return rows(fx.dates); }
    if (sql === BOOKING_COUNTS_SQL) { if (fx.broken.has('counts')) throw fail('57014'); return rows(fx.counts); }
    if (sql === GUEST_SAME_PHONE_SQL) { if (fx.broken.has('guests')) throw fail('57014'); return rows(fx.guests); }
    if (sql === RESPONSE_ROWS_SQL) { if (fx.broken.has('responses')) throw fail('57014'); return rows(fx.responses); }
    throw new Error(`неожиданный запрос: ${sql.slice(0, 80)}`);
  }) as never,
};

beforeEach(() => {
  fx = fixture();
  calls.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('окно отправки и ключ недели', () => {
  it('понедельник 10:00–13:00 по Камчатке — окно; минута до и сама 13:00 — нет', () => {
    expect(isSeasonReadinessWindow(new Date('2026-12-06T22:00:00Z'))).toBe(true); // пн 10:00
    expect(isSeasonReadinessWindow(new Date('2026-12-07T00:59:00Z'))).toBe(true); // пн 12:59
    expect(isSeasonReadinessWindow(new Date('2026-12-06T21:59:00Z'))).toBe(false); // пн 09:59
    expect(isSeasonReadinessWindow(new Date('2026-12-07T01:00:00Z'))).toBe(false); // пн 13:00
    // Понедельник по UTC (07.12 11:00 UTC) — уже 23:00 понедельника по Камчатке.
    expect(isSeasonReadinessWindow(new Date('2026-12-07T11:00:00Z'))).toBe(false);
    // Вторник 10:00 по Камчатке.
    expect(isSeasonReadinessWindow(new Date('2026-12-07T22:00:00Z'))).toBe(false);
  });

  it('ключ недели — камчатская дата понедельника, от понедельника до воскресенья один', () => {
    expect(seasonReadinessWeek(NOW)).toBe('2026-12-07');
    expect(seasonReadinessWeek(new Date('2026-12-06T12:00:00Z'))).toBe('2026-12-07'); // пн 00:00 КМЧ
    expect(seasonReadinessWeek(new Date('2026-12-13T11:59:00Z'))).toBe('2026-12-07'); // вс 23:59 КМЧ
    expect(seasonReadinessWeek(new Date('2026-12-13T12:00:00Z'))).toBe('2026-12-14'); // пн 00:00 КМЧ
  });
});

describe('лето, к которому готовимся', () => {
  it('до октября — лето этого года; прошедшие дни лета не в счёт; с октября — следующего', () => {
    expect(summerWindow('2026-12-07')).toEqual({ year: 2027, from: '2027-06-01', to: '2027-09-30' });
    expect(summerWindow('2027-03-01')).toEqual({ year: 2027, from: '2027-06-01', to: '2027-09-30' });
    expect(summerWindow('2027-07-15')).toEqual({ year: 2027, from: '2027-07-15', to: '2027-09-30' });
    expect(summerWindow('2027-09-30')).toEqual({ year: 2027, from: '2027-09-30', to: '2027-09-30' });
    expect(summerWindow('2027-10-01')).toEqual({ year: 2028, from: '2028-06-01', to: '2028-09-30' });
  });
});

describe('канал и автоподтверждение', () => {
  it('канал — то же правило, что у переписи каналов: MAX главнее, Telegram карточки или аккаунта', () => {
    expect(channelOf({ max_chat_id: 1, telegram_chat_id: 2, user_telegram_id: null })).toBe('max');
    expect(channelOf({ max_chat_id: null, telegram_chat_id: 2, user_telegram_id: null })).toBe('telegram_only');
    expect(channelOf({ max_chat_id: null, telegram_chat_id: null, user_telegram_id: '3' })).toBe('telegram_only');
    expect(channelOf({ max_chat_id: null, telegram_chat_id: null, user_telegram_id: null })).toBe('none');
  });

  it('автоподтверждение: нет строки настроек — «не настраивалось», а не «выключено»', () => {
    expect(autoConfirmOf({ has_account: false, settings_recorded: false, auto_confirm: null })).toBe('no_account');
    expect(autoConfirmOf({ has_account: true, settings_recorded: false, auto_confirm: null })).toBe('not_set');
    expect(autoConfirmOf({ has_account: true, settings_recorded: true, auto_confirm: null })).toBe('off');
    expect(autoConfirmOf({ has_account: true, settings_recorded: true, auto_confirm: false })).toBe('off');
    expect(autoConfirmOf({ has_account: true, settings_recorded: true, auto_confirm: true })).toBe('on');
  });
});

describe('сборка переписи', () => {
  it('параметры запросов — лето, срок ответа, сегодня, источник «прямой вызов API», id компаний', async () => {
    await readSeasonReadiness(NOW, db);
    const of = (sql: string) => calls.find((c) => c.sql === sql)?.params;
    expect(of(COMPANIES_SQL)).toEqual(['2027-06-01', '2027-09-30']);
    expect(of(SUMMER_DATES_SQL)).toEqual(['2027-06-01', '2027-09-30', ...migrationParams()]);
    expect(of(BOOKING_COUNTS_SQL)).toEqual([BOOKING_ANSWER_DEADLINE_HOURS, '2026-12-07', BOOKING_DIRECT_CALL_SOURCE, ['p-b', 'p-a', 'p-v']]);
    expect(of(GUEST_SAME_PHONE_SQL)).toEqual([['p-b', 'p-a', 'p-v']]);
    expect(of(RESPONSE_ROWS_SQL)).toEqual(['2026-11-29T23:00:00.000Z', ['p-b', 'p-a', 'p-v']]);
  });

  it('компании по алфавиту; цель — даты от компании или тур «в любой день» с летним сезоном', async () => {
    const r = await readSeasonReadiness(NOW, db);
    expect(r.today).toBe('2026-12-07');
    expect(r.failures).toEqual([]);
    expect(r.companies.map((c) => c.name)).toEqual(['Альфа', 'Бета', 'Вега <Тур>']);
    const [a, b, v] = r.companies;
    // Альфа: 4 даты открыла сама — цель есть; 3 без записи в цель не идут.
    expect(a).toMatchObject({ channel: 'max', auto_confirm: 'on', meets_goal: true, goal_unknown: null });
    expect(a.dates).toMatchObject({ operator_chat: { dates: 4, tours: 1 }, unknown: { dates: 3, tours: 1 }, vedar_estimate: { dates: 0, tours: 0 } });
    expect(a.bookings).toEqual({ new_over_24h: 1, new_next_days: 2, guest_same_phone: 2, paid_without_paid_at: 1, consent_api: 1 });
    // Бета: 30 дат поставил Ведар — цели нет.
    expect(b).toMatchObject({ channel: 'telegram_only', auto_confirm: 'not_set', meets_goal: false, goal_unknown: null });
    expect(b.dates?.vedar_estimate).toEqual({ dates: 30, tours: 10 });
    // Вега: дат нет, но тур «в любой день сезона» с летним сезоном — цель есть.
    expect(v).toMatchObject({ channel: 'none', auto_confirm: 'no_account', meets_goal: true, any_day_summer: 1, any_day_no_season: 2 });
    expect(v.bookings).toEqual({ new_over_24h: 0, new_next_days: 0, guest_same_phone: 0, paid_without_paid_at: 0, consent_api: 0 });
    // Пробные брони считаются отдельно и в замеры не входят.
    expect(r.test_bookings).toBe(3);
  });

  it('цель по каждому источнику: слова компании — да, оценка Ведара — нет, «кто открыл или правил, не записано» — не знаем', async () => {
    fx.companies = [
      company({ partner_id: 'p-1', name: 'Чат' }),
      company({ partner_id: 'p-2', name: 'Владелец' }),
      company({ partner_id: 'p-3', name: 'Миграция' }),
      company({ partner_id: 'p-4', name: 'Оценка' }),
      company({ partner_id: 'p-5', name: 'Кабинет' }),
      company({ partner_id: 'p-6', name: 'Оценка и кабинет' }),
      company({ partner_id: 'p-7', name: 'Пусто' }),
      company({ partner_id: 'p-8', name: 'Кабинет и любой день', any_day_summer: 1 }),
    ];
    fx.dates = [
      { partner_id: 'p-1', origin: 'operator_chat', dates: 1, tours: 1 },
      { partner_id: 'p-2', origin: 'admin_words', dates: 1, tours: 1 },
      { partner_id: 'p-3', origin: 'migration_words', dates: 1, tours: 1 },
      { partner_id: 'p-4', origin: 'vedar_estimate', dates: 9, tours: 3 },
      { partner_id: 'p-5', origin: 'unknown', dates: 4, tours: 1 },
      { partner_id: 'p-6', origin: 'vedar_estimate', dates: 9, tours: 3 },
      { partner_id: 'p-6', origin: 'unknown', dates: 2, tours: 1 },
      { partner_id: 'p-8', origin: 'unknown', dates: 2, tours: 1 },
    ];
    fx.counts = []; fx.guests = [];
    const r = await readSeasonReadiness(NOW, db);
    const goal = Object.fromEntries(r.companies.map((c) => [c.name, [c.meets_goal, c.goal_unknown]]));
    expect(goal).toEqual({
      'Чат': [true, null],
      'Владелец': [true, null],
      'Миграция': [true, null],
      'Оценка': [false, null],
      'Кабинет': [null, 'origin_not_recorded'],
      'Оценка и кабинет': [null, 'origin_not_recorded'],
      'Пусто': [false, null],
      'Кабинет и любой день': [true, null],
    });
  });

  it('медиана первого ответа — тем же правилом, что во «Входящих»: меньше пяти ответов — «мало данных»', async () => {
    const at = (min: number) => new Date(NOW.getTime() - 86_400_000 + min * 60_000);
    fx.responses = [
      // Среднее этих пяти — 80, медиана — 30: подмена медианы средним видна.
      ...[10, 20, 30, 40, 300].map((m, i) => ({ partner_id: 'p-a', created_at: at(i * 100), responded_at: at(i * 100 + m) })),
      { partner_id: 'p-a', created_at: at(900), responded_at: null },
      // Вне окна семи дней: в счёт не идёт.
      { partner_id: 'p-a', created_at: new Date(NOW.getTime() - 8 * 86_400_000), responded_at: new Date(NOW.getTime() - 8 * 86_400_000 + 60_000) },
      ...[5, 15].map((m) => ({ partner_id: 'p-b', created_at: at(0), responded_at: at(m) })),
    ];
    const r = await readSeasonReadiness(NOW, db);
    expect(r.companies[0].response).toEqual({ median_minutes: 30, responded: 5, enough: true });
    expect(r.companies[1].response).toEqual({ median_minutes: null, responded: 2, enough: false });
    expect(r.companies[2].response).toEqual({ median_minutes: null, responded: 0, enough: false });
  });

  it('не прочитался список компаний — переписи нет: исключение, а не пустой список', async () => {
    fx.broken.add('companies');
    await expect(readSeasonReadiness(NOW, db)).rejects.toThrow();
  });

  it('не прочитались даты — у каждой компании null, цель «не знаю», кроме тура «в любой день» с сезоном', async () => {
    fx.broken.add('dates');
    const r = await readSeasonReadiness(NOW, db);
    expect(r.failures).toEqual(['летние даты']);
    expect(r.companies.map((c) => c.dates)).toEqual([null, null, null]);
    expect(r.companies.map((c) => c.meets_goal)).toEqual([null, null, true]);
    expect(r.companies.map((c) => c.goal_unknown)).toEqual(['dates_unread', 'dates_unread', null]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('sqlstate=42P01'), expect.any(String));
  });

  it('неизвестный источник даты или не число — отказ замера, а не ноль', async () => {
    fx.dates = [{ partner_id: 'p-a', origin: 'operator_cabinet', dates: 1, tours: 1 }];
    expect((await readSeasonReadiness(NOW, db)).failures).toEqual(['летние даты']);
    fx.dates = [{ partner_id: 'p-a', origin: 'operator_chat', dates: 'много', tours: 1 }];
    expect((await readSeasonReadiness(NOW, db)).failures).toEqual(['летние даты']);
  });

  it('не прочиталась половина броней — «брони» не прочитаны целиком, пробных броней «не знаю»', async () => {
    fx.broken.add('guests');
    const r = await readSeasonReadiness(NOW, db);
    expect(r.failures).toEqual(['брони']);
    expect(r.companies.map((c) => c.bookings)).toEqual([null, null, null]);
    expect(r.test_bookings).toBeNull();
  });

  it('не прочитались ответы — первый ответ null, остальное собрано', async () => {
    fx.broken.add('responses');
    const r = await readSeasonReadiness(NOW, db);
    expect(r.failures).toEqual(['первый ответ']);
    expect(r.companies.map((c) => c.response)).toEqual([null, null, null]);
    expect(r.companies[0].bookings).not.toBeNull();
  });
});

describe('текст владельцу', () => {
  const census = async (): Promise<SeasonReadiness> => readSeasonReadiness(NOW, db);

  it('шапка называет цель и счёт; у каждой компании даты по источникам, канал, брони, ответ', async () => {
    const text = buildSeasonReadinessText(await census());
    expect(text).toContain('<b>Готовность к лету 2027</b> — перепись на 07.12');
    expect(text).toContain('Компаний с турами на витрине: 3. Лето — 01.06–30.09.2027');
    expect(text).toContain('Сейчас: 2 из 3.');
    expect(text).toContain('Летние даты: открыла или подтвердила компания в чате — 4 (туров 1); кто открыл или правил, не записано — 3 (туров 1).');
    expect(text).toContain('Летние даты: открыл Ведар сам — это не слово компании, в цель не идут — 30 (туров 10).');
    expect(text).toContain('Летних дат нет.');
    expect(text).toContain('«В любой день сезона»: можно начать летом — 1, без записанного сезона — 2.');
    expect(text).toContain('Чат: только Telegram: в уведомлении о брони кнопок ответа нет, только ссылка «Открыть бронь»; ответ кнопками во «Входящих» чата. Автоподтверждение: не настраивалось, по умолчанию выключено.');
    expect(text).toContain(`без ответа дольше ${BOOKING_ANSWER_DEADLINE_HOURS} часов — 1`);
    expect(text).toContain('гостевые с одного телефона на одну дату — 2');
    expect(text).toContain('созданы прямым вызовом API — 1');
    expect(text).toContain('без ответа на сегодня, завтра и послезавтра — 2');
    expect(text).toContain('«оплачено» без времени оплаты — 1');
    expect(text).toContain('Брони: тревог нет.');
    expect(text).toContain('мало данных (ответов 0, нужно 5)');
    expect(text).toContain('Цель: есть.');
    expect(text).toContain('Цель: нет.');
    // Откуда даты без записи, текст не гадает: называет, с какого дня двери её ведут.
    expect(text).toContain('Кабинет на сайте, кнопки чата и мини-приложение записывают, что дату открыла компания, с 28.12.2026.');
    expect(text).toContain('Даты, открытые там раньше, и даты Ведара, которые потом правили, — «кто открыл или правил, не записано»');
    expect(text).toContain('Если других дат от компании и тура «в любой день сезона» у неё нет, цель — «не знаем», а не «нет».');
    expect(text).not.toContain('обычно');
    expect(text).toContain('Пробные брони (имя начинается со слова «тест» или «test») в счёт не вошли: 3.');
    expect(text).not.toContain('Не прочитано:');
  });

  it('медиана ответа названа минутами и числом ответов', async () => {
    const at = (min: number) => new Date(NOW.getTime() - 86_400_000 + min * 60_000);
    fx.responses = [10, 20, 30, 40, 300].map((m, i) => ({ partner_id: 'p-a', created_at: at(i * 100), responded_at: at(i * 100 + m) }));
    const text = buildSeasonReadinessText(await census());
    expect(text).toContain('Первый ответ за 7 дней: медиана 30 мин (ответов 5).');
  });

  it('даты без записи, кто открыл: в шапке и у компании — «не знаем», а не «нет»', async () => {
    fx.dates = [{ partner_id: 'p-a', origin: 'unknown', dates: 3, tours: 1 }];
    const text = buildSeasonReadinessText(await census());
    expect(text).toContain('Сейчас: 1 из 3; не знаем у 1: даты есть, но кто их открыл или правил, не записано.');
    expect(text).toContain('Цель: не знаем — даты есть, но кто их открыл или правил, не записано.');
  });

  it('название компании экранировано: HTML из базы разметкой не становится', async () => {
    const text = buildSeasonReadinessText(await census());
    expect(text).toContain('<b>Вега &lt;Тур&gt;</b>');
    expect(text).not.toContain('<Тур>');
  });

  it('отказ замера назван отказом и в шапке, и внизу', async () => {
    fx.broken.add('dates');
    fx.broken.add('responses');
    const text = buildSeasonReadinessText(await census());
    expect(text).toContain('Сейчас: 1 из 3; не знаем у 2: даты не прочитаны.');
    expect(text).toContain('Цель: не знаем — даты не прочитаны.');
    expect(text).toContain('Летние даты: не прочитано.');
    expect(text).toContain('Первый ответ за 7 дней: не прочитано.');
    expect(text).toContain('Не прочитано: летние даты, первый ответ. Это отказ замера, а не ноль.');
  });

  it('не уместившиеся компании названы числом, а не отброшены молча; предел не превышен', async () => {
    fx.companies = Array.from({ length: 60 }, (_, i) => company({ partner_id: `p${i}`, name: `Компания ${String(i).padStart(2, '0')}` }));
    fx.dates = []; fx.counts = []; fx.guests = [];
    const r = await census();
    const text = buildSeasonReadinessText(r, 2000);
    expect(text.length).toBeLessThanOrEqual(2000);
    const shown = (text.match(/<b>Компания \d\d<\/b>/g) ?? []).length;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(60);
    expect(text).toContain(`Ещё компаний: ${60 - shown} — не уместились в сообщение`);
    // Показаны первые по алфавиту, без пропусков в середине.
    expect(text).toContain('<b>Компания 00</b>');
    expect(text).not.toContain(`<b>Компания ${String(shown).padStart(2, '0')}</b>`);
  });

  it('числа для журнала прогонов — без названий компаний', async () => {
    const r = await census();
    const counts = seasonReadinessCounts(r);
    expect(counts).toEqual({
      companies: 3, meets_goal: 2, goal_origin_not_recorded: 0, channel_max: 1, channel_telegram_only: 1, auto_confirm_on: 1,
      new_over_24h: 1, failed_measures: 0,
    });
    expect(JSON.stringify(counts)).not.toMatch(/Альфа|Бета|Вега/);
  });

  it('«не знаем» в числах журнала — отдельно от «есть»', async () => {
    // Альфа — только даты без записи, Бета — оценка Ведара, Вега — тур «в любой день».
    fx.dates = [
      { partner_id: 'p-a', origin: 'unknown', dates: 3, tours: 1 },
      { partner_id: 'p-b', origin: 'vedar_estimate', dates: 30, tours: 2 },
    ];
    expect(seasonReadinessCounts(await census())).toMatchObject({ companies: 3, meets_goal: 1, goal_origin_not_recorded: 1, failed_measures: 0 });
  });

  it('дата, открытая компанией в кабинете, засчитывается в цель и названа своими словами', async () => {
    fx.dates = [{ partner_id: 'p-b', origin: 'operator_door', dates: 5, tours: 2 }];
    const r = await census();
    expect(r.companies.find((c) => c.partner_id === 'p-b')).toMatchObject({ meets_goal: true, goal_unknown: null });
    expect(buildSeasonReadinessText(r)).toContain('открыла или подтвердила компания в кабинете, кнопками чата или в мини-приложении — 5 (туров 2)');
  });

  it('отказ другого замера числа цели не трогает', async () => {
    fx.broken.add('responses');
    expect(seasonReadinessCounts(await census())).toMatchObject({ meets_goal: 2, goal_origin_not_recorded: 0, new_over_24h: 1, failed_measures: 1 });
    fx.broken.clear();
    fx.broken.add('counts');
    expect(seasonReadinessCounts(await census())).toMatchObject({ meets_goal: 2, goal_origin_not_recorded: 0, new_over_24h: null, failed_measures: 1 });
  });

  it('число из непрочитанного замера — null, а не ноль', async () => {
    fx.broken.add('dates');
    fx.broken.add('counts');
    const counts = seasonReadinessCounts(await census());
    expect(counts).toMatchObject({ meets_goal: null, goal_origin_not_recorded: null, new_over_24h: null, failed_measures: 2, companies: 3 });
  });

  it('блок, который не уместился, обрывает список: короткие после него не подставляются', async () => {
    fx.companies = Array.from({ length: 60 }, (_, i) => company({
      partner_id: `p${i}`, name: `Компания ${String(i).padStart(2, '0')}${i === 2 ? ' ' + 'я'.repeat(2500) : ''}`,
    }));
    fx.dates = []; fx.counts = []; fx.guests = [];
    const text = buildSeasonReadinessText(await census(), 3000);
    expect(text).toContain('<b>Компания 00</b>');
    expect(text).toContain('<b>Компания 01</b>');
    expect(text).not.toMatch(/<b>Компания 0[2-9]/);
    expect(text).toContain('Ещё компаний: 58 — не уместились в сообщение');
  });
});

/** Литералы дат SQL: год первым, разделитель любой, месяц и день — с нулём и без него. */
function datesInSql(sql: string): string[] {
  return [...sql.matchAll(/'(20\d\d)[-./](\d{1,2})[-./](\d{1,2})/g)]
    .map((m) => `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`);
}

describe('реестр миграций с датами', () => {
  it('дата читается в любой записи литерала', () => {
    expect(datesInSql("DATE '2027-6-1', '2027.06.02'::date, '2027/7/03', TIMESTAMP '2027-08-04 10:00'"))
      .toEqual(['2027-06-01', '2027-06-02', '2027-07-03', '2027-08-04']);
  });

  it('у каждой миграции файл существует, вставляет даты и называет туры из списка', async () => {
    const { readFileSync } = await import('node:fs');
    for (const m of MIGRATION_DATE_SOURCES) {
      const sql = readFileSync(`migrations/${m.file}`, 'utf-8');
      expect(sql, m.file).toMatch(/INSERT INTO tour_availability/i);
      for (const slug of m.tourSlugs) expect(sql, `${m.file}: ${slug}`).toContain(slug);
      if (m.tourIds) {
        expect(sql, m.file).toContain(m.tourIds.partnerId);
        expect(sql, m.file).toContain(`t.id IN (${m.tourIds.ids.join(', ')})`);
      }
      expect(m.why.length).toBeGreaterThan(10);
    }
    // Оценка Ведара в цель не идёт; слова гида — идут.
    expect(MIGRATION_DATE_SOURCES.map((m) => [m.file.slice(0, 4), m.origin])).toEqual([
      ['1338', 'migration_words'], ['1420', 'vedar_estimate'], ['1106', 'vedar_estimate'],
    ]);
  });

  it('каждая миграция, вставляющая даты туров, стоит в одном из двух списков с причиной', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const summer = new Set(MIGRATION_DATE_SOURCES.map((m) => m.file));
    const past = new Set(Object.keys(MIGRATIONS_WITH_PAST_DATES));
    const inserting = readdirSync('migrations')
      .filter((f) => f.endsWith('.sql'))
      .filter((f) => /INSERT\s+INTO\s+tour_availability\b/i.test(readFileSync(`migrations/${f}`, 'utf-8')));
    expect(inserting.filter((f) => !summer.has(f) && !past.has(f))).toEqual([]);
    // Списки не пересекаются и не держат файлов, которых нет или которые дат не вставляют.
    expect([...summer].filter((f) => past.has(f))).toEqual([]);
    expect([...summer, ...past].filter((f) => !inserting.includes(f))).toEqual([]);
    for (const [file, why] of Object.entries(MIGRATIONS_WITH_PAST_DATES)) expect(why.length, file).toBeGreaterThan(10);
  });

  it('каждая миграция, правящая даты после первой оценки Ведара, названа с причиной', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const num = (f: string) => Number(/^(\d+)_/.exec(f)?.[1] ?? NaN);
    const first = Math.min(...MIGRATION_DATE_SOURCES.filter((m) => m.origin === 'vedar_estimate').map((m) => num(m.file)));
    const sources = new Set(MIGRATION_DATE_SOURCES.map((m) => m.file));
    const editing = readdirSync('migrations')
      .filter((f) => f.endsWith('.sql') && num(f) >= first && !sources.has(f))
      .filter((f) => /\b(UPDATE\s+(public\.)?tour_availability|DELETE\s+FROM\s+(public\.)?tour_availability)\b/i
        .test(readFileSync(`migrations/${f}`, 'utf-8')));
    expect(editing.filter((f) => !(f in DATE_EDITS_AFTER_VEDAR_ESTIMATES))).toEqual([]);
    // Названное существует и правит даты; причина — словами.
    expect(Object.keys(DATE_EDITS_AFTER_VEDAR_ESTIMATES).filter((f) => !editing.includes(f))).toEqual([]);
    for (const [file, why] of Object.entries(DATE_EDITS_AFTER_VEDAR_ESTIMATES)) expect(why.length, file).toBeGreaterThan(10);
    // 1106 — первая миграция, чьи даты перепись считает оценкой Ведара: более ранние оценки (060, 812)
    // летних дат 2027 не создавали, а правки до 1106 её строк не касаются.
    expect(first).toBe(1106);
  });

  it('у миграций «с прошлыми датами» названные в файле даты — до лета 2027', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of Object.keys(MIGRATIONS_WITH_PAST_DATES)) {
      const sql = readFileSync(`migrations/${file}`, 'utf-8');
      // Судится день, а не год: зимние даты 2027 года в летний счёт не идут (1626).
      // Граница — лето 2027 числом: «сегодня» с осени 2027 сдвинуло бы её на год.
      expect(datesInSql(sql).filter((d) => d >= summerWindow('2026-12-29').from), file).toEqual([]);
      // Дату, собранную функцией, чтение литералов не увидит — в таких файлах её быть не должно.
      // 812 собирает окно из месяцев сезона на год своего применения, 2026 (причина — в реестре).
      if (file !== '812_tour_availability_from_season.sql') expect(sql, file).not.toMatch(/\b(?:make_date|make_timestamp|to_date|to_timestamp)\s*\(/i);
    }
  });
});

describe('сверка переписи на персональные данные', () => {
  it('кусок «900» внутри id компании — не телефон, а телефон в тексте остаётся', () => {
    const id = '50a15d31-e194-4118-aff1-5a8900deb489';
    const census = JSON.stringify({ partner_id: id, name: 'Лагуна Экспедиция' });
    expect(census).toContain('900');
    expect(censusTextForPdCheck(census)).not.toContain('900');
    expect(censusTextForPdCheck(`${census} 8 900 111-22-33`)).toContain('900');
    expect(censusTextForPdCheck(`${census} Иван`)).toContain('Иван');
  });
});
