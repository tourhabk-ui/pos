import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'fs';
import { join } from 'path';
import { FISH_BY_ID, FISH_SPECIES } from '@/lib/fish-species';
import { FISH_SEARCH_META } from '@/lib/seo/fish-description';
import { buildPilotMarkdown } from '@/lib/seo/markdown-pages';
import { pilotMarkdownBody } from '@/lib/seo/markdown-pilot-bodies';
import { fishByMonth } from '@/lib/seo/trip-cost';
import { LANDINGS, landingBySlug } from '@/lib/landings/landings';
import { FishCalendarTable } from '@/components/fish/FishCalendarTable';
import { FISHING_SEASONS } from '@/app/hub/fishing/_FishingGuide';

describe('микижа ловится круглый год (исправление владельца 27.12.2026)', () => {
  it.each(['forel', 'mikizha'])('%s: все двенадцать месяцев', (id) => {
    expect(FISH_BY_ID[id].seasonMonths).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('страница форели, метаданные и FAQ сохраняют отметку о Красной книге', () => {
    const f = FISH_BY_ID.forel;
    const faq = f.faq!.find((q) => q.question === 'Когда сезон ловли форели (микижи) на Камчатке?')!;
    for (const text of [f.shortDesc, f.heroLead!, faq.answer, FISH_SEARCH_META.forel.description]) {
      expect(text).toMatch(/круглый год/);
      expect(text).toMatch(/зимой (— )?со льда/);
      expect(text).not.toMatch(/май–сентябрь|мая по сентябрь/);
    }
    expect(f.factChips).toContainEqual({ label: 'Красная книга: есть запреты', tone: 'warn' });
    expect(JSON.stringify(f.rulesInfo)).toContain('Красная книга России');
    expect(JSON.stringify(f.rulesInfo)).toContain('Красная книга Камчатки');
  });

  it('календари /fish, /hub/fishing и /kogda-ehat-na-kamchatku', () => {
    const table = renderToStaticMarkup(<FishCalendarTable />);
    expect(table).toContain('Круглый год, зимой — подлёдная рыбалка');
    expect(table).toContain('Красная книга');
    expect(table).not.toContain('Май — сентябрь (микижа круглый год)');
    expect(FISHING_SEASONS.find((s) => s.fish.startsWith('Микижа'))?.months).toBe(
      'круглый год, зимой — подлёдная рыбалка',
    );
    for (const [month, names] of fishByMonth(FISH_SPECIES)) {
      expect(names, String(month)).toEqual(expect.arrayContaining(['Микижа', 'Форель']));
    }
  });

  it('Markdown для агентов повторяет круглогодичный сезон', () => {
    for (const path of ['/fish', '/fish/forel']) {
      const md = buildPilotMarkdown(path)!;
      expect(pilotMarkdownBody(path)).toBe(md);
      expect(md).toContain('Круглый год, зимой — подлёдная рыбалка');
      expect(md).not.toMatch(/сезон:? май[– —-]+сентябрь/i);
    }
  });

  it('помесячные посадочные называют микижу в каждом месяце', () => {
    const monthly = LANDINGS.filter((l) => /^kamchatka-v-/.test(l.slug));
    expect(monthly).toHaveLength(12);
    for (const l of monthly) {
      const lists = [...l.before.matchAll(/По справочнику Ведара, в \S+ в сезоне ([^\n]*)/g)].map((m) => m[1]);
      expect(lists.length, l.slug).toBeGreaterThan(0);
      for (const list of lists) expect(list, l.slug).toMatch(/микиж/);
    }
    expect(landingBySlug('kamchatka-v-sentyabre').before).not.toContain('уходят нерка, горбуша и микижа');
    expect(landingBySlug('rybalka-na-kamchatke-gde-i-kogda-lovit').before).toContain(
      '| Форель (микижа) | круглый год, зимой — подлёдная рыбалка [7]',
    );
  });

  it('миграция меняет только редакционную статью', () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1662_mikizha_year_round_reki.sql'), 'utf8');
    const updates = [...sql.matchAll(/UPDATE\s+(\w+)/gi)].map((m) => m[1]);
    expect(updates).toEqual(['articles', 'articles']);
    expect(sql).toContain('круглый год, в том числе зимой со льда');
  });
});
