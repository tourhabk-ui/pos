/**
 * Шлюз Timeweb AI Gateway — поздняя текстовая ступень callAIWaterfall (14.12).
 *
 * Текстовый водопад на проде молчал всеми ногами, а шлюз в это время держал
 * цикл инструментов Кузьмича. Здесь проверяется, что обычный чат без tools
 * через тот же клиент шлюза отвечает, и что ступень стоит ПОСЛЕ прежних ног.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { callTimewebGateway } from '@/lib/ai/providers';

const SRC = readFileSync(join(process.cwd(), 'lib/ai/providers.ts'), 'utf8');
const HEALTH = readFileSync(join(process.cwd(), 'app/api/cron/health/route.ts'), 'utf8');

describe('callTimewebGateway: обычный чат без tools', () => {
  const fetchMock = vi.fn();
  const envBefore = process.env.TIMEWEB_AI_GATEWAY_KEY;
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    process.env.TIMEWEB_AI_GATEWAY_KEY = 'test-key';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (envBefore === undefined) delete process.env.TIMEWEB_AI_GATEWAY_KEY;
    else process.env.TIMEWEB_AI_GATEWAY_KEY = envBefore;
  });

  it('шлёт chat/completions без tools и возвращает текст', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      model: 'anthropic/claude-haiku-5-5',
      choices: [{ message: { content: 'Привет с Камчатки' } }],
      usage: { prompt_tokens: 5, completion_tokens: 3 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const out = await callTimewebGateway([{ role: 'user', content: 'привет' }]);
    expect(out).toBe('Привет с Камчатки');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.timeweb.ai/v1/chat/completions');
    const body = JSON.parse(String(init.body));
    expect(body.tools).toBeUndefined();
    expect(body.tool_choice).toBeUndefined();
    expect(body.messages).toEqual([{ role: 'user', content: 'привет' }]);
  });

  it('HTTP-отказ → null, а не исключение', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 403 }));
    expect(await callTimewebGateway([{ role: 'user', content: 'привет' }])).toBeNull();
  });

  it('без ключа → null и в сеть не ходит', async () => {
    delete process.env.TIMEWEB_AI_GATEWAY_KEY;
    expect(await callTimewebGateway([{ role: 'user', content: 'привет' }])).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('место шлюза в текстовом водопаде', () => {
  const body = (() => {
    const i = SRC.indexOf('export async function callAIWaterfallDetailed(');
    return SRC.slice(i, SRC.indexOf('\n}\n', i));
  })();

  it('шлюз зовётся после Anthropic и до строки о недоступности', () => {
    const anthropic = body.indexOf('await callAnthropic(');
    const gateway = body.indexOf('await callTimewebGateway(');
    const stub = body.indexOf('Извините, сервис временно недоступен');
    expect(anthropic).toBeGreaterThan(-1);
    expect(gateway).toBeGreaterThan(anthropic);
    expect(stub).toBeGreaterThan(gateway);
  });

});

describe('health: шлюз Timeweb входит в «хоть один жив»', () => {
  it('anyOk учитывает gatewayOk', () => {
    const line = HEALTH.slice(HEALTH.indexOf('const anyOk ='), HEALTH.indexOf(';', HEALTH.indexOf('const anyOk =')));
    expect(line).toContain('gatewayOk');
  });
  it('мёртвый шлюз при заданном ключе — находка провайдера, не отдельный CRIT', () => {
    expect(HEALTH).toMatch(/TIMEWEB_AI_GATEWAY_KEY\?\.trim\(\) && !gatewayOk/);
    expect(HEALTH).toContain('probeAI(callTimewebGateway)');
  });
});
