/**
 * Сторож заголовка и сниппета места/маршрута из фактов (срез 02.10).
 *
 * Правило одно: в title и description попадает только то, чем карточка
 * располагает. Нет сезона — нет слова «сезон»; опасности из шаблона — не
 * факт; очерк добирает остаток, а не ведёт.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import {
  placeTitle, placeTitleTopics, placeTitleName, placeDescription, placeEssenceDefinesName,
  placeEntityDescription, isPlaceServiceSnippet,
  routeDescription, routeFactsLine,
  PLACE_TITLE_FALLBACK, PLACE_DESCRIPTION_MIN, type PlaceMetaFacts,
} from '@/lib/seo/place-meta';
import { TITLE_LIMIT, BRAND_SUFFIX } from '@/lib/seo/title-fit';
import { META_DESCRIPTION_MAX } from '@/lib/seo/meta-description';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

const geysers: PlaceMetaFacts = {
  name: 'Долина гейзеров',
  typeLabel: 'гейзер',
  zone: 'Кроноцкий заповедник',
  bestSeason: 'июль – сентябрь',
  altitudeM: 450,
  hazardsRecorded: true,
  registrationRequired: true,
  isOpen: null,
  essence: 'Я спускался в каньон по деревянным настилам, и пар стоял стеной. Одно из крупнейших гейзерных полей мира.',
};

describe('заголовок места — из ответов карточки', () => {
  it('сезон и опасности записаны — хвост называет все три ответа', () => {
    expect(placeTitleTopics(geysers)).toEqual(['как добраться', 'сезон', 'опасности']);
    expect(placeTitle(geysers)).toBe('Долина гейзеров: как добраться, сезон, опасности');
  });

  it('нет сезона и опасностей — только «как добраться»; ничего не выдумано', () => {
    const bare = { ...geysers, bestSeason: null, hazardsRecorded: false, registrationRequired: false };
    expect(placeTitle(bare)).toBe('Долина гейзеров: как добраться');
    expect(placeTitle(bare)).not.toContain('сезон');
  });

  it('регистрация в МЧС без записанных опасностей — тоже «опасности»', () => {
    expect(placeTitleTopics({ bestSeason: null, hazardsRecorded: false, registrationRequired: true })).toContain('опасности');
  });

  it('к месту есть туры — «туры» первым словом хвоста (план продвижения 10.11)', () => {
    const withTours = { ...geysers, toursCount: 3 };
    expect(placeTitleTopics(withTours)).toEqual(['туры', 'как добраться', 'сезон', 'опасности']);
    expect(placeTitle(withTours)).toBe('Долина гейзеров: туры, как добраться, сезон, опасности');
    expect(placeTitle({ ...withTours, bestSeason: null, hazardsRecorded: false, registrationRequired: false }))
      .toBe('Долина гейзеров: туры, как добраться');
  });

  it('туров нет или не прочитаны — слова «туры» нет', () => {
    expect(placeTitle({ ...geysers, toursCount: 0 })).not.toContain('туры');
    expect(placeTitle({ ...geysers, toursCount: null })).not.toContain('туры');
    expect(placeTitle(geysers)).not.toContain('туры');
  });

  it('с турами и длинным именем — «туры» сохраняется, пока помещается', () => {
    const name = 'Кальдера Узон и Долина гейзеров Кроноцкий';
    const t = placeTitle({ ...geysers, name, toursCount: 2 });
    expect(t.startsWith(`${name}: туры`)).toBe(true);
    expect(t.length + BRAND_SUFFIX.length).toBeLessThanOrEqual(TITLE_LIMIT);
  });

  it('длинное имя — хвост короче, в предел выдачи укладывается', () => {
    const long = { ...geysers, name: 'Тимоновские термальные источники на реке Средняя Авача' };
    const t = placeTitle(long);
    expect(t.length + BRAND_SUFFIX.length).toBeLessThanOrEqual(Math.max(TITLE_LIMIT, long.name.length + PLACE_TITLE_FALLBACK.length + BRAND_SUFFIX.length));
    expect(t.startsWith(long.name)).toBe(true);
  });
});

describe('сниппет места — факты впереди, очерк следом', () => {
  it('тип, высота, сезон, МЧС — и только потом очерк (зона в сниппет не идёт)', () => {
    const d = placeDescription(geysers);
    expect(d.startsWith('Долина гейзеров — гейзер на Камчатке. Высота 450 м. Сезон: июль – сентябрь. Нужна регистрация в МЧС.')).toBe(true);
    expect(d.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
    expect(d).not.toMatch(/\s$/);
  });

  it('очерк не ведёт: первая фраза «Я спускался…» стоит после фактов или не стоит вовсе', () => {
    const d = placeDescription(geysers);
    expect(d.startsWith('Я спускался')).toBe(false);
  });

  it('закрыто сейчас — сказано; открыто — не обещается', () => {
    expect(placeDescription({ ...geysers, isOpen: false })).toContain('Сейчас закрыто.');
    expect(placeDescription({ ...geysers, isOpen: true })).not.toContain('открыто');
  });

  it('тип не записан — «место на Камчатке», без выдуманного типа; пустой очерк не падает', () => {
    const d = placeDescription({ ...geysers, typeLabel: 'место', zone: null, altitudeM: null, bestSeason: null, registrationRequired: false, essence: null });
    expect(d).toBe('Долина гейзеров — место на Камчатке.');
  });
});

/**
 * Очерка нет — сниппет добирается фактами карточки (14.10). У 111 мест
 * описание снято как путевая заметка (миграция 1247), и перепись 14 нашла 85
 * мест со сниппетом короче 70 знаков: «Моржовый — мыс на Камчатке, Авачинский.»
 */
describe('сниппет места без очерка — «Рядом» и координаты, ничего не сочинено', () => {
  const morzh: PlaceMetaFacts = {
    name: 'Моржовый', typeLabel: 'мыс', zone: null, bestSeason: null, altitudeM: null,
    hazardsRecorded: false, registrationRequired: false, isOpen: null, essence: null,
    lat: 52.95131, lng: 158.71249,
    nearby: [
      { name: 'Бухта Моржовая', km: 2.2 },
      { name: 'Мыс Вертикальный', km: 0.4 },
      { name: 'Вилючинский', km: 18 },
      { name: 'Мутновский', km: 31 },
    ],
  };

  it('«Рядом» — первыми тремя местами блока, с теми же километрами; сниппет не короче порога', () => {
    const d = placeDescription(morzh);
    expect(d).toBe('Моржовый — мыс на Камчатке, 8 км по прямой от Петропавловска. Рядом: Бухта Моржовая — 2 км, Мыс Вертикальный — меньше километра, Вилючинский — 18 км.');
    expect(d.length).toBeGreaterThanOrEqual(PLACE_DESCRIPTION_MIN);
    expect(d.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
  });

  it('длинные имена — столько мест, сколько помещается целиком; место не режется посередине', () => {
    const long = { ...morzh, nearby: [
      { name: 'Тимоновские термальные источники на реке Средняя Авача', km: 9 },
      { name: 'Верхне-Паратунские горячие источники у подножия Вилючинского', km: 12 },
    ] };
    const d = placeDescription(long);
    expect(d).toContain('Рядом: Тимоновские термальные источники на реке Средняя Авача — 9 км.');
    expect(d).not.toContain('Верхне-Паратунские');
    expect(d).not.toContain('…');
  });

  it('рядом никого и сниппет короче порога — координаты места; есть «Рядом» длиннее порога — без них', () => {
    expect(placeDescription({ ...morzh, nearby: [] })).toBe('Моржовый — мыс на Камчатке, 8 км по прямой от Петропавловска. Координаты: 52.9513, 158.7125.');
    expect(placeDescription(morzh)).not.toContain('Координаты');
  });

  it('координат нет — их и не пишем; очерк есть — «Рядом» и координаты не нужны', () => {
    expect(placeDescription({ ...morzh, nearby: [], lat: null, lng: null })).toBe('Моржовый — мыс на Камчатке.');
    const withEssence = placeDescription({ ...morzh, essence: 'Мыс на южном берегу Авачинского залива, место лежбищ сивучей.' });
    expect(withEssence).not.toContain('Рядом');
    expect(withEssence).not.toContain('Координаты');
  });
});

describe('сниппет маршрута — факты впереди', () => {
  const r = {
    title: 'Вулкан Горелый', zone: 'Мутновский район', distanceKm: 12, durationHours: 6.5, durationDays: null,
    elevationGainM: 700, difficulty: 'medium', season: 'summer', mchsRequired: true,
    description: 'Подъём по северному склону к кратерным озёрам. Тропа маркирована, воды по пути нет.',
  };
  it('строка фактов и регистрация в МЧС', () => {
    expect(routeFactsLine(r)).toBe('12 км · набор 700 м · 6,5 ч · сложность средняя · сезон лето');
    const d = routeDescription(r);
    expect(d.startsWith('Вулкан Горелый — маршрут, Мутновский район: 12 км')).toBe(true);
    expect(d).toContain('сложность средняя');
    expect(d).toContain('Регистрация в МЧС обязательна.');
    expect(d.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
  });
  it('многодневный — дни вместо часов; без фактов — только описание', () => {
    expect(routeFactsLine({ ...r, durationDays: 3 })).toContain('3 дн.');
    expect(routeFactsLine({ ...r, durationDays: 3 })).not.toContain('6,5 ч');
    expect(routeFactsLine({ ...r, distanceKm: 60, distanceNote: 'в одну сторону' })).toContain('60 км в одну сторону');
    expect(routeFactsLine({ ...r, distanceKm: 7.3, distanceNote: 'в обе стороны' })).toContain('7,3 км в обе стороны');
    const none = { ...r, zone: null, distanceKm: null, durationHours: null, elevationGainM: null, difficulty: null, season: null, mchsRequired: false };
    expect(routeDescription(none)).toBe('Вулкан Горелый — маршрут на Камчатке. Подъём по северному склону к кратерным озёрам. Тропа маркирована, воды по пути нет.');
  });
});

describe('связка со страницами', () => {
  it('карточка места собирает title/description из place-meta и читает факты теми же таблицами, что карточка', () => {
    const src = read('app/places/[id]/page.tsx');
    // Что заголовок карточки — это placeTitle (и без « | Ведар», когда тот не
    // помещается), проверяет вызов generateMetadata: tests/unit/seo-title-brand.
    expect(src).toContain('placeDescription(facts)');
    expect(src).toContain('placeEntityDescription({');
    expect(src).not.toContain('.slice(0, 300)');
    expect(src).not.toContain('`${typeLabel} на Камчатке`');
    expect(src).toContain('LEFT JOIN location_safety_profile sp ON sp.agent_route_id = p.ark_id');
    expect(src).toContain('LEFT JOIN location_real_time_status rs ON rs.agent_route_id = p.ark_id');
    // Опасности из шаблона — не факт (lib/safety/profile-source), как на карточке.
    expect(src).toMatch(/hazardsRecorded: hazards\.length > 0 && mayStateAsFact\(/);
    expect(src).not.toContain("fitTitle(r.name as string, [' — место на Камчатке'])");
  });

  it('карточка маршрута берёт факты из kamchatka_routes и строит сниппет из них', () => {
    const src = read('app/routes/[id]/page.tsx');
    expect(src).toContain('LEFT JOIN kamchatka_routes kr ON COALESCE(kr.ark_id, kr.id) = k.id');
    expect(src).toContain('routeDescription({');
    expect(src).toMatch(/search\?\.description \?\? \(routeDescription\(/);
    expect(src).not.toContain('const desc = metaDescription(route.description)');
  });

  it('картинка превью по умолчанию — 1200×630, и нигде не осталось квадрата героя в openGraph', () => {
    const og = read('lib/seo/og-image.ts');
    expect(og).toContain("url: DEFAULT_OG_IMAGE");
    expect(og).toMatch(/width: 1200,\s*height: 630/);
    for (const p of ['app/page.tsx', 'app/plans/[slug]/page.tsx', 'app/trip/[token]/page.tsx']) {
      expect(read(p), p).not.toContain("url: '/images/hero/hero-light.jpeg'");
    }
  });

  // 25.12 /blog объединён с /articles (слово владельца «вариант 2»): хаб
  // один, ссылки на /blog (она вела бы через 308 обратно) быть не должно.
  it('хаб статей называет своё намерение и не ссылается на объединённый с ним /blog', () => {
    const articles = read('app/articles/page.tsx');
    expect(articles).toMatch(/title: 'Справочник о Камчатке/);
    expect(articles).not.toContain('href="/blog"');
    expect(existsSync(join(process.cwd(), 'app/blog/page.tsx'))).toBe(false);
  });

  it('/safety: заголовок — вопрос, прямой ответ в серверном HTML, не в клиенте', () => {
    expect(read('app/safety/page.tsx')).toMatch(/title: SAFETY_PAGE_TITLE/);
    expect(read('app/safety/page.tsx')).toMatch(/SafetyIntro/);
    expect(read('app/safety/SafetyAbout.tsx')).toMatch(/SAFETY_PAGE_H1/);
    expect(read('app/safety/_SafetyClient.tsx')).not.toMatch(/<h1\b/);
  });
});

describe('сниппет места — очерк, который сам определяет место, ведёт описание (02.12)', () => {
  const bridge: PlaceMetaFacts = {
    name: 'Чёртов мост',
    typeLabel: 'река',
    zone: null,
    bestSeason: null,
    altitudeM: null,
    hazardsRecorded: false,
    registrationRequired: false,
    isOpen: null,
    essence:
      'Чёртов мост — переход через узкий скальный каньон реки Правая Авача в Елизовском районе. Там, где река сжата отвесными каменными стенками, через щель переброшено несколько брёвен.',
    lat: 53.4,
    lng: 157.9,
  };

  it('описание начинается очерком, а не шаблонным типом «река на Камчатке»', () => {
    const d = placeDescription(bridge);
    expect(d.startsWith('Чёртов мост — переход через узкий скальный каньон реки Правая Авача')).toBe(true);
    expect(d).not.toContain('река на Камчатке');
    expect(d.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
  });

  it('путевая заметка «Я спускался…» по-прежнему не ведёт сниппет', () => {
    expect(placeEssenceDefinesName(geysers.name, geysers.essence)).toBe('');
    expect(placeDescription(geysers).startsWith('Я спускался')).toBe(false);
  });
});

describe('заголовок места — заглавная и дальние места (02.12)', () => {
  const bare: PlaceMetaFacts = {
    name: 'вулкан Фусса',
    typeLabel: 'вулкан',
    zone: null,
    bestSeason: null,
    altitudeM: null,
    hazardsRecorded: false,
    registrationRequired: false,
    isOpen: null,
    essence: null,
  };

  it('имя с маленькой буквы в title становится с заглавной; H1-логика не в этой функции', () => {
    expect(placeTitleName('вулкан Фусса')).toBe('Вулкан Фусса');
    expect(placeTitle({ ...bare, lat: null, lng: null })).toBe('Вулкан Фусса: как добраться');
  });

  it('дальше 150 км от Петропавловска — без «как добраться»; имя уже содержит тип', () => {
    // Севернее Петропавловска, заведомо дальше порога.
    const t = placeTitle({ ...bare, lat: 56.2, lng: 158.7 });
    expect(t).toBe('Вулкан Фусса');
    expect(t).not.toContain('как добраться');
  });

  it('дальнее озеро без очерка — тип из карточки, не «как добраться»', () => {
    const t = placeTitle({
      ...bare,
      name: 'Озеро Икар',
      typeLabel: 'озеро',
      lat: 56.2,
      lng: 158.7,
    });
    expect(t).toBe('Озеро Икар');
    expect(t).not.toContain('как добраться');
  });
});

describe('JSON-LD и сниппет — свой текст места, не служебные фразы карточки', () => {
  const valley: PlaceMetaFacts = {
    name: 'Долина смерти', typeLabel: 'долина', zone: null, bestSeason: null, altitudeM: null,
    hazardsRecorded: false, registrationRequired: false, isOpen: null, essence: null,
    lat: 54.5, lng: 160.37,
    nearby: [
      { name: 'Гейзер Красный', km: 5 },
      { name: 'Долина гейзеров', km: 5 },
      { name: 'Кихпиныч', km: 5 },
    ],
  };

  it('есть описание места — оно же, до лимита, без обрыва слова и без служебных фраз', () => {
    const essence = 'Каньон с выходами газа в Кроноцком заповеднике, рядом с Долиной гейзеров и вулканом Кихпиныч. Посещение — по разрешению заповедника.';
    const d = placeEntityDescription({ ...valley, essence });
    expect(d).toBe(essence);
    expect(d.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
    expect(d.startsWith('Долина смерти —')).toBe(false);
  });

  it('длинный очерк режется по границе слова, не посередине', () => {
    const essence = 'Второе по величине пресное озеро Камчатки, глубиной до 316 метров, в Южно-Камчатском федеральном заказнике: крупнейшее в Евразии нерестилище нерки, в конце лета — больше 200 бурых медведей; посещение по разрешению Кроноцкого заповедника.';
    const d = placeEntityDescription({ ...valley, name: 'Курильское озеро', typeLabel: 'озеро', essence });
    expect(d.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
    expect(d.endsWith('…')).toBe(true);
    const head = d.slice(0, -1);
    expect(essence.startsWith(head)).toBe(true);
    expect(essence[head.length]).toBe(' ');
    expect(isPlaceServiceSnippet(d)).toBe(false);
  });

  it('своего текста нет — факты карточки и «Рядом», не «долина на Камчатке» без имени', () => {
    const d = placeEntityDescription(valley);
    expect(d.startsWith('Долина смерти — долина на Камчатке,')).toBe(true);
    expect(d).toContain('Рядом: Гейзер Красный — 5 км, Долина гейзеров — 5 км, Кихпиныч — 5 км.');
    expect(d).not.toBe('Долина на Камчатке');
    expect(d.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
  });

  it('служебные фразы координаты и предупреждений в описание не входят — берётся запас фактов', () => {
    const service = 'Откуда координата — у нас не записано: снята ли она на месте, неизвестно · Предупреждений по месту нет';
    expect(isPlaceServiceSnippet(service)).toBe(true);
    const d = placeEntityDescription({ ...valley, essence: service });
    expect(d).toBe(placeDescription(valley));
    expect(d).not.toContain('Откуда координата');
    expect(d).not.toContain('Предупреждений по месту нет');
  });

  it('посадочная строка подставляется, только если своего текста нет', () => {
    const search = 'Каньон реки Гейзерной в Кроноцком заповеднике, около 180 км к северо-востоку от Петропавловска; около 60 гейзеров. Попасть — только вертолётом в составе тура.';
    expect(placeEntityDescription(valley, { search })).toBe(search);
    const own = 'Каньон с выходами газа в Кроноцком заповеднике, рядом с Долиной гейзеров.';
    expect(placeEntityDescription({ ...valley, essence: own }, { search })).toBe(own);
  });
});

describe('очерк с именем места: граница слова и минимум сниппета (Bugbot #4097)', () => {
  const base: PlaceMetaFacts = {
    name: 'Икар', typeLabel: 'озеро', zone: null, bestSeason: null, altitudeM: null,
    hazardsRecorded: false, registrationRequired: false, isOpen: null, essence: null,
    lat: null, lng: null,
  };

  it('имя — только целым словом: «Икарский перевал…» очерком места «Икар» не считается', () => {
    expect(placeEssenceDefinesName('Икар', 'Икарский перевал ведёт к озеру с северного берега.')).toBe('');
    expect(placeEssenceDefinesName('Икар', 'Икар — озеро в кальдере, вода холодная даже летом.')).not.toBe('');
  });

  it('тип в имени — только целым словом: у «Озерки» хвост с типом остаётся', () => {
    const far = { lat: 57.5, lng: 162 };
    expect(placeTitle({ ...base, ...far, name: 'Озеро Икар' })).toBe('Озеро Икар');
    expect(placeTitle({ ...base, ...far, name: 'Озерки' })).toContain('озеро');
  });

  it('определяющий очерк короче минимума сниппета — описание из фактов', () => {
    const essence = 'Икар — озеро в кальдере вулкана.';
    // Без координат очерк один — 33 знака, меньше минимума: ведут факты.
    expect(placeDescription({ ...base, essence }).startsWith('Икар — озеро на Камчатке.')).toBe(true);
    // С расстоянием очерк дорастает до минимума и ведёт сам.
    const withKm = placeDescription({ ...base, lat: 54.5, lng: 160.37, essence });
    expect(withKm.startsWith(essence)).toBe(true);
    expect(withKm.length).toBeGreaterThanOrEqual(PLACE_DESCRIPTION_MIN);
  });
});
