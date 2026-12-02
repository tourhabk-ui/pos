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
 *    Такие файлы записаны отдельно (DIRECT_IMAGE_SENDERS), новый — краснит;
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
};

/** Кто зовёт общее правило фото Кузьмича: каналы, где снимок шлёт человек. */
const KUZMICH_PHOTO_CHANNELS = [
  'app/api/ai/chat/route.ts',
  'app/api/max/kuzmich/route.ts',
  'app/api/whatsapp/kuzmich/route.ts',
] as const;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const p = `${dir}/${name}`;
    if (name === 'node_modules' || name.startsWith('.')) return [];
    if (statSync(join(ROOT, p)).isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

/** Путь модуля, на который указывает импорт из файла; null — пакет, а не файл проекта. */
function resolveSpecifier(file: string, spec: string): string | null {
  let path: string;
  if (spec.startsWith('@/')) path = spec.slice(2);
  else if (spec.startsWith('.')) path = posix.normalize(posix.join(posix.dirname(file), spec));
  else return null;
  return path.replace(/\.(?:tsx?|jsx?|mjs)$/, '').replace(/\/index$/, '');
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

/** Собирает ли исходник сообщение модели со снимком: блок снимка в формате Anthropic, OpenAI или Gemini. */
function sendsImageSource(src: string): boolean {
  return /type:\s*['"]image_url['"]/.test(src)
    || /type:\s*['"]image['"]\s*,\s*source\s*:/.test(src)
    || /inline_data\s*:/.test(src);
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

  it('снимок модели мимо callVision: блок снимка Anthropic, OpenAI и Gemini', () => {
    expect(sendsImageSource("{ type: 'image', source: { type: 'base64', data } }")).toBe(true);
    expect(sendsImageSource("{ type: 'image_url', image_url: { url } }")).toBe(true);
    expect(sendsImageSource('{ inline_data: { mime_type, data } }')).toBe(true);
    // Колонка базы и вложение мессенджера — не сообщение модели.
    expect(sendsImageSource('SELECT image_url FROM places')).toBe(false);
    expect(sendsImageSource("attachments.find(a => a.type === 'image')")).toBe(false);
  });
});

describe('двери к платному зрению', () => {
  const files = ['app', 'lib'].flatMap(sourceFiles);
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
    const senders = files.filter((f) => f !== 'lib/ai/providers.ts' && sendsImageSource(read(f))).sort();
    expect(
      senders.filter((f) => !(f in DIRECT_IMAGE_SENDERS)),
      'новый файл шлёт снимок модели сам: вести через callVision и суточный счёт, либо записать в DIRECT_IMAGE_SENDERS с причиной',
    ).toEqual([]);
    expect(Object.keys(DIRECT_IMAGE_SENDERS).filter((f) => !senders.includes(f)), 'устаревшая запись: файл больше не шлёт снимок модели').toEqual([]);
    for (const [file, why] of Object.entries(DIRECT_IMAGE_SENDERS)) expect(why.length, file).toBeGreaterThan(20);
  });
});
