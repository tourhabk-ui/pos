// @vitest-environment node
/**
 * Файл карты сайта не скачался — ночная сверка говорит «не смог снять», а не
 * «карта сайта похудела: 0 адресов» (#5177: тревога при живой карте на 1077).
 * Держатся обе половины: шаг workflow в настоящем bash и сам скрипт сверки.
 */
import { describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';

const ROOT = process.cwd();
const WF = readFileSync(join(ROOT, '.github/workflows/nightly-consistency.yml'), 'utf-8');
const STEP = (load(WF) as { jobs: { check: { steps: { name?: string; run?: string }[] } } })
  .jobs.check.steps.find((s) => s.name === 'Снять три канала')!.run!;

function inDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'nightly-files-'));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Карта сайта молчит `fails` раз; `how` — обрыв с куском файла или пятисотка с телом. */
const collect = (fails: number, how: 'cut' | '500' = 'cut') => inDir((dir) => {
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n');
  writeFileSync(join(bin, 'curl'), `#!/usr/bin/env bash
OUT=; prev=
for a in "$@"; do [ "$prev" = "-o" ] && OUT=$a; prev=$a; done
if [ "$OUT" = sitemap.xml ]; then
  echo x >> asked
  if [ "$(wc -l < asked)" -le ${fails} ]; then echo '<loc>кусок' > "$OUT"; ${how === 'cut' ? "printf '200 connect=0.1'; exit 28" : "printf '500 connect=0.1'; exit 0"}; fi
fi
echo целый > "$OUT"; printf '200 connect=0.1'
`);
  for (const f of ['sleep', 'curl']) chmodSync(join(bin, f), 0o755);
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf-8').trim() : null);
  const res = spawnSync('bash', ['-e', '-c', STEP], {
    cwd: dir, encoding: 'utf-8',
    env: { NODE_ENV: 'test', PATH: `${bin}:${process.env.PATH}`, BASE: 'https://x.test', ALT_DOMAIN: 'https://y.test' },
  });
  return { code: res.status, sitemap: read('sitemap.xml'), problem: read('files.problem'), asked: read('asked')!.split('\n').length };
});

describe('шаг «Снять три канала»: файл не скачался', () => {
  it('дважды оборвалось и пришло — файл целый, отказа нет', () => {
    expect(collect(2)).toEqual({ code: 0, sitemap: 'целый', problem: null, asked: 3 });
  });
  it.each([['cut', '200'], ['500', '500']] as const)('три раза подряд (%s) — отказ назван, обрывок не оставлен', (how, http) => {
    expect(collect(99, how)).toEqual({ code: 0, sitemap: null, problem: `sitemap.xml (HTTP ${http})`, asked: 3 });
  });
});

/** Настоящий скрипт над снятыми файлами: MCP пуст страницей-отказом, сети не нужно. */
const check = (files: Record<string, string>) => inDir((dir) => {
  const all = { 'mcp-pages.problem': 'страница 1 не получена', 'alt.code': '308', ...files };
  for (const [f, body] of Object.entries(all)) writeFileSync(join(dir, f), body);
  const res = spawnSync(join(ROOT, 'node_modules/.bin/tsx'), ['--tsconfig', join(ROOT, 'tsconfig.json'), join(ROOT, 'scripts/check-channel-consistency.ts')], {
    cwd: dir, encoding: 'utf-8', env: { NODE_ENV: 'test', PATH: process.env.PATH, MIN_SITEMAP_URLS: '2' },
  });
  return { code: res.status, problems: readFileSync(join(dir, 'problems.txt'), 'utf-8') };
});
const TOURS = '<loc>https://vedarai.ru/catalog/tours/a</loc><loc>https://vedarai.ru/catalog/tours/b</loc>';

describe('сверка: «не смог снять» — не «похудела»', { timeout: 30_000 }, () => {
  it('карта не снята — сказано это, а не «0 адресов»; прогон красный', () => {
    const r = check({ 'llms-full.txt': TOURS, 'files.problem': 'sitemap.xml (HTTP 000)\n' });
    expect(r.code).toBe(1);
    expect(r.problems).toContain('не смог снять sitemap.xml (HTTP 000)');
    expect(r.problems).not.toMatch(/похудела|канал sitemap|расхо/);
  });
  it('карта снята и пуста — прежняя тревога на месте', () => {
    const r = check({ 'llms-full.txt': TOURS, 'sitemap.xml': '<urlset></urlset>' });
    expect(r.problems).toContain('карта сайта похудела: 0 адресов');
    expect(r.problems).toContain('канал sitemap не отдал ни одного тура');
  });
  it('полный llms не снят — по компактному расхождений не выдумываем', () => {
    const r = check({ 'llms.txt': TOURS.slice(0, 48), 'sitemap.xml': TOURS, 'files.problem': 'llms-full.txt (HTTP 000)\n' });
    expect(r.problems).toContain('не смог снять llms-full.txt');
    expect(r.problems).not.toMatch(/канал llms|catalog\/tours|\bb\b/);
  });
});
