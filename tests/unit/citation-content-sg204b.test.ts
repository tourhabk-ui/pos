// @vitest-environment node
/**
 * Содержательные дополнения для страниц, которые ИИ цитирует реже других сайтов:
 * этапы подъёма и вид с вершины на /voshozhdenie-na-avachinskij-vulkan,
 * особенности камчатского медведя на /medvedi-kamchatki,
 * ссылки на /dolina-gejzerov-ekskursiya и список источников в миграции 1597.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { landingBySlug } from '@/lib/landings/landings';

describe('восхождение на Авачинский: этапы и вершина', () => {
  const l = landingBySlug('voshozhdenie-na-avachinskij-vulkan');
  it('добавляет этапы подъёма и вид с вершины после раздела о времени', () => {
    const time = l.before.indexOf('## Сколько времени занимает восхождение?');
    const stages = l.before.indexOf('## Как проходит подъём на Авачинский по этапам?');
    const top = l.before.indexOf('## Что видно с вершины Авачинского вулкана?');
    const season = l.before.indexOf('## Когда можно идти на Авачинский?');
    expect(time).toBeGreaterThan(-1);
    expect(stages).toBeGreaterThan(time);
    expect(top).toBeGreaterThan(stages);
    expect(season).toBeGreaterThan(top);
    for (const t of ['Около 2000 м', 'до 20 минут', '30–35°', 'лавовая пробка', 'Авачинская бухта']) {
      expect(l.before).toContain(t);
    }
  });
  it('называет Топ-16 МЧС и добавляет источник 9', () => {
    expect(l.before).toContain('Топ-16 популярных маршрутов Камчатки по данным МЧС за 2026 год [9]');
    expect(l.after).toContain('https://kamchatka-news.ru/incident/2026/12/21/91569.html');
  });
  it('не меняет title и лид', () => {
    expect(l.title).toBe('Авачинский вулкан: высота 2751 м, восхождение 2026–2027');
    expect(l.before.startsWith('**Коротко.** Высота Авачинского вулкана — 2751 м')).toBe(true);
  });
});

describe('медведи Камчатки: особенности подвида', () => {
  it('добавляет окрас, заботу о потомстве и «местных» медведей со ссылкой [4]', () => {
    const b = landingBySlug('medvedi-kamchatki').before;
    expect(b).toContain('Окрас камчатского медведя обычно чёрный, коричневый или тёмно-коричневый');
    expect(b).toContain('до 3,5 лет [4]');
    expect(b).toContain('«местных» и «пришлых»');
    expect(landingBySlug('medvedi-kamchatki').after).toContain('https://ru.wikipedia.org/wiki/Камчатский_бурый_медведь');
  });
});

describe('Долина гейзеров: ссылки дальше', () => {
  it('ведёт на страницу об отмене вертолёта и Дачные источники', () => {
    const a = landingBySlug('dolina-gejzerov-kak-popast').after;
    expect(a).toContain('(/nepogoda-otmenili-vertolet)');
    expect(a).toContain('(/places/dachnye-goryachie-istochniki)');
  });
});

describe('1597 список горячих источников', () => {
  const sql = readFileSync(join(process.cwd(), 'migrations/1597_goryachie_istochniki_summary_table.sql'), 'utf8');
  it('ставит список из фактов статьи и идемпотентна', () => {
    expect(sql).toContain('## Какие горячие источники Камчатки выбрать?');
    for (const n of ['Паратунская зона отдыха', 'Зеленовские озерки', 'Карымшинские источники', 'Налычевские термальные источники', 'Дачные горячие источники', 'Малкинские горячие источники', 'Эссовские горячие источники']) {
      expect(sql).toContain(n);
    }
    expect(sql).toContain("slug = 'goryachie-istochniki'");
    expect(sql).toContain("body NOT LIKE '%Какие горячие источники Камчатки выбрать?%'");
    expect(sql).not.toMatch(/₽/);
  });
});

describe('Долина гейзеров: как попасть — первым разделом', () => {
  it('ставит раздел «Как попасть» перед «Что такое» и добавляет порядок действий', () => {
    const b = landingBySlug('dolina-gejzerov-kak-popast').before;
    const how = b.indexOf('## Как попасть в Долину гейзеров?');
    const about = b.indexOf('## Что такое Долина гейзеров?');
    const tour = b.indexOf('## Как проходит экскурсия в Долину гейзеров?');
    expect(how).toBeGreaterThan(-1);
    expect(about).toBeGreaterThan(how);
    expect(tour).toBeGreaterThan(about);
    expect(b).toContain('Порядок действий:');
    expect(b).toContain('(/nepogoda-otmenili-vertolet)');
    expect(b).not.toContain('отменили,;');
    expect(b.startsWith('**Коротко.** Попасть в Долину гейзеров можно только на вертолёте')).toBe(true);
  });
});
