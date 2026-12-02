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
 * Род отправителя (`user:`, `max:`, `wa:`, `ip:`) держит не перепись, а тип
 * VisionSender: выдуманный род не собирается.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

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

/**
 * Берёт ли исходник САМ вызов зрения из lib/ai/providers: именованным импортом
 * (в том числе многострочным) или деструктуризацией динамического import.
 * Импорт одного типа и упоминание в комментарии — не вызов. Импорт всего
 * модуля, require и переэкспорт считаются вызовом: что из них возьмут дальше,
 * по тексту не узнать.
 */
function takesVisionSource(src: string): boolean {
  const named = /import\s*\{([^}]*)\}\s*from\s*['"]@\/lib\/ai\/providers['"]/g;
  for (const m of src.matchAll(named)) {
    if (/(?:^|[\s,])callVision(?:Detailed)?(?=[\s,]|$)/.test(m[1] ?? '')) return true;
  }
  const dynamic = /\{([^}]*)\}\s*=\s*await\s+import\(\s*['"]@\/lib\/ai\/providers['"]\s*\)/g;
  for (const m of src.matchAll(dynamic)) {
    if (/\bcallVision(?:Detailed)?\b/.test(m[1] ?? '')) return true;
  }
  if (/import\s*\*\s*as\s+\w+\s*from\s*['"]@\/lib\/ai\/providers['"]/.test(src)) return true;
  if (/require\(\s*['"]@\/lib\/ai\/providers['"]\s*\)/.test(src)) return true;
  // Динамический импорт без деструктуризации: `const p = await import(...)`.
  if (/(?<!\}\s*=\s*await\s+)import\(\s*['"]@\/lib\/ai\/providers['"]\s*\)/.test(src)) return true;
  const reexport = /export\s*(\*|\{([^}]*)\})\s*from\s*['"]@\/lib\/ai\/providers['"]/g;
  for (const m of src.matchAll(reexport)) {
    if (m[1] === '*' || /\bcallVision(?:Detailed)?\b/.test(m[2] ?? '')) return true;
  }
  return false;
}

const takesVision = (file: string): boolean => takesVisionSource(read(file));

/** Собирает ли исходник сообщение модели со снимком: блок снимка в формате Anthropic, OpenAI или Gemini. */
function sendsImageSource(src: string): boolean {
  return /type:\s*['"]image_url['"]/.test(src)
    || /type:\s*['"]image['"]\s*,\s*source\s*:/.test(src)
    || /inline_data\s*:/.test(src);
}

/** Берёт ли исходник общее правило фото Кузьмича. */
function takesKuzmichPhotoSource(src: string): boolean {
  return /\{[^}]*\bdescribeKuzmichPhoto\b[^}]*\}\s*(?:from\s*['"]@\/lib\/kuzmich\/photo-vision['"]|=\s*await\s+import\(\s*['"]@\/lib\/kuzmich\/photo-vision['"]\s*\))/.test(src);
}

describe('как перепись читает исходник', () => {
  it('вызов зрения: импорт по имени, динамический, всем модулем, require и переэкспорт', () => {
    for (const src of [
      "import { callVision } from '@/lib/ai/providers';",
      "import {\n  callAIFast,\n  callVisionDetailed,\n} from '@/lib/ai/providers';",
      "const { callVision } = await import('@/lib/ai/providers');",
      "import * as providers from '@/lib/ai/providers';",
      "const providers = require('@/lib/ai/providers');",
      "const providers = await import('@/lib/ai/providers');",
      "export { callVision } from '@/lib/ai/providers';",
      "export * from '@/lib/ai/providers';",
    ]) expect(takesVisionSource(src), src).toBe(true);
  });

  it('не вызов: тип, другой вызов, слово в комментарии', () => {
    for (const src of [
      "import type { VisionResult } from '@/lib/ai/providers';",
      "import { callAIFast } from '@/lib/ai/providers';",
      "const { callAIFast } = await import('@/lib/ai/providers');",
      "// раньше здесь стоял callVision из '@/lib/ai/providers'",
      "export { callAIFast } from '@/lib/ai/providers';",
    ]) expect(takesVisionSource(src), src).toBe(false);
  });

  it('снимок модели мимо callVision: блок снимка Anthropic, OpenAI и Gemini', () => {
    expect(sendsImageSource("{ type: 'image', source: { type: 'base64', data } }")).toBe(true);
    expect(sendsImageSource("{ type: 'image_url', image_url: { url } }")).toBe(true);
    expect(sendsImageSource('{ inline_data: { mime_type, data } }')).toBe(true);
    // Колонка базы и вложение мессенджера — не сообщение модели.
    expect(sendsImageSource('SELECT image_url FROM places')).toBe(false);
    expect(sendsImageSource("attachments.find(a => a.type === 'image')")).toBe(false);
  });

  it('правило фото Кузьмича: импорт по имени и динамический', () => {
    expect(takesKuzmichPhotoSource("import { describeKuzmichPhoto } from '@/lib/kuzmich/photo-vision';")).toBe(true);
    expect(takesKuzmichPhotoSource("const { describeKuzmichPhoto } = await import('@/lib/kuzmich/photo-vision');")).toBe(true);
    expect(takesKuzmichPhotoSource("import { parsePhotoReading } from '@/lib/kuzmich/photo-vision';")).toBe(false);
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
    const takers = files.filter((f) => f !== 'lib/kuzmich/photo-vision.ts' && takesKuzmichPhotoSource(read(f))).sort();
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
