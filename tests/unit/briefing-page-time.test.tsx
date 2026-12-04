// @vitest-environment jsdom
/**
 * Брифинг похода: время возврата — момент, и пояс назван словами (02.12).
 *
 * Экран подготовки спрашивает «когда ждать обратно» полем без пояса. Снимок
 * хранил ввод как есть, а страница брифинга читала его в поясе ТОГО, КТО
 * СМОТРИТ. Человек на Камчатке вводил 18:00 — у контакта в Москве «время
 * возврата прошло» загоралось в 18:00 по Москве, на девять часов позже. Это
 * страница, по которой решают, звонить ли 112.
 *
 * Судится вызовом правила и рендером страницы: что видит контакт в Москве и
 * что — на Камчатке. Пояс процесса в сценах выставляется явно.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/components/shared/EmergencyAction', () => ({
  EmergencyAction: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
}));

import BriefingClient from '@/app/briefing/[token]/_BriefingClient';
import {
  RETURN_TIME_PAST_TEXT, RETURN_TIME_TOO_FAR_TEXT,
  briefingExpiry, briefingInstant, briefingIso, dispatcherFacts, formatBriefingMoment, legacyReturnInstant,
  msUntilOverdue, overdueGuidance, returnInputToIso, returnTimeRefusal,
} from '@/lib/preparation/briefing';

/** 18:00 14 сентября по Камчатке (UTC+12) — это 06:00 UTC. */
const RETURN_UTC = Date.UTC(2026, 8, 14, 6, 0, 0);
const HOUR = 3_600_000;
const ORIGINAL_TZ = process.env.TZ;

function zone(tz: string): void {
  process.env.TZ = tz;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;
});

describe('момент из поля времени', () => {
  it('время без пояса читается как камчатское — в каком бы поясе ни стояло устройство', () => {
    for (const tz of ['UTC', 'Europe/Moscow', 'Asia/Kamchatka', 'America/Los_Angeles']) {
      zone(tz);
      expect(briefingInstant('2026-09-14T18:00'), tz).toBe(RETURN_UTC);
      expect(briefingInstant('2026-09-14T18:00:00'), tz).toBe(RETURN_UTC);
      expect(briefingInstant('2026-09-14T18:00:00.000'), tz).toBe(RETURN_UTC);
    }
  });

  it('поле отдаёт время до минут — разборщику даты уходит запись с секундами: не каждый браузер разбирает минуты с поясом', () => {
    const parse = vi.spyOn(Date, 'parse');
    expect(briefingInstant('2026-09-14T18:00')).toBe(RETURN_UTC);
    expect(parse).toHaveBeenCalledWith('2026-09-14T18:00:00+12:00');
    expect(parse.mock.calls.every(([arg]) => !/T\d{2}:\d{2}[+-]/.test(String(arg)))).toBe(true);
    // Время с секундами не меняется.
    parse.mockClear();
    expect(briefingInstant('2026-09-14T18:00:30')).toBe(RETURN_UTC + 30_000);
    expect(parse).toHaveBeenCalledWith('2026-09-14T18:00:30+12:00');
    parse.mockRestore();
  });

  it('время с поясом читается как записано', () => {
    expect(briefingInstant('2026-09-14T06:00:00.000Z')).toBe(RETURN_UTC);
    expect(briefingInstant('2026-09-14T09:00:00+03:00')).toBe(RETURN_UTC);
  });

  it('пусто и не время — null, а не «сейчас»', () => {
    for (const bad of [null, undefined, '', 'вчера', '2026-09-14T25:00', 'Срочно позвоните']) {
      expect(briefingInstant(bad), String(bad)).toBeNull();
    }
    // Дата без времени и вольные записи, которые разборщик дат принял бы сам, — не момент.
    for (const loose of ['2026-09-14', '2026', '14 Sep 2026 18:00', 'September 14, 2026', '2026-09-14 18:00', '1789365600000']) {
      expect(briefingInstant(loose), loose).toBeNull();
    }
  });

  it('дня, которого нет в календаре, — не момент: разборщик дат молча перенёс бы его на соседний месяц', () => {
    // Проверка самого повода: движок принимает 30 февраля и отдаёт 2 марта.
    expect(new Date(Date.parse('2026-02-30T10:00+12:00')).toISOString()).toBe('2026-03-01T22:00:00.000Z');
    for (const ghost of ['2026-02-30T10:00', '2026-02-31T10:00:00+12:00', '2026-04-31T10:00:00.000Z', '2026-02-29T10:00', '2026-09-31T18:00']) {
      expect(briefingInstant(ghost), ghost).toBeNull();
      expect(briefingIso(ghost), ghost).toBeNull();
      expect(returnInputToIso(ghost), ghost).toBeNull();
    }
    // Настоящий високосный день и последний день месяца — моменты.
    expect(briefingIso('2028-02-29T10:00')).toBe('2028-02-28T22:00:00.000Z');
    expect(briefingIso('2026-09-30T18:00')).toBe('2026-09-30T06:00:00.000Z');
  });

  it('ввод экрана подготовки уходит на сервер моментом по Камчатке, а не по поясу устройства', () => {
    zone('Europe/Moscow');
    expect(returnInputToIso('2026-09-14T18:00')).toBe('2026-09-14T06:00:00.000Z');
    zone('Asia/Kamchatka');
    expect(returnInputToIso('2026-09-14T18:00')).toBe('2026-09-14T06:00:00.000Z');
    expect(returnInputToIso('')).toBeNull();
    expect(returnInputToIso('   ')).toBeNull();
  });

  it('момент в одном виде: длинная, старая и чужая форма записи дают одну короткую строку', () => {
    const fat = `2026-09-14T06:00:00.${'0'.repeat(30_000)}Z`;
    for (const given of [fat, '2026-09-14T18:00', '2026-09-14T09:00:00+03:00']) {
      expect(briefingIso(given), given.slice(0, 40)).toBe('2026-09-14T06:00:00.000Z');
    }
    expect(briefingIso('не время')).toBeNull();
    expect(briefingIso(null)).toBeNull();
  });

  it('число на странице — по Камчатке, в каком бы поясе ни смотрели', () => {
    for (const tz of ['UTC', 'Europe/Moscow', 'Asia/Kamchatka']) {
      zone(tz);
      expect(formatBriefingMoment(RETURN_UTC), tz).toMatch(/14 сентября.*18:00/);
    }
  });
});

describe('запрет: время возврата не читается по поясу устройства', () => {
  // Регулярка по исходнику — только запрет (CLAUDE.md §4): что именно уходит на
  // сервер, судит вызов returnInputToIso выше.
  it('экран подготовки и страница брифинга не разбирают время возврата голым Date', () => {
    for (const file of ['app/routes/[id]/prepare/_PrepareClient.tsx', 'app/briefing/[token]/_BriefingClient.tsx']) {
      const src = readFileSync(join(process.cwd(), file), 'utf8');
      expect(src, file).not.toMatch(/new Date\(\s*returnBy\b/);
      expect(src, file).not.toMatch(/Date\.parse\(\s*(?:snapshot\.)?returnBy\b/);
    }
  });
});

describe('«время возврата прошло» — по моменту, а не по часам смотрящего', () => {
  it('контакт в Москве: за минуту до 18:00 по Камчатке — тихо, через минуту после — инструкция со 112', () => {
    zone('Europe/Moscow');
    expect(overdueGuidance('2026-09-14T18:00', RETURN_UTC - 60_000)).toBeNull();
    expect(overdueGuidance('2026-09-14T18:00', RETURN_UTC + 60_000)).toMatch(/112/);
    // Прежде это загоралось бы только в 18:00 по Москве — на девять часов позже.
    expect(overdueGuidance('2026-09-14T18:00', RETURN_UTC + 8 * HOUR)).toMatch(/112/);
  });

  it('то же для времени с поясом; времени нет — подсказки нет', () => {
    expect(overdueGuidance('2026-09-14T06:00:00.000Z', RETURN_UTC + 60_000)).toMatch(/112/);
    expect(overdueGuidance('2026-09-14T06:00:00.000Z', RETURN_UTC - 60_000)).toBeNull();
    expect(overdueGuidance(null, RETURN_UTC)).toBeNull();
    expect(overdueGuidance('не время', RETURN_UTC)).toBeNull();
  });

  it('совет диспетчеру называет только то, что на странице есть', () => {
    expect(dispatcherFacts({ departureAt: null, returnBy: '2026-09-14T06:00:00.000Z' })).toBe('название маршрута и время планового возврата');
    expect(dispatcherFacts({ departureAt: '2026-09-14', returnBy: '2026-09-14T06:00:00.000Z' })).toBe('название маршрута, дату выхода и время планового возврата');
    expect(dispatcherFacts({ departureAt: '2026-09-14', returnBy: null })).toBe('название маршрута и дату выхода');
    expect(dispatcherFacts({ departureAt: null, returnBy: null })).toBe('название маршрута');
    expect(dispatcherFacts({ departureAt: null, returnBy: 'не время' })).toBe('название маршрута');
    // Подсказка о просрочке без даты выхода её и не обещает.
    expect(overdueGuidance('2026-09-14T06:00:00.000Z', RETURN_UTC + 60_000)).not.toContain('дату выхода');
    expect(overdueGuidance('2026-09-14T06:00:00.000Z', RETURN_UTC + 60_000, '2026-09-14')).toContain('дату выхода');
  });

  it('когда перечитать часы открытой страницы: к моменту возврата; времени нет или оно прошло — ждать нечего', () => {
    expect(msUntilOverdue('2026-09-14T06:00:00.000Z', RETURN_UTC - HOUR)).toBe(HOUR + 1000);
    expect(msUntilOverdue('2026-09-14T18:00', RETURN_UTC - HOUR)).toBe(HOUR + 1000);
    expect(msUntilOverdue('2026-09-14T06:00:00.000Z', RETURN_UTC + 1)).toBeNull();
    expect(msUntilOverdue(null, RETURN_UTC)).toBeNull();
    expect(msUntilOverdue('не время', RETURN_UTC)).toBeNull();
    // Дальний срок перечитывается по частям: таймер браузера дольше 2^31 мс не держит.
    expect(msUntilOverdue('2027-09-14T06:00:00.000Z', RETURN_UTC)).toBe(2_000_000_000);
  });

  it('срок ссылки считается от того же момента: двое суток после возврата по Камчатке', () => {
    zone('Europe/Moscow');
    const now = RETURN_UTC - 24 * HOUR;
    expect(briefingExpiry('2026-09-14T18:00', now).getTime()).toBe(RETURN_UTC + 48 * HOUR);
    expect(briefingExpiry('2026-09-14T06:00:00.000Z', now).getTime()).toBe(RETURN_UTC + 48 * HOUR);
  });
});

describe('с каким временем возврата ссылку создавать нельзя', () => {
  const NOW = RETURN_UTC - 10 * HOUR;
  const DAY = 24 * HOUR;
  const at = (ms: number) => new Date(NOW + ms).toISOString();

  it('время в прошлом — отказ: страница с первой секунды писала бы «время возврата прошло, звоните 112»', () => {
    expect(returnTimeRefusal(at(-1), NOW)).toBe(RETURN_TIME_PAST_TEXT);
    expect(returnTimeRefusal(at(0), NOW)).toBe(RETURN_TIME_PAST_TEXT);
    expect(returnTimeRefusal(at(1), NOW)).toBeNull();
    // Сама подсказка о просрочке для отвергнутого времени и правда загорелась бы сразу.
    expect(overdueGuidance(at(-1), NOW)).toContain('112');
  });

  it('время дальше 28 суток — отказ: ссылка живёт 30 суток и умерла бы раньше, чем человек вернётся', () => {
    expect(returnTimeRefusal(at(28 * DAY), NOW)).toBeNull();
    expect(returnTimeRefusal(at(28 * DAY + 1), NOW)).toBe(RETURN_TIME_TOO_FAR_TEXT);
    expect(returnTimeRefusal(at(400 * DAY), NOW)).toBe(RETURN_TIME_TOO_FAR_TEXT);
  });

  it('у принятого времени срок ссылки — ровно двое суток после возврата: ни пол, ни потолок его не сдвигают', () => {
    for (const ahead of [1, 60_000, DAY, 14 * DAY, 28 * DAY]) {
      expect(returnTimeRefusal(at(ahead), NOW), String(ahead)).toBeNull();
      expect(briefingExpiry(at(ahead), NOW).getTime(), String(ahead)).toBe(NOW + ahead + 2 * DAY);
    }
    // У отвергнутого времени срок упёрся бы: в сутки от создания либо в 30 суток.
    expect(briefingExpiry(at(-5 * DAY), NOW).getTime()).toBe(NOW + DAY);
    expect(briefingExpiry(at(29 * DAY), NOW).getTime()).toBe(NOW + 30 * DAY);
  });

  it('времени нет или оно не читается — это не отказ правила срока: о нечитаемом вводе говорит экран, времени нет — ссылка без времени', () => {
    for (const none of [null, '', 'к вечеру', '2026-02-30T10:00']) {
      expect(returnTimeRefusal(none, NOW), String(none)).toBeNull();
    }
  });

  it('время без пояса судится как камчатское, в каком бы поясе ни стояло устройство', () => {
    for (const tz of ['Europe/Moscow', 'Asia/Kamchatka', 'UTC']) {
      zone(tz);
      // 18:00 по Камчатке — это RETURN_UTC: за минуту до него время ещё впереди.
      expect(returnTimeRefusal('2026-09-14T18:00', RETURN_UTC - 60_000), tz).toBeNull();
      expect(returnTimeRefusal('2026-09-14T18:00', RETURN_UTC + 60_000), tz).toBe(RETURN_TIME_PAST_TEXT);
    }
  });
});

describe('момент возврата у ссылки старой формы — из срока ссылки', () => {
  const CREATED = RETURN_UTC - 10 * HOUR;
  const DAY = 24 * HOUR;

  it('цифры без пояса и срок «двое суток после момента» — момент восстановлен', () => {
    // Телефон на московском времени: 18:00 — это 15:00 UTC.
    const moscow = Date.UTC(2026, 8, 14, 15, 0, 0);
    expect(legacyReturnInstant('2026-09-14T18:00', CREATED, moscow + 2 * DAY)).toBe(moscow);
    expect(legacyReturnInstant('2026-09-14T18:00', CREATED, RETURN_UTC + 2 * DAY)).toBe(RETURN_UTC);
  });

  it('не та форма, несуществующий день, нечитаемые времена создания и срока — null', () => {
    const expires = RETURN_UTC + 2 * DAY;
    for (const stored of ['2026-09-14T06:00:00.000Z', '2026-09-14T18:00+12:00', '2026-09-14', 'к вечеру', '', '2026-02-30T18:00']) {
      expect(legacyReturnInstant(stored, CREATED, expires), stored).toBeNull();
    }
    expect(legacyReturnInstant('2026-09-14T18:00', Number.NaN, expires)).toBeNull();
    expect(legacyReturnInstant('2026-09-14T18:00', CREATED, Number.NaN)).toBeNull();
    // День, которого нет, не становится моментом и тогда, когда срок «сошёлся»
    // бы с тем, во что его перенёс разборщик дат (30 февраля → 2 марта).
    const ghostCreated = Date.UTC(2026, 1, 27, 0, 0, 0);
    const shifted = Date.UTC(2026, 2, 2, 6, 0, 0);
    expect(legacyReturnInstant('2026-03-02T18:00', ghostCreated, shifted + 2 * DAY)).toBe(shifted);
    expect(legacyReturnInstant('2026-02-30T18:00', ghostCreated, shifted + 2 * DAY)).toBeNull();
  });
});

describe('страница брифинга', () => {
  const SNAPSHOT = {
    routeTitle: 'Авачинский перевал', routeVersion: 3, routeGrade: 'Трек', waypointsCount: 7,
    departureAt: '2026-09-14', returnBy: '2026-09-14T06:00:00.000Z', duration: 'day', party: 'group',
    packReadiness: 'ready', preparedDomains: 3, totalDomains: 7, openActions: ['План по воде'],
    takenAt: '2026-09-13T20:00:00.000Z',
  };

  function serve(snapshot: Record<string, unknown> = SNAPSHOT): void {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: { snapshot, sharedAt: '2026-09-13T20:00:00.000Z', expiresAt: '2026-09-16T06:00:00.000Z' },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
  }

  async function open(): Promise<string> {
    render(<BriefingClient token="aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" />);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Авачинский перевал'));
    return document.body.textContent ?? '';
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(RETURN_UTC - 2 * HOUR));
  });

  it('контакт в Москве видит время по Камчатке с подписью пояса и то же время по своим часам', async () => {
    zone('Europe/Moscow');
    serve();
    const text = await open();
    // Пояс назван сразу у главного числа, а не где-то ниже по странице.
    expect(text).toMatch(/Ждать обратно\s*14 сентября в 18:00\s*по времени Камчатки\s*·\s*по времени вашего устройства — 14 сентября в 09:00/);
    // Возраст снимка и срок ссылки — в том же поясе и с той же подписью.
    expect(text).toMatch(/Данные\s+на 14 сентября в 08:00 по времени Камчатки/);
    expect(text).toMatch(/Ссылка действует до 16 сентября в 18:00 по времени Камчатки/);
    // До времени возврата два часа: тревожной подсказки нет.
    expect(text).not.toContain('Время возврата прошло');
  });

  it('у кого часы идут по Камчатке, тот видит одно время — второе не дублируется', async () => {
    zone('Asia/Kamchatka');
    serve();
    const text = await open();
    expect(text).toMatch(/Ждать обратно\s*14 сентября в 18:00\s*по времени Камчатки/);
    expect(text).not.toContain('вашего устройства');
  });

  it('время возврата прошло по Камчатке — контакт в Москве видит инструкцию сразу, а не через девять часов', async () => {
    zone('Europe/Moscow');
    vi.setSystemTime(new Date(RETURN_UTC + 5 * 60_000));
    serve();
    const text = await open();
    expect(text).toContain('Время возврата прошло');
    expect(text).toContain('112');
    // Дата выхода на странице есть — подсказка называет и её.
    expect(text).toContain('передайте название маршрута, дату выхода и время планового возврата с этой страницы');
    cleanup();
    serve({ ...SNAPSHOT, departureAt: null });
    expect(await open()).toContain('передайте название маршрута и время планового возврата с этой страницы');
  });

  it('ссылка старой формы (время без пояса): то же число и та же подсказка — время читается как камчатское', async () => {
    zone('Europe/Moscow');
    vi.setSystemTime(new Date(RETURN_UTC + 5 * 60_000));
    serve({ ...SNAPSHOT, returnBy: '2026-09-14T18:00' });
    const text = await open();
    expect(text).toMatch(/Ждать обратно\s*14 сентября в 18:00/);
    expect(text).toContain('Время возврата прошло');
  });

  it('страница грузилась долго, и время возврата прошло за это время — подсказка есть сразу, как пришли данные', async () => {
    zone('Europe/Moscow');
    vi.setSystemTime(new Date(RETURN_UTC - 60_000));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal('fetch', vi.fn(async () => {
      await gate;
      return new Response(JSON.stringify({
        success: true,
        data: { snapshot: SNAPSHOT, sharedAt: '2026-09-13T20:00:00.000Z', expiresAt: '2026-09-16T06:00:00.000Z' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    render(<BriefingClient token="aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" />);
    // Пока шла загрузка, время возврата прошло.
    vi.setSystemTime(new Date(RETURN_UTC + 5 * 60_000));
    release();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Авачинский перевал'));
    // Часы открытия вкладки сказали бы «ещё рано», и подсказка ждала бы таймера.
    expect(document.body.textContent).toContain('Время возврата прошло');
  });

  it('дата выхода — календарный день: по поясу устройства она не сдвигается', async () => {
    zone('America/Los_Angeles');
    serve();
    expect(await open()).toContain('выход 14 сентября');
  });

  it('вкладку открыли заранее и оставили: когда время возврата проходит, подсказка загорается сама, без обновления страницы', async () => {
    zone('Europe/Moscow');
    vi.useRealTimers();
    // Таймер страницы подменён, поэтому страница открывается без waitFor:
    // он сам ждёт на setTimeout и с подменённым таймером не вернулся бы.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(RETURN_UTC - 10 * 60_000));
    serve();
    render(<BriefingClient token="aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" />);
    for (let i = 0; i < 200 && !document.querySelector('h1'); i++) {
      await act(async () => { await Promise.resolve(); });
    }
    expect(document.querySelector('h1')?.textContent).toBe('Авачинский перевал');
    expect(document.body.textContent).not.toContain('Время возврата прошло');
    // Девять минут — ещё рано.
    await act(async () => { vi.advanceTimersByTime(9 * 60_000); });
    expect(document.body.textContent).not.toContain('Время возврата прошло');
    // Время возврата прошло — страница перечитала часы сама.
    await act(async () => { vi.advanceTimersByTime(61_000 + 1000); });
    expect(document.body.textContent).toContain('Время возврата прошло');
    expect(document.body.textContent).toContain('112');
  });

  it('к вкладке вернулись после времени возврата — подсказка появляется, даже если таймер браузер придержал', async () => {
    zone('Europe/Moscow');
    serve();
    expect(await open()).not.toContain('Время возврата прошло');
    // Часы ушли вперёд, а таймер фоновой вкладки не сработал.
    vi.setSystemTime(new Date(RETURN_UTC + 30 * 60_000));
    expect(document.body.textContent).not.toContain('Время возврата прошло');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(document.body.textContent).toContain('Время возврата прошло');
  });

  it('совет у кнопки 112 не посылает за датой выхода, которой на странице нет', async () => {
    zone('Europe/Moscow');
    serve({ ...SNAPSHOT, departureAt: null });
    const without = await open();
    expect(without).toContain('Сообщите диспетчеру название маршрута и время планового возврата с этой страницы.');
    expect(without).not.toContain('выход 14 сентября');
    cleanup();
    serve();
    const withDate = await open();
    expect(withDate).toContain('выход 14 сентября');
    expect(withDate).toContain('Сообщите диспетчеру название маршрута, дату выхода и время планового возврата с этой страницы.');
  });

  it('времени возврата нет — страница так и говорит и числа не выдумывает', async () => {
    zone('Europe/Moscow');
    serve({ ...SNAPSHOT, returnBy: null });
    const text = await open();
    expect(text).toContain('Время возврата не указано — уточните у участника');
    expect(text).not.toContain('вашего устройства');
    expect(text).not.toContain('Время возврата прошло');
    expect(text).not.toContain('время планового возврата');
  });
});
