/**
 * Список парков в сводке турпортала (#4566).
 *
 * 19 и 24 декабря сводка писала «Закрыты природные парки:», а парки ставила
 * ниже, каждый своей строкой. Ведар взял из обеих вулканы и дороги и ни
 * одного парка: места стояли «статус парка не известен: последняя сводка от
 * 20.11». Тексты ниже — посты канала t.me/visitkamchatka41, снятые пробой
 * 1033 (25.12), с маркерами и знаками как в канале.
 */
import { describe, it, expect } from 'vitest';
import { classifyMchsItems, minturSummaryItems, titleFromText } from '@/lib/services/safety/seismic-parser';
import {
  detectParkClosure, detectParkPartialOpening, detectParkReopening, isBareParkClosure, isPartialOpeningFor, openingJudgedText,
} from '@/lib/safety/park-closure';
import { parkPartialWords } from '@/lib/services/safety/park-reopening';
import { alertGuidance } from '@/lib/safety/alert-guidance';

const TITLE = 'Еженедельная сводка о доступности туристических объектов';

const SUMMARY_24 = [
  'На большинстве рек Камчатского края сохраняются процессы ледообразования, выход на лёд опасен для жизни.',
  '✔️ Открыта часть маршрутов в природных парках:',
  '🟢 «Налычево»;',
  '🟢 «Быстринский».',
  '❌ Закрыты природные парки:',
  '🔴 «Налычево»;',
  '🔴 «Южно-Камчатский»;',
  '🔴 «Вилючинский»;',
  '🔴 «Ключевской».',
  '🌋 Не рекомендуется приближаться к вулканам Мутновский, Безымянный, Ключевской, Крашенинникова. Шивелуч — разрешено приближение радиусе не более, чем на 10 км от вершины.',
  '☝️ Опасность выпадения пепла в Усть-Камчатском, Мильковском и Быстринском МО в связи с активностью вулканов.',
  '🧊 По состоянию на 24 декабря все ледовые переправы и автозимники ЗАКРЫТЫ, кроме ледовой переправы через залив Корфа (Корф – Тиличики), введённой в эксплуатацию 19.12.2026 г.',
].join('\n');

const SUMMARY_19 = [
  '🌨 Ухудшение погодных условий 19–21 декабря: активный циклон, в большинстве районов края прогнозируются сильный снег, метель, снежные заносы.',
  'Закрыты природные парки:',
  '🔸 «Налычево»,',
  '🔸 «Южно-Камчатский»,',
  '🔸 «Быстринский»,',
  '🔸 «Вилючинский»,',
  '🔸 «Ключевской» Передвижение в районах вулканов крайне опасно.',
  '❌ 🌋 Не рекомендуется приближаться к вулканам Мутновский, Безымянный, Ключевской, Крашенинникова.',
  '🧊 Все ледовые переправы и автозимник ЗАКРЫТЫ, открытых внеплановых переправ нет.',
].join('\n');

const parkEvents = (text: string, date: string) =>
  classifyMchsItems('tg/5001', TITLE, text, date, 'https://t.me/visitkamchatka41/5001', 'visitkamchatka')
    .filter((e) => e.alert_type.startsWith('park_'));
const parksOf = (events: ReturnType<typeof parkEvents>, type: string) =>
  events.filter((e) => e.alert_type === type).flatMap((e) => e.affected_parks ?? []).sort();

describe('сводка 24.12: парки списком под заголовком', () => {
  const events = parkEvents(SUMMARY_24, '2026-12-24T05:10:00Z');

  it('закрытые парки — четыре закрытия, каждое своей строкой и на неделю', () => {
    expect(parksOf(events, 'park_closure')).toEqual(['klyuchevskoy', 'nalychevo', 'vilyuchinsky', 'yuzhno-kamchatsky']);
    for (const e of events.filter((x) => x.alert_type === 'park_closure')) {
      expect(e.severity).toBe(2);
      expect(e.expires_hours).toBe(168);
      expect(e.affected_parks).toHaveLength(1);
    }
    expect(new Set(events.map((e) => e.source_id)).size).toBe(events.length);
  });

  it('«открыта часть маршрутов» — улика открытия, рождённая истёкшей: Быстринский и Налычево, без зелёного', () => {
    const partial = events.filter((e) => e.alert_type === 'park_reopening');
    expect(parksOf(events, 'park_reopening')).toEqual(['bystrinskiy', 'nalychevo']);
    for (const e of partial) {
      expect(e.severity).toBe(0);
      expect(e.expires_hours).toBe(0);
      expect(isPartialOpeningFor(openingJudgedText(e.title, e.description), e.published_at, e.affected_parks![0])).toBe(true);
    }
  });

  it('Быстринский закрытым не назван; строка парка говорит словами сводки', () => {
    expect(parksOf(events, 'park_closure')).not.toContain('bystrinskiy');
    expect(events.map((e) => e.title)).toContain('Закрыты природные парки: «Вилючинский»');
    expect(events.map((e) => e.title)).toContain('Открыта часть маршрутов в природных парках: «Быстринский»');
  });

  it('пункты: заголовок списка сам пунктом не идёт, вулканы после списка — свой пункт без слов заголовка', () => {
    const items = minturSummaryItems(SUMMARY_24);
    expect(items).not.toContain('Открыта часть маршрутов в природных парках:');
    expect(items).not.toContain('Закрыты природные парки:');
    expect(items.filter((i) => i.startsWith('Закрыты природные парки: '))).toHaveLength(4);
    expect(items.find((i) => i.includes('Не рекомендуется приближаться'))).toMatch(/^Не рекомендуется/);
    expect(items.find((i) => i.includes('ледовые переправы'))).toMatch(/^По состоянию/);
  });
});

describe('сводка 19.12: тот же список с запятыми и без маркера у заголовка', () => {
  const events = parkEvents(SUMMARY_19, '2026-12-19T05:03:00Z');

  it('пять закрытых парков, открытий нет', () => {
    expect(parksOf(events, 'park_closure')).toEqual(['bystrinskiy', 'klyuchevskoy', 'nalychevo', 'vilyuchinsky', 'yuzhno-kamchatsky']);
    expect(parksOf(events, 'park_reopening')).toEqual([]);
  });

  it('строка с названной опасностью — не голое закрытие; строка из одного названия — голое', () => {
    const byPark = (slug: string) => events.find((e) => e.affected_parks?.includes(slug))!;
    expect(isBareParkClosure(byPark('klyuchevskoy').description)).toBe(false);
    expect(byPark('klyuchevskoy').description).toMatch(/крайне опасно/);
    expect(isBareParkClosure('Закрыты природные парки: «Налычево»')).toBe(true);
  });
});

describe('«закрыты природные парки» — закрытие и вне списка', () => {
  it('в одной строке с парками', () => {
    expect(detectParkClosure('Из-за циклона закрыты природные парки «Налычево» и «Быстринский».')?.parks.sort())
      .toEqual(['bystrinskiy', 'nalychevo']);
  });

  it('парковка и парк без названия закрытием парка не становятся', () => {
    expect(detectParkClosure('Закрыта парковка у визит-центра парка «Налычево».')).toBeNull();
    expect(detectParkClosure('Закрыты парки аттракционов в городе.')).toBeNull();
  });
});

describe('открыта часть маршрутов — не открытие парка', () => {
  const at = new Date('2026-12-24T05:10:00Z');

  it('распознаётся только с парком в том же предложении', () => {
    expect(detectParkPartialOpening('Открыта часть маршрутов в природных парках: «Налычево»; «Быстринский»', at)?.parks.sort())
      .toEqual(['bystrinskiy', 'nalychevo']);
    expect(detectParkPartialOpening('Парк «Вулканы Камчатки» открыл часть зимних маршрутов.', at)).toBeNull();
    expect(detectParkPartialOpening('Открыта часть маршрутов.\nПриродный парк «Налычево» ждёт гостей.', at)).toBeNull();
  });

  it.each([
    'Часть маршрутов природного парка «Налычево» будет открыта после установления снежного покрова.',
    'Часть маршрутов природного парка «Налычево» не открыта.',
    'Открыта часть маршрутов парка «Налычево», остальные маршруты закрыты.',
    'Посещение парка «Быстринский» приостановлено. Открыта часть маршрутов в парке «Налычево».',
    'Открыта часть маршрутов парка «Налычево»?',
    'Часть маршрутов парка «Налычево» откроется позже.',
    'Часть маршрутов природного парка «Налычево» открыта с 30 декабря.',
    'Часть маршрутов открыта только в парке «Налычево», а в парке «Быстринский» ждут снега.',
  ])('отказ: %s', (text) => {
    expect(detectParkPartialOpening(text, at)).toBeNull();
  });

  it('открытием парка целиком не считается ни «часть маршрутов», ни список маршрутов в кавычках', () => {
    expect(detectParkReopening('Открыта часть маршрутов в природных парках: «Быстринский»', at)).toBeNull();
    expect(detectParkReopening('Часть маршрутов природного парка «Быстринский» открыта.', at)).toBeNull();
    expect(detectParkReopening('В Быстринском природном парке уже доступны маршруты «Озеро Галямаки», «Вулкан Дыгерен-Оленгенде».', at)).toBeNull();
    // Прежнее открытие парка целиком читается, как раньше.
    expect(detectParkReopening('Маршруты природного парка «Быстринский» открыты.', at)?.parks).toEqual(['bystrinskiy']);
    expect(detectParkReopening('Открыты зимние маршруты природного парка «Налычево».', at)?.parks).toEqual(['nalychevo']);
  });
});

describe('корень парка в имени маршрута — не название парка (ревью безопасности #4570)', () => {
  const at = new Date('2026-12-24T05:10:00Z');

  it.each([
    'Открыты маршруты «Налычевские источники».',
    'В Быстринском природном парке доступны маршруты «Озеро Налычево».',
    'Открыт маршрут «Налычевская долина» природного парка.',
  ])('открытием парка целиком не считается: %s', (text) => {
    expect(detectParkReopening(text, at)).toBeNull();
  });

  it('пункт списка с именем маршрута под заголовком «открыта часть маршрутов» парк не называет', () => {
    expect(detectParkPartialOpening('Открыта часть маршрутов в природных парках: «Налычевские источники»', at)).toBeNull();
    // Парк рядом с таким именем назван сам — он и засчитан, один.
    expect(detectParkPartialOpening('Открыта часть маршрутов парка «Быстринский», в том числе «Озеро Налычево»', at)?.parks).toEqual(['bystrinskiy']);
  });

  it('парк одним словом и с «природный парк» в кавычках — по-прежнему парк', () => {
    expect(detectParkReopening('Маршруты парка «Налычево» открыты.', at)?.parks).toEqual(['nalychevo']);
    expect(detectParkReopening('Маршруты «Природного парка Налычево» открыты.', at)?.parks).toEqual(['nalychevo']);
    expect(detectParkReopening('Маршруты парка «Южно-Камчатский» открыты.', at)?.parks).toEqual(['yuzhno-kamchatsky']);
  });

  it('имя территории со словом её рода в кавычках — тоже парк, а не маршрут (Bugbot #4569)', () => {
    expect(detectParkReopening('Маршруты «Кроноцкого заповедника» открыты.', at)?.parks).toEqual(['kronotsky']);
    expect(detectParkReopening('Маршруты национального парка «Командорские острова» открыты.', at)?.parks).toEqual(['komandorskiy']);
    expect(detectParkPartialOpening('Открыта часть маршрутов: «памятник природы Вачкажец»', at)?.parks).toEqual(['vachkazhets']);
    // Имя из двух слов — единственное упоминание территории в строке.
    expect(detectParkPartialOpening('Открыта часть маршрутов: «Командорские острова»', at)?.parks).toEqual(['komandorskiy']);
    expect(detectParkReopening('Маршруты «Командорских островов» открыты.', at)?.parks).toEqual(['komandorskiy']);
  });
});

describe('какая строка открытия — «часть маршрутов»', () => {
  const at = new Date('2026-12-24T05:10:00Z');

  it('открытие парка целиком с «частью маршрутов» в другом предложении — не частичное', () => {
    const text = 'Маршруты природного парка «Быстринский» открыты.\nЧасть маршрутов соседних территорий откроется позже.';
    expect(detectParkReopening(text, at)?.parks).toEqual(['bystrinskiy']);
    expect(isPartialOpeningFor(text, at, 'bystrinskiy')).toBe(false);
  });

  it('строка сводки о части маршрутов — частичная; для парка, которого открытие целиком не назвало, — тоже', () => {
    expect(isPartialOpeningFor('Открыта часть маршрутов в природных парках: «Быстринский»', at, 'bystrinskiy')).toBe(true);
    const mixed = 'Маршруты природного парка «Быстринский» открыты.\nОткрыта часть маршрутов парка «Налычево».';
    expect(isPartialOpeningFor(mixed, at, 'nalychevo')).toBe(true);
    expect(isPartialOpeningFor(mixed, at, 'bystrinskiy')).toBe(false);
  });
});

describe('заголовок, обрезанный из описания, строку открытия не судит', () => {
  const at = new Date('2026-12-24T05:10:00Z');
  // Длиннее заголовка строки (200 знаков): «часть маршрутов» стоит за обрезкой.
  const FULL = 'Маршруты природного парка «Быстринский» открыты для жителей и гостей Камчатского края, любителей лыжных прогулок, снегоходных путешествий и активного отдыха, семей с детьми и всех, кто давно ждал настоящей камчатской зимы и снега, но пока открыта часть маршрутов.';

  it('начало предложения читается открытием целиком, всё предложение — нет', () => {
    const title = titleFromText(FULL);
    expect(title.endsWith('…')).toBe(true);
    expect(title).not.toMatch(/часть маршрутов/);
    expect(detectParkReopening(title, at)?.parks).toEqual(['bystrinskiy']);
    expect(detectParkReopening(FULL, at)).toBeNull();
    expect(detectParkPartialOpening(FULL, at)?.parks).toEqual(['bystrinskiy']);
  });

  it('судится описание: строка остаётся «частью маршрутов»', () => {
    const title = titleFromText(FULL);
    expect(openingJudgedText(title, FULL)).toBe(FULL);
    expect(isPartialOpeningFor(openingJudgedText(title, FULL), at, 'bystrinskiy')).toBe(true);
    // Прежнее поведение — заголовок отдельным предложением — называло бы её открытием целиком.
    expect(isPartialOpeningFor(`${title}\n${FULL}`, at, 'bystrinskiy')).toBe(false);
  });

  it('настоящий заголовок поста судится вместе с описанием; пустое описание — один заголовок', () => {
    expect(openingJudgedText('Открытие зимних маршрутов', 'Маршруты природного парка «Быстринский» открыты.'))
      .toBe('Открытие зимних маршрутов\nМаршруты природного парка «Быстринский» открыты.');
    expect(openingJudgedText('Открыта часть маршрутов парка «Налычево»', '')).toBe('Открыта часть маршрутов парка «Налычево»');
    expect(openingJudgedText(null, 'Открыта часть маршрутов парка «Налычево»')).toBe('Открыта часть маршрутов парка «Налычево»');
  });
});

describe('слова «не знаю» при открытой части маршрутов', () => {
  it('называют парк и день сводки по Камчатке, корня «закрыт» в заголовке нет', () => {
    const w = parkPartialWords('Природный парк «Быстринский»', '2026-12-24T05:10:00Z');
    expect(w.title).toBe('Парк «Быстринский»: открыта часть маршрутов, какие — сводка от 24.12 не называет');
    expect(w.title).not.toMatch(/закрыт/i);
    expect(w.description).toMatch(/Открыт ли маршрут к этому месту, Ведар не знает/);
  });

  it('руководство рода не утверждает, что сводки об открытии не было вовсе', () => {
    const steps = alertGuidance('park_status_unknown').steps.join(' ');
    expect(steps).toMatch(/открытие части маршрутов ещё не значит, что открыт этот/);
    expect(steps).toMatch(/уточните в дирекции парка/);
  });
});
