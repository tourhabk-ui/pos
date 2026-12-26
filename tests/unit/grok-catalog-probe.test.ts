/**
 * Живой разбор каталога Grok: два подключения, без ключей в ответе и в логе.
 *
 * Классификатор судит фразы. Здесь проверяется, что запрос к OpenRouter
 * (включая релей) и к https://api.x.ai/v1/models доходит до тех же фраз,
 * а ключ из заголовка и из отражённого тела наружу не выходит.
 * Пустой каталог по-прежнему не подставляет id.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: vi.fn(async () => ({ userId: 'admin', role: 'admin' })),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
vi.mock('@/lib/database', () => ({ query: vi.fn(async () => ({ rows: [], rowCount: 0 })) }));

const OR_SECRET = 'sk-or-SECRETOPENROUTERLEAK';
const XAI_SECRET = 'xai-SECRETXAILEAKKEY';
const RELAY_SECRET = 'relay-SECRETLEAKVALUE';

const KEYS = [
  'ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY', 'OPENROUTER_API_KEY', 'OR_API_KEY', 'XAI_API_KEY',
  'DASHSCOPE_API_KEY', 'QWEN_API_KEY', 'TIMEWEB_AI_AGENTS', 'EVO_DECISION_GROK_MODEL',
  'OPENROUTER_BASE_URL', 'ANTHROPIC_BASE_URL', 'RELAY_SECRET', 'GITHUB_ACTIONS',
];

type Hit = { url: string; auth: string | null; relay: string | null };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function logged(): string {
  return vi.mocked(console.error).mock.calls.map((c) => c.map(String).join(' ')).join('\n');
}

function assertNoSecrets(text: string) {
  expect(text).not.toContain(OR_SECRET);
  expect(text).not.toContain(XAI_SECRET);
  expect(text).not.toContain(RELAY_SECRET);
  expect(text).not.toContain('Bearer ');
  expect(text).not.toContain('Authorization');
}

beforeEach(() => {
  for (const k of KEYS) vi.stubEnv(k, '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function install(handler: (url: string) => Response | Promise<Response> | 'timeout' | 'network') {
  const hits: Hit[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    hits.push({
      url,
      auth: headers.get('authorization'),
      relay: headers.get('x-relay-secret'),
    });
    const answer = await handler(url);
    if (answer === 'timeout') {
      throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    }
    if (answer === 'network') throw new TypeError('ENOTFOUND api.x.ai');
    return answer;
  }));
  return hits;
}

async function report() {
  const { reportGrokCatalog, getGrokCatalog, resolveEvoGrokModel } = await import('@/lib/ai/providers');
  return { reportGrokCatalog, getGrokCatalog, resolveEvoGrokModel };
}

describe('разбор двух подключений', () => {
  it('без ключей запрос не уходит, обе причины — «ключ не задан»', async () => {
    const hits = install(() => json({ data: [] }));
    const { reportGrokCatalog, getGrokCatalog, resolveEvoGrokModel } = await report();
    const r = await reportGrokCatalog();
    expect(r.ids).toEqual([]);
    expect(r.source).toBeNull();
    expect(r.openrouter).toMatchObject({ connection: 'OpenRouter', kind: 'no_key', reason: 'ключ не задан' });
    expect(r.xai).toMatchObject({ connection: 'Прямой xAI', kind: 'no_key', reason: 'ключ не задан' });
    expect(hits.filter((h) => h.url.includes('openrouter.ai') || h.url.includes('api.x.ai'))).toEqual([]);
    expect(Object.keys(await getGrokCatalog()).sort()).toEqual(['ids', 'source']);
    expect((await resolveEvoGrokModel()).model).toBeNull();
    expect(logged()).toContain('[grok-catalog] OpenRouter: ключ не задан');
    expect(logged()).toContain('[grok-catalog] Прямой xAI: ключ не задан');
    assertNoSecrets(logged());
  });

  it('HTTP-ошибка и таймаут называются раздельно и не звучат как геоблок', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    vi.stubEnv('XAI_API_KEY', XAI_SECRET);
    const hits = install((url) => {
      if (url.includes('api.x.ai')) return 'timeout';
      return new Response(`forbidden ${OR_SECRET}`, { status: 403 });
    });
    const { reportGrokCatalog } = await report();
    const r = await reportGrokCatalog();
    expect(r.openrouter.kind).toBe('http');
    expect(r.openrouter.reason).toBe('HTTP 403');
    expect(r.openrouter.reason).not.toMatch(/геоблок/);
    expect(r.xai.kind).toBe('timeout');
    expect(r.xai.reason).toBe('таймаут (TimeoutError)');
    expect(r.xai.reason).not.toMatch(/геоблок/);
    expect(r.ids).toEqual([]);
    expect(hits.find((h) => h.url.includes('openrouter.ai'))?.auth).toBe(`Bearer ${OR_SECRET}`);
    expect(hits.find((h) => h.url === 'https://api.x.ai/v1/models')?.auth).toBe(`Bearer ${XAI_SECRET}`);
    assertNoSecrets(JSON.stringify(r));
    assertNoSecrets(logged());
    expect(logged()).toContain('[grok-catalog] OpenRouter: HTTP 403');
    expect(logged()).toContain('[grok-catalog] Прямой xAI: таймаут (TimeoutError)');
  });

  it('геоблок — только когда тело прямо говорит о запрете, и отражённый ключ не выходит', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    vi.stubEnv('XAI_API_KEY', XAI_SECRET);
    install((url) => {
      if (url.includes('api.x.ai')) {
        return new Response(
          JSON.stringify({ error: 'not available in your country', echo: XAI_SECRET }),
          { status: 403 },
        );
      }
      return new Response(JSON.stringify({ error: 'forbidden', echo: OR_SECRET }), { status: 403 });
    });
    const { reportGrokCatalog } = await report();
    const r = await reportGrokCatalog();
    expect(r.openrouter.kind).toBe('http');
    expect(r.openrouter.reason).toBe('HTTP 403');
    expect(r.xai.kind).toBe('geoblock');
    expect(r.xai.reason).toBe('геоблок или отказ в доступе (HTTP 403)');
    expect(r.xai.reason).not.toContain('country');
    assertNoSecrets(JSON.stringify(r));
    assertNoSecrets(logged());
  });

  it('ответ без списка моделей — не пустой каталог и не успех', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    install(() => json({ error: 'maintenance' }));
    const { reportGrokCatalog } = await report();
    const r = await reportGrokCatalog();
    expect(r.openrouter.kind).toBe('unread');
    expect(r.openrouter.reason).toBe('каталог ответил, но ответ не удалось разобрать');
    expect(r.openrouter.kind).not.toBe('empty');
    expect(r.openrouter.kind).not.toBe('ok');
    expect(r.xai.kind).toBe('no_key');
  });

  it('сетевая ошибка не называется геоблоком', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    vi.stubEnv('XAI_API_KEY', XAI_SECRET);
    install((url) => (url.includes('api.x.ai') ? 'network' : json({ data: [] })));
    const { reportGrokCatalog } = await report();
    const r = await reportGrokCatalog();
    expect(r.openrouter.kind).toBe('empty');
    expect(r.openrouter.reason).toBe('каталог ответил пустым списком');
    expect(r.xai.kind).toBe('network');
    expect(r.xai.reason).toBe('сетевая ошибка (TypeError)');
    expect(r.xai.reason).not.toMatch(/геоблок/);
    assertNoSecrets(JSON.stringify(r) + logged());
  });

  it('каталог без линейки Grok — не «недоступен», прямой xAI отдаёт свои id', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    vi.stubEnv('XAI_API_KEY', XAI_SECRET);
    const hits = install((url) => {
      if (url.includes('api.x.ai')) return json({ data: [{ id: 'grok-4.7' }, { id: 'other' }] });
      return json({ data: [{ id: 'anthropic/claude-opus-5' }] });
    });
    const { reportGrokCatalog, resolveEvoGrokModel } = await report();
    const r = await reportGrokCatalog();
    expect(r.source).toBe('xai');
    expect(r.ids).toEqual(['grok-4.7']);
    expect(r.openrouter.reason).toBe('каталог ответил, но моделей Grok в нём нет');
    expect(r.xai.kind).toBe('ok');
    expect((await resolveEvoGrokModel()).model).toBeNull();
    expect(hits.some((h) => h.url === 'https://api.x.ai/v1/models')).toBe(true);
    assertNoSecrets(JSON.stringify(r) + logged());
  });

  it('линейка OpenRouter выбирается как раньше, прямой xAI не запрашивается', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    vi.stubEnv('XAI_API_KEY', XAI_SECRET);
    const hits = install(() => json({
      data: [{ id: 'anthropic/claude-opus-5' }, { id: 'x-ai/grok-4.7' }, { id: 'x-ai/grok-4.6' }],
    }));
    const { reportGrokCatalog, getGrokCatalog } = await report();
    const r = await reportGrokCatalog();
    expect(r.source).toBe('openrouter');
    expect(r.ids).toEqual(['x-ai/grok-4.7', 'x-ai/grok-4.6']);
    expect(r.xai.kind).toBe('skipped');
    expect(hits.some((h) => h.url.includes('api.x.ai'))).toBe(false);
    const catalog = await getGrokCatalog();
    expect(catalog).toEqual({ ids: ['x-ai/grok-4.7', 'x-ai/grok-4.6'], source: 'openrouter' });
    expect(logged()).not.toContain('[grok-catalog]');
  });

  it('релей OpenRouter получает запрос, секрет релея в лог и в отчёт не попадает', async () => {
    vi.stubEnv('OPENROUTER_BASE_URL', 'https://relay.example.test/v1');
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    vi.stubEnv('RELAY_SECRET', RELAY_SECRET);
    vi.stubEnv('XAI_API_KEY', '');
    const hits = install(() => new Response(`forbidden ${RELAY_SECRET}`, { status: 403 }));
    const { reportGrokCatalog } = await report();
    const r = await reportGrokCatalog();
    const or = hits.find((h) => h.url.startsWith('https://relay.example.test/'));
    expect(or?.url).toBe('https://relay.example.test/v1/models');
    expect(or?.relay).toBe(RELAY_SECRET);
    expect(r.openrouter.reason).toBe('HTTP 403');
    assertNoSecrets(JSON.stringify(r));
    assertNoSecrets(logged());
  });
});

describe('карточка администратора получает те же причины', () => {
  it('пустой каталог: две причины в ответе, id не выдуман, DeepSeek без этого поля', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    vi.stubEnv('XAI_API_KEY', XAI_SECRET);
    install((url) => {
      if (url.includes('api.x.ai')) return 'network';
      return new Response(`{"error":"forbidden","echo":"${OR_SECRET}"}`, { status: 401 });
    });
    const { requireAdmin } = await import('@/lib/auth/middleware');
    const { GET } = await import('@/app/api/admin/evo/models/route');
    const res = await GET(new NextRequest('http://localhost/api/admin/evo/models'));
    const data = await res.json() as {
      providers: Array<{
        key: string;
        active: string | null;
        has_key: boolean;
        models: unknown[];
        catalog_legs?: Array<{ connection: string; reason: string; kind: string }>;
      }>;
    };
    const grok = data.providers.find((p) => p.key === 'grok');
    expect(grok?.catalog_legs?.map((l) => l.connection)).toEqual(['OpenRouter', 'Прямой xAI']);
    expect(grok?.catalog_legs?.[0]).toMatchObject({ kind: 'http', reason: 'HTTP 401' });
    expect(grok?.catalog_legs?.[1]?.kind).toBe('network');
    expect(grok?.catalog_legs?.[1]?.reason).not.toMatch(/геоблок/);
    expect(grok?.active).toBeNull();
    expect(grok?.models).toEqual([]);
    expect(grok?.has_key).toBe(false);
    const deepseek = data.providers.find((p) => p.key === 'deepseek');
    expect(deepseek?.catalog_legs).toBeUndefined();
    expect(requireAdmin).toHaveBeenCalled();
    assertNoSecrets(JSON.stringify(data));
    assertNoSecrets(logged());
  });

  it('живой каталог по-прежнему выбирает x-ai/grok-4.7 и не прикладывает причины пустоты', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', OR_SECRET);
    install(() => json({
      data: [
        { id: 'anthropic/claude-opus-5' },
        { id: 'x-ai/grok-4.7' },
        { id: 'x-ai/grok-4.7:batch' },
        { id: 'x-ai/grok-4.6' },
      ],
    }));
    const { GET } = await import('@/app/api/admin/evo/models/route');
    const res = await GET(new NextRequest('http://localhost/api/admin/evo/models'));
    const data = await res.json() as {
      providers: Array<{ key: string; active: string | null; catalog_legs?: unknown; models: Array<{ id: string }> }>;
    };
    const grok = data.providers.find((p) => p.key === 'grok');
    expect(grok?.active).toBe('x-ai/grok-4.7');
    expect(grok?.catalog_legs).toBeUndefined();
    expect(grok?.models.map((m) => m.id)).not.toContain('anthropic/claude-opus-5');
    assertNoSecrets(JSON.stringify(data));
  });
});
