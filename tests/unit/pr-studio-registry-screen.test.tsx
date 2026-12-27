// @vitest-environment jsdom
/**
 * Реестр и аналитика PR-студии рендером: группы свёрнуты при открытии, сортировка
 * нажатием, общие метки не удваиваются, список загружается целиком или с отказом
 * словами, исправления пишутся только отмеченные, сбой одного блока аналитики
 * других не роняет.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Analytics from '@/app/hub/admin/pr-studio/_Analytics';
import RegistryScreen from '@/app/hub/admin/pr-studio/_Registry';
import type { Analytics as AnalyticsData } from '@/lib/pr-studio/analytics';
import type { Registry, RegistryRow } from '@/lib/pr-studio/registry';
import type { ImportPreview, ImportPreviewRecord } from '@/lib/pr-studio/registry-import';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const SET = { source: 'vk', medium: 'social', campaign: 'medved' };
const row = (id: number, over: Partial<RegistryRow> = {}): RegistryRow => ({
  id, title: `Запись ${id}`, platform: 'vk', platformLabel: 'ВКонтакте', status: 'published', date: '2026-12-10', url: `https://vk.com/w${id}`, utmSets: [], utmKeys: null, ...over,
});
const REGISTRY: Registry = {
  utmRead: true, utmWindowDays: 90, today: '2026-12-26',
  visits: [{ key: 'm', owner: 'vk', days: [{ day: '2026-12-12', visits: 4 }, { day: '2026-12-13', visits: 3 }] }],
  aiCitation: { ok: true, data: { measuredOn: '2026-12-20', answersTotal: 120, citedLink: 7, citedDomain: 11, engines: ['alisa'] } },
  rows: { ok: true, data: [
    row(1, { utmSets: [SET], utmKeys: ['m'] }),
    row(2, { utmSets: [SET], utmKeys: ['m'], date: '2026-12-11' }),
    row(3, { platform: 'dzen', platformLabel: 'Дзен', title: 'Статья о Мутновском', date: '2026-12-20', url: 'https://dzen.ru/a/3', utmSets: [SET], utmKeys: [] }),
    row(4, { platform: 'vava8', platformLabel: 'Vava8 (zh)', title: null, date: null, url: 'https://www.vava8.com/index.php?id=1' }),
    row(5, { platform: 'habr', platformLabel: 'Хабр', title: 'Агент', status: 'moderation', date: '2026-12-26', url: 'https://habr.com/1' }),
  ] },
};

interface Call { path: string; body: { action?: string; text?: string; source_keys?: string[]; updates?: unknown } | undefined }
function serve(answer: (c: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const call: Call = { path: String(url).replace('/api/admin/pr-studio/', ''), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const { status = 200, json } = answer(call);
    return { ok: status < 400, status, json: async () => json };
  }));
  return calls;
}
const ok = (data: unknown) => ({ json: { success: true, data } });
const say = vi.fn();
const NAME = { name: /Публикации с переходами/ };

async function openRegistry(data: Registry = REGISTRY) {
  serve(() => ok(data));
  render(<RegistryScreen say={say} />);
  return screen.findByRole('table', NAME);
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** Строки таблицы без шапки: у группы — её заголовок. */
const lines = (table: HTMLElement) => within(table).getAllByRole('row').slice(1).map((r) => r.textContent ?? '');

describe('PR-студия: группы реестра', () => {
  it('при открытии группы свёрнуты, в заголовке — имя, число и сумма; общие метки посчитаны один раз', async () => {
    const table = await openRegistry();
    const head = lines(table);
    expect(head).toHaveLength(4);
    expect(head.find((t) => t.startsWith('ВКонтакте'))).toBe('ВКонтакте2 публикации7');
    expect(head.find((t) => t.startsWith('Дзен'))).toBe('Дзен1 публикация0');
    expect(head.find((t) => t.startsWith('Vava8'))).toBe('Vava81 публикацияметок нет');
    expect(within(table).queryByText('Запись 1')).toBeNull();
    for (const b of within(table).getAllByRole('button', { expanded: false })) expect(b).toBeTruthy();
  });

  it('группа раскрывается и сворачивается; «Развернуть все» и «Свернуть все» — все сразу', async () => {
    const table = await openRegistry();
    const vk = within(table).getByRole('button', { name: /ВКонтакте/ });
    fireEvent.click(vk);
    expect(vk.getAttribute('aria-expanded')).toBe('true');
    expect(within(table).getByText('Запись 2')).toBeTruthy();
    expect(within(table).queryByText('Статья о Мутновском')).toBeNull();
    fireEvent.click(vk);
    expect(within(table).queryByText('Запись 2')).toBeNull();
    press('Развернуть все');
    expect(lines(table)).toHaveLength(9);
    press('Свернуть все');
    expect(lines(table)).toHaveLength(4);
  });

  it('общий список: без групп; нажатие на столбец сортирует, повторное меняет направление; без даты — внизу', async () => {
    const table = await openRegistry();
    press('Показать общим списком');
    const first = () => within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);
    expect(first()).toEqual(['подано 26.12.2026', '20.12.2026', '11.12.2026', '10.12.2026', 'дата не записана']);
    fireEvent.click(within(table).getByRole('button', { name: 'Дата' }));
    expect(first()).toEqual(['10.12.2026', '11.12.2026', '20.12.2026', 'подано 26.12.2026', 'дата не записана']);
    expect(within(table).getByRole('columnheader', { name: 'Дата' }).getAttribute('aria-sort')).toBe('ascending');
    press('Сгруппировать по площадкам');
    expect(lines(table)).toHaveLength(4);
  });

  it('заголовка нет — ссылка и слова об этом; переходы и «меток нет» различаются', async () => {
    const table = await openRegistry();
    press('Показать общим списком');
    const vava = within(table).getByRole('link', { name: 'vava8.com/index.php?id=1' }).closest('tr') as HTMLElement;
    expect(vava.textContent).toContain('заголовок не записан');
    expect(within(vava).getAllByRole('cell')[4].textContent).toBe('меток нет');
    const cells = (t: string) => within(within(table).getByText(t).closest('tr') as HTMLElement).getAllByRole('cell').map((c) => c.textContent);
    expect(cells('Статья о Мутновском')[4]).toBe('0');
    expect(cells('Запись 1')[4]).toBe('7 — метки общие с другой публикацией');
    expect(cells('Агент')[3]).toBe('На модерации');
  });

  it('переходы не прочитались — «не прочитано» у группы и записи, а не ноль', async () => {
    const rows = REGISTRY.rows.ok ? REGISTRY.rows.data.map((r) => ({ ...r, utmKeys: null })) : [];
    const table = await openRegistry({ ...REGISTRY, utmRead: false, visits: [], aiCitation: { ok: false }, rows: { ok: true, data: rows } });
    expect(lines(table).find((t) => t.startsWith('ВКонтакте'))).toContain('не прочитано');
    expect(screen.getByText(/Замер ИИ-поиска не прочитался/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'UTM-переходы' }));
    expect(screen.getByText(/Переходы не прочитались/)).toBeTruthy();
  });

  it('поиск и фильтры отбирают записи; найденное видно сразу; на телефоне есть выбор сортировки', async () => {
    const table = await openRegistry();
    fireEvent.change(screen.getByLabelText('Заголовок или ссылка'), { target: { value: 'мутновск' } });
    expect(within(table).getByText('Статья о Мутновском')).toBeTruthy();
    expect(lines(table)).toHaveLength(2);
    expect(screen.getByText(/1 публикация из 5/)).toBeTruthy();
    press('Сбросить отбор');
    fireEvent.change(screen.getByLabelText('Статус'), { target: { value: 'moderation' } });
    expect(lines(table)).toEqual(['Хабр1 публикацияметок нет']);
    press('Сбросить отбор');
    fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'platform:asc' } });
    expect(lines(table).map((t) => t.slice(0, 4))).toEqual(['ВКон', 'Дзен', 'Хабр', 'Vava']);
  });
});

describe('PR-студия: график над реестром', () => {
  const values = () => within(screen.getByRole('region', { name: 'График публикаций и переходов' })).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
  it('только опубликованное; без даты — отдельным числом; переходы — по дням визита', async () => {
    await openRegistry();
    expect(values()).toEqual([['10.12.2026', '1', 'ВКонтакте — 1'], ['11.12.2026', '1', 'ВКонтакте — 1'], ['20.12.2026', '1', 'Дзен — 1']]);
    expect(screen.getByText(/Без даты: 1, на графике их нет/)).toBeTruthy();
    press('UTM-переходы');
    expect(values()).toEqual([['12.12.2026', '4', 'ВКонтакте — 4'], ['13.12.2026', '3', 'ВКонтакте — 3']]);
  });
});

describe('PR-студия: сборщик ссылки', () => {
  it('сборщик ссылки ставит три метки площадки и не отдаёт ссылку без кампании', async () => {
    await openRegistry();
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
});

const record = (over: Partial<ImportPreviewRecord>): ImportPreviewRecord => ({
  sourceKey: 'k', title: 'Запись', platform: 'habr', platformLabel: 'Хабр', status: 'published', publishedDate: '2026-12-20', url: 'https://habr.com/1', extraUrls: [],
  canonicalUrl: null, utmSets: [], notes: null, section: '', line: 1, state: 'new', id: null, changes: [], ...over,
});
const PREVIEW: ImportPreview = {
  skipped: [], unparsed: [{ line: 3, section: '', reason: 'формат', text: 'непонятная строка' }], duplicates: 0,
  records: [
    record({ sourceKey: 'new', title: 'Новая публикация' }),
    record({ sourceKey: 'same', title: 'Прежняя публикация', state: 'same', id: 9 }),
    record({ sourceKey: 'fix', title: 'Полный заголовок', state: 'changed', id: 7, changes: [
      { field: 'title', from: 'и ещё 19', to: 'Полный заголовок', manual: false },
      { field: 'status', from: 'published', to: 'moderation', manual: false },
      { field: 'date', from: '2026-12-01', to: '2026-12-20', manual: true },
    ] }),
  ],
};

describe('PR-студия: загрузка списка', () => {
  async function openImport() {
    const calls = serve((c) => ok(c.body?.action === 'preview' ? PREVIEW : c.body?.action === 'apply' ? { inserted: 0, updated: 1, existed: 0, skipped: 0, unknown: 0 } : REGISTRY));
    render(<RegistryScreen say={say} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Загрузить список' }));
    return calls;
  }
  const area = () => screen.getByLabelText('Список публикаций текстом') as HTMLTextAreaElement;
  const pickFile = (content: string, name = 'publications-list.md') =>
    fireEvent.change(screen.getByLabelText('Файл списка публикаций'), { target: { files: [new File([content], name, { type: 'text/markdown' })] } });

  it('список на 44 500 знаков уходит целиком — вставкой и файлом', async () => {
    const calls = await openImport();
    const list = '- строка\n'.repeat(5000).slice(0, 44_500);
    fireEvent.change(area(), { target: { value: list } });
    expect(area().value).toHaveLength(44_500);
    press('Разобрать');
    await waitFor(() => expect(calls.find((c) => c.body?.action === 'preview')?.body?.text).toHaveLength(44_500));
    await screen.findByText(/Новых: 1/);
    pickFile(`${list}конец файла`);
    await waitFor(() => expect(area().value.endsWith('конец файла')).toBe(true));
    // Разбор был по прежнему тексту — он снят.
    expect(screen.queryByText(/Новых: 1/)).toBeNull();
  });

  it('больше предела — отказ словами: ничего не обрезано и не отправлено', async () => {
    const calls = await openImport();
    fireEvent.change(area(), { target: { value: 'я'.repeat(400_001) } });
    expect(area().value).toHaveLength(400_001);
    expect(screen.getByRole('alert').textContent).toMatch(/длиннее 400\s000 знаков/);
    expect(screen.getByRole('button', { name: 'Разобрать' }).getAttribute('aria-disabled')).toBe('true');
    press('Разобрать');
    expect(calls.some((c) => c.body)).toBe(false);
    fireEvent.change(area(), { target: { value: 'прежний текст' } });
    pickFile('я'.repeat(400_001));
    expect((await screen.findByRole('alert')).textContent).toMatch(/publications-list\.md.*длиннее.*не загружен/);
    expect(area().value).toBe('прежний текст');
  });

  it('«было → стало»: исправления не отмечены сами, ручная правка заперта, пишется только выбранное', async () => {
    const calls = await openImport();
    fireEvent.change(area(), { target: { value: 'список' } });
    press('Разобрать');
    const fixes = await screen.findByRole('region', { name: 'Исправления существующих записей' });
    const box = (name: RegExp) => within(fixes).getByRole('checkbox', { name }) as HTMLInputElement;
    expect(box(/Заголовок: было и ещё 19.*стало Полный заголовок/).checked).toBe(false);
    expect(box(/Статус: было Опубликовано.*стало На модерации/).checked).toBe(false);
    expect(box(/Дата.*правлено вручную/).disabled).toBe(true);
    expect(screen.queryByText('Прежняя публикация')).toBeNull();
    expect(screen.getByText(/Не распознанные строки — 1/)).toBeTruthy();

    press('Отметить все исправления — 2');
    expect(box(/Дата/).checked).toBe(false);
    fireEvent.click(box(/Статус/));
    fireEvent.click(screen.getByRole('checkbox', { name: /Новая публикация/ }));
    press('Записать выбранное — новых 0, исправлений 1');
    await waitFor(() => expect(say).toHaveBeenCalledWith('Записано новых: 0. Исправлено записей: 1.'));
    expect(calls.find((c) => c.body?.action === 'apply')?.body).toEqual({ action: 'apply', text: 'список', source_keys: [], updates: [{ id: 7, fields: ['title'] }] });
  });
});

const CURRENT = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 10, 27 + i)).toISOString().slice(0, 10));
const ANALYTICS: AnalyticsData = {
  days: 30, platform: null, periods: { current: CURRENT, previous: ['2026-10-28', '2026-11-26'] },
  platforms: [{ code: 'vk', label: 'ВКонтакте' }, { code: 'dzen', label: 'Дзен' }, { code: 'chatgpt', label: 'ChatGPT' }], slots: ['vk', 'dzen'], visitSlots: ['vk', 'chatgpt'], referrerSlots: ['vk', 'dzen'],
  publications: { ok: true, data: { published: { current: 12, previous: 9 }, undated: 2, days: [{ day: '2026-12-20', series: 'vk', value: 2 }] } },
  visits: { ok: true, data: {
    visits: { current: 40, previous: null }, linked: 31, platforms: { current: 2, previous: null }, linkRead: true, since: '2026-12-21',
    days: [{ day: '2026-12-22', series: 'vk', value: 31 }, { day: '2026-12-22', series: 'chatgpt', value: 9 }],
    pages: { rows: [{ path: '/fish', visits: 25 }, { path: 'javascript:alert(1)', visits: 3 }, { path: '//evil.example/x', visits: 2 }], total: 3 }, unlinked: { rows: [{ source: 'chatgpt.com', medium: null, campaign: null, visits: 9 }], total: 1 },
  } },
  table: { ok: true, data: [
    { platform: 'vk', label: 'ВКонтакте', published: 10, publishedTotal: 20, tagged: true, visits: 31, linked: 31, unlinked: 0, perPublication: 1.55, share: 0.775 },
    { platform: 'chatgpt', label: 'ChatGPT', published: 0, publishedTotal: 0, tagged: true, visits: 9, linked: 0, unlinked: 9, perPublication: null, share: 0.225 },
    { platform: 'dzen', label: 'Дзен', published: 2, publishedTotal: 3, tagged: true, visits: 0, linked: 0, unlinked: 0, perPublication: 0, share: 0 },
    { platform: 'vava8', label: 'Vava8 (zh)', published: 1, publishedTotal: 1, tagged: false, visits: 0, linked: 0, unlinked: 0, perPublication: null, share: null },
  ] },
  top: { ok: true, data: { rows: [{ publications: [{ id: 1, title: 'Клип', url: 'https://vk.com/1', platform: 'vk', platformLabel: null }, { id: 2, title: 'Пост', url: null, platform: 'vk', platformLabel: null }], visits: 31 }], total: 1 } },
  steps: { ok: true, data: [{ step: 'tour', visits: { current: 6, previous: null } }, { step: 'request', visits: { current: 2, previous: null } }] },
  referrers: { ok: true, data: { visits: { current: 5, previous: null }, unknown: 2, since: '2026-12-21', days: [{ day: '2026-12-22', series: 'vk', value: 3 }, { day: '2026-12-22', series: 'dzen', value: 2 }], hosts: [{ platform: 'vk', label: 'ВКонтакте', host: 'vk.com', visits: 3 }, { platform: 'dzen', label: 'Дзен', host: 'dzen.ru', visits: 2 }] } },
  ai: { ok: true, data: {
    current: { answers: 40, link: 6, domain: 10 }, previous: { answers: 50, link: 5, domain: 5 }, lastMeasuredOn: '2026-12-25', days: [{ day: '2026-12-25', answers: 40, link: 6, domain: 10 }],
    engines: [{ engine: 'chatgpt', current: { answers: 40, link: 6, domain: 10 }, previous: null, memoryOnly: false }],
  } },
  crawlers: { ok: true, data: { hits: { current: 77, previous: null }, since: '2026-12-21', days: [{ day: '2026-12-22', series: 'crawlers', value: 77 }], families: [{ family: 'GPTBot', hits: { current: 77, previous: null }, missing: 3 }] } },
};
const region = (name: string) => screen.getByRole('region', { name });

describe('PR-студия: аналитика', () => {
  it('карточки: рост к прошлому периоду, а без данных за него — слова, а не рост с нуля', async () => {
    const calls = serve(() => ok(ANALYTICS));
    render(<Analytics />);
    const card = async (label: string) => (await screen.findByText(label, { selector: 'dt' })).parentElement?.textContent ?? '';
    expect(await card('Опубликовано материалов')).toMatch(/12\+3 — за прошлые 30 дн\. было 9\. Ещё 2 без даты/);
    expect(await card('UTM-переходы на vedarai.ru')).toMatch(/40С прошлым периодом не сравнить.*С публикаций реестра: 31, без публикации: 9\..*21\.12\.2026/);
    expect(await card('Ответы ИИ со ссылкой на сайт')).toMatch(/15\s%6 из 40 ответов\. \+5 п\. п\. — было 10\s%/);
    expect(calls[0].path).toBe('analytics?days=30');
    fireEvent.click(screen.getByRole('button', { name: '7 дней' }));
    await waitFor(() => expect(calls.at(-1)?.path).toBe('analytics?days=7'));
    fireEvent.change(screen.getByLabelText('Площадка'), { target: { value: 'vk' } });
    await waitFor(() => expect(calls.at(-1)?.path).toBe('analytics?days=7&platform=vk'));
  });

  it('целевой шаг не назван заявкой; роботы и цитирование — разные блоки; не связанные — отдельно', async () => {
    serve(() => ok(ANALYTICS));
    render(<Analytics />);
    await screen.findByText('Опубликовано материалов');
    expect(region('Целевые действия').textContent).toContain('Открыли страницу заявки2');
    expect(region('Целевые действия').textContent).toContain('не отправленные и не подтверждённые заявки');
    expect(region('Цитирование ИИ').textContent).not.toContain('GPTBot');
    expect(region('Заходы ИИ-роботов').textContent).toContain('GPTBot');
    expect(region('Заходы ИИ-роботов').textContent).toContain('Это не цитирование');
    expect(region('Переходы без публикации').textContent).toContain('chatgpt.com');
    expect(region('Публикации с переходами').textContent).toContain('и ещё 1 с теми же метками31');
    expect(screen.getByText(/Asia\/Kamchatka/)).toBeTruthy();
  });

  it('реестр не прочитался — в таблице слова, а не ноль публикаций', async () => {
    serve(() => ok({ ...ANALYTICS, publications: { ok: false }, table: { ok: true, data: [{ platform: 'vk', label: 'ВКонтакте', published: null, publishedTotal: null, tagged: true, visits: 31, linked: null, unlinked: null, perPublication: null, share: 1 }] } }));
    render(<Analytics />);
    const table = await screen.findByRole('table', { name: 'Публикации и переходы по площадкам' });
    const cells = within(within(table).getAllByRole('row')[1]).getAllByRole('cell').map((c) => c.textContent);
    expect(cells.filter((c) => c === 'не прочитано')).toHaveLength(4);
    expect(cells).toContain('31');
  });

  it('таблица площадок сортируется по столбцу', async () => {
    serve(() => ok(ANALYTICS));
    render(<Analytics />);
    const table = await screen.findByRole('table', { name: 'Публикации и переходы по площадкам' });
    const names = () => within(table).getAllByRole('rowheader').map((c) => c.textContent);
    expect(names()).toEqual(['ВКонтакте', 'ChatGPT', 'Дзен', 'Vava8']);
    fireEvent.click(within(table).getByRole('button', { name: /Переходы/ }));
    // Площадка без меток — внизу в обе стороны: её ноль не факт.
    expect(names()).toEqual(['Дзен', 'ChatGPT', 'ВКонтакте', 'Vava8']);
    expect(within(table).getAllByRole('row')[4].textContent).toBe('Vava811меток нет————');
    expect(within(table).getAllByRole('row')[3].textContent).toMatch(/^ВКонтакте1020313101,677,5\s%$/);
    expect(within(table).getAllByRole('row')[2].textContent).toMatch(/^ChatGPT00909—22,5\s%$/);
  });

  it('переход без публикации всё равно стоит у своей площадки; без UTM — отдельный блок по сайту', async () => {
    serve(() => ok(ANALYTICS));
    render(<Analytics />);
    await screen.findByText('Опубликовано материалов');
    expect(region('Площадки').textContent).toContain('ChatGPT');
    expect(region('Переходы без публикации').textContent).toContain('В счёт площадки по источнику они входят');
    const refs = region('Переходы без UTM');
    expect(refs.textContent).toContain('ВКонтакте');
    expect(refs.textContent).toContain('vk.com');
    expect(refs.textContent).toContain('Дзен');
    expect(refs.textContent).toContain('С внешнего сайта: 5');
    expect(refs.textContent).toContain('Без записанного сайта: 2');
    expect(refs.textContent).not.toContain('chatgpt.com');
  });

  it('путь из журнала пишет посетитель: чужой адрес и схема остаются текстом, не ссылкой', async () => {
    serve(() => ok(ANALYTICS));
    render(<Analytics />);
    await screen.findByText('Опубликовано материалов');
    const pages = region('Страницы, на которые пришли');
    expect(within(pages).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/fish']);
    expect(pages.textContent).toContain('javascript:alert(1)');
  });

  it('вкладку открыли снова — числа перечитаны', async () => {
    const calls = serve(() => ok(ANALYTICS));
    const view = render(<Analytics version={1} />);
    await screen.findByText('Опубликовано материалов');
    view.rerender(<Analytics version={2} />);
    await waitFor(() => expect(calls).toHaveLength(2));
  });

  it('выбранной площадки в реестре больше нет — фильтр снят, показаны все площадки', async () => {
    let platforms = ANALYTICS.platforms;
    const calls = serve(() => ok({ ...ANALYTICS, platforms }));
    const view = render(<Analytics version={1} />);
    await screen.findByText('Опубликовано материалов');
    const select = screen.getByLabelText<HTMLSelectElement>('Площадка');
    fireEvent.change(select, { target: { value: 'dzen' } });
    await waitFor(() => expect(calls).toHaveLength(2));
    platforms = [{ code: 'vk', label: 'ВКонтакте' }];
    view.rerender(<Analytics version={2} />);
    await waitFor(() => expect(calls).toHaveLength(4));
    expect(calls[2].path).toContain('platform=dzen');
    expect(calls[3].path).not.toContain('platform=');
    expect(select.value).toBe('');
    await waitFor(() => expect(screen.queryByText('Считаем…')).toBeNull());
  });

  it('сбой одного блока назван в нём, остальные показаны', async () => {
    serve(() => ok({ ...ANALYTICS, visits: { ok: false }, ai: { ok: false }, crawlers: { ok: false }, top: { ok: false }, referrers: { ok: false } }));
    render(<Analytics />);
    await screen.findByText('Опубликовано материалов');
    expect(screen.getByText('12')).toBeTruthy();
    expect(region('UTM-переходы по дням').textContent).toContain('Это сбой чтения, а не ноль');
    expect(region('Цитирование ИИ').textContent).toContain('не прочитались');
    expect(region('Целевые действия').textContent).toContain('Открыли карточку тура6');
    expect(screen.getAllByText('не прочитано')).toHaveLength(3);
  });

  it('роут не ответил — слова и повтор, прежних чисел нет', async () => {
    let fail = true;
    serve(() => (fail ? { status: 500, json: { success: false, error: 'база не ответила' } } : ok(ANALYTICS)));
    render(<Analytics />);
    expect((await screen.findByRole('alert')).textContent).toContain('Аналитика не загрузилась: база не ответила');
    fail = false;
    press('Повторить');
    expect(await screen.findByText('Опубликовано материалов')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
