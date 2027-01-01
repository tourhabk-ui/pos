import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { hasGroupSizeText, withoutGroupSize, titleWithoutGroupSize } from '@/lib/articles/no-group-size';
import { getArticle, listArticles, listArticleLinks } from '@/lib/articles/queries';

const row = {
  id: '1', slug: 'zima', title: 'Зима на Камчатке',
  body: 'Заезды идут с ноября [4]. Группа — до 14 человек [4]. Например, январский заезд проходит на реке.\n\n- Осталось 3 места\n- Цена — 15 000 ₽ за человека',
  topic: null, source_url: null, source_name: null,
  meta_title: null, meta_description: 'Зимние туры. Группы до 8 человек.',
};

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [row] });
});

describe('статьи без размера группы и остатка мест', () => {
  it('публичное чтение убирает такие фразы из сохранённой статьи', async () => {
    const a = await getArticle('zima');
    expect(a?.body).toBe('Заезды идут с ноября [4]. Например, январский заезд проходит на реке.\n\n- Цена — 15 000 ₽ за человека');
    expect(a?.metaDescription).toBe('Зимние туры.');
    const all = await listArticles();
    expect(all.find((x) => x.slug === 'zima')?.body).toBe(a?.body);
    expect(queryMock.mock.calls.every((c) => !/\b(?:UPDATE|DELETE)\b/i.test(String(c[0])))).toBe(true);
  });

  it('сохраняет обычные слова, сокращения и списки', () => {
    const safe = 'Осталось место для палатки. На базе остался местный гид. Место осталось прежним. Местный гид знает дорогу.';
    expect(withoutGroupSize(safe)).toBe(safe);
    expect(withoutGroupSize('Сбор на ул. Ленина, группа до 8 человек. Возьмите воду.')).toBe('Возьмите воду.');
    expect(withoutGroupSize('Возьмите воду, еду и т. д. Следующий совет полезен. Группа до 8 человек.')).toBe('Возьмите воду, еду и т. д. Следующий совет полезен.');
    expect(withoutGroupSize('Группа до 8 человек, сбор: вода и еда т. д. Следующий совет полезен.')).toBe('Следующий совет полезен.');
    expect(withoutGroupSize('Ул. Ленина, группа до 8 человек. Возьмите воду.')).toBe('Возьмите воду.');
    expect(withoutGroupSize('Дорога занимает 2 ч. Группа до 8 человек. Возьмите воду.')).toBe('Дорога занимает 2 ч. Возьмите воду.');
    expect(withoutGroupSize('- Первый\n- Осталось 3 места\n- Последний')).toBe('- Первый\n- Последний');
  });

  it('сохраняет заголовки и запасные значения метаданных', async () => {
    queryMock.mockResolvedValue({ rows: [{ ...row, title: 'Рыбалка: группы до 8 человек', meta_title: 'Группа до 8 человек.', meta_description: 'Осталось 3 места.' }] });
    const a = await getArticle('zima');
    expect(a?.title).toBe('Рыбалка');
    expect(a?.metaTitle).toBeNull();
    expect(a?.metaDescription).toBeNull();
    const links = await listArticleLinks();
    expect(links.find((x) => x.slug === 'zima')?.title).toBe('Рыбалка');
    expect(titleWithoutGroupSize('Рыбалка: 8 человек в группе')).toBe('Рыбалка');
  });

  it('распознаёт разные формулировки', () => {
    for (const s of [
      'Группа — до 14 человек.',
      'Сборные группы — до 10 человек.',
      'В группе не больше 12 человек.',
      'Минимальная группа — 5 человек.',
      'Тур для группы из 6 участников.',
      'Рафт берёт до 10 человек.',
      'В лодке до 10 человек.',
      'Осталось 3 места.',
      'Мест осталось 2.',
      'Осталось одно место.',
      'Место осталось одно.',
      'Осталось 0 свободных мест.',
      'Up to 8 people per tour.',
    ]) {
      expect(hasGroupSizeText(s), s).toBe(true);
      expect(withoutGroupSize(s), s).toBe('');
    }
  });

  it('сохраняет полезную часть смешанного предложения и другие числа', () => {
    expect(withoutGroupSize('Группы — от 5 до 14 человек, продолжительность — от 1 до 7 дней [5].'))
      .toBe('Продолжительность — от 1 до 7 дней [5].');
    expect(withoutGroupSize('- Тур — выход от морвокзала, в лодке до 10 человек, морская рыбалка [2].'))
      .toBe('- Тур — выход от морвокзала, морская рыбалка [2].');
    const safe = '## Сезон\n\nЦена — 15 000 ₽ за человека. Дети до 14 лет идут с родителями. Группа ждёт до 15 июня. Маршрут — 12 км, около 2.5 часа [1].\n\n| Река | Что известно |\n|---|---|\n| Быстрая | Рафтинг |';
    expect(withoutGroupSize(safe)).toBe(safe);
    expect(withoutGroupSize(safe + '\n\nГруппы до 6 человек.')).toContain('## Сезон');
  });

  it('в статических текстах посадочных, статей и хроники таких фраз нет', () => {
    const root = process.cwd();
    const dirs = ['lib/landings', 'lib/articles', 'lib/chronicle', 'lib/zh', 'lib/partners/kamchatka-fishing'];
    const found: string[] = [];
    const walk = (dir: string) => {
      const abs = path.join(root, dir);
      if (!fs.existsSync(abs)) return;
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        const rel = path.join(dir, e.name);
        if (e.isDirectory()) walk(rel);
        else if (/\.(tsx?|json)$/.test(e.name) && rel !== path.join('lib/articles', 'no-group-size.ts')) {
          fs.readFileSync(path.join(root, rel), 'utf8').split('\n').forEach((line, i) => {
            const t = line.trim();
            if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
            for (const part of line.split(/\\n/)) {
              if (hasGroupSizeText(part)) found.push(rel + ':' + (i + 1) + ': ' + part.slice(0, 220));
            }
          });
        }
      }
    };
    dirs.forEach(walk);
    expect(found).toEqual([]);
  });
});
