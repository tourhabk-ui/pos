/**
 * Срок, названный словами в тексте поста МЧС (01.12): «до вечера 1 декабря»,
 * «до середины дня 2 декабря», «по 2 декабря».
 *
 * Штормовое МЧС 29.11 «в акваториях Берингова моря и Тихого океана…»
 * (https://max.ru/id4101120929_gos/AaIlhhJSejE, 29.11 07:17 по Москве =
 * 04:17 UTC) действует до вечера 1 декабря, у западных Алеут — до середины дня
 * 2 декабря. В ленте Ведара оно истекло 30.11: правило «на 3 октября»
 * читает только заголовок и только «на …», и пост жил 24 часа по умолчанию.
 *
 * Судит поведение: классификатор постов МЧС и проход сроков.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/database', () => ({ query: vi.fn() }));

import { untilWarningEnd, untilWarningHours } from '@/lib/safety/dated-warning';
import { classifyMchsItems, type SeismicEvent } from '@/lib/services/safety/seismic-parser';
import { capDatedWarnings } from '@/lib/services/safety/dated-warning-cap';
import type { QueryFn } from '@/lib/services/safety/alert-prune';

/** Знак телефона в начале строки поста — символом-кодом: эмодзи в исходниках запрещены. */
const PHONE = '\u260e';

/** Пост дословно (max.ru, абзацы — строками, как их отдаёт канал). */
const STORM_POST = `На Камчатке в акваториях Берингова моря и Тихого океана прогнозируются опасное волнение и штормовой ветер
По данным УГМС, в первой половине дня 30 ноября в подрайоне 11314 (акватория Тихого океана) ожидается опасное волнение высотой 8-10 метров, с распространением вечером в подрайон 11312 (Алеутский  округ).
1 декабря в первой половине ночи опасное волнение распространится на подрайоны 11311 (Алеутский округ) и 11313 (акватория Тихого океана), 1 декабря утром — на подрайоны 11293, 11294 (акватории Берингова моря, прилегающие к побережью Алеутского округа).
В подрайонах 11293, 11294 (акватории Берингова моря, прилегающие к побережью Алеутского округа), 11311 (Алеутский округ) и 11313 (акватория Тихого океана) явление сохранится до вечера 1 декабря. В подрайонах 11312 (Алеутский округ) и 11314 (акватория Тихого океана) — до середины дня 2 декабря.
Вечером 30 ноября в районе 11280 (Олюторский район), а также подрайонах 11291 (Олюторский район) и 11293 (акватория Берингова моря, прилегающая к побережью Алеутского округа) ожидается опасное волнение высотой 8-9 метров. Явление сохранится до второй половины дня 1 декабря.
Также, по данным УГМС, 30 ноября утром в северо-западной части Берингова моря, на побережье Олюторского района прогнозируется штормовой ветер.
Так, в районе 11280 (Олюторский район) ожидается ветер скоростью до 25–30 метров в секунду, порывами — до 40–45 метров в секунду. В подрайонах 11291 и 11292 (Олюторский район) прогнозируются ветер, скорость которого может достигать 35-38 метров в секунду, там ожидается ураган. В районе мыса Африка (побережье Усть-Камчатского округа) прогнозируется ветер скоростью до 25–30 метров в секунду, порывами — до 40–43 метров в секунду.
В указанных акваториях прогнозируется видимость 100 — 500 метров, осадки, на побережье сильная метель. Явления сохранятся до конца дня 30 ноября.В соответствии с прогнозом, силы и средства Главного управления МЧС России по Камчатскому краю готовы оперативно реагировать на возможные чрезвычайные ситуации.
Судоводителям настоятельно рекомендуется принять к сведению прогноз и все меры предосторожности.
${PHONE}Единый номер вызова всех экстренных служб — 112.
ГУ МЧС России по Камчатскому краю в МАХ/ ВКПодписывайся на МЧС России в MAX | ВК`;

const PUB = '2026-11-29T04:17:53Z';
const LINK = 'https://max.ru/id4101120929_gos/AaIlhhJSejE';
/** Конец 2 декабря по Камчатке (UTC+12) — 12:00 UTC 2 декабря. */
const END_DEC_2 = '2026-12-02T12:00:00.000Z';
const HOURS_TO_DEC_2 = Math.ceil((Date.parse(END_DEC_2) - Date.parse(PUB)) / 3_600_000);

describe('срок словами во всём тексте поста', () => {
  it('пост 29.11: из «до вечера 1 декабря», «до середины дня 2 декабря», «до второй половины дня 1 декабря», «до конца дня 30 ноября» — самый поздний, конец 2 декабря по Камчатке', () => {
    expect(untilWarningEnd(STORM_POST, new Date(PUB))?.toISOString()).toBe(END_DEC_2);
    expect(HOURS_TO_DEC_2).toBe(80);
  });

  it('«до утра», «до ночи», «до конца суток», «по N месяца» — конец названного дня', () => {
    const pub = new Date('2026-11-29T04:00:00Z');
    for (const text of ['сохранится до утра 1 декабря', 'до ночи 1 декабря', 'до конца суток 1 декабря', 'с 30 ноября по 1 декабря']) {
      expect(untilWarningEnd(text, pub)?.toISOString(), text).toBe('2026-12-01T12:00:00.000Z');
    }
  });

  it('голое «до 1 декабря» и «по данным» сроком не считаются', () => {
    const pub = new Date('2026-11-29T04:00:00Z');
    expect(untilWarningEnd('ограничение до 1 декабря', pub)).toBeNull();
    expect(untilWarningEnd('По данным УГМС, 30 ноября утром ветер', pub)).toBeNull();
  });

  it('дата в прошлом и дальше недели — не продлевают', () => {
    expect(untilWarningEnd(STORM_POST, new Date('2026-12-03T00:00:00Z'))).toBeNull();
    expect(untilWarningHours('сохранится до вечера 25 декабря', new Date('2026-11-29T04:00:00Z'))).toBeNull();
  });
});

describe('классификатор: пост 29.11 живёт до конца 2 декабря, а не 24 часа', () => {
  const events = classifyMchsItems('max/AaIlhhJSejE', '', STORM_POST, PUB, LINK, 'mchs');

  it('строка «На Камчатке в акваториях…» в ленте — до конца 2 декабря', () => {
    const lead = events.find((e) => e.title.startsWith('На Камчатке в акваториях'));
    expect(lead?.alert_type).toBe('weather');
    expect(lead?.expires_hours).toBe(HOURS_TO_DEC_2);
  });

  it('все погодные события поста продлены; виды и уровни — как без срока в тексте', () => {
    const weather = events.filter((e) => e.alert_type === 'weather');
    expect(weather.length).toBeGreaterThan(0);
    for (const e of weather) expect(e.expires_hours, e.title).toBe(HOURS_TO_DEC_2);
    // Тот же пост, опубликованный после 2 декабря: срока в будущем нет — то,
    // что классификатор решил сам, без продления.
    const late = classifyMchsItems('max/AaIlhhJSejE', '', STORM_POST, '2026-12-03T04:17:53Z', LINK, 'mchs');
    expect(late.map((e) => [e.alert_type, e.severity, e.title, e.affected_zones]))
      .toEqual(events.map((e) => [e.alert_type, e.severity, e.title, e.affected_zones]));
  });

  it('пост без даты — 24 часа, как сейчас', () => {
    const plain = 'На Камчатке в акваториях Берингова моря и Тихого океана прогнозируются опасное волнение и штормовой ветер';
    const [ev] = classifyMchsItems('max/plain', '', plain, PUB, LINK, 'mchs');
    expect(ev?.alert_type).toBe('weather');
    expect(ev?.expires_hours).toBe(24);
  });

  it('дата в прошлом не продлевает: срок — по умолчанию', () => {
    const past = 'На Камчатке в акваториях Берингова моря и Тихого океана прогнозируются опасное волнение и штормовой ветер. Явление сохранится до вечера 28 ноября.';
    const [ev] = classifyMchsItems('max/past', '', past, PUB, LINK, 'mchs');
    expect(ev?.expires_hours).toBe(24);
  });

  it('только продление: срок словами ближе суток срок не укорачивает', () => {
    const soon = 'На Камчатке в акваториях Берингова моря и Тихого океана прогнозируются опасное волнение и штормовой ветер. Явление сохранится до вечера 29 ноября.';
    // 04:17 UTC 29.11 = 16:17 по Камчатке; конец 29.11 по Камчатке — через 8 часов.
    expect(untilWarningHours(soon, new Date(PUB))).toBe(8);
    const [ev] = classifyMchsItems('max/soon', '', soon, PUB, LINK, 'mchs');
    expect(ev?.expires_hours).toBe(24);
  });

  it('пост с заголовком (RSS) — срок из текста под заголовком тоже читается', () => {
    const [ev] = classifyMchsItems('rss/1', 'Штормовое предупреждение', STORM_POST, PUB, LINK);
    expect(ev?.alert_type).toBe('weather');
    expect(ev?.expires_hours).toBe(HOURS_TO_DEC_2);
  });

  it('срок дописан в начало описания строки словами МЧС — проход сроков его увидит', () => {
    const lead = events.find((e) => e.title.startsWith('На Камчатке в акваториях'))!;
    expect(lead.description.startsWith('Срок по сообщению МЧС: до середины дня 2 декабря. ')).toBe(true);
    expect(lead.description.length).toBeLessThanOrEqual(800);
  });

  it('срок не срезает запрет сплава и период сводки, а они — срок (ревью Bugbot 01.12)', () => {
    // Сводка Минтура (по образцу живой 25.09, tests/unit/mintur-bulletin-flood.test.ts) с длинным
    // пунктом о реках: пункт, запрет сплава и период вместе почти упираются в предел 800 знаков.
    const rivers = [
      'Ожидаются разливы на реках Начилова и Большая Быстрая.',
      'На Амчигаче прогнозируется уровень категории неблагоприятного гидрологического явления, на Большой Воровской – уровень, близкий к критерию опасного гидрологического явления.',
      'На реках Камчатка, Козыревка, Еловка, Кирганик, Андриановка, Щапина, Жупанова, Вахиль, Налычева, Авача, Паратунка, Карымчина, Плотникова, Быстрая, Банная, Опала, Голыгина, Кошегочек, Явина, Озерная, Хайрюзова, Белоголовая, Морошечная, Сопочная, Облуковина, Крутогорова, Коль и Пымта сохраняется подъём уровней воды.',
      'Наибольший подъём ожидается в нижнем течении рек Камчатка, Еловка и Козыревка, а также на реках Авача, Паратунка и Плотникова, где вода может выйти на пойму и подтопить грунтовые дороги и мосты.',
    ].join(' ');
    // Пункт, срок, запрет и период вместе длиннее предела: обрезка неизбежна, и проверяется, ЧТО она режет.
    expect(rivers.length + 'Срок по сообщению МЧС: до вечера 1 октября. '.length
      + 'Сплавы на рафтах и резиновых лодках по рекам зоны предупреждения необходимо исключить.'.length
      + 'Период сводки: 06:00 25.09–06:00 26.09. Источник: https://kamgov.ru/mintur'.length).toBeGreaterThan(800);
    const bulletin = [
      'Перед поездкой по Камчатке обязательно проверьте актуальную обстановку.',
      rivers,
      'По данным УГМС, явление сохранится до вечера 1 октября.',
      'Сплавы на рафтах и резиновых лодках по рекам зоны предупреждения необходимо исключить.',
      'В Петропавловск-Камчатском, Вилючинском и Елизовском округах сохраняется режим повышенной готовности из-за угрозы выхода медведей в населённые пункты.',
      'Период сводки — с 06:00 25.09 по 06:00 26.09.',
    ].join('\n\n');
    const out = classifyMchsItems('mchs/mintur', 'Еженедельная оперативная сводка о доступности туристических объектов',
      bulletin, '2026-09-25T10:00:00Z', 'https://kamgov.ru/mintur', 'mchs');
    const flood = out.find((e) => e.alert_type === 'flood' && /Воровск/.test(e.description))!;
    expect(flood).toBeDefined();
    expect(flood.expires_hours).toBeGreaterThan(24);
    expect(flood.description.length).toBeLessThanOrEqual(800);
    expect(flood.description).toMatch(/^Срок по сообщению МЧС: до вечера 1 октября\. /);
    expect(flood.description).toMatch(/Сплавы на рафтах .* исключить/);
    expect(flood.description).toMatch(/Период сводки: 06:00 25\.09–06:00 26\.09\./);
  });

  it('дата ремонта дороги («закрыто с 30 ноября по 4 декабря») погоду не продлевает', () => {
    const post = [
      'По данным Камчатского ЦГМС, 29 ноября в Петропавловске-Камчатском и Елизовском районе ожидается сильный ветер с порывами до 30 метров в секунду, метель.',
      'В Мильковском районе 29 ноября ожидается сильный снег.',
      'В связи с ремонтом моста движение по автодороге Мильково — Ключи закрыто с 30 ноября по 4 декабря.',
    ].join('\n');
    const out = classifyMchsItems('max/road', '', post, PUB, LINK, 'mchs');
    const weather = out.filter((e) => e.alert_type === 'weather');
    expect(weather.length).toBeGreaterThan(0);
    for (const e of weather) expect(e.expires_hours, e.title).toBeLessThanOrEqual(24);
  });

  it('запрет туристам в посте не срезает названный МЧС срок до 48 часов', () => {
    const post = `${STORM_POST}\nТуристическим группам запрещается выход на маршруты.`;
    const out = classifyMchsItems('max/ban', '', post, PUB, LINK, 'mchs');
    for (const e of out.filter((x) => x.alert_type === 'weather')) expect(e.expires_hours, e.title).toBe(HOURS_TO_DEC_2);
  });
});

/** Строка базы из события классификатора — как её пишет приём: описание до 800 знаков, срок от публикации. */
function rowOf(ev: SeismicEvent, i: number, pub: string) {
  return {
    id: String(i), title: ev.title, description: ev.description.slice(0, 800),
    created_at: pub, expires_at: new Date(Date.parse(pub) + ev.expires_hours * 3_600_000).toISOString(),
  };
}

async function capRows(rows: ReturnType<typeof rowOf>[]) {
  const updates: Array<{ ids: string[]; ends: string[] }> = [];
  const q = (async (sql: string, params: unknown[]) => {
    if (/^\s*SELECT/i.test(sql)) return { rows };
    updates.push({ ids: params[0] as string[], ends: params[1] as string[] });
    return { rows: [] };
  }) as unknown as QueryFn;
  await capDatedWarnings(q);
  const cut = new Map<string, string>();
  for (const u of updates) u.ids.forEach((id, k) => cut.set(id, u.ends[k]));
  return rows.map((r) => cut.get(r.id) ?? r.expires_at);
}

describe('проход сроков на строках, которые пишет классификатор', () => {
  it('RSS «…на 30 ноября» с полным постом: «до середины дня 2 декабря» после 800-го знака не теряется', async () => {
    const out = classifyMchsItems('rss/2', 'Штормовое предупреждение на 30 ноября', STORM_POST, PUB, LINK);
    expect(STORM_POST.indexOf('до середины дня 2 декабря')).toBeGreaterThan(800);
    const [end] = await capRows(out.map((e, i) => rowOf(e, i, PUB)));
    // Не раньше конца 2 декабря по Камчатке (12:00 UTC): прежний проход обрезал бы до 30 ноября.
    expect(Date.parse(end)).toBeGreaterThanOrEqual(Date.parse(END_DEC_2));
  });

  it('пост MAX без заголовка: строка «…на 30 ноября» без срока в себе не режется ниже «до вечера 1 декабря»', async () => {
    const post = [
      'Экстренное предупреждение на 30 ноября: в Петропавловске-Камчатском ожидается сильный ветер с порывами до 30 метров в секунду и метель.',
      'По данным Камчатского ЦГМС, на побережье Авачинского залива ожидается сильный снег.',
      'Явление сохранится до вечера 1 декабря.',
      'В связи с ремонтом моста движение по автодороге Мильково — Ключи закрыто с 30 ноября по 4 декабря.',
    ].join('\n');
    const out = classifyMchsItems('max/b', '', post, PUB, LINK, 'mchs');
    const weather = out.filter((e) => e.alert_type === 'weather');
    expect(weather.length).toBeGreaterThan(0);
    const ends = await capRows(weather.map((e, i) => rowOf(e, i, PUB)));
    for (const end of ends) expect(Date.parse(end)).toBeGreaterThanOrEqual(Date.parse('2026-12-01T12:00:00.000Z'));
  });
});

describe('проход сроков не срезает продлённое', () => {
  it('«на 30 ноября … сохранится до вечера 1 декабря» — срок не режется до 30-го', async () => {
    const updates: unknown[][] = [];
    const q = (async (sql: string, params: unknown[]) => {
      if (/^\s*SELECT/i.test(sql)) {
        return { rows: [{
          id: '1', title: 'Штормовое предупреждение на 30 ноября',
          description: 'Опасное волнение сохранится до вечера 1 декабря.',
          created_at: '2026-11-29T04:17:53Z', expires_at: '2026-12-01T12:00:00Z',
        }, {
          id: '2', title: 'Штормовое предупреждение на 30 ноября',
          description: 'Опасное волнение.',
          created_at: '2026-11-29T04:17:53Z', expires_at: '2026-12-01T12:00:00Z',
        }] };
      }
      updates.push(params);
      return { rows: [] };
    }) as unknown as QueryFn;
    const r = await capDatedWarnings(q);
    expect(r.capped).toBe(1);
    expect(updates[0][0]).toEqual(['2']);
  });
});
