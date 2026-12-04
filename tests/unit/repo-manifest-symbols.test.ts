/**
 * Писатель манифеста сборки (`scripts/write-repo-manifest.js`): настоящий
 * запуск `node` во временном каталоге.
 *
 * Скрипт стоит в Dockerfile строкой RUN, и его падение — упавший деплой.
 * Поэтому каждый сбой здесь проверяется на «код выхода 0»: невалидный
 * манифест скан устаревших находок просто не использует.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const SCRIPT = join(process.cwd(), 'scripts/write-repo-manifest.js');
const { SHA_ENV_NAMES } = req('../../scripts/write-version.js') as { SHA_ENV_NAMES: string[] };

const CANARIES: Record<string, string> = {
  'app/api/admin/evo/issues/route.ts': 'export async function GET() { return listIssues(); }\n',
  'lib/agents/evo/evolution-loop.ts': 'export async function runEvolutionLoop() {}\n',
  'components/Providers.tsx': 'export function Providers() { return null; }\n',
  'hooks/use-now.ts': 'export function useNow() { return Date.now(); }\n',
  'scripts/write-repo-manifest.js': 'function scriptOnlyName() {}\n',
  'migrations/151_evo_system.sql': 'CREATE TABLE IF NOT EXISTS sqlOnlyTable (id int);\n',
};

const LIB_A = [
  "import { alphaImport, betaOrig as betaLocal } from './x';",
  "import defaultThing from './y';",
  'export function declaredFn() { return pool.connect(); }',
  'const total = result.rowCount;',
  '// commentOnlyWord упомянут только здесь, без скобок и точки',
  'promise.catch(() => {}).finally(() => {});',
  "cache.get('k'); items.map(f); const ok = 1; x.id;",
  "const page = 'page.tsx';",
].join('\n');

interface Manifest {
  generated_at?: string;
  files?: string[];
  commit_sha?: string | null;
  commit_sha_reason?: string;
  walk_ok?: boolean;
  walk_errors?: number;
  symbols_v?: number;
  symbols?: Record<string, string[]>;
}

let dir: string;

function put(rel: string, text: string) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

/** Окружение без единого имени sha: иначе в CI GitHub подставит GITHUB_SHA. */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const n of [...SHA_ENV_NAMES, 'GITHUB_SHA', 'REPO_MANIFEST_SYMBOLS_MAX_BYTES']) delete env[n];
  return { ...env, ...extra };
}

function run(extra: Record<string, string> = {}): { status: number | null; manifest: Manifest } {
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env: cleanEnv(extra), encoding: 'utf-8' });
  return { status: r.status, manifest: JSON.parse(readFileSync(join(dir, 'repo-manifest.json'), 'utf-8')) as Manifest };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'repo-manifest-'));
  for (const [rel, text] of Object.entries(CANARIES)) put(rel, text);
  put('lib/a.ts', LIB_A);
  put('scripts/tool.js', 'function scriptToolName() { return 1; }\n');
  put('instrumentation.ts', 'export function registerRoot() {}\n');
  put('types.d.ts', 'declare function dtsOnlyName(): void;\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('нормальный обход', () => {
  it('files и generated_at — прежнего формата; обход цел', () => {
    const { status, manifest } = run();
    expect(status).toBe(0);
    expect(Number.isNaN(Date.parse(manifest.generated_at ?? ''))).toBe(false);
    expect(manifest.files).toEqual([...Object.keys(CANARIES), 'lib/a.ts', 'scripts/tool.js'].sort());
    expect(manifest.walk_ok).toBe(true);
    expect(manifest.walk_errors).toBe(0);
    expect(manifest.symbols_v).toBe(1);
  });

  it('без окружения и без .git — sha null с причиной', () => {
    const { manifest } = run();
    expect(manifest.commit_sha).toBeNull();
    expect(manifest.commit_sha_reason).toBe('no_git_head');
  });

  it('BUILD_COMMIT_SHA попадает в манифест', () => {
    const { manifest } = run({ BUILD_COMMIT_SHA: '0123456789abcdef0123456789abcdef01234567' });
    expect(manifest.commit_sha).toBe('0123456789abcdef0123456789abcdef01234567');
    expect(manifest.commit_sha_reason).toBe('ok');
  });

  it('имена: объявление, вызываемый член, чтение свойства, импорт', () => {
    const names = run().manifest.symbols?.['lib/a.ts'] ?? [];
    for (const n of ['declaredFn', 'connect', 'rowCount', 'alphaImport', 'betaOrig', 'betaLocal', 'defaultThing', 'total']) {
      expect(names, n).toContain(n);
    }
  });

  it('ключевые слова, общие методы, расширения, короткие и слова из комментария — нет', () => {
    const names = run().manifest.symbols?.['lib/a.ts'] ?? [];
    for (const n of ['catch', 'finally', 'get', 'map', 'tsx', 'ok', 'id', 'commentOnlyWord', 'const', 'import']) {
      expect(names, n).not.toContain(n);
    }
  });

  it('корневой файл даёт имена, но не путь; .d.ts — ничего; scripts/ — имена', () => {
    const { manifest } = run();
    expect(manifest.symbols?.['instrumentation.ts']).toContain('registerRoot');
    expect(manifest.files).not.toContain('instrumentation.ts');
    expect(manifest.symbols?.['types.d.ts']).toBeUndefined();
    expect(manifest.symbols?.['scripts/tool.js']).toContain('scriptToolName');
    // migrations — голый SQL: имён оттуда индекс не берёт.
    expect(manifest.symbols?.['migrations/151_evo_system.sql']).toBeUndefined();
  });
});

describe('сбои не роняют сборку', () => {
  it('битый файл: symbols нет целиком, files на месте', () => {
    symlinkSync(join(dir, 'нет-такого-файла.ts'), join(dir, 'lib/broken.ts'));
    const { status, manifest } = run();
    expect(status).toBe(0);
    expect(manifest.files).toContain('lib/broken.ts');
    expect(manifest).not.toHaveProperty('symbols');
    expect(manifest).not.toHaveProperty('symbols_v');
    expect(manifest.walk_ok).toBe(true);
  });

  it('порог размера: symbols нет, files, sha и walk_ok есть', () => {
    const { status, manifest } = run({ REPO_MANIFEST_SYMBOLS_MAX_BYTES: '100' });
    expect(status).toBe(0);
    expect(manifest).not.toHaveProperty('symbols');
    expect(manifest.files?.length).toBeGreaterThan(0);
    expect(manifest).toHaveProperty('commit_sha');
    expect(manifest.walk_ok).toBe(true);
  });

  it('каталог — файл (ENOTDIR): walk_ok false', () => {
    rmSync(join(dir, 'hooks'), { recursive: true });
    writeFileSync(join(dir, 'hooks'), 'не каталог');
    const { status, manifest } = run();
    expect(status).toBe(0);
    expect(manifest.walk_ok).toBe(false);
    expect(manifest.walk_errors).toBeGreaterThan(0);
  });

  it('нет каталога-канарейки (ENOENT): walk_ok false', () => {
    rmSync(join(dir, 'components'), { recursive: true });
    const { status, manifest } = run();
    expect(status).toBe(0);
    expect(manifest.walk_ok).toBe(false);
    expect(manifest.walk_errors).toBe(1);
  });
});
