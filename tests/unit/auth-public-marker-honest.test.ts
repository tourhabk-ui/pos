// @vitest-environment node
/**
 * Пометка «AUTH: Public» в шапке роута — обещание, что дверь открыта гостю.
 * Проверяет её реестр Edge (lib/auth/public-api-routes): роута там нет —
 * аноним получает 401 раньше, чем дойдёт до кода, и пометка вводит в
 * заблуждение того, кто по ней судит о двери (проверка пишущих маршрутов
 * 02.12: так были помечены /api/ai и /api/ai/smart-search).
 *
 * Сторож держит связку: роут с пометкой открыт на Edge хотя бы одним
 * методом, который сам объявляет.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isPublicApiPath } from '@/lib/auth/public-api-routes';

const ROOT = process.cwd();
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;

function routeFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const p = `${dir}/${name}`;
    if (statSync(join(ROOT, p)).isDirectory()) return routeFiles(p);
    return name === 'route.ts' ? [p] : [];
  });
}

/** Путь запроса по файлу роута: `[id]` → пример значения. */
function requestPath(file: string): string {
  return file.replace(/^app/, '').replace(/\/route\.ts$/, '').replace(/\[\.\.\.[^\]]+\]|\[[^\]]+\]/g, 'x1');
}

function exportedMethods(src: string): string[] {
  return METHODS.filter((m) => new RegExp(`export\\s+(?:async\\s+)?function\\s+${m}\\b|export\\s+const\\s+${m}\\b`).test(src));
}

describe('пометка «AUTH: Public» в шапке роута', () => {
  const marked = routeFiles('app/api').filter((f) => /AUTH:\s*Public/.test(readFileSync(join(ROOT, f), 'utf8')));

  it('такие роуты есть — сторож не пустой', () => {
    expect(marked.length).toBeGreaterThan(5);
  });

  it('роут с пометкой Edge пускает без входа хотя бы одним его методом', () => {
    const lying = marked.filter((f) => {
      const methods = exportedMethods(readFileSync(join(ROOT, f), 'utf8'));
      return !methods.some((m) => isPublicApiPath(requestPath(f), m));
    });
    expect(lying, 'пометка обещает гостю дверь, которую Edge закрывает: поправить пометку или реестр (реестр — зона §7)').toEqual([]);
  });
});
