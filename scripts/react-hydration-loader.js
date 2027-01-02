// Backport of react/react#35494 into the React bundled with Next.js 15.5.
// If a host element suspends during hydration and React replays it, the old
// code resumed from the element's first child and reported a false #418.
// Restore the hydration cursor to the same element before replaying it.
const PATTERN = /case 5:\s*resetHooksOnUnwind\((\w+)\);\s*default:\s*unwindInterruptedWork\(current,\s*\1\)/g;

const REACT_VERSION = '19.2.0-canary-0bdb9206-20250818';

function patchReactHydration(source) {
  const versions = [...source.matchAll(/exports\.version\s*=\s*["']([^"']+)["']/g)];
  if (versions.length !== 1 || versions[0][1] !== REACT_VERSION) {
    throw new Error('Cannot apply the React hydration patch: expected React DOM ' + REACT_VERSION +
      ', found ' + (versions.map((m) => m[1]).join(', ') || 'no version') + '.');
  }
  const matches = [...source.matchAll(PATTERN)];
  if (
    matches.length !== 1 ||
    source.includes('popHydrationStateOnInterruptedWork') ||
    !source.includes('function resetHydrationState()') ||
    !source.includes('function popToNextHostParent(')
  ) {
    throw new Error('Cannot apply the React hydration patch: the bundled React DOM has changed.');
  }
  const fiber = matches[0][1];
  const replacement = matches[0][0].replace(
    'resetHooksOnUnwind(' + fiber + ');',
    'resetHooksOnUnwind(' + fiber + ');\n      popHydrationStateOnInterruptedWork(' + fiber + ');'
  );
  const helper = [
    'function popHydrationStateOnInterruptedWork(fiber) {',
    '  if (fiber !== hydrationParentFiber) return;',
    '  if (!isHydrating) {',
    '    popToNextHostParent(fiber);',
    '    isHydrating = true;',
    '    return;',
    '  }',
    '  popToNextHostParent(fiber);',
    '  if (fiber.tag === 5 && fiber.stateNode != null) {',
    '    nextHydratableInstance = fiber.stateNode;',
    '  }',
    '}',
    ''
  ].join('\n');
  return source
    .replace(matches[0][0], () => replacement)
    .replace('function resetHydrationState()', () => helper + 'function resetHydrationState()');
}

function reactHydrationLoader(source) {
  const output = patchReactHydration(source);
  if (this.cacheable) this.cacheable();
  return output;
}
module.exports = reactHydrationLoader;
module.exports.patchReactHydration = patchReactHydration;
