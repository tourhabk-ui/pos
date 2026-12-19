/**
 * Каждый инструмент MCP несёт все четыре подсказки хосту (решение 19.12):
 * readOnlyHint, destructiveHint, idempotentHint, openWorldHint — boolean.
 * Перепись официального реестра MCP показала, что у большинства серверов
 * подсказок нет; у нас пропуск у нового инструмента ловит этот сторож.
 */
import { describe, it, expect } from 'vitest';
import { PUBLIC_MCP_TOOLS } from '@/lib/mcp/public-tools';
import { partnerMcpTools } from '@/lib/mcp/partner-server';

const HINTS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const;

function expectFull(name: string, annotations: unknown) {
  expect(annotations, name).toBeTypeOf('object');
  const a = annotations as Record<string, unknown>;
  for (const h of HINTS) expect(typeof a[h], `${name}.${h}`).toBe('boolean');
  // Только чтение не может быть разрушительным.
  if (a.readOnlyHint === true) expect(a.destructiveHint, name).toBe(false);
}

describe('MCP tool annotations: все четыре подсказки у каждого инструмента', () => {
  it('публичный сервер vedar-mcp', () => {
    expect(PUBLIC_MCP_TOOLS.length).toBeGreaterThan(0);
    for (const t of PUBLIC_MCP_TOOLS) expectFull(t.name, t.annotations);
  });

  it('партнёрский CRM-сервер (с правом записи и без)', () => {
    for (const canWrite of [true, false]) {
      for (const t of partnerMcpTools(canWrite)) expectFull(t.name, t.annotations);
    }
  });
});
