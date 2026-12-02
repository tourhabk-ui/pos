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
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/components/shared/EmergencyAction', () => ({
  EmergencyAction: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
}));

import BriefingClient from '@/app/briefing/[token]/_BriefingClient';
import {
  briefingExpiry, briefingInstant, formatBriefingMoment, overdueGuidance, returnInputToIso,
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

  it('время с поясом читается как записано', () => {
    expect(briefingInstant('2026-09-14T06:00:00.000Z')).toBe(RETURN_UTC);
    expect(briefingInstant('2026-09-14T09:00:00+03:00')).toBe(RETURN_UTC);
  });

  it('пусто и не время — null, а не «сейчас»', () => {
    for (const bad of [null, undefined, '', 'вчера', '2026-09-14T25:00', 'Срочно позвоните']) {
      expect(briefingInstant(bad), String(bad)).toBeNull();
    }
  });

  it('ввод экрана подготовки уходит на сервер моментом по Камчатке, а не по поясу устройства', () => {
    zone('Europe/Moscow');
    expect(returnInputToIso('2026-09-14T18:00')).toBe('2026-09-14T06:00:00.000Z');
    zone('Asia/Kamchatka');
    expect(returnInputToIso('2026-09-14T18:00')).toBe('2026-09-14T06:00:00.000Z');
    expect(returnInputToIso('')).toBeNull();
    expect(returnInputToIso('   ')).toBeNull();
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

  it('срок ссылки считается от того же момента: двое суток после возврата по Камчатке', () => {
    zone('Europe/Moscow');
    const now = RETURN_UTC - 24 * HOUR;
    expect(briefingExpiry('2026-09-14T18:00', now).getTime()).toBe(RETURN_UTC + 48 * HOUR);
    expect(briefingExpiry('2026-09-14T06:00:00.000Z', now).getTime()).toBe(RETURN_UTC + 48 * HOUR);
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
  });

  it('ссылка старой формы (время без пояса): то же число и та же подсказка — время читается как камчатское', async () => {
    zone('Europe/Moscow');
    vi.setSystemTime(new Date(RETURN_UTC + 5 * 60_000));
    serve({ ...SNAPSHOT, returnBy: '2026-09-14T18:00' });
    const text = await open();
    expect(text).toMatch(/Ждать обратно\s*14 сентября в 18:00/);
    expect(text).toContain('Время возврата прошло');
  });

  it('дата выхода — календарный день: по поясу устройства она не сдвигается', async () => {
    zone('America/Los_Angeles');
    serve();
    expect(await open()).toContain('выход 14 сентября');
  });

  it('времени возврата нет — страница так и говорит и числа не выдумывает', async () => {
    zone('Europe/Moscow');
    serve({ ...SNAPSHOT, returnBy: null });
    const text = await open();
    expect(text).toContain('Время возврата не указано — уточните у участника');
    expect(text).not.toContain('вашего устройства');
    expect(text).not.toContain('Время возврата прошло');
  });
});
