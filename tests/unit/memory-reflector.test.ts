import { describe, it, expect } from 'vitest';
import { formatEpisodesForSynthesis, parseInsights } from '@/lib/agents/memory-reflector';
import { hasPII } from '@/lib/security/pii-redact';
import type { MemoryEntry } from '@/lib/agents/memory/agent-memory';

function entry(value: Record<string, unknown>, over: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id: 'x', agent_id: 'evo', memory_type: 'intelligence', key: 'tg_group_intel_1',
    value, confidence: 0.85, source: 'telegram_group',
    expires_at: null, created_at: '2026-06-29T00:00:00Z', updated_at: '2026-06-29T00:00:00Z',
    ...over,
  };
}

describe('formatEpisodesForSynthesis', () => {
  it('serializes hot-signal episodes', () => {
    const out = formatEpisodesForSynthesis([
      entry({ group_title: 'Отельеры', signals: ['спрос на туры вырос', 'демпинг конкурента'], timestamp: '2026-06-28T10:00:00Z' }),
    ]);
    expect(out).toContain('Отельеры');
    expect(out).toContain('спрос на туры вырос');
    expect(out).toContain('2026-06-28');
  });

  it('serializes intel episodes flattening non-empty fields', () => {
    const out = formatEpisodesForSynthesis([
      entry({ group_title: 'Гиды', analyzed_at: '2026-06-27T09:00:00Z', intel: { trends: ['рост вертолётных'], empty: [], price: '15000' } }),
    ]);
    expect(out).toContain('Гиды');
    expect(out).toContain('trends: рост вертолётных');
    expect(out).toContain('price: 15000');
    expect(out).not.toContain('empty');
  });

  // 23.12: на проде стадия отвечала empty_corpus — форму записи разведки по
  // расписанию (domain/summary) рефлектор не читал.
  it('читает записи разведки по расписанию: домен и вывод; наши планы сигналом не считаются', () => {
    const out = formatEpisodesForSynthesis([
      entry({ domain: 'travel_tech', summary: 'Туристы чаще бронируют через ИИ-агентов', urgency: 'notable', action_items: ['проверить MCP', { text: 'обновить фид', done: true }], signal_count: 4 }, { key: 'intel_travel_tech_2026-12-22_21' }),
    ]);
    expect(out).toContain('travel_tech (notable) — Туристы чаще бронируют через ИИ-агентов');
    expect(out).not.toMatch(/проверить MCP|обновить фид|object Object/);
    expect(out).toContain('2026-06-29');
  });

  it('телефон и почта из сводки в корпус модели не попадают', () => {
    const out = formatEpisodesForSynthesis([
      entry({ domain: 'local', summary: 'Сплав 13000 рублей, звонить +79990000000, почта test@example.com' }),
      entry({ group_title: 'Гиды', signals: ['места есть, +7 999 000-00-00'] }),
    ]);
    expect(out).toContain('13000');
    expect(hasPII(out)).toBe(false);
  });

  it('служебная отметка дайджеста (только числа) материалом не считается', () => {
    expect(formatEpisodesForSynthesis([entry({ slug: 'scout/2026-12-22', signals: 12, sources: ['RSS'] })])).toBe('');
  });

  it('skips episodes with no usable content', () => {
    const out = formatEpisodesForSynthesis([entry({ group_title: 'Пусто', intel: { a: null, b: [] } })]);
    expect(out).toBe('');
  });
});

describe('parseInsights', () => {
  it('parses a valid JSON array of insights', () => {
    const raw = `тут [{"title":"Рост спроса","insight":"спрос на вертолётные туры растёт третью неделю","category":"demand","confidence":0.9}] конец`;
    const out = parseInsights(raw);
    expect(out).toHaveLength(1);
    expect(out[0].category).toBe('demand');
    expect(out[0].confidence).toBe(0.9);
  });

  it('drops items failing schema (bad category / missing fields)', () => {
    const raw = `[{"title":"ok одобрено","insight":"достаточно длинный осмысленный текст","category":"demand","confidence":0.8},{"title":"x","insight":"y","category":"НЕВЕРНО","confidence":2}]`;
    const out = parseInsights(raw);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe('ok одобрено');
  });

  it('returns [] on malformed / missing JSON', () => {
    expect(parseInsights('нет данных')).toEqual([]);
    expect(parseInsights('')).toEqual([]);
    expect(parseInsights('[not json')).toEqual([]);
  });
});
