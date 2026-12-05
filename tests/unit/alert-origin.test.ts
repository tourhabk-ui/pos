/**
 * Сторож: источник тревоги — из данных, не из константы.
 *
 * ── Как нашлось ────────────────────────────────────────────────────────────
 *
 * 16.09, сверка пакета для каталогов MCP. Инструмент `safety_status`
 * живьём: верхняя тревога — «спасатели выдвинулись в Соболевский округ,
 * непростая гидрологическая обстановка (flood)», подпись — «Источник: КБГС
 * РАН». Сейсмологи о паводках не предупреждают; сообщение было от МЧС.
 * `lib/safety/current-status.ts` держал `SAFETY_SOURCE = 'КБГС РАН'`
 * константой на любой ответ, а таблицу кормят пять лент.
 *
 * Ярлык без производителя (§4.0, §10.09): подпись читает человек, который
 * по ней решает, кому верить.
 *
 * ── Что держится ───────────────────────────────────────────────────────────
 *
 * Каждая форма `external_id`, которую пишут ленты, узнаётся; неузнанная
 * отдаёт null, а не ближайшее правдоподобное; статус спрашивает у верхней
 * тревоги её id, а константы больше нет ни в статусе, ни в плитке главной.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { alertOrigin, SAFETY_FEEDS, UNKNOWN_ORIGIN_TEXT, KVERT_ACC_ID_PREFIX, PARK_UNKNOWN_ID_PREFIX } from '@/lib/safety/alert-origin';
import { buildKvertColorAlert, kvertAlertIdPrefix } from '@/lib/services/safety/kvert-color-alerts';
import { formatSafetyStatusForAgent, SAFETY_FEEDS_TEXT } from '@/lib/safety/current-status';
import { NEWS_FEED_PREFIXES, VK_MCHS_PREFIX, MAX_MCHS_PREFIX, MCHS_FEED_PREFIX } from '@/lib/services/safety/seismic-parser';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');

/**
 * Полю `source_id` дано значение — по синтаксическому дереву, а не по строкам
 * текста: ключ объекта (в том числе в кавычках и вычисляемый), сокращённое
 * свойство (и на отдельной строке), присваивание. Объявление типа, чтение
 * поля, разбор объекта (`const { source_id } = e`) и передача чужого значения
 * (`source_id: e.source_id`) — другие узлы дерева, производством не считаются.
 * Разбор по строкам путал запись с чтением и не видел поле на своей строке
 * (находка Bugbot на #4139).
 */
function assignsSourceId(text: string, fileName = 'file.ts'): boolean {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const named = (name: ts.Node | undefined): boolean => {
    if (!name) return false;
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text === 'source_id';
    if (ts.isComputedPropertyName(name)) return ts.isStringLiteralLike(name.expression) && name.expression.text === 'source_id';
    return false;
  };
  const passesThrough = (value: ts.Expression): boolean => {
    let v = value;
    while (ts.isParenthesizedExpression(v) || ts.isNonNullExpression(v) || ts.isAsExpression(v)) v = v.expression;
    return ts.isPropertyAccessExpression(v) && v.name.text === 'source_id';
  };
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isPropertyAssignment(node) && named(node.name) && !passesThrough(node.initializer)) found = true;
    else if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'source_id') found = true;
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && !passesThrough(node.right)) {
      const left = node.left;
      if (ts.isPropertyAccessExpression(left) && left.name.text === 'source_id') found = true;
      else if (ts.isElementAccessExpression(left) && named(left.argumentExpression)) found = true;
    }
    if (!found) ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Файл пишет тревогу в `external_alerts` сам или строит событие для общего `saveEvent`. */
function writesAlert(text: string, fileName = 'file.ts'): boolean {
  if (/INSERT\s+INTO\s+external_alerts/i.test(text)) return true;
  // Дерево строится только для файлов, где оба слова есть в тексте: это не
  // сужает находку (без слова `source_id` в тексте нет и узла с таким именем),
  // а разбор всех файлов lib и app занял бы секунды.
  if (!/source_id/.test(text) || !/\b(?:SeismicEvent|saveEvent)\b/.test(text)) return false;
  return assignsSourceId(text, fileName);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

function producerFiles(root: string): string[] {
  return ['lib', 'app']
    .flatMap((dir) => sourceFiles(join(root, dir)))
    .filter((file) => writesAlert(readFileSync(file, 'utf-8'), file))
    .map((file) => relative(root, file))
    .sort();
}

/**
 * Формы id — из кода лент, не из головы:
 *   seismic-parser: `t.me/${channel}/${msgId}`, `usgs/${f.id}`,
 *     `${sourcePrefix}/${day}/t${fingerprint}` (mchs, kamgov),
 *     `vk.com/${VK_MCHS_DOMAIN}/${post.id}`, `max/${fingerprint}`;
 *   wildfire-firms: `firms/${date}/${lat},${lng}`;
 *   admin/external-alerts: `manual-${slug}`.
 */
const PRODUCED: Array<[string, string | null, string]> = [
  ['t.me/kbgsras/6680', null, 'КБГС РАН'],
  ['t.me/eqkam/1234', null, 'КФ ФИЦ ЕГС РАН (EQKam)'],
  ['usgs/us7000abcd', 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000abcd', 'USGS'],
  ['firms/2026-09-16/56.1,160.2', 'https://firms.modaps.eosdis.nasa.gov/map/', 'NASA FIRMS'],
  ['mchs/2026-09-16/tabc123', 'https://41.mchs.gov.ru/deyatelnost/press-centr/novosti/1', 'МЧС России по Камчатскому краю'],
  ['vk.com/mchs_kamchatka/77', 'https://vk.com/wall-1_77', 'МЧС России по Камчатскому краю (VK)'],
  ['max/tdeadbeef', 'https://max.ru/id4101120929_gos', 'МЧС России по Камчатскому краю (MAX)'],
  ['kamgov/2026-09-16/t0102', 'https://kamgov.ru/news/1', 'Правительство Камчатского края'],
  /**
   * 18.09: владелец сверил прод — верхняя тревога «пепловый выброс Шивелуча»
   * с турпортала, инструмент подписал её «источник не записан». Лента
   * `visitkamchatka` стояла в NEWS_FEED_SOURCES с самого начала, а в этом
   * списке — нет: перепись форм id делалась руками и повторила пропуск.
   */
  ['visitkamchatka/2026-09-18/tabcd', 'https://visitkamchatka.ru/security/1', 'Турпортал Камчатского края (visitkamchatka.ru)'],
  ['manual-shiveluch-ash', null, 'ручная запись администратора Ведара'],
  ['t.me/minec_tourism/42', null, 'Telegram-канал @minec_tourism'],
];

describe('происхождение тревоги узнаётся по форме id каждой ленты', () => {
  for (const [id, url, label] of PRODUCED) {
    it(`${id} → ${label}`, () => {
      expect(alertOrigin(id, url)?.label).toBe(label);
    });
  }

  it('соцканалы МЧС узнаются по той форме id, что реально уходит в базу (25.09)', () => {
    // Сверка MCP 25.09: паводок у Соболево из VK шёл «источник не записан».
    // В базу пишется id события `${prefix}/<день>/t…`, а не id поста, — и
    // префиксы читаются из кода ленты, а не из этого файла. Адрес пустой:
    // узнавание обязано идти по id, спасение по адресу (max.ru) — случайность.
    for (const prefix of [MCHS_FEED_PREFIX, VK_MCHS_PREFIX, MAX_MCHS_PREFIX]) {
      const o = alertOrigin(`${prefix}/2026-09-25/tabcd`, null);
      expect(o, `${prefix}: лента МЧС пишет тревоги, а правило её не узнаёт`).not.toBeNull();
      expect(o!.label).toMatch(/^МЧС России по Камчатскому краю/);
    }
    expect(alertOrigin(`${VK_MCHS_PREFIX}/2026-09-25/tabcd`, null)!.label).toContain('(VK)');
    expect(alertOrigin(`${MAX_MCHS_PREFIX}/2026-09-25/tabcd`, null)!.label).toContain('(MAX)');
  });

  it('префиксы соцканалов не зашиты строками в вызовах — только константами', () => {
    const parser = read('lib/services/safety/seismic-parser.ts');
    expect(parser).not.toMatch(/classifyMchsItems\([^)]*'(vk_mchs|max_mchs)'\)/);
  });

  it('каждый префикс новостных лент из кода классификатора узнаётся — перепись не ручная', () => {
    /**
     * Список PRODUCED выше набран руками и один раз уже пропустил ленту.
     * Здесь префиксы читаются из seismic-parser: новая лента без правила
     * происхождения краснеет сама, а не после чужого замера прода.
     */
    expect(NEWS_FEED_PREFIXES.length).toBeGreaterThanOrEqual(3);
    for (const prefix of NEWS_FEED_PREFIXES) {
      const o = alertOrigin(`${prefix}/2026-09-18/tabcd`, null);
      expect(o, `${prefix}: лента пишет тревоги, а правила происхождения для неё нет`).not.toBeNull();
      expect(o!.label.length).toBeGreaterThan(3);
    }
  });

  it('паводок от МЧС больше не подписывается сейсмологами', () => {
    // Случай 16.09 дословно: id по форме RSS МЧС.
    const o = alertOrigin('mchs/2026-09-16/t5c1e', 'https://41.mchs.gov.ru/');
    expect(o?.label).not.toMatch(/КБГС/);
    expect(o?.label).toMatch(/МЧС/);
  });

  it('тревога KVERT о смене авиационного кода узнаётся — id берётся у самого производителя (#4128)', () => {
    // 04.12: верхняя тревога края «KVERT: Шивелуч — авиационный код красный»
    // ушла агентам как «источник не записан». Событие строит настоящий
    // производитель, а не строка из этого файла.
    const event = buildKvertColorAlert({
      slug: 'sheveluch', volcanoName: 'Шивелуч', prev: 'orange', next: 'red',
      sourceUrl: null, observedAt: new Date('2026-12-04T00:00:00Z'), summary: null, ashHeightM: 10000,
    });
    expect(event).not.toBeNull();
    const origin = alertOrigin(event!.source_id, event!.source_url);
    expect(origin?.label).toBe('KVERT, ИВиС ДВО РАН (авиационный код вулкана)');
    // Узнавание идёт по id: адрес у события может быть любым.
    expect(alertOrigin(event!.source_id, null)?.key).toBe('kvert-acc');
    expect(kvertAlertIdPrefix('sheveluch').startsWith(KVERT_ACC_ID_PREFIX)).toBe(true);
    // Лента пишет тревоги — значит названа и в перечне лент, по которым
    // собирается обстановка (его читает человек, когда тревог нет).
    expect(SAFETY_FEEDS.some((feed) => feed.startsWith('KVERT'))).toBe(true);
  });

  it('у каждого файла, который пишет тревогу в базу или строит её id, названа форма id — и она узнаётся', () => {
    /**
     * Перепись производителей. Три раза подряд (турпортал 18.09, VK МЧС
     * 25.09, KVERT 04.12) новый производитель тревог появлялся без правила
     * происхождения, и узнавали об этом по живому ответу прода.
     *
     * Тревога попадает в `external_alerts` двумя путями, и перепись идёт по
     * обоим — по всему `lib` и `app`, а не по двум каталогам:
     *  - файл сам пишет в таблицу (`INSERT INTO external_alerts`);
     *  - файл строит событие для общего `saveEvent`: в нём названы
     *    `SeismicEvent` или `saveEvent` и полю `source_id` дано значение в
     *    любой записи — ключом, сокращённым свойством или присваиванием
     *    (по синтаксическому дереву файла, не по строкам).
     * Такой файл обязан стоять в списке с примером id. Новый файл без записи
     * краснеет; запись о файле, который тревог больше не пишет, тоже.
     *
     * Чего перепись НЕ видит, и это названо (ревью безопасности #4139): id,
     * собранный в постороннем модуле и переданный сюда готовым объектом, и
     * ключ, вычисленный в рантайме. Исходник большего не даёт.
     */
    const PRODUCERS: Record<string, string[]> = {
      'app/api/admin/external-alerts/route.ts': ['manual-shiveluch-ash'],
      'lib/services/safety/park-reopening.ts': [`${PARK_UNKNOWN_ID_PREFIX}nalychevo`],
      'lib/services/safety/kvert-color-alerts.ts': [`${kvertAlertIdPrefix('sheveluch')}red/2026-12-04`],
      'lib/services/safety/wildfire-firms.ts': ['firms/2026-09-16/56.1,160.2'],
      'lib/services/safety/meteoalert.ts': ['meteoalert/41/wind/1764806400/tabcd'],
      // Пост дорожного канала: id — адрес поста.
      'lib/services/safety/road-channel.ts': ['t.me/pravonarul/123'],
      'lib/services/safety/seismic-parser.ts': [
        't.me/kbgsras/6680', 't.me/eqkam/1234', 'usgs/us7000abcd', 'www.emsd.ru/eq/2026-12-04T00:00:00Z',
        `${MCHS_FEED_PREFIX}/2026-12-04/tabcd`, `${MCHS_FEED_PREFIX}/2026-12-04/oabcd`, `${MCHS_FEED_PREFIX}/2026-12-04/vabcd`,
        `${VK_MCHS_PREFIX}/2026-12-04/tabcd`, `${MAX_MCHS_PREFIX}/2026-12-04/tabcd`,
        ...NEWS_FEED_PREFIXES.map((prefix) => `${prefix}/2026-12-04/tabcd`),
      ],
    };
    for (const file of producerFiles(ROOT)) {
      expect(Object.keys(PRODUCERS), `${file}: пишет тревоги, а формы id в переписи нет`).toContain(file);
    }
    expect(producerFiles(ROOT)).toEqual(Object.keys(PRODUCERS).sort());
    for (const [file, ids] of Object.entries(PRODUCERS)) {
      for (const id of ids) {
        expect(alertOrigin(id, null), `${file}: форма id «${id}» не узнаётся`).not.toBeNull();
      }
    }
  });

  it('перепись узнаёт производителя в любой записи поля и не путает его с читателем', () => {
    // Сам детектор — на придуманных файлах: сторож, который не видит записи
    // поля, зеленеет ровно тогда, когда производитель появился.
    const event = "import { saveEvent, type SeismicEvent } from '@/lib/services/safety/seismic-parser';\n";
    const yes: Array<[string, string]> = [
      ['ключ с шаблоном', `${event}const e = { source_id: \`feed/\${id}\` };`],
      ['ключ в кавычках', `${event}const e = { 'source_id': id };`],
      ['вычисляемый ключ', `${event}const e = { ['source_id']: id };`],
      ['значение на следующей строке', `${event}const e = {\n  source_id:\n    makeId(x),\n};`],
      ['сокращённое свойство', `${event}const source_id = makeId(x);\nconst e = { source_id, title };`],
      ['сокращённое свойство последним', `${event}const e = { title, source_id };`],
      ['сокращённое свойство на своей строке', `${event}const e = {\n  title,\n  source_id,\n  severity,\n};`],
      ['ключ без пробела после двоеточия', `${event}const e = { source_id:\`feed/\${id}\` };`],
      ['присваивание по ключу-строке', `${event}e['source_id'] = makeId(x);`],
      ['внутри Object.assign', `${event}Object.assign(e, { source_id: makeId(x) });`],
      ['присваивание', `${event}e.source_id = makeId(x);`],
      ['значение через String()', `${event}const e = { source_id: String(post.id) };`],
      ['своя запись в таблицу', 'await query(`INSERT INTO external_alerts (external_id) VALUES ($1)`, [id]);'],
    ];
    for (const [name, text] of yes) expect(writesAlert(text), name).toBe(true);
    const no: Array<[string, string]> = [
      ['объявление типа', `${event}interface E { source_id: string; title: string }`],
      ['необязательное поле типа', `${event}interface E { source_id?: string }`],
      ['передача чужого значения', `${event}const row = { source_id: event.source_id };`],
      ['чтение поля', `${event}await retract(event.source_id);\nif (e.source_id === x) return;`],
      ['разбор объекта — чтение', `${event}const { source_id } = event;\nlog(source_id);`],
      ['разбор объекта в параметрах — чтение', `${event}const f = ({ source_id, title }: SeismicEvent) => title + source_id;`],
      ['присваивание чужого значения', `${event}row.source_id = event.source_id;`],
      ['слово в комментарии и строке', `${event}// source_id: \`feed/x\`\nconst note = 'source_id: x';`],
      ['то же имя поля в другой области (CRM)', 'const e = { source_id: `crm/${id}` };'],
    ];
    for (const [name, text] of no) expect(writesAlert(text), name).toBe(false);
  });

  it('неузнанная форма — null, а не ближайшее правдоподобное', () => {
    expect(alertOrigin('something/else', null)).toBeNull();
    expect(alertOrigin('', '')).toBeNull();
    expect(alertOrigin(null, null)).toBeNull();
    expect(alertOrigin(null, 'https://example.org/x')).toBeNull();
  });

  it('MAX узнаётся и по адресу, когда id пришёл от раннера в своей форме', () => {
    expect(alertOrigin('9876543', 'https://max.ru/id4101120929_gos')?.key).toBe('max_mchs');
  });
});

describe('статус берёт источник у верхней тревоги', () => {
  const STATUS = read('lib/safety/current-status.ts');

  it('константы SAFETY_SOURCE больше нет — ни здесь, ни у потребителей', () => {
    expect(STATUS).not.toMatch(/SAFETY_SOURCE\b/);
    expect(read('app/api/public/safety-status/route.ts')).not.toMatch(/SAFETY_SOURCE\b/);
    // Четыре места подставляли «КБГС РАН» сами: плитка главной, карточка тура,
    // серверный статус главной. Своего умолчания ни у кого больше нет.
    for (const f of [
      'components/homepage/desk/DeskHero.tsx',
      'app/catalog/tours/[id]/_TourDetailClient.tsx',
      'app/page.tsx',
    ]) {
      expect(read(f), `${f}: своё умолчание источника`).not.toMatch(/['"]КБГС РАН['"]/);
    }
  });

  it('главная не держит второй копии запроса обстановки', () => {
    // До 17.09 app/page.tsx повторял SQL из current-status.ts дословно и
    // подписывал результат константой. Одно правило — один запрос.
    // С 30.09 главная берёт обстановку через сводку дня (lib/svodka), а та —
    // через getCurrentSafetyStatus: своего SQL обстановки нет ни у страницы,
    // ни у слоя десктопа.
    const page = read('app/page.tsx');
    const brief = read('lib/home/desk-brief.ts');
    expect(brief).toMatch(/loadSvodka\(/);
    expect(read('lib/svodka/svodka.ts')).toMatch(/getCurrentSafetyStatus\(\)/);
    expect(page).not.toMatch(/FROM external_alerts/);
    expect(brief).not.toMatch(/COUNT\(\*\)[\s\S]{0,80}FROM external_alerts/);
  });

  it('SQL верхней тревоги отдаёт external_id и source_url — по ним и узнаётся происхождение', () => {
    // После source_url могут идти другие колонки (affected_zones — зоны тревоги для шапки /trip, #3690).
    expect(STATUS).toMatch(/SELECT title, alert_type, external_id, source_url(?:, [a-z_]+)*\s*\n\s*FROM external_alerts/);
    expect(STATUS).toMatch(/alertOrigin\(top\.external_id, top\.source_url\)/);
    expect(STATUS).toMatch(/UNKNOWN_ORIGIN_TEXT/);
  });

  it('описание инструмента не называет единственный источник', () => {
    const schema = read('lib/kuzmich/tool-schemas.ts');
    const desc = schema.slice(schema.indexOf("name: 'safety_status'"), schema.indexOf("name: 'safety_status'") + 700);
    expect(desc).not.toMatch(/источник — КБГС РАН/);
    expect(desc).toMatch(/МЧС/);
    expect(desc).toMatch(/FIRMS/);
  });

  it('текст агенту: источник принадлежит названному предупреждению', () => {
    const text = formatSafetyStatusForAgent({
      hasAlert: true, maxSeverity: 2, activeCount: 21,
      topTitle: 'Спасатели выдвинулись в Соболевский округ', topType: 'flood',
      dataUpdatedAt: '2026-09-17T01:11:33Z', source: 'МЧС России по Камчатскому краю',
    });
    expect(text).toMatch(/Источник этого предупреждения: МЧС России по Камчатскому краю\./);
    expect(text).not.toMatch(/КБГС/);
  });

  it('тревог нет — перечислены ленты, а не одна из них', () => {
    const text = formatSafetyStatusForAgent({
      hasAlert: false, maxSeverity: 0, activeCount: 0,
      topTitle: null, topType: null, dataUpdatedAt: null, source: SAFETY_FEEDS_TEXT,
    });
    expect(text).toMatch(/Ленты, по которым собирается обстановка:/);
    for (const feed of SAFETY_FEEDS) expect(text).toContain(feed);
  });

  it('происхождение не узнано — так и сказано', () => {
    expect(UNKNOWN_ORIGIN_TEXT).toBe('источник не записан');
    const text = formatSafetyStatusForAgent({
      hasAlert: true, maxSeverity: 1, activeCount: 1,
      topTitle: 'Что-то', topType: 'info', dataUpdatedAt: null, source: UNKNOWN_ORIGIN_TEXT,
    });
    expect(text).toMatch(/Источник этого предупреждения: источник не записан\./);
  });
});
