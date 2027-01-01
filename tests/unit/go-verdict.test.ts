/**
 * Вердикт «Идти / Осторожно / Не сегодня» — схема, а не оракул.
 *
 * Три проверки, названные владельцем как условие того, что это редукционная
 * схема в духе Мунтера, а не красивая уверенность:
 *
 *   1. Одинаковые входы → один и тот же статус.
 *   2. Выкинули сигнал → либо тот же статус с другой причиной, либо честное
 *      «данных мало».
 *   3. Нет почти ничего → НЕ «Идти».
 *
 * И четвёртая, добавленная после его же замечания «не пережестить, а то все
 * маршруты станут красными»: в обычный тихий день вердикт обязан быть
 * зелёным. Вердикт, который всегда одного цвета, перестают читать — это тот
 * же дефект, что зелёная плашка из нуля данных, только с обратным знаком.
 */
import { describe, it, expect } from 'vitest';
import { goVerdict, VERDICT_LABELS, type RouteSignals } from '@/lib/routes/go-verdict';

/** Обычный тихий день: источники ответили, ничего не случилось. */
const CLEAR: RouteSignals = {
  alerts: [],
  volcanoes: [{ name: 'Авачинский', acc: 'green' }],
  inSeason: true,
  weather: { severe: false, note: 'ясно' },
  closures: [],
};

/** Ничего не известно — экран, открытый без связи и без данных. */
const BLANK: RouteSignals = {
  alerts: null, volcanoes: null, inSeason: null, weather: null, closures: null,
};

describe('проверка 1: схема воспроизводима', () => {
  it('одинаковые входы дают одинаковый ответ', () => {
    expect(goVerdict(CLEAR)).toEqual(goVerdict({ ...CLEAR }));
    expect(goVerdict(BLANK)).toEqual(goVerdict({ ...BLANK }));
  });

  it('обращения ко времени внутри нет — иначе ответ плыл бы сам по себе', () => {
    const a = goVerdict(CLEAR);
    const b = goVerdict(CLEAR);
    expect(a.status).toBe(b.status);
    expect(a.code).toBe(b.code);
  });
});

describe('проверка 2: убрали сигнал — ответ честнее, а не тише', () => {
  it('нет данных о предупреждениях — «Осторожно» с названной нехваткой', () => {
    const v = goVerdict({ ...CLEAR, alerts: null });
    expect(v.status).toBe('caution');
    expect(v.code).toBe('signals_unknown');
    expect(v.unknown).toContain('предупреждения');
  });

  it('нет данных о вулканах — то же самое', () => {
    expect(goVerdict({ ...CLEAR, volcanoes: null }).unknown).toContain('вулканы на маршруте');
  });

  it('пустой список и «не знаем» — разные вещи', () => {
    expect(goVerdict({ ...CLEAR, alerts: [] }).status).toBe('go');
    expect(goVerdict({ ...CLEAR, alerts: null }).status).toBe('caution');
  });
});

describe('проверка 3: незнание никогда не даёт зелёного', () => {
  it('пустой вход — не «Идти»', () => {
    expect(goVerdict(BLANK).status).not.toBe('go');
  });

  it('и причина названа', () => {
    expect(goVerdict(BLANK).code).toBe('signals_unknown');
    expect(goVerdict(BLANK).unknown.length).toBeGreaterThan(0);
  });
});

describe('проверка 4: в обычный день вердикт зелёный', () => {
  it('тихий день — «Идти»', () => {
    expect(goVerdict(CLEAR).status).toBe('go');
  });

  it('жёлтый код рядом — это фон Камчатки, а не событие', () => {
    // Шивелуч и Ключевской стоят жёлтыми большую часть года. Красить из-за
    // этого каждый маршрут в округе значит приучить не смотреть на цвет.
    expect(goVerdict({ ...CLEAR, volcanoes: [{ name: 'Шивелуч', acc: 'yellow' }] }).status).toBe('go');
  });

  it('нет прогноза погоды — не повод желтить', () => {
    // Опасная погода доезжает предупреждением МЧС: циклон 10.08 пришёл именно
    // так. Молчание внешнего прогноза не должно красить полуостров.
    expect(goVerdict({ ...CLEAR, weather: null }).status).toBe('go');
  });

  it('сезон не задан в данных — тоже не повод', () => {
    expect(goVerdict({ ...CLEAR, inSeason: null }).status).toBe('go');
  });

  it('готовность человека в вердикт не входит вовсе', () => {
    // Не скачан пакет и не оформлена регистрация — это чек-лист сборов.
    // Их нет во входе схемы, и добавлять их сюда нельзя: они не про сегодня.
    const keys = Object.keys(CLEAR);
    expect(keys).not.toContain('offlineReady');
    expect(keys).not.toContain('mchsDone');
    expect(keys).not.toContain('trackFidelity');
  });

  it('на десяти обычных днях подряд зелёного большинство', () => {
    // Прямая проверка опасения «все маршруты станут красными». Набор — то,
    // что бывает на Камчатке в обычную неделю.
    const typical: RouteSignals[] = [
      CLEAR,
      { ...CLEAR, volcanoes: [{ name: 'Ключевской', acc: 'yellow' }] },
      { ...CLEAR, volcanoes: [{ name: 'Безымянный', acc: 'green' }, { name: 'Шивелуч', acc: 'yellow' }] },
      { ...CLEAR, weather: null },
      { ...CLEAR, inSeason: null },
      { ...CLEAR, alerts: [] },
      { ...CLEAR, weather: { severe: false, note: 'облачно' } },
      { ...CLEAR, volcanoes: [] },
      { ...CLEAR, volcanoes: [{ name: 'Мутновский', acc: 'orange' }] }, // жёлтый флаг — законный
      { ...CLEAR, alerts: [{ title: 'Ограничение проезда', severity: 1 }] }, // и этот
    ];
    const green = typical.filter((s) => goVerdict(s).status === 'go').length;
    expect(green).toBeGreaterThanOrEqual(8);
  });
});

describe('запреты сильнее сомнений', () => {
  it('предупреждение важности 2 — «Не сегодня», и оно названо', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [{ title: 'Тургруппам воздержаться от выхода на маршруты', severity: 2 }],
    });
    expect(v.status).toBe('no');
    expect(v.code).toBe('alert_ban');
    expect(v.reason).toContain('Тургруппам');
  });

  it('красный код KVERT — «Не сегодня» с именем вулкана', () => {
    const v = goVerdict({ ...CLEAR, volcanoes: [{ name: 'Шивелуч', acc: 'red' }] });
    expect(v.status).toBe('no');
    expect(v.code).toBe('volcano_red');
  });

  it('опасная погода — «Не сегодня»', () => {
    const v = goVerdict({ ...CLEAR, weather: { severe: true, note: 'очень сильный дождь' } });
    expect(v.status).toBe('no');
    expect(v.reason).toContain('дождь');
  });

  it('запрет побеждает даже при полном незнании остального', () => {
    // Иначе «данных мало» перекрыло бы прямой запрет МЧС.
    const v = goVerdict({ ...BLANK, alerts: [{ title: 'Сход лавин', severity: 3 }] });
    expect(v.status).toBe('no');
    expect(v.code).toBe('alert_ban');
  });
});

describe('из нескольких запретов показывается тот, что называет опасность', () => {
  // Проба на проде 10.08: рядом висели «Экстренное предупреждение (опасное
  // метеорологическое явление)», «Сохраняется риск схода оползней с
  // Мутновского» — и шапка суточного бюллетеня. Порядок был по свежести,
  // свежайшей оказалась шапка, и человек читал «На контроле ЦУКС по состоянию
  // на 06.00» вместо названной опасности.

  it('канцелярский info уступает названной опасности', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [
        { title: 'На контроле ЦУКС по состоянию на 06.00', severity: 2, type: 'info' },
        { title: 'Экстренное предупреждение: очень сильный дождь', severity: 2, type: 'weather' },
      ],
    });
    expect(v.status).toBe('no');
    expect(v.reason).toContain('дождь');
    expect(v.reason).not.toContain('ЦУКС');
  });

  it('статус от выбора текста не зависит', () => {
    // Выбор влияет на то, ЧТО прочитает человек, а не на то, пускать ли его.
    const only = goVerdict({
      ...CLEAR, alerts: [{ title: 'Канцелярская строка', severity: 2, type: 'info' }],
    });
    expect(only.status).toBe('no');
    expect(only.code).toBe('alert_ban');
  });

  it('среди названных опасностей порядок входа сохраняется', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [
        { title: 'Сход оползней с Мутновского', severity: 2, type: 'volcanic_eruption' },
        { title: 'Очень сильный дождь', severity: 2, type: 'weather' },
      ],
    });
    expect(v.reason).toContain('оползней');
  });

  it('то же правило для предупреждений важности 1', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [
        { title: 'Сводка о доступности объектов', severity: 1, type: 'info' },
        { title: 'Вилючинский перевал: проезд по пропускам', severity: 1, type: 'road_closure' },
      ],
    });
    expect(v.code).toBe('alert_warning');
    expect(v.reason).toContain('перевал');
  });

  it('без категории вердикт работает как раньше', () => {
    // Поле необязательное: старые вызовы и офлайн-данные его не несут.
    const v = goVerdict({ ...CLEAR, alerts: [{ title: 'Сход лавин', severity: 2 }] });
    expect(v.status).toBe('no');
    expect(v.reason).toContain('лавин');
  });
});

describe('осторожность называет свою причину', () => {
  const cases: Array<[string, Partial<RouteSignals>, string]> = [
    ['оранжевый вулкан', { volcanoes: [{ name: 'Мутновский', acc: 'orange' }] }, 'volcano_orange'],
    ['предупреждение важности 1', { alerts: [{ title: 'Ограничение проезда', severity: 1 }] }, 'alert_warning'],
  ];

  for (const [name, patch, code] of cases) {
    it(`${name} → «Осторожно», код ${code}`, () => {
      const v = goVerdict({ ...CLEAR, ...patch });
      expect(v.status).toBe('caution');
      expect(v.code).toBe(code);
    });
  }
});

describe('вне сезона — «Не сегодня» (22.11: «если закрыт значит закрыт»)', () => {
  it('маршрут вне своего сезона при чистом дне — «Не сегодня», код out_of_season', () => {
    const v = goVerdict({ ...CLEAR, inSeason: false });
    expect(v.status).toBe('no');
    expect(v.code).toBe('out_of_season');
  });

  it('вне сезона сильнее «данных мало»: незнание не делает закрытый маршрут «Осторожно»', () => {
    const v = goVerdict({ ...CLEAR, inSeason: false, weather: null, volcanoes: null });
    expect(v.status).toBe('no');
    expect(v.code).toBe('out_of_season');
  });

  it('прямой запрет МЧС остаётся первой причиной', () => {
    const v = goVerdict({ ...CLEAR, inSeason: false, alerts: [{ title: 'Не приближаться', severity: 2 }] });
    expect(v.code).toBe('alert_ban');
  });

  it('сезон не задан (null) — не «вне сезона»', () => {
    expect(goVerdict({ ...CLEAR, inSeason: null }).code).not.toBe('out_of_season');
  });
});

describe('код причины стабилен и отделён от текста', () => {
  it('у каждого исхода есть короткий код', () => {
    for (const s of [CLEAR, BLANK, { ...CLEAR, inSeason: false }]) {
      expect(goVerdict(s).code).toMatch(/^[a-z_]+$/);
    }
  });

  it('причина — одна строка, а не панель', () => {
    for (const s of [CLEAR, BLANK, { ...CLEAR, volcanoes: [{ name: 'К', acc: 'red' as const }] }]) {
      expect(goVerdict(s).reason).not.toContain('\n');
      expect(goVerdict(s).reason.length).toBeLessThan(120);
    }
  });

  it('подписи статусов — человеческие слова', () => {
    expect(VERDICT_LABELS.go).toBe('Идти');
    expect(VERDICT_LABELS.caution).toBe('Осторожно');
    expect(VERDICT_LABELS.no).toBe('Не сегодня');
  });
});

describe('закрытая точка пути (#2079)', () => {
  it('закрытая точка — «Не сегодня», даже когда всё остальное зелёное', () => {
    const v = goVerdict({ ...CLEAR, closures: [{ place: 'Озеро Кроноцкое', reason: null }] });
    expect(v.status).toBe('no');
    expect(v.code).toBe('point_closed');
    expect(v.reason).toBe('Закрыто: Озеро Кроноцкое');
  });
  it('запрет МЧС называется первым: он тяжелее и шире одной точки', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [{ title: 'Запрет выхода в горы', severity: 2 }],
      closures: [{ place: 'Озеро Кроноцкое', reason: null }],
    });
    expect(v.code).toBe('alert_ban');
  });
  it('не знаем о закрытиях — зелёного нет', () => {
    const v = goVerdict({ ...CLEAR, closures: null });
    expect(v.status).toBe('caution');
    expect(v.unknown).toContain('закрытые точки');
  });
});

// Решение владельца 03.10 (#2195): региональная двойка — «Осторожно», а не «нет».
describe('зональное предупреждение не запрещает маршрут само', () => {
  it('экстренное о дожде по зоне — «Осторожно» с названием, а не «Не сегодня»', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [{ title: 'Экстренное предупреждение (сильный дождь)', severity: 2, type: 'weather', zonal: true }],
    });
    expect(v.status).toBe('caution');
    expect(v.code).toBe('alert_warning');
    expect(v.reason).toContain('сильный дождь');
  });

  it('та же двойка, привязанная к маршруту, по-прежнему запрет', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [{ title: 'Пожар у тропы', severity: 2, type: 'fire_danger', zonal: false }],
    });
    expect(v.code).toBe('alert_ban');
  });

  it('зональная тройка (цунами) — запрет', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [{ title: 'Угроза цунами', severity: 3, type: 'tsunami_warning', zonal: true }],
    });
    expect(v.code).toBe('alert_ban');
  });

  it('признак не пришёл — судится как свой, строже', () => {
    const v = goVerdict({ ...CLEAR, alerts: [{ title: 'Неизвестно откуда', severity: 2 }] });
    expect(v.code).toBe('alert_ban');
  });
});

// Слово владельца 13.11 (#3334): краевой пост без места оценку дня не меняет.
describe('зональная единица не поднимает вердикт', () => {
  const ICE = { title: 'Инспекторы ГИМС МЧС России предупреждают: лед на водоемах Камчатки все еще непрочен и опасен', severity: 1, type: 'weather' };

  it('пост ГИМС о льде по зоне края — «Идти», не «Осторожно»', () => {
    const v = goVerdict({ ...CLEAR, alerts: [{ ...ICE, zonal: true }] });
    expect(v.status).toBe('go');
    expect(v.code).toBe('clear');
  });

  it('та же единица, привязанная к маршруту, — «Осторожно» с её названием', () => {
    const v = goVerdict({ ...CLEAR, alerts: [{ ...ICE, zonal: false }] });
    expect(v.status).toBe('caution');
    expect(v.reason).toBe(ICE.title);
  });

  it('признак зоны не пришёл — судится как своя, «Осторожно»', () => {
    const { zonal: _z, ...noFlag } = { ...ICE, zonal: undefined };
    expect(goVerdict({ ...CLEAR, alerts: [noFlag] }).status).toBe('caution');
  });

  it('рядом зональная двойка — «Осторожно» называет её, а не пост о льде', () => {
    const v = goVerdict({
      ...CLEAR,
      alerts: [{ ...ICE, zonal: true }, { title: 'Экстренное предупреждение (сильный ветер)', severity: 2, type: 'weather', zonal: true }],
    });
    expect(v.status).toBe('caution');
    expect(v.reason).toContain('сильный ветер');
  });
});

describe('лавинная опасность — названная опасность (#5106)', () => {
  const avalanche = { title: 'Лавинная опасность', severity: 2, type: 'avalanche', zonal: true };
  const signals = (extra: Partial<RouteSignals>): RouteSignals =>
    ({ alerts: [avalanche], volcanoes: [], inSeason: null, weather: null, closures: [], ...extra });

  it('причина — первая опасность по порядку, а сводка без названной опасности уступает', () => {
    const sea = { title: 'Ветер на море', severity: 2, type: 'weather', zonal: true };
    const info = { title: 'На контроле ЦУКС', severity: 2, type: 'info', zonal: true };
    expect(goVerdict(signals({ alerts: [info, avalanche, sea] }))).toMatchObject({ status: 'caution', reason: 'Лавинная опасность' });
  });

  it('закрытый парком маршрут при лавинах — красный, как при метели', () => {
    const park = { status: 'closed' as const, title: 'Тропа', readOn: '2027-01-01' };
    expect(goVerdict(signals({ park })).status).toBe('no');
  });
});
