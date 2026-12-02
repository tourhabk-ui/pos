/**
 * Скан безопасности 25.11, находка 1: /api/upload-design писал файл с именем
 * из запроса через path.join — запись вне public/design. Роут и его страница
 * удалены; вернуть их можно только вместе с этим тестом.
 */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();

describe('находка 1: запись файлов через /api/upload-design', () => {
  it('роута и его страницы нет', () => {
    expect(existsSync(join(ROOT, 'app/api/upload-design/route.ts'))).toBe(false);
    expect(existsSync(join(ROOT, 'public/upload.html'))).toBe(false);
  });
});

