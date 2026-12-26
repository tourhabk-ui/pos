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
interface Reply { status?: number; json: unknown }
function serve(routes: Record<string, (body: unknown) => Reply | Promise<Reply>>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('/api/admin/pr-studio/', '');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ path, method: init?.method ?? 'GET', body });
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    if (!key) throw new Error(`нет подставного ответа для ${path}`);
    const { status = 200, json } = await routes[key](body);
    return { ok: status < 400, status, json: async () => json };
  }));
  return calls;
}
/** Ответ, который придёт, когда скажет тест. */
function later() {
  let send: (r: Reply) => void = () => undefined;
  const reply = new Promise<Reply>((ok) => { send = ok; });
  return { reply, send };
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
    await waitFor(() => expect(within(panel).getByText('Чисто')).toBeTruthy());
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

describe('PR-студия: очередь и форма не теряют и не путают работу (ревью #4671)', () => {
  const draftsOf = (materials: PrMaterial[]) => () => ({ json: { success: true, data: { materials, pending: 0, lintContext: { forbiddenTourSlugs: [] } } } });
  const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
  const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  const tab = (name: RegExp) => fireEvent.click(screen.getByRole('link', { name }));
  const TOUR = { kind: 'tour', id: '7', title: 'Рыбалка', note: null };
  const FACTS = { tours: { ok: true, data: [] }, places: { ok: true, data: [] }, text: 'Цена: 15 000 ₽' };

  it('пока решение по карточке идёт, заняты все её кнопки, и соседняя карточка её не освобождает', async () => {
    const one = later();
    const calls = serve({
      'materials?view=queue': queueOf([CLEAN, { ...CLEAN, id: 3, title: 'Второй' }]),
      'materials/1': () => one.reply, 'materials/3': () => ({ json: { success: true, data: CLEAN } }),
    });
    render(<PrStudioClient initialTab="queue" />);
    const first = await screen.findByRole('article', { name: 'Чистый материал' });
    fireEvent.click(within(first).getByRole('button', { name: 'Одобрить' }));
    fireEvent.click(within(screen.getByRole('article', { name: 'Второй' })).getByRole('button', { name: 'Одобрить' }));
    await waitFor(() => expect(calls.filter((c) => c.path === 'materials?view=queue')).toHaveLength(2));

    for (const b of within(first).getAllByRole('button')) expect(b.getAttribute('aria-disabled'), b.textContent ?? '').toBe('true');
    fireEvent.click(within(first).getByRole('button', { name: 'Одобрить' }));
    fireEvent.click(within(first).getByRole('button', { name: 'Поправить' }));
    expect(calls.filter((c) => c.path === 'materials/1')).toHaveLength(1);
    expect(screen.queryByLabelText('Заголовок')).toBeNull();
    one.send({ json: { success: true, data: CLEAN } });
    await waitFor(() => expect(within(first).getByRole('button', { name: 'Поправить' }).getAttribute('aria-disabled')).toBe('false'));
  });

  it('несохранённый текст переживает переход на другую вкладку', async () => {
    serve({ 'materials?view=drafts': draftsOf([]), 'materials?view=queue': queueOf([]) });
    render(<PrStudioClient initialTab="draft" />);
    type('Заголовок', 'Мой заголовок');
    tab(/Очередь одобрения/);
    expect(await screen.findByText(/Материалов на одобрение нет/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Текст материала' })).toBeNull();
    tab(/Новый черновик/);
    expect(screen.getByRole('region', { name: 'Текст материала' })).toBeTruthy();
    expect(field('Заголовок').value).toBe('Мой заголовок');
  });

  it('второе сохранение правит ту же запись, а не создаёт вторую; список черновиков перечитан', async () => {
    const saved = { ...material(9, 'Рыбалка', 'Тело'), status: 'draft' as const };
    const calls = serve({
      'materials?view=drafts': draftsOf([saved]), 'materials/9': () => ({ json: { success: true, data: { ...saved, updatedAt: '2026-12-27T02:00:00.000Z' } } }),
      materials: () => ({ status: 201, json: { success: true, data: saved } }),
    });
    render(<PrStudioClient initialTab="draft" />);
    type('Заголовок', 'Рыбалка');
    press('Сохранить черновик');
    expect(await screen.findByRole('heading', { name: 'Правка материала' })).toBeTruthy();
    await waitFor(() => expect(calls.filter((c) => c.path === 'materials?view=drafts')).toHaveLength(2));
    // Открытый материал в списке «других черновиков» не повторяется.
    expect(screen.queryByRole('button', { name: 'Открыть' })).toBeNull();

    type('Текст', 'Дописанный текст');
    press('Сохранить черновик');
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ path: 'materials/9', body: { action: 'save', seen_updated_at: NOW.toISOString(), material: { body_text: 'Дописанный текст' } } });
    expect(field('Текст').value).toBe('Дописанный текст');
  });

  it('от правки можно уйти к новому черновику; несохранённое пропадает только с согласия', async () => {
    const other = { ...material(5, 'Старый черновик', 'Старое тело'), status: 'draft' as const };
    serve({ 'materials?view=drafts': draftsOf([other]) });
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    render(<PrStudioClient initialTab="draft" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть' }));
    expect(field('Заголовок').value).toBe('Старый черновик');
    expect(ask).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Правка материала' })).toBeTruthy();

    type('Текст', 'Новая правка');
    press('Начать новый');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(field('Текст').value).toBe('Новая правка');
    ask.mockReturnValue(true);
    press('Начать новый');
    expect(field('Заголовок').value).toBe('');
    expect(screen.getByRole('heading', { name: 'Новый черновик' })).toBeTruthy();
  });

  it('список запрещённых туров ещё читается — «чисто» не говорится; черновики не прочитались — сказано и можно повторить', async () => {
    const slow = later();
    let n = 0;
    serve({ 'materials?view=drafts': () => (n++ === 0 ? slow.reply : draftsOf([])()) });
    render(<PrStudioClient initialTab="draft" />);
    const panel = screen.getByRole('region', { name: 'Проверка правил публикации' });
    type('Текст', `Обстановка: https://vedarai.ru/safety${UTM}\n\n${DISCLAIMER}`);
    expect(within(panel).queryByText('Чисто')).toBeNull();
    expect(within(panel).getByText('Проверено не всё')).toBeTruthy();
    expect(within(panel).getByText(/ещё читается/)).toBeTruthy();

    slow.send({ status: 500, json: { success: false, error: 'база не ответила' } });
    expect((await screen.findByRole('alert')).textContent).toContain('Черновики не загрузились: база не ответила');
    expect(within(panel).queryByText('Чисто')).toBeNull();
    press('Повторить');
    await waitFor(() => expect(within(panel).getByText('Чисто')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('поиск карточки не начинается, пока идёт другая работа', async () => {
    const slow = later();
    const calls = serve({ 'materials?view=drafts': draftsOf([]), 'platform-adapter': () => slow.reply, 'cards?q=': () => ({ json: { success: true, data: [] } }) });
    render(<PrStudioClient initialTab="draft" />);
    type('Текст', 'Исходный текст материала длиннее двадцати знаков.');
    press('Под площадку');
    type('Поиск тура или места по названию', 'мыс');
    const form = field('Поиск тура или места по названию').form as HTMLFormElement;
    fireEvent.submit(form);
    expect(calls.filter((c) => c.path.startsWith('cards'))).toHaveLength(0);
    slow.send({ status: 503, json: { success: false, error: 'Модель не ответила' } });
    await screen.findByRole('alert');
    fireEvent.submit(form);
    await waitFor(() => expect(calls.filter((c) => c.path.startsWith('cards'))).toHaveLength(1));
  });

  it('факты прежнего выбора не показываются и модели не уходят; прежний выбор вернулся — вернулись и они', async () => {
    const calls = serve({
      'materials?view=drafts': draftsOf([]), 'cards?q=': () => ({ json: { success: true, data: [TOUR] } }), 'fact-builder': () => ({ json: { success: true, data: FACTS } }),
    });
    render(<PrStudioClient initialTab="draft" />);
    type('Поиск тура или места по названию', 'рыбалка');
    press('Найти');
    fireEvent.click(await screen.findByRole('button', { name: 'Привязать' }));
    press('Собрать факты');
    expect(await screen.findByText('Цена: 15 000 ₽')).toBeTruthy();

    type('Площадка', 'vc');
    expect(screen.queryByText('Цена: 15 000 ₽')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Добавить факты в текст' })).toBeNull();
    expect(screen.getByText(/Факты собраны для другого выбора/)).toBeTruthy();
    press('Сильный заход');
    expect(calls.filter((c) => c.path === 'viral-editor')).toHaveLength(0);

    type('Площадка', 'dzen');
    expect(screen.getByText('Цена: 15 000 ₽')).toBeTruthy();
  });

  it('вариант под площадку назван площадкой, для которой сделан, и под другой не подставляется', async () => {
    serve({ 'materials?view=drafts': draftsOf([]), 'platform-adapter': () => ({ json: { success: true, data: { text: 'Вариант', prepared: '', lint: CLEAN.lint, style: [], disclaimerAdded: false } } }) });
    render(<PrStudioClient initialTab="draft" />);
    type('Текст', 'Исходный текст материала длиннее двадцати знаков.');
    press('Под площадку');
    expect(await screen.findByText('Текст под площадку «Дзен»')).toBeTruthy();
    type('Площадка', 'vc');
    expect(screen.getByText('Текст под площадку «Дзен»')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Заменить текст этим вариантом' })).toBeNull();
  });

  it('во время сохранения материал не меняется: ни площадка, ни отметка партнёров', async () => {
    const slow = later();
    serve({ 'materials?view=drafts': draftsOf([]), materials: () => slow.reply });
    render(<PrStudioClient initialTab="draft" />);
    type('Заголовок', 'Рыбалка');
    press('Сохранить черновик');
    type('Площадка', 'vc');
    fireEvent.click(field('Материал для партнёров'));
    expect(field('Площадка').value).toBe('dzen');
    expect(field('Материал для партнёров').checked).toBe(false);
    slow.send({ status: 201, json: { success: true, data: { ...material(9, 'Рыбалка', ''), status: 'draft' } } });
    expect(await screen.findByRole('heading', { name: 'Правка материала' })).toBeTruthy();
    type('Площадка', 'vc');
    expect(field('Площадка').value).toBe('vc');
  });

  it('материал ушёл в очередь, пока человек открыл другой, — его не уводят, число ждущих свежее', async () => {
    const slow = later();
    const oldDrafts = later();
    let n = 0;
    const calls = serve({
      'materials?view=drafts': () => (n++ === 0 ? oldDrafts.reply : { json: { success: true, data: { materials: [], pending: 1, lintContext: { forbiddenTourSlugs: [] } } } }),
      'materials?view=queue': queueOf([CLEAN]), materials: () => slow.reply,
    });
    render(<PrStudioClient initialTab="draft" />);
    type('Заголовок', 'Рыбалка');
    press('В очередь одобрения');
    vi.stubGlobal('confirm', () => true);
    tab(/Очередь одобрения/);
    fireEvent.click(await screen.findByRole('button', { name: 'Поправить' }));
    expect(field('Заголовок').value).toBe('Чистый материал');
    await waitFor(() => expect(screen.getByRole('link', { name: /Очередь одобрения/ }).textContent).toContain('[1]'));

    // Первый запрос черновиков отвечает последним: его число уже старое.
    oldDrafts.send({ json: { success: true, data: { materials: [], pending: 44, lintContext: { forbiddenTourSlugs: [] } } } });
    slow.send({ status: 201, json: { success: true, data: CLEAN } });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('отправлен в очередь'));
    expect(screen.getByRole('heading', { name: 'Правка материала' })).toBeTruthy();
    expect(field('Заголовок').value).toBe('Чистый материал');
    expect(screen.getByRole('link', { name: /Очередь одобрения/ }).textContent).toContain('[1]');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('старое число ждущих не затирает свежее, когда форма черновика скрыта', async () => {
    const slow = later();
    serve({ 'materials?view=drafts': () => slow.reply, 'materials?view=queue': queueOf([CLEAN]) });
    render(<PrStudioClient initialTab="draft" />);
    tab(/Очередь одобрения/);
    await screen.findByRole('article', { name: 'Чистый материал' });
    slow.send({ json: { success: true, data: { materials: [], pending: 44, lintContext: { forbiddenTourSlugs: ['x'] } } } });
    await slow.reply;
    await waitFor(() => expect(screen.getByLabelText('Проверка правил публикации').textContent).not.toContain('ещё читается'));
    expect(screen.getByRole('link', { name: /Очередь одобрения/ }).textContent).toContain('[1]');
  });

  it('карточка остаётся занятой, пока ждём ответ: и когда очередь перечитана, и после другой вкладки', async () => {
    const save = later();
    const approve = later();
    let done = false;
    const calls = serve({
      'materials?view=drafts': draftsOf([]), registry: () => ({ json: { success: true, data: REGISTRY } }),
      'materials?view=queue': () => queueOf(done ? [] : [CLEAN])(), 'materials/1': () => approve.reply, materials: () => save.reply,
    });
    const reads = () => calls.filter((c) => c.path === 'materials?view=queue').length;
    const approveButton = () => within(screen.getByRole('article', { name: 'Чистый материал' })).getByRole('button', { name: 'Одобрить' });
    render(<PrStudioClient initialTab="draft" />);
    type('Заголовок', 'Рыбалка');
    press('В очередь одобрения');
    tab(/Очередь одобрения/);
    await screen.findByRole('article', { name: 'Чистый материал' });
    fireEvent.click(approveButton());

    save.send({ status: 201, json: { success: true, data: CLEAN } });
    await waitFor(() => expect(reads()).toBe(2));
    expect(approveButton().getAttribute('aria-disabled')).toBe('true');
    tab(/Реестр/);
    expect(await screen.findByRole('table')).toBeTruthy();
    tab(/Очередь одобрения/);
    await waitFor(() => expect(reads()).toBe(3));
    fireEvent.click(approveButton());
    expect(calls.filter((c) => c.path === 'materials/1')).toHaveLength(1);

    done = true;
    approve.send({ json: { success: true, data: CLEAN } });
    expect(await screen.findByText(/Материалов на одобрение нет/)).toBeTruthy();
  });

  it('после ответа карточка свободна только со свежим списком, а не с ответом, который уже обогнали', async () => {
    const second = later();
    const third = later();
    let n = 0;
    const calls = serve({
      registry: () => ({ json: { success: true, data: REGISTRY } }), 'materials/1': () => ({ json: { success: true, data: CLEAN } }),
      'materials?view=queue': () => { n += 1; return n === 1 ? queueOf([CLEAN])() : n === 2 ? second.reply : third.reply; },
    });
    render(<PrStudioClient initialTab="queue" />);
    const card = await screen.findByRole('article', { name: 'Чистый материал' });
    fireEvent.click(within(card).getByRole('button', { name: 'Одобрить' }));
    await waitFor(() => expect(n).toBe(2));
    tab(/Реестр/);
    tab(/Очередь одобрения/);
    await waitFor(() => expect(n).toBe(3));

    second.send(queueOf([CLEAN])());
    await new Promise((ok) => { setTimeout(ok, 20); });
    const button = within(screen.getByRole('article', { name: 'Чистый материал' })).getByRole('button', { name: 'Одобрить' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(calls.filter((c) => c.path === 'materials/1')).toHaveLength(1);
    third.send(queueOf([])());
    expect(await screen.findByText(/Материалов на одобрение нет/)).toBeTruthy();
  });

  it('число ждущих из более нового ответа держится, даже если его список уже не нужен', async () => {
    const drafts = later();
    const first = later();
    let n = 0;
    serve({
      'materials?view=drafts': () => drafts.reply, registry: () => ({ json: { success: true, data: REGISTRY } }),
      'materials?view=queue': () => (n++ === 0 ? first.reply : { status: 500, json: { success: false, error: 'база не ответила' } }),
    });
    render(<PrStudioClient initialTab="draft" />);
    tab(/Очередь одобрения/);
    tab(/Реестр/);
    tab(/Очередь одобрения/);
    expect((await screen.findByRole('alert')).textContent).toContain('Очередь не загрузилась');
    first.send(queueOf([CLEAN])());
    const badge = () => screen.getByRole('link', { name: /Очередь одобрения/ }).textContent;
    await waitFor(() => expect(badge()).toContain('[1]'));
    drafts.send({ json: { success: true, data: { materials: [], pending: 44, lintContext: { forbiddenTourSlugs: [] } } } });
    await waitFor(() => expect(screen.getByLabelText('Проверка правил публикации').textContent).not.toContain('ещё читается'));
    expect(badge()).toContain('[1]');
  });

  it('вставленный список публикаций переживает переход на другую вкладку', async () => {
    serve({ 'materials?view=queue': queueOf([]), registry: () => ({ json: { success: true, data: REGISTRY } }) });
    render(<PrStudioClient initialTab="registry" />);
    press('Загрузить список');
    type('Список публикаций текстом', 'мой список');
    tab(/Очередь одобрения/);
    await screen.findByText(/Материалов на одобрение нет/);
    tab(/Реестр/);
    expect(field('Список публикаций текстом').value).toBe('мой список');
  });

  it('запоздалый отказ прежнего запроса не прячет свежий реестр', async () => {
    const slow = later();
    let reads = 0;
    serve({
      'materials?view=queue': queueOf([]),
      registry: (body) => {
        const action = (body as { action?: string } | undefined)?.action;
        if (action === 'preview') return { json: { success: true, data: { records: [{ sourceKey: 'k1', title: 'Новая', platform: 'dzen', platformLabel: 'Дзен', publishedDate: null, url: null, exists: false }], skipped: [], unparsed: [], duplicates: 0 } } };
        if (action === 'apply') return { json: { success: true, data: { inserted: 1, existed: 0, unknownKeys: 0 } } };
        return reads++ === 0 ? slow.reply : { json: { success: true, data: REGISTRY } };
      },
    });
    render(<PrStudioClient initialTab="registry" />);
    press('Загрузить список');
    type('Список публикаций текстом', 'список');
    press('Разобрать');
    fireEvent.click(await screen.findByRole('button', { name: 'Записать выбранные — 1' }));
    expect(await screen.findByRole('table')).toBeTruthy();
    slow.send({ status: 500, json: { success: false, error: 'база не ответила' } });
    await new Promise((ok) => { setTimeout(ok, 20); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('table')).toBeTruthy();
  });

  it('пока список публикаций разбирается, он не меняется; сбой обновления реестра прежние строки убирает', async () => {
    const slow = later();
    let reads = 0;
    const calls = serve({
      'materials?view=queue': queueOf([]),
      registry: (body) => {
        const action = (body as { action?: string } | undefined)?.action;
        if (action === 'preview') return slow.reply;
        if (action === 'apply') return { json: { success: true, data: { inserted: 1, existed: 0, unknownKeys: 0 } } };
        return reads++ === 0 ? { json: { success: true, data: REGISTRY } } : { status: 500, json: { success: false, error: 'база не ответила' } };
      },
    });
    render(<PrStudioClient initialTab="registry" />);
    expect(await screen.findByRole('table')).toBeTruthy();
    press('Загрузить список');
    type('Список публикаций текстом', 'список');
    press('Разобрать');
    expect(field('Список публикаций текстом').readOnly).toBe(true);
    slow.send({ json: { success: true, data: { records: [{ sourceKey: 'k1', title: 'Новая', platform: 'dzen', platformLabel: 'Дзен', publishedDate: null, url: null, exists: false }], skipped: [], unparsed: [], duplicates: 0 } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Записать выбранные — 1' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Реестр не загрузился: база не ответила');
    expect(screen.queryByRole('table')).toBeNull();
    expect(calls.find((c) => (c.body as { action?: string } | undefined)?.action === 'apply')?.body).toMatchObject({ text: 'список', source_keys: ['k1'] });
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
