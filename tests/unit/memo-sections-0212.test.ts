/**
 * Памятки на существующих страницах (02.12): медведи, аптечка, страховка.
 * Тексты — своими словами по официальным источникам; без цен, без числа людей,
 * без новых URL. Предупреждения и запреты прежних разделов не ослаблены.
 * Тест читает данные модулей и ничего не отправляет.
 */
import { describe, it, expect } from 'vitest';
import { LANDING_TEXTS } from '@/lib/landings/texts';
import { LANDING_TEXTS_BATCH3 } from '@/lib/landings/texts-batch3';
import {
  SAFETY_PAGE_DESCRIPTION,
  SAFETY_PAGE_TITLE,
  SAFETY_SECTIONS,
  SAFETY_SOURCES,
  SAFETY_TEXT_LINKS,
  SAFETY_FAQ,
} from '@/lib/seo/safety-page';

const bears = LANDING_TEXTS.find((t) => t.slug === 'medvedi-kamchatki')!;
const pack = LANDING_TEXTS_BATCH3.find((t) => t.slug === 'chto-vzyat-s-soboj-na-kamchatku')!;

/** Кусок от заголовка до следующего «## ». */
function section(text: string, heading: string): string {
  const i = text.indexOf(heading);
  expect(i, heading).toBeGreaterThanOrEqual(0);
  const rest = text.slice(i + heading.length);
  const next = rest.search(/\n## /);
  return heading + (next < 0 ? rest : rest.slice(0, next));
}

/** Без числа людей и без цен: цифры допустимы только в ссылках-сносках [n]. */
function noPeopleNoPrices(text: string) {
  const bare = text.replace(/\[\d+\]/g, '').replace(/https?:\/\/\S+/g, '');
  expect(bare).not.toMatch(/₽|руб|\bцен/i);
  expect(bare).not.toMatch(/\d+\s*(человек|чел\.|участник|турист|персон)/i);
  expect(bare).not.toMatch(/\b(группа|группой|группы)\s+(из|до)\s+\d/i);
}

/** Все сноски [n] текста есть в списке «Источники». */
function citationsResolve(whole: string) {
  const sources = whole.slice(whole.search(/\n## Источники/));
  const listed = new Set([...sources.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1])));
  const used = new Set([...whole.slice(0, whole.search(/\n## Источники/)).matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
  for (const n of used) expect(listed.has(n), `сноска [${n}]`).toBe(true);
}

describe('/medvedi-kamchatki: памятка', () => {
  const whole = `${bears.before}\n${bears.after}`;
  const memo = section(bears.after, '## Памятка: что запомнить, если идёте к медведям');

  it('раздел есть, стоит ниже блока туров (в after) и выше FAQ', () => {
    expect(bears.after.indexOf('## Памятка:')).toBeGreaterThanOrEqual(0);
    expect(bears.after.indexOf('## Памятка:')).toBeLessThan(bears.after.indexOf('## Частые вопросы'));
    expect(bears.before).not.toContain('## Памятка:');
  });

  it('опора — МЧС и Кроноцкий заповедник: сноски [1][9][10][11] из списка источников', () => {
    for (const n of [1, 9, 10, 11]) expect(memo).toContain(`[${n}]`);
    expect(whole).toContain('41.mchs.gov.ru');
    expect(whole).toContain('kronoki.ru/ru/visit/information-for-all/rules/447.html');
    citationsResolve(whole);
  });

  it('без цен и числа людей', () => noPeopleNoPrices(memo));

  it('прежние запреты и предупреждения на месте', () => {
    expect(bears.after).toContain('должна быть не меньше 20 метров');
    expect(bears.after).toContain('Не приближайтесь, не убегайте и не поворачивайтесь спиной');
    expect(bears.after).toContain('сходить с них запрещено');
    expect(bears.after).toContain('никогда не приближайтесь к медвежатам');
    expect(memo).toContain('а не замена им');
  });

  it('мета и заголовок посадочной не менялись', () => {
    expect(bears.title).toBe('Медведи Камчатки: где и когда смотреть, безопасность');
    expect(bears.h1.length).toBeGreaterThan(0);
  });
});

describe('/chto-vzyat-s-soboj-na-kamchatku: аптечка', () => {
  const whole = `${pack.before}\n${pack.after}`;
  const aid = pack.before.slice(pack.before.indexOf('### Что положить в аптечку?'), pack.before.indexOf('## Что нужно для восхождения на вулкан?'));

  it('подраздел стоит внутри «Что взять в поход?», до восхождения на вулкан', () => {
    expect(pack.before.indexOf('## Что взять в поход?')).toBeLessThan(pack.before.indexOf('### Что положить в аптечку?'));
    expect(aid.length).toBeGreaterThan(300);
  });

  it('сноски [12]–[15] объявлены в источниках, ссылки — на официальные ресурсы', () => {
    citationsResolve(whole);
    for (const n of [12, 13, 14, 15]) expect(pack.after).toMatch(new RegExp(`\\n${n}\\. `));
    expect(pack.after).toContain('visitkamchatka.ru');
    expect((pack.after.match(/41\.mchs\.gov\.ru/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('без цен, без числа людей, без названий препаратов-брендов и доз', () => {
    noPeopleNoPrices(aid);
    expect(aid).not.toMatch(/\b\d+\s*(мг|мл|таб|капсул)/i);
  });

  it('мета посадочной не менялась', () => {
    expect(pack.title).toBe('Что взять с собой на Камчатку: список вещей летом и зимой');
  });
});

describe('/safety: страховка', () => {
  const sec = SAFETY_SECTIONS.find((s) => s.id === 'strahovka')!;
  const text = sec.paragraphs.join(' ');

  it('раздел-вопрос стоит после регистрации в МЧС', () => {
    expect(sec.heading).toMatch(/\?$/);
    const ids = SAFETY_SECTIONS.map((s) => s.id);
    expect(ids.indexOf('strahovka')).toBe(ids.indexOf('mchs') + 1);
  });

  it('без цен, цифр, названий страховых; говорит про эвакуацию и не отменяет регистрацию в МЧС', () => {
    expect(text).not.toMatch(/\d/);
    expect(text).not.toMatch(/₽|руб|\bцен|лучш/i);
    expect(text).toMatch(/эвакуаци/);
    expect(text).toMatch(/не заменяет регистрацию маршрута в МЧС/);
  });

  it('ссылка и источники — на странице краевого портала и в МЧС', () => {
    expect(SAFETY_TEXT_LINKS.some((l) => l.href === 'https://visitkamchatka.ru/tourist/hiking-mountains/')).toBe(true);
    expect(text).toContain('странице портала о походах в горы');
    expect(SAFETY_SOURCES.some((s) => s.href === 'https://visitkamchatka.ru/tourist/hiking-mountains/')).toBe(true);
    expect(SAFETY_SOURCES.some((s) => s.href?.includes('registraciya-turisticheskih-grupp_'))).toBe(true);
  });

  it('title и FAQ прежние, description называет обстановку сегодня', () => {
    expect(SAFETY_PAGE_TITLE).toBe('Безопасно ли ехать на Камчатку и как снизить риски');
    expect(SAFETY_PAGE_DESCRIPTION).toBe(
      'Ехать на Камчатку можно, если учитывать медведей, погоду, вулканы, землетрясения, воду и связь. Снижение рисков, регистрация в МЧС, ЧП; обстановка сегодня.',
    );
    expect(SAFETY_FAQ.length).toBe(7);
  });
});
