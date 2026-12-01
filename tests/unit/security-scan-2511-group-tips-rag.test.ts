/**
 * Скан безопасности 25.11, находка 4: скрытый совет Telegram-группы (до
 * модерации) не уходит в RAG-контекст и семантический кэш Кузьмича.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');

describe('находка 4: скрытые строки не уходят в поиск Кузьмича', () => {
  it('RAG-контекст: текстовый и «рядом» поиск берут только видимые', () => {
    const src = read('lib/ai/rag-context.ts');
    const queries = src.match(/FROM agent_route_knowledge\s+WHERE[^`]*/g) ?? [];
    expect(queries.length).toBeGreaterThanOrEqual(2);
    for (const q of queries) expect(q).toMatch(/is_visible = TRUE/);
  });
  it('семантический кэш берёт только видимые', () => {
    const src = read('lib/ai/embeddings.ts');
    const q = src.match(/FROM agent_route_knowledge\s+WHERE[^`]*/)?.[0] ?? '';
    expect(q).toMatch(/is_visible = TRUE/);
  });
});
