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

  it('дорога: сказано, что с проездом, — из заголовка, а когда он молчит, из описания; не сказано — ничего не добавлено', () => {
    const road = (title: string, description: string) =>
      offeringSentence(warningsFromRows([{ ...MCHS_ROAD, title, description }])[0]);
    expect(road('Усть-Большерецкий округ', 'Проезд временно закрыт из-за метели.')).toMatch(/^МЧС: проезд закрыт — Усть-Большерецк/);
    expect(road('Елизовский округ: проезд ограничен', 'Ранее дорога была закрыта.')).toMatch(/^МЧС: проезд ограничен — Елизовск/);
    expect(road('Соболевский округ: проезд разрешён только дорожной технике', '')).toMatch(/проезд только для спецтранспорта — /);
    const silent = road('Мильковский округ', 'Метель, видимость 200 метров.');
    expect(silent).toMatch(/^МЧС: проезд — Мильковск/);
    // Прошлое закрытие и погода о сегодняшнем проезде ничего не говорят.
    expect(road('Мильковский округ', 'Открыта ранее закрытая дорога, снег с ограниченной видимостью.')).toMatch(/^МЧС: проезд — Мильковск/);
    // «Не закрыта» — не закрытие, «не ограничено» — не ограничение (ревью 23.12).
    expect(road('Елизовский округ', 'Дорога не закрыта, проезд ограничен.')).toMatch(/^МЧС: проезд ограничен — Елизовск/);
    expect(road('Мильковский округ', 'Дорога пока не закрыта, движение не ограничено.')).toMatch(/^МЧС: проезд — Мильковск/);
    expect(road('Мильковский округ', 'Дорога не только закрыта, но и занесена.')).toMatch(/^МЧС: проезд закрыт — Мильковск/);
    // Заголовок строке без заголовка пишет то же правило: пересказ читает его первым.
    expect(roadBannerTitle('В Елизовском округе дорога не закрыта, проезд ограничен.')).toBe('Елизовск: проезд ограничен');
    expect(roadBannerTitle('В Мильковском округе дорога закрыта.')).toBe('Мильковск: проезд закрыт');
    // Слова о проезде в тексте нет — заголовок его не сочиняет.
    for (const said of [
      'В Мильковском округе дорога пока не закрыта.', 'В Мильковском округе дорога закрыта не будет.',
      'В Мильковском округе движение без ограничений.', 'В Мильковском округе ограничения движения сняты.',
      'В Мильковском округе размыв дороги, образовался овраг.',
    ]) {
      expect(roadBannerTitle(said)).toBeNull();
      expect(road('Дорожная обстановка', said)).toMatch(/^МЧС: проезд — Мильковск/);
    }
    // В ленте такая строка называется словами источника, а не «проезд ограничен».
    const titles = (text: string) => classifyMchsItems('vk.com/mchs_kamchatka/9', '', text, '2026-12-23T00:00:00Z', 'https://vk.com/mchs_kamchatka/9', 'vk_mchs').map((e) => e.title);
    expect(titles('В Елизовском округе дорога не закрыта, движение не ограничено.')).toEqual(['В Елизовском округе дорога не закрыта, движение не ограничено']);
    expect(titles('В Елизовском округе дорога ранее была закрыта, сейчас движение открыто.')).toEqual(['В Елизовском округе дорога ранее была закрыта, сейчас движение открыто']);
    expect(titles('В Усть-Большерецком округе закрыт проезд для всех видов транспорта.')).toEqual(['Усть-Большерецк: проезд закрыт']);
    // Обещание снять ограничение — ещё ограничение.
    for (const promised of ['ограничения движения планируют снять завтра', 'ограничения проезда будут сняты']) {
      expect(roadBannerTitle(`В Елизовском округе ${promised}.`)).toBe('Елизовск: проезд ограничен');
    }
    expect(roadBannerTitle('В Елизовском округе ограничения снять не успели.')).toBe('Елизовск: проезд ограничен');
    expect(roadBannerTitle('В Елизовском округе действует пропускной режим.')).toBe('Елизовск: проезд ограничен');
    // «Сроки закрытия» в новости об открытии — не закрытие.
    expect(road('Елизовский округ', 'Парк открыл маршрут на перевал. Сроки открытия и закрытия маршрута зависят от погоды.')).toMatch(/^МЧС: проезд — Елизовск/);
    for (const s of [silent, road('Елизовский округ: проезд ограничен', '')]) expect(isOfferingNote(s)).toBe(true);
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
    expect(warningDigest(silent)).toMatch(/^МЧС: о проезде без подробностей: Елизовск/);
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
