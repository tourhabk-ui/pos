/**
 * Сбор сигналов для вердикта: `null` — «не смогли узнать», `[]` — «узнали,
 * там пусто».
 *
 * Весь сегодняшний день был про то, как эти два состояния сливаются в одно.
 * Пустая лента читалась как «угроз нет». Плашка «Обстановка нормальная»
 * считалась из нуля данных. `catch` возвращал пустой массив, и отказ базы
 * становился неотличим от спокойного дня — а вердикт по такому входу выходит
 * зелёным, потому что ему нечего запретить.
 *
 * Здесь это проверяется без базы: запрос внедряется снаружи, и тест может
 * уронить любой из них по отдельности. Проверяется не «функция вызвалась», а
 * обещание: отказ источника НИКОГДА не выглядит как чистый день.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  collectRouteSignals, isInSeason, seasonMonthWindow, CORRIDOR_VOLCANO_KM, type QueryFn,
} from '@/lib/routes/collect-signals';
import { goVerdict, VERDICT_LABELS } from '@/lib/routes/go-verdict';
import { routeCardVerdict } from '@/lib/routes/route-card-status';

const ROUTE_ID = '00000000-0000-0000-0000-000000000001';

const ROUTE_ROW = { id: ROUTE_ID, zone: 'avacha', season: 'summer', lat: '53.25', lng: '158.83' };
const WAYPOINT_ROW = { zone: 'nalychevo', lat: '53.30', lng: '158.90' };

type Rows = Record<string, unknown[]>;

/**
 * Запрос-заглушка. Каждый источник узнаётся по своей таблице, любой из них
 * можно уронить: `throw` в `fail` — это отказ базы, а не пустой ответ.
 */
function stubQuery(rows: Partial<Rows> = {}, fail: string[] = []): QueryFn {
  return (async (sql: string) => {
    // Тревоги — первыми: с #2133 их запрос читает и kamchatka_routes
    // (park_name маршрута для закрытия парка).
    const table = sql.includes('external_alerts') ? 'alerts'
      : sql.includes('kamchatka_routes') ? 'route'
      // Закрытия тоже читают route_waypoints — узнаются по своей таблице
      // статуса раньше, чем по общей таблице связей (#2079).
      : sql.includes('location_real_time_status') ? 'closures'
      : sql.includes('route_waypoints') ? 'waypoints'
      : sql.includes('volcano_status') ? 'volcanoes'
      : 'unknown';
    if (fail.includes(table)) throw new Error(`база отказала: ${table}`);
    return { rows: rows[table] ?? [] };
  }) as QueryFn;
}

const withRoute = (extra: Partial<Rows> = {}): Partial<Rows> => ({
  route: [ROUTE_ROW], waypoints: [WAYPOINT_ROW], ...extra,
});

describe('отказ источника даёт null, а не пустоту', () => {
  it('упал запрос предупреждений — alerts === null', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute(), ['alerts']), month: 7,
    });
    expect(s.alerts).toBeNull();
    expect(s.alerts).not.toEqual([]);
  });

  it('упал запрос вулканов — volcanoes === null', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute(), ['volcanoes']), month: 7,
    });
    expect(s.volcanoes).toBeNull();
  });

  it('упал запрос самого маршрута — не знаем НИЧЕГО, что от него зависит', async () => {
    // Форма маршрута неизвестна — значит неизвестны и зоны, и коридор.
    // Подставить сюда пустые массивы значило бы сказать «узнали, там чисто».
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery({}, ['route']), month: 7,
    });
    expect(s.alerts).toBeNull();
    expect(s.volcanoes).toBeNull();
    expect(s.inSeason).toBeNull();
  });

  it('маршрута нет в базе — то же самое, а не «чистый маршрут»', async () => {
    const s = await collectRouteSignals(ROUTE_ID, { query: stubQuery({}), month: 7 });
    expect(s.alerts).toBeNull();
    expect(s.volcanoes).toBeNull();
  });

  it('любой отказ доезжает до вердикта и не даёт зелёного', async () => {
    // Главная проверка файла: отказ базы обязан быть виден человеку.
    for (const broken of ['route', 'alerts', 'volcanoes']) {
      const s = await collectRouteSignals(ROUTE_ID, {
        query: stubQuery(withRoute(), [broken]), month: 7,
      });
      const v = goVerdict(s);
      expect(v.status, `отказ «${broken}» выдал зелёный вердикт`).not.toBe('go');
      expect(v.unknown.length, `отказ «${broken}» не назван человеку`).toBeGreaterThan(0);
    }
  });
});

describe('успешный пустой ответ даёт [], а не null', () => {
  it('источники ответили, и там правда ничего нет', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute()), month: 7,
    });
    expect(s.alerts).toEqual([]);
    expect(s.volcanoes).toEqual([]);
  });

  it('такой вход — законный зелёный', async () => {
    // Обратная сторона того же различения: если всё спросили и ничего не
    // нашли, вердикт обязан быть зелёным. Вердикт, всегда одного цвета,
    // перестают читать.
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute()), month: 7,
    });
    expect(goVerdict(s).status).toBe('go');
  });
});

describe('зоны маршрута собираются из него самого и из его точек', () => {
  it('в запрос предупреждений уходят обе зоны', async () => {
    let zones: unknown = null;
    const q = (async (sql: string, params: unknown[]) => {
      if (sql.includes('external_alerts')) zones = params[0];
      return { rows: sql.includes('kamchatka_routes') ? [ROUTE_ROW]
        : sql.includes('route_waypoints') ? [WAYPOINT_ROW] : [] };
    }) as QueryFn;

    await collectRouteSignals(ROUTE_ID, { query: q, month: 7 });
    expect(zones).toEqual(expect.arrayContaining(['avacha', 'nalychevo']));
  });

  it('маршрут без зоны и без точек не роняет сбор — зоны просто пусты', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery({ route: [{ zone: null, season: null, lat: '53.2', lng: '158.8' }] }),
      month: 7,
    });
    // Зон нет — но общерегиональные предупреждения всё равно спрошены.
    expect(s.alerts).toEqual([]);
  });

  it('координат нет вовсе — коридор мерить не от чего, это незнание', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery({ route: [{ zone: 'avacha', season: null, lat: null, lng: null }] }),
      month: 7,
    });
    expect(s.volcanoes).toBeNull();
  });
});

describe('важность предупреждения не подменяется нулём', () => {
  it('пустой severity читается как «повод сказать осторожно», а не как «безопасно»', async () => {
    // `Number(null) || 0` — ровно тот дефект, который мы ловим весь день.
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute({ alerts: [{ title: 'Штормовое', severity: null }] })),
      month: 7,
    });
    expect(s.alerts?.[0].severity).toBeGreaterThanOrEqual(1);
    expect(goVerdict(s).status).not.toBe('go');
  });

  it('проставленная важность доезжает как есть', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute({
        alerts: [{ title: 'Тургруппам воздержаться от выхода', severity: 2 }],
      })),
      month: 7,
    });
    expect(goVerdict(s).status).toBe('no');
    expect(goVerdict(s).code).toBe('alert_ban');
  });
});

describe('дубли одного документа не занимают два слота', () => {
  it('копия с приклеенным куском тела схлопывается с оригиналом', async () => {
    // Настоящий случай с прода 10.08: у поста без заголовка он достраивается
    // из тела, и одна новость легла дважды — с severity 2 и 1.
    const long = 'Спасатели окажут помощь тургруппе в наведении верёвочной переправы через реку';
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute({
        alerts: [
          { title: long, severity: 2, alert_type: 'info' },
          { title: `${long} По сообщению заявителя, зарегистрирована`, severity: 1, alert_type: 'info' },
        ],
      })),
      month: 7,
    });
    expect(s.alerts).toHaveLength(1);
    // Остаётся тяжёлая копия: порядок запроса — важность, затем свежесть.
    expect(s.alerts?.[0].severity).toBe(2);
  });

  it('разные предупреждения не схлопываются', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute({
        alerts: [
          { title: 'Экстренное предупреждение: очень сильный дождь', severity: 2, alert_type: 'weather' },
          { title: 'Сохраняется риск схода оползней с вулкана Мутновского', severity: 2, alert_type: 'volcanic_eruption' },
        ],
      })),
      month: 7,
    });
    expect(s.alerts).toHaveLength(2);
  });

  it('категория доезжает до вердикта — по ней выбирается текст', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute({
        alerts: [
          { title: 'Канцелярская сводка', severity: 2, alert_type: 'info' },
          { title: 'Очень сильный дождь', severity: 2, alert_type: 'weather' },
        ],
      })),
      month: 7,
    });
    expect(s.alerts?.[0].type).toBe('info');
    expect(goVerdict(s).reason).toContain('дождь');
  });
});

describe('предупреждения 01.01.2027 (#5106, #5108)', () => {
  const SEA = 'Экстренное предупреждение на 2 января 2027 г. (ураганный ветер на акваториях)';
  const AV1 = 'О лавинной опасности, которая будет действовать на территории края со 2 по 5 января';
  const AV2 = 'Со 2 по 5 января на территории края будет действовать лавинная опасность';
  const AV3 = 'Экстренное предупреждение на 2-5 января 2027 г. (лавинная опасность)';
  const row = (title: string, alert_type: string, severity = 2) => ({ title, severity, alert_type, zonal: true });
  const signals = (alerts: unknown[]) => collectRouteSignals(ROUTE_ID, { query: stubQuery(withRoute({ alerts })), month: 7 });

  it('причина «Осторожно» — сухопутное, море стоит после; одни лавины — одной строкой', async () => {
    const s = await signals([row(SEA, 'weather'), row(AV1, 'avalanche'), row(AV2, 'avalanche'), row(AV3, 'avalanche'), row('Снег', 'weather', 1)]);
    expect(s.alerts?.map((a) => a.title)).toEqual([AV1, SEA, 'Снег']);
    expect(goVerdict(s)).toMatchObject({ status: 'caution', reason: AV1 });
  });

  it('из повторов остаётся строгая копия: прямой запрет не уступает краевой', async () => {
    const s = await signals([row(AV1, 'avalanche'), { ...row(AV2, 'avalanche'), zonal: false }]);
    expect(s.alerts).toEqual([{ title: AV2, severity: 2, type: 'avalanche', zonal: false }]);
    expect(goVerdict(s)).toMatchObject({ status: 'no', code: 'alert_ban' });
  });

  it('экстренный заголовок МЧС доезжает и через сведённый повтор; пересказ СМИ и Росгидромет — нет', async () => {
    const COMPLEX = 'Экстренное предупреждение на 2-4 января 2027 г. (комплекс метеорологических явлений)';
    const s = await signals([
      { ...row(AV1, 'avalanche'), external_id: 'max_mchs/2027-01-01/ta1' },
      { ...row(AV3, 'avalanche'), external_id: 'mchs/tb2' },
      { ...row(COMPLEX, 'weather'), external_id: 'vk_mchs/2027-01-01/tc3' },
      { ...row('Экстренное предупреждение на 5 января 2027 г. (сильный снег)', 'weather'), external_id: 'kamtoday/td4' },
      { ...row('Росгидромет: ветер — оранжевый уровень (юг края)', 'weather'), external_id: 'meteoalert/1' },
    ]);
    expect(s.alerts?.map((a) => [a.title, a.emergency])).toEqual([
      [AV1, AV3], [COMPLEX, COMPLEX],
      ['Экстренное предупреждение на 5 января 2027 г. (сильный снег)', undefined],
      ['Росгидромет: ветер — оранжевый уровень (юг края)', undefined],
    ]);
    // Копия без записанной важности стоит последней, а судится строже первой и
    // вытесняет её: экстренный заголовок переходит к ней.
    const swapped = await signals([
      { ...row(AV3, 'avalanche', 1), external_id: 'mchs/tb2' },
      { ...row(AV2, 'avalanche'), severity: null, external_id: 'max_mchs/2027-01-01/te5' },
    ]);
    expect(swapped.alerts?.map((a) => [a.title, a.emergency])).toEqual([[AV2, AV3]]);
  });

  it('объявление другого рода лавинное не вытесняет', async () => {
    const s = await signals([row(AV1, 'info'), row(AV2, 'avalanche')]);
    expect(s.alerts?.map((a) => a.type)).toEqual(['info', 'avalanche']);
    expect(goVerdict(s).reason).toBe(AV2);
  });

  it('другой род предупреждения не вытесняет названную опасность (#5109)', async () => {
    const wind = 'Сильный ветер на акваториях';
    const s = await signals([row(wind, 'weather'), row(wind, 'info')]);
    expect(s.alerts?.map((a) => a.type).sort()).toEqual(['info', 'weather']);
    expect(goVerdict({ ...s, park: { status: 'closed', title: 'Тропа', readOn: '2027-01-01' } }))
      .toMatchObject({ status: 'no', code: 'park_closed_hazard' });

    const severe = await signals([
      row(AV1, 'weather', 3),
      { ...row(AV1, 'park_status_unknown', 3), zonal: false },
    ]);
    expect(severe.alerts?.map((a) => a.type)).toContain('weather');
    const card = routeCardVerdict({
      verdict: { ...goVerdict(severe), label: VERDICT_LABELS[goVerdict(severe).status] },
      signals: severe,
    });
    expect(card?.verdict.status).toBe('no');
  });

  it('более важное морское остаётся первым; одно морское — причиной остаётся оно', async () => {
    const heavier = await signals([row(AV1, 'avalanche', 1), row(SEA, 'weather', 2)]);
    expect(heavier.alerts?.[0].title).toBe(SEA);
    expect(goVerdict(await signals([row(SEA, 'weather')])).reason).toBe(SEA);
  });
});

describe('вторая шкала вулкана (#5107)', () => {
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const one = async (v: Record<string, unknown>) =>
    (await collectRouteSignals(ROUTE_ID, { query: stubQuery(withRoute({ volcanoes: [{ name: 'Мутновский', acc: 'green', ...v }] })), month: 1 })).volcanoes;

  it('свежая сводка КФ ЕГС доходит, устаревшая и неразобранная — нет', async () => {
    expect(await one({ observed_at: day(1), kfegs_color: 'yellow', kfegs_date: day(1) }))
      .toEqual([{ name: 'Мутновский', acc: 'green', kfegs: { color: 'yellow', date: day(1) } }]);
    expect(await one({ kfegs_color: 'yellow', kfegs_date: day(10) })).toEqual([{ name: 'Мутновский', acc: 'green' }]);
    expect(await one({ kfegs_color: null, kfegs_date: day(1) })).toEqual([{ name: 'Мутновский', acc: 'green' }]);
  });

  it('старое наблюдение KVERT помечено', async () => {
    expect(await one({ observed_at: day(20) })).toEqual([{ name: 'Мутновский', acc: 'green', accStale: true }]);
  });
});

describe('код вулкана не додумывается', () => {
  it('неизвестный код становится unassigned, а не зелёным', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute({ volcanoes: [{ name: 'Ключевской', acc: 'странно' }] })),
      month: 7,
    });
    expect(s.volcanoes?.[0].acc).toBe('unassigned');
  });

  it('красный код доезжает до вердикта', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute({ volcanoes: [{ name: 'Шивелуч', acc: 'red' }] })),
      month: 7,
    });
    expect(goVerdict(s).code).toBe('volcano_red');
  });
});

describe('сезон', () => {
  it('не задан в данных — null, а не «вне сезона»', () => {
    expect(isInSeason(null, 7)).toBeNull();
    expect(isInSeason('', 7)).toBeNull();
  });

  it('летний маршрут летом и зимой', () => {
    expect(isInSeason('summer', 7)).toBe(true);
    expect(isInSeason('лето', 1)).toBe(false);
  });

  it('круглогодичный — всегда', () => {
    expect(isInSeason('all', 1)).toBe(true);
    expect(isInSeason('круглогодично', 7)).toBe(true);
  });

  it('окно месяцев (22.11): Долина гейзеров 22 ноября — вне сезона, оговорка в скобках не в счёт', () => {
    const geysers = 'конец мая – конец сентября (в мае–июне ограничения, kronoki.ru)';
    expect(seasonMonthWindow(geysers)).toEqual({ from: 5, to: 9 });
    expect(isInSeason(geysers, 11)).toBe(false);
    expect(isInSeason(geysers, 5)).toBe(true);
    expect(isInSeason(geysers, 9)).toBe(true);
    expect(isInSeason('июль - октябрь', 8)).toBe(true);
    expect(isInSeason('июль - октябрь', 11)).toBe(false);
    expect(isInSeason('июнь–сентябрь', 6)).toBe(true);
  });

  it('окно через Новый год: «декабрь - май»', () => {
    expect(isInSeason('декабрь - май', 1)).toBe(true);
    expect(isInSeason('декабрь - май', 12)).toBe(true);
    expect(isInSeason('декабрь - май', 7)).toBe(false);
  });

  it('«круглый год (паспорт)» — всегда; «март» не путается с «маем»; один месяц — не окно', () => {
    expect(isInSeason('круглый год (паспорт)', 11)).toBe(true);
    expect(seasonMonthWindow('март - апрель')).toEqual({ from: 3, to: 4 });
    expect(seasonMonthWindow('только в августе')).toBeNull();
    expect(isInSeason('только в августе', 11)).toBeNull();
  });

  it('незнакомое слово — null, а не догадка', () => {
    expect(isInSeason('по договорённости', 7)).toBeNull();
  });

  it('месяц приходит снаружи — иначе ответ плыл бы сам по себе', async () => {
    const q = stubQuery(withRoute());
    const summer = await collectRouteSignals(ROUTE_ID, { query: q, month: 7 });
    const winter = await collectRouteSignals(ROUTE_ID, { query: q, month: 1 });
    expect(summer.inSeason).toBe(true);
    expect(winter.inSeason).toBe(false);
  });
});

describe('погода собирается намеренно не как запрет', () => {
  it('weather всегда null: опасная погода доезжает предупреждением МЧС', async () => {
    const s = await collectRouteSignals(ROUTE_ID, { query: stubQuery(withRoute()), month: 7 });
    expect(s.weather).toBeNull();
    // И это не мешает зелёному — циклон 10.08 пришёл через external_alerts.
    expect(goVerdict(s).status).toBe('go');
  });
});

describe('код сборщика не имеет права молча вернуть пустоту', () => {
  const SRC = readFileSync(join(process.cwd(), 'lib/routes/collect-signals.ts'), 'utf-8');

  it('ни один catch не возвращает пустой массив', () => {
    // Стережётся не дисциплина, а текст: `catch { return []; }` — это и есть
    // тот самый молчаливый «спокойный день» вместо отказа базы.
    expect(SRC).not.toMatch(/catch\s*(\([^)]*\))?\s*\{\s*return\s*\[\s*\]/);
  });

  it('пустой массив не подставляется через ?? и ||', () => {
    expect(SRC).not.toMatch(/\?\?\s*\[\s*\]/);
    expect(SRC).not.toMatch(/\|\|\s*\[\s*\]/);
  });

  it('важность не приводится через || 0', () => {
    expect(SRC).not.toMatch(/severity[^\n]*\|\|\s*0/);
  });

  it('бессрочное предупреждение считается действующим', () => {
    // Условие «expires_at > NOW()» в одиночку молча выкидывает целый класс
    // записей: у алерта без срока NULL не больше NOW().
    // Псевдоним таблицы (`ea.`) появился 19.09 вместе с отбором по
    // расстоянию — смысл условия не изменился, поэтому он необязателен.
    // «Сейчас» — стенное UTC, как и сам срок (15.10, #2495).
    expect(SRC).toMatch(/(?:ea\.)?expires_at IS NULL OR (?:ea\.)?expires_at > \$\{UTC_WALL_NOW_SQL\}/);
  });

  it('вулканы отбираются по расстоянию, а не по совпадению имён', () => {
    // Похожее имя дало бы уверенный ответ там, где его нет. Судится сам
    // загрузчик вулканов: с #2133 в файле законно есть park_name ILIKE —
    // парк маршрута против справочника парков, к вулканам не относится.
    const volcanoes = SRC.slice(SRC.indexOf('async function loadVolcanoes'), SRC.indexOf('async function loadClosures'));
    expect(volcanoes.length).toBeGreaterThan(100);
    expect(volcanoes).toMatch(/asin|acos|earth_box|ST_DWithin/);
    expect(volcanoes).not.toMatch(/volcano_name\s+ILIKE|name\s+ILIKE/);
  });

  it('радиус коридора назван числом, а не спрятан в строке запроса', () => {
    expect(CORRIDOR_VOLCANO_KM).toBeGreaterThan(0);
    expect(SRC).toContain('CORRIDOR_VOLCANO_KM');
  });

  it('SQL параметризован — конкатенации значений нет', () => {
    // В текст запроса подставляются ТОЛЬКО предикаты платформы — константы
    // кода, объявленные один раз для мест и маршрутов (03.10), и «сейчас»
    // по соглашению времени тревог (15.10). Значения — параметрами, как прежде.
    const PREDICATES = /\$\{(ALERT_MATCH_SQL|ALERT_ZONAL_ONLY_SQL|TOURIST_BAN_SQL|UTC_WALL_NOW_SQL)\}/g;
    expect(SRC).toMatch(/\$1/);
    expect(SRC.replace(PREDICATES, '')).not.toMatch(/`[^`]*SELECT[^`]*\$\{/);
  });
});

/**
 * Кого из маршрутов накрывает предупреждение — правилом мест (03.10).
 *
 * 19.09 здесь завели свой отбор: всё с координатой — в 60 км, без неё — по
 * зоне (термоточки за 178 км на «Ночном восхождении на Авачинский»). Правило
 * мест потом ушло дальше решениями владельца (дорога — 30 км, 15.09;
 * непривязанное к месту — никого, 27.09; землетрясение — силой сотрясения,
 * 03.10), а маршрут остался на своём. Скрин 03.10, «Гора Замок»: карточка
 * места дорожных тревог не показывала, карточка маршрута к ней — показывала
 * две (пляж в 40 км и перевал без привязки).
 *
 * Своей копии больше нет: маршрут предъявляется ALERT_MATCH_SQL набором
 * псевдо-мест. Поведение исполняется на PostgreSQL в
 * tests/integration/alert-place-scope.pg.test.ts — здесь держится только то,
 * что копия не вернулась.
 */
describe('маршрут судится правилом мест, а не своей копией', () => {
  const SRC = readFileSync(join(process.cwd(), 'lib/routes/collect-signals.ts'), 'utf-8');
  const alertsFn = SRC.split('async function loadAlerts')[1]?.split('async function loadVolcanoes')[0] ?? '';

  it('отбор предупреждений — ALERT_MATCH_SQL, общий с местами', () => {
    expect(SRC).toMatch(/import \{ ALERT_MATCH_SQL, ALERT_ZONAL_ONLY_SQL \} from '@\/lib\/services\/safety\/alert-place-scope'/);
    expect(alertsFn).toMatch(/JOIN ark ON \(\$\{ALERT_MATCH_SQL\}\)/);
  });

  it('своего радиуса и своей формулы расстояния у тревог нет', () => {
    expect(SRC).not.toContain('CORRIDOR_ALERT_KM');
    expect(alertsFn).not.toMatch(/asin\(sqrt\(/);
  });

  it('маршрут без опорных точек не теряет зональных предупреждений', () => {
    // Одна строка псевдо-места без координаты: зональная ветка жива,
    // привязанное к месту не доходит — мерить нечем (как у мест).
    expect(alertsFn).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM anchor\)/);
  });

  it('связи «рядом» не расширяют коридор маршрута (§4.1)', () => {
    const shape = SRC.split('async function loadRouteShape')[1]?.split('const SEVERITY_WHEN_UNSET')[0] ?? '';
    expect(shape).toMatch(/link_kind', 'unknown'\) <> 'nearby'/);
  });

  it('отказ запроса предупреждений пишется в лог, а не глушится', () => {
    // Пустой catch превращает поломку в «данных нет» (§4.0). Возвращать null
    // правильно, молчать при этом — нет.
    const alertsFn = SRC.split('async function loadAlerts')[1]?.split('async function loadVolcanoes')[0] ?? '';
    expect(alertsFn).toContain('console.error');
    expect(alertsFn).toContain('SQLSTATE');
  });
});

/**
 * У маршрута два id (12.11, #3302). Карточка зовёт вердикт по id из своего
 * адреса — id представления, COALESCE(ark_id, id). Путевые точки, закрытия и
 * тревоги живут на kamchatka_routes.id. Пока сборщик искал строку только по
 * `id`, у маршрута с заполненным ark_id он не находил НИЧЕГО и отвечал
 * «не знаем» на каждый день — карточка показывала «Осторожно — данных мало»
 * и при закрытом парке, и при закрытой точке.
 */
describe('маршрут находится по любому из двух своих id (#3302)', () => {
  const CARD_ID = '11111111-1111-4111-8111-111111111111'; // ark_id: в адресе карточки
  const ROW_ID = '22222222-2222-4222-8222-222222222222';  // kamchatka_routes.id

  /** База, где строка маршрута отдаётся по id карточки, а всё прочее спрашивается по id строки. */
  function twoIdDb(seen: Array<{ table: string; params: unknown[] }>): QueryFn {
    return (async (sql: string, params: unknown[]) => {
      const table = sql.includes('external_alerts') ? 'alerts'
        : sql.includes('location_real_time_status') ? 'closures'
        : sql.includes('route_waypoints') ? 'waypoints'
        : sql.includes('volcano_status') ? 'volcanoes'
        : sql.includes('kamchatka_routes') ? 'route'
        : 'unknown';
      seen.push({ table, params });
      if (table === 'route') return { rows: params[0] === CARD_ID || params[0] === ROW_ID ? [{ ...ROUTE_ROW, id: ROW_ID }] : [] };
      if (table === 'waypoints') return { rows: params[0] === ROW_ID ? [WAYPOINT_ROW] : [] };
      if (table === 'closures') return { rows: params[0] === ROW_ID ? [{ name: 'Кордон', reason: 'закрыт до весны' }] : [] };
      return { rows: [] };
    }) as QueryFn;
  }

  it('по id карточки: строка найдена, точки, тревоги и закрытия спрошены по id строки', async () => {
    const seen: Array<{ table: string; params: unknown[] }> = [];
    const s = await collectRouteSignals(CARD_ID, { query: twoIdDb(seen), month: 7 });

    expect(seen.find((q) => q.table === 'route')?.params).toEqual([CARD_ID]);
    expect(seen.find((q) => q.table === 'waypoints')?.params).toEqual([ROW_ID]);
    expect(seen.find((q) => q.table === 'closures')?.params).toEqual([ROW_ID]);
    // Тревоги: id маршрута — четвёртый параметр (по нему закрытие парка находит маршрут).
    expect(seen.find((q) => q.table === 'alerts')?.params[3]).toBe(ROW_ID);

    // До починки здесь было бы «не знаем ничего» и «Осторожно — данных мало».
    expect(s.alerts).toEqual([]);
    expect(s.closures).toEqual([{ place: 'Кордон', reason: 'закрыт до весны' }]);
    const v = goVerdict(s);
    expect(v.status).toBe('no');
    expect(v.code).toBe('point_closed');
  });

  it('по id строки — как прежде: тот же ответ', async () => {
    const seen: Array<{ table: string; params: unknown[] }> = [];
    const s = await collectRouteSignals(ROW_ID, { query: twoIdDb(seen), month: 7 });
    expect(seen.find((q) => q.table === 'closures')?.params).toEqual([ROW_ID]);
    expect(goVerdict(s).code).toBe('point_closed');
  });

  it('чужой id — маршрута нет: «не знаем», а не «чисто»', async () => {
    const s = await collectRouteSignals('33333333-3333-4333-8333-333333333333', { query: twoIdDb([]), month: 7 });
    expect(s).toEqual({ alerts: null, volcanoes: null, inSeason: null, weather: null, closures: null });
    expect(goVerdict(s).code).toBe('signals_unknown');
  });

  it('отказ чтения строки маршрута пишется в лог, а не глушится', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = (async () => { throw Object.assign(new Error('boom'), { code: '57014' }); }) as QueryFn;
    const s = await collectRouteSignals(CARD_ID, { query: broken, month: 7 });
    expect(s.alerts).toBeNull();
    expect(err.mock.calls.flat().join(' ')).toContain('57014');
    err.mockRestore();
  });
});

describe('закрытые точки пути (#2079)', () => {
  it('закрытая точка доезжает до вердикта: «Не сегодня» с названием и причиной', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute({ closures: [{ name: 'Перевал Дзендзур', reason: 'Сход лавин' }] })),
      month: 7,
    });
    expect(s.closures).toEqual([{ place: 'Перевал Дзендзур', reason: 'Сход лавин' }]);
    const v = goVerdict(s);
    expect(v.status).toBe('no');
    expect(v.code).toBe('point_closed');
    expect(v.reason).toBe('Закрыто: Перевал Дзендзур — Сход лавин');
  });

  it('упал запрос закрытий — closures === null, и зелёного нет', async () => {
    const s = await collectRouteSignals(ROUTE_ID, {
      query: stubQuery(withRoute(), ['closures']), month: 7,
    });
    expect(s.closures).toBeNull();
    const v = goVerdict(s);
    expect(v.status).not.toBe('go');
    expect(v.unknown).toContain('закрытые точки');
  });

  it('запрос закрытий не судит связи «рядом» и берёт только действующее сообщение', () => {
    const src = readFileSync(join(process.cwd(), 'lib/routes/collect-signals.ts'), 'utf-8');
    const q = src.slice(src.indexOf('async function loadClosures'), src.indexOf('export async function collectRouteSignals'));
    expect(q).toMatch(/COALESCE\(to_jsonb\(rw\)->>'link_kind', 'unknown'\) <> 'nearby'/);
    expect(q).toMatch(/rs\.is_open = FALSE/);
    expect(q).toMatch(/rs\.alert_expires_at IS NULL OR rs\.alert_expires_at > \$\{UTC_WALL_NOW_SQL\}/);
  });
});
