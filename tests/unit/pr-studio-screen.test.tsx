// @vitest-environment jsdom
/**
 * /hub/admin/pr-studio рендером: очередь не даёт одобрить материал с
 * блокирующим нарушением, но кнопка остаётся в обходе и названа причина;
 * живой линтер судит текст в браузере без сервера; помощник ничего не меняет
 * сам; реестр не выдаёт «не прочитано» за ноль; пункт меню стоит в «Контенте».
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PrStudioClient from '@/app/hub/admin/pr-studio/_PrStudioClient';
import { lintPrMaterial } from '@/lib/pr-studio/linter';
import { materialText } from '@/lib/pr-studio/material-text';
import type { PrMaterial } from '@/lib/pr-studio/materials';
import type { Registry } from '@/lib/pr-studio/registry';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/hub/admin/pr-studio', useSearchParams: () => new URLSearchParams() }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const NOW = new Date('2026-12-27T01:00:00Z');
const DISCLAIMER = 'Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр.';
const UTM = '?utm_source=dzen&utm_medium=article&utm_campaign=zima';

function material(id: number, title: string, body: string): PrMaterial {
  return {
    id, slug: `m-${id}`, title, lead: '', bodyText: body, platform: 'dzen', status: 'pending_approval', isPartnerMaterial: false,
    linkedTourIds: [], linkedPlaceIds: [], approvedBy: null, approvedAt: null, updatedAt: NOW.toISOString(),
    lint: lintPrMaterial({ text: materialText({ title, lead: '', body_text: body }), platform: 'dzen', now: NOW }),
  };
}
const CLEAN = material(1, 'Чистый материал', `Обстановка: https://vedarai.ru/safety${UTM}\n\n${DISCLAIMER}`);
const BLOCKED = material(2, 'Материал с нарушением', 'Обстановка: https://vedarai.ru/safety');

const REGISTRY: Registry = {
  utmRead: true, utmWindowDays: 90,
  aiCitation: { ok: true, data: { measuredOn: '2026-12-20', answersTotal: 120, citedLink: 7, citedDomain: 11, engines: ['alisa'] } },
  rows: { ok: true, data: [
    { id: 1, title: 'Публикация с метками', platform: 'dzen', status: 'published', publishedOn: '2026-12-18', url: 'https://dzen.ru/a/1', canonicalUrl: null, utmSource: 'dzen', utmMedium: 'article', utmCampaign: 'zima', notes: null, utmVisits: 0, utmShared: false },
    { id: 2, title: 'Публикация без меток', platform: 'vc', status: 'published', publishedOn: null, url: null, canonicalUrl: null, utmSource: null, utmMedium: null, utmCampaign: null, notes: null, utmVisits: null, utmShared: false },
  ] },
};

interface Call { path: string; method: string; body: unknown }

/** Подставной сервер: отвечает по пути, запоминает вызовы. */
function serve(routes: Record<string, (body: unknown) => { status?: number; json: unknown }>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('/api/admin/pr-studio/', '');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ path, method: init?.method ?? 'GET', body });
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    if (!key) throw new Error(`нет подставного ответа для ${path}`);
    const { status = 200, json } = routes[key](body);
    return { ok: status < 400, status, json: async () => json };
  }));
  return calls;
}
const queueOf = (materials: PrMaterial[]) => () => ({ json: { success: true, data: { materials, pending: materials.length, lintContext: { forbiddenTourSlugs: [] } } } });

describe('PR-студия: очередь одобрения', () => {
  it('материал с блокирующим нарушением не одобряется, кнопка в обходе и причина названа', async () => {
    const calls = serve({ 'materials?view=queue': queueOf([CLEAN, BLOCKED]) });
    render(<PrStudioClient initialTab="queue" />);
    const card = await screen.findByRole('article', { name: 'Материал с нарушением' });
    const approve = within(card).getByRole('button', { name: 'Одобрить' });

    expect(approve).not.toHaveProperty('disabled', true);
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    const why = document.getElementById(approve.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent).toContain('Одобрить нельзя');
    expect(within(card).getByText(/блок\./)).toBeTruthy();

    fireEvent.click(approve);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('чистый материал одобряется одним запросом, итог сказан в строке состояния', async () => {
    const calls = serve({ 'materials?view=queue': queueOf([CLEAN]), 'materials/1': () => ({ json: { success: true, data: CLEAN } }) });
    render(<PrStudioClient initialTab="queue" />);
    const card = await screen.findByRole('article', { name: 'Чистый материал' });
    expect(within(card).getByText('Чисто')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Очередь одобрения/ }).textContent).toContain('[1]');

    fireEvent.click(within(card).getByRole('button', { name: 'Одобрить' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Одобрено: «Чистый материал»'));
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([{ path: 'materials/1', method: 'PATCH', body: { action: 'approve' } }]);
  });

  it('отказ сервера при одобрении назван его словами, а не молчит', async () => {
    serve({
      'materials?view=queue': queueOf([CLEAN]),
      'materials/1': () => ({ status: 422, json: { success: false, error: 'Одобрить нельзя: блокирующих нарушений — 1' } }),
    });
    render(<PrStudioClient initialTab="queue" />);
    const card = await screen.findByRole('article', { name: 'Чистый материал' });
    fireEvent.click(within(card).getByRole('button', { name: 'Одобрить' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('блокирующих нарушений — 1'));
  });

  it('сбой чтения очереди — не «материалов нет»', async () => {
    serve({ 'materials?view=queue': () => ({ status: 500, json: { success: false, error: 'база не ответила' } }) });
    render(<PrStudioClient initialTab="queue" />);
    expect((await screen.findByRole('alert')).textContent).toContain('база не ответила');
    expect(screen.queryByText(/Материалов на одобрение нет/)).toBeNull();
  });
});

describe('PR-студия: новый черновик', () => {
  const drafts = () => ({ json: { success: true, data: { materials: [], pending: 0, lintContext: { forbiddenTourSlugs: ['zapretnyj-tur'] } } } });

  it('линтер судит текст в браузере на каждое изменение и сервер для этого не зовёт', async () => {
    const calls = serve({ 'materials?view=drafts': drafts });
    render(<PrStudioClient initialTab="draft" />);
    const panel = screen.getByRole('region', { name: 'Проверка правил публикации' });
    await waitFor(() => expect(calls).toHaveLength(1));

    fireEvent.change(screen.getByLabelText('Заголовок'), { target: { value: 'Зимняя рыбалка' } });
    fireEvent.change(screen.getByLabelText('Текст'), { target: { value: 'Обстановка: vedarai.ru/safety' } });
    expect(within(panel).getByText(/без https:\/\//)).toBeTruthy();
    expect(within(panel).getByText(/Блокирующие — \d/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Текст'), { target: { value: `Обстановка: https://vedarai.ru/safety${UTM}\n\n${DISCLAIMER}` } });
    expect(within(panel).getByText('Чисто')).toBeTruthy();
    expect(within(panel).getByText('Нарушений нет.')).toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it('запрещённый тур по названию страницы ловится списком, пришедшим с сервера', async () => {
    serve({ 'materials?view=drafts': drafts });
    render(<PrStudioClient initialTab="draft" />);
    const panel = screen.getByRole('region', { name: 'Проверка правил публикации' });
    const body = `Тур: https://vedarai.ru/catalog/tours/zapretnyj-tur${UTM}\n\n${DISCLAIMER}`;
    fireEvent.change(screen.getByLabelText('Текст'), { target: { value: body } });
    await waitFor(() => expect(within(panel).getByText(/Блокирующие — 1/)).toBeTruthy());
  });

  it('список запрещённых туров не прочитался — об этом сказано, а не «чисто» молча', async () => {
    serve({ 'materials?view=drafts': () => ({ status: 500, json: { success: false, error: 'сбой' } }) });
    render(<PrStudioClient initialTab="draft" />);
    expect(await screen.findByText(/Список запрещённых туров не прочитался/)).toBeTruthy();
  });

  it('помощник зовётся только по кнопке, и его текст попадает в форму только по второй кнопке', async () => {
    const calls = serve({
      'materials?view=drafts': drafts,
      'platform-adapter': () => ({ json: { success: true, data: { text: 'Текст под площадку', prepared: '', lint: CLEAN.lint, style: [], disclaimerAdded: true } } }),
    });
    render(<PrStudioClient initialTab="draft" />);
    const field = screen.getByLabelText('Текст') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Исходный текст материала длиннее двадцати знаков.' } });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Под площадку' }));
    expect(await screen.findByText('Текст под площадку')).toBeTruthy();
    expect(calls.filter((c) => c.path === 'platform-adapter')).toHaveLength(1);
    expect(field.value).toBe('Исходный текст материала длиннее двадцати знаков.');
    expect(screen.getByText('Оговорку в конце дописал код.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Заменить текст этим вариантом' }));
    expect(field.value).toBe('Текст под площадку');
  });

  it('отказ помощника показан с причинами, текст не тронут', async () => {
    serve({
      'materials?view=drafts': drafts,
      'platform-adapter': () => ({ status: 422, json: { success: false, error: 'Ответ модели отклонён', reasons: ['в ответе цена, которой не было во входе: 9 999 ₽'] } }),
    });
    render(<PrStudioClient initialTab="draft" />);
    const field = screen.getByLabelText('Текст') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Исходный текст материала длиннее двадцати знаков.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Под площадку' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Ответ модели отклонён');
    expect(alert.textContent).toContain('9 999 ₽');
    expect(field.value).toBe('Исходный текст материала длиннее двадцати знаков.');
  });

  it('«В очередь одобрения» отправляет форму как есть и ведёт в очередь', async () => {
    const calls = serve({
      'materials?view=drafts': drafts,
      'materials?view=queue': queueOf([CLEAN]),
      materials: () => ({ status: 201, json: { success: true, data: CLEAN } }),
    });
    render(<PrStudioClient initialTab="draft" />);
    fireEvent.change(screen.getByLabelText('Заголовок'), { target: { value: 'Чистый материал' } });
    fireEvent.change(screen.getByLabelText('Текст'), { target: { value: 'Тело' } });
    fireEvent.click(screen.getByRole('button', { name: 'В очередь одобрения' }));

    expect(await screen.findByRole('article', { name: 'Чистый материал' })).toBeTruthy();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.path).toBe('materials');
    expect(post?.body).toMatchObject({ title: 'Чистый материал', body_text: 'Тело', target_platform: 'dzen', to_queue: true, is_partner_material: false });
  });
});

describe('PR-студия: реестр и UTM', () => {
  it('ноль переходов и «меток нет» — разные слова; «Цитирует ИИ» — прочерк с объяснением', async () => {
    serve({ registry: () => ({ json: { success: true, data: REGISTRY } }), 'materials?view=queue': queueOf([]) });
    render(<PrStudioClient initialTab="registry" />);
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows[1].textContent).toContain('Публикация с метками');
    expect(within(rows[1]).getAllByRole('cell')[4].textContent).toBe('0');
    expect(within(rows[2]).getAllByRole('cell')[4].textContent).toBe('меток нет');
    expect(within(rows[2]).getAllByRole('cell')[0].textContent).toBe('дата не записана');
    expect(within(rows[1]).getAllByRole('cell')[5].textContent).toContain('по отдельной публикации не измеряется');
    expect(screen.getByText(/ИИ сослался на сайт в 7 ответах из 120/)).toBeTruthy();
  });

  it('переходы не прочитались — «не прочитано», а не ноль; замер не прочитался — сбой назван', async () => {
    const broken: Registry = {
      ...REGISTRY, utmRead: false, aiCitation: { ok: false },
      rows: { ok: true, data: [{ ...(REGISTRY.rows.ok ? REGISTRY.rows.data[0] : ({} as never)), utmVisits: null }] },
    };
    serve({ registry: () => ({ json: { success: true, data: broken } }), 'materials?view=queue': queueOf([]) });
    render(<PrStudioClient initialTab="registry" />);
    const table = await screen.findByRole('table');
    expect(within(within(table).getAllByRole('row')[1]).getAllByRole('cell')[4].textContent).toBe('не прочитано');
    expect(screen.getByText(/Замер ИИ-поиска не прочитался/)).toBeTruthy();
  });

  it('сборщик ссылки ставит три метки площадки и не отдаёт ссылку без кампании', async () => {
    serve({ registry: () => ({ json: { success: true, data: REGISTRY } }), 'materials?view=queue': queueOf([]) });
    render(<PrStudioClient initialTab="registry" />);
    const box = await screen.findByRole('region', { name: 'Ссылка с UTM' });
    const copy = within(box).getByRole('button', { name: 'Скопировать ссылку' });
    expect(copy.getAttribute('aria-disabled')).toBe('true');

    fireEvent.change(within(box).getByLabelText('Страница сайта'), { target: { value: 'https://vedarai.ru/safety' } });
    fireEvent.change(within(box).getByLabelText('Кампания'), { target: { value: 'zima' } });
    expect(within(box).getByText('https://vedarai.ru/safety?utm_source=dzen&utm_medium=article&utm_campaign=zima')).toBeTruthy();
    expect(copy.getAttribute('aria-disabled')).toBe('false');

    fireEvent.change(within(box).getByLabelText('Площадка'), { target: { value: 'articles' } });
    expect(within(box).getByText('Статье на самом сайте метки не нужны.')).toBeTruthy();
  });

  it('загрузка списка: сначала разбор, запись — только отмеченных строк', async () => {
    const preview = {
      records: [
        { sourceKey: 'k1', title: 'Новая публикация', platform: 'dzen', platformLabel: 'Дзен', publishedDate: '2026-12-20', url: 'https://dzen.ru/a/9', exists: false },
        { sourceKey: 'k2', title: 'Старая публикация', platform: 'vc', platformLabel: 'vc.ru', publishedDate: '2026-12-01', url: null, exists: true },
      ],
      skipped: [], unparsed: [{ line: 3, text: 'непонятная строка' }], duplicates: 0,
    };
    const calls = serve({
      'materials?view=queue': queueOf([]),
      registry: (body) => {
        const action = (body as { action?: string } | undefined)?.action;
        if (action === 'preview') return { json: { success: true, data: preview } };
        if (action === 'apply') return { json: { success: true, data: { inserted: 1, existed: 0, unknownKeys: 0 } } };
        return { json: { success: true, data: REGISTRY } };
      },
    });
    render(<PrStudioClient initialTab="registry" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Загрузить список' }));
    fireEvent.change(screen.getByLabelText('Список публикаций текстом'), { target: { value: 'список' } });
    fireEvent.click(screen.getByRole('button', { name: 'Разобрать' }));

    const old = (await screen.findByLabelText(/Старая публикация/)) as HTMLInputElement;
    expect(old.disabled).toBe(true);
    expect(old.checked).toBe(false);
    expect(screen.getByText(/Не распознано: 1/)).toBeTruthy();
    expect(calls.filter((c) => (c.body as { action?: string } | undefined)?.action === 'apply')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Записать выбранные — 1' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Записано публикаций: 1'));
    expect(calls.find((c) => (c.body as { action?: string } | undefined)?.action === 'apply')?.body)
      .toEqual({ action: 'apply', text: 'список', source_keys: ['k1'] });
  });
});

describe('PR-студия: место в меню админки', () => {
  it('пункт «PR-студия» стоит в «Контенте» сразу после «Базы знаний»', async () => {
    vi.resetModules();
    const seen: Array<{ href: string; label: string; section?: string }> = [];
    vi.doMock('@/components/layout/HubLayout', () => ({
      HubLayout: ({ sidebarItems }: { sidebarItems: typeof seen }) => { seen.push(...sidebarItems); return null; },
    }));
    vi.doMock('@/components/admin/AiAssistant', () => ({ AiAssistant: () => null }));
    const { default: AdminLayout } = await import('@/app/hub/admin/layout');
    render(<AdminLayout><span /></AdminLayout>);

    const at = seen.findIndex((i) => i.href === '/hub/admin/pr-studio');
    expect(seen[at]).toMatchObject({ label: 'PR-студия', section: 'Контент' });
    expect(seen[at - 1].href).toBe('/hub/admin/knowledge');
    vi.doUnmock('@/components/layout/HubLayout');
    vi.doUnmock('@/components/admin/AiAssistant');
  });
});
