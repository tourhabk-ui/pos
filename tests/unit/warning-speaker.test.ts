/**
 * Строка предупреждения называет того, кто сообщил (21.11, слово владельца
 * «карт-бланш» на вопрос о подписи сводки).
 *
 * До этой правки каждая строка под ответом Кузьмича и на дне плана начиналась
 * с «МЧС»: «МЧС о вулкане Шивелуч: не ближе 10 км к вершине (источник
 * t.me/visitkamchatka41/…)». Выборка предупреждений (`volcanic_eruption`,
 * `road_closure`) берёт строки любой ленты — сводку с турпортала края, пост
 * КБГС РАН об извержении, — и слова сейсмологов шли туристу под подписью МЧС.
 *
 * Сторож держит — вызовом:
 *   - кто сообщил выводится из номера записи ленты тем же правилом, что
 *     подписывает тревоги в обстановке по краю (`alertOrigin`);
 *   - строка КБГС РАН и строка турпортала не начинаются с «МЧС»;
 *   - источник не узнан — «Сводка», а не ведомство наугад;
 *   - сводка-итог из разных лент называет все;
 *   - блок промпта несёт «кто сообщил» и разбор возвращает его;
 *   - правка плана узнаёт строку с любым «кто сообщил» и прежнюю «МЧС …».
 */
import { describe, expect, it } from 'vitest';
import {
  appendOfferingFlags, formatWarningBlock, isOfferingNote, offeringSentence, roadBannerTitle, UNKNOWN_SPEAKER,
  warningDigest, warningSpeaker, warningsFromBlock, warningsFromRows, type AlertWarningRow,
} from '@/lib/safety/mchs-bulletin';
import { classifyMchsItems, classifyMessage } from '@/lib/services/safety/seismic-parser';

const KBGS_ROW: AlertWarningRow = {
  alert_type: 'volcanic_eruption', title: 'Извержение вулкана Шивелуч — высота 5.7 км', volcano_name: 'Шивелуч',
  description: 'Пепловый выброс до 5700 м над уровнем моря.', source_url: 'https://t.me/kbgsras/7001', external_id: 't.me/kbgsras/7001',
};
const PORTAL_ROW: AlertWarningRow = {
  alert_type: 'volcanic_eruption', title: 'Вулкан Шивелуч: не ближе 10 км к вершине', volcano_name: 'Шивелуч',
  description: 'Шивелуч — разрешено приближение радиусе не более, чем на 10 км от вершины.',
  source_url: 'https://t.me/visitkamchatka41/4983', external_id: 'visitkamchatka/2026-11-19/vshv',
};
const MCHS_ROAD: AlertWarningRow = {
  alert_type: 'road_closure', title: 'Мильковский округ: проезд закрыт', description: 'Проезд закрыт.',
  source_url: 'https://vk.com/wall-45534680_11612', external_id: 'vk_mchs/2026-11-19/r1',
};
const NOBODY_ROW: AlertWarningRow = {
  alert_type: 'volcanic_eruption', title: 'Вулкан Мутновский: не приближаться', volcano_name: 'Мутновский',
  description: '', source_url: null, external_id: null,
};

describe('кто сообщил — по номеру записи ленты', () => {
  it.each([
    ['vk_mchs/2026-11-19/t1', null, 'МЧС'],
    ['mchs/2026-11-19/x', null, 'МЧС'],
    ['max_mchs/2026-11-19/x', null, 'МЧС'],
    ['visitkamchatka/2026-11-19/vshv', 'https://t.me/visitkamchatka41/4983', 'Турпортал края'],
    ['t.me/kbgsras/7001', null, 'КБГС РАН'],
    ['manual-1', null, 'Запись администратора Ведара'],
    ['t.me/some_channel/5', null, 'Telegram-канал @some_channel'],
  ])('%s → %s', (id, url, who) => {
    expect(warningSpeaker(id, url)).toBe(who);
  });

  it('номер не узнан — null, а не «МЧС»', () => {
    expect(warningSpeaker(null, null)).toBeNull();
    expect(warningSpeaker('что-то/1', 'https://example.org/1')).toBeNull();
  });

  it('пост КБГС РАН об извержении попадает в выборку и подписан «КБГС РАН»', () => {
    // Строка ленты — та, что пишет разбор поста КБГС РАН.
    const event = classifyMessage('t.me/kbgsras/7001', 'На вулкане Шивелуч пепловый выброс до 5700 м над уровнем моря.', '2026-11-20T00:00:00Z');
    expect(event?.alert_type).toBe('volcanic_eruption');
    const [w] = warningsFromRows([{ ...KBGS_ROW, title: event!.title, external_id: event!.source_id }]);
    expect(offeringSentence(w)).toMatch(/^КБГС РАН о вулкане Шивелуч: /);
  });
});

describe('строка под ответом и на дне плана', () => {
  const ws = warningsFromRows([KBGS_ROW, PORTAL_ROW, MCHS_ROAD, NOBODY_ROW]);
  const said = ws.map(offeringSentence);

  it('каждая начинается с того, кто сообщил; чужие слова не подписаны «МЧС»', () => {
    expect(said[0]).toMatch(/^КБГС РАН о вулкане Шивелуч: извержение — высота 5\.7 км/);
    expect(said[1]).toMatch(/^Турпортал края о вулкане Шивелуч: не ближе 10 км к вершине/);
    expect(said[2]).toMatch(/^МЧС: проезд закрыт — Мильковск/);
    expect(said[3]).toBe(`${UNKNOWN_SPEAKER} о вулкане Мутновский: не приближаться.`);
    for (const s of [said[0], said[1], said[3]]) expect(s).not.toMatch(/МЧС/);
  });

  it('дорога: сказано, что с проездом, — из заголовка или описания; не сказано — ничего не добавлено', () => {
    const road = (title: string, description: string) =>
      offeringSentence(warningsFromRows([{ ...MCHS_ROAD, title, description }])[0]);
    expect(road('Усть-Большерецкий округ', 'Проезд временно закрыт из-за метели.')).toMatch(/^МЧС: проезд закрыт — Усть-Большерецк/);
    expect(road('Елизовский округ: проезд ограничен', 'Ранее закрытая дорога расчищена.')).toMatch(/^МЧС: проезд ограничен — Елизовск/);
    // Что с дорогой теперь, «была закрыта» не говорит: слова источника — целиком.
    expect(road('Елизовский округ: проезд ограничен', 'Ранее дорога была закрыта.')).toContain('«Ранее дорога была закрыта. Елизовский округ: проезд ограничен»');
    expect(road('Соболевский округ: проезд разрешён только дорожной технике', '')).toMatch(/проезд только для спецтранспорта — /);
    const silent = road('Мильковский округ', 'Метель, видимость 200 метров.');
    expect(silent).toMatch(/^МЧС: проезд — Мильковск/);
    expect(silent).not.toContain('«');
    expect(road('Мильковский округ', 'Дорога не только закрыта, но и занесена.')).toMatch(/^МЧС: проезд закрыт — Мильковск/);
    expect(road('Мильковский округ', 'Действует пропускной режим.')).toMatch(/^МЧС: проезд ограничен — Мильковск/);
    for (const s of [silent, road('Елизовский округ: проезд ограничен', '')]) expect(isOfferingNote(s)).toBe(true);
  });

  // Слово с оговоркой правило не толкует: говорит фраза источника (ревью 23.12).
  const TAIL = ' Период сводки: 06:00 22.12–06:00 23.12. Источник: https://vk.com/mchs/1';
  const hedged = (description: string) => warningsFromRows([{ ...MCHS_ROAD, title: 'Мильковский округ', description: `${description}.${TAIL}` }])[0];

  it.each([
    'Дорога не закрыта, проезд ограничен', 'Дорога пока не закрыта', 'Дорога закрыта не будет', 'Дорога не полностью перекрыта',
    'Движение без ограничений', 'Ограничения движения сняты', 'Ограничения сняты частично', 'Ограничения сняты не полностью', 'Ограничения движения сняты не будут',
    'Сняты ограничения для легковых машин', 'Ограничения движения планируют снять завтра', 'Нет ограничений на дороге',
    'Пропускной режим отменён', 'Снят пропускной режим', 'Пропускной режим не вводится', 'Не действует пропускной режим',
    'Открыта ранее закрытая дорога, снег с ограниченной видимостью', 'Утром проезд был временно закрыт', 'Размыв дороги у моста через р. Быстрая, 115.5 км',
  ])('дорога: слово с оговоркой — фразой источника: %s', (phrase) => {
    const w = hedged(phrase);
    const note = offeringSentence(w);
    expect(note).toContain(`МЧС: проезд — Мильковск: «${phrase}» (`);
    expect(isOfferingNote(note)).toBe(true);
    // Та же фраза — в сводке-итоге, в блоке промпта и после его разбора.
    expect(warningDigest([w])).toContain(`проезд — Мильковск: «${phrase}»`);
    const block = formatWarningBlock([w]);
    expect(block).toContain(`| сказано «${phrase}» |`);
    expect(offeringSentence(warningsFromBlock(block)[0])).toBe(note);
  });

  it('фраза о дороге берётся из середины сводки, а новость об открытии закрытием не становится', () => {
    expect(hedged('Метель. Дорога пока не закрыта. Берегите себя').quote).toBe('Дорога пока не закрыта');
    // Точки в конце поста нет — наш хвост с периодом и ссылкой в цитату не попадает.
    const [bare] = warningsFromRows([{ ...MCHS_ROAD, title: 'Мильковский округ', description: `Дорога пока не закрыта${TAIL}` }]);
    expect(bare.quote).toBe('Дорога пока не закрыта');
    const opened = hedged('Парк открыл маршрут на перевал. Сроки открытия и закрытия маршрута зависят от погоды');
    expect(opened.statement).toBeNull();
    expect(opened.quote).toBe('Сроки открытия и закрытия маршрута зависят от погоды');
  });

  it('«до снятия предупреждения» — срок закрытия, а не оговорка', () => {
    for (const until of ['до снятия штормового предупреждения', 'до отмены режима', 'временно, до снятия предупреждения']) {
      expect(roadBannerTitle(`В Быстринском округе движение закрыто ${until}.`)).toBe('Быстринск: проезд закрыт');
    }
    expect(hedged('Проезд ограничен до снятия предупреждения').statement).toBe('ограничен');
    expect(hedged('Проезд не закрыт до снятия предупреждения').statement).toBeNull();
  });

  it('прямое закрытие в соседней фразе оговорка не прячет', () => {
    for (const text of ['Ограничения на въезде сняты. Дорога к морю закрыта', 'Дорога к морю закрыта. Ограничения на въезде сняты']) {
      expect(hedged(text).statement).toBe('закрыт');
      expect(roadBannerTitle(`Мильковский округ. ${text}.`)).toBe('Мильковск: проезд закрыт');
    }
    const [byTitle] = warningsFromRows([{ ...MCHS_ROAD, title: 'Мильковский округ: ограничения сняты частично', description: 'Для автобусов дорога закрыта.' }]);
    expect(byTitle.statement).toBe('закрыт');
    // Мягкое слово заголовка строгого слова описания не прячет, и наоборот.
    for (const [title, description, want] of [
      ['проезд ограничен', 'Проезд временно закрыт из-за метели.', 'закрыт'], ['проезд закрыт', 'Ограничен въезд автобусов.', 'закрыт'],
      ['проезд ограничен', 'Проезд разрешён только дорожной технике.', 'только для спецтранспорта'],
    ]) {
      expect(warningsFromRows([{ ...MCHS_ROAD, title: `Мильковский округ: ${title}`, description }])[0].statement).toBe(want);
    }
  });

  it.each([
    // Закрытие с оговоркой: мягкое слово рядом его не заслоняет.
    ['Мильковский округ: проезд ограничен', 'Проезд закрыт не только для автобусов', 'Проезд закрыт не только для автобусов. Мильковский округ: проезд ограничен'],
    ['Мильковский округ', 'Дорога закрыта, пропускной режим снят. Въезд автобусов ограничен', 'Дорога закрыта, пропускной режим снят. Въезд автобусов ограничен'],
    ['Мильковский округ', 'Проезд разрешён только дорожной технике. Ограничения для автобусов сняты', 'Проезд разрешён только дорожной технике. Ограничения для автобусов сняты'],
    // Ограничение рядом с «не закрыта» тоже не пропадает.
    ['Мильковский округ', 'Дорога не закрыта. Проезд ограничен', 'Дорога не закрыта. Проезд ограничен'],
    // Дорога и видимость, названные раньше, — не то, что сказано о проезде.
    ['Мильковский округ', 'На дороге снег, ограниченная видимость. Ограничения сняты частично', 'Ограничения сняты частично'],
    ['Мильковский округ', 'На дороге метель. Дорога к посёлку заметена', 'На дороге метель'],
    // Заголовок — обрезанное начало описания: дважды не говорится.
    ['Дорога пока не закрыта, но на ней…', 'Дорога пока не закрыта, но на ней снег, Мильковский округ', 'Дорога пока не закрыта, но на ней снег, Мильковский округ'],
  ])('оговорка рядом с прямым словом — все фразы о проезде: %s | %s', (title, description, quote) => {
    const [w] = warningsFromRows([{ ...MCHS_ROAD, title, description: `${description}.` }]);
    expect(w.statement).toBeNull();
    expect(w.quote).toBe(quote);
    expect(offeringSentence(w)).toContain(`проезд — Мильковск: «${quote}»`);
  });

  it('фразы не вместились — закрытие впереди обрезанного', () => {
    const [w] = warningsFromRows([{ ...MCHS_ROAD, title: 'Мильковский округ', description: `Ограничения сняты ${'для техники '.repeat(24)}. Дорога закрыта не для всех.` }]);
    expect(w.quote).toMatch(/^Дорога закрыта не для всех\. Ограничения сняты для техники .+…$/);
    expect(w.quote!.length).toBeLessThanOrEqual(300);
  });

  it('ответ, назвавший проезд своим словом, получает фразу источника; приведший её — нет', () => {
    const w = hedged('Ограничения сняты частично, размыв на 115.5 км');
    expect(appendOfferingFlags('В Мильковском районе проезд ограничен.', [w])).toContain(offeringSentence(w));
    const own = 'В Мильковском районе, по сводке, ограничения сняты частично, размыв на 115.5 км.';
    expect(appendOfferingFlags(own, [w])).toBe(own);
  });

  it('длинная фраза источника обрывается на слове', () => {
    const long = `Дорога не закрыта, ${'но на ней работает техника, '.repeat(12)}будьте внимательны`;
    const [w] = warningsFromRows([{ ...MCHS_ROAD, title: 'Мильковский округ', description: `${long}.` }]);
    expect(w.quote).toMatch(/^Дорога не закрыта, .+[а-яё]…$/);
    expect(w.quote!.length).toBeLessThanOrEqual(300);
  });

  it('заголовок строки без заголовка говорит слово, только когда оно сказано прямо', () => {
    expect(roadBannerTitle('В Мильковском округе дорога закрыта.')).toBe('Мильковск: проезд закрыт');
    expect(roadBannerTitle('В Елизовском округе действует пропускной режим.')).toBe('Елизовск: проезд ограничен');
    expect(roadBannerTitle('В Мильковском округе размыв дороги, образовался овраг.')).toBeNull();
    // В ленте строка с оговоркой называется словами источника.
    const titles = (text: string) => classifyMchsItems('vk.com/mchs_kamchatka/9', '', text, '2026-12-23T00:00:00Z', 'https://vk.com/mchs_kamchatka/9', 'vk_mchs').map((e) => e.title);
    for (const said of ['В Елизовском округе дорога не закрыта, движение не ограничено', 'В Елизовском округе дорога ранее была закрыта, сейчас движение открыто']) {
      expect(titles(`${said}.`)).toEqual([said]);
    }
    expect(titles('В Усть-Большерецком округе закрыт проезд для всех видов транспорта.')).toEqual(['Усть-Большерецк: проезд закрыт']);
  });

  it('состояние дороги проходит через блок промпта и обратно', () => {
    const rows = warningsFromRows([MCHS_ROAD]);
    const block = formatWarningBlock(rows);
    expect(block).toMatch(/^дорога \| Мильковск[^|]* \| проезд закрыт \| период /m);
    expect(offeringSentence(warningsFromBlock(block)[0])).toBe(offeringSentence(rows[0]));
  });

  it('сводка не называет закрытую дорогу ограниченной и не повторяется под ответом', () => {
    const two = warningsFromRows([MCHS_ROAD, { ...MCHS_ROAD, external_id: 'mchs/2026-11-20/z', title: 'Елизовский округ: проезд ограничен', description: '' }]);
    const digest = warningDigest(two) ?? '';
    expect(digest).toMatch(/проезд закрыт: Мильковск[^.]*\. Проезд ограничен: Елизовск/i);
    // Чего строка не сказала, того нет и в сводке-итоге.
    const silent = warningsFromRows([{ ...MCHS_ROAD, title: 'Елизовский округ', description: 'Метель, видимость 200 метров.' }]);
    expect(warningDigest(silent)).toMatch(/^МЧС: проезд — Елизовск/);
    expect(warningDigest(silent)).not.toMatch(/ограничен|закрыт/);
  });

  it('правка плана узнаёт строку с любым «кто сообщил» и прежнюю «МЧС …»', () => {
    for (const s of said) expect(isOfferingNote(s)).toBe(true);
    expect(isOfferingNote('МЧС о вулкане Шивелуч: не ближе 10 км к вершине (источник x).')).toBe(true);
    expect(isOfferingNote('МЧС: к вулкану Шивелуч рекомендовано не приближаться (сводка на 14.11).')).toBe(true);
    expect(isOfferingNote('Возьмите палки и термос.')).toBe(false);
    expect(isOfferingNote('Тропа идёт по осыпи: на подъёме не торопитесь.')).toBe(false);
  });

  it('ответ о Шивелуче получает строки со своими подписями', () => {
    const out = appendOfferingFlags('Хотим к подножию Шивелуча.', ws);
    expect(out).toContain('КБГС РАН о вулкане Шивелуч');
    expect(out).toContain('Турпортал края о вулкане Шивелуч');
    expect(out).not.toMatch(/МЧС о вулкане Шивелуч/);
  });
});

describe('сводка-итог', () => {
  it('из одной ленты — её имя; из разных — все в скобках', () => {
    const one = warningDigest(warningsFromRows([PORTAL_ROW]))!;
    expect(one).toMatch(/^Турпортал края о вулканах — Шивелуч: не ближе 10 км к вершине/);
    const mixed = warningDigest(warningsFromRows([KBGS_ROW, PORTAL_ROW, MCHS_ROAD]))!;
    expect(mixed).toMatch(/^Сводки \(КБГС РАН, Турпортал края, МЧС\) о вулканах — Шивелуч: /);
    expect(isOfferingNote(mixed)).toBe(false);
  });
});

describe('блок промпта', () => {
  const ws = warningsFromRows([KBGS_ROW, PORTAL_ROW, MCHS_ROAD, NOBODY_ROW]);
  const block = formatWarningBlock(ws);

  it('строка несёт «кто сообщил», модели сказано не подписывать чужое «МЧС»', () => {
    expect(block).toContain('| сообщил КБГС РАН');
    expect(block).toContain('| сообщил Турпортал края');
    expect(block).toContain('| сообщил МЧС');
    expect(block).toMatch(/не подписывай «МЧС» строку турпортала или КБГС РАН/);
    expect(block).not.toMatch(/^ПРЕДУПРЕЖДЕНИЯ МЧС/m);
  });

  it('разбор возвращает того же, кто сообщил; не узнанный остаётся не узнанным', () => {
    const back = warningsFromBlock(block);
    expect(back.map((w) => w.speaker ?? null)).toEqual(['КБГС РАН', 'Турпортал края', 'МЧС', null]);
    expect(back.map(offeringSentence)).toEqual(ws.map(offeringSentence));
  });
});
