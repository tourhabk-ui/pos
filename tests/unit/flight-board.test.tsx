// @vitest-environment jsdom
/**
 * Табло аэропорта Елизово (карт-бланш владельца 29.10, #2788).
 *
 * Источник — официальное табло pkc.aero (пробы 1001–1006: рейсы и статусы
 * в разметке, robots.txt их не закрывает). Разметка строки ниже повторяет
 * живую: ссылка на карточку рейса и семь ячеек table-flex__td--type1…7.
 *
 *  - разбор — вызовом: время по Камчатке в UTC, задержка из расписания и
 *    ожидаемого времени (а не из слова статуса), год у «01.01» в конце
 *    декабря, код аэропорта без самого Елизово;
 *  - пустая страница без шапки таблицы — отказ, а не «рейсов нет»;
 *  - загрузка — три исхода и память на три минуты;
 *  - страница — рендером: задержки наверху, «не загрузилось» без «задержек
 *    нет», источник и справочная;
 *  - Кузьмич — по номеру рейса в любом написании, только в чате (не в MCP).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import {
  BOARD_PATIENCE_MS, heldWords, parsePkcBoard, boardTime, loadPkcBoard, resetPkcBoardCache, lateWords,
  codesharePartner, flightNumbersLabel, dedupeCodeshareFlights, kamchatkaStamp, isBoardStale,
  statusBadge, expectedDelayNote, kamchatkaClock, BOARD_STALE_MIN,
  PKC_BOARD_URL, type PkcBoard, type BoardFlight,
} from '@/lib/flights/pkc-board';
import { FlightBoardView } from '@/components/flights/FlightBoardView';
import { boardSourceNote, flightBoardText, flightKeys } from '@/lib/kuzmich/flight-tool';
import { TOOL_REGISTRY } from '@/lib/kuzmich/tool-schemas';
import { PUBLIC_MCP_TOOL_NAMES } from '@/lib/mcp/public-tools';

afterEach(() => { cleanup(); resetPkcBoardCache(); vi.restoreAllMocks(); });

/** 29.10 11:20 по Камчатке. */
const NOW = new Date('2026-10-28T23:20:00Z');

function row(o: { id: string; time: string; date: string; flight: string; airline: string; city: string; code?: string; status?: string; color?: string; expTime?: string; expDate?: string; note?: string }): string {
  return `
<a href="/board/${o.id}/" class="table-flex__row table-flex__row--link align-center">
	<div class="table-flex__td table-flex__td--type1">
		<span class="board__text">
${o.time}</span>
		<span class="board__text-extra">
${o.date} </span>
	</div>
	<div class="table-flex__td table-flex__td--type2">
		<span>
${o.flight}</span>
	</div>
	<div class="table-flex__td table-flex__td--type3">
		<div class="table-aircompany-logo" style="background-image:url(/upload/airregions.flights/e96/KAP.png);" data-placement="bottom" title="${o.airline}">
</div>
		<div class="table-aircompany-logo-alt">
${o.airline}</div>
	</div>
	<div class="table-flex__td table-flex__td--type4">
		<span class="table-flex__no-wrap">
			<span class="board__text">
${o.city}</span>
		</span>
		${o.code ? `<span class="board__text-extra">${o.code}</span>` : ''}
	</div>
	<div class="table-flex__td table-flex__td--type5">
		${o.status ? `<span class="${o.color ?? ''}">
${o.status}</span>` : ''}
	</div>
	<div class="table-flex__td table-flex__td--type6">
		${o.expTime ? `<span class="board__text">
${o.expTime}</span>
		<span class="board__text-extra">
${o.expDate} </span>` : ''}
	</div>
			<div class="table-flex__td table-flex__td--type7">
	${o.note ?? ''}
	</div>
	</a>`;
}

const HEAD = `<div class="table-flex__row"><div class="table-flex__th table-flex__th--type1"><span>Время по расписанию</span></div></div>
<a href="/board/?ready=yes" class="table-flex__link-btn"><span>Показать вылетевшие рейсы</span></a>`;

const DEP_HTML = `<html><body>${HEAD}
${row({ id: 'dep-ptk-1', time: '10:00', date: '29.10', flight: 'PTK-173', airline: 'Камчатское авиационное предприятие', city: 'Соболево', code: 'PKC', status: 'Отменен', color: 'color-red', expTime: '10:00', expDate: '29.10' })}
${row({ id: 'dep-ptk-2', time: '11:30', date: '28.10', flight: 'PTK-107', airline: 'Камчатское авиационное предприятие', city: 'Тиличики', code: 'PKC', status: 'Задержан', color: 'color-orange', expTime: '12:55', expDate: '29.10' })}
${row({ id: 'dep-ptk-2710600', time: '10:30', date: '29.10', flight: 'PTK-123', airline: 'Камчатское авиационное предприятие', city: 'Оссора', status: 'Посадка закончена', expTime: '11:40', expDate: '29.10' })}
${row({ id: 'dep-tga-1', time: '10:20', date: '29.10', flight: 'TGA-2653', airline: 'Тайга', city: 'Северо-Курильск', code: 'PKC', status: 'Задержан', color: 'color-orange', expTime: '12:00', expDate: '29.10', note: 'Совмещен c HZ-2653' })}
${row({ id: 'dep-su-1', time: '13:25', date: '29.10', flight: 'SU-1731', airline: 'Аэрофлот', city: 'Москва', code: 'SVO', status: 'Регистрация', expTime: '13:25', expDate: '29.10' })}
${row({ id: 'dep-hz-1', time: '16:00', date: '29.10', flight: 'HZ-4027', airline: 'Аврора', city: 'Южно-Сахалинск', code: 'UUS', expTime: '16:00', expDate: '29.10' })}
</body></html>`;

const ARR_HTML = `<html><body>${HEAD}
${row({ id: 'arr-ptk-9', time: '14:00', date: '23.10', flight: 'PTK-186', airline: 'Камчатское авиационное предприятие', city: 'Усть-Хайрюзово', code: 'PKC', status: 'Задержан', color: 'color-orange', expTime: '19:40', expDate: '29.10' })}
${row({ id: 'arr-hz-2', time: '15:15', date: '29.10', flight: 'HZ-5684', airline: 'Аврора', city: 'Хабаровск', code: 'KHV', status: 'Ожидается', expTime: '15:15', expDate: '29.10' })}
</body></html>`;

describe('разбор табло pkc.aero', () => {
  const dep = parsePkcBoard(DEP_HTML, 'dep', NOW);
  if (dep.kind !== 'ok') throw new Error('ожидался разбор');
  const by = (n: string) => dep.flights.find((f) => f.flight === n)!;

  it('все строки рейсов, а не служебные ссылки табло', () => {
    expect(dep.flights.map((f) => f.flight)).toEqual(['PTK-173', 'PTK-107', 'PTK-123', 'TGA-2653', 'SU-1731', 'HZ-4027']);
  });

  it('время табло — камчатское, в UTC на 12 часов раньше', () => {
    expect(by('SU-1731').scheduledAt).toBe('2026-10-29T01:25:00.000Z');
  });

  it('задержка — из расписания и ожидаемого времени, через сутки тоже', () => {
    expect(by('PTK-107')).toMatchObject({ statusKind: 'delayed', status: 'Задержан', lateMinutes: 25 * 60 + 25, city: 'Тиличики', cityCode: null });
    // «Посадка закончена» на 1 ч 10 мин позже — тоже опоздание, хотя слово другое.
    expect(by('PTK-123')).toMatchObject({ statusKind: 'other', lateMinutes: 70 });
    expect(by('PTK-173')).toMatchObject({ statusKind: 'cancelled', lateMinutes: null });
    expect(by('SU-1731')).toMatchObject({ statusKind: 'other', lateMinutes: null, cityCode: 'SVO', airline: 'Аэрофлот' });
  });

  it('примечание и пустой статус — как на табло, без догадок', () => {
    expect(by('TGA-2653').note).toBe('Совмещен c HZ-2653');
    expect(by('HZ-4027')).toMatchObject({ status: null, statusKind: 'other', note: null });
  });

  it('год у даты без года — ближайший к «сейчас»', () => {
    const newYearEve = new Date('2026-12-31T20:00:00Z'); // 1 января 08:00 по Камчатке
    expect(boardTime('09:00', '01.01', newYearEve)).toBe('2026-12-31T21:00:00.000Z');
    expect(boardTime('23:00', '31.12', newYearEve)).toBe('2026-12-31T11:00:00.000Z');
  });

  it('пустое табло с шапкой — «рейсов нет»; без шапки таблицы — отказ, а не пустота', () => {
    expect(parsePkcBoard(`<html>${HEAD}</html>`, 'dep', NOW)).toEqual({ kind: 'ok', flights: [] });
    expect(parsePkcBoard('<html><body>Технические работы</body></html>', 'dep', NOW).kind).toBe('failed');
  });

  it('«1 дн 1 ч», «1 ч 10 мин», «40 мин»', () => {
    expect(lateWords(1525)).toBe('1 дн 1 ч');
    expect(lateWords(70)).toBe('1 ч 10 мин');
    expect(lateWords(40)).toBe('40 мин');
  });
});

describe('загрузка табло', () => {
  const page = (html: string, status = 200) => new Response(html, { status, headers: { 'content-type': 'text/html' } });

  it('вылет и прилёт с официального табло, своим агентом; повтор за три минуты — из памяти', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => page(String(url).includes('type=arr') ? ARR_HTML : DEP_HTML));
    const board = await loadPkcBoard(NOW, fetchImpl as unknown as typeof fetch);
    expect(board.departures.kind).toBe('ok');
    expect(board.arrivals.kind === 'ok' && board.arrivals.flights.map((f) => f.flight)).toEqual(['PTK-186', 'HZ-5684']);
    expect(fetchImpl.mock.calls.map((c) => String(c[0])).sort()).toEqual([PKC_BOARD_URL, `${PKC_BOARD_URL}?type=arr`]);
    const ua = (fetchImpl.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(ua['user-agent']).toMatch(/VedarBot/);
    await loadPkcBoard(new Date(NOW.getTime() + 2 * 60_000), fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('отказ сайта — «не прочитано» с причиной у своей половины, вторая читается', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('type=arr')) throw new Error('timeout');
      return page('', 503);
    });
    const board = await loadPkcBoard(NOW, fetchImpl as unknown as typeof fetch);
    expect(board.departures).toEqual({ kind: 'failed', reason: 'сайт аэропорта ответил HTTP 503' });
    expect(board.arrivals.kind === 'failed' && board.arrivals.reason).toMatch(/не ответил \(timeout\)/);
    // Отказ помнится минуту, не три.
    await loadPkcBoard(new Date(NOW.getTime() + 90_000), fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  describe('сайт аэропорта медлит или молчит (25.12)', () => {
    const good = vi.fn(async (url: string | URL | Request) => page(String(url).includes('type=arr') ? ARR_HTML : DEP_HTML)) as unknown as typeof fetch;
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
    afterEach(() => { vi.useRealTimers(); });

    it('не ответил — прошлый снимок со своим временем и отметкой, а не «не прочиталось»', async () => {
      await loadPkcBoard(NOW, good);
      const board = await loadPkcBoard(at(20), (async () => { throw new Error('timeout'); }) as unknown as typeof fetch);
      expect(board.fetchedAt).toBe(NOW.toISOString());
      expect(board.held).toEqual({ directions: ['dep', 'arr'], cause: 'failed' });
      expect(boardSourceNote(board)).toBe('airport_held');
      const text = flightBoardText(board, {});
      expect(text).toContain(`Это прошлый снимок табло, за ${kamchatkaClock(NOW.toISOString()).time}`);
      expect(text).toContain('сайт аэропорта сейчас не отвечает');
      const { container } = render(<FlightBoardView board={board} />);
      expect(container.textContent).toContain('Это прошлый снимок табло');
      expect(container.textContent).not.toMatch(/до 3 минут/);
    });

    it('не ответила одна половина — прошлая только она, время — её', async () => {
      await loadPkcBoard(NOW, good);
      const board = await loadPkcBoard(at(20), (async (url: string) => {
        if (!url.includes('type=arr')) throw new Error('timeout');
        return page(ARR_HTML);
      }) as unknown as typeof fetch);
      expect(board.held?.directions).toEqual(['dep']);
      expect(board.fetchedAt).toBe(NOW.toISOString());
      expect(heldWords(board)).toMatch(/^Табло вылета — по прошлому снимку/);
    });

    it('медлит — ответ сразу прошлым снимком, а свежий дочитывается и отдаётся следующему', async () => {
      await loadPkcBoard(NOW, good);
      vi.useFakeTimers();
      let release = () => {};
      const gate = new Promise<void>((r) => { release = r; });
      const slow = vi.fn(async (url: string) => { await gate; return page(url.includes('type=arr') ? ARR_HTML : DEP_HTML); });
      const first = loadPkcBoard(at(20), slow as unknown as typeof fetch);
      const second = loadPkcBoard(at(20), slow as unknown as typeof fetch);
      await vi.advanceTimersByTimeAsync(BOARD_PATIENCE_MS);
      expect((await first).held?.cause).toBe('slow');
      expect((await second).fetchedAt).toBe(NOW.toISOString());
      expect(slow).toHaveBeenCalledTimes(2); // два направления, а не два вызова по два
      release();
      await vi.advanceTimersByTimeAsync(0);
      const fresh = await loadPkcBoard(at(21), slow as unknown as typeof fetch);
      expect(fresh.held).toBeUndefined();
      expect(fresh.fetchedAt).toBe(at(20).toISOString());
      expect(slow).toHaveBeenCalledTimes(2);
    });

    it('снимок старше двух часов не показывается: честное «не прочиталось»', async () => {
      await loadPkcBoard(NOW, good);
      const board = await loadPkcBoard(at(121), (async () => { throw new Error('timeout'); }) as unknown as typeof fetch);
      expect(board.departures.kind).toBe('failed');
      expect(board.held).toBeUndefined();
      expect(board.fetchedAt).toBe(at(121).toISOString());
      expect(boardSourceNote(board)).toBe('airport_unread');
    });
  });
});

const OK_BOARD = (): PkcBoard => ({
  departures: parsePkcBoard(DEP_HTML, 'dep', NOW),
  arrivals: parsePkcBoard(ARR_HTML, 'arr', NOW),
  fetchedAt: NOW.toISOString(),
});

describe('страница /flights', () => {
  it('задержки и отмены — наверху, с ожидаемым временем и «позже на»', () => {
    render(<FlightBoardView board={OK_BOARD()} />);
    const top = screen.getByRole('region', { name: 'Задержки и отмены' });
    const flights = [...top.querySelectorAll('[data-flight]')].map((li) => li.getAttribute('data-flight'));
    expect(flights).toEqual(['PTK-173', 'PTK-107', 'PTK-123', 'TGA-2653', 'PTK-186']);
    const late = top.querySelector('[data-flight="PTK-107"]')!;
    expect(late.textContent).toContain('Задержан');
    expect(late.textContent).toContain('12:55');
    expect(late.textContent).toContain('позже на 1 дн 1 ч');
    expect(top.querySelector('[data-flight="PTK-173"]')!.textContent).toContain('Отменен');
    expect(document.body.textContent).toMatch(/снято 29 октября 2026, 11:20/);
  });

  it('вылет и прилёт — без задержанных и отменённых; источник и справочная аэропорта', () => {
    render(<FlightBoardView board={OK_BOARD()} />);
    const dep = [...screen.getByRole('region', { name: 'Вылет' }).querySelectorAll('[data-flight]')].map((el) => el.getAttribute('data-flight'));
    const arr = [...screen.getByRole('region', { name: 'Прилёт' }).querySelectorAll('[data-flight]')].map((el) => el.getAttribute('data-flight'));
    expect(dep).toEqual(['SU-1731', 'HZ-4027']);
    expect(arr).toEqual(['HZ-5684']);
    expect(dep).not.toContain('PTK-107');
    expect(dep).not.toContain('TGA-2653');
    expect(arr).not.toContain('PTK-186');
    expect(screen.getByRole('link', { name: /табло на сайте аэропорта/ }).getAttribute('href')).toBe(PKC_BOARD_URL);
    expect(screen.getByRole('link', { name: '+7 (41531) 99-999' }).getAttribute('href')).toBe('tel:+74153199999');
  });

  it('табло не загрузилось — так и сказано, и ни слова «задержек нет»', () => {
    const failed: PkcBoard = {
      departures: { kind: 'failed', reason: 'сайт аэропорта ответил HTTP 503' },
      arrivals: { kind: 'failed', reason: 'сайт аэропорта не ответил (timeout)' },
      fetchedAt: NOW.toISOString(),
    };
    const { container } = render(<FlightBoardView board={failed} />);
    expect(screen.getByText('Табло аэропорта сейчас не загрузилось')).toBeTruthy();
    expect(container.textContent).not.toMatch(/задержек и отмен нет/);
    expect(container.textContent).toContain('Это не значит, что задержек нет');
    // Ничего не снято — «снято в …» было бы неправдой.
    expect(container.textContent).not.toMatch(/снято в/);
    expect(container.textContent).toContain('спрошено 29 октября 2026, 11:20 по Камчатке и не прочиталось');
  });

  it('прочитано и спокойно — «задержек нет» говорится только по прочитанному', () => {
    const calm: PkcBoard = { departures: { kind: 'ok', flights: [] }, arrivals: { kind: 'ok', flights: [] }, fetchedAt: NOW.toISOString() };
    render(<FlightBoardView board={calm} />);
    expect(screen.getByText('На прочитанном табло задержек и отмен нет.')).toBeTruthy();
  });
});

describe('Кузьмич: «мой рейс задержан?»', () => {
  it('номер рейса в любом написании', () => {
    expect(flightKeys('su 1731')).toEqual(['SU1731']);
    // Кириллица: «РТК» похожими буквами, «су» по звучанию — оба прочтения.
    expect(flightKeys('РТК-107')).toContain('PTK107');
    expect(flightKeys('су 1731')).toContain('SU1731');
    expect(flightBoardText(OK_BOARD(), { flight: 'су 1731' })).toContain('SU-1731');
    expect(flightBoardText(OK_BOARD(), { flight: 'РТК-107' })).toContain('статус: Задержан');
    const text = flightBoardText(OK_BOARD(), { flight: 'ptk 107' });
    expect(text).toContain('PTK-107');
    expect(text).toContain('статус: Задержан');
    expect(text).toContain('ожидается 12:55 29.10');
    expect(text).toContain('позже расписания на 1 дн 1 ч');
  });

  it('рейса нет на табло — так и сказано, без выдумки статуса', () => {
    const text = flightBoardText(OK_BOARD(), { flight: 'SU 1730' });
    expect(text).toMatch(/Рейса SU 1730 на табло сейчас нет/);
    expect(text).not.toMatch(/статус:/);
  });

  it('без номера — задержки и отмены; причина не придумывается', () => {
    const text = flightBoardText(OK_BOARD(), {});
    expect(text).toContain('Задержки и отмены:');
    expect(text).toContain('PTK-186');
    expect(text).not.toContain('SU-1731');
    expect(text).toContain('Причину задержки табло не называет.');
  });

  it('табло не прочиталось — не «задержек нет», а справочная', () => {
    const text = flightBoardText({
      departures: { kind: 'failed', reason: 'x' }, arrivals: { kind: 'failed', reason: 'y' }, fetchedAt: NOW.toISOString(),
    }, {});
    expect(text).toContain('Это не значит, что задержек нет');
    expect(text).toContain('+7 (41531) 99-999');
  });

  it('табло прочиталось, но пусто — «данных нет» со временем снимка, не «задержек нет» и не «рейса нет»', () => {
    const empty: PkcBoard = {
      departures: { kind: 'ok', flights: [] }, arrivals: { kind: 'ok', flights: [] }, fetchedAt: NOW.toISOString(),
    };
    for (const args of [{}, { flight: 'SU 1731' }]) {
      const text = flightBoardText(empty, args);
      expect(text).toContain('снято в 11:20 по Камчатке');
      expect(text).toContain('Данных о рейсах нет');
      expect(text).toContain('Это не значит, что рейсов или задержек нет');
      expect(text).toContain('+7 (41531) 99-999');
      expect(text).not.toMatch(/Задержек и отмен на прочитанном табло нет/);
      expect(text).not.toMatch(/Рейса .* на табло сейчас нет/);
      expect(text).not.toMatch(/статус:/);
    }
  });

  it('одна сторона пуста, другая не прочиталась — та же честность, с причиной отказа', () => {
    const text = flightBoardText({
      departures: { kind: 'ok', flights: [] }, arrivals: { kind: 'failed', reason: 'HTTP 503' }, fetchedAt: NOW.toISOString(),
    }, {});
    expect(text).toContain('Данных о рейсах нет');
    expect(text).toContain('Табло прилёта не прочиталось: HTTP 503.');
  });

  it('инструмент — и в чате Кузьмича, и во внешнем MCP (с 05.12), с английским слоем и подсказками', async () => {
    const { PUBLIC_MCP_TOOLS, EXCLUDED_TOOLS, TOOL_ANNOTATIONS } = await import('@/lib/mcp/public-tools');
    expect(TOOL_REGISTRY.get_flight_board?.definition.function.name).toBe('get_flight_board');
    expect(PUBLIC_MCP_TOOL_NAMES.has('get_flight_board')).toBe(true);
    expect(EXCLUDED_TOOLS.has('get_flight_board')).toBe(false);
    // Только чтение; наружу идёт в момент вызова (pkc.aero и METAR).
    expect(TOOL_ANNOTATIONS.get_flight_board).toEqual({
      readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true,
    });
    const tool = PUBLIC_MCP_TOOLS.find((t) => t.name === 'get_flight_board');
    expect(tool?.annotations?.openWorldHint).toBe(true);
    // Описание честное: снимок со временем, три минуты, причину табло не называет, пустое табло — не «нет задержек».
    expect(tool?.description).toMatch(/snapshot/);
    expect(tool?.description).toMatch(/up to 3 minutes/);
    expect(tool?.description).toMatch(/Kamchatka time/);
    expect(tool?.description).toMatch(/no reason for a delay/);
    expect(tool?.description).toMatch(/no data with the snapshot time/);
  });

  it('снимок по-прежнему держится не дольше трёх минут', () => {
    expect(readFileSync(join(__dirname, '../../lib/flights/pkc-board.ts'), 'utf-8')).toMatch(/BOARD_TTL_MS = 3 \* 60 \* 1000/);
  });
});

describe('helpers табло: штамп, совмещение, бейджи, устаревание', () => {
  it('камчатский штамп — дата словами, datetime с UTC+12, без выдуманных секунд сверх ISO', () => {
    const s = kamchatkaStamp('2026-10-28T23:20:00.000Z');
    expect(s.label).toBe('29 октября 2026, 11:20');
    expect(s.datetime).toBe('2026-10-29T11:20:00+12:00');
    expect(s.time).toBe('11:20');
    expect(s.date).toBe('29.10');
  });

  it('совмещённый рейс — оба номера; латинская и кириллическая «с»; иначе номер как есть', () => {
    const dep = parsePkcBoard(DEP_HTML, 'dep', NOW);
    if (dep.kind !== 'ok') throw new Error('ожидался разбор');
    const tga = dep.flights.find((f) => f.flight === 'TGA-2653')!;
    expect(codesharePartner(tga.note)).toBe('HZ-2653');
    expect(flightNumbersLabel(tga)).toBe('TGA-2653 / HZ-2653');
    expect(codesharePartner('Совмещён с SU-100')).toBe('SU-100');
    expect(codesharePartner('посадка на 2-ю стоянку')).toBeNull();
    expect(flightNumbersLabel({ ...tga, note: null })).toBe('TGA-2653');
  });

  it('бейдж: отмена — тёмно-серый, задержка — янтарный, регистрация/посадка — синий, без статуса — серый текст', () => {
    const dep = parsePkcBoard(DEP_HTML, 'dep', NOW);
    if (dep.kind !== 'ok') throw new Error('ожидался разбор');
    const by = (n: string) => dep.flights.find((f) => f.flight === n)!;
    expect(statusBadge(by('PTK-173'))).toBe('can');
    expect(statusBadge(by('PTK-107'))).toBe('late');
    expect(statusBadge(by('SU-1731'))).toBe('reg');
    expect(statusBadge(by('PTK-123'))).toBe('reg'); // «Посадка закончена»
    expect(statusBadge(by('HZ-4027'))).toBe('none');
    const arr = parsePkcBoard(ARR_HTML, 'arr', NOW);
    if (arr.kind !== 'ok') throw new Error('ожидался разбор');
    expect(statusBadge(arr.flights.find((f) => f.flight === 'HZ-5684')!)).toBe('wait');
  });

  it('многодневная задержка — «Было …, ожидается …»; порог устаревания 15 минут', () => {
    const dep = parsePkcBoard(DEP_HTML, 'dep', NOW);
    if (dep.kind !== 'ok') throw new Error('ожидался разбор');
    const f = dep.flights.find((x) => x.flight === 'PTK-107')!;
    expect(expectedDelayNote(f)).toBe('Было 28.10, ожидается 29.10 в 12:55');
    expect(BOARD_STALE_MIN).toBe(15);
    expect(isBoardStale(NOW.toISOString(), new Date(NOW.getTime() + 14 * 60_000))).toBe(false);
    expect(isBoardStale(NOW.toISOString(), new Date(NOW.getTime() + 16 * 60_000))).toBe(true);
  });
});

describe('страница /flights: вёрстка v2, условия Сыщика', () => {
  it('порядок H2 в DOM не меняется; погода вне вкладок; хэши на месте', async () => {
    const { parseMetar } = await import('@/lib/flights/metar');
    const metar = { kind: 'ok' as const, metar: parseMetar('UHPP 290130Z 32006G11MPS 4000 -SHSN BKN012 M03/M05 Q1011 NOSIG', NOW)!, stale: false };
    const { container } = render(<FlightBoardView board={OK_BOARD()} metar={metar} />);
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toEqual([
      'Задержки и отмены', 'Погода в аэропорту', 'Вылет', 'Прилёт', 'Про аэропорт и табло',
    ]);
    const wx = container.querySelector('.wx');
    expect(wx).toBeTruthy();
    expect(wx!.closest('.panel')).toBeNull();
    expect(container.querySelector('#delays')).toBeTruthy();
    expect(container.querySelector('#departures')).toBeTruthy();
    expect(container.querySelector('#arrivals')).toBeTruthy();
    expect(container.querySelector('a[href="#delays"]')).toBeTruthy();
    expect(container.querySelector('a[href="#departures"]')).toBeTruthy();
    expect(container.querySelector('a[href="#arrivals"]')).toBeTruthy();
  });

  it('совмещённый рейс — оба номера; многодневная задержка — обе даты; вылет/прилёт во вкладке задержек', () => {
    const { container } = render(<FlightBoardView board={OK_BOARD()} />);
    const tga = container.querySelector('[data-flight="TGA-2653"]')!;
    expect(tga.textContent).toContain('TGA-2653 / HZ-2653');
    const late = screen.getByRole('region', { name: 'Задержки и отмены' }).querySelector('[data-flight="PTK-107"]')!;
    expect(late.textContent).toContain('Было 28.10, ожидается 29.10 в 12:55');
    expect(late.textContent).toContain('вылет');
    expect(screen.getByRole('region', { name: 'Задержки и отмены' }).querySelector('[data-flight="PTK-186"]')!.textContent).toContain('прилёт');
  });

  it('снимок старше 15 минут — янтарная строка; свежий — без неё; «ещё N задержаны» только как строка пустой вкладки', () => {
    const fresh: PkcBoard = { ...OK_BOARD(), fetchedAt: new Date().toISOString() };
    const { container: freshBox } = render(<FlightBoardView board={fresh} />);
    expect(freshBox.textContent).not.toMatch(/Данные могли устареть/);
    cleanup();
    const old: PkcBoard = { ...OK_BOARD(), fetchedAt: new Date(Date.now() - 16 * 60_000).toISOString() };
    const { container: oldBox } = render(<FlightBoardView board={old} />);
    expect(oldBox.textContent).toMatch(/Данные могли устареть/);
    expect(oldBox.textContent).toMatch(/прошло больше 15 минут/);
    const more = oldBox.querySelectorAll('.more-delayed');
    expect(more.length).toBe(2);
    // В разметке строка есть у вылета и прилёта; CSS показывает её только когда вкладка пуста.
    expect([...more].every((el) => el.closest('#p-departures, #p-arrivals'))).toBe(true);
    expect(oldBox.querySelector('#p-delays .more-delayed')).toBeNull();
  });

  it('у статусов нет красного класса; на странице нет подписи фото; справочная та же', () => {
    const { container } = render(<FlightBoardView board={OK_BOARD()} />);
    const badges = [...container.querySelectorAll('.bd')];
    expect(badges.length).toBeGreaterThan(0);
    expect(badges.every((el) => !/red|danger|sos/i.test(el.className))).toBe(true);
    const css = readFileSync(join(__dirname, '../../components/flights/flights-board.css'), 'utf8');
    expect(css).not.toMatch(/(?:^|[^\w-])(?:backdrop-filter\s*:|filter\s*:\s*(?:blur|url))/im);
    expect(css).toMatch(/@supports not selector\(:has\(\*\)\)/);
    expect(css).toMatch(/@supports not selector\(:has\(\*\)\)[\s\S]*\.flights-board \.panel \{ display: block; \}/);
    const bdBlock = css.split('.flights-board .bd')[1]?.split('@media')[0] ?? '';
    expect(bdBlock).not.toMatch(/#(?:[eE][0-9a-fA-F]{2}[0-9a-fA-F]{2}[0-9a-fA-F]{2}|[fF]{2}0000|[bB]91[cC]1[cC]|[dD][cC]2626|[bB]91c1c)/);
    expect(container.querySelector('.credit')).toBeNull();
    expect(container.querySelector('.photo-credit')).toBeNull();
    expect(container.textContent).not.toMatch(/Фото: Андрей Асеев|Zhuravlev|Wikimedia|CC BY-SA/);
    const img = container.querySelector('.bgph-img') as HTMLImageElement | null;
    // Фото шапки декоративное: пустой alt, без подписи и без автора.
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('aria-hidden')).toBe('true');
    expect(img?.getAttribute('title')).toBeNull();
    expect(container.querySelector('.hero figcaption, .hero .sr-only, .hero [class*="sr-only"]')).toBeNull();
    expect(container.innerHTML).not.toMatch(/Андрей Асеев/);
    expect(container.innerHTML).not.toMatch(/Корякский вулкан над перроном/);
    const sources = [...container.querySelectorAll('.hero-photo picture source')];
    expect(sources).toHaveLength(2);
    expect(sources[0]?.getAttribute('media')).toBe('(min-width: 900px)');
    expect(sources[0]?.getAttribute('srcSet')).toMatch(/flights-hero-1240\.webp 1240w, .*flights-hero-1920\.webp 1920w/);
    expect(sources[1]?.getAttribute('media')).toBeNull();
    expect(sources[1]?.getAttribute('srcSet')).toMatch(/flights-hero-390\.webp 390w, .*flights-hero-780\.webp 780w/);
    expect(img?.getAttribute('src')).toBe('/img/flights/flights-hero-390.jpg');
    expect(img?.getAttribute('width')).toBe('2800');
    expect(img?.getAttribute('height')).toBe('2542');
    expect(img?.getAttribute('fetchPriority')).toBe('high');

    expect(screen.getByRole('link', { name: '+7 (41531) 99-999' }).getAttribute('href')).toBe('tel:+74153199999');
  });

  it('компактная шапка: H1 первый и прежний, без подписи фото, кнопка «Обновить»', () => {
    const { container } = render(<FlightBoardView board={OK_BOARD()} />);
    const headings = [...container.querySelectorAll('h1, h2, h3, h4, h5, h6')];
    expect(headings[0]?.tagName).toBe('H1');
    expect(headings[0]?.textContent).toBe('Табло аэропорта Елизово');
    expect(container.querySelector('.onphoto .photo-credit')).toBeNull();
    expect(container.textContent).not.toMatch(/Фото: Андрей Асеев/);
    // Одна подпись одним узлом, полное название — в aria-label (Firecrawl 07.12).
    const btn = container.querySelector('.onphoto .btn');
    expect(btn?.textContent).toBe('Обновить');
    expect(btn?.getAttribute('aria-label')).toBe('Обновить страницу');
    expect(container.querySelector('.btn-full, .btn-short')).toBeNull();
    expect(container.textContent).not.toMatch(/страницуОбновить/);
    expect(container.querySelector('.onphoto .btn')?.getAttribute('href')).toBe('/flights');
  });

  it('шапка по образцу LandingHero: фото на всю ширину, без синей панели и наезда на тело', () => {
    const css = readFileSync(join(__dirname, '../../components/flights/flights-board.css'), 'utf8');
    const wide = css.split('@media (min-width: 900px)')[1]?.split('@media (max-width: 899px)')[0] ?? '';
    expect(wide).toMatch(/\.hero-photo \{ height: clamp\(240px, 42vh, 360px\); \}/);
    expect(wide).toMatch(/\.bgph-img \{ object-position: left center; \}/);
    expect(wide).toMatch(/\.hero \.in \{ padding: 16px 24px 14px; \}/);
    expect(wide).toMatch(/to top, rgba\(0, 0, 0, 0\.78\) 0%/);
    expect(wide).not.toMatch(/#003580/);
    expect(wide).not.toMatch(/inset:\s*0\s+0\s+0\s+54%/);
    expect(wide).not.toMatch(/margin-top:\s*-76px/);
    expect(css).not.toMatch(/hero::after|hero-copy|bg-390|bg-1440|photo-credit|\.credit/);
  });

  it('компактный телефон: фото 160 px, H1 в одну строку 18 px, кикер скрыт, кнопка 32 с зоной 44', () => {
    const css = readFileSync(join(__dirname, '../../components/flights/flights-board.css'), 'utf8');
    const base = css.split('@media (min-width: 900px)')[0] ?? '';
    expect(base).toMatch(/\.hero-photo \{[^}]*height: 160px/);
    expect(base).toMatch(/\.bgph-img \{[^}]*object-position: center 28%/);
    expect(base).toMatch(/\.kicker \{\s*display: none/);
    expect(base).toMatch(/h1 \{[^}]*font-size: 18px[^}]*white-space: nowrap/);
    expect(base).toMatch(/\.btn \{[^}]*position: absolute[^}]*height: 32px/);
    expect(base).toMatch(/\.btn::before \{[^}]*height: 44px/);
    expect(base).toMatch(/rgba\(0, 0, 0, 0\.78\) 0%, rgba\(0, 0, 0, 0\.28\) 50%, rgba\(0, 0, 0, 0\.12\) 100%/);
    expect(base).toMatch(/\.meta-short \{[^}]*font-size: 12px[^}]*color: #3D3D3D/);
    expect(base).toMatch(/\.lead-short \{[^}]*font-size: 13px/);
    // Все шрифты компактного блока не меньше 12 px.
    const dense = css.split('@media (max-width: 899px)')[1] ?? '';
    const sizes = [...dense.matchAll(/font-size:\s*(\d+)px/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(10);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  });

  it('шапка: полный lead остаётся в HTML, короткая строка для телефона, время и кнопка на месте', () => {
    const { container } = render(<FlightBoardView board={OK_BOARD()} />);
    expect(container.querySelector('.lead[data-lead-answer]')?.textContent).toMatch(/Онлайн-табло вылета и прилёта аэропорта Елизово.*Причину задержки табло не называет\./);
    expect(container.querySelector('.lead-short')?.textContent).toBe('Табло вылета и прилёта Елизово, время камчатское.');
    expect(container.querySelector('.meta-short')?.textContent).toMatch(/^Снято .*\(Камчатка\)\. Снимок до 3 минут\.$/);
    expect(container.querySelector('.meta-short time')?.getAttribute('datetime')).toBe(container.querySelector('.snap .meta time')?.getAttribute('datetime'));
    expect(container.querySelector('.hero-photo .onphoto .btn')?.getAttribute('href')).toBe('/flights');
    expect(container.querySelector('[data-pin-hint]')?.textContent).toBe('☆ Закрепите свой рейс — он будет сверху');
  });

  it('«ещё N задержаны» — своё число у вылета и у прилёта, по направлению', () => {
    const flight = (n: number, direction: BoardFlight['direction']): BoardFlight => ({
      direction,
      flight: `PTK-${n}`,
      airline: 'Камчатское авиационное предприятие',
      city: direction === 'dep' ? 'Палана' : 'Хабаровск',
      cityCode: null,
      status: 'Задержан',
      statusKind: 'delayed',
      scheduledAt: '2026-10-29T00:00:00.000Z',
      expectedAt: '2026-10-29T01:00:00.000Z',
      lateMinutes: 60,
      note: null,
    });
    const board: PkcBoard = {
      fetchedAt: new Date().toISOString(),
      departures: { kind: 'ok', flights: [1, 2, 3].map((n) => flight(n, 'dep')) },
      arrivals: { kind: 'ok', flights: [4, 5, 6, 7].map((n) => flight(n, 'arr')) },
    };
    const { container } = render(<FlightBoardView board={board} />);
    const dep = container.querySelector('#p-departures .more-delayed')!;
    const arr = container.querySelector('#p-arrivals .more-delayed')!;
    expect(dep.textContent).toMatch(/ещё 3 задержаны/);
    expect(arr.textContent).toMatch(/ещё 4 задержаны/);
    expect(dep.textContent).not.toMatch(/ещё 4/);
    expect(arr.textContent).not.toMatch(/ещё 3/);
    expect(container.querySelector('#p-delays .more-delayed')).toBeNull();
  });
});

describe('дедуп задержек и код-шеринга, пустой текст только при пустом списке', () => {
  const flight = (o: Partial<BoardFlight> & Pick<BoardFlight, 'flight' | 'direction' | 'city' | 'scheduledAt'>): BoardFlight => ({
    airline: o.airline ?? 'Тайга',
    cityCode: null,
    status: o.status ?? 'Ожидается',
    statusKind: o.statusKind ?? 'other',
    expectedAt: o.expectedAt ?? o.scheduledAt,
    lateMinutes: o.lateMinutes ?? null,
    note: o.note ?? null,
    ...o,
  });

  it('задержанные — только во вкладке «Задержки», даже если один номер на две даты', () => {
    const a = flight({
      direction: 'dep', flight: 'PTK-251', city: 'Палана', airline: 'Камчатское авиационное предприятие',
      status: 'Задержан', statusKind: 'delayed',
      scheduledAt: '2026-11-30T23:15:00.000Z',
      expectedAt: '2026-12-04T22:00:00.000Z',
      lateMinutes: 3 * 24 * 60 + 22 * 60 - 15,
    });
    const b = flight({
      direction: 'dep', flight: 'PTK-251', city: 'Палана', airline: 'Камчатское авиационное предприятие',
      status: 'Задержан', statusKind: 'delayed',
      scheduledAt: '2026-12-03T23:15:00.000Z',
      expectedAt: '2026-12-04T22:00:00.000Z',
      lateMinutes: 22 * 60 + 45,
    });
    const regular = flight({
      direction: 'dep', flight: 'SU-1731', city: 'Москва', airline: 'Аэрофлот',
      scheduledAt: '2026-12-04T01:25:00.000Z',
    });
    const board: PkcBoard = {
      fetchedAt: '2026-12-04T17:40:00.000Z',
      departures: { kind: 'ok', flights: [a, b, regular] },
      arrivals: { kind: 'ok', flights: [] },
    };
    const { container } = render(<FlightBoardView board={board} />);
    const inDelays = [...container.querySelectorAll('#p-delays [data-flight="PTK-251"]')];
    expect(inDelays).toHaveLength(2);
    expect(container.querySelectorAll('#p-departures [data-flight="PTK-251"]')).toHaveLength(0);
    expect(container.querySelectorAll('#p-arrivals [data-flight="PTK-251"]')).toHaveLength(0);
    expect(container.querySelectorAll('#p-departures [data-flight="SU-1731"]')).toHaveLength(1);
  });

  it('код-шеринг: одна строка на рейс, а не «TGA-2653 / HZ-2653» и отдельно HZ-2653', () => {
    const tga = flight({
      direction: 'dep', flight: 'TGA-2653', city: 'Северо-Курильск', airline: 'Тайга',
      scheduledAt: '2026-12-04T22:20:00.000Z',
      note: 'Совмещен c HZ-2653',
    });
    const hz = flight({
      direction: 'dep', flight: 'HZ-2653', city: 'Северо-Курильск', airline: 'Аврора',
      scheduledAt: '2026-12-04T22:20:00.000Z',
    });
    expect(dedupeCodeshareFlights([tga, hz]).map((f) => f.flight)).toEqual(['TGA-2653']);
    expect(flightNumbersLabel(tga)).toBe('TGA-2653 / HZ-2653');
    const board: PkcBoard = {
      fetchedAt: '2026-12-04T17:40:00.000Z',
      departures: { kind: 'ok', flights: [tga, hz] },
      arrivals: { kind: 'ok', flights: [] },
    };
    const { container } = render(<FlightBoardView board={board} />);
    const depRows = container.querySelectorAll('#p-departures tr[data-flight]');
    expect(depRows).toHaveLength(1);
    expect(depRows[0].getAttribute('data-flight')).toBe('TGA-2653');
    expect(depRows[0].textContent).toContain('TGA-2653 / HZ-2653');
    expect(container.querySelectorAll('#p-departures [data-flight="HZ-2653"]')).toHaveLength(0);
  });

  it('при непустом списке в разметке нет «Здесь ничего не нашлось»', () => {
    const { container } = render(<FlightBoardView board={OK_BOARD()} />);
    expect(container.textContent).not.toMatch(/Здесь ничего не нашлось/);
    expect(container.querySelectorAll('#p-delays tr[data-flight]').length).toBeGreaterThan(0);
    expect(container.querySelector('#p-delays [data-search-empty]')).toBeTruthy();
    expect(container.querySelector('#p-delays [data-search-empty]')!.textContent).toBe('');
  });

  it('пустое табло по-прежнему говорит, что рейсов нет, а не «ничего не нашлось»', () => {
    const calm: PkcBoard = {
      fetchedAt: '2026-12-04T17:40:00.000Z',
      departures: { kind: 'ok', flights: [] },
      arrivals: { kind: 'ok', flights: [] },
    };
    const { container } = render(<FlightBoardView board={calm} />);
    expect(container.textContent).toContain('На прочитанном табло задержек и отмен нет.');
    expect(container.textContent).toContain('На табло сейчас нет рейсов.');
    expect(container.textContent).not.toMatch(/Здесь ничего не нашлось/);
  });

  it('под табло одна ссылка на трансферы', () => {
    const { container } = render(<FlightBoardView board={OK_BOARD()} />);
    const link = screen.getByRole('link', { name: 'Трансфер из аэропорта →' });
    expect(link.getAttribute('href')).toBe('/transfers');
    expect(container.querySelectorAll('a[href="/transfers"]')).toHaveLength(1);
    const board = container.querySelector('.board');
    const next = container.querySelector('.next-step');
    expect(board).toBeTruthy();
    expect(next).toBeTruthy();
    expect(board!.compareDocumentPosition(next!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent).not.toMatch(/ближайшие рейсы/);
  });
});

describe('время в строке рейса: ожидаемое — главное (05.12, «да» владельца)', () => {
  const rowOf = (container: HTMLElement, flight: string) => container.querySelector(`tr[data-flight="${flight}"]`)!;

  it('задержка со сменой даты: ожидаемое время крупно, расписание рядом зачёркнуто', () => {
    const { container } = render(<FlightBoardView board={OK_BOARD()} />);
    const r = rowOf(container, 'PTK-107');
    const cell = r.querySelector('td.c-time')!;
    expect(cell.classList.contains('shifted')).toBe(true);
    expect(cell.querySelector('b.tm.exp')!.textContent).toBe('12:55');
    expect(cell.querySelector('.exp-d')!.textContent).toBe('29.10');
    expect(cell.querySelector('.was s')!.textContent).toBe('11:30');
    expect(cell.querySelector('.was')!.textContent).toContain('28.10');
    // Крупное время не зачёркнуто, зачёркнуто ровно одно — расписание.
    expect(cell.querySelectorAll('s').length).toBe(1);
    expect(cell.querySelector('b.tm s')).toBeNull();
    // Плашка и «позже на …» на месте.
    expect(r.querySelector('.bd.late')!.textContent).toBe('Задержан');
    expect(r.querySelector('.sub.amber')!.textContent).toBe('позже на 1 дн 1 ч');
    // Для чтения с экрана подписано, что есть что.
    expect(cell.textContent).toMatch(/ожидается\s+12:55/);
    expect(cell.textContent).toMatch(/по расписанию\s+11:30/);
  });

  it('рейс вовремя: одно время, без зачёркивания и без второго числа', () => {
    const { container } = render(<FlightBoardView board={OK_BOARD()} />);
    const cell = rowOf(container, 'SU-1731').querySelector('td.c-time')!;
    expect(cell.classList.contains('shifted')).toBe(false);
    expect(cell.querySelector('s')).toBeNull();
    expect(cell.querySelector('.was')).toBeNull();
    expect(cell.querySelector('b.tm')!.textContent).toBe('13:25');
    expect(cell.querySelector('.d')!.textContent).toBe('29.10');
  });

  it('отмена: серая плашка со словом, расписание зачёркнуто, нового времени нет', () => {
    const cancelled: BoardFlight = {
      direction: 'dep', flight: 'PTK-173', airline: null, city: 'Соболево', cityCode: null,
      status: 'Отменен', statusKind: 'cancelled',
      scheduledAt: '2026-10-28T22:00:00.000Z', expectedAt: '2026-10-29T03:00:00.000Z', lateMinutes: 300, note: null,
    };
    const board: PkcBoard = { departures: { kind: 'ok', flights: [cancelled] }, arrivals: { kind: 'ok', flights: [] }, fetchedAt: NOW.toISOString() };
    const { container } = render(<FlightBoardView board={board} />);
    const r = rowOf(container, 'PTK-173');
    const cell = r.querySelector('td.c-time')!;
    expect(cell.classList.contains('shifted')).toBe(false);
    expect(cell.querySelector('b.tm s')!.textContent).toBe('10:00');
    expect(cell.querySelector('.exp')).toBeNull();
    expect(r.querySelector('.bd.can')!.textContent).toBe('Отменен');
    expect(r.querySelector('.sub.amber')).toBeNull();
  });
});
