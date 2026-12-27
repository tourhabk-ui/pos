/**
 * Разведка показывает модели свежие сигналы, а не первые двенадцать (22.12).
 *
 * Повод — логи монитора 03.12–22.12: 40 прогонов по 128 сигналов, находок две.
 * Модели шли первые 12 сигналов домена: пять одних и тех же результатов
 * поиска и начало первой ленты; остальные ленты до неё не доходили, а то, что
 * доходило, она видела каждый прогон заново. Слово владельца 22.12:
 * «Свежие новости».
 *
 * Сторож судит поведение: чистый отбор — на данных, цикл — прогоном с
 * подставными лентами, памятью и моделью.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  pickFreshSignals, mergeSeenUrls, normalizeSignalUrl, readSeenUrls, MODEL_SIGNAL_LIMIT,
} from '@/lib/services/intelligence/fresh-signals';

const sig = (source: string, n: number, url?: string) => ({
  title: `${source} ${n}`, url: url ?? `https://${source}.example/post/${n}`, snippet: 's', source,
});

describe('отбор сигналов для модели', () => {
  it('уже виденное модели не показывается', () => {
    const signals = [sig('a', 1), sig('a', 2), sig('a', 3)];
    const seen = new Set([normalizeSignalUrl(signals[0].url)]);
    const pick = pickFreshSignals(signals, seen);
    expect(pick.picked.map((s) => s.title)).toEqual(['a 2', 'a 3']);
    expect(pick.repeated).toBe(1);
    expect(pick.fresh).toBe(2);
  });

  it('места делятся поровну между источниками, а не уходят первому', () => {
    const signals = [
      ...Array.from({ length: 5 }, (_, i) => sig('tavily', i)),
      ...Array.from({ length: 8 }, (_, i) => sig('feed1', i)),
      ...Array.from({ length: 8 }, (_, i) => sig('feed2', i)),
      ...Array.from({ length: 8 }, (_, i) => sig('feed3', i)),
    ];
    const pick = pickFreshSignals(signals, new Set());
    expect(pick.picked).toHaveLength(MODEL_SIGNAL_LIMIT);
    const count = (src: string) => pick.picked.filter((s) => s.source === src).length;
    expect(count('tavily')).toBe(3);
    expect(count('feed3')).toBe(3);
    // Внутри источника порядок ленты сохранён: свежая запись первой.
    expect(pick.picked.find((s) => s.source === 'feed3')?.title).toBe('feed3 0');
  });

  it('две ленты одного сайта — два источника, а не одна очередь', () => {
    const feed = (name: string) => Array.from({ length: 8 }, (_, i) => ({
      ...sig('habr', i, `https://habr.example/${name}/${i}`), title: `${name} ${i}`, feed: `https://habr.example/rss/${name}`,
    }));
    const pick = pickFreshSignals([...feed('ai'), ...feed('ml')], new Set(), 4);
    expect(pick.picked.map((s) => s.title)).toEqual(['ai 0', 'ml 0', 'ai 1', 'ml 1']);
  });

  it('метки рекламы, хвост # и слэш не делают запись новой', () => {
    const seen = new Set([normalizeSignalUrl('https://Site.example/a/')]);
    const pick = pickFreshSignals([sig('x', 1, 'https://site.example/a?utm_source=tg#top')], seen);
    expect(pick.picked).toHaveLength(0);
    expect(pick.repeated).toBe(1);
  });

  it('память: показанное — первым, без дублей, не больше потолка', () => {
    const merged = mergeSeenUrls(['https://o.example/1', 'https://n.example/1'], [sig('n', 1, 'https://n.example/1')], 2);
    expect(merged).toEqual(['https://n.example/1', 'https://o.example/1']);
  });

  it('битое значение памяти читается как пустое, а не роняет прогон', () => {
    expect(readSeenUrls(null)).toEqual([]);
    expect(readSeenUrls({ urls: 'x' })).toEqual([]);
    expect(readSeenUrls({ urls: ['a', 1] })).toEqual(['a']);
  });
});

// ── Цикл целиком ─────────────────────────────────────────────────────────

const memory = new Map<string, unknown>();
const SEEN_KEY = 'intelligence/intel_seen/ai_tech';
const modelCalls: string[] = [];
/** Порядок записей в память и отправки моста — чтобы видеть, что было раньше. */
const order: string[] = [];
let readFails = false;
let findingStoreFails = false;
let modelReply: string | null = '{"summary":"null","urgency":"informational","action_items":[]}';

vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: vi.fn(async (sql: string) => {
      if (/FROM intelligence_sources/.test(sql)) {
        return {
          rows: [
            { url: 'https://feed1.example/rss', source_type: 'rss', domain: 'ai_tech', label: 'ai', search_query: null, ai_filter: null, page_prefix: null },
            { url: 'https://feed2.example/rss', source_type: 'rss', domain: 'ai_tech', label: 'ai', search_query: null, ai_filter: null, page_prefix: null },
            { url: '', source_type: 'search_tavily', domain: 'ai_tech', label: 'AI', search_query: 'q', ai_filter: 'f', page_prefix: null },
          ],
        };
      }
      return { rows: [] };
    }),
  },
}));

vi.mock('@/lib/agents/memory/agent-memory', () => ({
  agentMemory: {
    read: vi.fn(async (agent: string, type: string, key: string) => {
      if (readFails) return { ok: false };
      const v = memory.get(`${agent}/${type}/${key}`);
      return { ok: true, entry: v === undefined ? null : { value: v } };
    }),
    remember: vi.fn(async (p: { agent_id: string; memory_type: string; key: string; value: unknown }) => {
      if (findingStoreFails && p.memory_type === 'intelligence') return false;
      order.push(p.memory_type);
      memory.set(`${p.agent_id}/${p.memory_type}/${p.key}`, p.value);
      return true;
    }),
  },
}));

vi.mock('@/lib/agents/memory/agent-knowledge', () => ({
  knowledgeBase: { upsert: vi.fn(async () => undefined), appendTimeline: vi.fn(async () => undefined) },
}));
vi.mock('@/lib/agents/evo/intel-bridge', () => ({ bridgeMonitorFindings: vi.fn(async () => { order.push('bridge'); return 0; }) }));
vi.mock('@/lib/ai/providers', () => ({
  callAIWithModelDirect: vi.fn(async (messages: Array<{ content: string }>) => {
    modelCalls.push(messages[1]?.content ?? '');
    return modelReply;
  }),
}));

function rss(host: string, items: number[]): string {
  return `<?xml version="1.0"?><rss><channel>${items.map((n) =>
    `<item><title>${host} ${n}</title><link>https://${host}/p/${n}</link><description>d</description></item>`,
  ).join('')}</channel></rss>`;
}

let feedItems: Record<string, number[]> = {};

beforeEach(() => {
  memory.clear();
  modelCalls.length = 0;
  order.length = 0;
  readFails = false;
  findingStoreFails = false;
  modelReply = '{"summary":"null","urgency":"informational","action_items":[]}';
  feedItems = { 'feed1.example': [1, 2, 3, 4, 5, 6, 7, 8], 'feed2.example': [1, 2, 3, 4, 5, 6, 7, 8] };
  delete process.env.TAVILY_API_KEY;
  delete process.env.BRAVE_SEARCH_API_KEY;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const host = new URL(url).hostname;
    return new Response(rss(host, feedItems[host] ?? []), { status: 200 });
  }));
});

describe('цикл разведки', () => {
  it('модель видит обе ленты, а второй прогон без новых записей её не зовёт', async () => {
    const { runIntelligenceCycle } = await import('@/lib/services/intelligence-monitor.service');

    const first = await runIntelligenceCycle();
    expect(modelCalls).toHaveLength(1);
    expect(modelCalls[0]).toContain('feed1.example 1');
    expect(modelCalls[0]).toContain('feed2.example 1');
    expect(first.outcomes.nothing_relevant).toBe(1);

    // Ленты не изменились: 12 показанных — в памяти, 4 ещё не видены.
    const second = await runIntelligenceCycle();
    expect(modelCalls).toHaveLength(2);
    expect(modelCalls[1]).toContain('feed1.example 7');
    expect(modelCalls[1]).not.toContain('feed1.example 1\n');

    const third = await runIntelligenceCycle();
    expect(modelCalls).toHaveLength(2);
    expect(third.outcomes.nothing_new).toBe(1);
    expect(third.skip_reason).toBe('nothing_new');
    expect(third.conclusive).toBe(true);
    expect(third.empty_reasons[0]).toContain('уже видела');
    expect(second.conclusive).toBe(true);

    // Новая запись в ленте — модель зовут снова, и видит она её.
    feedItems['feed2.example'] = [9, ...feedItems['feed2.example']];
    await runIntelligenceCycle();
    expect(modelCalls).toHaveLength(3);
    expect(modelCalls[2]).toContain('feed2.example 9');
  });

  it('битый ответ модели не считается «видела»: те же сигналы покажутся снова', async () => {
    const { runIntelligenceCycle } = await import('@/lib/services/intelligence-monitor.service');
    modelReply = 'не JSON';
    const bad = await runIntelligenceCycle();
    expect(bad.outcomes.model_malformed).toBe(1);

    modelReply = '{"summary":"null","urgency":"informational","action_items":[]}';
    await runIntelligenceCycle();
    expect(modelCalls[1]).toContain('feed1.example 1');
  });

  it('две ленты одного сайта: модель видит вторую наравне с первой', async () => {
    const { runIntelligenceCycle } = await import('@/lib/services/intelligence-monitor.service');
    const { pool } = await import('@/lib/db-pool');
    const row = (url: string) => ({ url, source_type: 'rss', domain: 'ai_tech', label: 'ai', search_query: null, ai_filter: null, page_prefix: null });
    vi.mocked(pool.query).mockImplementationOnce(async () => (
      { rows: [row('https://habr.example/a'), row('https://habr.example/b')] }
    ));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(
      rss(url.endsWith('/a') ? 'a.example' : 'b.example', [1, 2, 3, 4, 5, 6, 7, 8]), { status: 200 },
    )));
    await runIntelligenceCycle();
    expect(modelCalls[0]).toContain('b.example 6');
    expect(modelCalls[0]).not.toContain('a.example 7');
  });

  it('два запроса к Hacker News: второй не ждёт, пока кончится первый', async () => {
    const { runIntelligenceCycle } = await import('@/lib/services/intelligence-monitor.service');
    const { pool } = await import('@/lib/db-pool');
    vi.mocked(pool.query).mockImplementationOnce(async () => ({
      rows: [{ url: '', source_type: 'search_tavily', domain: 'travel_ai', label: 'T', search_query: 'q', ai_filter: 'f', page_prefix: null }],
    }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const name = url.includes('planning') ? 'second' : 'first';
      const hits = Array.from({ length: 10 }, (_, i) => ({
        title: `${name} ${i}.`, url: `https://${name}.example/${i}`, points: 1, num_comments: 0, author: 'a', objectID: `${name}${i}`,
      }));
      return new Response(JSON.stringify({ hits }), { status: 200 });
    }));
    await runIntelligenceCycle();
    expect(modelCalls[0]).toContain('first 5.');
    expect(modelCalls[0]).toContain('second 5.');
    expect(modelCalls[0]).not.toContain('first 6.');
  });

  it('ответ без summary — не вердикт: сигналы покажутся снова', async () => {
    const { runIntelligenceCycle } = await import('@/lib/services/intelligence-monitor.service');
    modelReply = '{"error":"overloaded"}';
    const bad = await runIntelligenceCycle();
    expect(bad.outcomes.model_malformed).toBe(1);
    expect(memory.has(SEEN_KEY)).toBe(false);
  });

  it('память не прочиталась — прежняя история не затирается', async () => {
    const { runIntelligenceCycle } = await import('@/lib/services/intelligence-monitor.service');
    const before = { urls: ['https://old.example/1'] };
    memory.set(SEEN_KEY, before);
    readFails = true;
    await runIntelligenceCycle();
    expect(modelCalls).toHaveLength(1);
    expect(memory.get(SEEN_KEY)).toBe(before);
  });

  it('сигналы находки помечаются виденными последними, а не сохранилась — не помечаются', async () => {
    const { runIntelligenceCycle } = await import('@/lib/services/intelligence-monitor.service');
    modelReply = '{"summary":"Новая функция","urgency":"informational","action_items":[]}';
    findingStoreFails = true;
    await runIntelligenceCycle();
    expect(memory.has(SEEN_KEY)).toBe(false);

    findingStoreFails = false;
    order.length = 0;
    const ok = await runIntelligenceCycle();
    expect(ok.outcomes.finding).toBe(1);
    expect(order).toEqual(['intelligence', 'bridge', 'intel_seen']);
    expect(modelCalls[1]).toContain('feed1.example 1');
  });
});
