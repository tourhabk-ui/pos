// @vitest-environment jsdom
/**
 * «На маршруте» — прибор, а не витрина.
 *
 * Владелец 09.08: «это же навигация без связи и может спасти либо убить
 * человека». Аудит того же дня нашёл пять умолчаний, каждое из которых делает
 * экран уверенным при мёртвом датчике:
 *   1. на iOS разрешение на компас не запрашивалось (`requestPermission` не
 *      вызывался нигде) — события не приходили, `heading` навечно оставался
 *      нулём, и стрелка показывала «север» при любом повороте телефона;
 *   2. относительный `alpha` части Android выдавался за истинный азимут —
 *      флаг `absolute` не проверялся;
 *   3. `pos.timestamp` и `pos.coords.accuracy` не использовались нигде: после
 *      потери фикса экран вечно показывал последние координаты как живые, а
 *      ошибки геолокации кода 2 и 3 проходили молча;
 *   4. плашка «Онлайн • GPS активен» отчитывалась за спутники, зная только
 *      про сеть;
 *   5. переход на следующую точку срабатывал при 50 м независимо от точности
 *      фикса — при точности 300 м это уводит человека от цели.
 *
 * Тесты стерегут не вид экрана, а именно право прибора молчать и признаваться.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  fixInfo, fixLabel, figuresAreLive, canAdvanceWaypoint, readHeading,
  compassLabel, formatAge, FIX_STALE_MS, FIX_DEAD_MS, ARRIVAL_MAX_ACCURACY_M,
  fixAccuracyPlausible, GPS_ACCURACY_IMPLAUSIBLE_M,
} from '@/lib/on-route/fix-quality';

const SCREEN = readFileSync(join(process.cwd(), 'app/planning/_PlanningClient.tsx'), 'utf-8');
const NOW = 1_700_000_000_000;

describe('свежесть фикса', () => {
  it('свежий — живой, и точность названа', () => {
    const f = fixInfo(NOW - 5_000, 12, NOW);
    expect(f.state).toBe('live');
    expect(fixLabel(f)).toContain('12 м');
    expect(figuresAreLive(f)).toBe(true);
  });

  it('полминуты без сигнала — цифры ещё показываем, но говорим о возрасте', () => {
    const f = fixInfo(NOW - FIX_STALE_MS - 1, 20, NOW);
    expect(f.state).toBe('stale');
    expect(fixLabel(f)).toContain('Последний сигнал');
    expect(figuresAreLive(f)).toBe(true);
  });

  it('две минуты без сигнала — цифры объявлены устаревшими', () => {
    const f = fixInfo(NOW - FIX_DEAD_MS, 20, NOW);
    expect(f.state).toBe('dead');
    expect(fixLabel(f)).toContain('устарели');
    expect(figuresAreLive(f)).toBe(false);
  });

  it('фикса не было вовсе — так и сказано', () => {
    const f = fixInfo(null, null, NOW);
    expect(f.state).toBe('none');
    expect(fixLabel(f)).toBe('GPS не получен');
    expect(figuresAreLive(f)).toBe(false);
  });

  it('возраст читается словами', () => {
    expect(formatAge(30)).toBe('30 с');
    expect(formatAge(120)).toBe('2 мин');
    expect(formatAge(3900)).toBe('1 ч 5 мин');
    expect(formatAge(null)).toBe('—');
  });
});

describe('«мы дошли» — решение только по надёжному фиксу', () => {
  it('рядом и точность хорошая — переходим', () => {
    expect(canAdvanceWaypoint(fixInfo(NOW - 1000, 15, NOW), 0.03)).toBe(true);
  });

  it('точность хуже полусотни метров — не переходим, даже если «рядом»', () => {
    const f = fixInfo(NOW - 1000, ARRIVAL_MAX_ACCURACY_M + 1, NOW);
    expect(canAdvanceWaypoint(f, 0.01)).toBe(false);
  });

  it('фикс устарел — маршрут не двигается сам', () => {
    expect(canAdvanceWaypoint(fixInfo(NOW - FIX_STALE_MS - 1, 5, NOW), 0.01)).toBe(false);
    expect(canAdvanceWaypoint(fixInfo(null, null, NOW), 0.01)).toBe(false);
  });

  it('далеко — не переходим', () => {
    expect(canAdvanceWaypoint(fixInfo(NOW, 5, NOW), 1.2)).toBe(false);
  });
});

describe('точность в десятки километров — не GPS, а сетевой фолбэк (владелец 29.08)', () => {
  it('обычная точность GPS (даже плохая, сотни метров) — правдоподобна', () => {
    expect(fixAccuracyPlausible(15)).toBe(true);
    expect(fixAccuracyPlausible(300)).toBe(true);
    expect(fixAccuracyPlausible(GPS_ACCURACY_IMPLAUSIBLE_M)).toBe(true);
  });

  it('точность в километрах (IP/сетевая геолокация) — неправдоподобна', () => {
    // Живой скрин владельца: ±64642 м → «7921 км до точки».
    expect(fixAccuracyPlausible(64642)).toBe(false);
    expect(fixAccuracyPlausible(GPS_ACCURACY_IMPLAUSIBLE_M + 1)).toBe(false);
  });

  it('точность неизвестна — не блокируем по ней (это другой вопрос, не про точность)', () => {
    expect(fixAccuracyPlausible(null)).toBe(true);
  });

  it('экран отбрасывает неправдоподобный фикс у источника (watchPosition), не пускает его в coords', () => {
    // Проверка стоит у ИСТОЧНИКА, а не у потребителей (approach, distToNext,
    // RecoveryCard): иначе та же ложь всплыла бы в другом месте экрана.
    // Источников с 03.10 два — слежение и первая точка без ожидания
    // спутников (seedFix, tests/unit/field-first-fix.test.ts), — и у
    // КАЖДОЙ установки coords проверка обязана стоять в том же колбэке.
    const setCoordsAts = [...SCREEN.matchAll(/setCoords\(/g)].map((m) => m.index ?? 0);
    expect(setCoordsAts).toHaveLength(2);
    for (const at of setCoordsAts) {
      const cbStart = Math.max(SCREEN.lastIndexOf('pos => {', at), SCREEN.lastIndexOf('const seedFix = (pos', at));
      expect(cbStart).toBeGreaterThan(0);
      expect(SCREEN.slice(cbStart, at)).toContain('fixAccuracyPlausible(pos.coords.accuracy)');
    }
    const watchAt = SCREEN.indexOf('geoWatch.watchPosition(');
    const setCoordsAt = SCREEN.indexOf('setCoords(', watchAt);
    const guardAt = SCREEN.indexOf('fixAccuracyPlausible(pos.coords.accuracy)', watchAt);
    expect(watchAt).toBeGreaterThan(0);
    expect(guardAt).toBeGreaterThan(watchAt);
    expect(guardAt).toBeLessThan(setCoordsAt);
  });
});

describe('компасу верим только там, где азимут привязан к земле', () => {
  it('iOS webkitCompassHeading — истинный север', () => {
    expect(readHeading({ webkitCompassHeading: 123 })).toEqual({ heading: 123, state: 'ok' });
  });

  it('alpha с флагом absolute — истинный север', () => {
    const r = readHeading({ alpha: 90, absolute: true });
    expect(r).toEqual({ heading: 270, state: 'ok' });
  });

  it('alpha без флага — НЕ азимут: помечаем неподтверждённым', () => {
    expect(readHeading({ alpha: 90 })?.state).toBe('unconfirmed');
    expect(readHeading({ alpha: 90, absolute: false })?.state).toBe('unconfirmed');
  });

  it('событие земной системы координат подтверждает азимут даже без флага', () => {
    // Chrome на части Android не ставит `absolute` в самом
    // deviceorientationabsolute. Гарантия здесь — тип события, а не флаг.
    expect(readHeading({ alpha: 90 }, true)).toEqual({ heading: 270, state: 'ok' });
  });

  it('пустое событие не даёт направления вовсе', () => {
    expect(readHeading({})).toBeNull();
    expect(readHeading({ alpha: null })).toBeNull();
  });

  it('каждое состояние объясняется словами', () => {
    expect(compassLabel('blocked')).toContain('включите');
    expect(compassLabel('unconfirmed')).toContain('сверяйтесь с картой');
    expect(compassLabel('off')).toContain('недоступен');
  });
});

describe('экран пользуется этим, а не рисует уверенность', () => {
  it('неподтверждённая стрелка не рисуется вовсе', () => {
    // Прибор переехал в components/field/FieldCompass (приборный вид по
    // макетам FCN). Правило ужесточено 21.08: раньше неподтверждённая
    // стрелка гасла прозрачностью, но на солнце прозрачность не читается —
    // серая стрелка в абсолютном угле выглядела рабочей. Теперь угол стрелки
    // существует только при подтверждённом азимуте; без него азимут говорит
    // число (см. field-compass-honesty.test.ts).
    const C = readFileSync(join(process.cwd(), 'components/field/FieldCompass.tsx'), 'utf-8');
    expect(C).toMatch(/const trusted = state === 'ok'/);
    expect(C).toMatch(/needleAngle = trusted && targetBearing !== null/);
  });

  it('на iOS разрешение компаса запрашивается жестом', () => {
    expect(SCREEN).toMatch(/compassNeedsPermission\(\)/);
    expect(SCREEN).toMatch(/requestPermission\?\.\(\)/);
    expect(SCREEN).toMatch(/Включить/);
  });

  it('плашка сети больше не отчитывается за спутники', () => {
    expect(SCREEN).not.toMatch(/Онлайн • GPS активен/);
    expect(SCREEN).toMatch(/fixLabel\(fix\)/);
  });

  it('ошибки геолокации кода 2 и 3 больше не молчат', () => {
    expect(SCREEN).toMatch(/err\.code === 3/);
    expect(SCREEN).toMatch(/gpsMessage/);
  });

  it('возраст фикса стареет по таймеру — мёртвый GPS событий не шлёт', () => {
    expect(SCREEN).toMatch(/setNowTick\(Date\.now\(\)\)/);
  });

  it('переход точки идёт через проверку доверия, а не по одному расстоянию', () => {
    expect(SCREEN).toMatch(/canAdvanceWaypoint\(info, dist\)/);
    expect(SCREEN).not.toMatch(/dist < 0\.05 && currentWpIdx/);
  });

  it('расстояние признаётся прямой линией и гаснет на мёртвом фиксе', () => {
    expect(SCREEN).toMatch(/по прямой/);
    // Главная цифра переехала в components/field/FieldDistance (приборный
    // вид по макетам), но правило то же: мёртвый фикс не стирает число и не
    // выдаёт его за живое — цвет уходит в приглушённый.
    expect(SCREEN).toMatch(/live=\{figuresLive\}/);
    const DIST = readFileSync(join(process.cwd(), 'components/field/FieldDistance.tsx'), 'utf-8');
    // Цвета — токенами (скрин владельца 27.08: зашитый #F0F6FC на светлой
    // теме делал цифру невидимой), но правило гашения то же: живой фикс и
    // мёртвый обязаны различаться цветом.
    expect(DIST).toMatch(/p\.live \? 'var\(--text-primary\)' : 'var\(--text-muted\)'/);
  });
});

describe('экран соответствует моменту, а не отчитывается о датчиках', () => {
  it('состояний датчиков — одна строка, а не стек баннеров', () => {
    // Регресс честности из #1061: сверху вставало четыре полосы, две из них
    // про одно и то же (GPS и разрешение). Владелец 09.08 назвал это криком
    // системы о себе — и был прав.
    const banners = SCREEN.match(/borderBottom: '1px solid color-mix/g) ?? [];
    expect(banners.length).toBeLessThanOrEqual(1);
    expect(SCREEN).toMatch(/const status = useMemo/);
  });

  it('всё в порядке — строки нет вовсе', () => {
    // Тишина тоже сообщение: «иди». Постоянная зелёная плашка «сеть есть»
    // приучает не читать статусы.
    //
    // Единственный `return null` этого memo обязан идти ПОСЛЕДНИМ, после
    // всех проверок — иначе «всё хорошо» окажется молчаливым дефолтом для
    // веток, которых на момент проверки ещё не было (10-11.09: сюда
    // добавилась проверка coordIsTrustworthy — тишина не должна была
    // означать «координата подтверждена»).
    expect(SCREEN).toMatch(/if \(targetCoordSource && !coordIsTrustworthy\(targetCoordSource\)\)/);
    expect(SCREEN).toMatch(/return null;\n  \}, \[gpsError, fix, gpsMessage, coarseFixAccuracy, isOffline, compassState, waypoints, currentWpIdx, lineFidelity\]\)/);
    expect(SCREEN).not.toMatch(/'Сеть есть'/);
  });

  it('без маршрута — выбор цели вместо приборной панели с нулями (destination-first, 27.08)', () => {
    // Правило то же, формулировка сменилась: раньше пустое состояние было
    // «Маршрут не выбран» + одна кнопка «Выбрать маршрут», открывающая
    // поиск ВНУТРИ модалки. UX-коррекция владельца сделала destination-first
    // первичным: без маршрута экран сразу показывает инструмент поиска цели
    // («Куда хотите пойти?»), а не приборы без сигнала и карточки с нулями.
    const condAt = SCREEN.indexOf('{!hasRoute && !isLoadingRoute ? (');
    expect(condAt).toBeGreaterThan(0);
    const emptyState = SCREEN.slice(condAt, SCREEN.indexOf(') : (', condAt));
    expect(emptyState).toMatch(/Куда хотите пойти\?/);
    expect(emptyState).toMatch(/renderDestinationPicker\(\)/);
    // Приборная формулировка ушла из ЭТОГО состояния — не проверяем весь
    // файл: та же фраза законно живёт у пустой полноэкранной карты
    // («карта без трека» — другой контекст, не про выбор маршрута).
    expect(emptyState).not.toMatch(/Маршрут не выбран/);
  });

  it('нули не показываются: карточки ждут живого фикса', () => {
    expect(SCREEN).toMatch(/\{figuresLive && \(/);
  });

  it('высоту показываем, только когда приёмник её дал', () => {
    // coords.altitude на многих телефонах и при Wi-Fi позиционировании
    // приходит null. Карточка «— м» в шрифте заголовка читается как поломка
    // прибора — того же класса, что и прочерк вместо расстояния выше.
    expect(SCREEN).toMatch(/\{altitude !== null && \(/);
    expect(SCREEN).not.toMatch(/'— м'/);
    // Стрелки вверх при абсолютной высоте нет: она обещает набор, которого
    // экран не считает — украшение, похожее на данные.
    expect(SCREEN).not.toMatch(/text-\[var\(--success\)\] text-base ml-0\.5">↑/);
  });

  it('нет фикса — говорим словами, а не прочерком в шрифте заголовка', () => {
    // Скрин владельца 09.08: вместо расстояния — серая полоса. Это «—»
    // размером 5xl: читается как поломка, а не как «данных пока нет».
    expect(SCREEN).toMatch(/Ждём сигнал GPS/);
    expect(SCREEN).not.toMatch(/\{distLabel \?\? '—'\}/);
    // И оценку времени без расстояния не показываем: считать нечего.
    expect(SCREEN).toMatch(/\{distLabel !== null && /);
    // Сам прибор тоже отказывается рисовать пустоту, а не полагается на
    // то, что его позовут в правильной ветке.
    const DIST = readFileSync(join(process.cwd(), 'components/field/FieldDistance.tsx'), 'utf-8');
    expect(DIST).toMatch(/if \(p\.distanceLabel === null\) return null/);
  });

  it('имя точки не дублирует название маршрута', () => {
    // «Мыс Маячный» печатался дважды: как маршрут и как следующая точка.
    expect(SCREEN).toMatch(/nextWp\.name !== activeRouteTitle/);
  });

  it('относительное событие не затирает подтверждённый азимут', () => {
    // На Android приходят ОБА события. Пока оба шли в один обработчик,
    // относительное сбивало состояние через такт, и предупреждение
    // «компас не подтверждён» висело вечно на исправном магнитометре.
    expect(SCREEN).toMatch(/sawAbsoluteRef/);
    expect(SCREEN).toMatch(/if \(sawAbsoluteRef\.current\) return;/);
    expect(SCREEN).toMatch(/'deviceorientationabsolute', handleAbsolute/);
    expect(SCREEN).toMatch(/'deviceorientation', handleRelative/);
  });

  it('кольцо сторон света замирает вместе со стрелкой', () => {
    // Скрин владельца 09.08: стрелка погашена и смотрит вверх, а кольцо
    // развёрнуто — «север справа». Один мёртвый датчик, два противоречащих
    // утверждения в одном приборе.
    const C = readFileSync(join(process.cwd(), 'components/field/FieldCompass.tsx'), 'utf-8');
    // Шкала (засечки, цифры, буквы) вращается ОДНИМ значением, и оно
    // обнуляется вместе с недоверием к датчику.
    expect(C).toMatch(/const ringRotation = trusted \? -heading : 0/);
    expect(C).toMatch(/rotate\(\$\{ringRotation\}/);
    // Второго, независимого поворота кольца в приборе нет.
    expect(C).not.toMatch(/rotate\(\$\{-heading\}/);
  });

  it('на карте рисуется настоящий трек, а не ломаная по точкам', () => {
    // Скрин владельца 09.08: «Мыс Маячный», одна точка маршрута — на карте
    // одинокий маркер и ничего больше. Трек при этом был: им рисуется схема
    // «вид сверху» на том же экране. Карта навигации без пути читается как
    // «маршрут не загрузился».
    expect(SCREEN).toMatch(/const line = track && track\.length >= 2 \? track : fallback;/);
    // Инвариант, а не буквальный список: трек обязан быть в зависимостях
    // мемо, иначе линия не перерисуется, когда трек доедет.
    expect(SCREEN).toMatch(/\}, \[track,[^\]]*\]\);/);
  });

  it('ожидание карты названо словами, а не чёрным экраном', () => {
    // Кусок leaflet грузится не мгновенно; без подписи нажатие выглядит
    // зависанием — ровно так владелец это и описал.
    expect(SCREEN).toMatch(/Загружаем карту/);
  });

  it('куска карты не греем заранее: промах прогрева отравляет модуль', () => {
    // Сборщик запоминает отвергнутое обещание динамического импорта, и после
    // неудачного прогрева нажатие на кнопку не грузит уже ничего. На маршруте
    // связь рвётся именно так, а цена промаха — чёрный экран вместо карты.
    expect(SCREEN).not.toMatch(/void import\('@\/components\/shared\/LeafletMap'\)/);
  });

  it('карта не завелась — это сказано и есть чем ответить', () => {
    const MAP = readFileSync(join(process.cwd(), 'components/shared/LeafletMap.tsx'), 'utf-8');
    // Пустой catch превращал любую неудачу загрузки в чёрный прямоугольник —
    // ответ, неотличимый от «приложение умерло».
    expect(MAP).not.toMatch(/catch\(\(\) => \{ \/\* Leaflet init failed/);
    expect(MAP).toMatch(/setInitFailed\(true\)/);
    expect(MAP).toMatch(/Карта не загрузилась/);
    expect(MAP).toMatch(/Повторить/);
  });

  it('копирайт человеческий, без разработческого жаргона', () => {
    expect(SCREEN).not.toMatch(/рельефа нет в данных маршрута/);
    expect(SCREEN).not.toMatch(/Схема точек/);
  });
});
