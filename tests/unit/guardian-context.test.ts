import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { gradeNameMatch, gradePlaceMatch, getGuardianContext, getGuardianContextDetailed, HIDDEN_RECORD_NOTE, HIDDEN_RECORD_WARN_NOTE } from '@/lib/kuzmich/guardian-context';

const mockQuery = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (...args: unknown[]) => mockQuery(...args) },
}));

/** Наблюдение KVERT час назад — свежее: правило устаревания (7 дней) его не трогает. */
const FRESH_OBSERVATION = new Date(Date.now() - 3_600_000).toISOString();

describe('gradeNameMatch (CRAG-lite relevance grading, Roitman §16.5.5)', () => {
  it('grades an exact name match as high confidence', () => {
    expect(gradeNameMatch('Толбачик', 'Толбачик')).toBe('high');
  });

  it('grades case/whitespace-insensitive matches as high confidence', () => {
    expect(gradeNameMatch('толбачик', '  Толбачик  ')).toBe('high');
  });

  it('«ё» и «е» — одна буква: совпадение остаётся сильным в обе стороны (25.12)', () => {
    expect(gradeNameMatch('Мёртвый лес', 'Мертвый лес')).toBe('high');
    expect(gradeNameMatch('Мертвый лес', 'Мёртвый лес')).toBe('high');
    expect(gradeNameMatch('Озерная падь', 'Озёрная падь — подъезд')).toBe('high');
    expect(gradeNameMatch('Мёртвый овраг', 'Мертвый лес')).toBe('low');
  });

  it('grades a query fully covered by a longer candidate name as high confidence', () => {
    expect(gradeNameMatch('Авачинский', 'Авачинский вулкан')).toBe('high');
  });

  it('grades a candidate name fully covered by the query as high confidence', () => {
    expect(gradeNameMatch('Мутновский вулкан кратер', 'Мутновский вулкан')).toBe('high');
  });

  it('grades an unrelated short-substring collision as low confidence', () => {
    // ILIKE '%Толбачик%' can bind a short unrelated place containing a shared
    // substring — this must NOT be treated as a confident safety-data match.
    expect(gradeNameMatch('Толбачик', 'Толбачинский дол дальний кордон')).toBe('low');
  });

  it('grades no overlap at all as low confidence', () => {
    expect(gradeNameMatch('Курильское озеро', 'Авачинская бухта')).toBe('low');
  });

  it('grades empty query or candidate as low confidence', () => {
    expect(gradeNameMatch('', 'Толбачик')).toBe('low');
    expect(gradeNameMatch('Толбачик', '')).toBe('low');
  });

  it('does not treat short-word prefixes as a match (e.g. "г" must not match "гора"/"гейзер")', () => {
    expect(gradeNameMatch('г', 'гора')).toBe('low');
    expect(gradeNameMatch('г', 'гейзер')).toBe('low');
  });

  it('a multi-word query with a short word does not become high solely via that word', () => {
    expect(gradeNameMatch('г Ключевская', 'гейзер')).toBe('low');
  });

  it('still grades an exact short word as high confidence', () => {
    expect(gradeNameMatch('юг', 'юг')).toBe('high');
  });

  // #4245 (09.12): «Ключи» отдавали Тимоновские и Нижне-Кошелевские источники
  // с match high — по псевдонимам «Тимоновские ключи», «Гремучие ключи».
  it('совпадение по одному родовому слову («ключи», «озеро») — не сильное; имя после «п.» — сильное', () => {
    expect(gradeNameMatch('Ключи', 'Тимоновские ключи')).toBe('low');
    expect(gradeNameMatch('Ключи', 'Гремучие ключи')).toBe('low');
    expect(gradePlaceMatch('Ключи', 'Тимоновские', ['Тимоновские источники', 'Тимоновские ключи'])).toBe('low');
    expect(gradePlaceMatch('Ключи', 'Нижне-Кошелевское термальное поле', ['Гремучие ключи'])).toBe('low');
    // Посёлок Ключи: слово после «п.» — имя, а не родники.
    expect(gradeNameMatch('Ключи', 'Видовая площадка п. Ключи.')).toBe('high');
    expect(gradeNameMatch('Ключи', 'с. Ключи')).toBe('high');
    // И в обратную сторону: имя посёлка не накрывает чужие «ключи».
    expect(gradeNameMatch('Тимоновские ключи', 'Ключи')).toBe('low');
    expect(gradeNameMatch('Озеро', 'Курильское озеро')).toBe('low');
    expect(gradeNameMatch('горячие источники', 'Малкинские горячие источники')).toBe('low');
    // Собственное имя задето — сильное, как прежде.
    expect(gradeNameMatch('Курильское', 'Курильское озеро')).toBe('high');
    expect(gradeNameMatch('Тимоновские ключи', 'Тимоновские ключи')).toBe('high');
    expect(gradeNameMatch('Мутновский', 'Вулкан Мутновский')).toBe('high');
    expect(gradePlaceMatch('Тимоновские', 'Тимоновские', ['Тимоновские ключи'])).toBe('high');
    // Склонённое родовое слово — тоже родовое (ревью Bugbot #4247): префикс запроса
    // не делает «водопадов» собственным именем места.
    expect(gradeNameMatch('водопад', 'Каскад водопадов')).toBe('low');
    expect(gradeNameMatch('источник', 'Малкинских источников')).toBe('low');
    expect(gradeNameMatch('озеро', 'Озера Двуглавые')).toBe('low');
    expect(gradeNameMatch('ключ', 'Гремучих ключей')).toBe('low');
    // Окончание не падежное — имя: «Ключевская», «Озёрная», «Горелый».
    expect(gradeNameMatch('Ключевская', 'Вулкан Ключевская сопка')).toBe('high');
    expect(gradeNameMatch('Озёрная', 'Река Озёрная')).toBe('high');
    expect(gradeNameMatch('Горелый', 'Вулкан Горелый')).toBe('high');
    // «-ее» после шипящей и беглая гласная (ревью Bugbot #4247): тоже родовые.
    expect(gradeNameMatch('горячее', 'Озеро Горячее')).toBe('low');
    expect(gradeNameMatch('сопок', 'Долина сопок')).toBe('low');
    expect(gradeNameMatch('площадок', 'Пять смотровых площадок')).toBe('low');
    expect(gradeNameMatch('точек', 'Семь видовых точек')).toBe('low');
    // Полное название — сильное совпадение, как прежде.
    expect(gradeNameMatch('Горячее озеро', 'Горячее озеро')).toBe('high');
  });

  it('grades Russian morphology (case-ending) variants as low confidence', () => {
    // "Авачинский" (м.р.) vs "Авачинская сопка" (ж.р.) — общий префикс рвётся
    // на последних буквах, это НЕ должно матчиться как high. Это ожидаемо:
    // getGuardianContext компенсирует такие случаи отдельно — surfacing
    // алерта с рамкой неуверенности, а не повышением confidence здесь.
    expect(gradeNameMatch('Авачинский', 'Авачинская сопка')).toBe('low');
  });
});

describe('getGuardianContext low-confidence handling', () => {
  beforeEach(() => vi.clearAllMocks());

  function mockDbFor(placeRow: Record<string, unknown> | null) {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: placeRow ? [placeRow] : [] });
      if (sql.includes('FROM external_alerts')) return Promise.resolve({ rows: [] });
      if (sql.includes('FROM agent_knowledge')) return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [] });
    });
  }

  it('surfaces an active alert on a low-confidence match instead of dropping it silently', async () => {
    mockDbFor({
      name: 'Авачинская сопка', description: 'Действующий вулкан', location_type: 'volcano',
      lat: 53.25, lng: 158.83, hazard_types: ['thermal'], difficulty_level: 3, altitude_m: 2741,
      nearest_medical_km: 30, sat_communicator_required: true, capacity_per_day: 100,
      open_from_date: null, open_to_date: null, is_open: true, current_crowds: 5,
      active_alerts: null, recommender_status: 'yellow',
      alert_message: 'Повышенная сейсмическая активность', alert_severity: 2, tourists_today: 10,
    });

    const ctx = await getGuardianContext('Авачинский');

    expect(ctx).toContain('неточное совпадение');
    expect(ctx).toContain('Повышенная сейсмическая активность'); // алерт не потерян
    expect(ctx).not.toContain('2741'); // высота вероятно-не-того места не должна выдаваться как факт
    expect(ctx).not.toContain('30 км'); // расстояние до медпомощи — тоже не факт про запрошенное место
  });

  it('omits the hedge tail entirely when there is no alert for the low-confidence place', async () => {
    mockDbFor({
      name: 'Толбачинский дол дальний кордон', description: 'Кордон', location_type: 'other',
      lat: null, lng: null, hazard_types: null, difficulty_level: null, altitude_m: null,
      nearest_medical_km: null, sat_communicator_required: null, capacity_per_day: null,
      open_from_date: null, open_to_date: null, is_open: null, current_crowds: null,
      active_alerts: null, recommender_status: null, alert_message: null, alert_severity: null,
      tourists_today: null,
    });

    const ctx = await getGuardianContext('Толбачик');

    expect(ctx).toContain('неточное совпадение');
    expect(ctx).not.toContain('алерт');
  });

  it('returns full safety facts unhedged for a high-confidence match', async () => {
    mockDbFor({
      name: 'Толбачик', description: 'Действующий вулкан на Камчатке', location_type: 'volcano',
      lat: 55.83, lng: 160.33, hazard_types: ['thermal'], difficulty_level: 4, altitude_m: 3085,
      nearest_medical_km: 200, sat_communicator_required: true, capacity_per_day: 50,
      open_from_date: null, open_to_date: null, is_open: true, current_crowds: 2,
      active_alerts: null, recommender_status: 'green', alert_message: null, alert_severity: null,
      tourists_today: 3,
    });

    const ctx = await getGuardianContext('Толбачик');

    expect(ctx).not.toContain('неточное совпадение');
    expect(ctx).toContain('3085');
    expect(ctx).toContain('200 км');
  });
});

describe('getGuardianContext — авиационный цветовой код (KVERT, migration 728)', () => {
  beforeEach(() => vi.clearAllMocks());

  const base = {
    name: 'Ключевской', description: 'Вулкан', location_type: 'volcano',
    lat: 56.05, lng: 160.64, hazard_types: null, difficulty_level: null, altitude_m: 4750,
    nearest_medical_km: null, sat_communicator_required: null, capacity_per_day: null,
    open_from_date: null, open_to_date: null, is_open: true, current_crowds: null,
    active_alerts: null, recommender_status: null, alert_message: null, alert_severity: null,
    tourists_today: null,
  };

  function mockDbFor(placeRow: Record<string, unknown>) {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: [placeRow] });
      return Promise.resolve({ rows: [] });
    });
  }

  it('красный код с пеплом выдаётся сразу после алертов при точном совпадении', async () => {
    mockDbFor({ ...base, volcano_acc: 'red', volcano_ash_height_m: 8000, volcano_observed_at: FRESH_OBSERVATION });
    const ctx = await getGuardianContext('Ключевской');
    expect(ctx).toContain('KVERT: КРАСНЫЙ');
    expect(ctx).toContain('Пепел до 8.0 км');
  });

  it('без наблюдённого кода (null/unassigned) — молчим, без ложного «зелёный»', async () => {
    mockDbFor({ ...base, volcano_acc: null, volcano_ash_height_m: null, volcano_observed_at: null });
    expect(await getGuardianContext('Ключевской')).not.toContain('KVERT');
    mockDbFor({ ...base, volcano_acc: 'unassigned', volcano_ash_height_m: null, volcano_observed_at: null });
    expect(await getGuardianContext('Ключевской')).not.toContain('KVERT');
  });

  it('оранжевый/красный код НЕ теряется при слабом совпадении — рамка неуверенности', async () => {
    mockDbFor({
      ...base, name: 'Ключевская группа вулканов дальний сектор',
      volcano_acc: 'orange', volcano_ash_height_m: null, volcano_observed_at: null,
    });
    const ctx = await getGuardianContext('Ключевской');
    expect(ctx).toContain('неточное совпадение');
    expect(ctx).toContain('ОРАНЖЕВЫЙ');
    expect(ctx).toContain('тот ли это вулкан');
  });

  it('жёлтый код при слабом совпадении не добавляет шума (только orange/red)', async () => {
    mockDbFor({
      ...base, name: 'Ключевская группа вулканов дальний сектор',
      volcano_acc: 'yellow', volcano_ash_height_m: null, volcano_observed_at: null,
    });
    const ctx = await getGuardianContext('Ключевской');
    expect(ctx).toContain('неточное совпадение');
    expect(ctx).not.toContain('KVERT');
  });
});

describe('getGuardianContext — чистка контекста (#63, проба 113)', () => {
  beforeEach(() => vi.clearAllMocks());

  const placeBase = {
    description: 'Описание', location_type: 'volcano',
    lat: 53.25, lng: 158.83, hazard_types: ['thermal'], difficulty_level: 3, altitude_m: 2741,
    nearest_medical_km: 30, sat_communicator_required: false, capacity_per_day: 30,
    open_from_date: null, open_to_date: null, is_open: true, current_crowds: 1,
    recommender_status: 'red', alert_message: null, alert_severity: 2, tourists_today: 0,
    volcano_acc: null, volcano_ash_height_m: null, volcano_observed_at: null,
  };

  function mockDb(opts: {
    places?: Record<string, unknown>[];
    alerts?: Record<string, unknown>[];
    knowledge?: Record<string, unknown>[];
  }) {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: opts.places ?? [] });
      if (sql.includes('FROM external_alerts')) return Promise.resolve({ rows: opts.alerts ?? [] });
      if (sql.includes('FROM agent_knowledge')) return Promise.resolve({ rows: opts.knowledge ?? [] });
      return Promise.resolve({ rows: [] });
    });
  }

  it('зонный алерт, продублированный в трёх местах, печатается один раз', async () => {
    const shared = ['Вилючинский перевал: проезд по пропускам', 'Риск оползней с Мутновского'];
    mockDb({
      places: [
        { ...placeBase, name: 'Вулкан Авачинский', active_alerts: shared },
        { ...placeBase, name: 'Авачинский перевал', active_alerts: shared },
        { ...placeBase, name: 'Авачинский вулкан: путь на вершину', active_alerts: [...shared, 'Камнепад на верхнем участке'] },
      ],
    });
    const ctx = await getGuardianContext('Авачинский');
    expect(ctx.split('Вилючинский перевал: проезд по пропускам').length - 1).toBe(1);
    expect(ctx.split('Риск оползней с Мутновского').length - 1).toBe(1);
    // Уникальный алерт третьего места не потерян.
    expect(ctx).toContain('Камнепад на верхнем участке');
  });

  // 03.10: «Скала Черный замок [КРАСНЫЙ]» без единого алерта — те же алерты
  // уже стояли у Горы Замок, и дедуп убирал у второго места причину цвета.
  it('место с одними повторами говорит, что алерты те же, а не молчит', async () => {
    const shared = ['Экстренное предупреждение (сильный дождь)'];
    mockDb({
      places: [
        { ...placeBase, name: 'Гора Замок', active_alerts: shared },
        { ...placeBase, name: 'Скала Черный замок', active_alerts: shared },
      ],
    });
    const ctx = await getGuardianContext('Замок');
    expect(ctx.split('Экстренное предупреждение (сильный дождь)').length - 1).toBe(1);
    const second = ctx.slice(ctx.indexOf('Скала Черный замок'));
    expect(second).toMatch(/Активные алерты: те же, что у места выше \(1\)\./);
  });

  it('при смеси новых и повторных алертов число повторов названо', async () => {
    mockDb({
      places: [
        { ...placeBase, name: 'Вулкан Авачинский', active_alerts: ['Общий'] },
        { ...placeBase, name: 'Авачинский перевал', active_alerts: ['Общий', 'Камнепад'] },
      ],
    });
    const ctx = await getGuardianContext('Авачинский');
    expect(ctx).toContain('Активные алерты: Камнепад.');
    expect(ctx).toContain('И ещё 1 — те же, что у места выше.');
  });

  // С 29.09 источник — по ленте (alertOrigin), а не одна подпись «КБГС/МЧС».
  it('блок предупреждений не повторяет алерт, уже показанный в строке места', async () => {
    mockDb({
      places: [{ ...placeBase, name: 'Вулкан Авачинский', active_alerts: ['Пепловый выброс на Авачинском'] }],
      alerts: [
        { title: 'Пепловый выброс на Авачинском', severity: 2, description: 'дубль', source_url: null },
        { title: 'Закрыта тропа на Авачинский', severity: 1, description: null, source_url: null },
      ],
    });
    const ctx = await getGuardianContext('Авачинский');
    expect(ctx.split('Пепловый выброс на Авачинском').length - 1).toBe(1);
    expect(ctx).toContain('[Предупреждение, источник: источник не записан] Закрыта тропа на Авачинский');
  });

  it('дедуп действует и в hedge-ветке слабого совпадения', async () => {
    const shared = ['Общерегиональный алерт'];
    mockDb({
      places: [
        { ...placeBase, name: 'Вулкан Авачинский', active_alerts: shared },
        { ...placeBase, name: 'Совсем другое место у трассы', active_alerts: shared },
      ],
    });
    const ctx = await getGuardianContext('Авачинский');
    expect(ctx.split('Общерегиональный алерт').length - 1).toBe(1);
  });

  // С 29.09 — разрешённым списком: запрет одного outcome пропускал
  // search_result и auto_gap с вопросами туристов в заголовке.
  it('запрос знаний берёт только курируемые роды — без оценок и вопросов туристов', async () => {
    mockDb({ places: [{ ...placeBase, name: 'Вулкан Авачинский', active_alerts: null }] });
    await getGuardianContext('Авачинский');
    const kbCall = mockQuery.mock.calls.find(([sql]) => (sql as string).includes('FROM agent_knowledge'));
    expect(kbCall).toBeDefined();
    const sql = kbCall![0] as string;
    expect(sql).toMatch(/type IN \('place', 'faq', 'transport', 'indigenous'\)/);
    for (const hidden of ['outcome', 'search_result', 'auto_gap']) expect(sql).not.toContain(`'${hidden}'`);
  });
});

describe('getGuardianContext — запрос «имя тип» находит каноническую точку (issue #1986/#1987)', () => {
  beforeEach(() => vi.clearAllMocks());

  const base = {
    description: null, lat: 52.45, lng: 158.2, hazard_types: null, difficulty_level: null,
    altitude_m: null, nearest_medical_km: null, sat_communicator_required: null,
    capacity_per_day: null, open_from_date: null, open_to_date: null, is_open: true,
    current_crowds: null, active_alerts: null, recommender_status: 'green',
    alert_message: null, alert_severity: null, tourists_today: null,
    volcano_ash_height_m: null, volcano_observed_at: FRESH_OBSERVATION,
  };

  it('запрос попадает в SQL как AND по словам, а не буквальной фразой', async () => {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [] });
    });
    await getGuardianContext('Мутновский вулкан');
    const placesCall = mockQuery.mock.calls.find(([sql]) => (sql as string).includes('FROM places'));
    expect(placesCall![0]).toContain("translate(p.name, 'Ёё', 'Ее') ILIKE $1 AND translate(p.name, 'Ёё', 'Ее') ILIKE $2");
    // Последний параметр — ключ точного имени для порядка (аудит 09.11).
    expect(placesCall![1]).toEqual(['%мутновский%', '%вулкан%', 'мутновский вулкан']);
  });

  it('среди нескольких совпадений короткое каноническое имя побеждает и несёт KVERT-строку', async () => {
    // Обе записи содержат оба слова запроса («мутновский», «вулкан») — так и
    // было на проде: «Вулкан Мутновский» (14 симв.) и «Скитур на Мутновский
    // вулкан» (28 симв.) обе матчатся при AND-по-словам. Сортировка по
    // длине имени обязана поднять каноническую точку первой.
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) {
        return Promise.resolve({
          rows: [
            { ...base, name: 'Вулкан Мутновский', location_type: 'volcano', volcano_acc: 'green' },
          ],
        });
      }
      return Promise.resolve({ rows: [] });
    });
    const ctx = await getGuardianContext('Мутновский вулкан');
    expect(ctx).toContain('Вулкан Мутновский (вулкан)');
    expect(ctx).toContain('Авиационный цветовой код KVERT: ЗЕЛЁНЫЙ');
  });
});

describe('getGuardianContext — раздел каталога в заголовке (17.09)', () => {
  // До 17.09 location_type выбирался запросом и не печатался. Два городских
  // холма месяцами носили бейдж «ВУЛКАН» (972-974), а в MCP — единственном
  // канале, которым прод читается из сессии, — тип был невидим: ни заметить,
  // ни проверить починку. Три исхода (§4.0): известный тип → слово; тип
  // записан, но слова нет → сам слаг; типа нет → в заголовке ничего.
  beforeEach(() => vi.clearAllMocks());

  const base = {
    description: null, lat: 53.02, lng: 158.64, hazard_types: null, difficulty_level: null,
    altitude_m: null, nearest_medical_km: null, sat_communicator_required: null,
    capacity_per_day: null, open_from_date: null, open_to_date: null, is_open: true,
    current_crowds: null, active_alerts: null, recommender_status: 'red',
    alert_message: null, alert_severity: null, tourists_today: null,
    // Свежий пересчёт: цвет без времени пересчёта не печатается (правило
    // карточки места, placeStatusFields — общее с 08.11).
    status_updated_at: new Date().toISOString(),
  };

  function mockDbFor(placeRow: Record<string, unknown>) {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: [placeRow] });
      return Promise.resolve({ rows: [] });
    });
  }

  it('prints the known type next to the name, before the status', async () => {
    mockDbFor({ ...base, name: 'Сопка Никольская', location_type: 'mountain' });
    const ctx = await getGuardianContext('Сопка Никольская');
    expect(ctx).toContain('Сопка Никольская (гора) [КРАСНЫЙ]');
  });

  it('a volcano is named as such — the very defect 972-974 fixed becomes visible here', async () => {
    mockDbFor({ ...base, name: 'Сопка Никольская', location_type: 'volcano' });
    const ctx = await getGuardianContext('Сопка Никольская');
    expect(ctx).toContain('Сопка Никольская (вулкан)');
  });

  it('prints the raw slug when the type is recorded but has no Russian word', async () => {
    // Примером здесь стоял `glacier`: до 19.09 русского слова для него в
    // словаре не было. Сведение словарей типов дало ему «Ледник», и пример
    // пришлось сменить на заведомо чужой слаг — иначе проверка договора
    // выродилась бы в проверку того, чего в словаре нет.
    mockDbFor({ ...base, name: 'Ледник Козельский', location_type: 'glacier' });
    expect(await getGuardianContext('Ледник Козельский')).toContain('Ледник Козельский (ледник)');

    mockDbFor({ ...base, name: 'Нечто', location_type: 'moraine_field' });
    expect(await getGuardianContext('Нечто')).toContain('Нечто (moraine_field)');
  });

  it('prints nothing about the type when it is NULL — never a default «место»', async () => {
    mockDbFor({ ...base, name: 'Безымянная точка', location_type: null });
    const ctx = await getGuardianContext('Безымянная точка');
    expect(ctx).toContain('Безымянная точка [КРАСНЫЙ]');
    expect(ctx).not.toContain('(место)');
    expect(ctx).not.toContain('Безымянная точка (');
  });
});

describe('getGuardianContext — вторая шкала вулкана, КФ ЕГС (24.09)', () => {
  // Проверено через MCP 24.09: про Мутновский контекст отвечал только
  // «KVERT: ЗЕЛЁНЫЙ — спокоен (наблюдение 17.09)», хотя сводка КФ ЕГС за
  // 22.09 держала его жёлтым (сейсмичность выше фона, 255 событий). Радар
  // уже знал обе шкалы (#1998), Кузьмич и MCP — нет.
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.useRealTimers());

  const row = {
    name: 'Вулкан Мутновский', description: null, location_type: 'volcano', lat: 52.45, lng: 158.2,
    hazard_types: ['thermal'], difficulty_level: null, altitude_m: null, nearest_medical_km: null,
    sat_communicator_required: null, capacity_per_day: null, open_from_date: null, open_to_date: null,
    is_open: null, current_crowds: null, active_alerts: null, recommender_status: null,
    alert_message: null, alert_severity: null, tourists_today: null,
    volcano_acc: 'green', volcano_ash_height_m: null, volcano_observed_at: '2026-09-23T00:00:00Z',
    kfegs_color: 'yellow', kfegs_raw: 'Желтый',
    kfegs_seismicity: 'R=3.2; Ks пред.=4.0 Выше фона. Количество событий в районе вулкана 255.',
    kfegs_date: '2026-09-22',
  };

  function mockPlace(r: Record<string, unknown>) {
    mockQuery.mockImplementation((sql: string) =>
      Promise.resolve({ rows: sql.includes('FROM places') ? [r] : [] }));
  }

  it('жёлтый КФ ЕГС виден рядом с зелёным KVERT, со смыслом шкалы', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-24T03:00:00Z'));
    mockPlace(row);
    const ctx = await getGuardianContext('Мутновский вулкан');
    expect(ctx).toContain('KVERT: ЗЕЛЁНЫЙ');
    expect(ctx).toContain('КФ ЕГС (за 22.09): жёлтый (шкала сводки: сейсмичность, газ, термоаномалии, пепел); сейсмичность — ');
    expect(ctx).toContain('255');
    expect(ctx).toContain('не авиационный код');
    // Повышено хотя бы одно из четырёх, а не обязательно сейсмичность (#3138).
    expect(ctx).toContain('повышено хотя бы одно из четырёх (сейсмичность, газ, термоаномалии или пепел)');
    expect(ctx).not.toContain('повышенная сейсмичность и эмиссия газов');
    // Прод 24.09: «событий 255.. Это» — точка источника плюс своя.
    expect(ctx).not.toMatch(/\.\./);
  });

  it('устаревшая сводка названа устаревшей, её цвет за текущий не выдаётся', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-28T03:00:00Z'));
    mockPlace(row);
    const ctx = await getGuardianContext('Мутновский вулкан');
    expect(ctx).toContain('Сводка КФ ЕГС по вулкану устарела (последняя за 22.09)');
    expect(ctx).not.toContain('жёлтый');
  });

  it('вулкан сводкой не охвачен — строки нет, без ложного «зелёный»', async () => {
    mockPlace({ ...row, kfegs_color: null, kfegs_raw: null, kfegs_seismicity: null, kfegs_date: null });
    expect(await getGuardianContext('Мутновский вулкан')).not.toContain('КФ ЕГС');
  });

  it('зелёный КФ ЕГС — без пояснения про повышенную сейсмичность', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-24T03:00:00Z'));
    mockPlace({ ...row, kfegs_color: 'green', kfegs_raw: 'Зеленый', kfegs_seismicity: null });
    const ctx = await getGuardianContext('Мутновский вулкан');
    expect(ctx).toContain('КФ ЕГС (за 22.09): зелёный (шкала сводки');
    expect(ctx).not.toContain('повышено хотя бы одно');
  });

  it('оранжевый КФ ЕГС не теряется при слабом совпадении имени', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-24T03:00:00Z'));
    mockPlace({ ...row, name: 'Мутновская ГеоЭС дальний участок', volcano_acc: null, kfegs_color: 'orange' });
    const ctx = await getGuardianContext('Мутновский вулкан');
    expect(ctx).toContain('неточное совпадение');
    expect(ctx).toContain('уровень КФ ЕГС оранжевый');
  });

  it('запрос берёт ПОСЛЕДНЮЮ строку сводки по месту', async () => {
    mockPlace(row);
    await getGuardianContext('Мутновский вулкан');
    const sql = mockQuery.mock.calls.find(([s]) => (s as string).includes('FROM places'))![0] as string;
    expect(sql).toMatch(/FROM volcano_bulletin_kfegs b\s+WHERE b\.place_ark_id = p\.ark_id\s+ORDER BY b\.observed_date DESC\s+LIMIT 1/);
  });
});

// Проверка MCP 29.09: guardian печатал «ЗЕЛЁНЫЙ — спокоен» по снимку KVERT
// любой давности, цвет места — без времени пересчёта, а все тревоги
// подписывал «КБГС/МЧС».
describe('getGuardianContext — свежесть и происхождение (проверка MCP 29.09)', () => {
  beforeEach(() => vi.clearAllMocks());
  const row = {
    name: 'Вулкан Мутновский', description: null, location_type: 'volcano',
    lat: 52.45, lng: 158.2, hazard_types: null, difficulty_level: null, altitude_m: null,
    nearest_medical_km: null, sat_communicator_required: null, capacity_per_day: null,
    open_from_date: null, open_to_date: null, is_open: true, current_crowds: null,
    active_alerts: null, recommender_status: 'green', alert_message: null, alert_severity: null,
    tourists_today: null, volcano_acc: 'green', volcano_ash_height_m: null,
  };
  function mockDb(opts: { places?: Record<string, unknown>[]; alerts?: Record<string, unknown>[] }) {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: opts.places ?? [] });
      if (sql.includes('FROM external_alerts')) return Promise.resolve({ rows: opts.alerts ?? [] });
      return Promise.resolve({ rows: [] });
    });
  }

  it('наблюдение KVERT старше порога — не «спокоен», а «текущего кода нет»', async () => {
    mockDb({ places: [{ ...row, volcano_observed_at: new Date(Date.now() - 10 * 86_400_000).toISOString() }] });
    const ctx = await getGuardianContext('Мутновский');
    expect(ctx).toMatch(/старше 9 дней: текущим его не считать, текущего кода нет/);
    expect(ctx).not.toMatch(/ЗЕЛЁНЫЙ — спокоен/);
  });

  it('свежий зелёный — со смыслом и временем пересчёта', async () => {
    mockDb({ places: [{ ...row, volcano_observed_at: FRESH_OBSERVATION, status_updated_at: new Date(Date.now() - 600_000).toISOString() }] });
    const ctx = await getGuardianContext('Мутновский');
    expect(ctx).toMatch(/\[ЗЕЛЁНЫЙ\]/);
    expect(ctx).toMatch(/активных предупреждений по месту не найдено, пересчёт .* по Камчатке\. Это не гарантия безопасности/);
  });

  it('пересчёт встал больше трёх часов назад — цвет не показывается', async () => {
    mockDb({ places: [{ ...row, volcano_observed_at: FRESH_OBSERVATION, status_updated_at: new Date(Date.now() - 5 * 3_600_000).toISOString() }] });
    const ctx = await getGuardianContext('Мутновский');
    expect(ctx).not.toMatch(/\[ЗЕЛЁНЫЙ\]/);
    expect(ctx).toMatch(/Статус места не пересчитывался с .* цвет не показываю/);
  });

  it('тревога подписана своей лентой', async () => {
    mockDb({
      places: [{ ...row, volcano_observed_at: FRESH_OBSERVATION }],
      // Запрос тревог ищет название в заголовке или описании — подставная
      // строка его несёт, как несла бы настоящая (#2699: без названия строки нет).
      alerts: [{ title: 'Землетрясение M5.1', severity: 1, description: 'Эпицентр в 20 км от вулкана Мутновский.', source_url: null, external_id: 't.me/kbgsras/123' }],
    });
    const ctx = await getGuardianContext('Мутновский');
    expect(ctx).toContain('[Предупреждение, источник: КБГС РАН] Землетрясение M5.1');
  });
});

// #2315 (проверка MCP 08.10): «Шивелуч [КРАСНЫЙ]» над «KVERT: ОРАНЖЕВЫЙ» у
// самого вулкана шёл без пояснения шкал — оно печаталось только у мест,
// привязанных к вулкану. Два цвета двух шкал рядом читались расхождением.
describe('getGuardianContext — сам вулкан: цвет места не код KVERT (#2315)', () => {
  beforeEach(() => vi.clearAllMocks());
  const shiveluch = {
    name: 'Вулкан Шивелуч', description: null, location_type: 'volcano',
    lat: 56.65, lng: 161.36, hazard_types: null, difficulty_level: null, altitude_m: null,
    nearest_medical_km: null, sat_communicator_required: null, capacity_per_day: null,
    open_from_date: null, open_to_date: null, is_open: true, current_crowds: null,
    active_alerts: null, recommender_status: 'red', alert_message: null, alert_severity: null,
    tourists_today: null, volcano_acc: 'orange', volcano_ash_height_m: null,
    volcano_observed_at: FRESH_OBSERVATION, linked_volcanoes: null,
    status_updated_at: new Date(Date.now() - 600_000).toISOString(),
  };
  function mockDb(places: Record<string, unknown>[]) {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: places });
      return Promise.resolve({ rows: [] });
    });
  }
  const NOTE = 'Цвет в скобках у названия — статус места для выхода (учитывает шкалы KVERT и КФ ЕГС), а не код KVERT';

  it('красное место при оранжевом коде — с пояснением, какой цвет что значит', async () => {
    mockDb([shiveluch]);
    const ctx = await getGuardianContext('Шивелуч');
    expect(ctx).toContain('[КРАСНЫЙ]');
    expect(ctx).toContain('KVERT: ОРАНЖЕВЫЙ');
    expect(ctx).toContain(NOTE);
    expect(ctx).toContain('оранжевый или красный код KVERT делает статус места красным');
  });

  it('у места, привязанного к вулкану, — прежнее пояснение, без второго', async () => {
    mockDb([{ ...shiveluch, name: 'Водопад у Шивелуча', location_type: 'waterfall', linked_volcanoes: 'Вулкан Шивелуч' }]);
    const ctx = await getGuardianContext('Водопад у Шивелуча');
    expect(ctx).toContain('Место у вулкана Вулкан Шивелуч');
    expect(ctx).not.toContain(NOTE);
  });

  it('цвет места не показан (пересчёт встал) — пояснять нечего', async () => {
    mockDb([{ ...shiveluch, status_updated_at: new Date(Date.now() - 5 * 3_600_000).toISOString() }]);
    const ctx = await getGuardianContext('Шивелуч');
    expect(ctx).not.toContain('[КРАСНЫЙ]');
    expect(ctx).not.toContain(NOTE);
  });

  it('места без шкал вулкана пояснение не получают', async () => {
    mockDb([{ ...shiveluch, name: 'Озеро Тихое', location_type: 'lake', volcano_acc: null, volcano_observed_at: null }]);
    const ctx = await getGuardianContext('Озеро Тихое');
    expect(ctx).not.toContain(NOTE);
  });
});

// 16.10, карт-бланш владельца: Северные Курилы — Сахалинская область.
// Зелёный пересчёт там значит «камчатских сводок нет», а не «предупреждений
// нет», и Кузьмич говорит это словами, как полоса «Сейчас» на карточке.
describe('getGuardianContext — Северные Курилы вне сводок края', () => {
  beforeEach(() => vi.clearAllMocks());

  const row = {
    name: 'Эбеко', description: null, location_type: 'volcano', lat: 50.686, lng: 156.014,
    hazard_types: null, difficulty_level: null, altitude_m: null, nearest_medical_km: null,
    sat_communicator_required: null, capacity_per_day: null, open_from_date: null, open_to_date: null,
    is_open: true, current_crowds: null, active_alerts: null, recommender_status: 'green',
    alert_message: null, alert_severity: null, tourists_today: null,
    volcano_acc: null, volcano_ash_height_m: null, volcano_observed_at: null,
    status_updated_at: new Date(Date.now() - 600_000).toISOString(),
  };

  it('зелёный на Курилах — без цвета и с причиной', async () => {
    mockQuery.mockImplementation((sql: string) =>
      Promise.resolve({ rows: sql.includes('FROM places') ? [{ ...row, zone: 'kuril_north' }] : [] }));
    const ctx = (await getGuardianContext('Эбеко')) ?? '';
    expect(ctx).toContain('Сахалинская область');
    expect(ctx).not.toContain('ЗЕЛЁНЫЙ значит');
    expect(ctx).not.toMatch(/Эбеко \(вулкан\) \[/);
  });

  it('то же место с камчатским районом — зелёный, как раньше', async () => {
    mockQuery.mockImplementation((sql: string) =>
      Promise.resolve({ rows: sql.includes('FROM places') ? [{ ...row, zone: 'northern' }] : [] }));
    const ctx = (await getGuardianContext('Эбеко')) ?? '';
    expect(ctx).toContain('ЗЕЛЁНЫЙ значит');
    expect(ctx).not.toContain('Сахалинская область');
  });
});

/**
 * 08.11, внешний агент Qwen: «Вулкан Авачинский [КРАСНЫЙ]» с закрытием парка, а
 * сразу под ним — «Авачинский вулкан: путь на вершину (место) [ЗЕЛЁНЫЙ]» и
 * «Активные алерты: те же, что у места выше (1)». Запись скрыта с карты
 * (миграция 851: название тура, не место), её цвет посчитан для точки, которой
 * не доверяют, а «те же» читалось как «и закрытие парка тоже».
 */
describe('getGuardianContext — скрытая запись и честная подпись повторов (08.11)', () => {
  beforeEach(() => vi.clearAllMocks());

  const CLOSURE = 'Закрытие маршрутов «Вулканы Камчатки» сообщают о закрытии туристических маршрутов на всех территориях природных парков на период межсезонья';
  const WIND = 'Росгидромет: ветер — жёлтый уровень (юг края)';
  const row = {
    description: null, location_type: 'volcano', lat: 53.255, lng: 158.836,
    hazard_types: null, difficulty_level: null, altitude_m: null, nearest_medical_km: null,
    sat_communicator_required: null, capacity_per_day: null, open_from_date: null, open_to_date: null,
    is_open: true, current_crowds: null, alert_message: null, alert_severity: null, tourists_today: null,
    volcano_acc: null, volcano_ash_height_m: null, volcano_observed_at: null,
    status_updated_at: new Date(Date.now() - 600_000).toISOString(),
  };
  const volcano = { ...row, id: 'v1', name: 'Вулкан Авачинский', is_visible: true, recommender_status: 'red', active_alerts: [CLOSURE, WIND] };
  const hiddenTrail = { ...row, id: 'h1', name: 'Авачинский вулкан: путь на вершину', location_type: 'other', is_visible: false, recommender_status: 'green', active_alerts: [WIND] };

  function mockPlaces(places: Record<string, unknown>[]) {
    mockQuery.mockImplementation((sql: string) =>
      Promise.resolve({ rows: sql.includes('FROM places') ? places : [] }));
  }

  it('рядом с видимым вулканом скрытая запись в ответ не идёт', async () => {
    mockPlaces([volcano, hiddenTrail]);
    const ctx = await getGuardianContext('Авачинский вулкан');
    expect(ctx).toMatch(/Вулкан Авачинский \(вулкан\) \[КРАСНЫЙ\]/);
    expect(ctx).toContain(CLOSURE);
    expect(ctx).not.toContain('путь на вершину');
    expect(ctx).not.toContain('ЗЕЛЁНЫЙ');
  });

  it('видимые — первыми в запросе: скрытая не занимает место видимой в тройке', async () => {
    mockPlaces([volcano]);
    await getGuardianContext('Авачинский вулкан');
    const sql = String(mockQuery.mock.calls.find((c) => String(c[0]).includes('FROM places p'))?.[0] ?? '');
    expect(sql).toMatch(/ORDER BY \(p\.is_visible IS NOT FALSE\) DESC/);
  });

  it('скрытая запись без видимого тёзки остаётся, но без цвета и с причиной', async () => {
    mockPlaces([hiddenTrail]);
    const ctx = await getGuardianContext('Авачинский вулкан: путь на вершину');
    expect(ctx).toContain('Авачинский вулкан: путь на вершину');
    expect(ctx).toContain('Запись скрыта с карты Ведара');
    expect(ctx).not.toMatch(/\[ЗЕЛЁНЫЙ/);
    expect(ctx).not.toContain('ЗЕЛЁНЫЙ значит');
    // Тревоги записи не теряются.
    expect(ctx).toContain(WIND);
  });

  it('скрытая запись с красным — цвет печатается и в полях (#3168: скитур на Мутновский при красном вулкане)', async () => {
    const NEAR = 'Вулкан Мутновский: не приближаться';
    const hiddenSkitour = {
      ...row, id: 's1', name: 'Скитур на Мутновский вулкан', location_type: 'other', is_visible: false,
      recommender_status: 'red', active_alerts: [NEAR, WIND],
    };
    mockPlaces([hiddenSkitour]);
    const { text, places } = await getGuardianContextDetailed('Скитур на Мутновский вулкан');
    expect(text).toMatch(/Скитур на Мутновский вулкан(?: \([^)]+\))? \[КРАСНЫЙ\]/);
    expect(text).toContain(HIDDEN_RECORD_WARN_NOTE);
    expect(text).not.toContain(HIDDEN_RECORD_NOTE);
    expect(text).toContain(NEAR);
    expect(places[0]).toMatchObject({ name: 'Скитур на Мутновский вулкан', color: 'red', level: 'red' });
  });

  it('скрытая запись с жёлтым — жёлтый остаётся; с зелёным — в полях цвета нет', async () => {
    mockPlaces([{ ...hiddenTrail, recommender_status: 'yellow' }]);
    const yellow = await getGuardianContextDetailed('Авачинский вулкан: путь на вершину');
    expect(yellow.text).toMatch(/путь на вершину(?: \([^)]+\))? \[ЖЁЛТЫЙ\]/);
    expect(yellow.places[0]).toMatchObject({ color: 'yellow', level: 'yellow' });

    mockPlaces([hiddenTrail]);
    const green = await getGuardianContextDetailed('Авачинский вулкан: путь на вершину');
    expect(green.places[0]).toMatchObject({ color: null, level: 'unknown' });
    expect(green.text).toContain(HIDDEN_RECORD_NOTE);
  });

  it('слабое совпадение видимого места скрытую запись не вытесняет', async () => {
    const weakVisible = { ...row, id: 'w1', name: 'Авачинская бухта', location_type: 'bay', is_visible: true, recommender_status: 'green', active_alerts: null };
    mockPlaces([weakVisible, hiddenTrail]);
    const ctx = await getGuardianContext('Авачинский вулкан: путь на вершину');
    expect(ctx).toContain('Авачинский вулкан: путь на вершину');
    expect(ctx).toContain('Запись скрыта с карты Ведара');
  });

  it('повторы не совпадают с алертами места выше — названы поимённо, без «те же»', async () => {
    const pass = { ...row, id: 'p1', name: 'Авачинский перевал', location_type: 'pass', is_visible: true, recommender_status: 'yellow', active_alerts: [WIND] };
    mockPlaces([volcano, pass]);
    const ctx = await getGuardianContext('Авачинский');
    const second = ctx.slice(ctx.indexOf('Авачинский перевал'));
    expect(second).not.toContain('те же, что у места выше');
    expect(second).toContain(`Активные алерты (уже названы выше): ${WIND}.`);
    expect(second).not.toContain(CLOSURE);
  });

  it('повторы совпадают целиком — короткая подпись, как раньше', async () => {
    const pass = { ...row, id: 'p1', name: 'Авачинский перевал', location_type: 'pass', is_visible: true, recommender_status: 'red', active_alerts: [CLOSURE, WIND] };
    mockPlaces([volcano, pass]);
    const ctx = await getGuardianContext('Авачинский');
    const second = ctx.slice(ctx.indexOf('Авачинский перевал'));
    expect(second).toContain('Активные алерты: те же, что у места выше (2).');
    expect(ctx.split(CLOSURE).length - 1).toBe(1);
  });

  it('свежие и неполные повторы — свежие отдельно, повторы поимённо', async () => {
    const pass = { ...row, id: 'p1', name: 'Авачинский перевал', location_type: 'pass', is_visible: true, recommender_status: 'yellow', active_alerts: [WIND, 'Камнепад на подходе'] };
    mockPlaces([volcano, pass]);
    const ctx = await getGuardianContext('Авачинский');
    const second = ctx.slice(ctx.indexOf('Авачинский перевал'));
    expect(second).toContain('Активные алерты: Камнепад на подходе.');
    expect(second).toContain(`И ещё 1, уже названные выше: ${WIND}.`);
  });
});
