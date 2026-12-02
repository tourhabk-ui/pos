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
 *  - импорт всего модуля (`import * as`), `require` и переэкспорт — считаются
 *    вызывающими: что из них зовут, по тексту не узнать;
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

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

/** Двери, через которые снимок шлёт человек: берут место в общем суточном счёте. */
const PEOPLE_DOORS = [
  'app/api/ai/vision/route.ts',
  'lib/kuzmich/photo-vision.ts',
] as const;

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
 * Исходник проекта — в любом роде, который собирает Next и запускает Node:
 * `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs` (tsconfig: allowJs). Первая
 * редакция читала только `.ts` и `.tsx`, и `route.js` с вызовом зрения
 * проходил мимо переписи (ревью безопасности #4058). Тесты и описания типов —
 * не исходник.
 */
function isSourceFile(name: string): boolean {
  return /\.(?:tsx?|jsx?|mjs|cjs)$/.test(name) && !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(name) && !/\.d\.ts$/.test(name);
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

/** Исходники под каталогом `dir` ('' — корень репозитория), пути от корня. */
function sourceFiles(dir = ''): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const p = dir ? `${dir}/${name}` : name;
    if (statSync(join(ROOT, p)).isDirectory()) return p in SKIP_DIRS || name in SKIP_ANYWHERE ? [] : sourceFiles(p);
    return isSourceFile(name) ? [p] : [];
  });
}

/** Путь модуля, на который указывает импорт из файла; null — пакет, а не файл проекта. */
function resolveSpecifier(file: string, spec: string): string | null {
  let path: string;
  if (spec.startsWith('@/')) path = spec.slice(2);
  else if (spec.startsWith('.')) path = posix.normalize(posix.join(posix.dirname(file), spec));
  else return null;
  return path.replace(/\.(?:tsx?|jsx?|mjs|cjs)$/, '').replace(/\/index$/, '');
}

const SPEC = `['"]([^'"]+)['"]`;
/** Формы, где имена названы списком: импорт по имени, деструктуризация динамического импорта, переэкспорт по имени. */
const NAMED_FORMS = [
  new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*${SPEC}`, 'g'),
  new RegExp(`\\{([^}]*)\\}\\s*=\\s*await\\s+import\\(\\s*${SPEC}\\s*\\)`, 'g'),
  new RegExp(`export\\s*\\{([^}]*)\\}\\s*from\\s*${SPEC}`, 'g'),
];
/** Формы, где модуль берётся целиком: что из него позовут дальше, по тексту не узнать. */
const WHOLE_FORMS = [
  new RegExp(`import\\s*\\*\\s*as\\s+\\w+\\s*from\\s*${SPEC}`, 'g'),
  new RegExp(`require\\(\\s*${SPEC}\\s*\\)`, 'g'),
  // Динамический импорт без деструктуризации: `const p = await import(...)`, `import(...).then(...)`.
  new RegExp(`(?<!\\}\\s*=\\s*await\\s+)import\\(\\s*${SPEC}\\s*\\)`, 'g'),
  new RegExp(`export\\s*\\*(?:\\s*as\\s+\\w+)?\\s*from\\s*${SPEC}`, 'g'),
];

/**
 * Берёт ли файл названные имена из модуля — в любой форме импорта.
 * Импорт одного типа и упоминание в комментарии — не взятие. Модуль целиком
 * (пространством имён, require, динамическим импортом, переэкспортом звёздочкой)
 * считается взятием: что из него возьмут дальше, по тексту не узнать.
 * `target` — путь модуля от корня без расширения: 'lib/ai/providers'.
 */
function takesFromModule(file: string, src: string, target: string, names: RegExp): boolean {
  for (const form of NAMED_FORMS) {
    for (const m of src.matchAll(form)) {
      if (resolveSpecifier(file, m[2] ?? '') === target && names.test(m[1] ?? '')) return true;
    }
  }
  for (const form of WHOLE_FORMS) {
    for (const m of src.matchAll(form)) {
      if (resolveSpecifier(file, m[1] ?? '') === target) return true;
    }
  }
  return false;
}

// После имени — пробел, запятая, конец списка или двоеточие переименования (`{ callVision: eyes }`).
const VISION_CALLS = /(?:^|[\s,])callVision(?:Detailed)?(?=[\s,:]|$)/;
const KUZMICH_PHOTO_CALL = /(?:^|[\s,])describeKuzmichPhoto(?=[\s,:]|$)/;

/** Берёт ли файл сам вызов зрения из lib/ai/providers. */
const takesVisionSource = (src: string, file = 'app/x/route.ts'): boolean =>
  takesFromModule(file, src, 'lib/ai/providers', VISION_CALLS);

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

/** Строковые постоянные файла (`const T = 'image'`), где бы они ни стояли. */
function fileConsts(file: ts.SourceFile): Consts {
  const out = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.Const)) {
      for (const d of node.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        const value = stringValue(d.initializer, out);
        if (value !== null) out.set(d.name.text, value);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/** Объект — блок снимка в сообщении модели (Anthropic, OpenAI, AI SDK, Gemini)? */
function isImageBlock(o: ts.ObjectLiteralExpression, consts: Consts): boolean {
  const names = o.properties.map((p) => propertyName(p, consts));
  if (names.some((n) => n !== null && INLINE_DATA_KEYS.has(n))) return true;
  const typed = o.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && propertyName(p, consts) === 'type');
  const kind = typed ? stringValue(typed.initializer, consts) : null;
  if (kind === null) return false;
  if (IMAGE_ONLY_TYPES.has(kind)) return true;
  if (kind !== 'image') return false;
  // Снимок рядом под своим ключом — или пришёл расширением: что в нём, по тексту не узнать.
  return names.some((n) => n !== null && IMAGE_PAYLOAD_KEYS.has(n)) || o.properties.some(ts.isSpreadAssignment);
}

/** Род файла для разбора: разметка — как разметка, JS — как JS, модуль TS — как модуль. */
function scriptKind(fileName: string): ts.ScriptKind {
  if (/\.tsx$/.test(fileName)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(fileName)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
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
  const consts = fileConsts(file);
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isObjectLiteralExpression(node) && isImageBlock(node, consts)) { found = true; return; }
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
      || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && IMAGE_JSON.test(node.text)) { found = true; return; }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Берёт ли файл общее правило фото Кузьмича. */
const takesKuzmichPhotoSource = (src: string, file = 'app/x/route.ts'): boolean =>
  takesFromModule(file, src, 'lib/kuzmich/photo-vision', KUZMICH_PHOTO_CALL);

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
    ]) expect(sendsImageSource(src), src).toBe(false);
  });

  it('исходник любого рода, который собирает Next и запускает Node, — в переписи; тесты и описания типов — нет', () => {
    for (const name of ['route.ts', 'route.tsx', 'route.js', 'Card.jsx', 'probe.mjs', 'worker.cjs']) {
      expect(isSourceFile(name), name).toBe(true);
    }
    for (const name of ['route.test.ts', 'Card.test.tsx', 'x.spec.js', 'x.spec.mjs', 'types.d.ts', 'README.md', 'data.json', 'probe.py']) {
      expect(isSourceFile(name), name).toBe(false);
    }
    expect(resolveSpecifier('app/x/route.js', './helper.cjs')).toBe('app/x/helper');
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
  const callers = files.filter(takesVision).filter((f) => f !== 'lib/ai/providers.ts').sort();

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

  it('двери человека берут место в общем суточном счёте', () => {
    for (const file of PEOPLE_DOORS) {
      const src = read(file);
      expect(src, file).toMatch(/from '@\/lib\/ai\/vision-daily-cap'/);
      expect(src, file).toMatch(/takeVisionSlot\(/);
    }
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
