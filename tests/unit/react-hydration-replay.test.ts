import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { patchReactHydration } = require('../../scripts/react-hydration-loader.js') as {
  patchReactHydration: (source: string) => string;
};
const dir = join(dirname(require.resolve('next/package.json')), 'dist/compiled/react-dom/cjs');

describe('React: повторная гидрация после приостановки', () => {
  for (const file of [
    'react-dom-client.development.js',
    'react-dom-client.production.js',
    'react-dom-profiling.development.js',
    'react-dom-profiling.profiling.js',
  ]) {
    it(file + ': продолжает с того же DOM-элемента', () => {
      const source = readFileSync(join(dir, file), 'utf8');
      const patched = patchReactHydration(source);
      expect(() => patchReactHydration(patched)).toThrow(/bundled React DOM has changed/);
      const replay = patched.match(/case 5:\s*resetHooksOnUnwind\((\w+)\);\s*popHydrationStateOnInterruptedWork\(\1\);\s*default:/);
      expect(replay).not.toBeNull();

      const helperStart = patched.indexOf('function popHydrationStateOnInterruptedWork(fiber)');
      const helperEnd = patched.indexOf('function resetHydrationState()', helperStart);
      const helper = patched.slice(helperStart, helperEnd);
      const run = new Function('hydrating', 'sameParent', [
        'var parent = { tag: 5 };',
        'var child = { name: "child" };',
        'var fiber = { tag: 5, stateNode: { name: "element" } };',
        'var hydrationParentFiber = sameParent ? fiber : parent;',
        'var nextHydratableInstance = child;',
        'var isHydrating = hydrating;',
        'function popToNextHostParent() { hydrationParentFiber = parent; }',
        helper,
        'popHydrationStateOnInterruptedWork(fiber);',
        'return { nextHydratableInstance, hydrationParentFiber, isHydrating, fiber, child, parent };'
      ].join('\n'));

      const restored = run(true, true);
      expect(restored.nextHydratableInstance).toBe(restored.fiber.stateNode);
      expect(restored.hydrationParentFiber).toBe(restored.parent);
      const inserted = run(true, false);
      expect(inserted.nextHydratableInstance).toBe(inserted.child);
      const resumed = run(false, true);
      expect(resumed.isHydrating).toBe(true);
      expect(resumed.hydrationParentFiber).toBe(resumed.parent);
    });
  }

  it('останавливает сборку, если версия React другая', () => {
    const source = readFileSync(join(dir, 'react-dom-client.production.js'), 'utf8');
    expect(() => patchReactHydration('unknown bundle')).toThrow(/expected React DOM/);
    expect(() => patchReactHydration(source.replaceAll('19.2.0-canary-0bdb9206-20250818', '19.2.1'))).toThrow(/expected React DOM/);
  });

  it('останавливает сборку, если код React изменился', () => {
    const source = readFileSync(join(dir, 'react-dom-client.production.js'), 'utf8');
    expect(() => patchReactHydration(source.replaceAll('unwindInterruptedWork(current, next)', 'changedReplay(current, next)'))).toThrow(/bundled React DOM has changed/);
    expect(() => patchReactHydration(source.replaceAll('function resetHydrationState()', 'function changedHydrationState()'))).toThrow(/bundled React DOM has changed/);
  });
});
