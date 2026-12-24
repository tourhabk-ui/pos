/**
 * Ссылки на бота Кузьмича с контекстом тура или компании (05.12).
 *
 * Сайт — производитель параметра запуска (`lib/kuzmich/start-context`): со
 * страницы тура Telegram и MAX открываются с `tour_<номер>`. Сторож судит
 * рендером (CLAUDE.md §4): что стоит в `href` у настоящих кнопок. Регулярка по
 * исходнику здесь одна, и это запрет: мёртвого параметра `route_`, который не
 * разбирал ни один бот, на сайте больше нет.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import React from 'react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { KuzmichActions, KUZMICH_MAX_URL, KUZMICH_TELEGRAM_URL } from '@/components/shared/KuzmichActions';
import { TourKuzmichAsk } from '@/components/tours/TourKuzmichAsk';
import { kuzmichAskHref } from '@/lib/kuzmich/ask-link';
import { tourAskQuestion } from '@/lib/kuzmich/tour-ask';
import { parseStartContext } from '@/lib/kuzmich/start-context';

afterEach(() => cleanup());

const startOf = (name: 'Telegram' | 'MAX'): string | null =>
  new URL(screen.getByRole('link', { name }).getAttribute('href') ?? '').searchParams.get('start');

describe('кнопки Кузьмича: параметр запуска мессенджеров', () => {
  it('без контекста — прежние ссылки со стартом lead', () => {
    render(<KuzmichActions primaryHref="/kuzmich" />);
    expect(screen.getByRole('link', { name: 'Telegram' }).getAttribute('href')).toBe(KUZMICH_TELEGRAM_URL);
    expect(screen.getByRole('link', { name: 'MAX' }).getAttribute('href')).toBe(KUZMICH_MAX_URL);
    expect(startOf('Telegram')).toBe('lead');
    expect(startOf('MAX')).toBe('lead');
  });

  it('с туром — обе ссылки несут один параметр, и боты разберут его в тот же тур', () => {
    render(<KuzmichActions primaryHref="/kuzmich" startContext={{ kind: 'tour', tourId: 88 }} />);
    expect(startOf('Telegram')).toBe('tour_88');
    expect(startOf('MAX')).toBe('tour_88');
    expect(parseStartContext(startOf('Telegram'))).toEqual({ kind: 'tour', tourId: 88 });
    // Адрес бота тот же: меняется только параметр запуска.
    const tg = new URL(screen.getByRole('link', { name: 'Telegram' }).getAttribute('href') ?? '');
    const max = new URL(screen.getByRole('link', { name: 'MAX' }).getAttribute('href') ?? '');
    expect(tg.origin + tg.pathname).toBe(new URL(KUZMICH_TELEGRAM_URL).origin + new URL(KUZMICH_TELEGRAM_URL).pathname);
    expect(max.origin + max.pathname).toBe(new URL(KUZMICH_MAX_URL).origin + new URL(KUZMICH_MAX_URL).pathname);
  });

  it('с компанией — параметр partner_<адрес>', () => {
    render(<KuzmichActions primaryHref="/kuzmich" startContext={{ kind: 'partner', slug: 'andrey-zaporozhets' }} />);
    expect(startOf('Telegram')).toBe('partner_andrey-zaporozhets');
    expect(startOf('MAX')).toBe('partner_andrey-zaporozhets');
  });

  it('контекст не уложился в параметр — ссылки общие, а не битые', () => {
    render(<KuzmichActions primaryHref="/kuzmich" startContext={{ kind: 'partner', slug: 'камчатская-рыбалка' }} />);
    expect(screen.getByRole('link', { name: 'Telegram' }).getAttribute('href')).toBe(KUZMICH_TELEGRAM_URL);
    expect(screen.getByRole('link', { name: 'MAX' }).getAttribute('href')).toBe(KUZMICH_MAX_URL);
  });

  it('контекст не меняет главную дорогу и число кнопок', () => {
    render(<KuzmichActions primaryHref="/kuzmich?ask=x" primaryLabel="Спросить Кузьмича" startContext={{ kind: 'tour', tourId: 5 }} />);
    expect(screen.getByRole('link', { name: 'Спросить Кузьмича' }).getAttribute('href')).toBe('/kuzmich?ask=x');
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });
});

describe('страница тура: блок «Спросить Кузьмича»', () => {
  it('мессенджеры открываются с номером этого тура, чат на сайте — с вопросом о нём', () => {
    render(<TourKuzmichAsk tourId={88} title="Дикие термальные источники" />);
    expect(startOf('Telegram')).toBe('tour_88');
    expect(startOf('MAX')).toBe('tour_88');
    expect(screen.getByRole('link', { name: 'Чат: спросить Кузьмича' }).getAttribute('href'))
      .toBe(kuzmichAskHref(tourAskQuestion('Дикие термальные источники')));
    // Новой видимой кнопки нет: те же три.
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.getByText(/Кузьмич знает Камчатку/)).toBeTruthy();
  });

  it('у другого тура — свой номер', () => {
    render(<TourKuzmichAsk tourId={36} title="Зимняя рыбалка" />);
    expect(startOf('Telegram')).toBe('tour_36');
    expect(startOf('MAX')).toBe('tour_36');
  });
});

describe('мёртвого параметра запуска на сайте нет', () => {
  it('ссылок со стартом route_ нет: такой параметр не разбирал ни один бот', () => {
    // До 05.12 страница маршрута вела в Telegram с `?start=route_<id>`. Ветки
    // для него не было ни в одном боте: параметр молча терялся (§10.09 —
    // объявленное без потребителя). Это запрет, поэтому поиск по исходнику.
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) files.push(full);
      }
    };
    for (const dir of ['app', 'components', 'lib']) walk(join(process.cwd(), dir));
    expect(files.length).toBeGreaterThan(500);
    const dead = files.filter((file) => /[?&]start=route_/.test(readFileSync(file, 'utf-8')));
    expect(dead).toEqual([]);
  });
});
