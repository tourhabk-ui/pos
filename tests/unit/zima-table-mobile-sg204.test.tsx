/**
 * Замечания Эскиза к таблице температур /articles/zima (миграция 1596):
 * источники одной строкой под таблицей прямыми ссылками, вводная про средние
 * многолетние значения, заголовок «Петропавловск-Камчатский» может
 * переноситься после дефиса, подсказка прокрутки — только при переполнении.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseArticleMarkdown } from '@/lib/articles/markdown';
import { ArticleMarkdown } from '@/components/articles/ArticleMarkdown';

const sql = readFileSync(join(process.cwd(), 'migrations/1596_zima_winter_month_temperatures.sql'), 'utf8');
const newBody = sql.split('$new$')[1];

const render = (md: string) => renderToStaticMarkup(<ArticleMarkdown blocks={parseArticleMarkdown(md)} />);

describe('1596: мобильный вид таблицы температур', () => {
  it('сноски [27] и [28] не стоят в ячейках, оба источника — одной строкой под таблицей', () => {
    const table = newBody.split('\n').filter((l) => l.startsWith('|')).join('\n');
    expect(table).not.toContain('[27]');
    expect(table).not.toContain('[28]');
    expect(newBody).toContain('Источники: [«Погода и климат»](https://pogodaiklimat.ru/climate/32583.htm) для Петропавловска-Камчатского и [Википедия](https://ru.wikipedia.org/wiki/Эссо) для Эссо.');
    // Строка под таблицей без сносок [n]: их inline-block отрывал запятую и точку.
    const srcLine = newBody.split('\n').find((l) => l.startsWith('Источники:'))!;
    expect(srcLine).not.toMatch(/\[\d+\]/);
    // Список источников статьи по-прежнему содержит пункты 27 и 28.
    expect(sql).toContain('27. «Погода и климат»');
    expect(sql).toContain('28. Википедия, «Эссо»');
    expect(newBody.indexOf('Источники: [«Погода и климат»]')).toBeGreaterThan(newBody.indexOf('| Март |'));
  });

  it('вводная называет средние многолетние температуры, ссылки на прогноз сохранены', () => {
    expect(newBody).toContain('Средние многолетние температуры с декабря по март (не прогноз):');
    expect(newBody).not.toContain('Средняя температура зимних месяцев:');
    for (const h of ['/weather/avachinsky', '/weather/mutnovsky', '/weather/esso']) expect(newBody).toContain(h);
  });

  it('число и °C связаны неразрывным пробелом', () => {
    const cells = newBody.split('\n').filter((l) => /^\| (Декабрь|Январь|Февраль|Март) \|/.test(l));
    expect(cells).toHaveLength(4);
    for (const l of cells) {
      expect(l).not.toMatch(/ °C/);
      expect(l.match(/\u00a0°C/g)).toHaveLength(2);
    }
  });
});

describe('ArticleMarkdown: таблица температур и подсказка прокрутки', () => {
  it('таблица температур получает класс article-table-fit и <wbr> после дефиса в заголовке', () => {
    const html = render(newBody);
    expect(html).toContain('article-table-fit');
    expect(html).toContain('Петропавловск-<wbr/>Камчатский');
    expect(html.replace('<wbr/>', '')).toContain('Петропавловск-Камчатский');
  });

  it('строка источников под таблицей — обычные ссылки, без надстрочных сносок и оторванных знаков', () => {
    const html = render(newBody);
    const m = html.match(/<p[^>]*>(Источники:[\s\S]*?)<\/p>/);
    expect(m).not.toBeNull();
    const p = m![1];
    expect(p).toContain('href="https://pogodaiklimat.ru/climate/32583.htm"');
    expect(p).toContain('href="https://ru.wikipedia.org/wiki/Эссо"');
    expect(p).not.toContain('<sup');
    expect(p).not.toContain('#source-');
  });

  it('другая таблица не получает article-table-fit и <wbr>', () => {
    const html = render('| Откуда | Куда |\n| --- | --- |\n| Петропавловск-Камчатский | Эссо |');
    expect(html).not.toContain('article-table-fit');
    expect(html).not.toContain('<wbr');
    expect(html).toContain('w-max min-w-full');
  });

  it('до измерения подсказка прокрутки скрыта, но остаётся в разметке; затемнения нет', () => {
    const html = render('| A | B |\n| --- | --- |\n| 1 | 2 |');
    expect(html).toContain('data-table-overflow="no"');
    expect(html).toMatch(/<p class="sm:hidden text-xs mb-1" hidden=""[^>]*>Таблица прокручивается вправо<\/p>/);
    expect(html).not.toContain('mask-image');
  });
});
