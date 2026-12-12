/**
 * Ширину и поля карточки места решает РАСКЛАДКА, а не каждый блок сам.
 *
 * ── Что нашлось 14.09 ─────────────────────────────────────────────────────
 *
 * Владелец сравнил карточку места с другими ресурсами: «мы очень хреного
 * выглядим». Разбор показал не вкусовое расхождение, а механическое.
 *
 * `max-w-3xl mx-auto px-4` стояло в ДЕВЯТНАДЦАТИ компонентах карточки, а
 * родитель половину из них оборачивал в такой же контейнер ещё раз. Отсюда
 * три следствия, и все видны глазом:
 *
 *  1. **Поля разной ширины.** У блока со своим контейнером внутри чужой
 *     отступ удваивался: 32 пикселя против 16 у соседа. Колонка текста
 *     «дышала» неровно сверху вниз.
 *  2. **Два блока выпадали из колонки совсем.** `PlaceCharacteristics` и
 *     `PlaceNearby` контейнера не имели вовсе и растягивались во всю ширину
 *     монитора, пока соседи стояли лентой посередине.
 *  3. **Правило, написанное двадцать раз, — это двадцать правил.** Они уже
 *     разошлись; тот же урок, что со стандартом линии (§12 CLAUDE.md) и
 *     с картой маршрута, которую три экрана рисовали трижды.
 *
 * Теперь контейнер один — в `_PlaceDetailClient`, и он же держит вторую
 * колонку «как добраться» на широком экране.
 *
 * ── Что держит сторож ─────────────────────────────────────────────────────
 *
 * Блок карточки не назначает себе ширину. Исключения — три полноширинных
 * элемента, которые по построению идут ВНЕ колонки и центруют содержимое
 * сами: герой (фото на всю ширину), липкий бар действий и баннер статуса.
 * Список исключений может только сокращаться: каждая новая запись означает
 * ещё одно место, где ширина решается заново.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const PLACES = join(ROOT, 'components', 'places');
const CLIENT = readFileSync(join(ROOT, 'app', 'places', '[id]', '_PlaceDetailClient.tsx'), 'utf-8');

/**
 * Полноширинные по построению: идут вне колонки и центруют содержимое сами.
 * Может только СОКРАЩАТЬСЯ.
 */
const FULL_BLEED = new Set([
  'PlaceHero.tsx',          // фото на всю ширину окна
  'PlaceActionBar.tsx',     // липкий бар под шапкой
  'PlaceSectionTabs.tsx',   // вкладки разделов — внутри этого же бара (PR 3)
  'PlaceRealtimeStatus.tsx', // баннер тревоги, прилипает к верху
]);

function componentFiles(): string[] {
  return readdirSync(PLACES).filter((f) => f.endsWith('.tsx'));
}

describe('блоки карточки места не решают ширину сами', () => {
  it('ни один блок колонки не назначает max-w', () => {
    const guilty = componentFiles()
      .filter((f) => !FULL_BLEED.has(f))
      .filter((f) => /max-w-(\d|xs|sm|md|lg|xl|screen|full|prose|\[)/.test(
        readFileSync(join(PLACES, f), 'utf-8'),
      ));
    expect(
      guilty,
      'ширину держит раскладка карточки (_PlaceDetailClient), а не блок: ' +
        'своя max-w здесь — это второе правило ширины, и оно разойдётся с первым',
    ).toEqual([]);
  });

  it('проверка не пустая — блоки есть', () => {
    expect(componentFiles().length).toBeGreaterThan(10);
  });
});

describe('раскладка карточки — одна и в одном месте', () => {
  it('контейнер колонки объявлен в клиенте карточки', () => {
    // Карточка v2 (макет Эскиза, 12.12): одна колонка, ширину задаёт <main>.
    expect(CLIENT).toMatch(/<main id=\{PLACE_MAIN_ID\}[^>]*className="mx-auto w-full max-w-3xl/);
  });

  it('колонка одна: пять блоков идут по порядку макета', () => {
    const order = ['data-place-block="first-screen"', 'testId="about"', 'testId="safety"', 'testId="next"', 'data-place-block="faq"']
      .map((m) => CLIENT.indexOf(m));
    for (const at of order) expect(at).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('свой путь — в блоке «О месте и как добраться», выше описания', () => {
    // Решение владельца 07.09: свой путь выше описания. В карточке v2 он —
    // цель кнопки «Навигатор» первого экрана; пока не запрошен, блок пуст.
    const about = CLIENT.indexOf('testId="about"');
    const route = CLIENT.indexOf('<PlaceOwnRoute', about);
    const desc = CLIENT.indexOf('<PlaceDescription', about);
    expect(about).toBeGreaterThan(-1);
    expect(route).toBeGreaterThan(about);
    expect(desc, 'свой путь обязан быть выше описания места').toBeGreaterThan(route);
  });

  it('свой путь не задвоен — компонент на карточке один', () => {
    // Вторая копия ради второй колонки расходится поведением: это уже
    // случалось с кнопкой SOS (#887).
    expect(CLIENT.match(/<PlaceOwnRoute\b/g)?.length ?? 0).toBe(1);
  });
});
