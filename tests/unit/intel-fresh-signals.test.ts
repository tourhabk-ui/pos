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
const modelCalls: string[] = [];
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
    get: vi.fn(async (agent: string, type: string, key: string) => {
      const v = memory.get(`${agent}/${type}/${key}`);
      return v === undefined ? null : { value: v };
    }),
    remember: vi.fn(async (p: { agent_id: string; memory_type: string; key: string; value: unknown }) => {
      memory.set(`${p.agent_id}/${p.memory_type}/${p.key}`, p.value);
    }),
  },
}));

vi.mock('@/lib/agents/memory/agent-knowledge', () => ({
  knowledgeBase: { upsert: vi.fn(async () => undefined), appendTimeline: vi.fn(async () => undefined) },
}));
vi.mock('@/lib/agents/evo/intel-bridge', () => ({ bridgeMonitorFindings: vi.fn(async () => 0) }));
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
});
