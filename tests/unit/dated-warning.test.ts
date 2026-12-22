import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { datedWarningEnd, datedWarningHours, DATED_WARNING_TYPES, namedDayEnded } from '@/lib/safety/dated-warning';
import { classifyMchsItem } from '@/lib/services/safety/seismic-parser';
import { capDatedWarnings } from '@/lib/services/safety/dated-warning-cap';
import type { QueryFn } from '@/lib/services/safety/alert-prune';

// Случай 03.10: «Экстренное предупреждение на 3 октября» висело паводком 120 ч.
const PUB = new Date('2026-10-02T21:00:00Z'); // 3 октября 09:00 по Камчатке

describe('предупреждение живёт до конца названного дня', () => {
  it('«на 3 октября 2026 г.» — до 12:00 UTC 3 октября (полночь по Камчатке)', () => {
    expect(datedWarningEnd('Экстренное предупреждение на 3 октября 2026 г. (сильный дождь)', PUB)?.toISOString())
      .toBe('2026-10-03T12:00:00.000Z');
    expect(datedWarningHours('Экстренное предупреждение на 3 октября 2026 г.', PUB)).toBe(15);
  });

  it('диапазон и части суток — берётся последний день', () => {
    expect(datedWarningEnd('Предупреждение на 3-4 октября', PUB)?.toISOString()).toBe('2026-10-04T12:00:00.000Z');
    expect(datedWarningEnd('Предупреждение на ночь 3 и день 4 октября', PUB)?.toISOString()).toBe('2026-10-04T12:00:00.000Z');
  });

  it('«не знаю» — без даты, день прошёл, дальше недели, «до» вместо «на»', () => {
    expect(datedWarningEnd('Прогнозируется подъем уровней воды на реках', PUB)).toBeNull();
    expect(datedWarningEnd('Предупреждение на 1 октября', PUB)).toBeNull();
    expect(datedWarningEnd('Предупреждение на 20 октября', PUB)).toBeNull();
    expect(datedWarningEnd('Ограничения до 5 октября', PUB)).toBeNull();
    expect(datedWarningEnd('Рассчитано на 3 октября', new Date('invalid'))).toBeNull();
  });

  it('декабрь → январь следующего года', () => {
    expect(datedWarningEnd('Предупреждение на 1 января', new Date('2026-12-31T05:00:00Z'))?.toISOString())
      .toBe('2027-01-01T12:00:00.000Z');
  });
});

describe('классификатор ставит срок по названному дню', () => {
  it('паводковое «на 3 октября» — не 120 часов', () => {
    const ev = classifyMchsItem('t1', 'Экстренное предупреждение на 3 октября 2026 г. (сильный дождь)',
      'Ожидается сильный дождь, подъем уровней воды на реках южной половины края.', PUB.toUTCString(), 'https://x');
    expect(ev?.alert_type).toBe('flood');
    expect(ev?.expires_hours).toBe(15);
  });

  it('паводок без даты сохраняет свой срок', () => {
    const ev = classifyMchsItem('t2', 'Прогнозируется подъем уровней воды на реках южной половины края',
      '', PUB.toUTCString(), 'https://x');
    expect(ev?.alert_type).toBe('flood');
    expect(ev?.expires_hours).toBe(120);
  });

  it('погодное «на 3 октября», опубликованное накануне, держится весь день, а не 24 ч', () => {
    const pub = new Date('2026-10-02T06:00:00Z');
    const ev = classifyMchsItem('t3', 'Экстренное предупреждение на 3 октября (сильный дождь)',
      'Предупреждаем: ожидается сильный дождь.', pub.toUTCString(), 'https://x');
    expect(ev?.alert_type).toBe('weather');
    expect(ev?.expires_hours).toBe(30);
  });
});

describe('живые строки догоняет крон приёма', () => {
  const ingest = readFileSync('app/api/cron/safety-ingest/route.ts', 'utf8');
  it('capDatedWarnings вызывается в обоих путях приёма до пересчёта статуса', () => {
    const calls = ingest.match(/safely\('dated-cap', \(\) => capDatedWarnings\(query\)\)/g) ?? [];
    expect(calls.length).toBe(2);
    expect(ingest).toMatch(/dated_caps: datedCaps \?\? null/);
  });
  it('уборка только сокращает срок', () => {
    const cap = readFileSync('lib/services/safety/dated-warning-cap.ts', 'utf8');
    expect(cap).toMatch(/LEAST\(ea\.expires_at, v\.end_at\)/);
  });
});

// 19.11: лента МЧС перепубликовала «Экстренное предупреждение на 5 декабря
// 2025 г. (сгонно-нагонные явления)» как новое — и оно ушло уведомлением
// «угроза цунами». Год из заголовка не читался.
describe('прошедший названный день — не действующее предупреждение', () => {
  const NOV19 = new Date('2026-11-19T22:00:00Z'); // 20 ноября 10:00 по Камчатке

  it('год из заголовка читается: «на 5 декабря 2025 г.» кончился, «на 5 декабря» — впереди', () => {
    expect(namedDayEnded('Экстренное предупреждение на 5 декабря 2025 г. (сгонно - нагонные явления)', NOV19)).toBe(true);
    expect(namedDayEnded('Экстренное предупреждение на 5 декабря (сгонно - нагонные явления)', NOV19)).toBe(false);
    expect(namedDayEnded('Экстренное предупреждение на 20 ноября 2026 г. (штормовой ветер)', NOV19)).toBe(false);
    expect(datedWarningEnd('Экстренное предупреждение на 5 декабря 2025 г.', NOV19)).toBeNull();
  });

  it('день до публикации без года — кончился; без дня — судить не о чем', () => {
    expect(namedDayEnded('Экстренное предупреждение на 18 ноября', NOV19)).toBe(true);
    expect(namedDayEnded('Экстренное предупреждение на 1 января', new Date('2026-12-31T05:00:00Z'))).toBe(false);
    expect(namedDayEnded('Прогнозируется штормовой ветер', NOV19)).toBe(false);
    expect(namedDayEnded('на 5 декабря 2025 г.', new Date('invalid'))).toBe(false);
  });

  it('классификатор не берёт перепубликованное старое предупреждение — и не делает из него цунами', () => {
    const ev = classifyMchsItem('t-old',
      'Экстренное предупреждение на 5 декабря 2025 г. (сгонно - нагонные явления)',
      'По информации Камчатского ЦГМС 5 декабря ожидаются сгонно-нагонные явления. Возможна угроза цунами — уйдите от берега.',
      NOV19.toUTCString(), 'https://41.mchs.gov.ru/x');
    expect(ev).toBeNull();
  });

  it('то же предупреждение на день впереди проходит, как раньше', () => {
    const ev = classifyMchsItem('t-new',
      'Экстренное предупреждение на 20 ноября 2026 г. (штормовой ветер)',
      'Ожидается штормовой ветер до 30 м/с.', NOV19.toUTCString(), 'https://41.mchs.gov.ru/y');
    expect(ev).not.toBeNull();
  });
});

// 22.12 (#4499): «До 21 декабря включительно на территории края действует
// лавинная опасность» (МЧС, 21.12) стояло 22 декабря верхним предупреждением
// края со сроком в ленте до 24-го: лавинам полагалось 72 часа от публикации,
// а оборот «до … включительно» никто не читал.
describe('«до N месяца включительно» — последний день назвал автор (#4499)', () => {
  const AVALANCHE = 'До 21 декабря включительно на территории края действует лавинная опасность';
  const PUB_DEC21 = new Date('2026-12-20T22:30:00Z'); // 21 декабря 10:30 по Камчатке
  const END_DEC21 = '2026-12-21T12:00:00.000Z';
  const HOURS_TO_END = Math.ceil((Date.parse(END_DEC21) - PUB_DEC21.getTime()) / 3_600_000);

  it('срок — конец названного дня по Камчатке; год из текста читается; голое «до» по-прежнему не срок', () => {
    expect(datedWarningEnd(AVALANCHE, PUB_DEC21)?.toISOString()).toBe(END_DEC21);
    expect(datedWarningEnd('Лавинная опасность сохраняется до 21 декабря 2026 г. включительно', PUB_DEC21)?.toISOString()).toBe(END_DEC21);
    expect(datedWarningHours(AVALANCHE, PUB_DEC21)).toBe(HOURS_TO_END);
    expect(datedWarningEnd('Лавинная опасность до 21 декабря 2026 года включительно', PUB_DEC21)?.toISOString()).toBe(END_DEC21);
    expect(datedWarningEnd('Лавинная опасность до 21 декабря (включительно)', PUB_DEC21)?.toISOString()).toBe(END_DEC21);
    // Два названных дня — срок по позднему, а не по первому попавшемуся.
    expect(datedWarningEnd('Прогноз на 19 декабря: лавинная опасность до 21 декабря включительно', new Date('2026-12-18T22:00:00Z'))?.toISOString()).toBe(END_DEC21);
    expect(datedWarningEnd('Лавинная опасность до 19 декабря включительно, предупреждение на 21 декабря', new Date('2026-12-18T22:00:00Z'))?.toISOString()).toBe(END_DEC21);
    // Две даты «включительно»: срок по поздней, а прошедшая первая — не перепубликация (ревью #4502).
    const prolonged = 'Лавинная опасность, объявленная до 19 декабря включительно, продлена до 23 декабря включительно';
    const PUB_DEC20 = new Date('2026-12-19T22:00:00Z'); // 20 декабря по Камчатке
    expect(datedWarningEnd(prolonged, PUB_DEC20)?.toISOString()).toBe('2026-12-23T12:00:00.000Z');
    expect(namedDayEnded(prolonged, PUB_DEC20)).toBe(false);
    // Срок задаёт поздняя дата; она дальше недели — «не знаю», а не отменённая ближняя (ревью #4502).
    expect(datedWarningEnd('Предупреждение на 19 декабря: лавинная опасность до 31 декабря включительно', new Date('2026-12-18T22:00:00Z'))).toBeNull();
    expect(datedWarningEnd('Лавинная опасность, объявленная до 19 декабря включительно, продлена до 31 декабря включительно', new Date('2026-12-18T22:00:00Z'))).toBeNull();
    // Год у одной даты относится ко всем датам заголовка: прошлогоднее с продлением — тоже прошлогоднее.
    const NOV19 = new Date('2026-11-19T22:00:00Z');
    expect(namedDayEnded('Экстренное предупреждение на 5 декабря 2025 г.: явление сохранится до 7 декабря включительно', NOV19)).toBe(true);
    expect(datedWarningEnd('Экстренное предупреждение на 5 декабря 2025 г.: явление сохранится до 7 декабря включительно', NOV19)).toBeNull();
    expect(namedDayEnded('Экстренное предупреждение на 5 декабря: явление сохранится до 7 декабря включительно', NOV19)).toBe(false);
    // Год-опора не отменяет переход через Новый год: 2 января после «30 декабря 2026 г.» — 2027-й.
    const DEC30 = new Date('2026-12-29T22:00:00Z');
    const newYear = 'Экстренное предупреждение на 30 декабря 2026 г.: метель сохранится до 2 января включительно';
    expect(datedWarningEnd(newYear, DEC30)?.toISOString()).toBe('2027-01-02T12:00:00.000Z');
    expect(namedDayEnded(newYear, DEC30)).toBe(false);
    // Год назван у январской даты — декабрьская без года остаётся в уходящем году, а не через год.
    const prolongedNY = 'Лавинная опасность, объявленная до 30 декабря включительно, продлена до 2 января 2027 г. включительно';
    expect(datedWarningEnd(prolongedNY, DEC30)?.toISOString()).toBe('2027-01-02T12:00:00.000Z');
    expect(namedDayEnded(prolongedNY, DEC30)).toBe(false);
    // Дата без года задолго до опоры — прошлая, а не следующего года: срок — по опоре.
    expect(datedWarningEnd('Предупреждение на 5 декабря 2026 г. (ветер): ограничения, введённые до 1 ноября включительно, сняты', new Date('2026-12-04T22:00:00Z'))?.toISOString())
      .toBe('2026-12-05T12:00:00.000Z');
    expect(datedWarningEnd('До 21 декабря на территории края действует лавинная опасность', PUB_DEC21)).toBeNull();
    expect(datedWarningEnd('Ограничения до 5 октября', PUB)).toBeNull();
  });

  it('перепубликованное 22 декабря — уже не действующее предупреждение', () => {
    expect(namedDayEnded(AVALANCHE, new Date('2026-12-21T22:00:00Z'))).toBe(true);
    expect(namedDayEnded(AVALANCHE, PUB_DEC21)).toBe(false);
  });

  it('классификатор: лавинное с датой живёт до её конца, а не 72 часа; без даты — свои 72', () => {
    const dated = classifyMchsItem('av-1', AVALANCHE,
      'Противолавинный центр: повышенная опасность схода снежных лавин в горных районах Елизовского, Усть-Большерецкого, Мильковского и Усть-Камчатского округов.',
      PUB_DEC21.toUTCString(), 'https://41.mchs.gov.ru/av');
    expect(dated?.alert_type).toBe('avalanche');
    expect(dated?.expires_hours).toBe(HOURS_TO_END);
    const plain = classifyMchsItem('av-2', 'На территории края действует лавинная опасность',
      'Противолавинный центр: повышенная опасность схода снежных лавин в горных районах.',
      PUB_DEC21.toUTCString(), 'https://41.mchs.gov.ru/av2');
    expect(plain?.alert_type).toBe('avalanche');
    expect(plain?.expires_hours).toBe(72);
  });

  it('проход сроков срезает уже лежащую лавинную строку до названного дня и смотрит на тип avalanche', async () => {
    const updates: Array<{ ids: string[]; ends: string[] }> = [];
    let requestedTypes: string[] = [];
    const q = (async (sql: string, params: unknown[]) => {
      if (/SELECT id::text/.test(sql)) {
        requestedTypes = params[0] as string[];
        return { rows: [
          { id: 'a', title: AVALANCHE, description: null, created_at: PUB_DEC21.toISOString(), expires_at: '2026-12-23T22:30:00.000Z' },
          { id: 'b', title: 'На территории края действует лавинная опасность', description: null, created_at: PUB_DEC21.toISOString(), expires_at: '2026-12-23T22:30:00.000Z' },
        ] };
      }
      updates.push({ ids: params[0] as string[], ends: params[1] as string[] });
      return { rows: [] };
    }) as unknown as QueryFn;
    const res = await capDatedWarnings(q);
    expect(requestedTypes).toContain('avalanche');
    expect(DATED_WARNING_TYPES).toContain('avalanche');
    expect(res).toEqual({ checked: 2, capped: 1 });
    expect(updates).toEqual([{ ids: ['a'], ends: [END_DEC21] }]);
  });
});
