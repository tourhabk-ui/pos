/**
 * Модели DashScope, отключаемые Alibaba (lib/ai/qwen-retired): волны
 * 10.10.2026, 19.01.2027 и 01.03.2027.
 *
 * Повод (01.10): в списке оказалось зрение Кузьмича — qwen-vl-max, по §8
 * единственное зрение, достижимое с прода. Две двери выбирают модель из
 * каталога сами (резолвер «сильнейшей» и подмена при исчерпанной квоте), и
 * каталог отдаёт обречённое до последнего дня. Сторож держит обе двери и
 * умолчания: ни одно умолчание модели не может стоять на отключаемой.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isQwenRetired } from '@/lib/ai/qwen-retired';
import { freeQuotaSiblings } from '@/lib/ai/qwen-free-quota';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('список отключаемых', () => {
  it('зрение: qwen-vl-max и qwen-vl-plus (10.10), qwen3-vl-plus (01.03) — в списке; замена qwen3.7-plus — нет', () => {
    expect(isQwenRetired('qwen-vl-max')).toBe(true);
    expect(isQwenRetired('qwen-vl-plus')).toBe(true);
    expect(isQwenRetired('qwen3-vl-plus')).toBe(true);
    expect(isQwenRetired('qwen3.7-plus')).toBe(false);
  });

  it('текст: qwen-plus, его алиас и снимки уходят (10.10 и 01.03)', () => {
    expect(isQwenRetired('qwen-plus')).toBe(true);
    expect(isQwenRetired('qwen-plus-latest')).toBe(true);
    expect(isQwenRetired('qwen-plus-2025-07-28')).toBe(true);
    expect(isQwenRetired('qwen-plus-2025-12-01')).toBe(true);
  });

  it('19.01.2027: четыре модели Qwen3.5 — в списке, соседние живые — нет', () => {
    for (const id of ['qwen3.5-plus', 'qwen3.5-plus-2026-02-15', 'qwen3.5-plus-2026-04-20', 'qwen3.5-397b-a17b']) {
      expect(isQwenRetired(id)).toBe(true);
    }
    expect(isQwenRetired('qwen3.7-plus-2026-05-26')).toBe(false);
    expect(isQwenRetired('qwen3.8-flash')).toBe(false);
  });

  it('запасная решателя до 22.12 (qwen-max-latest, отключена 13.05.2026) — в списке', () => {
    expect(isQwenRetired('qwen-max-latest')).toBe(true);
    expect(isQwenRetired('qwen-max')).toBe(true);
  });

  it('то, что резолвер выбрал бы при исчерпанной квоте, — в списке', () => {
    expect(isQwenRetired('qwen3.6-max-preview')).toBe(true);
    expect(isQwenRetired('qwen3-max')).toBe(true);
    expect(isQwenRetired('qwen3.8-max')).toBe(false);
  });

  it('регистр id не важен', () => {
    expect(isQwenRetired('moonshot-kimi-k2-instruct')).toBe(true);
    expect(isQwenRetired('QWEN-VL-MAX')).toBe(true);
  });
});

describe('подмена при исчерпанной квоте не уходит в отключаемое', () => {
  it('датированные снимки из списка выпадают, алиас -latest остаётся первым', () => {
    const catalog = ['qwen-plus', 'qwen-plus-latest', 'qwen-plus-2025-07-28', 'qwen-plus-2025-09-11', 'qwen-plus-2026-03-01'];
    expect(freeQuotaSiblings('qwen-plus', catalog)).toEqual(['qwen-plus-2026-03-01']);
  });

  it('у новой модели цикла снимок с датой — замена, отключаемое рядом не берётся', () => {
    const catalog = ['qwen3.7-plus', 'qwen3.7-plus-2026-05-26', 'qwen3.5-plus', 'qwen3.5-plus-2026-04-20'];
    expect(freeQuotaSiblings('qwen3.7-plus', catalog)).toEqual(['qwen3.7-plus-2026-05-26']);
    expect(freeQuotaSiblings('qwen3.5-plus', catalog)).toEqual([]);
  });
});

describe('резолвер «сильнейшей» не выбирает отключаемое', () => {
  const src = code(read('lib/ai/providers.ts'));
  it('каталог Qwen фильтруется списком до pickBestModel', () => {
    const at = src.indexOf('async function resolveBestModel');
    const body = src.slice(at, src.indexOf('pickBestModel(ids)', at));
    expect(body).toMatch(/provider === 'qwen' && isQwenRetired\(id\)/);
  });
});

describe('зрение Кузьмича', () => {
  const src = code(read('lib/ai/providers.ts'));
  it('одно умолчание на весь код, и оно не в списке', () => {
    const m = src.match(/const QWEN_VISION_DEFAULT = '([^']+)'/);
    expect(m).not.toBeNull();
    expect(isQwenRetired(m![1])).toBe(false);
  });
  it('QWEN_VISION_MODEL из списка не принимается молча: замена и строка в лог', () => {
    const at = src.indexOf('export function qwenVisionModel');
    const body = src.slice(at, src.indexOf('\n}\n', at));
    expect(body).toMatch(/isQwenRetired\(env\)/);
    expect(body).toMatch(/console\.error/);
    expect(body).toMatch(/return QWEN_VISION_DEFAULT/);
  });
  it('и живой путь, и проба ai-models берут его из одного места', () => {
    expect(src).toMatch(/const model = qwenVisionModel\(\);/);
    const route = code(read('app/api/cron/ai-models/route.ts'));
    expect(route).toMatch(/qwenVisionModel\(\)/);
    expect(`${src}\n${route}`).not.toMatch(/QWEN_VISION_MODEL\s*(\?\?|\|\|)\s*'/);
  });
});

describe('ни одно умолчание модели в lib/ и app/ не стоит на отключаемой', () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p, out); }
      else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
    return out;
  }

  it('env ?? / || \'модель\' — не из списка', () => {
    const bad: string[] = [];
    for (const f of [...walk(join(process.cwd(), 'lib')), ...walk(join(process.cwd(), 'app'))]) {
      if (f.endsWith('qwen-retired.ts')) continue;
      const src = code(readFileSync(f, 'utf-8'));
      for (const m of src.matchAll(/process\.env\.[A-Z_]*MODEL[A-Z_]*\s*(?:\?\?|\|\|)\s*'([^']+)'/g)) {
        if (isQwenRetired(m[1])) bad.push(`${f.replace(process.cwd() + '/', '')}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('запасная модель решателя Qwen — не из списка', () => {
    const m = code(read('lib/ai/providers.ts')).match(/const DECISION_FALLBACK[\s\S]*?qwen: '([^']+)'/);
    expect(m).not.toBeNull();
    expect(isQwenRetired(m![1])).toBe(false);
  });
});

describe('модель цикла инструментов и рассуждение (22.12)', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('без QWEN_MODEL — qwen3.7-plus, и её нет в списке', async () => {
    vi.stubEnv('QWEN_MODEL', '');
    const { qwenToolsModel, getQwenConfig } = await import('@/lib/ai/providers');
    expect(qwenToolsModel()).toBe('qwen3.7-plus');
    expect(getQwenConfig().model).toBe('qwen3.7-plus');
    expect(isQwenRetired(qwenToolsModel())).toBe(false);
  });

  it('QWEN_MODEL на отключаемой — замена умолчанием и строка в лог; живая — как есть', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { qwenToolsModel } = await import('@/lib/ai/providers');
    vi.stubEnv('QWEN_MODEL', 'qwen-plus');
    expect(qwenToolsModel()).toBe('qwen3.7-plus');
    expect(err).toHaveBeenCalled();
    vi.stubEnv('QWEN_MODEL', 'qwen3.8-max');
    expect(qwenToolsModel()).toBe('qwen3.8-max');
  });

  it('зрение по умолчанию — та же неотключаемая модель', async () => {
    vi.stubEnv('QWEN_VISION_MODEL', '');
    const { qwenVisionModel } = await import('@/lib/ai/providers');
    expect(qwenVisionModel()).toBe('qwen3.7-plus');
  });

  it('enable_thinking: false — только гибридным qwen3.x-plus и qwen3.x-max, остальным ничего', async () => {
    const { qwenThinkingOff } = await import('@/lib/ai/providers');
    expect(qwenThinkingOff('qwen3.7-plus')).toEqual({ enable_thinking: false });
    expect(qwenThinkingOff('qwen3.7-plus-2026-05-26')).toEqual({ enable_thinking: false });
    // Алиас -latest берёт подмена при исчерпанной квоте (ревью Bugbot 22.12).
    expect(qwenThinkingOff('qwen3.7-plus-latest')).toEqual({ enable_thinking: false });
    // qwen3.8-max — гибрид с рассуждением по умолчанию, запасная решателя.
    expect(qwenThinkingOff('qwen3.8-max')).toEqual({ enable_thinking: false });
    expect(qwenThinkingOff('qwen3.8-max-latest')).toEqual({ enable_thinking: false });
    // Снимки max-гибриды (страница Alibaba) и короткий снимок подмены квоты.
    expect(qwenThinkingOff('qwen3.7-max-2026-05-20')).toEqual({ enable_thinking: false });
    expect(qwenThinkingOff('qwen3.8-max-0902')).toEqual({ enable_thinking: false });
    // «Только рассуждение» по странице Alibaba — им параметр не шлём.
    expect(qwenThinkingOff('qwen3.7-max-2026-05-17')).toEqual({});
    expect(qwenThinkingOff('QWEN3.7-MAX-2026-05-17')).toEqual({});
    expect(qwenThinkingOff('qwen3.7-max-preview')).toEqual({});
    expect(qwenThinkingOff('qwen3.8-2.4t-a95b')).toEqual({});
    expect(qwenThinkingOff('qwen-plus')).toEqual({});
    expect(qwenThinkingOff('qwen3.5-27b')).toEqual({});
  });

  it('цикл инструментов Кузьмича шлёт qwen3.7-plus с enable_thinking: false', async () => {
    vi.stubEnv('DASHSCOPE_API_KEY', 'sk-test');
    vi.stubEnv('QWEN_MODEL', '');
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({ model: 'qwen3.7-plus', choices: [{ message: { content: 'Ответ' } }] }), { status: 200 });
    }));
    const { callQwenWithTools } = await import('@/lib/ai/providers');
    const r = await callQwenWithTools([{ role: 'user', content: 'Безопасно ли на Авачинский?' }], []);
    expect(r?.content).toBe('Ответ');
    expect(bodies[0]?.model).toBe('qwen3.7-plus');
    expect(bodies[0]?.enable_thinking).toBe(false);
    vi.unstubAllGlobals();
  });
});
