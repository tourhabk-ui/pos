/**
 * Фильтр бытовых городских выездов МЧС и дедупликация похожих строк
 * «Что меняет планы» на /svodka (снимок 21.12.2026).
 */
import { describe, it, expect } from 'vitest';
import {
  isNonTravelDomesticIncident,
  nearDuplicateRelation,
  filterAndDedupeFeedRows,
  feedHead,
} from '@/lib/safety/feed-filter';
import { svodkaText, type Svodka } from '@/lib/svodka/svodka';

const PUB = 'Sun, 20 Dec 2026 18:00:00 +1200';

// Настоящие строки с живой /svodka (21.12.2026)
const ROAD_BLIZZARD =
  'Движение закрыто в связи с ограниченной видимостью, снежными осадками, сильным ветром и метелью';
const WINTER_ROAD =
  'Временно ограничено движение для легкового транспорта на участке автозимника продлённого действия «Анавгай — Палана»';
const DOMESTIC_AMBULANCE =
  'В Петропавловске-Камчатском спасатели МЧС России помогли бригаде скорой помощи транспортировать больного';
const WIND_ORANGE = 'Росгидромет: ветер — оранжевый уровень (юг края)';
const AVALANCHE = 'Лавинная опасность';
const PALANA_ROAD =
  'Дорога на Палану вновь закрыта, сообщили в Камчатском управлении автодорог.';
const SHIVELUCH_GENERAL =
  'На Камчатке зафиксирован пепловый выброс из вулкана Шивелуч: в нескольких населённых пунктах не исключается выпадение незначительного количества пепла';
const SHIVELUCH_DISTRICTS =
  'На Камчатке зафиксирован пепловый выброс из вулкана Шивелуч: в нескольких населенных пунктах Усть-Камчатского и Быстринского округов не исключается выпадение незначительного количества пепла';

describe('бытовые городские выезды МЧС отсеиваются', () => {
  it('помощь бригаде скорой помощи в ПК отсеивается в ленте', () => {
    expect(isNonTravelDomesticIncident(DOMESTIC_AMBULANCE)).toBe(true);
    // Фильтр только на показе: на приёме и в чистке данные не удаляются.
    expect(filterAndDedupeFeedRows([{ title: DOMESTIC_AMBULANCE }])).toEqual([]);
  });

  it('адресная помощь, вскрытие дверей, бытовые пожары в квартирах и гаражах отсеиваются', () => {
    const domestic = [
      'Спасатели МЧС России оказали адресную помощь пенсионерке в Петропавловске-Камчатском',
      'В Петропавловске-Камчатском спасатели вскрыли входную дверь квартиры, где находился пожилой человек',
      'Пожарные ликвидировали возгорание в гараже в Елизове',
      'Пожар в квартире многоквартирного дома на ул. Океанской потушен',
      'Спасатели помогли медикам донести пациента до машины скорой помощи',
    ];
    for (const line of domestic) {
      expect(isNonTravelDomesticIncident(line), line).toBe(true);
    }
  });

  it('если рядом есть реальная дорога/метель/лавина/циклон — строка сохраняется', () => {
    const withRealWarning = [
      'Из-за метели и перекрытия дороги в Елизове спасатели помогли бригаде скорой помощи добраться до пациента',
      'В условиях охотоморского циклона и штормового предупреждения спасатели оказали адресную помощь жителям',
    ];
    for (const line of withRealWarning) {
      expect(isNonTravelDomesticIncident(line), line).toBe(false);
    }
  });

  it('настоящие туристические и природные предупреждения сохраняются без потерь', () => {
    const real = [
      ROAD_BLIZZARD,
      WINTER_ROAD,
      WIND_ORANGE,
      AVALANCHE,
      PALANA_ROAD,
      SHIVELUCH_GENERAL,
      SHIVELUCH_DISTRICTS,
      'Природные парки «Налычево» и «Южно-Камчатский» закрыты для посещения',
      'К берегам Камчатки приближается охотоморский циклон: ожидается ветер до 34 м/с',
      'Землетрясение магнитудой 5.4 зафиксировано у берегов Камчатки',
    ];
    for (const line of real) {
      expect(isNonTravelDomesticIncident(line), line).toBe(false);
    }
  });
});

describe('дедупликация почти одинаковых строк МЧС по одному событию', () => {
  it('схлопывает общую строку Шивелуча и уточнённую с округами, оставляя конкретную', () => {
    expect(nearDuplicateRelation(SHIVELUCH_GENERAL, SHIVELUCH_DISTRICTS)).toBe('b_refines');
    expect(nearDuplicateRelation(SHIVELUCH_DISTRICTS, SHIVELUCH_GENERAL)).toBe('a_refines');

    // Общая первой -> заменяется уточнённой на той же позиции
    const res1 = filterAndDedupeFeedRows([
      { title: SHIVELUCH_GENERAL, zones: ['kluchevskaya'] },
      { title: SHIVELUCH_DISTRICTS, zones: ['esso'] },
    ]);
    expect(res1).toHaveLength(1);
    expect(res1[0].title).toBe(SHIVELUCH_DISTRICTS);
    expect(res1[0].zones).toEqual(['esso', 'kluchevskaya']);

    // Уточнённая первой -> остаётся уточнённой
    const res2 = filterAndDedupeFeedRows([
      { title: SHIVELUCH_DISTRICTS, zones: ['esso'] },
      { title: SHIVELUCH_GENERAL, zones: ['kluchevskaya'] },
    ]);
    expect(res2).toHaveLength(1);
    expect(res2[0].title).toBe(SHIVELUCH_DISTRICTS);
    expect(res2[0].zones).toEqual(['esso', 'kluchevskaya']);
  });

  it('нормализует ё/е и обрезанные копии с многоточием', () => {
    const res = filterAndDedupeFeedRows([
      { title: 'Населённых пунктах Усть-Камчатского округа объявлен режим повышенной готовности' },
      { title: 'Населенных пунктах Усть-Камчатского округа объявлен режим повышенной готовности.' },
    ]);
    expect(res).toHaveLength(1);

    const trunc = filterAndDedupeFeedRows([
      { title: 'На Камчатке зафиксирован пепловый выброс из вулкана…' },
      { title: SHIVELUCH_DISTRICTS },
    ]);
    expect(trunc).toHaveLength(1);
    expect(trunc[0].title).toBe(SHIVELUCH_DISTRICTS);
  });

  it('не склеивает разные события (другой вулкан, короткая строка, разные дороги)', () => {
    const bezy =
      'На Камчатке зафиксирован пепловый выброс из вулкана Безымянный: в нескольких населенных пунктах Усть-Камчатского округа не исключается выпадение незначительного количества пепла';
    expect(nearDuplicateRelation(SHIVELUCH_DISTRICTS, bezy)).toBeNull();
    expect(nearDuplicateRelation(WINTER_ROAD, PALANA_ROAD)).toBeNull();
    expect(nearDuplicateRelation(AVALANCHE, 'Лавинная опасность в Елизовском районе')).toBeNull();
  });
});

describe('снимок /svodka 21.12.2026 целиком', () => {
  it('убирает скорую и дубль Шивелуча, оставляет все реальные предупреждения в списке и тексте пересылки', () => {
    const raw = [
      { title: ROAD_BLIZZARD },
      { title: WINTER_ROAD },
      { title: DOMESTIC_AMBULANCE },
      { title: WIND_ORANGE },
      { title: AVALANCHE },
      { title: PALANA_ROAD },
      { title: SHIVELUCH_GENERAL },
      { title: SHIVELUCH_DISTRICTS },
    ];
    const cleaned = filterAndDedupeFeedRows(raw);
    const titles = cleaned.map((r) => r.title);

    expect(titles).toEqual([
      ROAD_BLIZZARD,
      WINTER_ROAD,
      WIND_ORANGE,
      AVALANCHE,
      PALANA_ROAD,
      SHIVELUCH_DISTRICTS,
    ]);
    expect(titles).not.toContain(DOMESTIC_AMBULANCE);
    expect(titles).not.toContain(SHIVELUCH_GENERAL);

    const svodka: Svodka = {
      dateLabel: '21 декабря',
      generatedAt: '2026-12-20T19:59:00.000Z',
      safety: {
        hasAlert: true,
        maxSeverity: 2,
        activeCount: 55,
        topTitle: ROAD_BLIZZARD,
        topType: 'road_closure',
        dataUpdatedAt: null,
        source: 'МЧС России по Камчатскому краю (VK)',
        feedCount: titles.length,
        feedTitles: titles,
      },
      volcanoes: { sources: 'KVERT', complete: true, more: 0, items: [] },
      weather: [],
    };
    const text = svodkaText(svodka);
    expect(text).not.toContain('скорой помощи');
    // #4591: дорожное закрытие без названия дороги в текст пересылки /svodka не попадает.
    // В общей ленте (filterAndDedupeFeedRows выше) строка остаётся.
    expect(text).not.toContain(ROAD_BLIZZARD);
    expect(text).toContain(WINTER_ROAD);
    expect(text).toContain(WIND_ORANGE);
    // #4591: голый ярлык «Лавинная опасность» в текст пересылки /svodka не попадает.
    expect(text).not.toContain('— Лавинная опасность');
    expect(text).toContain(SHIVELUCH_DISTRICTS);
    expect(text.split('пепловый выброс из вулкана Шивелуч').length - 1).toBe(1);
  });
});

describe('щит реальных предупреждений (ревью #4432)', () => {
  const real = [
    'Перекрыта дорога на Палану. Спасатели помогли бригаде скорой помощи',
    'Ограничение движения на автодороге. Спасатели транспортировали больного',
    'Сход селя. Спасатели оказали адресную помощь',
    'Оползень перекрыл дорогу. Спасатели помогли медикам',
    'Дорога Петропавловск — Мильково (Р-474) закрыта. Спасатели помогли бригаде скорой помощи',
    'Подъём уровня воды в реке. Спасатели оказали адресную помощь',
    'Сильный ветер до 30 м/с. Спасатели помогли бригаде скорой помощи',
  ];
  for (const t of real) {
    it('не отбрасывает: ' + t.slice(0, 40), () => {
      expect(isNonTravelDomesticIncident(t)).toBe(false);
    });
  }
  it('не схлопывает разные дороги с общим шаблоном', () => {
    expect(nearDuplicateRelation(
      'Закрыт участок автодороги Петропавловск — Мильково на 45 км…',
      'Закрыт участок автодороги Петропавловск — Паратунка на 12 км',
    )).toBeNull();
  });
});

describe('список 25.12.2026: лавины и запреты у вулканов', () => {
  const KRAI = 'На Камчатке объявлена лавинная опасность';
  const ATTENTION = 'Внимание: лавинная опасность';
  const RESERVES = 'Кроме того, лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов';
  // #5108: три заголовка одной лавинной опасности дословно с прода 01.01.
  it('заголовок МЧС в скобках и две фразы о тех же датах — одна строка', () => {
    const rows = [
      'О лавинной опасности, которая будет действовать на территории края со 2 по 5 января',
      'Со 2 по 5 января на территории края будет действовать лавинная опасность',
      'Экстренное предупреждение на 2-5 января 2027 г. (лавинная опасность)',
    ].map((title) => ({ title }));
    expect(filterAndDedupeFeedRows(rows)).toHaveLength(1);
    for (const other of [
      'Экстренное предупреждение на 2-6 января 2027 г. (лавинная опасность)',
      'Экстренное предупреждение на 2-5 января 2027 г. (метель, лавинная опасность)',
      'Экстренное предупреждение (лавинная опасность)',
      'Лавинная опасность со 2 по 5 января',
    ]) expect(filterAndDedupeFeedRows([rows[1], { title: other }]), other).toHaveLength(2);
  });

  it('сведённые лавинные объявления сохраняют разные описания и запрет (#5109)', () => {
    const generic = 'Со 2 по 5 января на территории края будет действовать лавинная опасность';
    const ban = 'Главное управление МЧС: туристам не рекомендуется выходить в горы, лавинная опасность со 2 по 5 января.';
    const rows = [
      { title: 'Со 2 по 5 января на территории края будет действовать лавинная опасность', severity: 2, description: generic },
      { title: 'Экстренное предупреждение на 2-5 января 2027 г. (лавинная опасность)', severity: 2, description: ban },
    ];
    for (const input of [rows, [...rows].reverse()]) {
      const out = filterAndDedupeFeedRows(input);
      expect(out).toHaveLength(1);
      expect(out[0].description).toContain(generic);
      expect(out[0].description).toContain(ban);
    }
  });

  const DATED = 'Экстренное предупреждение на 27- 29 декабря 2026 г. (лавинная опасность)';
  const BANS = ['Шивелуч', 'Мутновский', 'Безымянный', 'Крашенинникова', 'Ключевской'].map((v) => `Вулкан ${v}: не приближаться`);
  const RADIUS = 'Вулкан Шивелуч: не ближе 10 км к вершине';

  it('одно объявление в двух обёртках — одна строка со сроком той записи, что действует дольше', () => {
    const short = '2026-12-28T05:44:12.735Z';
    const long = '2026-12-29T12:14:44.000Z';
    for (const rows of [
      [{ title: KRAI, zones: [], expires_iso: short }, { title: ATTENTION, zones: [], expires_iso: long }],
      [{ title: ATTENTION, zones: [], expires_iso: long }, { title: KRAI, zones: [], expires_iso: short }],
    ]) {
      expect(filterAndDedupeFeedRows(rows)).toEqual([{ title: KRAI, zones: [], expires_iso: long }]);
    }
  });

  it('одно датированное объявление другими словами — одна строка, короткая, со сроком той, что дольше (01.01)', () => {
    const A = 'О лавинной опасности, которая будет действовать на территории края со 2 по 5 января';
    const B = 'Со 2 по 5 января на территории края будет действовать лавинная опасность';
    for (const pair of [[A, B], [B, A]]) {
      const rows = pair.map((title, i) => ({ title, zones: [], severity: i + 1, expires_iso: `2027-01-0${5 + i}T12:00:00.000Z` }));
      expect(filterAndDedupeFeedRows(rows)).toEqual([{ title: B, zones: [], severity: 2, expires_iso: '2027-01-06T12:00:00.000Z' }]);
    }
  });

  it('год с сокращением «г.» склейке не мешает', () => {
    const rows = ['О лавинной опасности, которая будет действовать на территории края со 2 по 5 января 2027 г.',
      'Со 2 по 5 января 2027 года на территории края будет действовать лавинная опасность'].map((title) => ({ title }));
    expect(filterAndDedupeFeedRows(rows)).toHaveLength(1);
  });

  it('другая дата, место или смысл — другое объявление, обе строки остаются', () => {
    const B = 'Со 2 по 5 января на территории края будет действовать лавинная опасность';
    for (const other of [
      'О лавинной опасности, которая будет действовать на территории края со 2 по 6 января',
      'О лавинной опасности, которая будет действовать на территории края со 2 по 5 февраля',
      'О лавинной опасности, которая будет действовать на территории Елизовского округа со 2 по 5 января',
      'О лавинной опасности, которая не будет действовать на территории края со 2 по 5 января',
      'О лавинной опасности, которая будет действовать на территории края и перевалах со 2 по 5 января',
    ]) expect(filterAndDedupeFeedRows([{ title: B }, { title: other }])).toHaveLength(2);
    expect(filterAndDedupeFeedRows([{ title: B, zones: [] }, { title: 'О лавинной опасности, которая будет действовать на территории края со 2 по 5 января', zones: ['avachinsky'] }])).toHaveLength(2);
    // Переставленные состояния и «будни» — другое сообщение (замечания Bugbot на #5006).
    for (const [a, b] of [
      ['2 января дорога Елизово — Малка закрыта, перевал открыт', '2 января дорога Елизово — Малка открыта, перевал закрыт'],
      ['Со 2 по 5 января дорога Мильково — Ключи закрыта', 'Со 2 по 5 января дорога Мильково — Ключи закрыта в будни'],
      [B, 'О лавинной опасности, которая в будни будет действовать на территории края со 2 по 5 января'],
      [B, 'Со 2 по 5 января на территории края отменена лавинная опасность'],
      // «погода» — не «по» + «года»: список сверяется целыми словами.
      [B, 'На территории края погода со 2 по 5 января лавинная опасность'],
      [B, 'С 5 по 2 января на территории края будет действовать лавинная опасность'],
      ['На территории края будет действовать лавинная опасность', 'О лавинной опасности, которая будет действовать на территории края'],
    ]) expect(filterAndDedupeFeedRows([{ title: a! }, { title: b! }]), b).toHaveLength(2);
    // Без дат порядок слов не сверяется: «закрыта дорога А — Б» и «Б — А закрыта».
    expect(filterAndDedupeFeedRows([{ title: 'Закрыта дорога Мильково — Ключи' }, { title: 'Ключи — Мильково дорога закрыта' }])).toHaveLength(2);
  });

  it('склеенная строка не слабее ни одной из двух: важность, дата и описание', () => {
    const [row] = filterAndDedupeFeedRows([
      { title: ATTENTION, severity: 3, created_at: '2026-12-25T05:00:00.000Z', description: 'Сход лавин на перевалах' },
      { title: KRAI, severity: 1, created_at: '2026-12-24T05:00:00.000Z', description: null },
    ]);
    expect(row).toEqual({ title: KRAI, severity: 3, created_at: '2026-12-25T05:00:00.000Z', description: 'Сход лавин на перевалах' });
  });

  it('строка с местом или датами остаётся, и другой район у того же объявления — тоже', () => {
    const rows = [{ title: KRAI }, { title: ATTENTION }, { title: RESERVES }, { title: DATED }];
    expect(filterAndDedupeFeedRows(rows).map((r) => r.title)).toEqual([KRAI, RESERVES, DATED]);
    expect(filterAndDedupeFeedRows([{ title: KRAI, zones: [] }, { title: ATTENTION, zones: ['avachinsky'] }])).toHaveLength(2);
    expect(filterAndDedupeFeedRows([{ title: 'Отменена лавинная опасность' }, { title: ATTENTION }])).toHaveLength(2);
    expect(filterAndDedupeFeedRows([{ title: 'Внимание' }, { title: 'На Камчатке' }])).toHaveLength(2);
  });

  it('все запреты у вулканов — в списке, предел считает остальные строки, порядок ленты прежний', () => {
    const other = Array.from({ length: 12 }, (_, i) => `Закрыт парк ${i + 1}`);
    const rows = [other[0], BANS[0], ...other.slice(1), ...BANS.slice(1), RADIUS].map((title) => ({ title: title! }));
    const head = feedHead(rows, 8).map((r) => r.title);
    expect(head).toEqual([other[0], BANS[0], ...other.slice(1, 8), ...BANS.slice(1), RADIUS]);
  });

  it('текст пересылки гидам называет каждый запрет, «и ещё» считает только непоказанное', () => {
    const titles = [KRAI, ...Array.from({ length: 7 }, (_, i) => `Закрыт парк ${i + 1}`), ...BANS, RADIUS];
    const text = svodkaText({
      dateLabel: '25 декабря', generatedAt: '2026-12-25T10:50:00.000Z',
      safety: {
        hasAlert: true, maxSeverity: 2, activeCount: 33, topTitle: KRAI, topType: 'avalanche', dataUpdatedAt: null,
        source: 'МЧС России по Камчатскому краю (MAX)', feedCount: 26, feedTitles: titles,
      },
      volcanoes: { sources: 'KVERT', complete: true, more: 0, items: [] },
      weather: [],
    });
    // Запреты — одной строкой (01.01), но каждый вулкан назван; граница у вершины — своей строкой.
    expect(text).toContain('— Не приближаться к вулканам: Шивелуч, Мутновский, Безымянный, Крашенинникова, Ключевской');
    expect(text).toContain(`— ${RADIUS}`);
    expect(text).toContain('— и ещё 12');
  });
});
