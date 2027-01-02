import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HotSpringCards } from '@/components/articles/HotSpringCards';
import { WinterClothesList, WinterMonthCards } from '@/components/articles/WinterArticleBlocks';
import { FishFormats } from '@/components/fish/FishFormats';
import { AvachinskyBeforeLeaving, AvachinskyWaysTable } from '@/components/landings/AvachinskyQueueBlocks';
import { ArticleMarkdown } from '@/components/articles/ArticleMarkdown';
import { parseArticleMarkdown } from '@/lib/articles/markdown';

describe('очередь SEO-GEO, макеты Эскиза', () => {
  it('№15: ссылка на подборку и 8 карточек, пустой проезд — тире', () => {
    const html = renderToStaticMarkup(<HotSpringCards />);
    expect(html).toContain('/collections/goryachie-istochniki');
    expect(html.match(/data-spring-card/g)?.length).toBe(8);
    expect(html).toContain('Дикие озерки');
    expect(html).not.toMatch(/бесплатно/i);
    expect(html).not.toMatch(/групп/i);
    expect((html.match(/esk-none/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });

  it('№17: четыре зимних месяца и одежда, без летних занятий', () => {
    const months = renderToStaticMarkup(<WinterMonthCards />);
    expect(months).toContain('Какой зимний месяц выбрать?');
    expect(months.match(/data-winter-month/g)?.length).toBe(4);
    expect(months).toContain('−5,0 °C');
    expect(months).toContain('−18,3 °C');
    expect(months).not.toMatch(/июл|август|медвед/i);
    const clothes = renderToStaticMarkup(<WinterClothesList />);
    expect(clothes).toContain('Что надеть на Камчатке зимой?');
    expect(clothes).toContain('/chto-vzyat-s-soboj-na-kamchatku#chto-vzyat-zimoj');
  });

  it('№68: три формата', () => {
    const html = renderToStaticMarkup(<FishFormats />);
    expect(html).toContain('Три формата рыбалки');
    expect(html).toContain('Подлёдный лов');
    expect(html).toContain('#gde-lovit');
    expect(html).toContain('#kak-dobratsya');
    expect(html).toContain('#koryushka-podledka');
  });

  it('№70: таблица и список перед выходом', () => {
    const table = renderToStaticMarkup(<AvachinskyWaysTable />);
    expect(table).toContain('Способ добраться');
    expect(table).toContain('Условия');
    const list = renderToStaticMarkup(<AvachinskyBeforeLeaving />);
    expect(list).toContain('Что сделать перед выходом?');
    expect(list).toContain('#nuzhno-li-razreshenie');
    expect(list).toContain('/svodka');
  });

  it('№15 и №17 вставляются в разметку статьи', () => {
    const springs = parseArticleMarkdown('## Какие горячие источники Камчатки выбрать?\n\n- Паратунская зона отдыха\n\nПодробности о каждом месте — в разделах ниже.');
    const html = renderToStaticMarkup(<ArticleMarkdown blocks={springs} slug="goryachie-istochniki" />);
    expect(html).toContain('data-spring-card');
    expect(html).toContain('Подробности о каждом месте');

    const zima = parseArticleMarkdown('## Стоит ли ехать на Камчатку зимой?\n\nДа.\n\n## Что делать на Камчатке зимой?\n\nСнегоходы.\n\n## Какие риски у зимней поездки?\n\nЛавины.');
    const winter = renderToStaticMarkup(<ArticleMarkdown blocks={zima} slug="zima" />);
    expect(winter.indexOf('Какой зимний месяц выбрать?')).toBeLessThan(winter.indexOf('Что делать на Камчатке зимой?'));
    expect(winter.indexOf('Что надеть на Камчатке зимой?')).toBeLessThan(winter.indexOf('Какие риски у зимней поездки?'));
    expect(winter).toContain('Лавины.');
  });
});
