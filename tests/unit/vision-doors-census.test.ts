// @vitest-environment node
/**
 * Перепись дверей к платному зрению: кто зовёт callVision и callVisionDetailed.
 *
 * Повод (02.12): суточный потолок распознавания поставили на /api/ai/vision,
 * а тот же вызов оказался достижим фото в чате Кузьмича — мимо потолка (ревью
 * безопасности #4058). Потолок на одной двери из двух не потолок.
 *
 * Правило: каждый файл, который берёт вызов зрения из lib/ai/providers,
 * записан здесь. Дверь, через которую снимок шлёт ЧЕЛОВЕК, берёт место в
 * общем суточном счёте (lib/ai/vision-daily-cap); остальные — с причиной,
 * почему счёт людей к ним не относится. Новый вызывающий без записи краснит.
 *
 * Это перепись, а не суд поведения: что двери действительно держат потолок,
 * судит вызовом tests/unit/ai-vision-daily-caps.test.ts.
 *
 * Чего перепись не видит, и чем это закрыто (находка читателя диффа, 02.12):
 *  - зрение мимо callVision — файл сам собирает сообщение модели со снимком.
 *    Такие файлы записаны отдельно (DIRECT_IMAGE_SENDERS), новый — краснит.
 *    Блок снимка ищется разбором исходника, а не регуляркой по одной записи:
 *    порядок полей, сокращённая запись (`{ type: 'image', source }`), ключи в
 *    кавычках, `as const`, `inlineData` и JSON, собранный строкой, — одно и то
 *    же (ревью безопасности #4058: регулярка видела только длинную запись).
 *    Тип из постоянной того же файла (`const T = 'image'`), имя поля в
 *    квадратных скобках (`['type']`) и поля, пришедшие расширением
 *    (`{ type: 'image', ...payload }`), — тоже блок; блок файла
 *    (`file_data`, `fileData`) — тоже: снимок в нём лежит так же, как PDF
 *    (ревью безопасности #4058, пятый круг). Не видит перепись тип,
 *    собранный во время работы (`'im' + 'age'`, постоянная из другого
 *    модуля), и сообщение, собранное разбором строки по частям: это уже не
 *    ошибка автора, а сокрытие, и его ловит ревью, а не перепись текста;
 *  - подключение модуля читается разбором TypeScript в любой записи: импорт
 *    и переэкспорт, `import()` и `require()` со строкой или шаблоном без
 *    подстановок, `import x = require()`, путь от корня через baseUrl
 *    (`lib/ai/providers`). Импорт всего модуля, `require` без деструктуризации
 *    и переэкспорт звёздочкой — вызывающие: что из них зовут, по тексту не
 *    узнать. Имена зрения берутся из самого модуля провайдеров: его функция,
 *    которая зовёт зрение или сама собирает блок снимка, — тоже дверь, под
 *    каким бы именем её ни выгрузили; функции с блоком данных не снимка
 *    (PDF, голос) записаны поимённо с причиной. Модуль, который заново
 *    выгружает зрение (`export { callVision } from …`, `export *`), — тоже
 *    цель переписи, по цепочке: дверь за посредником не прячется;
 *  - держит ли дверь человека отказ счёта, судит не перепись, а вызов:
 *    tests/unit/ai-vision-daily-caps.test.ts зовёт каждую дверь общего списка
 *    (tests/helpers/vision-people-doors.ts) при каждом отказе и требует, чтобы
 *    платного вызова не было. Проверка по устройству кода не судила условие
 *    (ревью безопасности #4058); перепись держит только связку списка и суда;
 *  - не видит перепись подключения по пути из переменной (`import(name)`),
 *    `require` под другим именем и вызова через `eval`: это сокрытие, а не
 *    ошибка автора;
 *  - обёртку с другим именем вокруг правила фото Кузьмича перепись найдёт по
 *    импорту describeKuzmichPhoto: вызывающих ровно три канала.
 * Оба модуля — провайдеры и правило фото — читаются ОДНИМ разбором импортов
 * (`takesFromModule`), и путь модуля сверяется после разрешения: `@/lib/…` и
 * относительный `./photo-vision` — одно и то же. Первая редакция знала все
 * формы импорта только для провайдеров, а правило фото искала одной — и
 * `import * as` его проходил мимо (ревью безопасности #4058).
 * Род отправителя (`user:`, `max:`, `wa:`, `ip:`) держит не перепись, а тип
 * VisionSender: выдуманный род не собирается.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { VISION_PEOPLE_DOORS } from '../helpers/vision-people-doors';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

/** Двери, через которые снимок шлёт человек: берут место в общем суточном счёте. */
const PEOPLE_DOORS = VISION_PEOPLE_DOORS;

/** Остальные вызывающие — с причиной, почему счёт людей к ним не относится. */
const OTHER_CALLERS: Record<string, string> = {
  'app/api/cron/photo-audit/route.ts': 'крон по секрету: проверка фото мест партиями, не человек',
  'app/api/cron/user-photo-moderate/route.ts': 'крон по секрету: модерация присланных снимков партиями, не человек',
  'app/api/cron/vision-probe/route.ts': 'крон по секрету: проба достижимости зрения, один встроенный снимок',
  'lib/safety/road-basis.ts': 'основание закрытия дороги со снимка документа: зовёт крон road-basis по секрету, не человек',
};

/**
 * Файлы, которые шлют снимок модели САМИ, мимо callVision: собирают сообщение
 * со снимком и зовут провайдера напрямую. Суточный счёт людей к ним не
 * относится — причина названа у каждого.
 */
const DIRECT_IMAGE_SENDERS: Record<string, string> = {
  'app/api/admin/photos/upload/route.ts': 'админка: разбор снимка, который загружает администратор; вход — requireAdmin, посторонний сюда не доходит',
  'lib/ai/image-tagger.ts': 'теги фото тура из кабинета оператора: вход — оператор своего тура, расход под дневным стопом и в книге трат (#4008)',
  'scripts/qwen-key-probe.ts': 'проба ключа Qwen с раннера по маркеру: один встроенный красный квадрат, снимков людей нет и дверей к ней нет',
};

/** Кто зовёт общее правило фото Кузьмича: каналы, где снимок шлёт человек. */
const KUZMICH_PHOTO_CHANNELS = [
  'app/api/ai/chat/route.ts',
  'app/api/max/kuzmich/route.ts',
  'app/api/whatsapp/kuzmich/route.ts',
] as const;

/**
 * Расширение исходника в любом роде, который собирает Next и запускает Node
 * или tsx: `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, `.cjs` — то
 * же правило, что у сторожа tests/unit/ai-direct-calls.test.ts.
 */
const SOURCE_EXT = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/**
 * Исходник проекта — файл с расширением исходника. Первая редакция читала
 * только `.ts` и `.tsx`, и `route.js` с вызовом зрения проходил мимо
 * переписи; следующая не знала `.mts` и `.cts`, которые запускает tsx
 * (ревью безопасности #4058). Описания типов (`.d.ts`, `.d.mts`) — не
 * исходник. Тесты отсекаются каталогом (SKIP_DIRS), а не именем: модуль
 * `lib/ai/eyes.spec.ts` сборка соберёт как любой другой (ревью #4058).
 */
function isSourceFile(name: string): boolean {
  return SOURCE_EXT.test(name) && !/\.d\.[cm]?ts$/.test(name);
}

/**
 * Что перепись не читает — с причиной. Остальное в репозитории читается всё:
 * файлы в корне (instrumentation.ts, middleware.ts, start.js), integrations,
 * contexts, служебные каталоги с точкой и любой новый каталог. Прежняя
 * редакция перечисляла каталоги, и всё вне перечня проходило мимо (ревью
 * безопасности #4058).
 */
const SKIP_DIRS: Record<string, string> = {
  '.git': 'служебные данные git',
  '.next': 'вывод сборки: собран из исходников, которые перепись уже читает',
  tests: 'тесты — не исходник',
  test: 'тесты — не исходник',
  'test-results': 'вывод прогона тестов',
  _archive: 'архив: исключён из сборки (tsconfig exclude) и не запускается',
  public: 'статика для браузера и чужие сборки (MapLibre, Leaflet, jsQR): ключей моделей в браузере нет, к модели он ходит только через роуты, а роуты перепись читает',
};

/**
 * Каталоги, пропускаемые на любой глубине: чужие пакеты и кэш. Остальные
 * пропуски — только в корне, по полному пути: папка `test` внутри `app` —
 * это роуты (app/api/admin/channels/test), и пропуск по имени прятал бы их
 * (находка ревью Bugbot #4058).
 */
const SKIP_ANYWHERE: Record<string, string> = {
  node_modules: 'чужие пакеты, не код проекта',
  __pycache__: 'кэш Python',
};

/**
 * Ключ записан в самом списке, а не унаследован: `'constructor' in {}` —
 * истина, и папка с таким именем пропускалась бы (ревью безопасности #4058).
 */
const ownKey = (list: Record<string, string>, key: string): boolean => Object.prototype.hasOwnProperty.call(list, key);

/** Исходники под каталогом `dir` ('' — корень репозитория), пути от корня. */
function sourceFiles(dir = ''): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const p = dir ? `${dir}/${name}` : name;
    if (statSync(join(ROOT, p)).isDirectory()) return ownKey(SKIP_DIRS, p) || ownKey(SKIP_ANYWHERE, name) ? [] : sourceFiles(p);
    return isSourceFile(name) ? [p] : [];
  });
}

/**
 * Каталоги корня репозитория. tsconfig задаёт `baseUrl: "."`, и путь без
 * `@/` и без точки (`lib/ai/providers`) — тоже файл проекта, а не пакет
 * (ревью безопасности #4058).
 */
const TOP_DIRS = new Set(readdirSync(ROOT).filter((n) => n !== 'node_modules' && statSync(join(ROOT, n)).isDirectory()));

/** Путь модуля, на который указывает импорт из файла; null — пакет, а не файл проекта. */
function resolveSpecifier(file: string, spec: string): string | null {
  let path: string;
  if (spec.startsWith('@/')) path = spec.slice(2);
  else if (spec.startsWith('.')) path = posix.join(posix.dirname(file), spec);
  else if (TOP_DIRS.has(spec.split('/')[0] ?? '')) path = spec;
  else return null;
  // `..` и `.` сводятся в любой записи: `@/lib/ai/providers/../providers` —
  // тот же модуль (ревью безопасности #4058).
  return posix.normalize(path).replace(SOURCE_EXT, '').replace(/\/index$/, '');
}

/**
 * Что файл берёт из модуля: названные имена или модуль целиком. У переэкспорта
 * ещё и под какими именами модуль отдаёт их дальше: пары «своё имя — внешнее»,
 * `'all'` у `export *`, имя пространства у `export * as ns`.
 */
type ModuleRef = {
  spec: string;
  names: readonly string[] | 'all';
  reexport?: ReadonlyArray<readonly [string, string]> | 'all' | { namespace: string };
};

/** Текст спецификатора: строка или шаблон без подстановок; иное — null. */
function literalText(e: ts.Expression | undefined): string | null {
  return e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null;
}

/** Имена из деструктуризации: `{ a, b: c, 'd': e }`; остаток (`...rest`) или вычисляемый ключ — весь модуль. */
function bindingNames(pattern: ts.ObjectBindingPattern): readonly string[] | 'all' {
  const out: string[] = [];
  for (const el of pattern.elements) {
    if (el.dotDotDotToken) return 'all';
    const key = el.propertyName ?? el.name;
    if (ts.isIdentifier(key) || ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key)) out.push(key.text);
    else return 'all';
  }
  return out;
}

/** Что берут из `import()` и `require()`: деструктуризацией — названные имена, иначе весь модуль. */
function takenByCall(call: ts.CallExpression): readonly string[] | 'all' {
  let up: ts.Node = call.parent;
  while (ts.isParenthesizedExpression(up) || ts.isAwaitExpression(up)) up = up.parent;
  return ts.isVariableDeclaration(up) && ts.isObjectBindingPattern(up.name) ? bindingNames(up.name) : 'all';
}

/**
 * Все подключения модулей в исходнике — разбором TypeScript, а не регуляркой:
 * импорт и переэкспорт в любой записи (пробелы, комментарии, переносы),
 * `import()` и `require()` со строкой или шаблоном без подстановок,
 * `import x = require()`. Импорт одних типов — не подключение. Прежняя
 * редакция искала формы регулярками, и пробел перед скобкой, комментарий
 * между `from` и строкой или шаблон вместо кавычек проходили мимо (ревью
 * безопасности #4058).
 */
function moduleRefs(src: string, fileName: string): ModuleRef[] {
  const file = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, true, scriptKind(fileName));
  const refs: ModuleRef[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const spec = literalText(node.moduleSpecifier);
      const clause = node.importClause;
      if (spec !== null && clause && !clause.isTypeOnly) {
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) refs.push({ spec, names: 'all' });
        else {
          const names = clause.name ? ['default'] : [];
          if (bindings) for (const el of bindings.elements) if (!el.isTypeOnly) names.push((el.propertyName ?? el.name).text);
          refs.push({ spec, names });
        }
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const spec = literalText(node.moduleSpecifier);
      const clause = node.exportClause;
      if (spec !== null && !node.isTypeOnly) {
        if (clause && ts.isNamedExports(clause)) {
          const pairs = clause.elements.filter((el) => !el.isTypeOnly).map((el) => [(el.propertyName ?? el.name).text, el.name.text] as const);
          refs.push({ spec, names: pairs.map(([inner]) => inner), reexport: pairs });
        } else {
          refs.push({ spec, names: 'all', reexport: clause && ts.isNamespaceExport(clause) ? { namespace: clause.name.text } : 'all' });
        }
      }
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const spec = literalText(node.moduleReference.expression);
      if (spec !== null && !node.isTypeOnly) refs.push({ spec, names: 'all' });
    } else if (ts.isCallExpression(node)
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const spec = literalText(node.arguments[0]);
      if (spec !== null) refs.push({ spec, names: takenByCall(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return refs;
}

/**
 * Берёт ли файл названные имена из модуля — в любой форме подключения.
 * Модуль целиком (пространством имён, require, динамическим импортом без
 * деструктуризации, переэкспортом звёздочкой) считается взятием: что из него
 * возьмут дальше, по тексту не узнать. `target` — путь модуля от корня без
 * расширения: 'lib/ai/providers'. Подключить модуль, не назвав его имени
 * файла в строке, нельзя, поэтому разбирается только файл с этим именем.
 */
function takesFromModule(file: string, src: string, target: string, names: ReadonlySet<string>): boolean {
  if (!src.includes(target.slice(target.lastIndexOf('/') + 1))) return false;
  return moduleRefs(src, file).some((r) => resolveSpecifier(file, r.spec) === target
    && (r.names === 'all' || r.names.some((n) => names.has(n))));
}

/**
 * Функции провайдеров, у которых блок данных — не снимок. Каждая запись
 * обязана быть найдена разбором как блок данных (иначе запись устарела) —
 * сцена «исключения зрения» ниже.
 */
const NOT_VISION: Record<string, string> = {
  callGeminiPDF: 'PDF паспорта маршрута и программы тура: тип вложения в запросе задан самой функцией — application/pdf',
  callGeminiTranscribe: 'голосовое сообщение на расшифровку: зовёт только ветка вложений MAX рода audio',
};

/** Функции провайдеров, которые сами собирают блок данных, — по разбору. */
function blockSenders(src: string): Set<string> {
  const file = ts.createSourceFile('lib/ai/providers.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const { consts, objs } = fileConsts(file);
  const out = new Set<string>();
  for (const st of file.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && st.body && holdsImageBlock(st.body, consts, objs)) out.add(st.name.text);
  }
  return out;
}

/**
 * Имена, через которые модуль провайдеров отдаёт зрение: сами вызовы, любая
 * его функция, которая сама собирает блок снимка, и любая выгружаемая
 * функция, которая их зовёт, — прямо или через помощницу. Обёртка под
 * другим именем и новая функция со своим блоком снимка иначе выводили бы
 * вызывающих из переписи (ревью безопасности #4058).
 */
function visionExports(src: string, notVision: Readonly<Record<string, string>> = NOT_VISION): Set<string> {
  const file = ts.createSourceFile('lib/ai/providers.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const { consts, objs } = fileConsts(file);
  const bodies = new Map<string, ts.Node>();
  /** Локальное имя — под какими именами модуль его выгружает. */
  const exported = new Map<string, string[]>();
  const exportAs = (local: string, outer: string): void => { exported.set(local, [...(exported.get(local) ?? []), outer]); };
  for (const st of file.statements) {
    const isExported = ts.canHaveModifiers(st) && (ts.getModifiers(st) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isFunctionDeclaration(st) && st.name && st.body) {
      bodies.set(st.name.text, st.body);
      if (isExported) exportAs(st.name.text, st.name.text);
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) {
          bodies.set(d.name.text, d.initializer);
          if (isExported) exportAs(d.name.text, d.name.text);
        }
      }
    } else if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) exportAs((el.propertyName ?? el.name).text, el.name.text);
    }
  }
  const calls = (body: ts.Node, names: Set<string>): boolean => {
    let hit = false;
    const visit = (n: ts.Node): void => {
      if (hit) return;
      if (ts.isIdentifier(n) && names.has(n.text)) { hit = true; return; }
      ts.forEachChild(n, visit);
    };
    visit(body);
    return hit;
  };
  const vision = new Set(['callVision', 'callVisionDetailed']);
  for (const [name, body] of bodies) if (!ownKey(notVision, name) && holdsImageBlock(body, consts, objs)) vision.add(name);
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, body] of bodies) {
      if (!vision.has(name) && calls(body, vision)) { vision.add(name); grew = true; }
    }
  }
  return new Set([...vision].flatMap((n) => exported.get(n) ?? []));
}


/** Берёт ли файл вызов зрения из lib/ai/providers. */
const takesVisionSource = (src: string, file = 'app/x/route.ts'): boolean =>
  takesFromModule(file, src, 'lib/ai/providers', VISION_NAMES);

/** Путь модуля файла: без расширения и без `/index`. */
const moduleOf = (file: string): string => file.replace(SOURCE_EXT, '').replace(/\/index$/, '');

/**
 * Цели переписи: модуль и всякий модуль, который заново выгружает его имена
 * (`export { callVision } from './providers'`, `export *`, `export * as ns`),
 * — по цепочке, с именами, под которыми он их отдаёт. Дверь, которая берёт
 * зрение у посредника, иначе выпадала бы из переписи (ревью безопасности #4058).
 */
function reexportTargets(
  files: readonly string[], source: (f: string) => string, root: string, rootNames: ReadonlySet<string>,
): Map<string, Set<string>> {
  const targets = new Map<string, Set<string>>([[root, new Set(rootNames)]]);
  for (let grew = true; grew;) {
    grew = false;
    for (const f of files) {
      const src = source(f);
      if (![...targets.keys()].some((t) => src.includes(t.slice(t.lastIndexOf('/') + 1)))) continue;
      for (const r of moduleRefs(src, f)) {
        const from = r.reexport ? targets.get(resolveSpecifier(f, r.spec) ?? '') : undefined;
        if (!r.reexport || !from) continue;
        const given = r.reexport === 'all' ? [...from]
          : Array.isArray(r.reexport) ? r.reexport.filter(([inner]) => from.has(inner)).map(([, outer]) => outer)
          : [(r.reexport as { namespace: string }).namespace];
        const mine = targets.get(moduleOf(f)) ?? new Set<string>();
        for (const n of given) if (!mine.has(n)) { mine.add(n); grew = true; }
        if (mine.size > 0) targets.set(moduleOf(f), mine);
      }
    }
  }
  return targets;
}

/** Берёт ли файл зрение у модуля провайдеров или у любого его посредника. */
function takesVisionFrom(file: string, src: string, targets: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  return [...targets].some(([t, names]) => t !== moduleOf(file) && takesFromModule(file, src, t, names));
}

const takesVision = (file: string): boolean => takesVisionSource(read(file), file);

/** Тип блока, который у провайдеров означает снимок всегда: OpenAI Chat и Responses. */
const IMAGE_ONLY_TYPES = new Set(['image_url', 'input_image']);
/** Ключи, под которыми снимок лежит рядом с `type: 'image'`: Anthropic (`source`), AI SDK (`image`). */
const IMAGE_PAYLOAD_KEYS = new Set(['source', 'image', 'image_url']);
/**
 * Ключи блока данных: Gemini (`inline_data`, `fileData` — в обоих написаниях)
 * и блок файла OpenAI и OpenRouter (`file_data`). Снимок в блоке файла лежит
 * так же, как PDF: что внутри, по тексту не узнать.
 */
const INLINE_DATA_KEYS = new Set(['inline_data', 'inlineData', 'file_data', 'fileData']);
/**
 * Без этих букв в тексте блока снимка нет ни в одной записи: каждая из них
 * называет `image` или блок данных. Разбирается только такой файл — разбор
 * всех файлов репозитория не укладывался в срок теста.
 */
const MAY_HOLD_IMAGE = /image|inline_?[dD]ata|file_?[dD]ata/;
/** Тот же блок, написанный строкой JSON. */
const IMAGE_JSON = /"type"\s*:\s*"(?:image|image_url|input_image)"|"(?:inline|file)_?[dD]ata"\s*:/;

/** Строковые постоянные файла: `const T = 'image'` — имя и значение. */
type Consts = ReadonlyMap<string, string>;

/** Строковое значение выражения — сквозь скобки, `as const`, `satisfies` и постоянную файла; не строка — null. */
function stringValue(e: ts.Expression, consts: Consts): string | null {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return x.text;
  return ts.isIdentifier(x) ? consts.get(x.text) ?? null : null;
}

/** Имя свойства объекта: `type`, `'type'`, `"type"`, `['type']`, `[TYPE]` с постоянной; иное вычисляемое имя — null. */
function propertyName(p: ts.ObjectLiteralElementLike, consts: Consts): string | null {
  if (ts.isShorthandPropertyAssignment(p)) return p.name.text;
  if (!ts.isPropertyAssignment(p) && !ts.isMethodDeclaration(p)) return null;
  const name = p.name;
  if (ts.isComputedPropertyName(name)) return stringValue(name.expression, consts);
  return ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) ? name.text : null;
}

/** Постоянные файла (`const T = 'image'`, `const meta = { … }`), где бы они ни стояли. */
function fileConsts(file: ts.SourceFile): { consts: Consts; objs: Objects } {
  const consts = new Map<string, string>();
  const objs = new Map<string, ts.ObjectLiteralExpression>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.Const)) {
      for (const d of node.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        let init: ts.Expression = d.initializer;
        while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
        if (ts.isObjectLiteralExpression(init)) { objs.set(d.name.text, init); continue; }
        const value = stringValue(d.initializer, consts);
        if (value !== null) consts.set(d.name.text, value);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { consts, objs };
}

/** Объекты-постоянные файла: `const meta = { type: 'image' }` — имя и литерал. */
type Objects = ReadonlyMap<string, ts.ObjectLiteralExpression>;

/**
 * Поля объекта вместе с полями, пришедшими расширением постоянной того же
 * файла (`{ ...meta, source }` при `const meta = { type: 'image' }`) — ревью
 * безопасности #4058. Расширение не постоянной остаётся как есть.
 */
function ownAndSpreadProps(o: ts.ObjectLiteralExpression, objs: Objects, depth = 0): ts.ObjectLiteralElementLike[] {
  return o.properties.flatMap((p) => {
    if (ts.isSpreadAssignment(p) && ts.isIdentifier(p.expression) && depth < 5) {
      const source = objs.get(p.expression.text);
      if (source) return ownAndSpreadProps(source, objs, depth + 1);
    }
    return [p];
  });
}

/** Объект — блок снимка в сообщении модели (Anthropic, OpenAI, AI SDK, Gemini)? */
function isImageBlock(o: ts.ObjectLiteralExpression, consts: Consts, objs: Objects = new Map()): boolean {
  const props = ownAndSpreadProps(o, objs);
  const names = props.map((p) => propertyName(p, consts));
  if (names.some((n) => n !== null && INLINE_DATA_KEYS.has(n))) return true;
  // Поле объекта — последнее из одноимённых: `{ ...base, type: 'image_url' }` берёт свой тип,
  // а не тип расширения (ревью Bugbot #4058).
  const typed = [...props].reverse().find((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && propertyName(p, consts) === 'type');
  // Сокращённая запись `{ type, source }` берёт значение постоянной `type` (ревью безопасности #4058).
  const kind = !typed ? null
    : ts.isShorthandPropertyAssignment(typed) ? consts.get(typed.name.text) ?? null
    : ts.isPropertyAssignment(typed) ? stringValue(typed.initializer, consts) : null;
  if (kind === null) return false;
  if (IMAGE_ONLY_TYPES.has(kind)) return true;
  if (kind !== 'image') return false;
  // Снимок рядом под своим ключом — или пришёл расширением: что в нём, по тексту не узнать.
  return names.some((n) => n !== null && IMAGE_PAYLOAD_KEYS.has(n)) || props.some(ts.isSpreadAssignment);
}

/** Род файла для разбора: разметка — как разметка, JS — как JS, модуль TS — как модуль. */
function scriptKind(fileName: string): ts.ScriptKind {
  if (/\.tsx$/.test(fileName)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(fileName)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS; // .ts, .mts, .cts
}

/**
 * Собирает ли исходник сообщение модели со снимком. Судит разбор исходника:
 * объект с блоком снимка в любом порядке полей и записи, либо тот же блок
 * строкой JSON. Комментарий — не отправка. Вложение мессенджера
 * (`{ type: 'image', payload }`) и колонка базы `image_url` — не блок модели.
 */
function sendsImageSource(src: string, fileName = 'x.ts'): boolean {
  if (!MAY_HOLD_IMAGE.test(src)) return false;
  const file = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, false, scriptKind(fileName));
  const { consts, objs } = fileConsts(file);
  return holdsImageBlock(file, consts, objs);
}

/** Есть ли под узлом блок снимка — объектом или строкой JSON. */
function holdsImageBlock(root: ts.Node, consts: Consts, objs: Objects): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isObjectLiteralExpression(node) && isImageBlock(node, consts, objs)) { found = true; return; }
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
      || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && IMAGE_JSON.test(node.text)) { found = true; return; }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

// Считаются после правил блока снимка: они нужны разбору модуля провайдеров.
const VISION_NAMES = visionExports(read('lib/ai/providers.ts'));
const KUZMICH_PHOTO_NAMES = new Set(['describeKuzmichPhoto']);

/** Берёт ли файл общее правило фото Кузьмича. */
const takesKuzmichPhotoSource = (src: string, file = 'app/x/route.ts'): boolean =>
  takesFromModule(file, src, 'lib/kuzmich/photo-vision', KUZMICH_PHOTO_NAMES);

/** Все формы взятия имени из модуля — одним списком на оба модуля. */
function takingForms(name: string, spec: string): string[] {
  return [
    `import { ${name} } from '${spec}';`,
    `import {\n  other,\n  ${name},\n} from '${spec}';`,
    `import { other, ${name} as renamed } from "${spec}";`,
    `const { ${name} } = await import('${spec}');`,
    `const { other, ${name}: renamed } = await import('${spec}');`,
    `import * as mod from '${spec}';`,
    `const mod = require('${spec}');`,
    `const mod = await import('${spec}');`,
    `import('${spec}').then((mod) => mod.${name}());`,
    `export { ${name} } from '${spec}';`,
    `export * from '${spec}';`,
    `export * as mod from '${spec}';`,
  ];
}

describe('как перепись читает исходник', () => {
  it('вызов зрения: каждая форма импорта из провайдеров', () => {
    for (const name of ['callVision', 'callVisionDetailed']) {
      for (const src of takingForms(name, '@/lib/ai/providers')) expect(takesVisionSource(src), src).toBe(true);
    }
  });

  it('правило фото Кузьмича: те же формы — ни одна не проходит мимо', () => {
    for (const src of takingForms('describeKuzmichPhoto', '@/lib/kuzmich/photo-vision')) {
      expect(takesKuzmichPhotoSource(src), src).toBe(true);
    }
  });

  it('формы, которые регулярка не видела: пробел перед скобкой, шаблон, комментарий, ключ в кавычках, путь от корня, .mts, import = require', () => {
    for (const src of [
      "const m = await import(`@/lib/ai/providers`);",
      "const { callVision } = await import ('@/lib/ai/providers');",
      "const p = require ('@/lib/ai/providers');",
      "import { callVision } from /* почему */ '@/lib/ai/providers';",
      "const { 'callVision': cv } = await import('@/lib/ai/providers');",
      "const { ...all } = await import('@/lib/ai/providers');",
      "import { callVision } from 'lib/ai/providers';",
      "import { callVision } from '../ai/providers.mts';",
      "import providers = require('@/lib/ai/providers');",
      "export { callVision as eyes } from '@/lib/ai/providers';",
    ]) expect(takesVisionSource(src, 'lib/kuzmich/x.ts'), src).toBe(true);
    // Путь от корня — только к каталогу репозитория; пакет с тем же хвостом — не файл проекта.
    expect(takesVisionSource("import { callVision } from 'some-pkg/lib/ai/providers';")).toBe(false);
    expect(resolveSpecifier('app/x.ts', 'lib/ai/providers.ts')).toBe('lib/ai/providers');
    expect(resolveSpecifier('app/x.ts', 'react')).toBe(null);
    // Точечные сегменты сводятся в любой записи.
    expect(resolveSpecifier('app/x.ts', '@/lib/ai/providers/../providers')).toBe('lib/ai/providers');
    expect(resolveSpecifier('app/x.ts', 'lib/ai/./providers')).toBe('lib/ai/providers');
    expect(takesVisionSource("import { callVision } from '@/lib/ai/providers/../providers';")).toBe(true);
  });

  it('исключения зрения: каждая запись — функция провайдеров с блоком данных, у каждой причина', () => {
    const senders = blockSenders(read('lib/ai/providers.ts'));
    for (const [name, why] of Object.entries(NOT_VISION)) {
      expect(senders.has(name), `устаревшая запись: ${name} блока данных не собирает`).toBe(true);
      expect(VISION_NAMES.has(name), name).toBe(false);
      expect(why.length, name).toBeGreaterThan(20);
    }
  });

  it('новая функция провайдеров со своим блоком снимка — зрение, даже если callVision не зовёт', () => {
    const names = visionExports([
      'export async function callVisionDetailed() { return fetchVision(); }',
      "export async function callYandexVision(b64) { return post({ parts: [{ inline_data: { mime_type: 'image/jpeg', data: b64 } }] }); }",
      "export async function callGeminiPDF(b64) { return post({ parts: [{ inline_data: { mime_type: 'application/pdf', data: b64 } }] }); }",
    ].join('\n'));
    expect(names.has('callYandexVision')).toBe(true);
    // Записанное исключение — не зрение.
    expect(names.has('callGeminiPDF')).toBe(false);
  });

  it('дверь за посредником: модуль, заново выгружающий зрение, — тоже цель переписи, по цепочке и под своими именами', () => {
    const virtual: Record<string, string> = {
      // Посредник посредника стоит первым: цепочка находится не за один проход.
      'lib/ai/eyes.ts': "export * from './vision';",
      'lib/ai/vision.ts': "export { callVision } from '@/lib/ai/providers';",
      'lib/ai/look.ts': "export { callVision as look } from './providers';",
      'lib/ai/ns.ts': "export * as pv from './providers';",
      'lib/ai/other.ts': "export { callAIFast } from './providers';",
    };
    const targets = reexportTargets(Object.keys(virtual), (f) => virtual[f] ?? '', 'lib/ai/providers', new Set(['callVision']));
    expect([...(targets.get('lib/ai/vision') ?? [])]).toEqual(['callVision']);
    expect([...(targets.get('lib/ai/eyes') ?? [])]).toEqual(['callVision']);
    expect([...(targets.get('lib/ai/look') ?? [])]).toEqual(['look']);
    expect([...(targets.get('lib/ai/ns') ?? [])]).toEqual(['pv']);
    expect(targets.has('lib/ai/other')).toBe(false);
    // Дверь, берущая зрение у посредника, — вызывающий.
    expect(takesVisionFrom('app/api/photo/route.ts', "import { callVision } from '@/lib/ai/vision';", targets)).toBe(true);
    expect(takesVisionFrom('app/api/photo/route.ts', "import { look } from '@/lib/ai/look';", targets)).toBe(true);
    expect(takesVisionFrom('app/api/photo/route.ts', "import { pv } from '@/lib/ai/ns';", targets)).toBe(true);
    expect(takesVisionFrom('app/api/photo/route.ts', "import { callAIFast } from '@/lib/ai/other';", targets)).toBe(false);
  });

  it('имена зрения берутся из самого модуля провайдеров: обёртка под другим именем — тоже вызов', () => {
    expect([...VISION_NAMES]).toEqual(expect.arrayContaining(['callVision', 'callVisionDetailed']));
    const names = visionExports([
      'export async function callVisionDetailed() { return fetchVision(); }',
      'export async function callVision() { return (await callVisionDetailed()).text; }',
      'async function helper() { return callVision(); }',
      'export async function seeImage() { return helper(); }',
      'export const lookAt = async () => callVisionDetailed();',
      'export async function callAIFast() { return fetchText(); }',
      'const quiet = () => callVision();',
      'export { quiet as hushed };',
    ].join('\n'));
    // `quiet` выгружен только как `hushed`: импортируют его под этим именем.
    expect([...names].sort()).toEqual(['callVision', 'callVisionDetailed', 'hushed', 'lookAt', 'seeImage'].sort());
  });

  it('относительный путь — тот же модуль, что через @/', () => {
    expect(takesKuzmichPhotoSource("import * as pv from './photo-vision';", 'lib/kuzmich/wrapper.ts')).toBe(true);
    expect(takesKuzmichPhotoSource("import { describeKuzmichPhoto } from '../../../lib/kuzmich/photo-vision';", 'app/api/x/route.ts')).toBe(true);
    expect(takesKuzmichPhotoSource("import { describeKuzmichPhoto } from '../kuzmich/photo-vision.ts';", 'lib/telegram/photo.ts')).toBe(true);
    expect(takesVisionSource("import { callVision } from './providers';", 'lib/ai/eyes.ts')).toBe(true);
    expect(takesVisionSource("const p = await import('../ai/providers');", 'lib/kuzmich/eyes.ts')).toBe(true);
    // Тёзка в другой папке — другой модуль.
    expect(takesVisionSource("import { callVision } from './providers';", 'lib/payments/x.ts')).toBe(false);
    expect(takesKuzmichPhotoSource("import * as pv from './photo-vision';", 'lib/places/x.ts')).toBe(false);
  });

  it('не взятие: тип, другое имя, слово в комментарии, пакет с похожим именем', () => {
    for (const src of [
      "import type { VisionResult } from '@/lib/ai/providers';",
      "import type { callVision } from '@/lib/ai/providers';",
      "import { type callVision } from '@/lib/ai/providers';",
      "export type { callVision } from '@/lib/ai/providers';",
      "import { callAIFast } from '@/lib/ai/providers';",
      "import { callVisionProbe, xcallVision } from '@/lib/ai/providers';",
      "const { callAIFast } = await import('@/lib/ai/providers');",
      "// раньше здесь стоял callVision из '@/lib/ai/providers'",
      "export { callAIFast } from '@/lib/ai/providers';",
      "import { callVision } from 'providers';",
      "import { callVision } from '@/lib/ai/providers-old';",
    ]) expect(takesVisionSource(src), src).toBe(false);
    for (const src of [
      "import { parsePhotoReading } from '@/lib/kuzmich/photo-vision';",
      "import type { PhotoReading } from '@/lib/kuzmich/photo-vision';",
      "export { PHOTO_ANSWER_RULE } from '@/lib/kuzmich/photo-vision';",
      "// describeKuzmichPhoto живёт в '@/lib/kuzmich/photo-vision'",
    ]) expect(takesKuzmichPhotoSource(src), src).toBe(false);
  });

  it('снимок модели мимо callVision: блок снимка Anthropic, OpenAI и Gemini — в любой записи', () => {
    for (const src of [
      // Anthropic: длинная запись, сокращённая, обратный порядок полей, ключи в кавычках, `as const`.
      "const body = { content: [{ type: 'image', source: { type: 'base64', data } }] };",
      "const source = { type: 'base64', media_type: 'image/jpeg', data: b64 };\nconst body = { content: [{ type: 'image', source }] };",
      "const body = { content: [{ source: { type: 'base64', media_type, data }, type: 'image' }] };",
      'const body = { content: [{ "type": "image", "source": { "type": "url", url } }] };',
      "const body = { content: [{ type: 'image' as const, source }] };",
      "const body = { content: [{ type: `image`, source }] };",
      // OpenAI Chat и Responses: блок узнаётся по типу.
      "const body = { content: [{ type: 'image_url', image_url: { url } }] };",
      "const body = { input: [{ content: [{ type: 'input_image', image_url: url }] }] };",
      // AI SDK: снимок под ключом image.
      "await generateText({ messages: [{ role: 'user', content: [{ type: 'image', image: b64 }] }] });",
      // Gemini: оба написания.
      'const part = { inline_data: { mime_type, data } };',
      'const part = { inlineData: { mimeType, data } };',
      // Тот же блок строкой JSON.
      'const raw = \'{"messages":[{"content":[{"type":"image_url","image_url":{"url":"x"}}]}]}\';',
      'const raw = `{"contents":[{"parts":[{"inline_data":{"data":"${b64}"}}]}]}`;',
      // Тип из постоянной того же файла — и цепочкой постоянных.
      "const T = 'image';\nconst body = { content: [{ type: T, source }] };",
      "const IMG = 'image_url';\nconst KIND = IMG;\nconst body = { content: [{ type: KIND, image_url: { url } }] };",
      // Имя поля в квадратных скобках — строкой и постоянной.
      "const body = { content: [{ ['type']: 'image', ['source']: src }] };",
      "const TYPE = 'type';\nconst body = { content: [{ [TYPE]: 'input_image', image_url: url }] };",
      // Снимок пришёл расширением.
      "const body = { content: [{ type: 'image', ...payload }] };",
      // Тип пришёл расширением постоянной — и цепочкой постоянных.
      "const meta = { type: 'image' };\nconst body = { content: [{ ...meta, source: { type: 'base64', data } }] };",
      "const base = { type: 'image_url' as const };\nconst meta = { ...base };\nconst part = { ...meta, image_url: { url } };",
      // Свой тип после расширения постоянной с другим типом — побеждает свой.
      "const base = { type: 'text' };\nconst part = { ...base, type: 'image_url', image_url: { url } };",
      // Сокращённая запись `type` с постоянной.
      "const type = 'image';\nconst body = { content: [{ type, source: { type: 'base64', data } }] };",
      // Блок файла OpenAI и OpenRouter, Gemini fileData; строкой JSON.
      "const part = { type: 'file', file: { filename, file_data: `data:image/jpeg;base64,${b64}` } };",
      'const part = { fileData: { mimeType, fileUri } };',
      'const raw = \'{"content":[{"type":"file","file":{"file_data":"x"}}]}\';',
    ]) expect(sendsImageSource(src), src).toBe(true);
  });

  it('не блок снимка модели: колонка базы, вложение мессенджера, сравнение, комментарий, тип без снимка', () => {
    for (const src of [
      "await pool.query('SELECT image_url FROM places');",
      "const pic = attachments.find((a) => a.type === 'image');",
      "attachments.push({ type: 'image', payload: { url: photoUrl } });",
      "// раньше здесь было { type: 'image', source: { data } }",
      "const kind = { type: 'image' };",
      "const item = { kind: 'image', source: 'upload' };",
      "const row = { image_url: url, title };",
      // Постоянная с другим значением — не тип снимка; переменная `let` не постоянная.
      "const T = 'text';\nconst body = { content: [{ type: T, source }] };",
      "let T = 'image';\nT = 'text';\nconst body = { content: [{ type: T, source }] };",
      // Расширение без типа снимка.
      "const item = { type: 'text', ...rest };",
      // Расширение постоянной с типом снимка, но свой тип после него — не снимок.
      "const meta = { type: 'image' };\nconst part = { ...meta, type: 'text', text: 'привет' };",
      // Расширение постоянной без типа снимка.
      "const meta = { type: 'text' };\nconst body = { content: [{ ...meta, source }] };",
      // Сокращённая запись с постоянной другого значения.
      "const type = 'text';\nconst body = { content: [{ type, source }] };",
    ]) expect(sendsImageSource(src), src).toBe(false);
  });

  it('исходник любого рода, который собирает Next и запускает Node, — в переписи; тесты и описания типов — нет', () => {
    for (const name of ['route.ts', 'route.tsx', 'route.js', 'Card.jsx', 'probe.mjs', 'worker.cjs', 'run.mts', 'job.cts', 'eyes.spec.ts', 'route.test.ts']) {
      expect(isSourceFile(name), name).toBe(true);
    }
    for (const name of ['types.d.ts', 'page.d.mts', 'README.md', 'data.json', 'probe.py']) {
      expect(isSourceFile(name), name).toBe(false);
    }
    expect(resolveSpecifier('app/x/route.js', './helper.cjs')).toBe('app/x/helper');
    expect(resolveSpecifier('scripts/run.mts', '../lib/ai/providers.mts')).toBe('lib/ai/providers');
    expect(resolveSpecifier('instrumentation.ts', './lib/ai/providers')).toBe('lib/ai/providers');
  });

  it('перепись обходит весь репозиторий: корень, integrations, служебные каталоги; пропуск — только с причиной', () => {
    const all = sourceFiles();
    for (const f of ['instrumentation.ts', 'middleware.ts', 'start.js']) expect(all, f).toContain(f);
    for (const dir of ['app/', 'lib/', 'components/', 'scripts/', 'integrations/', 'contexts/', '.claude/']) {
      expect(all.some((f) => f.startsWith(dir)), dir).toBe(true);
    }
    for (const dir of Object.keys(SKIP_DIRS)) expect(all.some((f) => f.startsWith(`${dir}/`)), dir).toBe(false);
    expect(all.some((f) => f.includes('/node_modules/')), 'node_modules на глубине').toBe(false);
    for (const [dir, why] of Object.entries({ ...SKIP_DIRS, ...SKIP_ANYWHERE })) expect(why.length, dir).toBeGreaterThan(8);
    // Пропуск корневого каталога не прячет одноимённую папку глубже: там роуты.
    for (const f of ['app/api/admin/channels/test/route.ts', 'app/api/admin/telegram/test/route.ts']) expect(all, f).toContain(f);
    expect(all.some((f) => f.startsWith('app/api/public/')), 'app/api/public').toBe(true);
    expect(all, '.mts').toContain('scripts/run-wishlist-34.mts');
    // Тест вне каталога тестов читается как исходник: имя файла его не прячет.
    expect(all).toContain('lib/safety/geofence.test.ts');
    // Унаследованное имя — не запись списка: папка `constructor` не пропускается.
    expect(ownKey(SKIP_ANYWHERE, 'constructor')).toBe(false);
    expect(ownKey(SKIP_DIRS, 'toString')).toBe(false);
  });

  it('разбор читает файл по его роду: разметку — как разметку, модуль — как модуль', () => {
    // Блок в атрибуте разметки: разбор без tsx прочёл бы его мусором.
    expect(sendsImageSource("const el = <Send block={{ type: 'image', source }} />;", 'x.tsx')).toBe(true);
    // Обобщённая стрелка в модуле: разбор как разметки прочёл бы `<T>` тегом.
    expect(sendsImageSource("const wrap = <T>(x: T) => ({ type: 'image', source: x });", 'x.ts')).toBe(true);
    // Разметка в JS-файле: `.jsx` читается как разметка.
    expect(sendsImageSource("const el = <Send block={{ type: 'image', source }} />;", 'x.jsx')).toBe(true);
  });
});

describe('двери к платному зрению', () => {
  const files = sourceFiles();
  const targets = reexportTargets(files, read, 'lib/ai/providers', VISION_NAMES);
  const callers = files.filter((f) => takesVisionFrom(f, read(f), targets)).filter((f) => f !== 'lib/ai/providers.ts').sort();

  it('каждый вызывающий записан: дверь человека или вызывающий с причиной', () => {
    const known = new Set<string>([...PEOPLE_DOORS, ...Object.keys(OTHER_CALLERS)]);
    expect(
      callers.filter((f) => !known.has(f)),
      'новый вызывающий зрения: если снимок шлёт человек — взять место в lib/ai/vision-daily-cap и записать в PEOPLE_DOORS; иначе записать в OTHER_CALLERS с причиной',
    ).toEqual([]);
    expect([...known].filter((f) => !callers.includes(f)), 'устаревшая запись: файл больше не зовёт зрение').toEqual([]);
  });

  it('у каждой записи «не человек» названа причина', () => {
    for (const [file, why] of Object.entries(OTHER_CALLERS)) expect(why.length, file).toBeGreaterThan(20);
  });

  it('каждую дверь человека судит вызов: суд потолков подключает её модуль и общий список дверей', () => {
    const judge = 'tests/unit/ai-vision-daily-caps.test.ts';
    const judged = new Set(moduleRefs(read(judge), judge).map((r) => resolveSpecifier(judge, r.spec)));
    expect(judged.has('tests/helpers/vision-people-doors'), 'суд не читает общий список дверей').toBe(true);
    for (const file of PEOPLE_DOORS) expect(judged.has(file.replace(SOURCE_EXT, '')), file).toBe(true);
  });

  it('каналы Кузьмича зрение напрямую не зовут — только общим правилом фото с отправителем', () => {
    for (const file of KUZMICH_PHOTO_CHANNELS) {
      const src = read(file);
      expect(callers, file).not.toContain(file);
      // Третий аргумент — кто прислал: без него счёт не на кого вести.
      expect(src, file).toMatch(/describeKuzmichPhoto\([^)]*,\s*[^,)]+,\s*[^)]+\)/);
    }
  });

  it('правило фото Кузьмича зовут только записанные каналы: обёртка с другим именем мимо переписи не пройдёт', () => {
    const takers = files.filter((f) => f !== 'lib/kuzmich/photo-vision.ts' && takesKuzmichPhotoSource(read(f), f)).sort();
    expect(takers, 'новый канал с фото: записать в KUZMICH_PHOTO_CHANNELS и передать отправителя с родом').toEqual([...KUZMICH_PHOTO_CHANNELS].sort());
  });

  it('снимок модели мимо callVision шлют только записанные файлы — с причиной', () => {
    const senders = files.filter((f) => f !== 'lib/ai/providers.ts' && sendsImageSource(read(f), f)).sort();
    expect(
      senders.filter((f) => !(f in DIRECT_IMAGE_SENDERS)),
      'новый файл шлёт снимок модели сам: вести через callVision и суточный счёт, либо записать в DIRECT_IMAGE_SENDERS с причиной',
    ).toEqual([]);
    expect(Object.keys(DIRECT_IMAGE_SENDERS).filter((f) => !senders.includes(f)), 'устаревшая запись: файл больше не шлёт снимок модели').toEqual([]);
    for (const [file, why] of Object.entries(DIRECT_IMAGE_SENDERS)) expect(why.length, file).toBeGreaterThan(20);
  // Разбор трёх сотен файлов: в одиночку около секунды, в общем прогоне —
  // в несколько раз дольше пяти секунд по умолчанию.
  }, 30_000);
});
