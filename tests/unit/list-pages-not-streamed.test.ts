// @vitest-environment jsdom
/**
 * Списки не стримятся (аудит 02.10).
 *
 * Страница, которая ждёт `searchParams`, в Next 15 уходит потоком: в первом
 * HTML — пустая `<main>` и `<template id="B:…">`, а содержимое приезжает
 * отдельным куском, который робот без JS не собирает. На проде /operators и
 * /catalog отдавали ноль слов в `<main>`, а /articles (промиса нет) — список
 * целиком. Поэтому серверный список рендерится по умолчанию, а фильтры из
 * адреса применяет клиент после монтирования — через `window.location`, а не
 * `useSearchParams`: тот на сервере дал бы другой первый HTML, чем у страницы.
 *
 * Проверено локальной сборкой 02.10: /operators — ноль `<template>`, h1 и
 * список в первом HTML; /catalog по-прежнему стримит ОДНУ границу — скелет
 * `loading.tsx` группы (list) (navigation-loading). Он оставлен намеренно:
 * снимать его ради роботов без JS — решение владельца.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const LIST_PAGES = ['app/operators/page.tsx', 'app/catalog/(list)/page.tsx'];
const LIST_CLIENTS = ['app/operators/_OperatorsClient.tsx', 'components/marketplace/MarketplaceClient.tsx'];

describe('страницы списков не ждут searchParams', () => {
  for (const p of LIST_PAGES) {
    it(`${p}: нет searchParams и Suspense, страница динамическая`, () => {
      const src = code(read(p));
      // Единственное исключение — `generateMetadata` каталога (07.12): он
      // читает query, чтобы поставить robots `noindex, follow` на /catalog?…;
      // метаданные блокируют <head>, а не тело страницы. Сам компонент
      // страницы searchParams не получает и не ждёт.
      const cut = p === 'app/catalog/(list)/page.tsx' ? withoutGenerateMetadata(src) : src;
      expect(cut).not.toMatch(/searchParams/);
      expect(src).not.toMatch(/Suspense/);
      // Сборка Docker идёт без БД: статический пререндер запёк бы пустой список.
      expect(src).toMatch(/export const dynamic = 'force-dynamic'/);
    });
  }

  it('app/catalog/(list)/page.tsx: searchParams — только в generateMetadata, CatalogPage без параметров', () => {
    const src = code(read('app/catalog/(list)/page.tsx'));
    expect(src).toMatch(/export default async function CatalogPage\(\)/);
    const meta = src.slice(src.indexOf('export async function generateMetadata'), src.indexOf('export default async function CatalogPage'));
    expect(meta).toMatch(/await props\.searchParams/);
  });
});

/** Исходник без тела `generateMetadata` (от его объявления до `export default`). */
function withoutGenerateMetadata(src: string): string {
  const from = src.indexOf('export async function generateMetadata');
  const to = src.indexOf('export default', from);
  if (from < 0 || to < 0) return src;
  return src.slice(0, from) + src.slice(to);
}

describe('клиенты списков читают адрес после монтирования', () => {
  for (const p of LIST_CLIENTS) {
    it(`${p}: window.location вместо useSearchParams, первый sync адреса пропущен`, () => {
      const src = code(read(p));
      expect(src).not.toMatch(/useSearchParams/);
      expect(src).toMatch(/new URLSearchParams\(window\.location\.search\)/);
      expect(src).toMatch(/urlSyncArmedRef\.current = true; return;/);
    });
  }
});
