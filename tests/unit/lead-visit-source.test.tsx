/**
 * Источник визита у заявки сайта (#4237, слово владельца 10.12 «да 1").
 *
 * Карточка лида и уведомление умели показать метки источника, но клала их
 * одна форма, запоминались они только на странице маршрута, а адрес
 * источника хранился целиком — с параметрами чужой страницы. Теперь браузер
 * запоминает на время визита домен источника и метки ссылки
 * (lib/leads/visit-source), формы кладут их в заявку, сервер чистит заново.
 * Путь страницы не хранится: в нём бывает ключ доступа (ревью безопасности
 * #4260 — `/trip/<uuid>`, `/team/join/<ключ>`).
 *
 * Судится:
 *  - правила чистки — вызовом на граничных данных;
 *  - трекер — рендером в браузере: первый заход визита, свой сайт, виджет,
 *    прежняя бессрочная запись;
 *  - формы — рендером: тело запроса к двери заявок;
 *  - дверь POST /api/leads — вызовом: что ушло в запись;
 *  - строка «Откуда» — вызовом: человек с сайта получает «пришёл с …»,
 *    заявка агента и заявка без записанного источника — нет.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  create: vi.fn(),
  query: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/leads/create', () => ({ createLeadDetailed: h.create }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.query } }));
vi.mock('@/lib/notifications/telegram', () => ({ telegramService: { sendMessage: vi.fn(async () => null) } }));
vi.mock('@/lib/notifications/lead-notify', () => ({
  notifyOperatorNewLead: vi.fn(async () => undefined),
  notifyPartnerNewLeadPersonally: vi.fn(async () => null),
}));
vi.mock('@/lib/leads/delivery-outcome', () => ({ recordPartnerDelivery: vi.fn(async () => undefined) }));
vi.mock('@/lib/services/operators/lead-processor.service', () => ({
  leadProcessor: { process: vi.fn(async () => { throw new Error('в тесте разбора нет'); }) },
}));
vi.mock('@/lib/mcp/handoff', () => ({ attachMcpAttribution: async () => null, MCP_ATTRIBUTION: { cookieName: 'vedar_mcp' } }));
vi.mock('@/lib/mcp/request-status', () => ({
  LEAD_FORM_KEY_NAME: 'lead_form',
  issueRequestKey: vi.fn(async () => null),
  requestPageLinks: () => ({}),
}));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: vi.fn(async () => ({ delivered: true })) }));
vi.mock('@/components/shared/PageShell', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { cleanVisitSource, visitSourceWords, withCleanVisitSource, UTM_MAX } from '@/lib/leads/visit-source';
import { getSourceData, VisitSourceTracker } from '@/hooks/useSourceTracker';
import { leadOrigin } from '@/lib/leads/origin';
import { markAiLinks } from '@/lib/leads/ai-link-mark';
import { POST } from '@/app/api/leads/route';
import RequestClient from '@/app/request/_RequestClient';
import ContactClient from '@/app/contact/_ContactClient';
import LeadModal from '@/components/routes/LeadModal';
// Заявка — только после входа (слово владельца 14.12): в этих проверках турист вошёл по почте.
vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));


const VISIT_KEY = 'th_visit';

function setReferrer(value: string) {
  Object.defineProperty(document, 'referrer', { value, configurable: true });
}
function openPage(path: string) {
  window.history.replaceState({}, '', path);
}
function storeVisit(v: Record<string, unknown>) {
  window.sessionStorage.setItem(VISIT_KEY, JSON.stringify(v));
}

beforeEach(() => {
  h.create.mockReset().mockResolvedValue({ id: 'lead-1', created: true });
  h.query.mockReset().mockResolvedValue({ rows: [] });
  delete process.env.TELEGRAM_LEADS_CHAT_ID;
  window.sessionStorage.clear();
  window.localStorage.clear();
  setReferrer('');
  openPage('/');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('правила чистки', () => {
  it('из адреса источника — только хост, без www., пути и параметров', () => {
    expect(cleanVisitSource({ referrer: 'https://www.Dzen.ru/a/b?phone=89141234567&q=вулкан#x' }))
      .toEqual({ referrer_host: 'dzen.ru' });
  });

  it('свой сайт, не http(s) и не адрес — источника нет', () => {
    expect(cleanVisitSource({ referrer: 'https://vedarai.ru/tours/27' })).toBeNull();
    expect(cleanVisitSource({ referrer_host: 'm.vedarai.ru' })).toBeNull();
    // Прежние имена сайта приводят людей перенаправлением — не канал (Bugbot, #4260).
    expect(cleanVisitSource({ referrer: 'https://tourhab.ru/tours/27' })).toBeNull();
    expect(cleanVisitSource({ referrer: 'https://www.tourhabk.ru/' })).toBeNull();
    // Похожее имя — чужой сайт, а не свой.
    expect(cleanVisitSource({ referrer: 'https://notvedarai.ru/' })).toEqual({ referrer_host: 'notvedarai.ru' });
    expect(cleanVisitSource({ referrer: 'javascript:alert(1)' })).toBeNull();
    expect(cleanVisitSource({ referrer: 'не адрес' })).toBeNull();
    expect(cleanVisitSource({ referrer_host: 'dzen.ru/путь' })).toBeNull();
    expect(cleanVisitSource({ referrer_host: 42 })).toBeNull();
  });

  it('метка ссылки: без управляющих символов и не длиннее предела', () => {
    const v = cleanVisitSource({ utm_source: ' dzen\n\tstat ', utm_campaign: 'x'.repeat(500), utm_medium: '   ' });
    expect(v).toEqual({ utm_source: 'dzen stat', utm_campaign: 'x'.repeat(UTM_MAX) });
    expect(cleanVisitSource({ utm_campaign: 'Камчатка_2026 зима-весна.v2+' })).toEqual({ utm_campaign: 'Камчатка_2026 зима-весна.v2+' });
  });

  it('метка с адресом, ссылкой или телефоном не пишется целиком, а не по частям', () => {
    expect(cleanVisitSource({ utm_campaign: 'anna@mail.ru' })).toBeNull();
    expect(cleanVisitSource({ utm_source: 'https://evil.example/x?y=1' })).toBeNull();
    expect(cleanVisitSource({ utm_medium: 'call 8-914-123-45-67' })).toBeNull();
    expect(cleanVisitSource({ utm_campaign: 'winter 2026 12' })).toEqual({ utm_campaign: 'winter 2026 12' });
  });

  it('путь страницы не хранится: в нём бывает ключ доступа (ревью безопасности #4260)', () => {
    expect(cleanVisitSource({ landing_page: '/trip/0b1c2d3e-1111-4111-8111-123456789abc' })).toBeNull();
    expect(withCleanVisitSource({ source: 'website', landing_page: '/team/join/abcdefghijklmnop', utm_source: 'vk' }))
      .toEqual({ source: 'website', utm_source: 'vk' });
  });

  it('в source_data прежние ключи источника убраны, прочие ключи формы целы', () => {
    expect(withCleanVisitSource({
      source: 'website', interests: ['вулканы'], referrer: 'https://ya.ru/search?text=x', timestamp: '2026-12-01',
      utm_source: 'yandex', junk_key: 'остаётся как было',
    })).toEqual({ source: 'website', interests: ['вулканы'], junk_key: 'остаётся как было', referrer_host: 'ya.ru', utm_source: 'yandex' });
  });

  it('словами: «пришёл с …», метка ссылки; не записано — null', () => {
    expect(visitSourceWords({ referrer_host: 'dzen.ru', utm_source: 'dzen', utm_campaign: 'kurils' }))
      .toBe('пришёл с dzen.ru, метка ссылки «dzen / kurils»');
    expect(visitSourceWords({ source: 'website' })).toBeNull();
    expect(visitSourceWords({ landing_page: '/tours' })).toBeNull();
  });
});

describe('трекер визита в браузере', () => {
  it('первый заход визита: домен источника и метки ссылки, путь страницы — нет', () => {
    setReferrer('https://dzen.ru/a/kamchatka?share=1');
    openPage('/trip/0b1c2d3e-1111-4111-8111-123456789abc?utm_source=dzen&utm_medium=article&utm_campaign=kurils');
    render(<VisitSourceTracker />);
    expect(getSourceData()).toEqual({ referrer_host: 'dzen.ru', utm_source: 'dzen', utm_medium: 'article', utm_campaign: 'kurils' });
    expect(window.sessionStorage.getItem(VISIT_KEY)).not.toMatch(/trip|0b1c2d3e/);
  });

  it('переход позже в том же визите первый заход не перезаписывает — даже если первый был без источника', () => {
    openPage('/');
    render(<VisitSourceTracker />);
    cleanup();
    setReferrer('https://vk.com/wall1');
    openPage('/catalog?utm_source=vk');
    render(<VisitSourceTracker />);
    expect(window.sessionStorage.getItem(VISIT_KEY)).toBe('{}');
    expect(getSourceData()).toBeNull();
  });

  it('переход внутри Ведара источником не считается', () => {
    setReferrer('https://vedarai.ru/catalog');
    openPage('/tours/27');
    render(<VisitSourceTracker />);
    expect(getSourceData()).toBeNull();
  });

  it('виджет на сайте партнёра — не визит на Ведар: ничего не пишется', () => {
    setReferrer('https://fishingkam.ru/');
    openPage('/widget/lead-form/mestechko');
    render(<VisitSourceTracker />);
    expect(window.sessionStorage.getItem(VISIT_KEY)).toBeNull();
  });

  it('прежняя бессрочная запись с полным адресом стирается', () => {
    window.localStorage.setItem('th_source', JSON.stringify({ referrer: 'https://ya.ru/search?text=телефон' }));
    render(<VisitSourceTracker />);
    expect(window.localStorage.getItem('th_source')).toBeNull();
  });

  it('в хранилище подложено лишнее — форма получает только прошедшее правила', () => {
    storeVisit({ referrer: 'https://ya.ru/search?text=89141234567', timestamp: 'x', phone: '+79140000000' });
    expect(getSourceData()).toEqual({ referrer_host: 'ya.ru' });
  });
});

/** Тело последнего запроса формы к двери заявок. */
function captureLeadPosts() {
  const bodies: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).startsWith('/api/leads') && init?.method === 'POST') bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return new Response(JSON.stringify({ success: true, id: 'lead-1' }), { status: 201, headers: { 'content-type': 'application/json' } });
  }));
  return bodies;
}
const tick = (id: string) => fireEvent.click(document.getElementById(id) as HTMLInputElement);
const type = (el: Element | null, value: string) => fireEvent.change(el as HTMLInputElement, { target: { value } });
const VISIT = { referrer_host: 'dzen.ru', utm_source: 'dzen' };

describe('формы кладут источник визита в заявку', () => {
  it('«Подобрать тур» (/request)', async () => {
    storeVisit(VISIT);
    const bodies = captureLeadPosts();
    const { container } = render(<RequestClient />);
    type(container.querySelectorAll('input[type="text"], input[type="tel"]')[0] ?? null, 'Тест Тестов');
    type(container.querySelector('input[type="tel"]'), '+79990000000');
    tick('pd-consent-request');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]!.source_data).toEqual({ source: 'request_page', ...VISIT });
  });

  it('«Связаться» (/contact)', async () => {
    storeVisit(VISIT);
    const bodies = captureLeadPosts();
    const { container } = render(<ContactClient />);
    type(container.querySelector('input[autocomplete="name"], input[name="name"], input[type="text"]'), 'Тест Тестов');
    type(container.querySelector('input[type="tel"]'), '+79990000000');
    tick('pd-consent-contact');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]!.source_data).toMatchObject({ source: 'website', ...VISIT });
  });

  it('окно заявки на маршруте', async () => {
    storeVisit(VISIT);
    const bodies = captureLeadPosts();
    const { container } = render(<LeadModal open onClose={() => undefined} routeId="11111111-1111-4111-8111-111111111111" routeTitle="Вулкан Горелый" />);
    type(container.querySelector('input[type="text"]'), 'Тест Тестов');
    type(container.querySelector('input[type="tel"]'), '+79990000000');
    tick('pd-consent-lead-modal');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]!.source_data).toEqual(VISIT);
  });

  it('визит без записанного источника — форма ключей источника не выдумывает', async () => {
    const bodies = captureLeadPosts();
    const { container } = render(<RequestClient />);
    type(container.querySelectorAll('input[type="text"], input[type="tel"]')[0] ?? null, 'Тест Тестов');
    type(container.querySelector('input[type="tel"]'), '+79990000000');
    tick('pd-consent-request');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]!.source_data).toEqual({ source: 'request_page' });
  });
});

let ipSeq = 0;
function post(body: Record<string, unknown>) {
  ipSeq += 1; // у двери лимит 5 заявок в минуту с адреса — каждому вызову свой
  return POST(new NextRequest('https://vedarai.ru/api/leads', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${ipSeq}`, 'x-real-ip': `198.51.100.${ipSeq}` },
    body: JSON.stringify(body),
  }));
}

describe('дверь POST /api/leads: в запись идёт только прошедшее правила', () => {
  it('полный адрес источника от прежней формы — хост; лишние поля источника — нет', async () => {
    const res = await post({
      name: 'Тест Тестов', phone: '+79990000000', pd_consent: true,
      source_data: {
        source: 'website',
        referrer: 'https://www.dzen.ru/a?phone=89141234567',
        timestamp: '2026-12-01T00:00:00Z',
        utm_source: 'dzen\u0000' + 'y'.repeat(300),
        landing_page: '/team/join/abcdefghijklmnop',
      },
    });
    expect(res.status).toBe(201);
    const sd = (h.create.mock.calls.at(-1)?.[0] as { source_data: Record<string, unknown> }).source_data;
    expect(sd).toEqual({ source: 'website', referrer_host: 'dzen.ru', utm_source: ('dzen ' + 'y'.repeat(300)).slice(0, UTM_MAX) });
    expect(JSON.stringify(sd)).not.toMatch(/89141234567|team|join|timestamp|landing/);
  });

  it('дверь передаёт заголовки браузера для суточного хэша визита (#4237)', async () => {
    await POST(new NextRequest('https://vedarai.ru/api/leads', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.250', 'x-real-ip': '198.51.100.250', 'user-agent': 'Mozilla/5.0 (Test)' },
      body: JSON.stringify({ name: 'Тест Тестов', phone: '+79990000000', pd_consent: true }),
    }));
    const params = h.create.mock.calls.at(-1)?.[0] as { visitor?: { ip: string; userAgent: string } };
    expect(params.visitor).toMatchObject({ ip: '198.51.100.250', userAgent: 'Mozilla/5.0 (Test)' });
  });
});

describe('строка «Откуда» называет источник визита', () => {
  it('человек с формы сайта — «пришёл с …» рядом с формой', () => {
    const o = leadOrigin({ source_data: { source: 'request_page', referrer_host: 'dzen.ru', utm_source: 'dzen' } });
    expect(o.actor).toBe('human');
    expect(o.label).toContain('сайт, страница заявки, пришёл с dzen.ru, метка ссылки «dzen»');
  });

  it('форма без своего источника — по странице, и тоже с источником визита', () => {
    const o = leadOrigin({ source_url: 'https://vedarai.ru/routes/11111111-1111-4111-8111-111111111111', source_data: { referrer_host: 'ya.ru' } });
    expect(o.label).toMatch(/пришёл с ya\.ru$/);
  });

  it('источник визита не записан — ничего не добавлено, «прямого захода» нет', () => {
    const o = leadOrigin({ source_data: { source: 'request_page' } });
    expect(o.label).not.toMatch(/пришёл|прям/);
  });

  it('заявка ИИ-агента источник визита не получает, даже если ключ подложен', () => {
    const o = leadOrigin({ source_data: { entry: 'mcp', referrer_host: 'dzen.ru' } });
    expect(o.actor).toBe('agent');
    expect(o.label).not.toContain('dzen.ru');
  });
});

// #4237, третья часть (слово владельца 11.12 «4237»): ссылка из ответа
// Кузьмича в мессенджере несёт метку канала (lib/leads/ai-link-mark).
// Встроенный браузер Telegram и MAX адрес чата не передаёт, и без метки
// заявка по такой ссылке была «сайт, источник визита не записан».
describe('ссылка из ответа Кузьмича: заявка по ней подписана «от Кузьмича»', () => {
  it('Telegram: ссылка из ответа → первый заход визита → форма → дверь → строка «Откуда»', async () => {
    const answer = markAiLinks('Про перевал: https://vedarai.ru/places/avacha-pass. Заявка — на сайте.', 'telegram');
    const link = new URL(/https:\/\/[^\s]+?(?=\.\s)/.exec(answer)![0]);
    setReferrer('');
    openPage(link.pathname + link.search);
    render(<VisitSourceTracker />);
    cleanup();
    openPage('/request');
    const bodies = captureLeadPosts();
    const { container } = render(<RequestClient />);
    type(container.querySelectorAll('input[type="text"], input[type="tel"]')[0] ?? null, 'Тест Тестов');
    type(container.querySelector('input[type="tel"]'), '+79990000000');
    tick('pd-consent-request');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(bodies).toHaveLength(1));
    vi.unstubAllGlobals();
    expect((await post(bodies[0]!)).status).toBe(201);
    const sd = (h.create.mock.calls.at(-1)?.[0] as { source_data: Record<string, unknown> }).source_data;
    expect(sd).toEqual({ source: 'request_page', utm_source: 'kuzmich-telegram' });
    const o = leadOrigin({ source_data: sd });
    expect(o.actor).toBe('human');
    expect(o.label).toContain('сайт, страница заявки, по ссылке от Кузьмича в Telegram (по метке ссылки)');
  });

  // Bugbot #4282: ссылку пишут в фразу («…?utm_source=kuzmich-telegram?»), и
  // браузер мессенджера может взять «?» в адрес. Метка не должна пропасть.
  it('знак фразы, попавший в адрес вместе с меткой, метку не губит', () => {
    openPage('/catalog/tours/x?utm_source=kuzmich-telegram?');
    render(<VisitSourceTracker />);
    expect(getSourceData()).toEqual({ utm_source: 'kuzmich-telegram' });
    expect(cleanVisitSource({ utm_source: 'kuzmich-max!', utm_campaign: 'spring...' })).toEqual({ utm_source: 'kuzmich-max', utm_campaign: 'spring' });
    expect(cleanVisitSource({ utm_source: '?!' })).toBeNull();
  });

  // Bugbot #4282, второй круг: «_…_» и «~…~» вокруг ссылки — знаки после метки
  // допустимы в адресе, и Telegram оставляет их в ссылке.
  it('выделение «_…_» и «~…~» вокруг ссылки метку не губит', () => {
    for (const [answer, path] of [
      ['Смотри _https://vedarai.ru/places/1_ сегодня', '/places/1?utm_source=kuzmich-telegram_'],
      ['Смотри ~https://vedarai.ru/places/1~ сегодня', '/places/1?utm_source=kuzmich-telegram~'],
    ] as const) {
      expect(markAiLinks(answer, 'telegram')).toContain(`https://vedarai.ru${path}`);
      cleanup();
      window.sessionStorage.clear();
      openPage(path);
      render(<VisitSourceTracker />);
      expect(getSourceData(), path).toEqual({ utm_source: 'kuzmich-telegram' });
    }
  });

  it('словами: своя метка канала, рядом — хост и прочие метки; чужая метка — как прежде', () => {
    expect(visitSourceWords({ utm_source: 'kuzmich-max' })).toBe('по ссылке от Кузьмича в MAX (по метке ссылки)');
    expect(visitSourceWords({ referrer_host: 'ya.ru', utm_source: 'kuzmich-a2a', utm_campaign: 'winter' }))
      .toBe('пришёл с ya.ru, по ссылке от Кузьмича через ИИ-агента по A2A (по метке ссылки), метка ссылки «winter»');
    expect(visitSourceWords({ utm_source: 'kuzmich' })).toBe('метка ссылки «kuzmich»');
    // Имя метки — не ключ словаря объекта: «constructor» и прочие — чужая метка.
    expect(visitSourceWords({ utm_source: 'constructor' })).toBe('метка ссылки «constructor»');
  });

  it('метка — признак ссылки, а не вход: заявка ИИ-агента с подложенной меткой остаётся заявкой агента', () => {
    const o = leadOrigin({ source_data: { entry: 'mcp', utm_source: 'kuzmich-telegram' } });
    expect(o.actor).toBe('agent');
    expect(o.label).not.toContain('Кузьмича в Telegram');
  });
});
