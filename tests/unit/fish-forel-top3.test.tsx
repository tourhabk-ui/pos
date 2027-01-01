import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FISH_BY_ID } from '@/lib/fish-species';
import { filterFishingToursBySeason } from '@/lib/fish/season-filter';
import { landingBySlug } from '@/lib/landings/landings';

const fishTour = vi.hoisted(() => (id: number, title: string, slug: string, season_start: string, season_end: string, named_species: string[]) => ({
  id, title, slug, season_start, season_end, named_species, base_price: 28000, duration_hours: 24, cover: null,
  operator_name: 'Камчатская рыбалка', operator_slug: 'fishingkam', operator_public: true,
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/lib/fish/fishing-tours', () => ({
  getFishingTours: async () => [
    // Порядок входа — правило 1в: здесь летний стоит раньше зимних намеренно.
    fishTour(5, 'Летняя рыбалка на чавычу и нерку', 'letnyaya-rybalka-na-chavychu-i-nerku', '2027-06-18', '2027-07-25', ['chavycha', 'nerka', 'mikizha']),
    fishTour(36, 'Зимняя рыбалка: ноябрь — январь', 'zimnyaya-rybalka-noyabr-yanvar', '2026-11-15', '2027-01-31', ['mikizha', 'forel']),
    fishTour(37, 'Зимняя рыбалка: январь — март', 'zimnyaya-rybalka-yanvar-mart', '2027-01-15', '2027-03-31', ['mikizha', 'forel']),
    fishTour(6, 'Летняя рыбалка на кижуча', 'letnyaya-rybalka-na-kizhucha', '2027-08-10', '2027-09-30', ['kizuch', 'mikizha']),
    fishTour(38, 'Зимняя рыбалка: февраль — апрель', 'zimnyaya-rybalka-fevral-aprel', '2027-02-20', '2027-04-18', ['mikizha', 'forel']),
    fishTour(9, 'Многодневный летний тур (5 дней)', 'mnogodnevnyj-letnij-tur-5-dnej', '2027-08-01', '2027-09-30', ['kizuch', 'nerka', 'mikizha']),
  ],
}));

async function renderFish(id: string) {
  const { default: Page } = await import('@/app/fish/[id]/page');
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id }) }));
}

describe('/fish/forel: усиление под топ-3 (19.12.2026)', () => {
  it('H1, проверенная латынь без Salmo trutta, 3 чипа фактов, календарь 6×2, без слова «бесплатно»', async () => {
    const html = await renderFish('forel');
    expect(html).toContain('>Форель на Камчатке</h1>');
    expect(html).toContain('Parasalmo mykiss');
    expect(html).toContain('Parasalmo cf. clarkii');
    expect(html).not.toContain('Salmo trutta');
    expect(html).not.toMatch(/бесплатн/i);

    expect(html).toContain('data-fact-chips');
    expect(html).toContain('Микижа (радужная форель)');
    expect(html).toContain('Сезон: май — сентябрь');
    expect(html).toContain('Красная книга: есть запреты');
    expect(html).toContain('fish-fact-chip-warn');

    expect(html).toContain('data-season-calendar="6x2"');
    for (const m of ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек']) {
      expect(html).toContain(`>${m}</div>`);
    }
  });

  it('блок «Какая форель водится на Камчатке» с источниками и ссылкой на /fish/mikizha', async () => {
    const html = await renderFish('forel');
    expect(html).toContain('Какая форель водится на Камчатке');
    expect(html).toContain('href="/fish/mikizha"');
    expect(html).toContain('Подробно о микиже');
    expect(html).toContain('https://ru.russiansalmon.org/map/parasalmo-mykiss/');
    expect(html).toContain('https://ru.russiansalmon.org/map/kamchatka-parasalmo-mykiss/');
    expect(html).toContain('Остроголовая форель');
    expect(html).toContain('Тигиль');
    expect(html).toContain('Крутогорова');
    expect(html).toContain('https://www.kamchatsky-krai.ru/geography/red-book-1/forel.htm');
  });

  const blockOf = (html: string) => {
    const el = document.createElement('div');
    el.innerHTML = html;
    const block = el.querySelector('#tury')!;
    const ids = (sel: string) => [...block.querySelectorAll(`${sel} [data-tour-id]`)].map((x) => Number(x.getAttribute('data-tour-id')));
    return { el, block, shown: ids('[data-tours-shown]'), hidden: ids('[data-tours-more]') };
  };
  const at = async (iso: string) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(iso));
    try { return blockOf(await renderFish('forel')); } finally { vi.useRealTimers(); }
  };
  const WINTER_NOTE = 'Отдельного тура на форель нет. Это зимние туры подлёдной рыбалки «Камчатской рыбалки»; условия ловли микижи уточняйте у оператора.';

  it('зимой видны три зимних тура, летние — под «Ещё 3 тура: летняя рыбалка»', async () => {
    const { block, shown, hidden } = await at('2027-01-01T05:00:00Z');
    expect(shown).toEqual([36, 37, 38]);
    expect(hidden).toEqual([5, 6, 9]);
    const more = block.querySelector('[data-tours-more]')!;
    expect(more.querySelector('summary')?.textContent).toBe('Ещё 3 тура: летняя рыбалка');
    expect(more.hasAttribute('open')).toBe(false);
    expect(block.querySelector('[data-tours-note]')?.textContent).toBe(WINTER_NOTE);
    expect(block.querySelector('a[href="/hub/fishing"]')?.textContent).toBe('Все рыболовные туры');
  });

  it('летом порядок обратный; граница сезона — 1 мая и 1 ноября по Камчатке', async () => {
    const may = await at('2027-04-30T12:30:00Z'); // на Камчатке уже 1 мая
    expect(may.shown).toEqual([5, 6, 9]);
    expect(may.hidden).toEqual([36, 37, 38]);
    expect(may.block.querySelector('summary')?.textContent).toBe('Ещё 3 тура: зимняя рыбалка');
    expect(may.block.querySelector('[data-tours-note]')?.textContent).toMatch(/^Отдельного тура на форель нет\. Это летние туры на лососёвых/);
    expect((await at('2027-04-30T11:30:00Z')).shown).toEqual([36, 37, 38]);
    expect((await at('2027-10-31T11:30:00Z')).shown).toEqual([5, 6, 9]);
    expect((await at('2027-10-31T12:30:00Z')).shown).toEqual([36, 37, 38]);
  });

  it('подпись и ссылка под календарём — в оба сезона; сроки — из сезонов туров', async () => {
    for (const day of ['2027-01-01T05:00:00Z', '2027-07-10T05:00:00Z']) {
      const { el } = await at(day);
      const cal = el.querySelector('[data-season-calendar]')!;
      expect(cal.querySelector('[data-calendar-tours-note]')?.textContent).toBe(
        'Этот календарь показывает основной сезон ловли форели по открытой воде. Зимние туры подлёдной рыбалки проходят в другие сроки, установленные оператором: с 15 ноября по 18 апреля.',
      );
      const link = cal.querySelector('[data-calendar-tours-link]')!;
      expect(link.textContent).toBe('Рыболовные туры «Камчатской рыбалки»');
      expect(link.getAttribute('href')).toBe('#tury');
      // Календарь остаётся календарём открытой воды: туры его не меняют.
      expect(cal.querySelectorAll('.fish-cal-cell-active')).toHaveLength(FISH_BY_ID.forel.seasonMonths.length);
    }
  });

  it('туры ниже «Путёвка и правила», размера группы нет', async () => {
    const html = await renderFish('forel');
    expect(html).not.toMatch(/Группа:\s*до/i);
    expect(html.indexOf('data-species-rules')).toBeLessThan(html.indexOf('data-topic-tours'));
  });

  it('FAQ в нативных <details> после туров + FAQPage JSON-LD + dateModified 2026-12-19', async () => {
    const html = await renderFish('forel');
    expect(html).toContain('data-species-faq');
    expect(html).toContain('<details class="fish-faq-item">');
    expect(html.indexOf('data-topic-tours')).toBeLessThan(html.indexOf('data-species-faq'));
    expect(html.indexOf('data-species-faq')).toBeLessThan(html.indexOf('Другие виды'));

    expect(html).toContain('"@type":"FAQPage"');
    expect(html).toContain('"dateModified":"2026-12-19"');
  });

  it('входящие SSR-ссылки на /fish/forel с kundzha, golets, kharius и /rybalka-na-kamchatke-tury', async () => {
    for (const id of ['kundzha', 'golets', 'kharius']) {
      const html = await renderFish(id);
      expect(html, id).toContain('href="/fish/forel"');
      expect(html, id).toContain('href="/fish/mikizha"');
    }
    const fishingGuide = landingBySlug('rybalka-na-kamchatke-gde-i-kogda-lovit');
    expect(fishingGuide.before).toContain('[Форель](/fish/forel)');
    expect(fishingGuide.before).toContain('[Микижа](/fish/mikizha)');
  });

  it('filterFishingToursBySeason отсекает зимние туры даже без дат сезона по названию', () => {
    const res = filterFishingToursBySeason(
      [
        { id: 1, slug: null, title: 'Зимняя рыбалка на корюшку', base_price: 10000, duration_hours: 8, operator_name: 'Оп', operator_slug: null, operator_public: false },
        { id: 2, slug: null, title: 'Летняя рыбалка', base_price: 20000, duration_hours: 12, operator_name: 'Оп', operator_slug: null, operator_public: false },
      ],
      FISH_BY_ID.forel.seasonMonths,
      3,
    );
    expect(res.map((t) => t.id)).toEqual([2]);
  });
});
