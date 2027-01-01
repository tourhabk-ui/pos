// @vitest-environment jsdom
/**
 * Три кластера и источник Топ-16 (#4589): цена однодневной экскурсии — из каталога,
 * месяцы рыбалки — из справочника видов, сезон и дистанция — словами источников.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { dayPriceSentence, landingWithLiveText, type LiveTourRow } from '@/lib/landings/live-text';
import { landingBySlug } from '@/lib/landings/landings';
import { fishMonthRows } from '@/lib/fish/month-rows';
import { FishMonths } from '@/components/fish/FishMonths';
import { FishPutevka } from '@/components/fish/FishPutevka';
import { FishIndexIntro } from '@/components/fish/FishIndexAbout';
import { FISH_SPECIES } from '@/lib/fish-species';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const tour = (o: Partial<LiveTourRow>): LiveTourRow => ({
  slug: 't', title: 'Экскурсия в Долину гейзеров', location_name: null, activity_type: 'helicopter',
  base_price: '97000.00', price_unit: 'per_person', duration_hours: '6', ...o,
});
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('цена однодневной экскурсии в Долину гейзеров', () => {
  it('границы — из карточек; одна цена — без «от»', () => {
    expect(plain(dayPriceSentence([tour({}), tour({ base_price: '105000' })], 'geysers')))
      .toBe('Однодневная экскурсия в каталоге Ведара сейчас стоит от 97 000 до 105 000 ₽ за человека.');
    expect(plain(dayPriceSentence([tour({})], 'geysers'))).toContain('стоит 97 000 ₽ за человека');
  });
  it('многодневный, за группу, без цены, без длительности и чужой тур в границы не входят', () => {
    const rows = [
      tour({}), tour({ base_price: '140000', duration_hours: '192' }), tour({ base_price: '500000', price_unit: 'per_group' }),
      tour({ base_price: null }), tour({ base_price: '1000', duration_hours: null }), tour({ base_price: '5000', title: 'Рыбалка' }),
    ];
    expect(plain(dayPriceSentence(rows, 'geysers'))).toContain('стоит 97 000 ₽ за человека');
  });
  it('база не ответила или туров нет — числа нет', () => {
    for (const rows of [null, []]) expect(dayPriceSentence(rows, 'geysers')).toBe('Цены смотрите в карточках туров.');
  });
  it('на посадочной цена стоит в «Коротко» и в вопросах, метки не остаются, сезон назван целиком', () => {
    const l = landingWithLiveText(landingBySlug('dolina-gejzerov-kak-popast'), [tour({})]);
    const lead = plain(l.before.split('\n')[0]);
    expect(lead).toMatch(/^\*\*Коротко\.\*\*/);
    expect(lead).toContain('97 000 ₽ за человека');
    expect(lead).toMatch(/с мая по октябрь \[8\], основной сезон — с начала июля, в мае–июне действуют ограничения/);
    expect(plain(l.after)).toMatch(/\*\*Сколько стоит экскурсия в Долину гейзеров\?\*\*\n[^\n]*97 000 ₽/);
    expect(`${l.before}${l.after}`).not.toContain('{{');
  });
});

it('медведи: дистанция 20 метров в «Коротко» — с тем же источником, что в правилах', () => {
  const l = landingBySlug('medvedi-kamchatki');
  expect(l.before.split('\n')[0]).toMatch(/не меньше 20 метров, её определяет сопровождающий сотрудник \[10\]/);
  expect(l.after).toMatch(/\n10\. Кроноцкий заповедник, правила пребывания/);
});

describe('/fish', () => {
  it('месяцы: каждый назван один раз, состав — из справочника', () => {
    const rows = fishMonthRows();
    expect(rows.flatMap((r) => Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const id of ['chavycha', 'nerka', 'kizuch', 'keta', 'paltus', 'navaga']) {
      const months = rows.filter((r) => r.fish.some((f) => f.href === `/fish/${id}`)).flatMap((r) => Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i));
      expect(months, id).toEqual([...FISH_SPECIES.find((s) => s.id === id)!.seasonMonths].sort((a, b) => a - b));
    }
  });
  it('блок отмечает нынешний месяц по Камчатке и называет путёвку', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-07-31T13:00:00Z')); // на Камчатке уже 1 августа
    const { container } = render(<FishMonths />);
    expect(container.querySelector('[aria-current]')!.textContent).toMatch(/^Август:.*кижуч/);
    expect(container.textContent).toMatch(/только в официальные сроки и по путёвке/);
  });
  it('лид помечен «Коротко.», в разделе о путёвке — видимая ссылка на инструкцию', () => {
    const intro = render(<FishIndexIntro reviewedDate="2026-12-25" />);
    expect(intro.container.querySelector('[data-lead-answer]')!.textContent).toMatch(/^Коротко\. Рыбалка на Камчатке бывает речной, морской и зимней подлёдной/);
    cleanup();
    render(<FishPutevka />);
    const link = screen.getByRole('link', { name: 'Как оформить и закрыть путёвку через Госуслуги41' });
    expect(link.getAttribute('href')).toBe('/putevka-na-rybalku-gosuslugi41');
    expect(link.closest('details')).toBeNull();
  });
});
