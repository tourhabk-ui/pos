import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('память сборки Docker', () => {
  const docker = readFileSync(join(process.cwd(), 'Dockerfile'), 'utf8');
  const stages = docker.split(/^FROM /m);

  it('сборка получает 4096 МБ, рабочий контейнер эту настройку не наследует', () => {
    const builder = stages.find((s) => /^\S+ AS builder$/m.test(s.split('\n')[0]));
    const runner = stages.find((s) => /^\S+ AS runner$/m.test(s.split('\n')[0]));
    expect(builder).toBeDefined();
    expect(runner).toBeDefined();
    const limit = Number(/^ENV NODE_OPTIONS="--max-old-space-size=(\d+)"$/m.exec(builder!)?.[1]);
    expect(limit).toBeGreaterThanOrEqual(4096);
    expect(runner).not.toMatch(/max-old-space-size/);
  });
});
