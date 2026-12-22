/**
 * Сторож: бесплатная квота Qwen кончается по моделям, и живой путь обходит
 * исчерпанную модель сам (решение владельца 25.09 «работаем на бесплатной»).
 *
 * Повод. Проба с раннера того дня (qwen-key-probe, прогон 2): из 27 моделей
 * отвечали 23, а 403 `AllocationQuota.FreeTierOnly` давали ровно две — те, что
 * звал наш код: `qwen-plus` (цикл инструментов Кузьмича) и `qwen3.8-max`
 * (сильнейшая по каталогу). Соседи `qwen-plus-latest`, `qwen3.8-max-0902` —
 * с отдельной квотой — отвечали за доли секунды. Код стучался в стену на
 * каждом сообщении, а health будил «Qwen не отвечает».
 *
 * Сторож держит поведение, а не текст: шлюз подменён, и проверяется, куда
 * реально ушли запросы.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));

import {
  isFreeQuotaExhausted, markFreeQuotaExhausted, isMarkedExhausted, exhaustedModels,
  freeQuotaSiblings, firstUnexhausted, resetFreeQuotaMarks, FREE_QUOTA_MARK_TTL_MS,
} from '@/lib/ai/qwen-free-quota';

const FREE_TIER_BODY = JSON.stringify({ error: {
  message: 'The free quota has been exhausted. To continue accessing the model on a paid basis, please complete your payment information (or disable the "use free tier only" mode in the management console if already completed).',
  code: 'AllocationQuota.FreeTierOnly',
} });

describe('что считается исчерпанной бесплатной квотой', () => {
  it('403 с кодом FreeTierOnly — да', () => {
    expect(isFreeQuotaExhausted(403, FREE_TIER_BODY)).toBe(true);
  });

  it('прочие отказы — нет: их нельзя прятать под «квоту»', () => {
    expect(isFreeQuotaExhausted(401, FREE_TIER_BODY)).toBe(false);
    expect(isFreeQuotaExhausted(403, '{"error":{"code":"AccessDenied"}}')).toBe(false);
    expect(isFreeQuotaExhausted(null, FREE_TIER_BODY)).toBe(false);
  });
});

describe('кто замещает модель', () => {
  const CATALOG = [
    // 22.12: модель цикла — qwen3.7-plus; семейство qwen-plus целиком уходит
    // 01.03.2027 (lib/ai/qwen-retired), поэтому образец — новая модель.
    'qwen3.7-plus', 'qwen3.7-plus-latest', 'qwen3.5-plus', 'qwen3.5-plus-latest',
    'qwen3.5-plus-2026-02-15', 'qwen3.5-plus-2026-04-20',
    'qwen3.7-plus-character', 'qwen3.7-plus-character-ja', 'qwen3.7-max', 'qwen3.8-max', 'qwen3.8-max-0902',
    'qwen3x8-max-latest',
  ];

  it('алиас -latest первым, затем снимки от свежих к старым', () => {
    const catalog = [...CATALOG, 'qwen3.7-plus-2026-05-26', 'qwen3.7-plus-2026-08-01'];
    expect(freeQuotaSiblings('qwen3.7-plus', catalog)).toEqual([
      'qwen3.7-plus-latest', 'qwen3.7-plus-2026-08-01', 'qwen3.7-plus-2026-05-26',
    ]);
  });

  it('снимки, которые Alibaba отключает, заменой не становятся', () => {
    // qwen3.5-plus-2026-02-15 и -2026-04-20 уходят 19.01.2027 (письмо Alibaba 21.12).
    expect(freeQuotaSiblings('qwen3.5-plus', CATALOG)).toEqual(['qwen3.5-plus-latest']);
    // А семейство qwen-plus уходит целиком: замены у него нет.
    expect(freeQuotaSiblings('qwen-plus', ['qwen-plus', 'qwen-plus-latest', 'qwen-plus-2025-12-01'])).toEqual([]);
  });

  it('только та же модель: не ролевая, не другой тир', () => {
    const s = freeQuotaSiblings('qwen3.7-plus', CATALOG);
    expect(s).not.toContain('qwen3.7-plus-character');
    expect(s).not.toContain('qwen3.7-max');
  });

  it('короткий снимок вида -0902 — тоже снимок; точка в имени не шаблон', () => {
    expect(freeQuotaSiblings('qwen3.8-max', CATALOG)).toEqual(['qwen3.8-max-0902']);
  });
});

describe('отметка живёт сутки', () => {
  beforeEach(() => resetFreeQuotaMarks());

  it('помеченная пропускается, по истечении — снова пробуется', () => {
    const t0 = 1_000_000;
    markFreeQuotaExhausted('qwen-plus', t0);
    expect(isMarkedExhausted('qwen-plus', t0 + 1)).toBe(true);
    expect(firstUnexhausted(['qwen-plus', 'qwen-plus-latest'], t0 + 1)).toBe('qwen-plus-latest');
    expect(exhaustedModels(t0 + 1)).toEqual(['qwen-plus']);
    expect(isMarkedExhausted('qwen-plus', t0 + FREE_QUOTA_MARK_TTL_MS)).toBe(false);
    expect(exhaustedModels(t0 + FREE_QUOTA_MARK_TTL_MS)).toEqual([]);
  });

  it('квота кончилась у всех — null, а не последняя попавшаяся', () => {
    markFreeQuotaExhausted('a');
    markFreeQuotaExhausted('b');
    expect(firstUnexhausted(['a', 'b'])).toBeNull();
  });
});

/** Подменённый шлюз DashScope: у каких моделей квоты нет, что в каталоге. */
function gateway(exhausted: string[], catalog: string[]) {
  const asked: string[] = [];
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/models')) {
      return new Response(JSON.stringify({ data: catalog.map((id) => ({ id })) }), { status: 200 });
    }
    const model = (JSON.parse(String(init?.body)) as { model: string }).model;
    asked.push(model);
    if (exhausted.includes(model)) return new Response(FREE_TIER_BODY, { status: 403 });
    return new Response(JSON.stringify({
      model,
      choices: [{ message: { content: `ответ ${model}` } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }), { status: 200 });
  });
  return { fetchMock, asked };
}

describe('живой путь обходит исчерпанную модель', () => {
  beforeEach(() => {
    resetFreeQuotaMarks();
    vi.resetModules();
    vi.stubEnv('DASHSCOPE_API_KEY', 'sk-test');
    vi.stubEnv('QWEN_MODEL', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('цикл инструментов: qwen3.7-plus без квоты → тот же вызов идёт на qwen3.7-plus-2026-05-26', async () => {
    const { fetchMock, asked } = gateway(['qwen3.7-plus'], ['qwen3.7-plus', 'qwen3.7-plus-2026-05-26', 'qwen3.8-max']);
    vi.stubGlobal('fetch', fetchMock);
    const { callQwenWithTools } = await import('@/lib/ai/providers');
    const qfq = await import('@/lib/ai/qwen-free-quota');
    qfq.resetFreeQuotaMarks();

    const first = await callQwenWithTools([{ role: 'user', content: 'где медведи?' }], []);
    expect(first?.content).toBe('ответ qwen3.7-plus-2026-05-26');
    expect(asked).toEqual(['qwen3.7-plus', 'qwen3.7-plus-2026-05-26']);

    // Второе сообщение человека — сразу в живую модель, без стука в стену.
    const second = await callQwenWithTools([{ role: 'user', content: 'а погода?' }], []);
    expect(second?.content).toBe('ответ qwen3.7-plus-2026-05-26');
    expect(asked).toEqual(['qwen3.7-plus', 'qwen3.7-plus-2026-05-26', 'qwen3.7-plus-2026-05-26']);
  });

  it('цикл инструментов: квота кончилась у всех замен — null, ступень уступает следующей', async () => {
    const { fetchMock } = gateway(['qwen3.7-plus', 'qwen3.7-plus-2026-05-26'], ['qwen3.7-plus', 'qwen3.7-plus-2026-05-26']);
    vi.stubGlobal('fetch', fetchMock);
    const { callQwenWithTools } = await import('@/lib/ai/providers');
    const qfq = await import('@/lib/ai/qwen-free-quota');
    qfq.resetFreeQuotaMarks();

    expect(await callQwenWithTools([{ role: 'user', content: 'ping' }], [])).toBeNull();
    expect(qfq.exhaustedModels()).toEqual(['qwen3.7-plus', 'qwen3.7-plus-2026-05-26']);
  });

  it('callQwen: сильнейшая без квоты → следующая по силе', async () => {
    const { fetchMock, asked } = gateway(['qwen3.8-max'], ['qwen3.8-max', 'qwen3.7-max', 'qwen-plus']);
    vi.stubGlobal('fetch', fetchMock);
    const { callQwen } = await import('@/lib/ai/providers');
    const qfq = await import('@/lib/ai/qwen-free-quota');
    qfq.resetFreeQuotaMarks();

    const text = await callQwen([{ role: 'user', content: 'ping' }]);
    expect(asked[0]).toBe('qwen3.8-max');
    expect(asked[1]).not.toBe('qwen3.8-max');
    expect(text).toBe(`ответ ${asked[1]}`);
  });
});

describe('health видит подмену, но не будит ею', () => {
  it('исчерпанные модели при живом Qwen — known, с перечнем', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const health = readFileSync(join(process.cwd(), 'app/api/cron/health/route.ts'), 'utf8');
    const i = health.indexOf('const exhausted = qwenKeyDiag?.exhausted');
    expect(i).toBeGreaterThan(0);
    const block = health.slice(i, health.indexOf('});', i));
    expect(block).toContain('qwenOk && exhausted.length');
    expect(block).toContain("level: 'known'");
  });
});
