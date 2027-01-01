// @vitest-environment node
/**
 * Ночная сверка каналов листает get_tours до последней страницы (#2362).
 *
 * С #2314 каталог для агентов отдаётся страницами по TOURS_PAGE_SIZE туров:
 * клиент MCP резал длинный ответ. Сверка же два дня снимала одну первую
 * страницу и честно сообщала расхождение, которого не было: 15 из 22 туров
 * «в llms есть, в mcp нет» при живом канале. Сторож, читающий первую страницу
 * многостраничного ответа, зеленеет ровно на каталоге до семи туров — и
 * краснеет, как только каталог вырос. Это и случилось.
 *
 * Держится связка целиком: число страниц берётся из хвоста, который пишет
 * сам paginateTourText (производитель и потребитель — один формат), страницы
 * склеиваются в один ответ, который разбор читает как есть, а не пришедшая
 * страница — третий исход «не смог», не расхождение (§4.0).
 */
import { describe, it, expect } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { mcpTourIds, mcpDiagnosis } from '@/lib/quality/channel-consistency';
import { paginateTourText, TOURS_PAGE_SIZE } from '@/lib/kuzmich/tour-filter';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
const WF = read('.github/workflows/nightly-consistency.yml');
const SCRIPT = read('scripts/check-channel-consistency.ts');

/** Каталог на 22 тура — как на проде 10.10 (#2362), четыре страницы по 7. */
const TOTAL = 22;
const CATALOG = ['РЕАЛЬНЫЕ ТУРЫ НА ПЛАТФОРМЕ (актуальные цены, называй по имени):']
  .concat(Array.from({ length: TOTAL }, (_, i) => `ID${i + 1}: "Тур ${i + 1}" — тип:trekking  от 10 000 р/чел | Оп: Оператор | Мест: 5`))
  .join('\n');
const PAGES = Math.ceil(TOTAL / TOURS_PAGE_SIZE);

/** Ответ /api/mcp на одну страницу — сырой JSON-RPC, как его кладёт curl. */
const rpc = (page: number) => JSON.stringify({
  jsonrpc: '2.0', id: page,
  result: { content: [{ type: 'text', text: paginateTourText(CATALOG, page) }] },
});

describe('workflow листает get_tours', () => {
  it('страница спрашивается аргументом page, число страниц — из хвоста первой', () => {
    expect(WF).toContain('\\"arguments\\":{\\"page\\":\\"$1\\"}');
    expect(WF).toContain("grep -oE 'Страница 1 из [0-9]+' mcp.json");
    expect(WF).toMatch(/for P in \$\(seq 2 "\$PAGES"\)/);
  });

  it('страницы 2..N дописываются в content первого ответа — для разбора это один ответ', () => {
    expect(WF).toContain(".result.content += input.result.content");
    expect(WF).toMatch(/mv mcp\.merged\.json mcp\.json/);
  });

  it('не пришедшая страница — «не смог», названный файлом, а не тихая первая страница', () => {
    expect(WF).toContain('> mcp-pages.problem');
    expect(WF).toMatch(/не получена \(HTTP \$CODE\)/);
    expect(WF).toMatch(/::error::get_tours/);
  });
});

describe('хвост страницы — тот, что ищет workflow', () => {
  it('производитель пишет «Страница 1 из N» в первую страницу и «Это последняя.» — в последнюю', () => {
    const first = paginateTourText(CATALOG, 1);
    expect(PAGES).toBeGreaterThan(1);
    expect(first).toContain(`Страница 1 из ${PAGES}, туров всего ${TOTAL}.`);
    expect(paginateTourText(CATALOG, PAGES)).toContain('Это последняя.');
  });

  it('в сыром JSON хвост виден как есть — кириллица не экранируется, grep его найдёт', () => {
    expect(rpc(1)).toContain(`Страница 1 из ${PAGES}`);
    expect(/Страница 1 из ([0-9]+)/.exec(rpc(1))?.[1]).toBe(String(PAGES));
  });
});

describe('склеенный ответ читается разбором целиком', () => {
  it('одна первая страница — семь туров из 22: ровно та ложная находка #2362', () => {
    expect(mcpTourIds(rpc(1)).size).toBe(TOURS_PAGE_SIZE);
  });

  it('content всех страниц в одном ответе — все 22 ID, и причина к нему не зовётся', () => {
    const merged = JSON.parse(rpc(1)) as { result: { content: unknown[] } };
    for (let p = 2; p <= PAGES; p++) {
      const page = JSON.parse(rpc(p)) as { result: { content: unknown[] } };
      merged.result.content.push(...page.result.content);
    }
    const body = JSON.stringify(merged);
    expect(mcpTourIds(body).size).toBe(TOTAL);
    expect(mcpDiagnosis(body)).toBeNull();
  });
});

describe('скрипт сверки: неполный канал не сравнивается', () => {
  it('читает mcp-pages.problem, называет исход «не смог» и убирает mcp из расхождений', () => {
    expect(SCRIPT).toContain("read('mcp-pages.problem')");
    expect(SCRIPT).toMatch(/не смог снять канал mcp целиком/);
    expect(SCRIPT).toMatch(/channels\.filter\(\(c\) => c\.channel !== 'mcp'\)/);
  });
});

describe('страница не ответила — спрашивается ещё раз (#5087)', () => {
  const JOB = (load(WF) as { jobs: { check: { 'timeout-minutes': number; steps: { name?: string; run?: string; 'timeout-minutes'?: number }[] } } }).jobs.check;
  const COLLECT = JOB.steps.find((st) => st.name === 'Снять три канала')!;
  const STEP = COLLECT.run!;

  it('сайт еле отвечает — срок выходит у шага, а не у задания: отмена задания тревогу не поднимает', () => {
    expect(COLLECT['timeout-minutes']).toBeLessThan(JOB['timeout-minutes'] - 2);
  });

  /** Настоящий шаг в настоящем bash; подложены только curl и sleep. `fails` — сколько раз страница 2 молчит. */
  function collect(fails: number, how: 'silent' | 'refusal' = 'silent') {
    const dir = mkdtempSync(join(tmpdir(), 'nightly-'));
    try {
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      for (let p = 1; p <= PAGES; p++) writeFileSync(join(dir, `answer-${p}`), rpc(p));
      writeFileSync(join(dir, 'refusal'), JSON.stringify({ jsonrpc: '2.0', id: 2, result: { isError: true, content: [{ type: 'text', text: 'Повторите позже.' }] } }));
      writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n');
      writeFileSync(join(bin, 'curl'), `#!/usr/bin/env bash
OUT=; PAGE=; prev=
for a in "$@"; do
  [ "$prev" = "-o" ] && OUT=$a
  [ "$prev" = "-d" ] && PAGE=$(echo "$a" | jq -r .params.arguments.page)
  prev=$a
done
[ -z "$PAGE" ] && { echo ok > "$OUT"; printf 200; exit 0; }
echo "$PAGE" >> asked
if [ "$PAGE" = 2 ] && [ "$(grep -c '^2$' asked)" -le ${fails} ]; then ${how === 'silent' ? 'printf 000; exit 28' : 'cp refusal "$OUT"; printf 200; exit 0'}; fi
cp "answer-$PAGE" "$OUT"; printf 200
`);
      for (const f of ['sleep', 'curl']) chmodSync(join(bin, f), 0o755);
      const res = spawnSync('bash', ['-e', '-c', STEP], {
        cwd: dir, encoding: 'utf-8',
        env: { NODE_ENV: 'test', PATH: `${bin}:${process.env.PATH}`, BASE: 'https://x.test', ALT_DOMAIN: 'https://y.test' },
      });
      return {
        code: res.status,
        tours: mcpTourIds(readFileSync(join(dir, 'mcp.json'), 'utf-8')).size,
        problem: existsSync(join(dir, 'mcp-pages.problem')) ? readFileSync(join(dir, 'mcp-pages.problem'), 'utf-8').trim() : null,
        asked: readFileSync(join(dir, 'asked'), 'utf-8').trim().split('\n'),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('промолчала дважды и ответила — канал снят целиком, тревоги нет', () => {
    const r = collect(2);
    expect(r).toMatchObject({ code: 0, tours: TOTAL, problem: null });
    expect(r.asked.filter((p) => p === '2')).toHaveLength(3);
  });

  it('отказ инструмента с кодом 200 — не страница: спрашиваем ещё, в каталог не клеим', () => {
    expect(collect(1, 'refusal')).toMatchObject({ tours: TOTAL, problem: null });
    expect(collect(99, 'refusal').problem).toBe(`страница 2 из ${PAGES} не получена (HTTP 200, отказ инструмента)`);
  });

  it('молчит все три раза — отказ назван, дальше не листаем', () => {
    const r = collect(99);
    expect(r.problem).toBe(`страница 2 из ${PAGES} не получена (HTTP 000)`);
    expect(r.asked).toEqual(['1', '2', '2', '2']);
  });
});
