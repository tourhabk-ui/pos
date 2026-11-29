/**
 * /fish: блок «Корюшка и подлёдный лов» после «Где ловить»;
 * вид в линейку FISH_SPECIES не добавляем (новый URL не заводим).
 * Постоянный редирект /kamchatka-zimoj → /articles/zima проверяет
 * tests/unit/legacy-redirects.test.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FISH_SPECIES } from '@/lib/fish-species';
import {
  FISH_FAQ,
  FISH_SECTIONS,
  FISH_SOURCES,
  FISH_TEXT_LINKS,
  fishVisibleText,
} from '@/lib/seo/fish-page';

const SECTION_ID = 'koryushka-podledka';

function sectionById(id: string) {
  const s = FISH_SECTIONS.find((x) => x.id === id);
  if (!s) throw new Error(`нет раздела ${id}`);
  return s;
}

describe('блок корюшки на /fish', () => {
  const section = sectionById(SECTION_ID);
  const text = section.paragraphs.join('\n');
  const visible = fishVisibleText();

  it('стоит сразу после «Где ловить на Камчатке?», заголовок — не вопрос', () => {
    const ids = FISH_SECTIONS.map((s) => s.id);
    expect(ids.indexOf(SECTION_ID)).toBe(ids.indexOf('gde-lovit') + 1);
    expect(section.heading).toBe('Корюшка и подлёдный лов');
    expect(section.heading.endsWith('?')).toBe(false);
  });

  it('не заводит вид в линейку и не содержит цен', () => {
    expect(FISH_SPECIES.some((f) => /koryush|корюш/i.test(f.id) || /корюш/i.test(f.name))).toBe(false);
    expect(text).not.toMatch(/₽|руб/);
    expect(section.heading).not.toMatch(/2027|лучш/i);
  });

  it('называет оба вида по релизу КамчатНИРО и сохраняет написание «Большой Калыгирь»', () => {
    expect(text).toMatch(/корюшка азиатская зубастая/);
    expect(text).toMatch(/малоротая корюшка/);
    expect(text).toMatch(/Большой Калыгирь/);
    expect(text).toMatch(/озере Большое/);
    expect(text).toMatch(/озере Нерпичье/);
    expect(text).toMatch(/реке Ука/);
    expect(text).toMatch(/КамчатНИРО/);
    expect(FISH_SOURCES.some((s) => s.href.includes('kamniro.vniro.ru'))).toBe(true);
  });

  it('общий подлёдный сезон — по Visit Kamchatka, без приписки корюшки к этим точкам', () => {
    expect(text).toMatch(/С декабря по апрель/);
    expect(text).toMatch(/Visit Kamchatka/);
    expect(text).toMatch(/Корюшку этот обзор не называет/);
    expect(text).toMatch(/На озеро Калагирь за корюшкой мы не отправляем/);
  });

  it('таблица 6 приказа № 285: 200 штук во внутренних водах, в море — прочерк', () => {
    expect(text).toMatch(/таблице 6/);
    expect(text).toMatch(/06\.05\.2022 № 285/);
    expect(text).toMatch(/29\.01\.2026/);
    expect(text).toMatch(/200 штук во внутренних водных объектах/);
    expect(text).toMatch(/в графе внутренних морских вод и территориального моря нормы нет \(прочерк\)/);
    expect(text).toMatch(/Западно-Беринговоморской зоны/);
    expect(text).toMatch(/одинарных крючков не более 10 штук/);
    expect(text).toMatch(/пункт 64\.1/);
    expect(FISH_SOURCES.some((s) => s.href.includes('consultant.ru/document/cons_doc_LAW_418287'))).toBe(true);
  });

  it('запрет апреля–мая и озёра Нерпичье и Калагирь — только как сообщение Главрыбвода', () => {
    expect(text).toMatch(/Северо-Восточный филиал Главрыбвода 3 апреля 2026 года писал/);
    expect(text).toMatch(/кроме периода нереста в апреле–мае/);
    expect(text).toMatch(/В тексте приказа № 285 этот запрет для любительского лова на этих озёрах мы не нашли/);
    expect(FISH_SOURCES.some((s) => s.href.includes('sv.glavrybvod.ru'))).toBe(true);
  });

  it('безопасность льда — по ГУ МЧС, материал про Ивашку оговаривает форум', () => {
    expect(text).toMatch(/ГУ МЧС России по Камчатскому краю от 20 ноября 2025/);
    expect(text).toMatch(/10 см в пресной воде и 15 см в солёной/);
    expect(text).toMatch(/селе Ивашка/);
    expect(text).toMatch(/форум «Камфишинг»/);
    expect(FISH_SOURCES.some((s) => s.href.includes('41.mchs.gov.ru'))).toBe(true);
    expect(FISH_SOURCES.some((s) => s.href.includes('v-ivashke-otkrylsya-sezon-podlednogo-lova-koryushki'))).toBe(true);
  });

  it('FAQ про зиму дополнен корюшкой, ссылки блока совпадают с текстом', () => {
    const winter = FISH_FAQ.find((f) => f.question === 'Можно ли рыбачить зимой?');
    expect(winter?.answer).toMatch(/корюшку со льда/);
    expect(winter?.answer).toMatch(/Корюшка и подлёдный лов/);
    const hrefs = new Set(FISH_TEXT_LINKS.map((l) => l.href));
    expect(hrefs.has('/fish/navaga')).toBe(true);
    expect(hrefs.has('/articles/zima')).toBe(true);
    expect(hrefs.has('/hub/fishing')).toBe(true);
    for (const link of FISH_TEXT_LINKS) {
      if (
        link.href.includes('kamniro') ||
        link.href.includes('glavrybvod') ||
        link.href.includes('v-ivashke') ||
        link.href.includes('cons_doc_LAW_418287') ||
        link.href.includes('41.mchs.gov.ru') ||
        link.href === '/fish/navaga' ||
        link.href === '/articles/zima'
      ) {
        expect(visible, link.text).toContain(link.text);
      }
    }
  });
});

describe('страница /fish не обходит источники блока', () => {
  it('app/fish/page.tsx по-прежнему рендерит секции из модуля', () => {
    const page = readFileSync('app/fish/page.tsx', 'utf8');
    expect(page).toMatch(/FishIndexAbout/);
    expect(page).not.toMatch(/koryushka/);
  });
});
