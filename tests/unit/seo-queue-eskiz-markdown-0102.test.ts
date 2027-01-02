import { describe, expect, it, vi } from 'vitest';
import { landingBySlug } from '@/lib/landings/landings';
import { buildPilotMarkdown, replaceLiveMarks } from '@/lib/seo/markdown-pages';
import { pilotMarkdownBody } from '@/lib/seo/markdown-pilot-bodies';
import { hasGroupSizeText } from '@/lib/articles/no-group-size';

const db = vi.hoisted(() => ({ getArticle: vi.fn() }));
vi.mock('@/lib/articles/queries', () => ({ getArticle: db.getArticle }));

import { GET as zimaGET } from '@/app/articles/zima.md/route';
import { GET as springsGET } from '@/app/articles/goryachie-istochniki.md/route';

const springsBody = [
  '**Коротко.** Введение.',
  '',
  '## Какие горячие источники Камчатки выбрать?',
  '',
  '- Старый список',
  '',
  'Подробности о каждом месте — в разделах ниже.',
  '',
  '## Источники',
  '',
  '1. [Источник](https://example.com/spring_(1))',
].join('\n');

const winterBody = [
  '**Коротко.** Введение.',
  '',
  '## Стоит ли ехать на Камчатку зимой?',
  '',
  'Да [1].',
  '',
  '## Что делать на Камчатке зимой?',
  '',
  'Снегоходы.',
  '',
  '## Какие риски у зимней поездки?',
  '',
  'Лавины.',
  '',
  '## Источники',
  '',
  '1. [Источник](/weather/avachinsky)',
].join('\n');

function article(slug: string, body: string) {
  return { slug, title: 'Статья', body, rewrittenAt: '2026-12-01T00:00:00.000Z', sourceUrl: null };
}

describe('Markdown-копии блоков Эскиза', () => {
  it('№15: карточки горячих источников вместо прежнего списка', async () => {
    db.getArticle.mockResolvedValueOnce(article('goryachie-istochniki', springsBody));
    const res = await springsGET();
    expect(db.getArticle).toHaveBeenLastCalledWith('goryachie-istochniki');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(res.headers.get('link')).toBe('<https://vedarai.ru/articles/goryachie-istochniki>; rel="canonical"');
    const md = await res.text();
    expect(md).toContain('[Все места подборки «Горячие источники» →](https://vedarai.ru/collections/goryachie-istochniki)');
    expect(md).toContain([
      '- **[Паратунская зона отдыха](https://vedarai.ru/places/paratunskaya-zona-otdyha)**',
      '  - По прямой от города: 27 км к западу[6]',
      '  - Купание: Курортное село с лечебными термальными водами; бассейны под открытым небом[7]',
      '  - Как добраться: Около 50 минут на машине от Петропавловска-Камчатского',
      '  - [Карточка места и карта →](https://vedarai.ru/places/paratunskaya-zona-otdyha)',
    ].join('\n'));
    expect(md).toContain('[Эссовские горячие источники](https://vedarai.ru/places/essovskie-goryachie-istochniki)**\n  - По прямой от города: 324 км к северу[19]\n  - Купание: —\n  - Как добраться: —');
    expect(md.match(/Карточка места и карта →/g)).toHaveLength(8);
    expect(md).not.toContain('Старый список');
    expect(md).toContain('Подробности о каждом месте — в разделах ниже.');
    expect(md).toContain('1. [Источник](<https://example.com/spring_(1)>)');
    expect(hasGroupSizeText(md)).toBe(false);
  });

  it('№17: зимние месяцы и одежда на тех же местах, что в HTML', async () => {
    db.getArticle.mockResolvedValueOnce(article('zima', winterBody));
    const md = await (await zimaGET()).text();
    expect(md).toContain([
      '- **Декабрь**',
      '  - Петропавловск: −5,0 °C',
      '  - Эссо: −16,2 °C',
      '  - Чем заняться: горнолыжные базы, снегоходы, упряжки, подлёдная рыбалка',
      '  - [Камчатка в декабре →](https://vedarai.ru/kamchatka-v-dekabre)',
    ].join('\n'));
    expect(md).toContain('## Что надеть на Камчатке зимой?\n\nНастоящая зимняя экипировка, а не городская куртка:\n\n- непродуваемая одежда\n- термобельё\n- тёплая обувь');
    expect(md).toContain('- шапка и перчатки\n\n[Что взять зимой — полный список →](https://vedarai.ru/chto-vzyat-s-soboj-na-kamchatku#chto-vzyat-zimoj)');
    const order = ['Какой зимний месяц выбрать?', 'Что делать на Камчатке зимой?', 'Что надеть на Камчатке зимой?', 'Какие риски у зимней поездки?'];
    const positions = order.map((h) => md.indexOf('## ' + h));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(md).toContain('1. [Источник](https://vedarai.ru/weather/avachinsky)');
    expect(hasGroupSizeText(md)).toBe(false);
  });

  it('скрытая или отсутствующая статья не отдаётся', async () => {
    db.getArticle.mockResolvedValueOnce(null);
    expect((await zimaGET()).status).toBe(404);
  });

  it('№68: три формата рыбалки', () => {
    const md = pilotMarkdownBody('/fish') ?? '';
    for (const line of [
      '## Три формата рыбалки',
      '- **Река** — Быстрая — на машине, около 160 км от Петропавловска-Камчатского. Лососей ловят летом и осенью по путёвке. [Где ловить на реках →](https://vedarai.ru/fish#gde-lovit)',
      '- **Море** — Катер выходит из Авачинской бухты в залив. [Как добраться до мест рыбалки →](https://vedarai.ru/fish#kak-dobratsya)',
      '- **Подлёдный лов** — С декабря по апрель — подлёдный лов на озёрах, реках и в бухтах. [Корюшка и подлёдный лов →](https://vedarai.ru/fish#koryushka-podledka)',
    ]) expect(md).toContain(line);
    expect(md.indexOf('## Три формата рыбалки')).toBeLessThan(md.indexOf('## Какую рыбу можно поймать на Камчатке и когда?'));
  });

  it('№70: таблица способов добраться и список перед выходом', () => {
    const path = '/voshozhdenie-na-avachinskij-vulkan';
    const md = pilotMarkdownBody(path) ?? '';
    const table = [
      '### Способы добраться и условия',
      '',
      '| Способ добраться | Условия |',
      '|---|---|',
      '| Внедорожник высокой проходимости | Последние ~17 км — по сухому руслу Сухой речки с камнями, песком и промоинами. Обычная легковая машина здесь не пройдёт.[1][2] |',
      '| Однодневный тур с гидом | Трансфер на подготовленной машине из города и обратно входит в программу.[2] |',
      '| Зимой: снегоходы и вездеходы | До Авачинского перевала и скалы Верблюд. Это не пешее восхождение: пеший подъём с гидом — 1 июля — 30 сентября.[2][5] |',
      '',
      '## Насколько сложно подняться?',
    ].join('\n');
    expect(md).toContain(table);
    const checklist = [
      '## Что сделать перед выходом?',
      '',
      '1. [Оформить разрешение парка](https://vedarai.ru/voshozhdenie-na-avachinskij-vulkan#nuzhno-li-razreshenie) — маршрут на вершину в природном парке «Налычево» требует разрешения.',
      '2. [Зарегистрироваться в МЧС](https://vedarai.ru/voshozhdenie-na-avachinskij-vulkan#nuzhno-li-registrirovatsya-v-mchs) — не позднее чем за 10 рабочих дней до выхода.',
      '3. Проверить перед выходом: [Сводка дня](https://vedarai.ru/svodka) [Погода на Авачинском](https://vedarai.ru/weather/avachinsky)',
      '',
      '## Что взять с собой: снаряжение',
    ].join('\n');
    expect(md).toContain(checklist);
  });

  it('№75: обе таблицы со всеми строками, без дублирования мобильных карточек', () => {
    const path = '/kogda-ehat-na-kamchatku';
    const md = pilotMarkdownBody(path) ?? '';
    const l = landingBySlug('kogda-ehat-na-kamchatku');
    const source = replaceLiveMarks(l.before + '\n' + l.after, path);
    for (const heading of ['Какой месяц выбрать под цель поездки?', 'Что происходит на Камчатке по месяцам?']) {
      const start = source.indexOf('## ' + heading);
      expect(start).toBeGreaterThanOrEqual(0);
      const section = source.slice(start + 3).split('\n## ')[0];
      const rows = section.split('\n').filter((line) => line.startsWith('|'));
      expect(rows.length).toBeGreaterThan(5);
      for (const row of rows) {
        const absolute = row.replace(/\]\(\/(?!\/)/g, '](https://vedarai.ru/');
        expect(md).toContain(absolute);
        if (!/^\|[-\s|]+\|$/.test(row)) {
          expect(md.split(absolute).length - 1).toBe(1);
        }
      }
      expect(md.split('## ' + heading).length - 1).toBe(1);
    }
    expect(md).toBe(buildPilotMarkdown(path));
  });
});
