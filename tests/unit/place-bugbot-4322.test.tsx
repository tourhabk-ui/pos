/**
 * Ревью Cursor Bugbot к #4322 (карточка места v2): закрытие, дневной цвет,
 * предупреждения места, точное сопоставление имён, доступное имя закладки,
 * якорь «К содержанию» и подпись фото над точками галереи.
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlaceData } from '@/components/places/types';
import { placeOwnAlerts, hasRegionalAlerts, placeNameStems, placeNameMatchers, mentionsName } from '@/lib/places/place-own-alerts';
import { showAdminClosure, adminClosureReason, adminClosureUsedAlerts, placeDayNotice, CLOSURE_REASON_UNKNOWN } from '@/lib/places/place-status-view';
import { MUTNOVSKY_CLOSURE, KLYUCHEVSKOY_NOTICE } from '@/lib/routes/closures';
import { PARK_SEASON_NOTE } from '@/lib/safety/place-day-status';

vi.mock('next/dynamic', () => ({
  default: (loader: () => unknown) => {
    const name = /components\/(?:[\w-]+\/)*(\w+)\.tsx?/.exec(String(loader))?.[1] ?? 'Dynamic';
    const Stub = () => <div data-dyn={name} />;
    Stub.displayName = 'Dyn(' + name + ')';
    return Stub;
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/places' }));

beforeAll(() => {
  globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
});
afterEach(cleanup);

const read1 = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');

const fresh = () => new Date().toISOString();

const PLACE = {
  id: '4a474632-d8d6-4147-9fa1-ed149edb1a62',
  name: 'Вулкан Ключевская Сопка',
  description: null, descriptionSource: null, descriptionByModel: false, descriptionWithdrawn: false, descriptionImpression: false,
  essence: 'Действующий вулкан.', category: 'volcano', locationType: 'volcano',
  lat: 56.056, lng: 160.638, zone: 'north', district: null,
  photoUrl: null, images: [], photoCount: 0, photoAttribution: { author: 'владелец платформы', license: null, licenseUrl: null, sourceUrl: null },
  photoCredits: {}, photoRights: {},
  bestSeason: null, seasonalNotes: null, accessInfo: null, sourceUrl: null, sourceName: null,
  updatedAt: '2026-10-22T11:17:47.862Z', kuzmichReview: null, chronicle: [], coordSource: 'surveyed',
  eco: null, indigenous: null,
  safety: {
    source: 'manual', difficultyLevel: null, altitudeM: 4750, altitudeDiffM: null, distanceKm: null,
    terrainType: null, nearestMedicalKm: null, emergencyAccess: null,
    phoneRangerMches: null, satCommunicatorRequired: false, rulesRequired: null, weatherThreshold: null,
    hazardTypes: ['volcanic_gas'], capacityPerDay: null, capacityPerDaySource: null, optimalGroupSize: null,
    openFromDate: null, openToDate: null, requiredGear: [], connectivity: null, registrationRequired: true,
    medicalInfo: null,
  },
  volcanoStatus: null,
  realtime: null,
  routes: [], tours: [], toursState: 'empty',
  reviewsSummary: { total: 0, avg: null }, reviews: [], nearby: [],
} as unknown as PlaceData;

const withRealtime = (rt: Record<string, unknown>) => ({ ...PLACE, realtime: { activeAlerts: [], updatedAt: fresh(), ...rt } }) as unknown as PlaceData;

async function card(place: PlaceData, extra: Record<string, unknown> = {}) {
  const { default: PlaceDetailClient } = await import('@/app/places/[id]/_PlaceDetailClient');
  return render(<PlaceDetailClient id={place.id} slug="vulkan-klyuchevskaya-sopka" initialPlace={place} {...extra} />);
}

describe('Bugbot High: административное закрытие видно всегда', () => {
  it('showAdminClosure: красный блок нужен, когда закрыто человеком и проверенная запись не «закрыто»', () => {
    expect(showAdminClosure(true, false)).toBe(true);
    expect(showAdminClosure(true, true)).toBe(false);
    expect(showAdminClosure(false, false)).toBe(false);
  });

  it('is_open=false при записи без запрета (Ключевская): красный «Закрыто» и спокойная плашка вместе', async () => {
    expect(KLYUCHEVSKOY_NOTICE.closed).toBeFalsy();
    const { container } = await card(withRealtime({ isOpen: false, status: 'red', alertMessage: 'Закрыто приказом дирекции' }), { closure: KLYUCHEVSKOY_NOTICE });
    const red = container.querySelector('[data-place-closure="closed"]')!;
    expect(red).not.toBeNull();
    expect(red.textContent).toContain('Закрыто приказом дирекции');
    expect(container.querySelector('[data-place-closure="notice"]')).not.toBeNull();
  });

  it('проверенное закрытие + is_open=false: красный блок один, без второго такого же', async () => {
    const { container } = await card(withRealtime({ isOpen: false, status: 'red' }), { closure: MUTNOVSKY_CLOSURE });
    expect(container.querySelectorAll('[data-place-closure="closed"]').length).toBe(1);
  });
});

describe('Bugbot High: свежий красный/жёлтый день места показывается', () => {
  it('цвет дала сводка КФ ЕГС — плашка называет её, а не KVERT (#4542)', () => {
    const kfegs = placeDayNotice({ level: 'red', reason: 'volcano_kfegs' }, { ownAlerts: [], volcanoColor: 'yellow' })!;
    expect(kfegs.lines.join(' ')).toContain('по сводке КФ ЕГС РАН');
    expect(kfegs.lines.join(' ')).not.toContain('KVERT');
    // Краевая тревога рядом причину не подменяет.
    const yellow = placeDayNotice({ level: 'yellow', reason: 'volcano_kfegs' }, { ownAlerts: [], activeAlerts: ['Штормовое предупреждение'] })!;
    expect(yellow.lines.join(' ')).toContain('по сводке КФ ЕГС РАН');
    const kvert = placeDayNotice({ level: 'yellow', reason: 'volcano_kvert' }, { ownAlerts: [] })!;
    expect(kvert.lines.join(' ')).toContain('по данным KVERT.');
  });

  it('placeDayNotice: только красный и жёлтый дают плашку', () => {
    expect(placeDayNotice({ level: 'green' }, { ownAlerts: [] })).toBeNull();
    expect(placeDayNotice({ level: 'unknown' }, { ownAlerts: [] })).toBeNull();
    expect(placeDayNotice({ level: 'closed' }, { ownAlerts: [] })).toBeNull();
    expect(placeDayNotice({ level: 'red' }, { ownAlerts: [] })?.tone).toBe('red');
    expect(placeDayNotice({ level: 'yellow' }, { ownAlerts: [] })?.tone).toBe('yellow');
  });

  it('межсезонное закрытие троп парка — название и пояснение парка', () => {
    const n = placeDayNotice({ level: 'yellow', parkSeason: true }, { ownAlerts: [] })!;
    expect(n.title).toMatch(/Тропы парка закрыты/);
    expect(n.lines).toContain(PARK_SEASON_NOTE);
  });

  it('без причины и без своих строк — честная фраза и ссылка в сводку', () => {
    const n = placeDayNotice({ level: 'red' }, { ownAlerts: [] })!;
    expect(n.lines.length).toBe(1);
    expect(n.toSvodka).toBe(true);
    expect(placeDayNotice({ level: 'red' }, { ownAlerts: ['Вулкан Ключевская Сопка: не приближаться'] })!.toSvodka).toBe(false);
  });

  it('красный день без названия места в тексте предупреждений — плашка показывает реальную краевую причину и ссылку в сводку', async () => {
    const { container } = await card(withRealtime({ isOpen: true, status: 'red', reason: 'regional_ban', activeAlerts: ['Лавинная опасность в горах Камчатки', 'Мощный циклон 19–21 декабря'] }));
    const n = container.querySelector('[data-place-day-notice="red"]')!;
    expect(n).not.toBeNull();
    expect(n.textContent).toContain('Экстренное предупреждение МЧС по краю');
    expect(n.textContent).toContain('Лавинная опасность в горах Камчатки');
    expect(n.textContent).not.toContain('Причину пересчёт не записал');
    expect(n.querySelector('a[href="/svodka"]')).not.toBeNull();
  });

  it('жёлтый день от краевого предупреждения МЧС — честный заголовок, 1–2 строки и ссылка /svodka', async () => {
    const { container } = await card(withRealtime({
      isOpen: true,
      status: 'yellow',
      reason: 'regional_mchs',
      activeAlerts: ['Камчатка под влиянием циклона', 'Росгидромет: ветер — оранжевый уровень', 'Третья строка не должна попадать'],
    }));
    const n = container.querySelector('[data-place-day-notice="yellow"]')!;
    expect(n).not.toBeNull();
    expect(n.textContent).toContain('По краю действует предупреждение МЧС');
    expect(n.textContent).toContain('Камчатка под влиянием циклона');
    expect(n.textContent).toContain('Росгидромет: ветер — оранжевый уровень');
    expect(n.textContent).not.toContain('Третья строка не должна попадать');
    expect(n.textContent).not.toContain('Причину пересчёт не записал');
    expect(n.querySelector('a[href="/svodka"]')).not.toBeNull();
  });

  it('red:regional_ban показывается даже при наличии более слабых локальных ownAlerts', () => {
    const n = placeDayNotice(
      { level: 'red', reason: 'regional_ban' },
      {
        ownAlerts: ['Вулкан Авачинский: мелкий ремонт указателя'],
        activeAlerts: ['Вулкан Авачинский: мелкий ремонт указателя', 'Лавинная опасность в горах Камчатки'],
      },
    )!;
    expect(n.tone).toBe('red');
    expect(n.title).toBe('Экстренное предупреждение МЧС по краю');
    expect(n.lines.join(' ')).toContain('Горный или лавиноопасный маршрут');
    expect(n.lines).toContain('Лавинная опасность в горах Камчатки');
    expect(n.toSvodka).toBe(true);
  });

  it('red:regional_critical не приписывает цунами — показывает реальные строки тревоги и ссылку на /svodka', () => {
    const n = placeDayNotice(
      { level: 'red', reason: 'regional_critical' },
      { ownAlerts: [], activeAlerts: ['Росгидромет: ураганный ветер — красный уровень'] },
    )!;
    expect(n.tone).toBe('red');
    expect(n.title).toBe('Экстренное предупреждение МЧС по краю');
    expect(n.lines).toEqual(['Росгидромет: ураганный ветер — красный уровень']);
    expect(n.lines.join(' ')).not.toMatch(/цунами/i);
    expect(n.toSvodka).toBe(true);
  });

  it('зелёный день при краевых сводках — без плашки дня и без регионального шума (правило 12.12)', async () => {
    const { container } = await card(withRealtime({
      isOpen: true,
      status: 'green',
      activeAlerts: ['Росгидромет: ветер — жёлтый уровень (юг края)'],
    }));
    expect(container.querySelector('[data-place-day-notice]')).toBeNull();
    expect(container.textContent).not.toContain('Росгидромет: ветер');
  });

  it('жёлтый от парка — плашка с закрытием троп', async () => {
    const { container } = await card(withRealtime({ isOpen: true, status: 'yellow', reason: 'park_season' }));
    expect(container.querySelector('[data-place-day-notice="yellow"]')?.textContent).toContain('Тропы парка закрыты на межсезонье');
  });

  it('зелёный, устаревший пересчёт и закрытое место плашки дня не дают', async () => {
    for (const rt of [
      { isOpen: true, status: 'green' },
      { isOpen: true, status: 'red', updatedAt: '2020-01-01T00:00:00Z' },
      { isOpen: false, status: 'red' },
    ]) {
      const { container } = await card(withRealtime(rt));
      expect(container.querySelector('[data-place-day-notice]')).toBeNull();
      cleanup();
    }
  });
});

describe('Bugbot Medium: закрытое место не прячет свои предупреждения', () => {
  it('adminClosureReason: запись человека → предупреждения места → «не записана»', () => {
    expect(adminClosureReason('  Закрыто приказом ', ['Х'])).toBe('Закрыто приказом');
    expect(adminClosureReason(null, ['Вулкан А: не приближаться', 'Вулкан А: газ'])).toBe('Вулкан А: не приближаться; Вулкан А: газ');
    expect(adminClosureReason(null, [])).toBe(CLOSURE_REASON_UNKNOWN);
    expect(adminClosureReason('', [])).toBe(CLOSURE_REASON_UNKNOWN);
  });

  it('is_open=false без записи причины: причина — предупреждение этого места, а не «не записана»', async () => {
    const { container } = await card(withRealtime({ isOpen: false, status: 'red', alertMessage: null, activeAlerts: ['Вулкан Ключевская Сопка: не приближаться', 'Метель в районе'] }));
    const block = container.querySelector('[data-place-closure="closed"]')!;
    expect(block.textContent).toContain('Вулкан Ключевская Сопка: не приближаться');
    expect(block.textContent).not.toContain('Причина не записана');
    expect(block.textContent).not.toContain('Метель');
  });

  it('при записи причины своё предупреждение остаётся в «Опасности и связь»', async () => {
    const { container } = await card(withRealtime({ isOpen: false, status: 'red', alertMessage: 'Закрыто приказом', activeAlerts: ['Вулкан Ключевская Сопка: не приближаться'] }));
    expect(container.querySelector('#place-safety [data-place-own-alerts]')?.textContent).toContain('Вулкан Ключевская Сопка: не приближаться');
  });
});

describe('Bugbot Medium: имена в сводках — целыми словами', () => {
  const m = (name: string, linked?: string) => [...placeNameMatchers(name), ...placeNameMatchers(linked)];

  it('основы: без падежных обрубков, родовые слова отброшены в любом падеже', () => {
    expect(placeNameStems('Вулкан Мутновский')).toEqual(['мутновск']);
    expect(placeNameStems('Вулкан Ключевская Сопка')).toEqual(['ключевск']);
    expect(placeNameStems('Озеро')).toEqual([]);
    expect(placeNameStems('Лавовые пещеры вулкана Горелый')).toEqual(['горел']);
    expect(placeNameStems('Вид на сопку Острая')).toEqual(['остр']);
    expect(placeOwnAlerts(['Сопка Острая: закрыта', 'Остро стоит вопрос'], 'Вид на сопку Острая')).toEqual(['Сопка Острая: закрыта']);
    expect(placeNameStems('Камень')).toEqual(expect.arrayContaining(['камен', 'камн']));
    expect(placeNameStems('Долина Камня')).toEqual(expect.arrayContaining(['камн', 'камен']));
  });

  it('«ключевой» и «камера» — не Ключевской и не Камень', () => {
    const regional = ['Ключевой фактор — штормовой ветер', 'Камера наблюдения в районе недоступна', 'Каменистые участки скользкие', 'Ключи от кордона у егеря'];
    expect(placeOwnAlerts(regional, 'Вулкан Ключевская Сопка')).toEqual([]);
    expect(placeOwnAlerts(regional, 'Вулкан Камень')).toEqual([]);
    expect(hasRegionalAlerts(regional, 'Вулкан Ключевская Сопка')).toBe(true);
    expect(placeOwnAlerts(['Ключевской: код оранжевый'], 'Вулкан Ключевская Сопка', 'Ключевской')).toEqual(['Ключевской: код оранжевый']);
  });

  it('родовое слово названия («вулкан», «сопка») не делает любую сводку про вулкан своей', () => {
    expect(placeOwnAlerts(['Вулкан Авачинский: код жёлтый', 'Сопка Вилючинская закрыта'], 'Лавовые пещеры вулкана Горелый')).toEqual([]);
    expect(placeOwnAlerts(['Сопка Вилючинская закрыта'], 'Вид на сопку Острая')).toEqual([]);
    expect(placeOwnAlerts(['Вулкан Горелый: не приближаться'], 'Лавовые пещеры вулкана Горелый')).toEqual(['Вулкан Горелый: не приближаться']);
  });

  it('«Камчатский» — не название места: краевые сводки не становятся «своими»', () => {
    const krai = ['Штормовое предупреждение по Камчатскому краю', 'В Камчатском крае ожидается метель', 'Камчатка: сильный ветер'];
    for (const name of ['Природный парк Южно-Камчатский', 'Камчатский камень', 'Вид на Петропавловск-Камчатский']) {
      expect(placeOwnAlerts(krai, name)).toEqual([]);
      expect(hasRegionalAlerts(krai, name)).toBe(true);
    }
    // Сам составной название — по-прежнему своё.
    expect(placeOwnAlerts(['Южно-Камчатский парк: тропы закрыты'], 'Природный парк Южно-Камчатский')).toEqual(['Южно-Камчатский парк: тропы закрыты']);
  });

  it('«Горелый» — не глагол «горел/горела/горело/горели»', () => {
    const fire = ['Горел сухой кустарник у трассы', 'В районе горела трава', 'Горело здание', 'Горели торфяники'];
    expect(placeOwnAlerts(fire, 'Вулкан Горелый')).toEqual([]);
    expect(placeOwnAlerts(['На Горелом повышена активность', 'Горелая сопка: пепел', 'у Горелого вулкана'], 'Вулкан Горелый').length).toBe(3);
  });

  it('«Камень» — не камни, но Камня/Камню/Камне — место', () => {
    const rocks = ['На тропе камни и осыпи', 'Падение камней возможно', 'Обходите камнями', 'Скользкие камнях'];
    expect(placeOwnAlerts(rocks, 'Вулкан Камень')).toEqual([]);
    expect(placeOwnAlerts(rocks, 'Долина Камня')).toEqual([]);
    for (const txt of ['У вулкана Камень повышена активность', 'Склоны Камня закрыты', 'Подъём на Камне запрещён']) {
      expect(placeOwnAlerts([txt], 'Вулкан Камень')).toEqual([txt]);
      expect(placeOwnAlerts([txt], 'Долина Камня')).toEqual([txt]);
    }
  });

  it('падежи названия узнаются', () => {
    expect(mentionsName('Подъём на Ключевскую сопку запрещён', m('Вулкан Ключевская Сопка'))).toBe(true);
    expect(mentionsName('Выброс пепла у Ключевского вулкана', m('Ключевской'))).toBe(true);
    expect(mentionsName('Мутновском: не приближаться', m('Вулкан Мутновский'))).toBe(true);
    expect(mentionsName('Камень упал на тропу', [])).toBe(false);
  });
});

describe('Bugbot Medium: плашка дня называет только известную причину', () => {
  it('вулкан без повышенного кода KVERT — не приписываем уровень шкалам вулкана и не показываем заглушку', () => {
    const n = placeDayNotice({ level: 'yellow' }, { ownAlerts: [], isVolcano: true })!;
    expect(n.lines.join(' ')).not.toMatch(/шкал/);
    expect(n.lines.join(' ')).not.toContain('Причину пересчёт не записал');
    expect(n.toSvodka).toBe(true);
  });
  it('код KVERT назван словом', () => {
    const n = placeDayNotice({ level: 'red' }, { ownAlerts: [], isVolcano: true, volcanoColor: 'orange' })!;
    expect(n.lines.join(' ')).toContain('Код вулкана KVERT — оранжевый');
  });
  it('без своих строк и без краевых алертов — без догадок про шкалы и без заглушки «Причину пересчёт не записал»', () => {
    // Привязка к вулкану сама по себе не доказывает, что уровень подняли его шкалы.
    const linked = placeDayNotice({ level: 'yellow' }, { ownAlerts: [], linkedVolcanoes: 'Авачинский' })!.lines.join(' ');
    expect(linked).not.toMatch(/шкал/);
    expect(linked).not.toContain('Причину пересчёт не записал');
    const n = placeDayNotice({ level: 'yellow' }, { ownAlerts: [] })!;
    expect(n.lines.join(' ')).not.toContain('Причину пересчёт не записал');
    expect(n.toSvodka).toBe(true);
  });
});

describe('Bugbot Low: причина закрытия не съедает чужие строки', () => {
  it('adminClosureUsedAlerts: без записи человека — ровно первые три, с записью — ни одной', () => {
    const al = ['Вулкан А: 1', 'Вулкан А: 2', 'Вулкан А: 3', 'Вулкан А: 1'.slice(0, 8)];
    expect(adminClosureUsedAlerts(null, al)).toEqual(al.slice(0, 3));
    expect(adminClosureUsedAlerts('Закрыто', al)).toEqual([]);
  });

  it('четвёртое предупреждение, текст которого — часть склеенной причины, остаётся в блоке опасностей', async () => {
    const alerts = ['Вулкан Ключевская Сопка: газ', 'Вулкан Ключевская Сопка: пепел', 'Вулкан Ключевская Сопка: не приближаться', 'Вулкан Ключевская Сопка'];
    const { container } = await card(withRealtime({ isOpen: false, status: 'red', alertMessage: null, activeAlerts: alerts }));
    const shown = container.querySelector('#place-safety [data-place-own-alerts]')!;
    expect(shown).not.toBeNull();
    expect(shown.textContent).toContain('⚠ Вулкан Ключевская Сопка');
    expect(shown.textContent).not.toContain('газ');
  });
});

describe('Bugbot Low: мелкие правки', () => {
  it('«Хочу сюда»: доступное имя совпадает с видимой надписью', async () => {
    const src = read1('components/places/PlaceActionsRow.tsx');
    expect(src).not.toMatch(/wishlistLabel/);
    expect(src).toMatch(/aria-label=\{bookmarkLabel\}/);
    expect(src).toMatch(/bookmarkLabel = fav\.localHint \? `\$\{bookmarkText\}\./);
  });

  it('main#place-content не уезжает под фиксированную шапку: scroll-mt', async () => {
    const { container } = await card(PLACE);
    const main = container.querySelector('main#place-content')!;
    expect(main.className).toMatch(/scroll-mt-\[calc\(env\(safe-area-inset-top,0px\)\+60px\)\]/);
  });

  it('подпись фото компактного героя у галереи поднята над точками листания', () => {
    const hero = read1('components/places/PlaceHero.tsx');
    expect(hero).toMatch(/isGallery \? 'bottom-7' : 'bottom-2'/);
    expect(hero).toMatch(/data-place-photo-credit/);
  });
});

describe('Bugbot, третий проход: отсылка KVERT, региональные алерты, дефисные названия', () => {
  it('код KVERT не отсылает к блоку вулкана ниже (его на карточке v2 нет) и ведёт в сводку', () => {
    for (const color of ['yellow', 'orange', 'red']) {
      const n = placeDayNotice({ level: 'red' }, { ownAlerts: [], isVolcano: true, volcanoColor: color })!;
      const text = n.lines.join(' ');
      expect(text).toContain('Код вулкана KVERT');
      expect(text).not.toMatch(/ниже|блок/);
      expect(n.toSvodka).toBe(true);
    }
    const src = readFileSync(join(process.cwd(), 'lib/places/place-status-view.ts'), 'utf8');
    expect(src).not.toContain('в блоке вулкана ниже');
  });

  it('зелёный код KVERT — не причина повышенного уровня', () => {
    const n = placeDayNotice({ level: 'yellow' }, { ownAlerts: [], isVolcano: true, volcanoColor: 'green' })!;
    expect(n.lines.join(' ')).not.toContain('KVERT');
  });

  it('без своих строк и без повышенного KVERT — нейтральное сообщение со ссылкой в сводку, без заглушки и без догадок про шкалы', () => {
    for (const extra of [{ isVolcano: true }, { linkedVolcanoes: 'Авачинский' }, {}, { isVolcano: true, volcanoColor: 'green' }]) {
      const n = placeDayNotice({ level: 'yellow' }, { ownAlerts: [], ...extra })!;
      expect(n.lines.join(' ')).not.toContain('Причину пересчёт не записал');
      expect(n.lines.join(' ')).not.toMatch(/шкал/);
      expect(n.toSvodka).toBe(true);
    }
    const src = readFileSync(join(process.cwd(), 'lib/places/place-status-view.ts'), 'utf8');
    expect(src).not.toContain('Причину пересчёт не записал');
  });

  it('повышенный код KVERT самого места: назван код вулкана', () => {
    const n = placeDayNotice({ level: 'red' }, { ownAlerts: [], isVolcano: true, volcanoColor: 'orange' })!;
    expect(n.lines.join(' ')).toContain('Код вулкана KVERT — оранжевый');
  });

  it('дефисное название узнаётся в падежах обеих частей', () => {
    const name = 'Вид на Петропавловск-Камчатский';
    for (const t of ['Петропавловск-Камчатский: штормовое предупреждение', 'В Петропавловске-Камчатском сильный ветер', 'Для Петропавловска-Камчатского объявлено предупреждение']) {
      expect(placeOwnAlerts([t], name)).toEqual([t]);
      expect(hasRegionalAlerts([t], name)).toBe(false);
    }
    expect(placeOwnAlerts(['Южно-Камчатском парке тропы закрыты'], 'Природный парк Южно-Камчатский')).toEqual(['Южно-Камчатском парке тропы закрыты']);
  });

  it('дефисное название не делает краевые сводки и чужие части своими', () => {
    const name = 'Вид на Петропавловск-Камчатский';
    const krai = ['Штормовое предупреждение по Камчатскому краю', 'В Камчатском крае ожидается метель'];
    expect(placeOwnAlerts(krai, name)).toEqual([]);
    expect(placeOwnAlerts(['Петропавловский район: метель'], name)).toEqual([]);
  });
});
