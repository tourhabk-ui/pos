/**
 * tests/unit/grounding.test.ts
 *
 * Метрика заземления: конкретика (цены/телефоны/наличие мест) в ответе
 * без вызова инструментов данных = незаземлённые факты (CLAUDE.md §8).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { detectFactSignals, ranDataTool, assessGrounding } from '@/lib/agents/eval/grounding';

describe('detectFactSignals', () => {
  it('находит цены в разных форматах', () => {
    expect(detectFactSignals('Тур стоит 15000 ₽ с человека')).toContain('price');
    expect(detectFactSignals('Цена 15 000 руб за день')).toContain('price');
    expect(detectFactSignals('от 20 тыс. рублей')).toContain('price');
  });

  it('находит телефоны, но не экстренные', () => {
    expect(detectFactSignals('Звоните оператору +7 962 215-33-44')).toContain('phone');
    // Экстренные номера из кода платформы — легитимны без инструментов
    expect(detectFactSignals('Звоните 112 или ГУ МЧС +7 (4152) 23-53-62')).not.toContain('phone');
  });

  it('находит заявления о наличии мест', () => {
    expect(detectFactSignals('На эту дату есть места, бронируйте')).toContain('availability');
    expect(detectFactSignals('Осталось 3 места на субботу')).toContain('availability');
  });

  it('не флагует обычный рассказ о месте', () => {
    expect(detectFactSignals('Авачинский вулкан высотой 2741 метр, подъём занимает 6-8 часов')).toEqual([]);
    expect(detectFactSignals('Лучший сезон — с июля по сентябрь')).toEqual([]);
  });
});

const ran = (name: string) => ({ name, producedData: true });
const empty = (name: string) => ({ name, producedData: false });

describe('ranDataTool', () => {
  it('распознаёт инструменты данных, принёсшие результат', () => {
    expect(ranDataTool([ran('search_kamchatka')])).toBe(true);
    expect(ranDataTool([ran('get_guardian_context')])).toBe(true);
    expect(ranDataTool([empty('search_taaft'), ran('search_accommodations')])).toBe(true);
  });

  it('пустой список — нет заземления', () => {
    expect(ranDataTool([])).toBe(false);
  });

  // Находка аудита 08.09: имя выполненного инструмента считалось
  // доказательством. Поиск, вернувший «ничего не найдено», выполнился —
  // и цена, взятая из головы, после него числилась заземлённой.
  it('инструмент отработал, но данных не принёс — не заземляет', () => {
    expect(ranDataTool([empty('search_kamchatka')])).toBe(false);
    expect(ranDataTool([empty('search_kamchatka'), empty('get_tour_details')])).toBe(false);
  });
});

describe('assessGrounding', () => {
  it('цена без инструментов — незаземлено', () => {
    const result = assessGrounding('Этот тур стоит 25000 рублей', []);
    expect(result.verdict).toBe('ungrounded');
    expect(result.signals).toContain('price');
    expect(result.reason).toContain('не вызывались');
  });

  it('цена после search-инструмента с данными — заземлено', () => {
    const result = assessGrounding('Этот тур стоит 25000 рублей', [ran('search_kamchatka')]);
    expect(result.verdict).toBe('grounded');
    expect(result.signals).toContain('price');
  });

  it('цена после ПУСТОГО поиска — незаземлено, и причина названа', () => {
    const result = assessGrounding('Этот тур стоит 25000 рублей', [empty('search_kamchatka')]);
    expect(result.verdict).toBe('ungrounded');
    expect(result.reason).toContain('search_kamchatka');
    expect(result.reason).toContain('данных не принесли');
  });

  // Третий исход (§4.0): журнала вызовов нет — судить не о чем.
  // Прежде здесь молча возвращалось «заземлено».
  it('журнал вызовов не передан — «не знаю», а не «заземлено»', () => {
    const result = assessGrounding('Этот тур стоит 25000 рублей', undefined);
    expect(result.verdict).toBe('unknown');
    expect(result.verdict).not.toBe('grounded');
    expect(result.signals).toContain('price');
  });

  it('без конкретики отсутствие журнала ничего не меняет — заземлять нечего', () => {
    expect(assessGrounding('Ключевская Сопка — высочайший вулкан Евразии', undefined).verdict)
      .toBe('grounded');
  });

  it('рассказ без конкретики — не флагуется даже без инструментов', () => {
    const result = assessGrounding('Ключевская Сопка — высочайший действующий вулкан Евразии', []);
    expect(result.verdict).toBe('grounded');
    expect(result.signals).toEqual([]);
  });

  it('SOS-блок с 112 и каноническим МЧС не считается незаземлённым телефоном', () => {
    const sos = 'ЕСЛИ ЭТО ЧРЕЗВЫЧАЙНАЯ СИТУАЦИЯ:\nЗвоните 112.\nГУ МЧС по Камчатскому краю: +7 (4152) 23-53-62.';
    expect(assessGrounding(sos, []).verdict).toBe('grounded');
  });
});

describe('исход инструмента судит один реестр (core.ts)', () => {
  it('«данных нет» и пустая строка не считаются данными', async () => {
    const { toolOutputHasData } = await import('@/lib/kuzmich/core');
    expect(toolOutputHasData('Поиск не дал результатов.')).toBe(false);
    expect(toolOutputHasData('Туры не найдены.')).toBe(false);
    expect(toolOutputHasData('Ошибка при выполнении запроса.')).toBe(false);
    expect(toolOutputHasData('   ')).toBe(false);
  });

  it('ответы с запросом человека судятся по неизменной голове', () => {
    // Раньше эти два возврата собирались прямо в месте использования, и
    // судить их было нечем: проза целиком зависела от текста туриста.
    const SRC = readFileSync('lib/kuzmich/core.ts', 'utf8');
    expect(SRC).toMatch(/const noTourFound = \(q: string\)/);
    expect(SRC).toMatch(/const noPlaceInBase = \(n: string\)/);
  });

  it('настоящий результат считается данными', async () => {
    const { toolOutputHasData } = await import('@/lib/kuzmich/core');
    expect(toolOutputHasData('ID12: Восхождение на Авачинский, 25000 руб')).toBe(true);
  });
});

// Ревью 29.10: compare_tours завели без записи в список инструментов данных, и
// честный ответ с ценами из сравнения судился «незаземлённым». Сторож держит
// связку: каждый инструмент реестра Кузьмича либо заземляет ответ, либо
// записан здесь с причиной. Запись самоустаревает: инструмент начал
// заземлять — запись обязана уйти (как KNOWN_UNPRODUCED).
describe('каждый инструмент реестра Кузьмича назван: заземляет или нет и почему', () => {
  const NOT_GROUNDING: Record<string, string> = {
    get_weather: 'погода: ни цен, ни телефонов, ни мест — сигналов метрики в ответе нет',
    get_volcano_status: 'состояние вулканов: сигналов метрики (цена, телефон, места) не несёт',
    get_flight_board: 'табло рейсов: время и статус, сигналов метрики не несёт',
    get_events: 'спортивные события: время и площадка, цен и телефонов источник не даёт',
    safety_status: 'обстановка в крае: телефоны в ней экстренные, их источник — код (EMERGENCY_PHONES_RE)',
  };

  it('нет инструмента без решения; запись о незаземляющем уходит, когда он начал заземлять', async () => {
    const { KUZMICH_TOOLS } = await import('@/lib/kuzmich/tool-schemas');
    // Вывод с ценой: план и справка о месте заземляют, только когда несут цены
    // (PRICE_BEARING_TOOLS в grounding.ts, разбор 11.11, #3179).
    const grounds = (name: string) => ranDataTool([{ name, producedData: true, output: 'Итого на группу: 45 000 ₽' }]);
    for (const t of KUZMICH_TOOLS) {
      const name = t.function.name;
      if (grounds(name)) {
        expect(NOT_GROUNDING[name], `${name} заземляет — уберите запись из NOT_GROUNDING`).toBeUndefined();
      } else {
        expect(NOT_GROUNDING[name], `${name}: ни в списке инструментов данных (grounding.ts), ни здесь с причиной`).toBeTruthy();
      }
    }
    const names = new Set(KUZMICH_TOOLS.map((t) => t.function.name));
    for (const k of Object.keys(NOT_GROUNDING)) expect(names.has(k), `${k} — нет в реестре, запись устарела`).toBe(true);
    expect(grounds('compare_tours')).toBe(true);
  });
});

import { pricesIn, pricesMatchCatalog, assessGrounding as assessG } from '@/lib/agents/eval/grounding';

describe('цены из каталога базы в промпте (свод плохих оценок 03.11)', () => {
  const catalog = '• Курильское озеро — 45 000 ₽ за человека\n• Вулкан Авачинский — 12000 руб.';
  it('читает цены ответа, «тыс.» как тысячи', () => {
    expect(pricesIn('от 45 000 ₽ и 12 тыс. руб')).toEqual([45000, 12000]);
  });
  it('все цены в каталоге — заземлено каталогом', () => {
    const g = assessG('Курильское озеро — 45 000 ₽, Авачинский — 12 000 ₽.', [], { catalogText: catalog });
    expect(g.verdict).toBe('grounded');
    expect(g.reason).toMatch(/каталогом/);
  });
  it('пересчитанная или выдуманная цена — по-прежнему незаземлена', () => {
    expect(pricesMatchCatalog('на двоих 90 000 ₽', catalog)).toBe(false);
    expect(assessG('Озеро — 45 000 ₽, а вертолёт 99 000 ₽', [], { catalogText: catalog }).verdict).toBe('ungrounded');
  });
  it('цена другого тура каталога — незаземлена (разбор 03.11, п.5)', () => {
    expect(pricesMatchCatalog('Курильское озеро — 12 000 ₽', catalog)).toBe(false);
    expect(pricesMatchCatalog('Есть тур за 45 000 ₽', catalog)).toBe(false);
    expect(pricesMatchCatalog('Курильское озеро — 45 000 ₽', catalog)).toBe(true);
  });
  it('строка настоящего каталога: ID, название в кавычках, «р/чел»', () => {
    const real = 'ID7: "Восхождение на Авачинский вулкан" — Авачинский  тип:trekking 1 дн. от 12 000 р/чел | Оп: Шатун | Мест: 6\nID9: "Халактырский пляж" тип:walk от 3 500 р/чел';
    expect(pricesMatchCatalog('Восхождение на Авачинский — 12 000 ₽ с человека.', real)).toBe(true);
    expect(pricesMatchCatalog('Халактырский пляж — 12 000 ₽.', real)).toBe(false);
    // «Мест: 6» после «|» — не цена.
    expect(pricesMatchCatalog('Авачинский — 6 ₽', real)).toBe(false);
  });
  it('наличие мест каталогом не заземляется', () => {
    expect(assessG('45 000 ₽, есть места на завтра', [], { catalogText: catalog }).verdict).toBe('ungrounded');
  });
});

describe('план и справка о месте заземляют цены, только когда их несут (разбор 11.11, #3179)', () => {
  const PLAN = 'День 1. Прилёт.\nДень 2. Восхождение на Авачинский — 12 000 ₽ с человека.\nИтого на группу: 24 000 ₽';
  it('план со сметой заземляет цену ответа', () => {
    const g = assessG('Восхождение — 12 000 ₽, итого 24 000 ₽ на двоих.', [{ name: 'make_trip_plan', producedData: true, output: PLAN }]);
    expect(g.verdict).toBe('grounded');
  });
  it('правка плана со сметой — тоже', () => {
    expect(ranDataTool([{ name: 'edit_trip_plan', producedData: true, output: PLAN }])).toBe(true);
  });
  it('план без сметы (отказ словами) цену не заземляет', () => {
    const g = assessG('Тур стоит 12 000 ₽.', [{ name: 'make_trip_plan', producedData: true, output: 'План не собран: число взрослых «сто» не разобрал.' }]);
    expect(g.verdict).toBe('ungrounded');
  });
  it('справка о месте с турами и ценами заземляет, без туров — нет', () => {
    expect(ranDataTool([{ name: 'get_place_info', producedData: true, output: 'Туры к месту: Курильское озеро — 45 000 ₽' }])).toBe(true);
    expect(ranDataTool([{ name: 'get_place_info', producedData: true, output: 'Вулкан Горелый. Опасности: газы.' }])).toBe(false);
  });
  it('план без вывода в журнале — не заземляет: проверить нечем', () => {
    expect(ranDataTool([{ name: 'make_trip_plan', producedData: true }])).toBe(false);
  });
});
